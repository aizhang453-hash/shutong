// 看原文: PDF 一页一页画出来 (只画看得到的附近几页), 出处那几行盖一层黄; 贴的文字直接显示、出处那段标黄;
// 照片: 图上出处那几行盖一层黄; 录音视频: 上面放声音, 下面是听写的字, 点一句从那里放。

import * as pdfjs from './pdfjs/build/pdf.mjs';

pdfjs.GlobalWorkerOptions.workerSrc = 'shutong://app/pdfjs/build/pdf.worker.mjs';

const PAD = 28;
let cur = null; // { key, doc, body, pages: [{ div, vp, page, canvas, task }], io, ro, rects }

function el(tag, cls) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  return e;
}

export function closeViewer() {
  if (!cur) return;
  if (cur.audio) { cur.audio.pause(); cur.audio.removeAttribute('src'); cur.audio.load(); }
  cur.io && cur.io.disconnect();
  cur.ro && cur.ro.disconnect();
  for (const p of cur.pages || []) if (p.task) p.task.cancel();
  cur.task && cur.task.destroy();
  cur.body.replaceChildren();
  cur = null;
}

function scaleFor(body, base) {
  return Math.max(0.3, Math.floor(body.clientWidth - PAD - 2) / base.width);
}

async function pageOf(p) {
  if (!p.page) p.page = await cur.doc.getPage(p.no);
  return p.page;
}

async function sizePage(p) {
  const page = await pageOf(p);
  const vp = page.getViewport({ scale: scaleFor(cur.body, page.getViewport({ scale: 1 })) });
  p.vp = vp;
  p.div.style.width = vp.width + 'px';
  p.div.style.height = vp.height + 'px';
  return vp;
}

async function render(p) {
  if (p.canvas || p.task) return;
  const me = cur;
  const vp = await sizePage(p);
  if (cur !== me) return;
  drawMarks(p);
  const dpr = window.devicePixelRatio || 1;
  const canvas = el('canvas');
  canvas.width = Math.floor(vp.width * dpr);
  canvas.height = Math.floor(vp.height * dpr);
  p.div.prepend(canvas);
  p.canvas = canvas;
  p.task = p.page.render({ canvasContext: canvas.getContext('2d'), viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null });
  try { await p.task.promise; } catch {}
  p.task = null;
  p.div.dataset.drawn = '1';
}

function unrender(p) {
  if (p.task) { p.task.cancel(); p.task = null; }
  if (p.canvas) { p.canvas.remove(); p.canvas = null; }
  delete p.div.dataset.drawn;
}

function drawMarks(p) {
  for (const m of p.div.querySelectorAll('.hl')) m.remove();
  if (!cur.rects || !p.vp) return;
  const f = cur.focus;
  cur.rects.forEach(([no, x, y, w, h], k) => {
    if (no !== p.no) return;
    const [x1, y1] = p.vp.convertToViewportPoint(x, y);
    const [x2, y2] = p.vp.convertToViewportPoint(x + w, y + h);
    const m = el('div', 'hl' + (f && (k < f[0] || k > f[1]) ? ' soft' : ''));
    m.style.left = Math.min(x1, x2) - 2 + 'px';
    m.style.top = Math.min(y1, y2) + 'px';
    m.style.width = Math.abs(x2 - x1) + 4 + 'px';
    m.style.height = Math.abs(y2 - y1) + 'px';
    p.div.append(m);
  });
}

// rects: [[页, x, y, 宽, 高], ...] (PDF 坐标); 没有就从第 page 页开头看
export async function showPdf(body, url, { rects = null, focus = null, page = 1 } = {}) {
  if (!cur || cur.key !== url) {
    closeViewer();
    const task = pdfjs.getDocument({
      url,
      cMapUrl: 'shutong://app/pdfjs/cmaps/',
      cMapPacked: true,
      standardFontDataUrl: 'shutong://app/pdfjs/standard_fonts/',
      wasmUrl: 'shutong://app/pdfjs/wasm/',
      isEvalSupported: false,
    });
    cur = { key: url, task, body, pages: [], rects: null };
    const doc = await task.promise;
    cur.doc = doc;
    const first = await doc.getPage(1);
    const vp = first.getViewport({ scale: scaleFor(body, first.getViewport({ scale: 1 })) });
    const frag = document.createDocumentFragment();
    for (let no = 1; no <= doc.numPages; no++) {
      const div = el('div', 'pg');
      div.style.width = vp.width + 'px';
      div.style.height = vp.height + 'px';
      div.dataset.p = no;
      const n = el('span', 'no');
      n.textContent = no;
      div.append(n);
      frag.append(div);
      cur.pages.push({ no, div, page: no === 1 ? first : null, vp: no === 1 ? vp : null });
    }
    body.replaceChildren(frag);
    const me = cur;
    cur.io = new IntersectionObserver(entries => {
      if (cur !== me) return;
      for (const e of entries) {
        const p = me.pages[+e.target.dataset.p - 1];
        if (e.isIntersecting) render(p); else unrender(p);
      }
    }, { root: body, rootMargin: '1200px 0px' });
    for (const p of cur.pages) cur.io.observe(p.div);
    let lastW = body.clientWidth;
    let timer = 0;
    cur.ro = new ResizeObserver(() => {
      if (Math.abs(body.clientWidth - lastW) < 2) return;
      lastW = body.clientWidth;
      clearTimeout(timer);
      timer = setTimeout(() => relayout(me), 120);
    });
    cur.ro.observe(body);
  }
  cur.rects = rects && rects.length ? rects : null;
  cur.focus = cur.rects && focus ? focus : null;
  const first = cur.rects ? cur.rects[cur.focus ? cur.focus[0] : 0] : null;
  const target = cur.pages[Math.min(cur.pages.length, Math.max(1, first ? first[0] : page)) - 1];
  await sizePage(target);
  for (const p of cur.pages) if (p.vp) drawMarks(p);
  let top = target.div.offsetTop - 10;
  const mark = target.div.querySelector('.hl:not(.soft)');
  if (mark) top = target.div.offsetTop + mark.offsetTop - 90;
  body.scrollTop = Math.max(0, top);
}

async function relayout(me) {
  if (cur !== me) return;
  const keep = cur.body.scrollTop / Math.max(1, cur.body.scrollHeight);
  for (const p of cur.pages) {
    const drawn = !!p.canvas;
    unrender(p);
    if (p.page) await sizePage(p);
    drawMarks(p);
    if (drawn) render(p);
  }
  cur.body.scrollTop = keep * cur.body.scrollHeight;
}

function textBox(text, range, focus) {
  const box = el('div', 'txt');
  let mark = null;
  if (range) {
    if (focus && focus[0] >= range[0] && focus[1] <= range[1]) {
      const soft = (a, b) => { const m = el('mark', 'soft'); m.textContent = text.slice(a, b); return m; };
      mark = el('mark');
      mark.textContent = text.slice(focus[0], focus[1]);
      box.append(text.slice(0, range[0]), soft(range[0], focus[0]), mark, soft(focus[1], range[1]), text.slice(range[1]));
    } else {
      mark = el('mark');
      mark.textContent = text.slice(range[0], range[1]);
      box.append(text.slice(0, range[0]), mark, text.slice(range[1]));
    }
  } else box.textContent = text;
  return { box, mark };
}

export function showText(body, text, range, focus) {
  closeViewer();
  cur = { key: null, body, pages: [] };
  const { box, mark } = textBox(text, range, focus);
  body.replaceChildren(box);
  body.scrollTop = mark ? Math.max(0, mark.offsetTop - 90) : 0;
}

// 照片: rects 是 [1, x, y, 宽, 高] (像素, 左下角原点, y 是框的下边)
export async function showImage(body, url, { rects = null, focus = null } = {}) {
  closeViewer();
  const me = cur = { key: null, body, pages: [] };
  const img = el('img');
  img.src = url;
  img.draggable = false;
  try { await img.decode(); } catch {}
  if (cur !== me) return;
  const W = img.naturalWidth || 1;
  const H = img.naturalHeight || 1;
  const div = el('div', 'pg photo');
  div.append(img);
  const layout = () => {
    const s = Math.max(0.02, Math.floor(body.clientWidth - PAD - 2) / W);
    div.style.width = W * s + 'px';
    div.style.height = H * s + 'px';
    for (const m of div.querySelectorAll('.hl')) m.remove();
    (rects || []).forEach(([, x, y, w, h], k) => {
      const m = el('div', 'hl' + (focus && (k < focus[0] || k > focus[1]) ? ' soft' : ''));
      m.style.left = x * s - 2 + 'px';
      m.style.top = (H - y - h) * s + 'px';
      m.style.width = w * s + 4 + 'px';
      m.style.height = h * s + 'px';
      div.append(m);
    });
  };
  body.replaceChildren(div);
  layout();
  let lastW = body.clientWidth;
  cur.ro = new ResizeObserver(() => {
    if (cur !== me || Math.abs(body.clientWidth - lastW) < 2) return;
    lastW = body.clientWidth;
    layout();
  });
  cur.ro.observe(body);
  const mark = div.querySelector('.hl:not(.soft)') || div.querySelector('.hl');
  body.scrollTop = mark ? Math.max(0, div.offsetTop + mark.offsetTop - 90) : 0;
}

// 录音视频: map 是 [[开始秒, 结束秒, 从第几个字, 到第几个字], ...]
const timeAt = (map, pos) => {
  let t = null;
  for (const m of map || []) { if (m[2] <= pos) t = m[0]; else break; }
  return t;
};

export function showMedia(body, url, text, map, range, focus) {
  closeViewer();
  const audio = el('audio');
  audio.controls = true;
  audio.preload = 'metadata';
  audio.src = url;
  const bar = el('div', 'player');
  bar.append(audio);
  const { box, mark } = textBox(text, range, focus);
  box.classList.add('said');
  cur = { key: null, body, pages: [], audio };
  body.replaceChildren(bar, box);
  // 声音还没载入时设的时间会被忽略, 等载入了再跳
  const seek = (t, play) => {
    const go = () => { audio.currentTime = t; if (play) audio.play().catch(() => {}); };
    if (audio.readyState >= 1) go(); else audio.addEventListener('loadedmetadata', go, { once: true });
  };
  let from = focus ? focus[0] : range ? range[0] : 0;
  while (/\s/.test(text[from] || '')) from++;
  const at = range ? timeAt(map, from) : null;
  if (at != null) seek(at);
  body.scrollTop = mark ? Math.max(0, mark.offsetTop - 140) : 0;
  // 点一句 (不是在选字) 就从那句放
  box.addEventListener('click', e => {
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed) return;
    const r = document.caretRangeFromPoint(e.clientX, e.clientY);
    if (!r || !box.contains(r.startContainer)) return;
    let pos = 0;
    const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      if (n === r.startContainer) { pos += r.startOffset; break; }
      pos += n.length;
    }
    const t = timeAt(map, pos);
    if (t != null) seek(t, true);
  });
}
