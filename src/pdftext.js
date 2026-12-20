// 在单独的线程里读 PDF 的字 (大的书读起来要一会儿, 不卡住窗口)。
// 给每个字块记下在第几页、PDF 坐标里的位置, 以后点出处时在原页上标黄要用。

'use strict';

const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');

if (isMainThread) {
  // file: PDF 路径; onPage(已读页数, 总页数)
  module.exports = function readPdf(file, onPage) {
    return new Promise((resolve, reject) => {
      // 打包以后这个文件在 app.asar.unpacked 里 (后台线程读不了 asar 里的文件)
      const w = new Worker(__filename.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1'), { workerData: { file } });
      w.on('message', m => {
        if (m.progress) onPage && onPage(m.progress[0], m.progress[1]);
        else if (m.error) reject(Object.assign(new Error(m.error), { code: m.code }));
        else if (m.pages) resolve(m.pages);
      });
      w.on('error', reject);
      w.on('exit', code => { if (code) reject(new Error('读 PDF 的线程退出了 ' + code)); });
    });
  };
} else {
  (async () => {
    const base = path.dirname(require.resolve('pdfjs-dist/package.json'));
    const pdfjs = await import(pathToFileURL(path.join(base, 'legacy/build/pdf.mjs')).href);
    const data = new Uint8Array(fs.readFileSync(workerData.file));
    let doc;
    let task;
    try {
      task = pdfjs.getDocument({
        data,
        cMapUrl: path.join(base, 'cmaps') + path.sep,
        cMapPacked: true,
        standardFontDataUrl: path.join(base, 'standard_fonts') + path.sep,
        wasmUrl: path.join(base, 'wasm') + path.sep,
        isEvalSupported: false,
        disableFontFace: true,
        useSystemFonts: false,
        verbosity: 0,
      });
      doc = await task.promise;
    } catch (e) {
      parentPort.postMessage({ error: String(e && e.message || e), code: e && e.name === 'PasswordException' ? 'password' : 'bad' });
      return;
    }
    const pages = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const vp = page.getViewport({ scale: 1 });
      const tc = await page.getTextContent();
      const items = [];
      for (const it of tc.items) {
        if (typeof it.str !== 'string') continue;
        const t = it.transform;
        const h = Math.hypot(t[2], t[3]) || it.height || 1;
        items.push({ str: it.str, x: t[4], y: t[5], w: it.width || 0, h, eol: !!it.hasEOL });
      }
      const vb = vp.viewBox;
      pages.push({ page: p, y0: vb[1], width: vb[2] - vb[0], height: vb[3] - vb[1], items });
      page.cleanup();
      parentPort.postMessage({ progress: [p, doc.numPages] });
    }
    await task.destroy();
    parentPort.postMessage({ pages });
  })().catch(e => parentPort.postMessage({ error: String(e && e.message || e), code: 'bad' }));
}
