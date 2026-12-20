// 设置: 存在 <程序资料夹>/settings.json (不跟着笔记本搬家)

'use strict';

const fs = require('node:fs');
const path = require('node:path');

const DEFAULTS = Object.freeze({
  model: 'qwen3.5:9b', // 回答用的模型
  flags: true,         // 对不上原文的句子划波浪线
  lang: 'system',      // 界面语言: system / zh / en
  theme: 'system',     // 深色浅色: system / light / dark
  dataDir: null,       // 笔记本放哪 (null = 程序资料夹里的 notebooks)
});

function clean(s) {
  s = s && typeof s === 'object' ? s : {};
  const out = { ...DEFAULTS };
  if (typeof s.model === 'string' && s.model.trim() && s.model.length < 200) out.model = s.model.trim();
  if (typeof s.flags === 'boolean') out.flags = s.flags;
  if (['system', 'zh', 'en'].includes(s.lang)) out.lang = s.lang;
  if (['system', 'light', 'dark'].includes(s.theme)) out.theme = s.theme;
  if (typeof s.dataDir === 'string' && path.isAbsolute(s.dataDir)) out.dataDir = s.dataDir;
  return out;
}

let file = null;
let cur = { ...DEFAULTS };

function init(dir) {
  file = path.join(dir, 'settings.json');
  try { cur = clean(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch { cur = clean(); }
}

const get = () => ({ ...cur });

function set(patch) {
  cur = clean({ ...cur, ...patch });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + '.tmp', JSON.stringify(cur, null, 2));
  fs.renameSync(file + '.tmp', file);
  return get();
}

module.exports = { init, get, set, clean, DEFAULTS };
