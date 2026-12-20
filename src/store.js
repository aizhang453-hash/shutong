// 笔记本存在电脑上: <根文件夹>/<编号>/ (根文件夹默认是 <程序资料夹>/notebooks, 设置里能换)
//   notebook.json   名字、资料列表、对话、笔记
//   sources/<资料编号>.pdf 或 .txt   资料原件 (拷一份进来, 原文件挪走删掉也不怕)
//            .docx .pptx …        Word、PPT 原件 (取出的字在 .txt)
//            .jpg                 照片 (转正、转成 JPEG 的那张)
//            .m4a .segs.json      录音视频的声音和每句话在第几秒 (听写的字在 .txt)
//   chunks/<资料编号>.json           拆好的小段
//   vectors/<资料编号>.f32           每段的向量 (一段 dim 个数)

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

let root = null;
let external = false; // 用户自己挑的文件夹: 外接硬盘拔了的话, 别在原地新建一个

function init(dir, opts = {}) {
  root = dir;
  external = !!opts.external;
  available();
}

const where = () => root;

// 根文件夹在不在 (不在就建, 但用户挑的文件夹连上一级都没了就算找不到)
function available() {
  if (fs.existsSync(root)) return true;
  if (external && !fs.existsSync(path.dirname(root))) return false;
  try { fs.mkdirSync(root, { recursive: true }); return true; } catch { return false; }
}

const newId = () => crypto.randomBytes(5).toString('hex');
const okId = id => typeof id === 'string' && /^[0-9a-f]{10}$/.test(id);

function dir(id) {
  if (!okId(id)) throw new Error('bad id');
  if (!available()) throw new Error('missing');
  return path.join(root, id);
}

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, file);
}

function readJson(file, dflt) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return dflt; }
}

// 找不到根文件夹时返回 null
function list() {
  if (!available()) return null;
  const out = [];
  for (const id of fs.readdirSync(root)) {
    if (!okId(id)) continue;
    const nb = readJson(path.join(root, id, 'notebook.json'));
    if (nb) out.push({ id, name: nb.name, created: nb.created, updated: nb.updated, sources: nb.sources.length });
  }
  return out.sort((a, b) => b.updated - a.updated);
}

function create(name) {
  const now = Date.now();
  const nb = { id: newId(), name, created: now, updated: now, sources: [], chat: [], notes: [], studio: [] };
  writeJson(path.join(dir(nb.id), 'notebook.json'), nb);
  return nb;
}

function load(id) {
  const nb = readJson(path.join(dir(id), 'notebook.json'));
  if (!nb) return null;
  nb.chat = nb.chat || [];
  nb.notes = nb.notes || [];
  nb.studio = nb.studio || [];
  return nb;
}

function save(nb, touch = true) {
  if (touch) nb.updated = Date.now();
  writeJson(path.join(dir(nb.id), 'notebook.json'), nb);
}

function remove(id) {
  fs.rmSync(dir(id), { recursive: true, force: true });
}

// ext: pdf、txt (旧的写法 'text' 也算 txt)、jpg、m4a、segs.json、docx 这些
function srcFile(id, sid, ext) {
  if (!okId(sid)) throw new Error('bad id');
  if (ext === 'text') ext = 'txt';
  if (!/^[a-z0-9]+(\.[a-z0-9]+)?$/.test(ext)) throw new Error('bad ext');
  return path.join(dir(id), 'sources', sid + '.' + ext);
}

function writeChunks(id, sid, chunks) {
  writeJson(path.join(dir(id), 'chunks', sid + '.json'), chunks);
}

function readChunks(id, sid) {
  return readJson(path.join(dir(id), 'chunks', sid + '.json'), []);
}

function writeVecs(id, sid, vecs) {
  const file = path.join(dir(id), 'vectors', sid + '.f32');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + '.tmp', Buffer.from(vecs.buffer, vecs.byteOffset, vecs.byteLength));
  fs.renameSync(file + '.tmp', file);
}

function readVecs(id, sid) {
  try {
    const b = fs.readFileSync(path.join(dir(id), 'vectors', sid + '.f32'));
    return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  } catch { return null; }
}

// 摘要 (summary.js): { v, lang, chunks, levels: [[{ a, b, sents: [{ t, c }], v }]], done }
function writeSummary(id, sid, sum) {
  if (!okId(sid)) throw new Error('bad id');
  writeJson(path.join(dir(id), 'summaries', sid + '.json'), sum);
}

function readSummary(id, sid) {
  if (!okId(sid)) return null;
  return readJson(path.join(dir(id), 'summaries', sid + '.json'), null);
}

function removeSummary(id, sid) {
  if (okId(sid)) fs.rmSync(path.join(dir(id), 'summaries', sid + '.json'), { force: true });
}

function removeSource(id, sid) {
  if (!okId(sid)) return;
  const src = path.join(dir(id), 'sources');
  let names = [];
  try { names = fs.readdirSync(src); } catch {}
  for (const n of names) if (n.startsWith(sid + '.')) fs.rmSync(path.join(src, n), { force: true });
  for (const f of [path.join(dir(id), 'chunks', sid + '.json'), path.join(dir(id), 'vectors', sid + '.f32'), path.join(dir(id), 'summaries', sid + '.json')]) fs.rmSync(f, { force: true });
}

module.exports = { init, where, available, newId, okId, list, create, load, save, remove, srcFile, writeChunks, readChunks, writeVecs, readVecs, writeSummary, readSummary, removeSummary, removeSource };
