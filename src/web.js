// 打开一个网页链接, 取出正文 (Mozilla 的 Readability, Firefox 阅读模式用的同一个)。
// 在看不见的窗口里打开 (网页自己的程序照样跑, 后来才出来的文章也拿得到), 用单独的、只在内存里的存储,
// 不留 Cookie; 不给任何权限、不开新窗口、不放声音。链接是 PDF 的话下载下来当 PDF 放。

'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { BrowserWindow, session } = require('electron');

const PART = 'shutong-web'; // 没有 persist: 开头 = 只在内存里

let localLinks = 0; // 正在打开的、本来就在这台电脑上的链接有几个

function isLocal(host) {
  const h = String(host || '').toLowerCase().replace(/^\[|\]$/g, '');
  return h === 'localhost' || h.endsWith('.localhost') || /^127\./.test(h) || h === '::1' || h === '0.0.0.0' || /^::ffff:127\./.test(h);
}

let readability = null;
function readabilitySource() {
  if (!readability) readability = fs.readFileSync(require.resolve('@mozilla/readability/Readability.js'), 'utf8');
  return readability;
}

// 在网页里跑: 取正文, 放进一个看不见的格子里用 innerText 拿字 (段落之间自动空行)
const EXTRACT = `
(() => {
  let art = null;
  try { art = new Readability(document.cloneNode(true), { charThreshold: 300 }).parse(); } catch {}
  const title = (art && art.title || document.title || '').trim();
  const box = document.createElement('div');
  box.style.cssText = 'position:absolute;left:-100000px;top:0;width:900px;white-space:normal';
  if (art && art.content) {
    const t = document.createElement('template');
    t.innerHTML = art.content;
    for (const e of t.content.querySelectorAll('script,style,noscript,iframe,object,embed')) e.remove();
    for (const e of t.content.querySelectorAll('*')) for (const a of [...e.attributes]) if (/^on/i.test(a.name)) e.removeAttribute(a.name);
    box.append(t.content);
  } else if (document.body) {
    box.textContent = document.body.innerText;
    box.style.whiteSpace = 'pre-wrap';
  }
  document.documentElement.append(box);
  const text = box.innerText;
  box.remove();
  return { title, text, lang: document.documentElement.lang || '' };
})()`;

let ready = false;
function setupSession() {
  const ses = session.fromPartition(PART);
  if (ready) return ses;
  ready = true;
  ses.setPermissionRequestHandler((wc, perm, cb) => cb(false));
  ses.setPermissionCheckHandler(() => false);
  // 网页里的程序不许连这台电脑上的服务 (像 Ollama 的 127.0.0.1:11434); 给的链接本身就在这台电脑上时才放行
  ses.webRequest.onBeforeRequest((d, cb) => {
    let host = '';
    try { host = new URL(d.url).hostname; } catch {}
    cb({ cancel: isLocal(host) && localLinks === 0 });
  });
  // 链接打开是 PDF 的话, 让它下载 (不然会在看 PDF 的页面里打开, 拿不到字)
  ses.webRequest.onHeadersReceived((d, cb) => {
    if (d.resourceType !== 'mainFrame') return cb({});
    const h = { ...(d.responseHeaders || {}) };
    const key = name => Object.keys(h).find(k => k.toLowerCase() === name);
    const ct = key('content-type');
    if (!ct || !/application\/pdf/i.test(String(h[ct]))) return cb({});
    const cd = key('content-disposition');
    const rest = cd ? String([].concat(h[cd])[0] || '').replace(/^\s*(inline|attachment)\s*;?\s*/i, '') : '';
    if (cd) delete h[cd];
    h['Content-Disposition'] = ['attachment' + (rest ? '; ' + rest : '')];
    cb({ responseHeaders: h });
  });
  return ses;
}

// 返回 { title, text } 或 { pdf: 下载下来的文件 }
function fetchPage(url, { signal, timeout = 45000 } = {}) {
  const ses = setupSession();
  let local = false;
  try { local = isLocal(new URL(url).hostname); } catch {}
  if (local) localLinks++;
  return new Promise((resolve, reject) => {
    const w = new BrowserWindow({
      show: false, width: 1200, height: 900,
      webPreferences: { partition: PART, sandbox: true, contextIsolation: true, nodeIntegration: false, images: false, spellcheck: false, backgroundThrottling: false },
    });
    const wc = w.webContents;
    wc.setAudioMuted(true);
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    let done = false;
    let pdfWait = null;
    const finish = (err, val) => {
      if (done) return;
      done = true;
      if (local) localLinks--;
      clearTimeout(timer);
      ses.removeListener('will-download', onDownload);
      if (signal) signal.removeEventListener('abort', onAbort);
      if (!w.isDestroyed()) w.destroy();
      if (err) reject(err); else resolve(val);
    };
    const onAbort = () => finish(Object.assign(new Error('stopped'), { code: 'stopped' }));
    const timer = setTimeout(() => finish(Object.assign(new Error('timeout'), { code: 'web' })), timeout);
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    const onDownload = (e, item, from) => {
      if (from !== wc) return;
      const isPdf = item.getMimeType() === 'application/pdf' || /\.pdf$/i.test(item.getFilename());
      if (!isPdf) { item.cancel(); return finish(Object.assign(new Error('不是网页'), { code: 'web' })); }
      const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'shutong-dl-')), 'page.pdf');
      item.setSavePath(file);
      pdfWait = true;
      item.once('done', (ev, state) => {
        if (state === 'completed') finish(null, { pdf: file, title: item.getFilename().replace(/\.pdf$/i, '') });
        else finish(Object.assign(new Error('下载失败'), { code: 'web' }));
      });
    };
    ses.on('will-download', onDownload);
    let status = 0;
    wc.on('did-navigate', (e, u, code) => { status = code; });
    wc.loadURL(url).then(async () => {
      if (status >= 400) return finish(Object.assign(new Error('HTTP ' + status), { code: 'web' }));
      await new Promise(r => setTimeout(r, 1500)); // 等网页自己的程序把文章放出来
      if (done) return;
      const r = await wc.executeJavaScriptInIsolatedWorld(1, [{ code: readabilitySource() + EXTRACT }]);
      finish(null, { title: r.title, text: r.text, lang: r.lang, url: wc.getURL() });
    }).catch(e => {
      if (pdfWait) return; // 是 PDF, 等它下载完
      setTimeout(() => { if (!pdfWait) finish(Object.assign(new Error(String(e && e.message || e)), { code: 'web' })); }, 300);
    });
  });
}

module.exports = { fetchPage, isLocal };
