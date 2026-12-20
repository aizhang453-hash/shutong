// 把资料拆成一小段一小段 (检索和标出处都按段来)。
// PDF: 先把 pdf.js 给的文字块拼成行、行拼成段落, 再把段落装成大小差不多的小段, 每段记住在哪页哪个位置 (rects)。
// 贴的文字: 按空行分段落, 每段记住在原文里第几个字到第几个字 (start, end)。

'use strict';

const CJK = /[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/;
const CJK_G = new RegExp(CJK.source, 'g');

// PDF 里常把汉字存成长得一样的「部首」字 (像 ⻘⻋⺠ ⽯⽉⽇), 按字搜、检查出处都对不上, 换回普通汉字。
// 部首补充区的对应表来自 Unicode 的 EquivalentUnifiedIdeograph.txt (18.0); 康熙部首和兼容汉字用 NFKC 就能换。
const RADICALS = new Map();
{
  const p = '⺁厂⺂乛⺃乚⺄乙⺅亻⺆冂⺇𠘨⺈刀⺉刂⺊卜⺋㔾⺌小⺍小⺎兀⺏尣⺐尢⺑𡯂⺒巳⺓幺⺔彑⺕𫜹⺖忄⺗心⺘扌⺙攵⺛旡⺜日⺝月⺞歺⺟母⺠民⺡氵⺢氺⺣灬⺤爫⺥爫⺦丬⺧牛⺨犭⺩王⺪𤴔⺫目⺬示⺭礻⺮𥫗⺯糹⺰纟⺱罓⺲罒⺳㓁⺴冗⺵𦉫⺶羊⺷𦍌⺸𦍋⺹耂⺺肀⺻聿⺼肉⺽𦥑⺾艹⺿艹⻀艹⻁虎⻂衤⻃覀⻄西⻅见⻆角⻇𧢲⻈讠⻉贝⻊𧾷⻋车⻌辶⻍辶⻎辶⻏邑⻐钅⻑長⻒镸⻓长⻔门⻕𨸏⻖阝⻗雨⻘青⻙韦⻚页⻛风⻜飞⻝食⻞𩙿⻟飠⻠饣⻡𩠐⻢马⻣骨⻤鬼⻥鱼⻦鸟⻧卤⻨麦⻩黄⻪黾⻫斉⻬齐⻭歯⻮齿⻯竜⻰龙⻱龜⻲亀⻳龟';
  const a = Array.from(p); // 有的对应字是生僻字 (占两个位置), 按字读
  for (let i = 0; i < a.length; i += 2) RADICALS.set(a[i], a[i + 1]);
}
function normCJK(s) {
  s = s.replace(/\u00AD/g, '').replace(/[\u00A0\u2007\u202F]/g, ' ').replace(/[\uFB00-\uFB06]/g, ch => ch.normalize('NFKC'));
  return s.replace(/[\u2E80-\u2EFF\u2F00-\u2FDF\uF900-\uFAFF]|[\u{2F800}-\u{2FA1F}]/gu, ch => RADICALS.get(ch) || ch.normalize('NFKC'));
}

// 长度按「多少个意思单位」算: 一个汉字算 1, 英文大约三个字母算 1
function units(s) {
  const cjk = (s.match(CJK_G) || []).length;
  return cjk + (s.length - cjk) / 3;
}

const TARGET = 320; // 一段大约多长
const MAX = 520;    // 超过就切开

function joinPiece(a, b) {
  if (!a) return b;
  if (!b) return a;
  const last = a[a.length - 1];
  const first = b[0];
  if (/\s/.test(last) || /\s/.test(first)) return a + b;
  if (CJK.test(last) || CJK.test(first)) return a + b;
  if (last === '-' && /[a-z]/.test(first) && /[a-z]-$/.test(a)) return a.slice(0, -1) + b; // 英文换行断词
  return a + ' ' + b;
}

// 一句一句切 (句号、问号、感叹号、分号后面切; 英文句号后面要有空格)
function sentences(s) {
  const out = [];
  const re = /[^。！？；!?;]*?(?:[。！？；!?;]+[”’」』)）"']*|\.(?=\s)|$)/g;
  let m;
  while ((m = re.exec(s)) && m[0]) {
    out.push(m[0]);
    if (re.lastIndex >= s.length) break;
  }
  if (!out.length) out.push(s);
  return out;
}

// ---------- PDF ----------

// pages: [{ page, width, height, items: [{ str, x, y, w, h, eol }] }] (x, y 是 PDF 坐标, y 是文字基线)
function pdfLines(pages) {
  const lines = [];
  for (const pg of pages) {
    let cur = null;
    let lastEol = false;
    for (const it of pg.items) {
      const str = normCJK(it.str);
      if (!str && !it.eol) continue;
      const h = Math.max(1, it.h || 1);
      const newLine = !cur || lastEol || Math.abs(it.y - cur.y) > h * 0.5 || it.x < cur.x1 - h * 2;
      if (newLine && str.trim()) {
        if (cur && cur.text.trim()) lines.push(cur);
        cur = { page: pg.page, text: '', x0: it.x, x1: it.x, y: it.y, h, pageY0: pg.y0 || 0, pageH: pg.height, wide: pg.width > pg.height * 1.15 };
      }
      if (cur && str) {
        const gap = it.x - cur.x1;
        let piece = str;
        if (cur.text && !/\s$/.test(cur.text) && !/^\s/.test(piece) && gap > h * 0.15 &&
            !CJK.test(cur.text[cur.text.length - 1]) && !CJK.test(piece[0])) piece = ' ' + piece;
        cur.text += piece;
        cur.x0 = Math.min(cur.x0, it.x);
        cur.x1 = Math.max(cur.x1, it.x + (it.w || 0));
        cur.h = Math.max(cur.h, h);
      }
      lastEol = !!it.eol;
    }
    if (cur && cur.text.trim()) lines.push(cur);
  }
  for (const l of lines) l.text = l.text.replace(/\s+/g, ' ').trim();
  return dropHeaders(lines.filter(l => l.text));
}

// 去掉页码和每页都有的页眉页脚
function dropHeaders(lines) {
  const pages = new Set(lines.map(l => l.page)).size;
  const edge = l => l.pageH && (l.y - l.pageY0 > l.pageH * 0.92 || l.y - l.pageY0 < l.pageH * 0.08);
  const key = l => l.text.replace(/\d+/g, '#').replace(/\s/g, '');
  const count = new Map();
  for (const l of lines) if (edge(l)) count.set(key(l), (count.get(key(l)) || 0) + 1);
  return lines.filter(l => {
    if (!edge(l)) return true;
    if (/^[-–—\s]*(\d+|[ivxlcdm]+|第\s*\d+\s*页(\s*[,，/]?\s*共\s*\d+\s*页)?|page\s*\d+(\s*of\s*\d+)?|\d+\s*\/\s*\d+)[-–—\s]*$/i.test(l.text)) return false;
    const n = count.get(key(l)) || 0;
    return !(pages >= 3 && n >= 3 && n >= pages * 0.3);
  });
}

function pdfParagraphs(lines) {
  const paras = [];
  let cur = null;
  let prev = null;
  // 这一行所在那一栏的右边大概在哪: 同一页、左边差不多对齐的行, 右边排在四分之三那个 (两栏的论文左栏不会拿右栏比;
  // 不用最靠右的, 不然上面一行横跨两栏的标题、摘要会把左栏每一行都算成「很短」)
  const right = new Map();
  const byPage = new Map();
  for (const l of lines) (byPage.get(l.page) || byPage.set(l.page, []).get(l.page)).push(l);
  for (const ls of byPage.values()) for (const l of ls) {
    const xs = ls.filter(o => Math.abs(o.x0 - l.x0) <= l.h * 2.5).map(o => o.x1).sort((a, b) => a - b);
    right.set(l, Math.max(l.x1, xs[Math.floor((xs.length - 1) * 0.75)] || 0));
  }
  const BULLET = /^(?:[•●○◦▪■□◆◇▸►‣⁃·∙\-–—*]\s|\(?\d{1,2}[.)）、]\s?\S|\(?[a-z][.)]\s|第[一二三四五六七八九十百零〇\d]+[条章节款]|[一二三四五六七八九十]+、)/;
  const step = new Map(); // 每页平常的行距 (相邻两行基线差的中位数)
  const gaps = new Map();
  for (let k = 1; k < lines.length; k++) {
    const a = lines[k - 1], b = lines[k];
    const g = a.y - b.y;
    if (a.page === b.page && g > 0 && g < Math.max(a.h, b.h) * 3) (gaps.get(a.page) || gaps.set(a.page, []).get(a.page)).push(g);
  }
  for (const [pg, g] of gaps) { g.sort((x, y) => x - y); step.set(pg, g[Math.floor(g.length / 2)]); }
  for (const l of lines) {
    let brk = !cur || l.page !== prev.page;
    if (!brk) {
      const gap = prev.y - l.y;
      const usual = step.get(l.page) || Math.max(prev.h, l.h) * 1.5;
      const ended = /[。！？.!?:：」”]$/.test(prev.text);
      const short = right.get(prev) - prev.x1; // 上一行离这一栏的右边还差多少
      if (gap > Math.max(usual * 1.3, Math.max(prev.h, l.h) * 1.15) || gap < -prev.h) brk = true;
      else if (ended && short > prev.h * 3) brk = true;
      else if (short > prev.h * 6) brk = true; // 没有句号但很短: 幻灯片、列表的一条
      else if (BULLET.test(l.text)) brk = true; // 下一行是新的一条 (• 1. 第三条 ……)
      else if (short > prev.h * 2 && /^[A-Z]/.test(l.text) && !/[,;:\-–(&]$|\b(?:and|or|of|the|a|an|to|in|for|with)$/i.test(prev.text)) brk = true; // 英文: 上一行没写满、下一行大写开头 (没有圆点的列表)
      else if (l.x0 > prev.x0 + l.h * 1.5 && ended) brk = true;
    }
    if (brk) {
      if (cur) paras.push(cur);
      cur = { text: '', lines: [] };
    }
    cur.text = joinPiece(cur.text, l.text);
    cur.lines.push(l);
    prev = l;
  }
  if (cur) paras.push(cur);
  return paras;
}

function rectOf(l) {
  return [l.page, +l.x0.toFixed(1), +(l.y - l.h * 0.25).toFixed(1), +(l.x1 - l.x0).toFixed(1), +(l.h * 1.25).toFixed(1)];
}

// 太长的段落按句子切开; 一句挂到它所在的行上 (按字数比例估)
function splitLong(para) {
  if (units(para.text) <= MAX) return [para];
  const out = [];
  const total = para.text.length;
  // 每一行在段落文字里大概从第几个字开始
  const starts = [];
  let pos = 0;
  for (const l of para.lines) { starts.push(pos); pos += l.text.length + 1; }
  const lineAt = c => {
    const at = c / total * pos;
    let i = 0;
    while (i + 1 < starts.length && starts[i + 1] <= at) i++;
    return i;
  };
  let buf = '';
  let from = 0;
  let c = 0;
  const flush = end => {
    if (!buf.trim()) return;
    const a = lineAt(from);
    const b = lineAt(Math.max(from, end - 1));
    out.push({ text: buf.trim(), lines: para.lines.slice(a, b + 1) });
    buf = '';
    from = end;
  };
  for (const s of sentences(para.text)) {
    if (buf && units(buf + s) > TARGET) flush(c);
    buf += s;
    c += s.length;
  }
  flush(c);
  return out;
}

function packPdf(paras) {
  const pieces = paras.flatMap(splitLong);
  const chunks = [];
  let cur = null;
  for (const p of pieces) {
    const newPage = p.lines[0].page !== cur?.lines[cur.lines.length - 1].page;
    // 横着的页 (幻灯片) 一页一段: 几页挤在一段里, 按意思找时哪页都不像
    if (cur && (units(cur.text) + units(p.text) > TARGET + 80 || newPage && (units(cur.text) >= TARGET * 0.6 || p.lines[0].wide))) {
      chunks.push(cur);
      cur = null;
    }
    if (!cur) cur = { text: p.text, lines: p.lines.slice() };
    else {
      cur.text += '\n' + p.text;
      cur.lines.push(...p.lines);
    }
  }
  if (cur) chunks.push(cur);
  return chunks.map(c => {
    const seen = new Set();
    const rects = [];
    const lt = [];
    for (const l of c.lines) {
      if (seen.has(l)) continue;
      seen.add(l);
      rects.push(rectOf(l));
      lt.push(l.text);
    }
    const last = c.lines[c.lines.length - 1].page;
    return last !== c.lines[0].page ? { text: c.text, page: c.lines[0].page, last, rects, lt } : { text: c.text, page: c.lines[0].page, rects, lt };
  });
}

function chunkPdf(pages) {
  return packPdf(pdfParagraphs(pdfLines(pages)));
}

// 认字认出的行 (左下角原点, 框的下边 y、高 h) 当成 pdf.js 的字块: y 是基线, 高按字算
function ocrItems(lines) {
  return lines.map(l => ({ str: l.t, x: l.x, y: l.y + l.h * 0.2, w: l.w, h: l.h * 0.8, eol: true }));
}

// ---------- 录音的听写 ----------

// segs: [[开始秒, 结束秒, 字], ...] → 文字 (停顿久了或一段太长就分段) 和每句在文字里的位置 [[开始秒, 结束秒, 从第几个字, 到第几个字]]
function transcriptText(segs, lang) {
  const join = lang === 'zh' ? '' : ' ';
  let text = '';
  let para = '';
  let lastEnd = -1;
  const map = [];
  for (const [t0, t1, raw] of segs) {
    const s = String(raw || '').replace(/\s+/g, ' ').trim();
    if (!s) continue;
    if (para && (t0 - lastEnd > 2 || units(para) > 220)) {
      text += '\n\n';
      para = '';
    } else if (para) {
      const sep = CJK.test(s[0]) || CJK.test(para[para.length - 1]) ? '' : join || ' ';
      text += sep;
      para += sep;
    }
    map.push([t0, t1, text.length, text.length + s.length]);
    text += s;
    para += s;
    lastEnd = t1;
  }
  return { text, map };
}

// ---------- 贴的文字 ----------

// slides: PPT 读出来的字, 「第 N 页」「Slide N」开头的一页一段
function chunkText(text, slides = false) {
  const paras = [];
  const re = /[^\n]+(?:\n(?![ \t\u3000]*\n)[^\n]*)*/g;
  let m;
  while ((m = re.exec(text))) {
    const raw = m[0];
    const lead = raw.length - raw.trimStart().length;
    const t = raw.trim();
    if (t) paras.push({ text: t, start: m.index + lead, end: m.index + lead + t.length });
  }
  // 太长的段落按行、再按句子切 (表格一行一行没有句号)
  const pieces = [];
  for (const p of paras) {
    if (units(p.text) <= MAX) { pieces.push(p); continue; }
    let buf = '';
    let bStart = p.start;
    let c = p.start;
    // 前后的空白不算进这一块 (start、end 要跟 text 对得上, 点出处时按它标黄)
    const piece = () => ({ text: buf.trim(), start: bStart + buf.length - buf.trimStart().length, end: c - (buf.length - buf.trimEnd().length) });
    for (const s of p.text.split(/(?<=\n)/).flatMap(line => sentences(line))) {
      if (buf && units(buf + s) > TARGET) {
        if (buf.trim()) pieces.push(piece());
        buf = '';
        bStart = c;
      }
      buf += s;
      c += s.length;
    }
    if (buf.trim()) pieces.push(piece());
  }
  const chunks = [];
  let cur = null;
  for (const p of pieces) {
    if (cur && (units(cur.text) + units(p.text) > TARGET + 80 || slides && /^(?:第 \d+ 页|Slide \d+)\n/.test(p.text))) { chunks.push(cur); cur = null; }
    if (!cur) cur = { text: p.text, start: p.start, end: p.end };
    else { cur.text += '\n' + p.text; cur.end = p.end; }
  }
  if (cur) chunks.push(cur);
  return chunks;
}

module.exports = { chunkPdf, chunkText, normCJK, pdfLines, pdfParagraphs, sentences, units, CJK, ocrItems, transcriptText };
