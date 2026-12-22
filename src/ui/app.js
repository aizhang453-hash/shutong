// 书童的界面: 首页 (笔记本)、笔记本页 (左: 资料 / 原文, 中: 对话, 右: Studio) 和设置
// 窗口窄了 (不到 960 像素宽) 笔记本页变成上面三个分页, 一次看一页

import { showPdf, showText, showImage, showMedia, closeViewer } from './viewer.js';

const S = window.S;
const api = window.shutong;
const $ = id => document.getElementById(id);

const ICON = {
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  send: '<svg viewBox="0 0 24 24"><path d="M12 19V5M6 11l6-6 6 6"/></svg>',
  stop: '<svg viewBox="0 0 24 24"><rect x="7" y="7" width="10" height="10" rx="2"/></svg>',
  chevron: '<svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>',
  pin: '<svg viewBox="0 0 24 24"><path d="M6 4h12v16l-6-4-6 4z"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  report: '<svg viewBox="0 0 24 24"><path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5M10 12h6M10 16h6"/></svg>',
  map: '<svg viewBox="0 0 24 24"><rect x="2.5" y="9.5" width="6" height="5" rx="1.5"/><rect x="15.5" y="3.5" width="6" height="5" rx="1.5"/><rect x="15.5" y="15.5" width="6" height="5" rx="1.5"/><path d="M8.5 12h3m0 0V6h4m-4 6v6h4"/></svg>',
  note: '<svg viewBox="0 0 24 24"><path d="M6 4h12v16l-6-4-6 4z"/></svg>',
  slides: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="12" rx="1.5"/><path d="M12 16v4M8.5 20h7M7 8.5h6M7 11.5h9"/></svg>',
  spin: '<svg viewBox="0 0 24 24"><path d="M12 3a9 9 0 1 0 9 9"/></svg>',
  more: '<svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg>',
  less: '<svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg>',
};

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

let nb = null;        // 开着的笔记本
let answering = null; // { msgId, box } 正在回答
let jobs = [];        // Studio 正在生成 (或没生成出来) 的: { job, kind, type, text, refs, error }
let openOut = null;   // Studio 里打开着的那个 (东西、笔记或正在生成的)
const narrow = matchMedia('(max-width: 960px)');
let statusTimer = 0;
let prefs = await api.getSettings();

// ---------- 小对话框 ----------

function modal(build) {
  return new Promise(resolve => {
    const m = $('modal');
    const dlg = el('div', 'dlg');
    const done = v => {
      m.hidden = true;
      m.replaceChildren();
      document.removeEventListener('keydown', key, true);
      resolve(v);
    };
    const key = e => { if (e.key === 'Escape') { e.preventDefault(); done(null); } };
    document.addEventListener('keydown', key, true);
    m.onmousedown = e => { if (e.target === m) done(null); };
    build(dlg, done);
    m.replaceChildren(dlg);
    m.hidden = false;
    const f = dlg.querySelector('input, textarea');
    if (f) { f.focus(); f.select && f.select(); }
  });
}

function buttons(dlg, done, okText, value) {
  const row = el('div', 'btns');
  const no = el('button', '', S.cancel);
  no.type = 'button';
  no.onclick = () => done(null);
  const ok = el('button', 'go', okText);
  ok.type = 'submit';
  row.append(no, ok);
  dlg.append(row);
  return ok;
}

function askName(value) {
  return modal((dlg, done) => {
    const form = el('form');
    form.style.display = 'contents';
    const input = el('input');
    input.value = value;
    form.append(input);
    dlg.append(form);
    buttons(form, done, S.ok);
    form.onsubmit = e => { e.preventDefault(); done(input.value.trim() || null); };
  });
}

function askLink() {
  return modal((dlg, done) => {
    const form = el('form');
    form.style.display = 'contents';
    const input = el('input');
    input.placeholder = S.linkHere;
    input.spellcheck = false;
    input.setAttribute('inputmode', 'url'); // 不用 type=url: 那样 www.xxx.com 这种不带 https 的会被拦下
    const err = el('div', 'err');
    form.append(input, err);
    dlg.append(form);
    const ok = buttons(form, done, S.add);
    ok.disabled = true;
    input.oninput = () => { ok.disabled = !input.value.trim(); err.textContent = ''; };
    form.onsubmit = async e => {
      e.preventDefault();
      const r = await api.addLink(nb.id, input.value);
      if (r && r.error) { err.textContent = S.badLink; return; }
      done(r && r.sources);
    };
  });
}

function askText() {
  return modal((dlg, done) => {
    dlg.classList.add('wide');
    const form = el('form');
    form.style.display = 'contents';
    const title = el('input');
    title.placeholder = S.title;
    const text = el('textarea');
    text.placeholder = S.pasteHere;
    form.append(title, text);
    dlg.append(form);
    const ok = buttons(form, done, S.add);
    ok.disabled = true;
    text.oninput = () => { ok.disabled = !text.value.trim(); };
    form.onsubmit = e => { e.preventDefault(); if (text.value.trim()) done({ title: title.value, text: text.value }); };
    setTimeout(() => text.focus());
  });
}

// ---------- 首页 ----------

async function showHome() {
  closeBook();
  $('settings').hidden = true;
  $('gear').hidden = false;
  document.title = S.appName;
  $('title').textContent = S.appName;
  $('title').classList.remove('edit');
  $('back').hidden = true;
  $('home').hidden = false;
  const list = await api.listNotebooks();
  // 资料文件夹找不到 (比如放在外接硬盘上、硬盘没插)
  $('homeMsg').hidden = !!list;
  if (!list) {
    prefs = await api.getSettings();
    $('homeMsg').textContent = S.dataMissing(prefs.dataPath);
    $('cards').replaceChildren();
    return;
  }
  const cards = [];
  const add = el('button', 'card new');
  add.innerHTML = ICON.plus;
  add.append(el('span', '', S.newNotebook));
  add.onclick = newNotebook;
  cards.push(add);
  for (const n of list) {
    const c = el('button', 'card');
    c.dataset.id = n.id;
    c.append(el('b', '', n.name), el('span', '', `${S.sourcesN(n.sources)}　${new Date(n.updated).toLocaleDateString()}`));
    c.onclick = () => openBook(n.id);
    c.oncontextmenu = async e => {
      e.preventDefault();
      const pick = await api.menu([{ id: 'rename', label: S.rename }, { type: 'separator' }, { id: 'delete', label: S.delete }]);
      if (pick === 'rename') {
        const name = await askName(n.name);
        if (name) { await api.renameNotebook(n.id, name); showHome(); }
      } else if (pick === 'delete' && await api.deleteNotebook(n.id)) showHome();
    };
    cards.push(c);
  }
  $('cards').replaceChildren(...cards);
}

async function newNotebook() {
  if (!$('homeMsg').hidden) return;
  const name = await askName(S.untitled);
  if (!name) return;
  const n = await api.createNotebook(name);
  openBook(n.id);
}

// ---------- 笔记本 ----------

async function openBook(id) {
  nb = await api.openNotebook(id);
  answering = null;
  jobs = [];
  $('home').hidden = true;
  $('settings').hidden = true;
  $('gear').hidden = false;
  $('book').hidden = false;
  $('back').hidden = false;
  bookTitle();
  closeView();
  closeOut();
  showTab('chat');
  renderSources();
  renderChat();
  renderStudio();
  checkStatus();
  $('q').value = '';
  fitInput();
}

function bookTitle() {
  $('title').textContent = nb.name;
  $('title').classList.add('edit');
  document.title = nb.name;
}

function closeBook() {
  nb = null;
  answering = null;
  jobs = [];
  clearTimeout(statusTimer);
  closeView();
  closeOut();
  $('book').hidden = true;
}

const readySources = () => nb.sources.filter(s => s.status === 'ready');
const isPicked = s => !(nb.off || []).includes(s.id);
const pickedSources = () => readySources().filter(isPicked);

function stateText(s) {
  switch (s.status) {
    case 'reading': return [`${S.reading} ${s.progress || 0}%`, s.progress];
    case 'ocr': return [S.ocr(s.progress || 0), s.progress];
    case 'listening': return [S.listening(s.progress || 0), s.progress];
    case 'fetching': return [S.fetching, null];
    case 'indexing': return [S.indexing(s.progress || 0), s.progress];
    case 'image': return [S.image, null, true];
    case 'password': return [S.password, null, true];
    case 'failed': return [S.why[s.why] || S.failed, null, true];
    case 'ready': return s.sum && s.sum.p != null ? [S.summing(s.sum.p), s.sum.p, false, true] : null;
    default: return null;
  }
}

function renderSources() {
  const items = nb.sources.map(s => {
    const li = el('li');
    li.dataset.sid = s.id;
    const k = s.kind === 'media' && s.video ? 'video' : s.kind;
    const kind = el('span', 'kind k-' + k, S.kinds[k] || 'TXT');
    const meta = el('div', 'meta');
    meta.append(el('div', 'name', s.name));
    const st = stateText(s);
    if (st) {
      const line = el('div', 'state' + (st[2] ? ' bad' : '') + (st[3] ? ' sum' : ''), st[0]);
      if (s.error) line.title = s.error;
      meta.append(line);
      if (st[1] != null) {
        const bar = el('div', 'bar');
        const i = el('i');
        i.style.width = (st[1] || 0) + '%';
        bar.append(i);
        meta.append(bar);
      }
    }
    const box = el('input', 'pick');
    box.type = 'checkbox';
    box.checked = isPicked(s);
    box.onclick = e => e.stopPropagation();
    box.onchange = () => pick([s.id], box.checked);
    li.append(kind, meta, box);
    li.onclick = () => { if (s.status === 'ready' || s.status === 'image') openSource(s, null, 'list'); };
    if (s.kind === 'web' && s.url) li.title = s.url;
    li.oncontextmenu = async e => {
      e.preventDefault();
      const items = [];
      if (s.status === 'failed') items.push({ id: 'retry', label: S.retry }, { type: 'separator' });
      items.push({ id: 'delete', label: S.delete });
      const pick = await api.menu(items);
      if (pick === 'retry') api.retrySource(nb.id, s.id);
      else if (pick === 'delete') {
        const id = nb.id;
        const list = await api.deleteSource(id, s.id);
        if (nb && nb.id === id) { nb.sources = list; renderSources(); updateAsk(); if (viewing === s.id) closeView(); refreshChips(); }
      }
    };
    return li;
  });
  $('srcList').replaceChildren(...items);
  const all = $('allPick');
  all.hidden = !nb.sources.length;
  all.querySelector('span').textContent = S.selectAll;
  const box = all.querySelector('input');
  const on = nb.sources.filter(isPicked).length;
  box.checked = on > 0 && on === nb.sources.length;
  box.indeterminate = on > 0 && on < nb.sources.length;
  box.onchange = () => pick(nb.sources.map(s => s.id), box.checked);
  $('srcHead').textContent = S.sources;
  $('addBtn').textContent = '+ ' + S.add;
  updateAsk();
  renderTools();
}

// 勾上 / 不勾 (只在勾上的资料里问、生成报告)
async function pick(sids, on) {
  const book = nb;
  const off = new Set(book.off || []);
  for (const sid of sids) if (on) off.delete(sid); else off.add(sid);
  book.off = [...off];
  if (nb === book) renderSources();
  book.off = await api.pickSources(book.id, sids, on);
}

// ---------- 分页 (窗口窄的时候) ----------

function showTab(t) {
  $('book').dataset.tab = t;
  for (const b of document.querySelectorAll('#tabs button')) b.classList.toggle('on', b.dataset.tab === t);
  // 思维导图在藏着的分页里量不出大小, 换过来时重画
  if (t === 'studio' && openOut && $('stBody').classList.contains('map')) showOut(openOut);
}

// ---------- 看原文 ----------

let viewing = null;

function closeView() {
  viewing = null;
  closeViewer();
  $('vSum').hidden = true;
  $('viewer').hidden = true;
  $('srcPane').hidden = false;
  $('book').classList.remove('viewing');
  for (const c of document.querySelectorAll('.chip.on')) c.classList.remove('on');
}

function openViewer(src) {
  const was = !$('viewer').hidden;
  viewing = src.id;
  $('srcPane').hidden = true;
  $('viewer').hidden = false;
  $('book').classList.add('viewing');
  $('vName').textContent = src.name;
  return was;
}

async function showSummary(src, open) {
  const box = $('vSum');
  const r = await api.sourceSummary(nb.id, src.id);
  if (viewing !== src.id) return;
  if (!r) { box.hidden = true; box.replaceChildren(); return; }
  const head = el('button', 'sumHead');
  head.type = 'button';
  head.innerHTML = ICON.chevron;
  head.prepend(S.summary);
  const body = el('div', 'sumBody');
  renderParsed(body, r.parsed, r.refs);
  head.onclick = () => box.classList.toggle('closed');
  box.classList.toggle('closed', !open);
  box.replaceChildren(head, body);
  box.hidden = false;
}

// from: 'list' 从左边的列表点的, 'sum' 点的是摘要里的出处, 别的是回答、报告里的出处
async function openSource(src, chunk, from) {
  if (narrow.matches) showTab('sources');
  const same = viewing === src.id;
  const was = openViewer(src);
  if (from !== 'sum' || !same) showSummary(src, from === 'list');
  $('vOpen').hidden = src.kind !== 'web';
  $('vOpen').onclick = () => api.openLink(src.url);
  const body = $('vBody');
  if (!was && !narrow.matches) await new Promise(r => setTimeout(r, 230)); // 等左栏变宽 (动画 0.2 秒)
  const id = nb.id;
  if (src.kind === 'pdf') {
    if (src.status === 'image' || !chunk) await showPdf(body, `shutong://app/doc/${id}/${src.id}`, { page: 1 });
    else await showPdf(body, `shutong://app/doc/${id}/${src.id}`, { rects: chunk.rects, focus: chunk.focus, page: chunk.page });
  } else if (src.kind === 'photo') {
    await showImage(body, `shutong://app/media/${id}/${src.id}.jpg`, chunk ? { rects: chunk.rects, focus: chunk.focus } : {});
  } else if (src.kind === 'media') {
    const [text, map] = await Promise.all([api.sourceText(id, src.id), api.mediaMap(id, src.id)]);
    showMedia(body, `shutong://app/media/${id}/${src.id}.m4a`, text || '', map, chunk ? [chunk.start, chunk.end] : null, chunk && chunk.focus);
  } else {
    const text = await api.sourceText(id, src.id);
    showText(body, text || '', chunk ? [chunk.start, chunk.end] : null, chunk && chunk.focus);
  }
}

async function openRef(ref, chip, sentence) {
  const src = nb && nb.sources.find(s => s.id === ref.sid);
  if (!src) return;
  const chunk = await api.chunk(nb.id, ref.sid, ref.i, sentence || '', ref.s);
  for (const c of document.querySelectorAll('.chip.on')) c.classList.remove('on');
  if (chip) chip.classList.add('on');
  await openSource(src, chunk, chip && chip.closest('#vSum') ? 'sum' : 'chip');
}

// ---------- 对话 ----------

const CITE = /[\[【［]\s*(?:资料|来源|出处|source|ref)?\s*(\d+(?:\s*(?:[,，、;；]|-|–|~|至|到)\s*\d+)*)\s*[\]】］]/gi;

function chip(n, refs, sentence) {
  const ref = refs[n - 1];
  const b = el('button', 'chip', String(n));
  b.type = 'button';
  const src = ref && nb.sources.find(s => s.id === ref.sid);
  if (!src) {
    b.classList.add('gone');
    b.title = S.gone;
    return b;
  }
  b.dataset.sid = ref.sid;
  b.title = src.name + (ref.page ? '，' + S.page(ref.page) : '');
  b.onclick = () => openRef(ref, b, sentence);
  return b;
}

function refreshChips() {
  for (const b of document.querySelectorAll('.chip[data-sid]')) {
    if (!nb.sources.some(s => s.id === b.dataset.sid)) {
      b.classList.add('gone');
      b.title = S.gone;
      b.onclick = null;
    }
  }
}

function inline(parent, text) {
  const parts = text.split(/\*\*(.+?)\*\*/g);
  parts.forEach((p, i) => {
    if (!p) return;
    if (i % 2) parent.append(el('strong', '', p));
    else parent.append(p.replace(/\*\*/g, ''));
  });
}

// 千问回答完、检查过的样子
function renderParsed(box, parsed, refs) {
  box.replaceChildren();
  let list = null;
  for (const b of parsed.blocks) {
    let host;
    if (b.kind === 'li' || b.kind === 'ol') {
      const tag = b.kind === 'li' ? 'UL' : 'OL';
      if (!list || list.tagName !== tag) { list = el(tag.toLowerCase()); box.append(list); }
      host = el('li');
      list.append(host);
    } else {
      list = null;
      host = el(b.kind === 'h' ? 'h4' : 'p');
      box.append(host);
    }
    for (const it of b.items) {
      const span = el('span');
      inline(span, it.text);
      if (it.flag && prefs.flags) {
        span.className = 'flag';
        span.title = it.flag === 'weak' ? S.weak : S.nocite;
      }
      host.append(span);
      for (const n of it.cites) host.append(chip(n, refs, it.text));
    }
  }
}

// 还在一个字一个字出来的样子
function renderStreaming(box, text, refs) {
  box.replaceChildren();
  const lines = text.split('\n');
  lines.forEach((line, k) => {
    let last = 0;
    CITE.lastIndex = 0;
    let m;
    while ((m = CITE.exec(line))) {
      const said = line.slice(last, m.index);
      inline(box, said);
      for (const n of m[1].split(/\s*[,，、;；]\s*/).map(Number)) if (n) box.append(chip(n, refs, said));
      last = m.index + m[0].length;
    }
    inline(box, line.slice(last));
    if (k < lines.length - 1) box.append(el('br'));
  });
}

function msgView(m) {
  const wrap = el('div', 'msg');
  wrap.dataset.id = m.id || '';
  wrap.append(el('div', 'q', m.q));
  const a = el('div', 'a');
  wrap.append(a);
  if (m.parsed) {
    if (m.parsed.notFound) a.classList.add('none');
    renderParsed(a, m.parsed, m.refs || []);
    if (m.stopped) a.append(el('span', 'none', ' ' + S.stopped));
    const tools = el('div', 'tools');
    const save = el('button');
    const saved = nb.notes.some(n => n.from === m.id);
    save.innerHTML = ICON.pin;
    save.append(saved ? S.saved : S.saveNote);
    save.disabled = saved;
    save.className = 'save';
    save.onclick = async () => {
      nb.notes = await api.addNote(nb.id, m.id);
      renderStudio();
      save.disabled = true;
      save.lastChild.textContent = S.saved;
    };
    if (!m.parsed.notFound && m.a.trim()) { tools.append(save); wrap.append(tools); }
  } else {
    a.classList.add('wait');
  }
  return wrap;
}

function renderChat() {
  $('msgs').replaceChildren(...nb.chat.map(msgView));
  if (answering) $('msgs').append(answering.view);
  scrollChat(true);
  updateClear();
}

function updateClear() {
  const b = $('clearBtn');
  b.hidden = !nb || !nb.chat.length;
  b.disabled = !!answering;
}

function scrollChat(force) {
  const box = $('msgs');
  if (force || box.scrollHeight - box.scrollTop - box.clientHeight < 120) box.scrollTop = box.scrollHeight;
}

function updateAsk() {
  const q = $('q');
  const has = pickedSources().length > 0;
  q.placeholder = has ? S.ask : readySources().length ? S.pickFirst : S.addFirst;
  const btn = $('send');
  if (answering) {
    btn.innerHTML = ICON.stop;
    btn.classList.add('stop');
    btn.disabled = false;
  } else {
    btn.innerHTML = ICON.send;
    btn.classList.remove('stop');
    btn.disabled = !has || !q.value.trim();
  }
}

function fitInput() {
  const q = $('q');
  q.style.height = 'auto';
  q.style.height = Math.min(160, q.scrollHeight) + 'px';
  updateAsk();
}

async function ask(asked) {
  if (answering) { if (!asked) api.stop(nb.id); return; }
  const q = asked || $('q').value.trim();
  if (!q || !pickedSources().length) return;
  const book = nb;
  if (!asked) $('q').value = '';
  fitInput();
  const view = msgView({ q });
  $('msgs').append(view);
  scrollChat(true);
  answering = { box: view.querySelector('.a'), refs: [], view };
  updateAsk();
  updateClear();
  const r = await api.ask(book.id, q);
  if (nb !== book) return;
  const cur = answering;
  answering = null;
  if (r.error) {
    cur.box.classList.remove('wait');
    cur.box.replaceChildren(el('span', 'err', r.error === 'nosources' ? S.addFirst : S.answerFailed(r.error)));
  } else {
    book.chat.push(r.msg);
    view.replaceWith(msgView(r.msg));
  }
  updateAsk();
  updateClear();
  scrollChat();
}

// ---------- Studio ----------

const KIND_ICON = { report: ICON.report, map: ICON.map, slides: ICON.slides, note: ICON.note };

function renderTools() {
  if (!nb) return;
  const off = !pickedSources().length || jobs.some(j => !j.error);
  const tool = (kind, label, onclick) => {
    const b = el('button', 'tool');
    b.dataset.kind = kind;
    b.innerHTML = KIND_ICON[kind];
    b.append(label);
    b.disabled = off;
    if (!pickedSources().length) b.title = readySources().length ? S.pickFirst : S.addFirst;
    b.onclick = onclick;
    return b;
  };
  $('tools').replaceChildren(
    tool('report', S.report, async () => {
      const pick = await api.menu(Object.entries(S.rTypes).map(([id, label]) => ({ id, label })));
      if (pick) make('report', pick);
    }),
    tool('map', S.mindmap, () => make('map')),
    tool('slides', S.slides, async () => {
      const pick = await api.menu(Object.entries(S.sTypes).map(([id, label]) => ({ id, label })));
      if (pick) make('slides', pick);
    }),
  );
}

// 打开着的笔记本里所有 Studio 的东西: 正在生成的在最上面, 其余按时间新的在前
function outList() {
  const items = [
    ...nb.studio.map(x => ({ id: x.id, kind: x.kind, at: x.at, x })),
    ...nb.notes.map(x => ({ id: x.id, kind: 'note', at: x.at, x })),
  ].sort((a, b) => b.at - a.at);
  return [...jobs.map(j => ({ id: j.job, kind: j.kind, job: j })), ...items];
}

function outTitle(o) {
  if (o.job) return o.kind === 'map' ? S.mindmap : o.kind === 'slides' ? S.slides : S.rTypes[o.job.type];
  if (o.kind === 'note') return o.x.q;
  if (o.kind === 'map') return o.x.title || S.mindmap;
  if (o.kind === 'slides') return o.x.title || S.slides;
  return o.x.title || S.rTypes[o.x.type];
}

// 只有正在生成、没生成出来的才在名字下面写一行 (做好的不写: 名字和图标已经看得出是什么)
function outSub(o) {
  if (!o.job) return '';
  return o.job.error ? (o.job.error === 'busy' ? S.makeBusy : S.makeFailed(o.job.error)) : o.job.checking ? S.checking(...o.job.checking).replace(/\s*\d+\/\d+$/, '…') : S.making;
}

function renderStudio() {
  if (!nb) return;
  $('stHead').textContent = S.studio;
  renderTools();
  const list = outList();
  if (!list.length) { $('outs').replaceChildren(); return; }
  $('outs').replaceChildren(...list.map(o => {
    const row = el('div', 'out');
    row.dataset.id = o.id;
    row.dataset.kind = o.kind;
    if (o.job && !o.job.error) row.classList.add('making');
    const ic = el('span', 'ic' + (o.kind === 'note' ? ' note' : ''));
    ic.innerHTML = o.job && !o.job.error ? ICON.spin : KIND_ICON[o.kind];
    const meta = el('div', 'meta');
    meta.append(el('div', 'name', outTitle(o)));
    if (o.job) meta.append(el('div', 'sub' + (o.job.error ? ' bad' : ''), outSub(o)));
    const x = el('button', 'icon x');
    x.innerHTML = ICON.x;
    x.title = o.job && !o.job.error ? S.stop : S.delete;
    x.onclick = e => { e.stopPropagation(); removeOut(o); };
    row.append(ic, meta, x);
    row.onclick = () => { if (!(o.job && o.job.error)) showOut(o.id); };
    row.oncontextmenu = async e => {
      e.preventDefault();
      const pick = await api.menu([{ id: 'delete', label: o.job && !o.job.error ? S.stop : S.delete }]);
      if (pick) removeOut(o);
    };
    return row;
  }));
}

async function removeOut(o) {
  const book = nb;
  if (o.job) {
    if (o.job.error) jobs = jobs.filter(j => j !== o.job);
    else await api.stopMaking(book.id);
  } else if (o.kind === 'note') {
    book.notes = await api.deleteNote(book.id, o.id);
    const save = document.querySelector(`.msg[data-id="${o.x.from}"] .save`);
    if (save) { save.disabled = false; save.lastChild.textContent = S.saveNote; }
  } else book.studio = await api.deleteItem(book.id, o.id);
  if (nb !== book) return;
  if (openOut === o.id) closeOut();
  renderStudio();
}

async function make(kind, type) {
  const book = nb;
  const job = { job: 'j' + Date.now(), kind, type, text: '', refs: [] };
  jobs.unshift(job);
  renderStudio();
  const r = await api.make(book.id, kind, type || '', job.job);
  if (nb !== book) return;
  if (r.item) {
    jobs = jobs.filter(j => j !== job);
    book.studio.unshift(r.item);
    if (openOut === job.job) openOut = r.item.id;
  } else if (r.error === 'stopped') {
    jobs = jobs.filter(j => j !== job);
    if (openOut === job.job) closeOut();
  } else job.error = r.error;
  renderStudio();
  if (openOut && (r.item ? openOut === r.item.id : openOut === job.job)) showOut(openOut);
}

function showChecking() {
  const job = jobs.find(j => j.job === openOut);
  if (!job || !job.checking) return;
  let s = $('stBody').querySelector('.checking');
  if (!s) { s = el('div', 'checking'); $('stBody').append(s); }
  s.textContent = S.checking(...job.checking);
}

function closeOut() {
  openOut = null;
  $('stPlay').hidden = $('stExport').hidden = true;
  $('stView').hidden = true;
  $('stPane').hidden = false;
  $('book').classList.remove('studio');
  $('stBody').className = '';
  $('stBody').replaceChildren();
}

function showOut(id) {
  const o = outList().find(x => x.id === id);
  if (!o) { closeOut(); return; }
  openOut = id;
  $('stPane').hidden = true;
  $('stView').hidden = false;
  $('book').classList.add('studio');
  $('stName').textContent = outTitle(o);
  const body = $('stBody');
  body.className = !o.job && (o.kind === 'map' || o.kind === 'slides') ? o.kind : '';
  body.scrollTop = 0;
  $('stPlay').hidden = $('stExport').hidden = !(o.kind === 'slides' && !o.job);
  if (o.job) {
    const doc = el('div', 'doc wait');
    if ((o.kind === 'report' || o.kind === 'slides') && o.job.text) renderStreaming(doc, o.job.text, o.job.refs);
    else doc.append(el('span', 'none', S.making));
    body.replaceChildren(doc);
    showChecking();
  } else if (o.kind === 'map') {
    body.replaceChildren();
    drawMap(body, o.x);
  } else if (o.kind === 'slides') {
    drawDeck(body, o.x);
  } else {
    const doc = el('div', 'doc');
    const a = el('div');
    renderParsed(a, o.x.parsed, o.x.refs || []);
    if (o.kind === 'note') doc.append(el('div', 'nq', o.x.q));
    doc.append(...a.childNodes);
    body.replaceChildren(doc);
  }
}

// ---------- 幻灯片 ----------
// 每页按设计尺寸 1280×720 排好 (字太多就把字号调小到装得下), 再按外框大小缩放。
// 书房里的带出处 (点了看原文); 放映、导出的不带。

const SL_W = 1280, SL_H = 720;

// k = 0 是封面; 返回 .sl
function slideEl(item, k, cites) {
  const sl = el('div', 'sl' + (k === 0 ? ' cover' : '') + (item.type === 'detail' ? ' detail' : ''));
  const st = el('div', 'st');
  const stx = el('span', 'stx');
  inline(stx, k === 0 ? item.title || '' : item.slides[k - 1].t);
  st.append(stx);
  sl.append(st, el('div', 'rule'));
  if (k > 0) {
    const sb = el('div', 'sb');
    const sbx = el('div', 'sbx');
    renderParsed(sbx, { blocks: item.slides[k - 1].blocks }, item.refs || []);
    if (!cites) {
      for (const c of sbx.querySelectorAll('.chip')) c.remove();
      for (const f of sbx.querySelectorAll('.flag')) { f.className = ''; f.removeAttribute('title'); }
    }
    sb.append(sbx);
    sl.append(sb, el('div', 'pn', String(k + 1)));
  }
  return sl;
}

// 在页面上了才量得出来; 返回这页用的字号 { t, b } (像素, 设计尺寸)
function fitSlide(sl) {
  const st = sl.querySelector('.st');
  const stx = sl.querySelector('.stx');
  let t = sl.classList.contains('cover') ? 64 : 44;
  st.style.fontSize = t + 'px';
  while (stx.offsetHeight > st.clientHeight + 1 && t > 24) st.style.fontSize = (t -= 2) + 'px';
  const sb = sl.querySelector('.sb');
  if (!sb) return { t };
  const sbx = sl.querySelector('.sbx');
  let b = sl.classList.contains('detail') ? 28 : 34;
  sb.style.fontSize = b + 'px';
  while (sbx.offsetHeight > sb.clientHeight + 1 && b > 14) sb.style.fontSize = (b -= 1) + 'px';
  return { t, b };
}

const deckSize = new ResizeObserver(es => {
  for (const e of es) {
    const w = e.target.querySelector('.slw');
    if (w && w.clientWidth) e.target.style.setProperty('--k', w.clientWidth / SL_W);
  }
});

function drawDeck(host, item) {
  const deck = el('div', 'deck');
  const n = item.slides.length + 1;
  const sls = [];
  for (let k = 0; k < n; k++) {
    const w = el('div', 'slw');
    const sl = slideEl(item, k, true);
    w.append(sl);
    w.ondblclick = e => { if (!e.target.closest('.chip')) playDeck(item, k); };
    deck.append(w);
    sls.push(sl);
  }
  host.replaceChildren(deck);
  sls.forEach(fitSlide);
  deckSize.disconnect();
  deckSize.observe(deck);
}

function openDeck() {
  const o = outList().find(x => x.id === openOut);
  return o && o.kind === 'slides' && !o.job ? o.x : null;
}

// 放映: 铺满屏幕, 一次一页; → 空格 点一下 下一页, ← 上一页, Esc 退出
function playDeck(item, start = 0) {
  if ($('show')) return;
  const show = el('div');
  show.id = 'show';
  const n = item.slides.length + 1;
  const sls = [];
  for (let k = 0; k < n; k++) { const sl = slideEl(item, k, false); show.append(sl); sls.push(sl); }
  document.body.append(show);
  sls.forEach(fitSlide);
  let at = Math.min(Math.max(0, start), n - 1);
  const place = () => {
    const k = Math.min(innerWidth / SL_W, innerHeight / SL_H);
    const x = (innerWidth - SL_W * k) / 2, y = (innerHeight - SL_H * k) / 2;
    sls.forEach((sl, i) => {
      sl.hidden = i !== at;
      sl.style.transform = `translate(${x}px, ${y}px) scale(${k})`;
    });
    show.dataset.at = at;
  };
  let idle = 0;
  const wake = () => { show.classList.remove('idle'); clearTimeout(idle); idle = setTimeout(() => show.classList.add('idle'), 2000); };
  const end = () => {
    window.removeEventListener('keydown', key, true);
    window.removeEventListener('resize', place);
    document.removeEventListener('fullscreenchange', fs);
    clearTimeout(idle);
    show.remove();
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  };
  const go = d => { if (at + d >= n) return end(); at = Math.max(0, at + d); place(); };
  const key = e => {
    if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'].includes(e.key)) go(1);
    else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].includes(e.key)) go(-1);
    else if (e.key === 'Home') { at = 0; place(); }
    else if (e.key === 'End') { at = n - 1; place(); }
    else if (e.key === 'Escape') end();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const fs = () => { if (!document.fullscreenElement) end(); };
  window.addEventListener('keydown', key, true);
  window.addEventListener('resize', place);
  show.onclick = () => go(1);
  show.onmousemove = wake;
  place();
  wake();
  if (!api.shot) show.requestFullscreen().then(() => document.addEventListener('fullscreenchange', fs)).catch(() => {});
}

// 导出: 先在看不见的地方按设计尺寸排好 (不带出处), PDF 打印它, PPT 用量好的字号
async function exportDeck(fmt) {
  const item = openDeck();
  if (!item || $('printDeck')) return;
  const box = el('div');
  box.id = 'printDeck';
  const sls = [];
  for (let k = 0; k <= item.slides.length; k++) { const sl = slideEl(item, k, false); box.append(sl); sls.push(sl); }
  document.body.append(box);
  const sizes = sls.map(fitSlide);
  let r;
  try { r = await api.exportSlides(nb.id, item.id, fmt, sizes); } finally { box.remove(); }
  if (r && r.error) {
    await modal((dlg, done) => {
      dlg.append(el('p', '', S.exportFailed(r.error)));
      const row = el('div', 'btns');
      const ok = el('button', 'go', S.ok);
      ok.onclick = () => done(true);
      row.append(ok);
      dlg.append(row);
    });
  }
}

// ---------- 思维导图 ----------

const mapOpen = new Map(); // 思维导图编号 → 展开着的分支 (按路径记, 像 "0.2")

function drawMap(host, item) {
  if (!mapOpen.has(item.id)) mapOpen.set(item.id, new Set(['0']));
  const open = mapOpen.get(item.id);
  const box = el('div', 'mm');
  box.style.width = '4000px'; // 先放宽, 量大小时字不会被挤得换行
  host.append(box);
  // 先把看得见的分支都放上去, 量出大小
  const shown = [];
  const walk = (n, path, depth, up) => {
    const div = el('div', 'mmn d' + Math.min(depth, 2), n.t);
    div.title = n.t;
    div.onclick = () => askAbout(n.t, depth >= 2 ? up : '');
    box.append(div);
    const node = { n, path, depth, div, kids: [] };
    shown.push(node);
    if (n.c && n.c.length) {
      const t = el('button', 'mmt');
      t.innerHTML = open.has(path) ? ICON.less : ICON.more;
      t.onclick = e => {
        e.stopPropagation();
        if (open.has(path)) for (const p of [...open]) { if (p === path || p.startsWith(path + '.')) open.delete(p); }
        else open.add(path);
        const keep = [host.scrollLeft, host.scrollTop];
        host.replaceChildren();
        drawMap(host, item);
        [host.scrollLeft, host.scrollTop] = keep;
      };
      box.append(t);
      node.toggle = t;
      if (open.has(path)) node.kids = n.c.map((c, k) => walk(c, path + '.' + k, depth + 1, n.t));
    }
    return node;
  };
  const root = walk(item.tree, '0', 0, '');
  for (const s of shown) { s.w = s.div.offsetWidth; s.h = s.div.offsetHeight; }
  // 每一层一列, 列宽按这一层最宽的那个
  const colW = [];
  for (const s of shown) colW[s.depth] = Math.max(colW[s.depth] || 0, s.w);
  const PAD = 28, GAPX = 56, GAPY = 10;
  const colX = [PAD];
  for (let d = 1; d < colW.length; d++) colX[d] = colX[d - 1] + colW[d - 1] + GAPX;
  // 从上往下排: 先排孩子, 自己放在孩子中间
  const place = (s, top) => {
    s.x = colX[s.depth];
    if (!s.kids.length) { s.y = top; return s.h; }
    let y = top;
    const heights = s.kids.map(k => { const h = place(k, y); y += h + GAPY; return h; });
    const total = heights.reduce((a, b) => a + b, 0) + GAPY * (s.kids.length - 1);
    const first = s.kids[0];
    const last = s.kids[s.kids.length - 1];
    s.y = (first.y + first.h / 2 + last.y + last.h / 2) / 2 - s.h / 2;
    if (s.y < top) {
      const push = top - s.y;
      const move = n => { n.y += push; n.kids.forEach(move); };
      s.kids.forEach(move);
      s.y = top;
    }
    return Math.max(total, s.y + s.h - top);
  };
  const H = place(root, PAD);
  let W = 0;
  const links = [];
  for (const s of shown) {
    s.div.style.left = s.x + 'px';
    s.div.style.top = s.y + 'px';
    W = Math.max(W, s.x + s.w + (s.toggle ? 30 : 0));
    if (s.toggle) {
      s.toggle.style.left = (s.x + s.w + 6) + 'px';
      s.toggle.style.top = (s.y + s.h / 2 - 10) + 'px';
    }
    for (const k of s.kids) {
      const x1 = s.x + s.w + 26, y1 = s.y + s.h / 2, x2 = k.x, y2 = k.y + k.h / 2, mx = (x1 + x2) / 2;
      links.push(`<path d="M${x1} ${y1} C${mx} ${y1} ${mx} ${y2} ${x2} ${y2}"/>`);
    }
  }
  box.style.width = (W + PAD) + 'px';
  box.style.height = (H + PAD * 2) + 'px';
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'links');
  svg.setAttribute('width', W + PAD);
  svg.setAttribute('height', H + PAD * 2);
  svg.innerHTML = links.join('');
  box.prepend(svg);
}

// 点思维导图上的一项: 到对话里问这一项
function askAbout(text, up) {
  if (!nb || answering || !readySources().length) return;
  if (narrow.matches) showTab('chat');
  ask(S.mmAsk(text, up));
}

// ---------- Ollama 开没开 ----------

async function checkStatus() {
  clearTimeout(statusTimer);
  if (!nb) return;
  const st = await api.status();
  const banner = $('banner');
  if (st === 'ok') banner.hidden = true;
  else {
    banner.hidden = false;
    banner.className = 'bad';
    banner.textContent = st === 'down' ? S.ollamaDown : S.missing(st.missing.join('、'));
  }
  statusTimer = setTimeout(checkStatus, st === 'ok' ? 60000 : 5000);
}

// ---------- 设置 ----------

let backTo = null;  // 从设置回到哪: 笔记本还是首页
let dataMoved = false;

function showSettings() {
  if (!$('settings').hidden) return;
  backTo = nb && !$('book').hidden ? 'book' : 'home';
  dataMoved = false;
  $('home').hidden = true;
  $('book').hidden = true;
  $('settings').hidden = false;
  $('gear').hidden = true;
  $('back').hidden = false;
  $('title').textContent = S.settings;
  $('title').classList.remove('edit');
  document.title = S.settings;
  renderSettings();
}

function leaveSettings() {
  $('settings').hidden = true;
  $('gear').hidden = false;
  if (backTo === 'book' && nb && !dataMoved) {
    $('book').hidden = false;
    bookTitle();
    renderChat();
    renderStudio();
    checkStatus();
  } else showHome();
}

function select(id, pairs, value) {
  const s = el('select');
  s.id = id;
  for (const [v, label] of pairs) {
    const o = el('option', '', label);
    o.value = v;
    s.append(o);
  }
  s.value = value;
  return s;
}

function renderSettings() {
  const box = $('setBox');
  box.replaceChildren();
  const row = (label, ...ctl) => {
    const r = el('div', 'row');
    const c = el('div', 'ctl');
    c.append(...ctl);
    r.append(el('label', '', label), c);
    box.append(r);
    return r;
  };
  const save = async patch => { prefs = await api.setSettings(patch); };

  // 回答用的模型: 先放现在用的, 问到 Ollama 装了哪些再换成整张单子
  const model = select('sModel', [[prefs.model, prefs.model]], prefs.model);
  model.onchange = () => save({ model: model.value });
  api.chatModels().then(r => {
    if (!r.list || !r.list.length) return;
    const pairs = r.list.map(n => [n, n]);
    if (!r.list.includes(prefs.model)) pairs.unshift([prefs.model, S.notInstalled(prefs.model)]);
    const fresh = select('sModel', pairs, prefs.model);
    fresh.onchange = model.onchange;
    if (model.isConnected) model.replaceWith(fresh);
  });
  row(S.sModel, model);

  const flags = el('input', 'switch');
  flags.type = 'checkbox';
  flags.id = 'sFlags';
  flags.checked = prefs.flags;
  flags.onchange = () => save({ flags: flags.checked });
  row(S.sFlags, flags);

  const lang = select('sLang', [['system', S.system], ['zh', '中文'], ['en', 'English']], prefs.lang);
  lang.onchange = async () => {
    await save({ lang: lang.value });
    // 整个界面换语言: 重新载入, 回来还停在设置
    location.hash = 'settings' + (backTo === 'book' && nb ? ':' + nb.id : '');
    location.reload();
  };
  row(S.sLang, lang);

  const theme = select('sTheme', [['system', S.system], ['light', S.light], ['dark', S.dark]], prefs.theme);
  theme.onchange = () => save({ theme: theme.value });
  row(S.sTheme, theme);

  const change = el('button', 'pill', S.change);
  change.id = 'sDirBtn';
  const reset = el('button', 'pill', S.useDefault);
  reset.id = 'sDirReset';
  reset.hidden = prefs.isDefault;
  const r = row(S.sDir, reset, change);
  const where = el('div', 'path', prefs.dataPath);
  where.id = 'sDir';
  const err = el('div', 'err');
  r.append(where, err);
  const move = async which => {
    err.textContent = '';
    if (which === 'picked') {
      const p = await api.pickDataDir();
      if (!p) return;
      if (p.error) { err.textContent = S.busyMove; return; }
    }
    change.disabled = reset.disabled = true;
    change.textContent = S.moving;
    const res = await api.moveData(which);
    change.disabled = reset.disabled = false;
    change.textContent = S.change;
    if (!res) return;
    if (res.error) { err.textContent = res.error === 'busy' ? S.busyMove : S.moveFailed(res.error); return; }
    prefs = res;
    dataMoved = true;
    where.textContent = res.dataPath;
    reset.hidden = res.isDefault;
  };
  change.onclick = () => move('picked');
  reset.onclick = () => move('default');
}

// ---------- 接线 ----------

api.on('sources', d => {
  if (!nb || d.id !== nb.id) return;
  nb.sources = d.sources;
  renderSources();
});

api.on('answer', d => {
  if (!nb || d.id !== nb.id || !answering) return;
  if (d.checking) {
    let s = answering.view.querySelector('.checking');
    if (!s) { s = el('div', 'checking'); answering.view.append(s); }
    s.textContent = S.checking(...d.checking);
    scrollChat();
    return;
  }
  if (d.refs) answering.refs = d.refs;
  answering.box.classList.toggle('wait', !d.text);
  if (d.text) renderStreaming(answering.box, d.text, answering.refs);
  scrollChat();
});

api.on('studio', d => {
  if (!nb || d.id !== nb.id) return;
  const job = jobs.find(j => j.job === d.job);
  if (!job) return;
  if (d.checking) {
    const first = !job.checking;
    job.checking = d.checking;
    if (first) renderStudio();
    if (openOut === job.job) showChecking();
    return;
  }
  job.text = d.text;
  if (d.refs) job.refs = d.refs;
  if (openOut === job.job && job.kind === 'report') {
    const doc = $('stBody').querySelector('.doc');
    if (doc) renderStreaming(doc, job.text, job.refs);
  }
});

api.on('cmd', c => {
  if (c === 'new') { if (!$('settings').hidden) leaveSettings(); newNotebook(); }
  else if (c === 'settings') showSettings();
});

$('back').onclick = () => { if (!$('settings').hidden) leaveSettings(); else showHome(); };
$('gear').onclick = showSettings;
$('title').onclick = async () => {
  if (!nb || !$('title').classList.contains('edit')) return;
  const name = await askName(nb.name);
  if (!name || !nb) return;
  nb.name = await api.renameNotebook(nb.id, name);
  $('title').textContent = nb.name;
  document.title = nb.name;
};
$('vBack').onclick = closeView;
$('chHead').textContent = S.chat;
$('clearBtn').textContent = S.clearChat;
$('clearBtn').onclick = async () => {
  if (!nb || answering) return;
  const book = nb;
  const chat = await api.clearChat(book.id);
  if (nb !== book) return;
  book.chat = chat;
  renderChat();
};
$('stBack').onclick = closeOut;
$('stPlay').title = S.play;
$('stExport').title = S.exportAs;
$('stPlay').onclick = () => { const d = openDeck(); if (d) playDeck(d, 0); };
$('stExport').onclick = async () => {
  const fmt = await api.menu([{ id: 'pdf', label: 'PDF' }, { id: 'pptx', label: 'PPT' }]);
  if (fmt) exportDeck(fmt);
};
for (const b of document.querySelectorAll('#tabs button')) {
  b.textContent = { sources: S.sources, chat: S.chat, studio: S.studio }[b.dataset.tab];
  b.onclick = () => showTab(b.dataset.tab);
}
$('addBtn').onclick = async () => {
  const pick = await api.menu([{ id: 'file', label: S.addFile }, { id: 'link', label: S.addLink }, { id: 'text', label: S.addText }]);
  if (!nb) return;
  if (pick === 'file') nb.sources = await api.addFiles(nb.id);
  else if (pick === 'link') {
    const list = await askLink();
    if (list && nb) nb.sources = list;
  } else if (pick === 'text') {
    const r = await askText();
    if (r && nb) nb.sources = await api.addText(nb.id, r.title, r.text);
  }
  if (nb) renderSources();
};
$('askForm').onsubmit = e => { e.preventDefault(); ask(); };
$('q').oninput = fitInput;
$('q').onkeydown = e => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); ask(); }
};

// 把 PDF 拖进窗口
let dragDepth = 0;
const hasFiles = e => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
window.addEventListener('dragenter', e => { if (nb && hasFiles(e)) { dragDepth++; $('drop').hidden = false; } });
window.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; $('drop').hidden = true; } });
window.addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
window.addEventListener('drop', async e => {
  e.preventDefault();
  dragDepth = 0;
  $('drop').hidden = true;
  if (!nb) return;
  const files = [...e.dataTransfer.files].map(f => api.pathOf(f)).filter(Boolean);
  if (files.length) { nb.sources = await api.addFiles(nb.id, files); renderSources(); }
});

document.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || !$('modal').hidden || !$('settings').hidden) return;
  if (narrow.matches) { if ($('book').dataset.tab === 'studio' && openOut) closeOut(); else if ($('book').dataset.tab === 'sources' && viewing) closeView(); }
  else if (openOut) closeOut();
  else if (viewing) closeView();
});

// 换了语言重新载入时, 回到设置 (要是从笔记本进的设置, 先打开那本)
const again = location.hash.match(/^#settings(?::([0-9a-f]{10}))?$/);
history.replaceState(null, '', location.pathname);
if (again) {
  if (again[1]) { try { await openBook(again[1]); } catch { await showHome(); } } else await showHome();
  showSettings();
} else showHome();
