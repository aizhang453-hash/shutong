// 网页能用的几件事 (只放这些, 网页碰不到电脑上别的东西)
'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

const call = (ch, ...a) => ipcRenderer.invoke(ch, ...a);

contextBridge.exposeInMainWorld('shutong', {
  status: () => call('status'),
  listNotebooks: () => call('nb:list'),
  createNotebook: name => call('nb:create', name),
  openNotebook: id => call('nb:open', id),
  renameNotebook: (id, name) => call('nb:rename', id, name),
  deleteNotebook: id => call('nb:delete', id),
  addFiles: (id, files) => call('src:addFiles', id, files),
  addLink: (id, link) => call('src:addLink', id, link),
  mediaMap: (id, sid) => call('src:media', id, sid),
  openLink: url => call('open:link', url),
  addText: (id, title, text) => call('src:addText', id, title, text),
  deleteSource: (id, sid) => call('src:delete', id, sid),
  retrySource: (id, sid) => call('src:retry', id, sid),
  chunk: (id, sid, i, sentence, s) => call('src:chunk', id, sid, i, sentence, s),
  sourceSummary: (id, sid) => call('src:summary', id, sid),
  pickSources: (id, sids, on) => call('src:pick', id, sids, on),
  sourceText: (id, sid) => call('src:text', id, sid),
  ask: (id, q) => call('ask', id, q),
  stop: id => call('stop', id),
  clearChat: id => call('chat:clear', id),
  addNote: (id, msgId) => call('note:add', id, msgId),
  deleteNote: (id, noteId) => call('note:delete', id, noteId),
  make: (id, kind, type, job) => call('st:make', id, kind, type, job),
  stopMaking: id => call('st:stop', id),
  deleteItem: (id, itemId) => call('st:delete', id, itemId),
  exportSlides: (id, itemId, fmt, sizes) => call('st:export', id, itemId, fmt, sizes),
  shot: ipcRenderer.sendSync('shot'),
  menu: items => call('menu', items),
  lang: ipcRenderer.sendSync('lang'),
  getSettings: () => call('set:get'),
  setSettings: patch => call('set:set', patch),
  chatModels: () => call('set:models'),
  pickDataDir: () => call('set:pickDir'),
  moveData: which => call('set:moveData', which),
  pathOf: file => webUtils.getPathForFile(file),
  on: (ch, fn) => {
    if (!['sources', 'answer', 'cmd', 'studio'].includes(ch)) return;
    ipcRenderer.on(ch, (e, data) => fn(data));
  },
});
