// 书童的主程序: 开窗口、管笔记本和资料、拆段落算向量、问千问。

'use strict';

const { app, BrowserWindow, ipcMain, dialog, protocol, Menu, shell, nativeTheme } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');

const store = require('./store');
const settings = require('./settings');
const ollama = require('./ollama');
const readPdf = require('./pdftext');
const { chunkPdf, chunkText, units, sentences, transcriptText, ocrItems } = require('./chunk');
const extract = require('./extract');
const { runHelper, hasHelper } = require('./helper');
const { fetchPage } = require('./web');
const { BM25, tokens, normalize, retrieveAll, textLang } = require('./search');
const { buildMessages, parseAnswer, foreignRuns, focusSpan, stripCites, supportFlag, checkMessages, readVerdicts, applyChecks, parsedText, NOT_FOUND, langOf: qLang } = require('./answer');
const studio = require('./studio');
const { makePptx } = require('./slides-export');
const summary = require('./summary');

const SHOT = process.env.SHUTONG_SHOT || ''; // 自动检查: 资料放临时文件夹, 窗口不显示
if (SHOT) {
  fs.mkdirSync(SHOT, { recursive: true });
  // SHUTONG_SHOT_DATA: 用同一个临时资料夹接着测 (量准确率时先建好笔记本, 再问)
  const keep = process.env.SHUTONG_SHOT_DATA;
  if (keep && !keep.startsWith(os.tmpdir())) throw new Error('SHUTONG_SHOT_DATA 只能在临时文件夹里');
  app.setPath('userData', keep || fs.mkdtempSync(path.join(os.tmpdir(), 'shutong-test-')));
}

const strings = require('./ui/strings');
let T = strings(''); // 等 app 准备好再按设置 (或系统语言) 挑
let curLang = '';
const langOf = () => { const l = settings.get().lang; return l === 'system' ? app.getLocale() : l; };
const UI = path.join(__dirname, 'ui');
const PDFJS = path.dirname(require.resolve('pdfjs-dist/package.json'));

protocol.registerSchemesAsPrivileged([{
  scheme: 'shutong',
  privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true },
}]);

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json',
  '.wasm': 'application/wasm', '.pdf': 'application/pdf', '.jpg': 'image/jpeg', '.m4a': 'audio/mp4',
};

// 资料的种类和对应的文件扩展名 (照片、录音视频、旧 Word 要苹果电脑自带的功能)
const KINDS = {
  pdf: ['pdf'],
  docx: ['docx'],
  doc: ['doc'],
  pptx: ['pptx'],
  xlsx: ['xlsx', 'xlsm'],
  csv: ['csv'],
  txt: ['txt'],
  photo: ['jpg', 'jpeg', 'png', 'heic', 'heif', 'tif', 'tiff', 'gif', 'bmp', 'webp'],
  media: ['mp3', 'm4a', 'wav', 'aac', 'aif', 'aiff', 'flac', 'caf', 'mp4', 'mov', 'm4v'],
};
const VIDEO = ['mp4', 'mov', 'm4v'];
function kindOf(file) {
  const ext = path.extname(file).slice(1).toLowerCase();
  for (const [k, list] of Object.entries(KINDS)) {
    if (!list.includes(ext)) continue;
    if ((k === 'photo' || k === 'media') && !hasHelper()) return null;
    if (k === 'doc' && process.platform !== 'darwin') return null;
    return k;
  }
  return null;
}
const fileExts = () => Object.entries(KINDS).filter(([k]) => kindOf('x.' + KINDS[k][0])).flatMap(([, l]) => l);

function inside(base, rel) {
  const p = path.resolve(base, '.' + path.posix.normalize('/' + decodeURIComponent(rel)));
  return p === base || p.startsWith(base + path.sep) ? p : null;
}

// 照片、声音: 声音要能拖进度条 (浏览器按 Range 一段一段要)
function serveRange(file, req) {
  let st;
  try { st = fs.statSync(file); } catch { return new Response('not found', { status: 404 }); }
  const type = MIME[path.extname(file)] || 'application/octet-stream';
  const m = /bytes=(\d*)-(\d*)/.exec(req.headers.get('range') || '');
  if (!m || !m[1] && !m[2]) {
    return new Response(fs.readFileSync(file), { headers: { 'content-type': type, 'accept-ranges': 'bytes', 'content-length': String(st.size) } });
  }
  let start = m[1] ? +m[1] : Math.max(0, st.size - +m[2]);
  let end = m[1] && m[2] ? Math.min(+m[2], st.size - 1) : st.size - 1;
  if (start >= st.size) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${st.size}` } });
  end = Math.min(end, start + 8 * 1024 * 1024 - 1); // 一次最多给 8 MB
  const buf = Buffer.alloc(end - start + 1);
  const fd = fs.openSync(file, 'r');
  try { fs.readSync(fd, buf, 0, buf.length, start); } finally { fs.closeSync(fd); }
  return new Response(buf, {
    status: 206,
    headers: { 'content-type': type, 'content-range': `bytes ${start}-${end}/${st.size}`, 'accept-ranges': 'bytes', 'content-length': String(buf.length) },
  });
}

function serve(file) {
  try {
    const data = fs.readFileSync(file);
    return new Response(data, { headers: { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' } });
  } catch {
    return new Response('not found', { status: 404 });
  }
}

function handleProtocol() {
  protocol.handle('shutong', req => {
    const u = new URL(req.url);
    if (u.host !== 'app') return new Response('bad', { status: 400 });
    if (u.pathname.startsWith('/doc/')) { // 资料原件 (PDF), 跟网页同一个来源, pdf.js 才拿得到
      const [, , nb, sid] = u.pathname.split('/');
      return store.okId(nb) && store.okId(sid) ? serve(store.srcFile(nb, sid, 'pdf')) : new Response('bad', { status: 400 });
    }
    if (u.pathname.startsWith('/media/')) { // 照片 (.jpg)、录音视频的声音 (.m4a)
      const [, , nb, name] = u.pathname.split('/');
      const m = /^([0-9a-f]{10})\.(jpg|m4a)$/.exec(name || '');
      return store.okId(nb) && m ? serveRange(store.srcFile(nb, m[1], m[2]), req) : new Response('bad', { status: 400 });
    }
    const file = u.pathname.startsWith('/pdfjs/') ? inside(PDFJS, u.pathname.slice(6)) : inside(UI, u.pathname);
    return file ? serve(file) : new Response('bad', { status: 400 });
  });
}

// ---------- 笔记本 (开着的放在内存里, 改了就存) ----------

const shotMenu = []; // 自动检查要点的菜单项
const shotDirs = []; // 自动检查「选文件夹」时选的
const shotFiles = []; // 自动检查「选文件」时选的
const nbs = new Map();
function nbOf(id) {
  if (!nbs.has(id)) {
    const nb = store.load(id);
    if (!nb) throw new Error('no notebook');
    nbs.set(id, nb);
  }
  return nbs.get(id);
}

let win = null;
function send(ch, data) {
  if (win && !win.isDestroyed()) win.webContents.send(ch, data);
}

function pushSources(nb) {
  send('sources', { id: nb.id, sources: nb.sources });
}

// ---------- 放资料: 读字、拆段、算向量, 一份一份来 ----------

const queue = [];
let busy = false;

function enqueue(nbId, sid) {
  if (!queue.some(j => j.nbId === nbId && j.sid === sid)) queue.push({ nbId, sid });
  pump();
}

async function pump() {
  if (busy) return;
  busy = true;
  while (queue.length) {
    const job = queue.shift();
    try { await processSource(job.nbId, job.sid); } catch (e) { console.error('处理资料出错', e); }
  }
  busy = false;
}

const working = new Map(); // 资料编号 → AbortController (正在处理的, 删掉时停下)

// 一页上字太少 (扫描的、拍的), 要认字
const weakPage = pg => pg.items.reduce((n, it) => n + it.str.replace(/\s/g, '').length, 0) < 15;

async function pdfChunks(nbId, src, set, signal) {
  const file = store.srcFile(nbId, src.id, 'pdf');
  let lastSent = 0;
  const pages = await readPdf(file, (p, n) => {
    if (Date.now() - lastSent > 200 || p === n) { lastSent = Date.now(); set({ progress: Math.round(p / n * 100) }, false); }
  });
  src.pages = pages.length;
  const weak = pages.filter(weakPage).map(p => p.page);
  if (weak.length && hasHelper()) {
    set({ status: 'ocr', progress: 0 });
    let k = 0;
    await runHelper(['ocr', file, '--pages', weak.join(',')], o => {
      if (!o.lines) return;
      const pg = pages[o.page - 1];
      if (pg) pg.items = ocrItems(o.lines);
      k++;
      set({ progress: Math.round(k / weak.length * 100) }, false);
    }, signal);
    src.ocr = weak.length;
  }
  return chunkPdf(pages);
}

async function photoChunks(nbId, src, set, signal) {
  const jpg = store.srcFile(nbId, src.id, 'jpg');
  const orig = src.ext ? store.srcFile(nbId, src.id, 'orig.' + src.ext) : null;
  const from = fs.existsSync(jpg) ? jpg : orig;
  if (!from || !fs.existsSync(from)) throw Object.assign(new Error('原件没了'), { code: 'moved' });
  set({ status: 'ocr', progress: 0 });
  let page = null;
  await runHelper(['ocr', from, ...(from === jpg ? [] : ['--jpg', jpg])], o => { if (o.lines) page = o; }, signal);
  if (from === orig) fs.rmSync(orig, { force: true }); // 转好的 JPEG 存着就够了
  if (!page) return [];
  src.size = [page.width, page.height];
  return chunkPdf([{ page: 1, y0: 0, width: page.width, height: page.height, items: ocrItems(page.lines) }]);
}

async function mediaChunks(nbId, src, set, signal) {
  const m4a = store.srcFile(nbId, src.id, 'm4a');
  const segFile = store.srcFile(nbId, src.id, 'segs.json');
  const txt = store.srcFile(nbId, src.id, 'txt');
  if (!(fs.existsSync(m4a) && fs.existsSync(segFile) && fs.existsSync(txt))) {
    if (!src.from || !fs.existsSync(src.from)) throw Object.assign(new Error('原件没了'), { code: 'moved' });
    set({ status: 'listening', progress: 0 });
    const segs = [];
    let duration = 0;
    let lang = 'en';
    let lastSent = 0;
    await runHelper(['transcribe', src.from, m4a, 'auto'], o => {
      if (o.duration != null) duration = o.duration;
      if (o.lang) lang = o.lang;
      if (o.seg) {
        segs.push(o.seg);
        if (duration && Date.now() - lastSent > 300) { lastSent = Date.now(); set({ progress: Math.min(99, Math.round(o.seg[1] / duration * 100)) }, false); }
      }
    }, signal);
    if (!segs.length) throw Object.assign(new Error('没听到说话'), { code: 'nospeech' });
    const t = transcriptText(segs, lang);
    fs.writeFileSync(txt, t.text);
    fs.writeFileSync(segFile, JSON.stringify(t.map));
    Object.assign(src, { duration, lang });
    delete src.from; // 声音存好了, 不再用原文件
  }
  return chunkText(fs.readFileSync(txt, 'utf8'));
}

async function webChunks(nbId, src, set, signal) {
  set({ status: 'fetching', progress: 0 });
  const r = await fetchPage(src.url, { signal });
  fs.mkdirSync(path.dirname(store.srcFile(nbId, src.id, 'txt')), { recursive: true }); // 新笔记本第一份就是网页时还没有这个文件夹
  if (r.pdf) { // 链接是 PDF: 当 PDF 放
    fs.copyFileSync(r.pdf, store.srcFile(nbId, src.id, 'pdf'));
    fs.rmSync(path.dirname(r.pdf), { recursive: true, force: true });
    Object.assign(src, { kind: 'pdf', name: r.title || src.name });
    set({ status: 'reading', progress: 0 });
    return pdfChunks(nbId, src, set, signal);
  }
  const text = String(r.text || '').replace(/\r\n?/g, '\n').replace(/[ \t\u00A0]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (units(text) < 30) throw Object.assign(new Error('没找到正文'), { code: 'webempty' });
  fs.writeFileSync(store.srcFile(nbId, src.id, 'txt'), text);
  if (r.title) src.name = r.title.slice(0, 120);
  return chunkText(text);
}

async function textChunks(nbId, src) {
  const txt = store.srcFile(nbId, src.id, 'txt');
  if (['docx', 'doc', 'pptx', 'xlsx', 'csv'].includes(src.kind)) {
    const orig = store.srcFile(nbId, src.id, src.kind);
    const text = src.kind === 'docx' ? extract.readDocx(orig) : src.kind === 'pptx' ? extract.readPptx(orig, src.lang || langOf())
      : src.kind === 'xlsx' ? extract.readXlsx(orig, src.lang || langOf()) : src.kind === 'csv' ? extract.readCsv(orig) : await extract.readDoc(orig);
    fs.writeFileSync(txt, text);
  }
  return chunkText(fs.readFileSync(txt, 'utf8'), src.kind === 'pptx');
}

async function processSource(nbId, sid) {
  let nb;
  try { nb = nbOf(nbId); } catch { return; }
  const src = nb.sources.find(s => s.id === sid);
  if (!src) return;
  const set = (patch, save = true) => {
    Object.assign(src, patch);
    if (save) store.save(nb, false);
    pushSources(nb);
  };
  const ctrl = new AbortController();
  working.set(sid, ctrl);
  try {
    store.removeSummary(nbId, sid);
    set({ status: 'reading', progress: 0, error: undefined, why: undefined, sum: undefined });
    let chunks;
    if (src.kind === 'pdf') chunks = await pdfChunks(nbId, src, set, ctrl.signal);
    else if (src.kind === 'photo') chunks = await photoChunks(nbId, src, set, ctrl.signal);
    else if (src.kind === 'media') chunks = await mediaChunks(nbId, src, set, ctrl.signal);
    else if (src.kind === 'web') chunks = await webChunks(nbId, src, set, ctrl.signal);
    else chunks = await textChunks(nbId, src);
    if (!nb.sources.includes(src)) return; // 读的时候被删了
    if (!chunks.length) return set({ status: src.kind === 'pdf' || src.kind === 'photo' ? 'image' : 'failed', why: 'empty', progress: 0 });
    store.writeChunks(nbId, sid, chunks);
    set({ status: 'indexing', progress: 0, chunks: chunks.length });
    let dim = 0;
    let vecs = null;
    const BATCH = 16;
    for (let i = 0; i < chunks.length; i += BATCH) {
      const part = chunks.slice(i, i + BATCH).map(c => `${src.name}\n${c.text}`);
      const embs = await ollama.embed(part);
      if (!vecs) { dim = embs[0].length; vecs = new Float32Array(dim * chunks.length); }
      embs.forEach((e, k) => vecs.set(normalize(e), (i + k) * dim));
      if (!nb.sources.includes(src)) return;
      set({ progress: Math.round(Math.min(chunks.length, i + BATCH) / chunks.length * 100) }, false);
    }
    store.writeVecs(nbId, sid, vecs);
    set({ status: 'ready', progress: 100, dim, ver: Date.now() });
    enqueueSum(nbId, sid);
  } catch (e) {
    if (!nb.sources.includes(src) || ctrl.signal.aborted) return;
    const msg = String(e && e.message || e);
    const code = e && e.code;
    set({ status: code === 'password' ? 'password' : 'failed', why: ['moved', 'nospeech', 'noaudio', 'web', 'webempty', 'bad'].includes(code) ? code : undefined, error: msg });
  } finally {
    if (working.get(sid) === ctrl) working.delete(sid);
  }
}

// ---------- 摘要: 资料处理好以后在后台写 (summary.js); 有人提问、生成报告时让开, 等会儿接着写 ----------

const SUM_BUDGET = Number(process.env.SHUTONG_SUM_BUDGET) || 4500; // 第一层每批多少词元 (检查时调小, 短资料也分几层)
const SUM_UP = Number(process.env.SHUTONG_SUM_UP) || 3000;         // 往上合时每批多少
const sumQueue = [];
let sumBusy = false;  // 排着队的在写
let sumIn = false;    // 正在写一份 (还没写完这一步)
let sumCtrl = null;   // 正在问千问的那一下
let sumPaused = false; // 搬资料文件夹时停下
const sleep = ms => new Promise(r => setTimeout(r, ms));
const othersBusy = () => sumPaused || busy || queue.length > 0 || asking.size > 0 || making.size > 0;
const sumLang = () => (/^zh/i.test(langOf()) ? 'zh' : 'en');

function enqueueSum(nbId, sid) {
  if (!sumQueue.some(j => j.nbId === nbId && j.sid === sid)) sumQueue.push({ nbId, sid });
  pumpSum();
}

// 有人提问、生成报告: 正在写的这一批停下 (等会儿重写这一批)
function yieldSum() {
  if (sumCtrl) sumCtrl.abort();
}

async function pumpSum() {
  if (sumBusy) return;
  sumBusy = true;
  try {
    while (sumQueue.length) {
      while (othersBusy()) await sleep(400);
      const job = sumQueue[0];
      let r;
      sumIn = true;
      try { r = await summarize(job.nbId, job.sid); } catch (e) { console.error('写摘要出错', e); r = 'failed'; } finally { sumIn = false; }
      if (r === 'yield') continue;
      sumQueue.shift();
      if (r === 'failed') {
        try {
          const nb = nbOf(job.nbId);
          const src = nb.sources.find(s => s.id === job.sid);
          if (src) { src.sum = 'failed'; store.save(nb, false); pushSources(nb); }
        } catch {}
      }
    }
  } finally {
    sumBusy = false;
  }
}

function sumProgress(sum, first) {
  const done = (sum.levels[0] || []).length;
  if (done < first) return Math.min(99, Math.round(done / first * (first > 1 ? 90 : 99)));
  return Math.min(99, 90 + 3 * (sum.levels.length - 1));
}

// 一步一步写 (每写好一批就存), 程序关了下次打开接着写; 返回 'done'、'yield' (让开了)、'gone' (资料没了)
async function summarize(nbId, sid) {
  let nb;
  try { nb = nbOf(nbId); } catch { return 'gone'; }
  const src = nb.sources.find(s => s.id === sid);
  if (!src || src.status !== 'ready') return 'gone';
  const set = patch => { Object.assign(src, patch); store.save(nb, false); pushSources(nb); };
  const chunks = store.readChunks(nbId, sid);
  if (!chunks.length) return 'gone';
  let sum = store.readSummary(nbId, sid);
  if (sum && sum.done && sum.chunks === chunks.length) { if (src.sum !== 'done') set({ sum: 'done' }); return 'done'; }
  if (!sum || sum.chunks !== chunks.length) sum = { v: 1, lang: sumLang(), chunks: chunks.length, levels: [] };
  const costs = chunks.map(c => studio.estTokens(c.text));
  const first = summary.groups(costs, SUM_BUDGET).length;
  set({ sum: { p: sumProgress(sum, first) } });
  for (;;) {
    if (!nb.sources.includes(src) || nbs.get(nbId) !== nb) return 'gone';
    if (othersBusy()) return 'yield';
    const step = summary.nextStep(sum.levels, costs, SUM_BUDGET, SUM_UP);
    if (!step) break;
    let items;
    let cite;
    let a;
    let b;
    if (step.level === 0) {
      const at = [];
      for (let i = step.from; i <= step.to; i++) if (!summary.isReference(chunks[i].text)) at.push(i);
      items = at.map(i => ({ text: chunks[i].text, page: chunks[i].page || 0 }));
      cite = n => (at[n - 1] != null ? [at[n - 1]] : null);
      a = step.from;
      b = step.to;
    } else {
      const below = sum.levels[step.level - 1];
      const flat = below.slice(step.from, step.to + 1).flatMap((n, j) => n.sents.map(x => ({ ...x, part: j })));
      items = flat.map(x => ({ text: x.t, part: x.part }));
      cite = n => (flat[n - 1] ? flat[n - 1].c : null);
      a = below[step.from].a;
      b = below[step.to].b;
    }
    let node = { a, b, sents: [] };
    if (items.length) {
      const ctrl = new AbortController();
      sumCtrl = ctrl;
      try {
        const passages = items.map(x => ({ name: src.name, page: x.page, text: x.text }));
        const text = await ollama.chat(summary.sumMessages(items, { name: src.name, lang: sum.lang, whole: step.whole }), () => {}, ctrl.signal, 900);
        const parsed = parseAnswer(text, passages, { mark: true });
        await check(parsed, passages, sum.lang, ctrl.signal, () => {}, { cited: true });
        if (ctrl.signal.aborted) return 'yield';
        node = summary.makeNode(parsed, cite, a, b);
        if (node.sents.length) {
          const [v] = await ollama.embed([`${src.name}\n${summary.nodeText(node)}`], ctrl.signal);
          node.v = Buffer.from(normalize(v).buffer).toString('base64');
        }
      } catch (e) {
        if (ctrl.signal.aborted) return 'yield';
        throw e;
      } finally {
        if (sumCtrl === ctrl) sumCtrl = null;
      }
    }
    if (!nb.sources.includes(src) || nbs.get(nbId) !== nb) return 'gone';
    (sum.levels[step.level] = sum.levels[step.level] || []).push(node);
    store.writeSummary(nbId, sid, sum);
    set({ sum: { p: sumProgress(sum, first) } });
  }
  sum.done = true;
  store.writeSummary(nbId, sid, sum);
  sums.delete(nbId + '/' + sid);
  set({ sum: 'done' });
  return 'done';
}

// ---------- 找段落用的索引 (每个笔记本一份, 资料变了重建) ----------

// 写好摘要的资料, 摘要的每个节点 (一部分的、整份的) 也放进来: 问「讲了什么」这种问题时能找到
const indexes = new Map();
const sums = new Map(); // 笔记本编号/资料编号 → 写好的摘要 (读一次留着)
function sumOf(nbId, src) {
  if (src.sum !== 'done') return null;
  const k = nbId + '/' + src.id;
  if (!sums.has(k)) sums.set(k, store.readSummary(nbId, src.id));
  const s = sums.get(k);
  return s && s.done ? s : null;
}
const pagesOf = (cs, node) => {
  const p = cs[node.a] && cs[node.a].page;
  const q = cs[node.b] && cs[node.b].page;
  return p && q ? (p === q ? String(p) : `${p}–${q}`) : '';
};
function indexOf(nb) {
  const ready = nb.sources.filter(s => s.status === 'ready');
  const key = ready.map(s => s.id + ':' + s.chunks + ':' + (s.ver || 0) + ':' + (s.sum === 'done' ? 's' : '')).join(',');
  const old = indexes.get(nb.id);
  if (old && old.key === key) return old;
  const chunks = [];
  const parts = [];
  let dim = 0;
  for (const s of ready) {
    const cs = store.readChunks(nb.id, s.id);
    const v = store.readVecs(nb.id, s.id);
    if (!v || !cs.length) continue;
    const d = v.length / cs.length;
    if (dim && d !== dim) continue;
    dim = d;
    cs.forEach((c, i) => chunks.push(c.last ? { sid: s.id, i, text: c.text, page: c.page || 0, last: c.last, lang: textLang(c.text) } : { sid: s.id, i, text: c.text, page: c.page || 0, lang: textLang(c.text) }));
    parts.push(v);
    const sum = sumOf(nb.id, s);
    if (!sum) continue;
    const top = sum.levels.length - 1;
    sum.levels.forEach((lv, level) => lv.forEach((node, k) => {
      if (!node.v || !node.sents.length) return;
      const b = Buffer.from(node.v, 'base64'); // 小的 Buffer 是从一大块里分出来的, 不能直接拿 .buffer
      const nv = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
      if (nv.length !== dim) return;
      chunks.push({ sid: s.id, s: [level, k], a: node.a, text: summary.nodeText(node), page: (cs[node.a] && cs[node.a].page) || 0, sum: level === top ? 'whole' : 'part', pages: pagesOf(cs, node) });
      parts.push(nv);
    }));
  }
  const vecs = new Float32Array(chunks.length * dim);
  let o = 0;
  for (const v of parts) { vecs.set(v, o); o += v.length; }
  const idx = { key, chunks, dim, vecs, bm25: new BM25(chunks.map(c => tokens(c.text))) };
  indexes.set(nb.id, idx);
  return idx;
}

// ---------- 核对: 写完以后一句一句问千问, 资料里有没有依据; 有的补上编号, 没有的去掉 ----------

// subset: 只带上句子标了的那几段和最相关的三段 (提问的资料是按相关排好的), 快一点; cited: 只带句子标了的那几段
async function check(parsed, passages, lang, signal, onStep, { subset = false, cited = false } = {}) {
  const todo = [];
  for (const b of parsed.blocks) for (const x of b.items) if (x.claim) todo.push(x);
  let only = null;
  if (subset || cited) {
    const s = new Set(cited ? [] : [1, 2, 3].filter(n => n <= passages.length));
    for (const x of todo) for (const c of x.cites) s.add(c);
    only = [...s].sort((a, b) => a - b);
    if (!only.length) return { claims: todo.length, dropped: 0 }; // 一句都没标出处: 不用问 (没出处的句子不要)
  }
  const contentOf = x => x.text.replace(/\*\*/g, '').trim();
  const BATCH = 25;
  for (let k = 0; k < todo.length; k += BATCH) {
    if (signal.aborted) break;
    const part = todo.slice(k, k + BATCH);
    onStep(k, todo.length);
    let vs = [];
    try {
      const text = await ollama.chat(checkMessages(part.map(x => (x.q ? x.q + ' ' : '') + contentOf(x)), passages, lang, only), t => {
        onStep(k + readVerdicts(t, part.length, passages.length).filter(Boolean).length, todo.length);
      }, signal, 24 * part.length + 40);
      vs = readVerdicts(text, part.length, passages.length);
    } catch (e) {
      if (signal.aborted) break;
    }
    part.forEach((x, j) => {
      const v = vs[j];
      if (!v) return; // 没问成、没回答到: 照原样留着 (该划线的还划线)
      if (!v.ok) { x.drop = true; return; }
      if (v.cites.length) {
        // 核对给的出处: 原来没标的补上; 原来标的数字对不上、核对给的对得上就换; 都对得上就合在一起 (原来的在前)
        const flagOf = cs => supportFlag(contentOf(x), cs.map(c => passages[c - 1].text));
        if (!x.cites.length) x.cites = v.cites;
        else if (flagOf(x.cites)) { if (!flagOf(v.cites)) x.cites = v.cites; }
        else if (!flagOf(v.cites)) x.cites = [...new Set([...x.cites, ...v.cites])];
      }
      if (!x.cites.length) return;
      const f = supportFlag(contentOf(x), x.cites.map(c => passages[c - 1].text));
      if (f) x.flag = f;
      else delete x.flag;
    });
  }
  const dropped = applyChecks(parsed);
  return { claims: todo.length, dropped };
}

// ---------- 提问 ----------

const asking = new Map(); // 笔记本编号 → AbortController

// 勾上的资料 (nb.off 里记着没勾的)
const pickedOf = nb => new Set(nb.sources.filter(s => s.status === 'ready' && !(nb.off || []).includes(s.id)).map(s => s.id));
const passageOf = (nb, c) => {
  const name = (nb.sources.find(s => s.id === c.sid) || {}).name || '';
  return c.s ? { sid: c.sid, s: c.s, page: c.page, name, text: c.text, sum: c.sum, pages: c.pages } : { sid: c.sid, i: c.i, page: c.page, last: c.last, name, text: c.text };
};
const refOf = p => (p.s ? { sid: p.sid, s: p.s, page: p.page } : { sid: p.sid, i: p.i, page: p.page });

// 中文问题的回答里照抄了英文资料的整句 (或者英文回答里照抄了中文): 这几段翻过来 (之后照样核对)
async function fixForeign(text, lang, signal) {
  const runs = foreignRuns(text, lang);
  if (!runs.length) return text;
  const sys = lang === 'zh'
    ? '把用户给的每一段翻成中文。人名、书名照原文写。每段一行，按原来的顺序，前面写编号「1. 」，不要别的话。'
    : 'Translate each numbered passage the user gives into English. Keep names as written. One line per passage, in order, starting with its number like "1. ", and nothing else.';
  try {
    const out = await ollama.chat([
      { role: 'system', content: sys },
      { role: 'user', content: runs.map((r, k) => `${k + 1}. ${r.text}`).join('\n') },
    ], () => {}, signal, 120 * runs.length + 40);
    const got = new Map();
    for (const line of String(out || '').split('\n')) {
      const m = /^\s*(\d+)\s*[.、．:：)]\s*(.+)$/.exec(line);
      if (m && m[2].trim()) got.set(+m[1], m[2].trim());
    }
    if (runs.some((r, k) => !got.has(k + 1))) return text; // 没翻全: 照原样
    let s = text;
    for (let k = runs.length - 1; k >= 0; k--) s = s.slice(0, runs[k].start) + got.get(k + 1) + s.slice(runs[k].end);
    return s;
  } catch (e) {
    if (signal && signal.aborted) throw e;
    return text;
  }
}

// 把问题翻成资料的语言 (只用来找段落, 不给人看); 翻不了就不翻
async function translateQuery(q, to, signal) {
  const name = to === 'zh' ? 'Chinese' : 'English';
  try {
    const out = await ollama.chat([
      { role: 'system', content: `Translate the user's question into ${name}. Keep names, numbers and terms accurate (use the standard ${name} names for people, places, events and terms). Output only the translated question.` },
      { role: 'user', content: q },
    ], () => {}, signal, 80);
    return String(out || '').trim().slice(0, 400);
  } catch (e) {
    if (signal && signal.aborted) throw e;
    return '';
  }
}

async function ask(nbId, question) {
  const nb = nbOf(nbId);
  const idx = indexOf(nb);
  const picked = pickedOf(nb);
  if (!idx.chunks.length || !picked.size) throw new Error('nosources');
  const allow = Uint8Array.from(idx.chunks, c => (picked.has(c.sid) && !c.s ? 1 : 0));
  const allowSum = Uint8Array.from(idx.chunks, c => (picked.has(c.sid) && c.s ? 1 : 0));
  const ctrl = new AbortController();
  asking.set(nbId, ctrl);
  yieldSum();
  const msg = { id: store.newId(), q: question, a: '', at: Date.now(), refs: [] };
  try {
    const last = nb.chat[nb.chat.length - 1];
    const rq = units(question) < 12 && last ? last.q + '\n' + question : question; // 「那晚上呢」这种接着上一句问
    const lang = qLang(question);
    const qs = [{ text: rq, vec: normalize(await ollama.embedQuery(rq, ctrl.signal)) }];
    // 勾上的资料里有跟问题不同语言的 (中文问英文资料): 问题先翻成那种语言, 两种问法一起找
    // (2026-12-20 评测: 答案那段在前 7 段里的从 94% 到 100%; 专有名词像「雾月政变」↔ Brumaire 只靠按意思找不到)
    const other = lang === 'zh' ? 'en' : 'zh';
    if (idx.chunks.some((c, k) => allow[k] && c.lang === other)) {
      const tr = await translateQuery(rq, other, ctrl.signal);
      if (tr) qs.push({ text: tr, vec: normalize(await ollama.embedQuery(tr, ctrl.signal)) });
    }
    // 摘要另外挑 2 个放在前面 (摘要讲的是一大块, 问「讲了什么」「总结」这种时用得上), 原文挑 7 段; 没有摘要就原文 8 段
    const hasSum = allowSum.some(Boolean);
    const top = [...(hasSum ? retrieveAll(idx, qs, 2, allowSum) : []), ...retrieveAll(idx, qs, hasSum ? 7 : 8, allow)];
    const passages = top.map(k => passageOf(nb, idx.chunks[k]));
    msg.refs = passages.map(refOf);
    send('answer', { id: nbId, msg: msg.id, q: question, refs: msg.refs, text: '' });
    let history = nb.chat.slice(-2).map(m => ({ q: m.q, a: m.a }));
    const cost = list => list.reduce((n, t) => n + studio.estTokens(t), 0);
    const room = 5600 - cost(passages.map(p => p.text)) - studio.estTokens(question);
    while (history.length && cost(history.flatMap(h => [h.q, h.a])) > room) history.shift();
    try {
      msg.a = await ollama.chat(buildMessages(question, passages, history), text => {
        msg.a = text;
        send('answer', { id: nbId, msg: msg.id, text });
      }, ctrl.signal);
    } catch (e) {
      if (!ctrl.signal.aborted) throw e;
      msg.stopped = true;
    }
    if (!msg.stopped) {
      const fixed = await fixForeign(msg.a, lang, ctrl.signal);
      if (fixed !== msg.a) send('answer', { id: nbId, msg: msg.id, text: (msg.a = fixed) });
    }
    msg.parsed = parseAnswer(msg.a, passages, { stopped: !!msg.stopped, mark: !msg.stopped });
    if (!msg.stopped && !msg.parsed.notFound) {
      const r = await check(msg.parsed, passages, lang, ctrl.signal, (k, n) => send('answer', { id: nbId, msg: msg.id, checking: [k, n] }), { subset: true });
      if (r.dropped && r.dropped >= r.claims) { // 说的全都找不到依据
        msg.a = NOT_FOUND[lang];
        msg.parsed = parseAnswer(msg.a, passages);
      } else if (r.dropped) msg.a = parsedText(msg.parsed);
    }
    nb.chat.push(msg);
    store.save(nb);
    return msg;
  } finally {
    asking.delete(nbId);
  }
}

// ---------- Studio: 报告、思维导图 ----------

const making = new Map(); // 笔记本编号 → { ctrl, job }

async function make(nbId, kind, type, job) {
  const nb = nbOf(nbId);
  const idx = indexOf(nb);
  if (!idx.chunks.length) throw new Error('nosources');
  if (making.has(nbId)) throw new Error('busy');
  const picked = pickedOf(nb);
  if (!picked.size) throw new Error('nosources');
  const ctrl = new AbortController();
  making.set(nbId, { ctrl, job });
  yieldSum();
  try {
    const lang = /^zh/i.test(langOf()) ? 'zh' : 'en';
    const budget = kind === 'map' ? 5200 : 4600;
    const srcs = nb.sources.filter(s => picked.has(s.id)).map(s => ({ sid: s.id, chunks: store.readChunks(nb.id, s.id), sum: sumOf(nb.id, s) }));
    const units = summary.pickUnits(srcs, budget);
    const keyOf = u => (u.level != null ? `${u.sid}:s${u.level}:${u.k}` : `${u.sid}:${u.i}`);
    const at = new Map();
    idx.chunks.forEach((c, k) => at.set(c.s ? `${c.sid}:s${c.s[0]}:${c.s[1]}` : `${c.sid}:${c.i}`, k));
    let ks = units.map(u => at.get(keyOf(u))).filter(k => k != null);
    // 按意思挑有代表性的 (pool 里挑, 不超过 room)
    const choose = (pool, room) => {
      const sub = { chunks: pool.map(k => idx.chunks[k]), dim: idx.dim, vecs: new Float32Array(pool.length * idx.dim) };
      pool.forEach((k, j) => sub.vecs.set(idx.vecs.subarray(k * idx.dim, (k + 1) * idx.dim), j * idx.dim));
      return studio.pickPassages(sub, room, nb.sources.map(s => s.id)).map(j => pool[j]);
    };
    const used = units.reduce((n, u) => n + u.t, 0);
    if (used > budget) ks = choose(ks, budget); // 还是太多
    else if (ks.some(k => idx.chunks[k].s) && budget - used > 600) {
      // 用了摘要还有地方: 再挑几段有代表性的原文, 讲得具体一点
      const have = new Set(ks);
      const pool = [];
      idx.chunks.forEach((c, k) => { if (!c.s && picked.has(c.sid) && !have.has(k) && !summary.isReference(c.text)) pool.push(k); });
      if (pool.length) ks = ks.concat(choose(pool, budget - used));
      const order = nb.sources.map(s => s.id);
      const pos = k => { const c = idx.chunks[k]; return order.indexOf(c.sid) * 1e7 + (c.s ? c.a * 10 : c.i * 10 + 1); };
      ks.sort((x, y) => pos(x) - pos(y));
    }
    const passages = ks.map(k => passageOf(nb, idx.chunks[k]));
    const refs = passages.map(refOf);
    const item = { id: store.newId(), kind, at: Date.now(), lang, n: passages.length, of: srcs.reduce((n, s) => n + s.chunks.length, 0) };
    if (kind === 'report') {
      const text = await ollama.chat(studio.reportMessages(type, passages, lang), t => send('studio', { id: nbId, job, text: t, refs }), ctrl.signal, 2400);
      const { title, body } = studio.splitTitle(text);
      const parsed = parseAnswer(body, passages, { mark: true });
      const r = await check(parsed, passages, lang, ctrl.signal, (k, n) => send('studio', { id: nbId, job, checking: [k, n] }));
      if (ctrl.signal.aborted) throw new Error('aborted');
      Object.assign(item, { type, title, a: r.dropped ? parsedText(parsed) : body, refs, parsed });
    } else if (kind === 'slides') {
      const text = await ollama.chat(studio.slidesMessages(type, passages, lang), t => send('studio', { id: nbId, job, text: t, refs }), ctrl.signal, 2400);
      const { title, body } = studio.splitTitle(text);
      const parsed = parseAnswer(body, passages, { mark: true });
      await check(parsed, passages, lang, ctrl.signal, (k, n) => send('studio', { id: nbId, job, checking: [k, n] }));
      if (ctrl.signal.aborted) throw new Error('aborted');
      const slides = studio.toSlides(parsed);
      if (slides.length < 2) throw new Error('empty');
      Object.assign(item, { type, title: title || nb.name, slides, refs });
    } else {
      const text = await ollama.chat(studio.mapMessages(passages, lang), t => send('studio', { id: nbId, job, text: t }), ctrl.signal, 1200);
      const tree = studio.parseOutline(text, nb.name);
      if (!tree || studio.countNodes(tree) < 4) throw new Error('empty');
      Object.assign(item, { title: tree.t, tree });
    }
    nb.studio.unshift(item);
    store.save(nb);
    return item;
  } finally {
    making.delete(nbId);
  }
}

// 回答标的是摘要: 从那几句摘要依据的原文段里, 挑跟这句回答意思最近的那段
async function chunkOfSummary(id, sid, [level, k], sentence) {
  const nb = nbOf(id);
  const src = nb.sources.find(x => x.id === sid);
  const sum = src && sumOf(id, src);
  const node = sum && sum.levels[level] && sum.levels[level][k];
  if (!node) return -1;
  const cand = [...new Set(node.sents.flatMap(x => x.c))];
  if (cand.length < 2 || !sentence) return cand.length ? cand[0] : node.a;
  try {
    const vecs = store.readVecs(id, sid);
    const dim = vecs.length / store.readChunks(id, sid).length;
    const q = normalize(await ollama.embedQuery(stripCites(sentence)));
    let best = cand[0];
    let bestScore = -Infinity;
    for (const i of cand) {
      let v = 0;
      for (let j = 0; j < dim; j++) v += vecs[i * dim + j] * q[j];
      if (v > bestScore) { bestScore = v; best = i; }
    }
    return best;
  } catch {
    return cand[0];
  }
}

// 这句回答对应原文哪几行: 先按字比; 比不出来 (比如中文回答、英文原文) 就让找段落的小模型按意思比
const FOCUS_TASK = 'Given a statement, retrieve the passage that states the same fact';
async function focusOf(pieces, sentence) {
  const f = focusSpan(pieces, sentence);
  if (f || pieces.length < 2) return f;
  const wins = [];
  for (let a = 0; a < pieces.length; a++) for (let b = a; b < Math.min(pieces.length, a + 3); b++) wins.push([a, b]);
  if (wins.length > 150) return null;
  try {
    const q = normalize(await ollama.embedQuery(stripCites(sentence), undefined, FOCUS_TASK));
    const vs = await ollama.embed(wins.map(([a, b]) => pieces.slice(a, b + 1).join(' ')));
    let best = null;
    let bestScore = -1;
    vs.forEach((v, k) => {
      const u = normalize(v);
      let s = 0;
      for (let j = 0; j < u.length; j++) s += u[j] * q[j];
      s -= 0.015 * (wins[k][1] - wins[k][0]); // 一样像就挑短的
      if (s > bestScore) { bestScore = s; best = wins[k]; }
    });
    return bestScore > 0.3 ? best : null;
  } catch {
    return null;
  }
}

// ---------- 设置 ----------

let defaultRoot = '';
let pickedDir = null;

const busyNow = () => busy || queue.length > 0 || asking.size > 0 || making.size > 0;
const tilde = p => { const h = os.homedir(); return p === h || p.startsWith(h + path.sep) ? '~' + p.slice(h.length) : p; };
const insideOf = (a, b) => a === b || a.startsWith(b + path.sep);

function settingsView() {
  const s = settings.get();
  return { ...s, dataPath: tilde(store.where()), isDefault: !s.dataDir };
}

function applySettings() {
  const s = settings.get();
  ollama.setChatModel(s.model);
  nativeTheme.themeSource = s.theme;
  const lang = langOf();
  if (lang !== curLang) {
    curLang = lang;
    T = strings(lang);
    appMenu();
  }
  if (win && !win.isDestroyed()) win.setBackgroundColor(nativeTheme.shouldUseDarkColors ? '#1a1916' : '#faf8f3');
}

// 用户挑的文件夹 → 真正放笔记本的文件夹: 挑的就是书童的文件夹 (名字是书童、或者里面已经有笔记本) 就直接用, 不然在里面建一个
function rootFor(picked) {
  const b = path.basename(picked);
  if (b === '书童' || b === 'Shutong') return picked;
  try {
    if (fs.readdirSync(picked).some(n => store.okId(n) && fs.existsSync(path.join(picked, n, 'notebook.json')))) return picked;
  } catch {}
  return path.join(picked, T.appName);
}

// 把笔记本一本一本拷到新地方, 都拷好了才删旧的; 中途出错就把拷了一半的删掉, 旧的不动
async function moveData(target) {
  const from = path.resolve(store.where());
  target = path.resolve(target);
  if (target === from) return;
  if (insideOf(target, from) || insideOf(from, target)) throw new Error(T.moveInside);
  await fsp.mkdir(target, { recursive: true });
  if (!fs.existsSync(from)) return; // 原来的地方找不到了 (硬盘拔了), 直接换
  const moved = [];
  try {
    for (const id of await fsp.readdir(from)) {
      if (!store.okId(id) || fs.existsSync(path.join(target, id))) continue;
      moved.push(id);
      await fsp.cp(path.join(from, id), path.join(target, id), { recursive: true, errorOnExist: true, force: false });
    }
  } catch (e) {
    for (const id of moved) await fsp.rm(path.join(target, id), { recursive: true, force: true });
    throw e;
  }
  for (const id of moved) await fsp.rm(path.join(from, id), { recursive: true, force: true });
}

// ---------- 对话框 ----------

async function confirm(text, okLabel) {
  if (SHOT) return true;
  const r = await dialog.showMessageBox(win, { type: 'warning', message: text, buttons: [okLabel, T.cancel], defaultId: 1, cancelId: 1 });
  return r.response === 0;
}

function addFiles(nb, files) {
  const added = [];
  for (const f of files) {
    const kind = typeof f === 'string' && kindOf(f);
    if (!kind || !fs.existsSync(f) || !fs.statSync(f).isFile()) continue;
    const sid = store.newId();
    const ext = path.extname(f).slice(1).toLowerCase();
    const src = { id: sid, kind, name: path.basename(f, path.extname(f)), added: Date.now(), status: 'reading', progress: 0 };
    fs.mkdirSync(path.dirname(store.srcFile(nb.id, sid, 'txt')), { recursive: true });
    try {
      if (kind === 'pdf') fs.copyFileSync(f, store.srcFile(nb.id, sid, 'pdf'));
      else if (kind === 'txt') fs.writeFileSync(store.srcFile(nb.id, sid, 'txt'), extract.readTxt(f));
      else if (kind === 'photo') { src.ext = ext; fs.copyFileSync(f, store.srcFile(nb.id, sid, 'orig.' + ext)); }
      else if (kind === 'media') { src.from = f; if (VIDEO.includes(ext)) src.video = true; } // 视频可能很大: 不拷, 只存听写出来的声音
      else { fs.copyFileSync(f, store.srcFile(nb.id, sid, kind)); if (kind === 'pptx' || kind === 'xlsx') src.lang = langOf(); }
    } catch { store.removeSource(nb.id, sid); continue; }
    nb.sources.push(src);
    added.push(src);
  }
  if (added.length) {
    store.save(nb);
    pushSources(nb);
    for (const s of added) enqueue(nb.id, s.id);
  }
  return nb.sources;
}

function ipc() {
  const h = (ch, fn) => ipcMain.handle(ch, (e, ...a) => fn(...a));
  h('status', () => ollama.status());
  ipcMain.on('lang', e => { e.returnValue = langOf(); });
  ipcMain.on('shot', e => { e.returnValue = !!SHOT; }); // 自动检查: 放映不真的铺满屏幕
  h('set:get', () => settingsView());
  h('set:set', patch => {
    const p = {};
    for (const k of ['model', 'flags', 'lang', 'theme']) if (patch && k in patch) p[k] = patch[k];
    settings.set(p);
    applySettings();
    return settingsView();
  });
  h('set:models', async () => {
    try { return { list: await ollama.chatModels() }; } catch { return { down: true }; }
  });
  h('set:pickDir', async () => {
    if (busyNow()) return { error: 'busy' };
    let dir;
    if (SHOT) dir = shotDirs.shift();
    else {
      const r = await dialog.showOpenDialog(win, { title: T.pickFolder, buttonLabel: T.useFolder, properties: ['openDirectory', 'createDirectory'] });
      dir = r.canceled ? null : r.filePaths[0];
    }
    if (!dir) return null;
    pickedDir = dir;
    return { ok: true };
  });
  h('set:moveData', async which => { // 'default' 或 'picked' (刚才选的文件夹)
    if (busyNow()) return { error: 'busy' };
    let target;
    if (which === 'default') target = defaultRoot;
    else if (which === 'picked' && pickedDir) target = rootFor(pickedDir);
    else return null;
    pickedDir = null;
    sumPaused = true;
    yieldSum();
    try {
      while (sumIn) await sleep(100);
      await moveData(target);
    } catch (e) { return { error: String(e && e.message || e) }; } finally { sumPaused = false; }
    nbs.clear();
    indexes.clear();
    sums.clear();
    const isDefault = path.resolve(target) === path.resolve(defaultRoot);
    store.init(target, { external: !isDefault });
    settings.set({ dataDir: isDefault ? null : target });
    return settingsView();
  });
  h('nb:list', () => store.list());
  h('nb:create', name => store.create(String(name || '').trim() || T.untitled));
  h('nb:open', id => {
    const nb = nbOf(id);
    // 上次没处理完 (程序关了) 的接着来
    for (const s of nb.sources) if (['reading', 'ocr', 'listening', 'fetching', 'indexing'].includes(s.status) && !working.has(s.id)) enqueue(id, s.id);
    // 摘要没写完的接着写 (上次没写成的也再试: 多半是当时 Ollama 没开)
    for (const s of nb.sources) if (s.status === 'ready' && s.sum !== 'done') enqueueSum(id, s.id);
    return nb;
  });
  h('nb:rename', (id, name) => {
    const nb = nbOf(id);
    nb.name = String(name || '').trim() || nb.name;
    store.save(nb);
    return nb.name;
  });
  h('nb:delete', async id => {
    const nb = nbOf(id);
    if (!(await confirm(T.deleteNotebookQ(nb.name), T.delete))) return false;
    const c = asking.get(id);
    if (c) c.abort();
    const mk = making.get(id);
    if (mk) mk.ctrl.abort();
    for (const s of nb.sources) { const w = working.get(s.id); if (w) w.abort(); }
    if (sumIn && sumQueue[0] && sumQueue[0].nbId === id) yieldSum(); // 停下以后它自己发现笔记本没了
    nbs.delete(id);
    indexes.delete(id);
    for (let i = queue.length - 1; i >= 0; i--) if (queue[i].nbId === id) queue.splice(i, 1);
    store.remove(id);
    return true;
  });
  h('src:addFiles', async (id, files) => {
    const nb = nbOf(id);
    if (!files) {
      if (SHOT) files = shotFiles.splice(0);
      else {
        const r = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'], filters: [{ name: T.fileFilter, extensions: fileExts() }] });
        if (r.canceled) return nb.sources;
        files = r.filePaths;
      }
    }
    return addFiles(nb, Array.isArray(files) ? files : []);
  });
  h('src:addLink', (id, link) => {
    const nb = nbOf(id);
    let u;
    try {
      const s = String(link || '').trim();
      u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(s) ? s : 'https://' + s);
    } catch { return { error: 'badlink' }; }
    if (!/^https?:$/.test(u.protocol) || !u.hostname) return { error: 'badlink' };
    const sid = store.newId();
    nb.sources.push({ id: sid, kind: 'web', url: u.href, name: u.hostname.replace(/^www\./, ''), added: Date.now(), status: 'reading', progress: 0 });
    store.save(nb);
    pushSources(nb);
    enqueue(id, sid);
    return { sources: nb.sources };
  });
  h('src:media', (id, sid) => {
    try { return JSON.parse(fs.readFileSync(store.srcFile(id, sid, 'segs.json'), 'utf8')); } catch { return []; }
  });
  h('open:link', url => {
    try { const u = new URL(url); if (/^https?:$/.test(u.protocol)) shell.openExternal(u.href); } catch {}
    return true;
  });
  h('src:addText', (id, title, text) => {
    const nb = nbOf(id);
    text = String(text || '');
    if (!text.trim()) return nb.sources;
    const sid = store.newId();
    const file = store.srcFile(id, sid, 'text');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    const name = String(title || '').trim() || text.trim().split('\n')[0].slice(0, 30);
    nb.sources.push({ id: sid, kind: 'text', name, added: Date.now(), status: 'reading', progress: 0 });
    store.save(nb);
    pushSources(nb);
    enqueue(id, sid);
    return nb.sources;
  });
  h('src:delete', async (id, sid) => {
    const nb = nbOf(id);
    const src = nb.sources.find(s => s.id === sid);
    if (!src || !(await confirm(T.deleteSourceQ(src.name), T.delete))) return nb.sources;
    nb.sources = nb.sources.filter(s => s !== src);
    const w = working.get(sid);
    if (w) w.abort();
    for (let i = queue.length - 1; i >= 0; i--) if (queue[i].sid === sid) queue.splice(i, 1);
    if (sumIn && sumQueue[0] && sumQueue[0].sid === sid) yieldSum();
    store.removeSource(id, sid);
    store.save(nb);
    pushSources(nb);
    return nb.sources;
  });
  h('src:retry', (id, sid) => { enqueue(id, sid); return true; });
  // 勾上 / 不勾: sids 这几份 (全选时是全部); nb.off 记着没勾的
  h('src:pick', (id, sids, on) => {
    const nb = nbOf(id);
    const off = new Set(nb.off || []);
    for (const sid of Array.isArray(sids) ? sids : []) if (on) off.delete(sid); else if (nb.sources.some(s => s.id === sid)) off.add(sid);
    nb.off = [...off];
    store.save(nb, false);
    return nb.off;
  });
  // 整份资料的摘要 (打开资料时显示): { parsed, refs }, 没写好是 null
  h('src:summary', (id, sid) => {
    const nb = nbOf(id);
    const src = nb.sources.find(s => s.id === sid);
    const top = src && summary.topNode(sumOf(id, src));
    if (!top || !top.sents.length) return null;
    const cs = store.readChunks(id, sid);
    const refs = [];
    const items = top.sents.map(x => ({
      text: x.t,
      cites: x.c.map(i => {
        let k = refs.findIndex(r => r.i === i);
        if (k < 0) { refs.push({ sid, i, page: (cs[i] && cs[i].page) || 0 }); k = refs.length - 1; }
        return k + 1;
      }),
    }));
    return { parsed: { blocks: [{ kind: 'p', mark: '', items }] }, refs };
  });
  // sentence: 点的是回答里哪一句的出处; 找出原文里最对得上的那几行 (focus)
  h('src:chunk', async (id, sid, i, sentence, s) => {
    if (Array.isArray(s)) i = await chunkOfSummary(id, sid, s, sentence);
    const c = store.readChunks(id, sid)[i];
    if (!c || !sentence) return c || null;
    if (c.rects && c.lt) c.focus = await focusOf(c.lt, sentence);
    else if (c.start != null) {
      try {
        const nb = nbOf(id);
        const src = nb.sources.find(s => s.id === sid);
        if (!src) return c;
        const text = fs.readFileSync(store.srcFile(id, sid, 'txt'), 'utf8').slice(c.start, c.end);
        const parts = [];
        let o = 0;
        for (const s of sentences(text)) { // 句子前后的空格不算 (不然从哪个字开始会差一个, 录音跳到上一句)
          if (s.trim()) parts.push({ s: s.trim(), o: o + s.length - s.trimStart().length });
          o += s.length;
        }
        const f = await focusOf(parts.map(p => p.s), sentence);
        if (f) c.focus = [c.start + parts[f[0]].o, c.start + parts[f[1]].o + parts[f[1]].s.length];
      } catch {}
    }
    return c;
  });
  h('src:text', (id, sid) => {
    try { return fs.readFileSync(store.srcFile(id, sid, 'txt'), 'utf8'); } catch { return null; }
  });
  h('ask', async (id, q) => {
    try { return { msg: await ask(id, String(q || '').trim()) }; } catch (e) { return { error: String(e && e.message || e) }; }
  });
  h('stop', id => { const c = asking.get(id); if (c) c.abort(); return true; });
  h('chat:clear', async id => {
    const nb = nbOf(id);
    if (!nb.chat.length || asking.has(id)) return nb.chat;
    if (!(await confirm(T.clearChatQ, T.clearChat))) return nb.chat;
    nb.chat = [];
    store.save(nb);
    return nb.chat;
  });
  h('note:add', (id, msgId) => {
    const nb = nbOf(id);
    const m = nb.chat.find(x => x.id === msgId);
    if (!m) return nb.notes;
    if (!nb.notes.some(n => n.from === msgId)) {
      nb.notes.unshift({ id: store.newId(), from: msgId, q: m.q, a: m.a, parsed: m.parsed, refs: m.refs, at: Date.now() });
      store.save(nb);
    }
    return nb.notes;
  });
  h('note:delete', (id, noteId) => {
    const nb = nbOf(id);
    nb.notes = nb.notes.filter(n => n.id !== noteId);
    store.save(nb);
    return nb.notes;
  });
  h('st:make', async (id, kind, type, job) => {
    if (!['report', 'map', 'slides'].includes(kind) || kind === 'report' && !studio.TASKS[type] || kind === 'slides' && !studio.SLIDE_TASKS[type]) return { error: 'bad' };
    try { return { item: await make(id, kind, type, job) }; } catch (e) {
      const mk = e && e.name === 'AbortError' || String(e && e.message).includes('abort');
      return { error: mk ? 'stopped' : String(e && e.message || e) };
    }
  });
  h('st:stop', id => { const m = making.get(id); if (m) m.ctrl.abort(); return true; });
  // 幻灯片导出: PDF 是把网页准备好的 #printDeck 打印出来; PPT 用界面量好的字号 (sizes)
  h('st:export', async (id, itemId, fmt, sizes) => {
    const nb = nbOf(id);
    const item = nb.studio.find(x => x.id === itemId && x.kind === 'slides');
    if (!item || !['pdf', 'pptx'].includes(fmt)) return { error: 'bad' };
    const name = String(item.title || nb.name || 'slides').replace(/[\/\\:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'slides';
    let file;
    if (SHOT) file = path.join(SHOT, 'export.' + fmt);
    else {
      const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('downloads'), `${name}.${fmt}`), filters: [{ name: fmt === 'pdf' ? 'PDF' : 'PowerPoint', extensions: [fmt] }] });
      if (r.canceled || !r.filePath) return { canceled: true };
      file = r.filePath;
    }
    try {
      const data = fmt === 'pdf'
        ? await win.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true, margins: { marginType: 'none' } })
        : await makePptx(item, Array.isArray(sizes) ? sizes.slice(0, 200).map(x => ({ t: +(x && x.t), b: +(x && x.b) })) : [], item.lang || 'zh');
      fs.writeFileSync(file, data);
      return { ok: true };
    } catch (e) {
      return { error: String(e && e.message || e) };
    }
  });
  h('st:delete', (id, itemId) => {
    const nb = nbOf(id);
    nb.studio = nb.studio.filter(x => x.id !== itemId);
    store.save(nb);
    return nb.studio;
  });
  // 右键菜单: items [{ id, label } | { type: 'separator' }], 返回点了哪个 id
  h('menu', items => new Promise(resolve => {
    if (SHOT) return resolve(shotMenu.shift() || null); // 自动检查时不弹真菜单
    let picked = null;
    const m = Menu.buildFromTemplate(items.map(it => it.type ? it : { label: it.label, click: () => { picked = it.id; } }));
    m.popup({ window: win, callback: () => resolve(picked) });
  }));
}

function appMenu() {
  const M = T.menu;
  const mac = process.platform === 'darwin';
  const tpl = [];
  const prefs = { label: M.settings, accelerator: 'CmdOrCtrl+,', click: () => send('cmd', 'settings') };
  if (mac) tpl.push({ label: T.appName, submenu: [
    { role: 'about', label: M.about }, { type: 'separator' },
    prefs, { type: 'separator' },
    { role: 'hide', label: M.hide }, { role: 'hideOthers', label: M.hideOthers }, { role: 'unhide', label: M.showAll },
    { type: 'separator' }, { role: 'quit', label: M.quit },
  ] });
  tpl.push({ label: M.file, submenu: [
    { label: T.newNotebook, accelerator: 'CmdOrCtrl+N', click: () => send('cmd', 'new') },
    { type: 'separator' },
    ...(mac ? [] : [prefs, { type: 'separator' }]),
    { role: 'close', label: M.close },
  ] });
  tpl.push({ label: M.edit, submenu: [
    { role: 'undo', label: M.undo }, { role: 'redo', label: M.redo }, { type: 'separator' },
    { role: 'cut', label: M.cut }, { role: 'copy', label: M.copy }, { role: 'paste', label: M.paste }, { role: 'selectAll', label: M.selectAll },
  ] });
  tpl.push({ label: M.view, submenu: [
    { role: 'zoomIn', label: M.zoomIn }, { role: 'zoomOut', label: M.zoomOut }, { role: 'resetZoom', label: M.zoomReset },
    { type: 'separator' }, { role: 'reload', label: M.reload }, { role: 'toggleDevTools', label: M.devtools },
  ] });
  tpl.push({ label: M.window, role: 'windowMenu', submenu: [{ role: 'minimize', label: M.minimize }, { role: 'zoom', label: M.zoom }] });
  Menu.setApplicationMenu(Menu.buildFromTemplate(tpl));
}

function createWindow() {
  const dark = nativeTheme.shouldUseDarkColors;
  win = new BrowserWindow({
    width: 1280, height: 820, minWidth: 560, minHeight: 560,
    title: T.appName,
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 16, y: 15 },
    backgroundColor: dark ? '#1a1916' : '#faf8f3',
    show: !SHOT,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
      offscreen: !!SHOT,
      backgroundThrottling: !SHOT,
    },
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('shutong://app/')) e.preventDefault(); });
  win.loadURL('shutong://app/index.html');
  if (SHOT) require(process.env.SHUTONG_SHOT_JS || '../test/shot')(win, { dir: SHOT, nbOf, shotMenu, shotDirs, shotFiles, defaultRoot });
}

app.whenReady().then(() => {
  if (SHOT && process.platform === 'darwin') app.setActivationPolicy('prohibited');
  const userData = app.getPath('userData');
  settings.init(userData);
  defaultRoot = path.join(userData, 'notebooks');
  const dataDir = settings.get().dataDir;
  store.init(dataDir || defaultRoot, { external: !!dataDir });
  handleProtocol();
  ipc();
  applySettings(); // 挑语言、建菜单、换模型、深色浅色
  createWindow();
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
});

app.on('window-all-closed', () => app.quit());
