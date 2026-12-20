// 书童的小帮手 (只在苹果电脑上): 用系统自带的功能认字、听写, 不上网、不用另外下载模型。
//
//   shutong-helper ocr <PDF 或图片> [--pages 1,3] [--jpg <存成的图片>]
//     认出图片 (或扫描版 PDF 的页) 上的字。每认完一页印一行 JSON:
//     { "page", "width", "height", "x0", "y0", "lines": [{ "t", "x", "y", "w", "h" }] }
//     坐标都是「左下角是原点」: PDF 用 PDF 自己的坐标, 图片用像素。
//     图片会按照片的方向转正、存成 JPEG (网页显示不了 HEIC), 认字也用这张。
//   shutong-helper transcribe <录音或视频> <存成的 .m4a> <zh|en|auto>
//     先把声音单独存成 m4a, 再一段一段听写, 每段印一行 { "seg": [开始秒, 结束秒, "字"] };
//     开头印 { "duration": 秒 }, 定了语言印 { "lang": "zh" 或 "en" }。
//     auto: 从中间截 40 秒, 中文、英文各听一遍, 哪个更有把握 (平均把握度高) 用哪个。
//
// 出错印 { "error": "代号", "message": "..." } 并以 1 退出。

import AppKit
import AVFoundation
import Foundation
import ImageIO
import PDFKit
import Speech
import UniformTypeIdentifiers
import Vision

func emit(_ obj: [String: Any]) {
  let data = try! JSONSerialization.data(withJSONObject: obj, options: [])
  FileHandle.standardOutput.write(data)
  FileHandle.standardOutput.write("\n".data(using: .utf8)!)
}

func fail(_ code: String, _ message: String = "") -> Never {
  emit(["error": code, "message": message])
  exit(1)
}

// ---------- 认字 ----------

func recognize(_ image: CGImage) -> [VNRecognizedTextObservation] {
  let req = VNRecognizeTextRequest()
  req.recognitionLevel = .accurate
  req.usesLanguageCorrection = true
  req.recognitionLanguages = ["zh-Hans", "zh-Hant", "en-US"]
  let handler = VNImageRequestHandler(cgImage: image, options: [:])
  do { try handler.perform([req]) } catch { return [] }
  return req.results ?? []
}

// 认出的每一行: 框是 0–1 的比例 (左下角原点), 换成 (x0, y0) 起、宽 w 高 h 的坐标
func linesOf(_ obs: [VNRecognizedTextObservation], x0: Double, y0: Double, w: Double, h: Double) -> [[String: Any]] {
  var out: [[String: Any]] = []
  for o in obs {
    guard let c = o.topCandidates(1).first else { continue }
    let t = c.string.trimmingCharacters(in: .whitespaces)
    if t.isEmpty { continue }
    let b = o.boundingBox
    out.append([
      "t": t,
      "x": round((x0 + b.minX * w) * 10) / 10,
      "y": round((y0 + b.minY * h) * 10) / 10,
      "w": round(b.width * w * 10) / 10,
      "h": round(b.height * h * 10) / 10,
    ])
  }
  // 从上到下、同一行从左到右
  out.sort { a, b in
    let ay = a["y"] as! Double, by = b["y"] as! Double, ah = a["h"] as! Double
    if abs(ay - by) > ah * 0.5 { return ay > by }
    return (a["x"] as! Double) < (b["x"] as! Double)
  }
  return out
}

func ocrPdf(_ url: URL, pages wanted: [Int]?) {
  guard let doc = CGPDFDocument(url as CFURL) else { fail("bad", "读不了 PDF") }
  if doc.isEncrypted && !doc.unlockWithPassword("") { fail("password") }
  let n = doc.numberOfPages
  let list = (wanted ?? Array(1...max(1, n))).filter { $0 >= 1 && $0 <= n }
  emit(["pages": list.count])
  let cs = CGColorSpaceCreateDeviceRGB()
  for no in list {
    autoreleasepool {
      guard let page = doc.page(at: no) else { return }
      let box = page.getBoxRect(.cropBox)
      // 长边大约 2600 像素, 小字也认得出
      let scale = max(1.5, min(6, 2600 / max(box.width, box.height)))
      let W = Int(box.width * scale), H = Int(box.height * scale)
      guard W > 0, H > 0, let ctx = CGContext(data: nil, width: W, height: H, bitsPerComponent: 8, bytesPerRow: 0, space: cs,
                                              bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return }
      ctx.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
      ctx.fill(CGRect(x: 0, y: 0, width: W, height: H))
      ctx.scaleBy(x: scale, y: scale)
      ctx.translateBy(x: -box.minX, y: -box.minY)
      ctx.drawPDFPage(page) // 不转方向: 认出的位置就是 PDF 自己的坐标
      guard let img = ctx.makeImage() else { return }
      let lines = linesOf(recognize(img), x0: box.minX, y0: box.minY, w: box.width, h: box.height)
      emit(["page": no, "width": box.width, "height": box.height, "x0": box.minX, "y0": box.minY, "lines": lines])
    }
  }
}

func ocrImage(_ url: URL, jpg: String?) {
  guard let srcImg = CGImageSourceCreateWithURL(url as CFURL, nil) else { fail("bad", "读不了图片") }
  // 按照片记的方向转正 (手机拍的常是横着存的), 太大的缩到 4000 像素
  let props = CGImageSourceCopyPropertiesAtIndex(srcImg, 0, nil) as? [CFString: Any] ?? [:]
  let pw = (props[kCGImagePropertyPixelWidth] as? Int) ?? 4000
  let ph = (props[kCGImagePropertyPixelHeight] as? Int) ?? 4000
  let opts: [CFString: Any] = [
    kCGImageSourceCreateThumbnailFromImageAlways: true,
    kCGImageSourceCreateThumbnailWithTransform: true,
    kCGImageSourceThumbnailMaxPixelSize: min(4000, max(pw, ph)),
  ]
  guard let img = CGImageSourceCreateThumbnailAtIndex(srcImg, 0, opts as CFDictionary) else { fail("bad", "读不了图片") }
  if let jpg {
    let out = URL(fileURLWithPath: jpg)
    guard let dest = CGImageDestinationCreateWithURL(out as CFURL, UTType.jpeg.identifier as CFString, 1, nil) else { fail("bad", "存不了图片") }
    CGImageDestinationAddImage(dest, img, [kCGImageDestinationLossyCompressionQuality: 0.88] as CFDictionary)
    if !CGImageDestinationFinalize(dest) { fail("bad", "存不了图片") }
  }
  emit(["pages": 1])
  let W = Double(img.width), H = Double(img.height)
  emit(["page": 1, "width": W, "height": H, "x0": 0, "y0": 0, "lines": linesOf(recognize(img), x0: 0, y0: 0, w: W, h: H)])
}

// ---------- 听写 ----------

func exportAudio(_ input: URL, to out: URL) async throws -> Double {
  let asset = AVURLAsset(url: input)
  let tracks = try await asset.loadTracks(withMediaType: .audio)
  if tracks.isEmpty { fail("noaudio") }
  let duration = try await asset.load(.duration).seconds
  try? FileManager.default.removeItem(at: out)
  guard let ex = AVAssetExportSession(asset: asset, presetName: AVAssetExportPresetAppleM4A) else { fail("bad", "转不了声音") }
  try await ex.export(to: out, as: .m4a)
  return duration
}

func localeOf(_ lang: String) async -> Locale? {
  await SpeechTranscriber.supportedLocale(equivalentTo: Locale(identifier: lang == "zh" ? "zh-CN" : "en-US"))
}

// 用 lang 听一遍 file, 返回平均把握度 (按字数加权) 和听出几个字
func confidence(_ file: URL, _ lang: String) async throws -> (Double, Int) {
  guard let loc = await localeOf(lang) else { return (0, 0) }
  let t = SpeechTranscriber(locale: loc, transcriptionOptions: [], reportingOptions: [], attributeOptions: [.transcriptionConfidence])
  if let req = try await AssetInventory.assetInstallationRequest(supporting: [t]) { try await req.downloadAndInstall() }
  let analyzer = SpeechAnalyzer(modules: [t])
  let audio = try AVAudioFile(forReading: file)
  let collect = Task { () -> (Double, Int) in
    var sum = 0.0, n = 0
    for try await r in t.results {
      for run in r.text.runs {
        guard let c = run.transcriptionConfidence else { continue }
        let k = r.text[run.range].characters.filter { !$0.isWhitespace }.count
        sum += c * Double(k)
        n += k
      }
    }
    return (n > 0 ? sum / Double(n) : 0, n)
  }
  if let last = try await analyzer.analyzeSequence(from: audio) { try await analyzer.finalizeAndFinish(through: last) }
  else { await analyzer.cancelAndFinishNow() }
  return try await collect.value
}

func guessLang(_ audio: URL, duration: Double) async throws -> String {
  let sample = FileManager.default.temporaryDirectory.appendingPathComponent("shutong-sample-\(getpid()).m4a")
  defer { try? FileManager.default.removeItem(at: sample) }
  let asset = AVURLAsset(url: audio)
  guard let ex = AVAssetExportSession(asset: asset, presetName: AVAssetExportPresetAppleM4A) else { return "en" }
  let start = duration > 60 ? min(duration * 0.1, duration - 40) : 0
  ex.timeRange = CMTimeRange(start: CMTime(seconds: start, preferredTimescale: 600), duration: CMTime(seconds: min(40, duration), preferredTimescale: 600))
  try? FileManager.default.removeItem(at: sample)
  try await ex.export(to: sample, as: .m4a)
  let zh = try await confidence(sample, "zh")
  let en = try await confidence(sample, "en")
  if zh.1 == 0 && en.1 == 0 { return "en" }
  return zh.0 > en.0 ? "zh" : "en"
}

func transcribe(_ input: URL, out: URL, lang wanted: String) async {
  do {
    let duration = try await exportAudio(input, to: out)
    emit(["duration": duration.isFinite ? duration : 0])
    let lang = wanted == "auto" ? try await guessLang(out, duration: duration.isFinite ? duration : 0) : wanted
    emit(["lang": lang])
    guard let loc = await localeOf(lang) else { fail("nolang") }
    let t = SpeechTranscriber(locale: loc, transcriptionOptions: [], reportingOptions: [], attributeOptions: [.audioTimeRange])
    if let req = try await AssetInventory.assetInstallationRequest(supporting: [t]) { try await req.downloadAndInstall() }
    let analyzer = SpeechAnalyzer(modules: [t])
    let file = try AVAudioFile(forReading: out)
    let collect = Task {
      // 一段结果里常有两三句; 按每个词的时间切成一句一句 (点出处时从那句开始放)
      let r2 = { (x: Double) in round(x * 100) / 100 }
      for try await r in t.results {
        var cur = ""
        var t0: Double? = nil
        var t1 = r.range.start.seconds
        func flush() {
          let s = cur.trimmingCharacters(in: .whitespacesAndNewlines)
          if !s.isEmpty { emit(["seg": [r2(t0 ?? r.range.start.seconds), r2(max(t1, t0 ?? 0)), s]]) }
          cur = ""
          t0 = nil
        }
        for run in r.text.runs {
          let piece = String(r.text[run.range].characters)
          if let tr = run.audioTimeRange {
            if t0 == nil { t0 = tr.start.seconds }
            t1 = tr.end.seconds
          }
          cur += piece
          if let last = piece.trimmingCharacters(in: .whitespaces).last, "。！？!?.".contains(last) { flush() }
        }
        flush()
      }
    }
    if let last = try await analyzer.analyzeSequence(from: file) { try await analyzer.finalizeAndFinish(through: last) }
    else { await analyzer.cancelAndFinishNow() }
    try await collect.value
    emit(["done": true])
  } catch {
    fail("bad", String(describing: error))
  }
}

// ---------- 入口 ----------

@main struct Helper {
  static func main() async {
    let a = CommandLine.arguments
    guard a.count >= 3 else { fail("usage") }
    let input = URL(fileURLWithPath: a[2])
    if !FileManager.default.fileExists(atPath: input.path) { fail("missing") }
    func opt(_ name: String) -> String? {
      guard let i = a.firstIndex(of: name), i + 1 < a.count else { return nil }
      return a[i + 1]
    }
    switch a[1] {
    case "ocr":
      let isPdf = input.pathExtension.lowercased() == "pdf"
      if isPdf {
        let pages = opt("--pages").map { $0.split(separator: ",").compactMap { Int($0) } }
        ocrPdf(input, pages: pages)
      } else {
        ocrImage(input, jpg: opt("--jpg"))
      }
    case "transcribe":
      guard a.count >= 5 else { fail("usage") }
      await transcribe(input, out: URL(fileURLWithPath: a[3]), lang: a[4])
    default:
      fail("usage")
    }
  }
}
