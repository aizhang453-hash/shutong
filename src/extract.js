// 把各种文件里的字取出来, 变成一段一段的纯文字 (段落之间空一行, 跟贴的文字一样拆段):
//   纯文字文件 (.txt): 认 UTF-8、UTF-16, 不是的当 GB18030 (中文 Windows 存的)
//   Word (.docx): 自己解开 zip 读 word/document.xml (还有脚注、尾注); 表格一行一段, 格子之间用「 | 」
//   旧的 Word (.doc): 苹果电脑自带的 textutil 转
//   PPT (.pptx): 按放映顺序一页一段, 开头写「第 N 页」, 有备注的接在后面
//   Excel (.xlsx) 和 .csv: 一个工作表一段, 一行一行; 第一行是表头的话, 每行写成「列名: 值 | 列名: 值」
//     (切成小段以后每段也知道每个数是哪一列的); 日期、百分比照 Excel 显示的样子写

'use strict';

const fs = require('node:fs');
const zlib = require('node:zlib');
const { execFile } = require('node:child_process');

// ---------- 纯文字 ----------

function decodeText(buf) {
  if (buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF) return buf.subarray(3).toString('utf8');
  if (buf[0] === 0xFF && buf[1] === 0xFE) return new TextDecoder('utf-16le').decode(buf.subarray(2));
  if (buf[0] === 0xFE && buf[1] === 0xFF) return new TextDecoder('utf-16be').decode(buf.subarray(2));
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch {}
  try { return new TextDecoder('gb18030').decode(buf); } catch {}
  return buf.toString('latin1');
}

function tidy(text) {
  return text.replace(/\r\n?/g, '\n').replace(/[ \t\u00A0]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

function readTxt(file) {
  return tidy(decodeText(fs.readFileSync(file)));
}

// ---------- zip ----------

const UNZIP_MAX = 400 * 1024 * 1024;

function unzip(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw Object.assign(new Error('不是 zip'), { code: 'bad' });
  const n = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const files = new Map();
  for (let k = 0; k < n && p + 46 <= buf.length; k++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const nameLen = buf.readUInt16LE(p + 28);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    files.set(name, { method: buf.readUInt16LE(p + 10), size: buf.readUInt32LE(p + 20), local: buf.readUInt32LE(p + 42) });
    p += 46 + nameLen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  // 解开的字一共最多 UNZIP_MAX (故意做坏的文件, 几百 KB 能解开成几十 GB, 会把程序撑死)
  let left = UNZIP_MAX;
  return name => {
    const f = files.get(name);
    if (!f) return null;
    const start = f.local + 30 + buf.readUInt16LE(f.local + 26) + buf.readUInt16LE(f.local + 28);
    const data = buf.subarray(start, start + f.size);
    let out = null;
    if (f.method === 0) out = data;
    else if (f.method === 8) {
      try { out = zlib.inflateRawSync(data, { maxOutputLength: Math.max(1, left) }); } catch (e) {
        if (e && (e.code === 'ERR_BUFFER_TOO_LARGE' || e instanceof RangeError)) throw Object.assign(new Error('解开太大'), { code: 'bad' });
        throw e;
      }
    }
    if (!out) return null;
    left -= out.length;
    if (left < 0) throw Object.assign(new Error('解开太大'), { code: 'bad' });
    return out.toString('utf8');
  };
}

// ---------- XML ----------

const ENT = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
function unescapeXml(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => {
    if (e[0] === '#') {
      const c = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(c) && c >= 0 && c <= 0x10ffff ? String.fromCodePoint(c) : m;
    }
    return ENT[e] != null ? ENT[e] : m;
  });
}

// 依次给出 { tag, close, empty, attrs } 或 { text }
function* xmlTokens(xml) {
  const re = /<(\/?)([\w:.-]+)([^>]*?)(\/?)>|<[?!][^>]*>|([^<]+)/g;
  let m;
  while ((m = re.exec(xml))) {
    if (m[5] != null) yield { text: unescapeXml(m[5]) };
    else if (m[2]) yield { tag: m[2], close: !!m[1], empty: !!m[4], attrs: m[3] || '' };
  }
}

const attr = (attrs, name) => {
  const m = new RegExp('(?:^|\\s)' + name.replace(/[:.]/g, '\\$&') + '="([^"]*)"').exec(attrs);
  return m ? unescapeXml(m[1]) : null;
};

// ---------- Word ----------

// word/document.xml (或脚注): 段落、表格
function docxParas(xml) {
  const out = [];
  const paras = [];   // 正在拼的段落 (文本框里的段落会套在段落里)
  const cells = [];   // 表格: 每层一个 { row: [格子], cell: [段落] }
  let take = 0;       // 在 <w:t> 里
  let skip = 0;       // 在删掉的字、域代码里
  const emit = t => {
    if (cells.length) cells[cells.length - 1].cell.push(t);
    else out.push(t);
  };
  for (const tk of xmlTokens(xml)) {
    if (tk.text != null) {
      if (take && !skip && paras.length) paras[paras.length - 1].t += tk.text;
      continue;
    }
    const { tag, close, empty } = tk;
    switch (tag) {
      case 'w:p':
        if (empty) break;
        if (!close) paras.push({ t: '', list: false, head: false });
        else if (paras.length) {
          const p = paras.pop();
          const t = p.t.replace(/[ \t]+/g, ' ').trim();
          if (t) emit((p.list ? '• ' : '') + t);
        }
        break;
      case 'w:numPr': if (!close && paras.length) paras[paras.length - 1].list = true; break;
      case 'w:t': take = close ? 0 : empty ? take : 1; break;
      case 'w:delText': case 'w:instrText': skip = close ? 0 : empty ? skip : 1; break;
      case 'w:tab': if (!close && paras.length) paras[paras.length - 1].t += ' '; break;
      case 'w:br': case 'w:cr': if (!close && paras.length) paras[paras.length - 1].t += ' '; break;
      case 'w:tbl': if (close) cells.pop(); else cells.push({ row: [], cell: [] }); break;
      case 'w:tc':
        if (close && cells.length) {
          const c = cells[cells.length - 1];
          c.row.push(c.cell.join(' '));
          c.cell = [];
        }
        break;
      case 'w:tr':
        if (close && cells.length) {
          const c = cells[cells.length - 1];
          const line = c.row.filter(x => x).join(' | ');
          c.row = [];
          if (line) {
            if (cells.length > 1) cells[cells.length - 2].cell.push(line);
            else out.push(line);
          }
        }
        break;
    }
  }
  return out;
}

function readDocx(file) {
  const get = unzip(fs.readFileSync(file));
  const main = get('word/document.xml');
  if (main == null) throw Object.assign(new Error('不是 Word 文件'), { code: 'bad' });
  const paras = docxParas(main);
  for (const extra of ['word/footnotes.xml', 'word/endnotes.xml']) {
    const x = get(extra);
    if (x) paras.push(...docxParas(x));
  }
  return tidy(paras.join('\n\n'));
}

function readDoc(file) {
  return new Promise((resolve, reject) => {
    execFile('/usr/bin/textutil', ['-convert', 'txt', '-stdout', file], { maxBuffer: 256 * 1024 * 1024 }, (err, out) => {
      if (err) reject(Object.assign(new Error('读不了 Word 文件'), { code: 'bad' }));
      else resolve(tidy(out));
    });
  });
}

// ---------- PPT ----------

function rels(xml) {
  const map = new Map();
  if (!xml) return map;
  for (const tk of xmlTokens(xml)) {
    if (tk.tag === 'Relationship' && !tk.close) map.set(attr(tk.attrs, 'Id'), { type: attr(tk.attrs, 'Type') || '', target: attr(tk.attrs, 'Target') || '' });
  }
  return map;
}

function resolvePath(base, target) {
  if (target.startsWith('/')) return target.slice(1);
  const parts = base.split('/').slice(0, -1);
  for (const seg of target.split('/')) {
    if (seg === '..') parts.pop();
    else if (seg && seg !== '.') parts.push(seg);
  }
  return parts.join('/');
}

// 一页上的段落 (按出现的先后)
function slideParas(xml, notes) {
  const out = [];
  let cur = null;
  let take = 0;
  let field = 0; // 页码之类的自动字段
  let placeholder = ''; // 备注页里: 只要正文 (body), 不要幻灯片缩图、页码
  for (const tk of xmlTokens(xml)) {
    if (tk.text != null) {
      if (take && !field && cur && (!notes || placeholder === 'body')) cur.t += tk.text;
      continue;
    }
    const { tag, close, empty } = tk;
    if (tag === 'p:sp' && !close) placeholder = '';
    else if (tag === 'p:ph' && !close) placeholder = attr(tk.attrs, 'type') || 'body';
    else if (tag === 'a:p' && !empty) {
      if (!close) cur = { t: '' };
      else if (cur) { const t = cur.t.replace(/\s+/g, ' ').trim(); if (t) out.push(t); cur = null; }
    } else if (tag === 'a:t') take = close ? 0 : empty ? take : 1;
    else if (tag === 'a:fld') field = !close && !empty && /slidenum|datetime/i.test(attr(tk.attrs, 'type') || '') ? 1 : 0;
    else if (tag === 'a:br' && cur) cur.t += ' ';
  }
  return out;
}

function readPptx(file, lang) {
  const get = unzip(fs.readFileSync(file));
  const pres = get('ppt/presentation.xml');
  if (pres == null) throw Object.assign(new Error('不是 PPT 文件'), { code: 'bad' });
  const pr = rels(get('ppt/_rels/presentation.xml.rels'));
  const order = [];
  for (const tk of xmlTokens(pres)) {
    if (tk.tag === 'p:sldId' && !tk.close) {
      const r = pr.get(attr(tk.attrs, 'r:id'));
      if (r) order.push(resolvePath('ppt/presentation.xml', r.target));
    }
  }
  const zh = /^zh/i.test(lang || '');
  const blocks = [];
  order.forEach((slide, k) => {
    const xml = get(slide);
    if (!xml) return;
    const lines = slideParas(xml, false);
    const sr = rels(get(slide.replace(/([^/]+)$/, '_rels/$1.rels')));
    for (const r of sr.values()) {
      if (!/\/notesSlide$/.test(r.type)) continue;
      const nx = get(resolvePath(slide, r.target));
      const notes = nx ? slideParas(nx, true) : [];
      if (notes.length) lines.push((zh ? '备注：' : 'Notes: ') + notes.join(' '));
    }
    if (lines.length) blocks.push([zh ? `第 ${k + 1} 页` : `Slide ${k + 1}`, ...lines].join('\n'));
  });
  return tidy(blocks.join('\n\n'));
}

// ---------- 表格 (Excel、CSV) ----------

// rows: [[{ v: 字, text: 是不是字 (不是数字、日期) }]]; 返回一行一行的文字
function tableLines(rows) {
  rows = rows.map(r => {
    const row = r.map(c => (c && String(c.v).trim() ? { v: String(c.v).replace(/\s*\n\s*/g, ' ').trim(), text: c.text } : null));
    while (row.length && !row[row.length - 1]) row.pop();
    return row;
  }).filter(r => r.length);
  // 表头: 前五行里第一行有两个以上格子、都是字的
  let h = -1;
  for (let k = 0; k < Math.min(5, rows.length - 1); k++) {
    const cells = rows[k].filter(Boolean);
    if (cells.length >= 2 && cells.every(c => c.text)) { h = k; break; }
  }
  const out = [];
  rows.forEach((r, k) => {
    if (h < 0 || k <= h) { out.push(r.map(c => (c ? c.v : '')).join(' | ').replace(/(?: \| )+$/, '')); return; }
    const head = rows[h];
    const parts = [];
    r.forEach((c, j) => { if (c) parts.push((head[j] ? head[j].v : colName(j)) + ': ' + c.v); });
    out.push(parts.join(' | '));
  });
  return out.filter(Boolean);
}

function colName(j) {
  let s = '';
  for (j++; j > 0; j = Math.floor((j - 1) / 26)) s = String.fromCharCode(65 + (j - 1) % 26) + s;
  return s;
}
const colIndex = ref => {
  const m = /^([A-Z]+)/i.exec(ref || '');
  if (!m) return -1;
  let n = 0;
  for (const ch of m[1].toUpperCase()) n = n * 26 + ch.charCodeAt(0) - 64;
  return n - 1;
};

// Excel 的数字格式: 日期 / 百分比 / 普通数
// 自带的格式编号 (中文版 Excel 的 27–36、50–58 是「2026年10月」「10时30分」这种)
const BUILTIN = { 9: 'pct', 10: 'pct', 14: 'date', 15: 'date', 16: 'date', 17: 'date', 18: 'time', 19: 'time', 20: 'time', 21: 'time', 22: 'datetime',
  27: 'date', 28: 'date', 29: 'date', 30: 'date', 31: 'date', 32: 'time', 33: 'time', 34: 'time', 35: 'time', 36: 'date',
  45: 'time', 46: 'time', 47: 'time', 50: 'date', 51: 'date', 52: 'date', 53: 'date', 54: 'date', 55: 'time', 56: 'time', 57: 'date', 58: 'date' };
function fmtKind(id, code) {
  if (code == null) return BUILTIN[id] || '';
  const bare = code.replace(/"[^"]*"|\[[^\]]*\]|\\./g, '');
  if (/%/.test(bare)) return 'pct';
  const t = /[hs]/i.test(bare);
  const d = /[yd]/i.test(bare) || /m/i.test(bare) && !t && !/[0#?]/.test(bare);
  if (d && t) return 'datetime';
  if (d) return 'date';
  if (t) return 'time';
  return '';
}
function plainNum(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return String(v);
  return Number.isInteger(n) ? String(n) : String(parseFloat(n.toPrecision(12)));
}
function excelDate(serial, kind, d1904) {
  const ms = Math.round(serial * 86400000) + (d1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30));
  const iso = new Date(ms).toISOString();
  if (kind === 'time') return iso.slice(11, 16);
  if (kind === 'datetime') return iso.slice(0, 10) + ' ' + iso.slice(11, 16);
  return iso.slice(0, 10);
}

function readXlsx(file, lang) {
  const get = unzip(fs.readFileSync(file));
  const wb = get('xl/workbook.xml');
  if (wb == null) throw Object.assign(new Error('不是 Excel 文件'), { code: 'bad' });
  const wr = rels(get('xl/_rels/workbook.xml.rels'));
  const sheets = [];
  let d1904 = false;
  for (const tk of xmlTokens(wb)) {
    if (tk.tag === 'workbookPr' && /date1904="(1|true)"/.test(tk.attrs)) d1904 = true;
    if (tk.tag === 'sheet' && !tk.close) {
      const state = attr(tk.attrs, 'state');
      const r = wr.get(attr(tk.attrs, 'r:id'));
      if (r && state !== 'hidden' && state !== 'veryHidden') sheets.push({ name: attr(tk.attrs, 'name') || '', path: resolvePath('xl/workbook.xml', r.target) });
    }
  }
  // 共用的字
  const shared = [];
  const ss = get('xl/sharedStrings.xml');
  if (ss) {
    let cur = null;
    let inT = 0;
    let ph = 0;
    for (const tk of xmlTokens(ss)) {
      if (tk.text != null) { if (cur != null && inT && !ph) cur += tk.text; continue; }
      if (tk.tag === 'si') { if (!tk.close) cur = tk.empty ? (shared.push(''), null) : ''; else { shared.push(cur || ''); cur = null; } }
      else if (tk.tag === 't') inT = tk.close || tk.empty ? 0 : 1;
      else if (tk.tag === 'rPh') ph = tk.close || tk.empty ? 0 : 1; // 日文注音, 不要
    }
  }
  // 每种格子样式用哪个数字格式
  const xfKind = [];
  const st = get('xl/styles.xml');
  if (st) {
    const codes = new Map();
    let inXfs = false;
    for (const tk of xmlTokens(st)) {
      if (tk.tag === 'numFmt' && !tk.close) codes.set(Number(attr(tk.attrs, 'numFmtId')), attr(tk.attrs, 'formatCode') || '');
      else if (tk.tag === 'cellXfs') inXfs = !tk.close && !tk.empty;
      else if (inXfs && tk.tag === 'xf' && !tk.close) {
        const id = Number(attr(tk.attrs, 'numFmtId') || 0);
        xfKind.push(fmtKind(id, codes.get(id)));
      }
    }
  }
  const zh = /^zh/i.test(lang || '');
  const blocks = [];
  for (const sh of sheets) {
    const xml = get(sh.path);
    if (!xml) continue;
    const rows = [];
    let row = null;
    let cell = null;
    let into = '';
    for (const tk of xmlTokens(xml)) {
      if (tk.text != null) { if (cell && into) cell[into] += tk.text; continue; }
      const { tag, close, empty, attrs } = tk;
      if (tag === 'row') {
        if (!close) { row = []; const r = Number(attr(attrs, 'r')); if (r) while (rows.length < r - 1) rows.push([]); if (empty) { rows.push(row); row = null; } }
        else if (row) { rows.push(row); row = null; }
      } else if (tag === 'c' && row) {
        if (!close) {
          cell = { ref: attr(attrs, 'r'), t: attr(attrs, 't') || 'n', s: Number(attr(attrs, 's') || 0), v: '', is: '' };
          if (empty) cell = null;
        } else if (cell) {
          let v = null;
          let text = true;
          if (cell.t === 's') v = shared[Number(cell.v)] ?? '';
          else if (cell.t === 'inlineStr') v = cell.is;
          else if (cell.t === 'str') v = cell.v;
          else if (cell.t === 'b') v = cell.v === '1' ? 'TRUE' : 'FALSE';
          else if (cell.t === 'e') v = cell.v;
          else if (cell.v !== '') {
            text = false;
            const k = xfKind[cell.s] || '';
            const n = Number(cell.v);
            if ((k === 'date' || k === 'datetime' || k === 'time') && Number.isFinite(n)) v = excelDate(n, k, d1904);
            else if (k === 'pct' && Number.isFinite(n)) v = plainNum(n * 100) + '%';
            else v = plainNum(cell.v);
          }
          if (v != null) {
            const j = colIndex(cell.ref);
            row[j >= 0 ? j : row.length] = { v, text };
          }
          cell = null;
        }
      } else if (cell && tag === 'v') into = close || empty ? '' : 'v';
      else if (cell && tag === 't') into = close || empty ? '' : 'is';
      else if (cell && tag === 'f') into = '';
    }
    const lines = tableLines(rows.map(r => Array.from(r, c => c || null)));
    if (lines.length) blocks.push([zh ? `工作表「${sh.name}」` : `Sheet: ${sh.name}`, ...lines].join('\n'));
  }
  return tidy(blocks.join('\n\n'));
}

// CSV: 引号里的逗号、换行都算格子里的; 分号、Tab 分隔的也认
function parseCsv(text) {
  const first = text.split('\n', 1)[0];
  const count = ch => first.split(ch).length - 1;
  const sep = [',', ';', '\t'].sort((a, b) => count(b) - count(a))[0];
  const rows = [];
  let row = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; }
      else cur += ch;
    } else if (ch === '"' && cur === '') q = true;
    else if (ch === sep) { row.push(cur); cur = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cur); rows.push(row); row = []; cur = '';
    } else cur += ch;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows;
}

function readCsv(file) {
  const rows = parseCsv(decodeText(fs.readFileSync(file)));
  const isNum = s => /^\s*[-+]?[$¥€£]?\s*[\d,]*\.?\d+\s*%?\s*$/.test(s);
  return tidy(tableLines(rows.map(r => r.map(v => ({ v, text: !isNum(v) })))).join('\n'));
}

module.exports = { readTxt, readDocx, readDoc, readPptx, readXlsx, readCsv, parseCsv, tableLines, decodeText, docxParas, slideParas, unzip };
