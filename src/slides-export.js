// 幻灯片做成 PPT 文件 (pptxgenjs)。样子照界面上的幻灯片 (src/ui/app.css 的 .sl): 设计尺寸 1280×720 像素 = 13.333×7.5 英寸,
// 一个像素 = 1/96 英寸 = 0.75 磅。字号用界面上量好、装得下的那个 (sizes), PowerPoint 换行跟浏览器差不多。

'use strict';

const PptxGenJS = require('pptxgenjs');
const { stripCites } = require('./answer');

const IN = px => px / 96;
const PT = px => Math.round(px * 0.75 * 10) / 10;
const C = { paper: 'FAF8F3', ink: '23201B', body: '2B2823', accent: '3D8C5C', mute: 'A29B8D', cover: '2E5E43', coverInk: 'FBF8F1', coverRule: '9FD3B1' };
const clamp = (v, lo, hi, d) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);

// 「**粗体**」变成几段字
function runs(text, opts = {}) {
  const parts = stripCites(String(text || '')).split(/\*\*(.+?)\*\*/g);
  return parts.map((t, i) => ({ text: t.replace(/\*\*/g, ''), options: { ...opts, bold: !!(i % 2) || !!opts.bold } })).filter(r => r.text);
}

// item: { title, slides: [{ t, blocks }], type }; sizes: [{ t, b }] (第 0 个是封面); 返回 Buffer
async function makePptx(item, sizes, lang) {
  const pres = new PptxGenJS();
  pres.layout = 'LAYOUT_WIDE'; // 13.333 × 7.5 英寸
  pres.title = item.title || '';
  const langTag = lang === 'zh' ? 'zh-CN' : 'en-US';
  // 中文用苹方 (没有苹方的电脑 PowerPoint 自己换成别的黑体); 不写的话苹果电脑上中文变成宋体
  const fontFace = lang === 'zh' ? 'PingFang SC' : 'Arial';

  // 封面
  const cover = pres.addSlide();
  cover.background = { color: C.cover };
  const ts = clamp(sizes[0] && sizes[0].t, 24, 80, 64);
  cover.addText(runs(item.title, { bold: true }), {
    x: IN(80), y: IN(150), w: IN(1120), h: IN(330), valign: 'bottom', margin: 0,
    fontSize: PT(ts), color: C.coverInk, lineSpacingMultiple: 1.05, lang: langTag, fontFace, fit: 'shrink',
  });
  cover.addShape(pres.ShapeType.rect, { x: IN(80), y: IN(512), w: IN(96), h: IN(6), fill: { color: C.coverRule }, line: { color: C.coverRule, width: 0 } });

  item.slides.forEach((s, k) => {
    const size = sizes[k + 1] || {};
    const sl = pres.addSlide();
    sl.background = { color: C.paper };
    sl.addText(runs(s.t, { bold: true }), {
      x: IN(80), y: IN(52), w: IN(1120), h: IN(104), valign: 'bottom', margin: 0,
      fontSize: PT(clamp(size.t, 20, 60, 44)), color: C.ink, lineSpacingMultiple: 1.05, lang: langTag, fontFace, fit: 'shrink',
    });
    sl.addShape(pres.ShapeType.rect, { x: IN(80), y: IN(176), w: IN(64), h: IN(5), fill: { color: C.accent }, line: { color: C.accent, width: 0 } });
    const bs = clamp(size.b, 12, 48, item.type === 'detail' ? 28 : 34);
    const paras = [];
    for (const b of s.blocks) {
      const text = b.items.map(x => x.text).join('');
      const bullet = b.kind === 'li' ? { code: '2022', indent: PT(bs * 1.1) } : b.kind === 'ol' ? { type: 'number', indent: PT(bs * 1.3) } : false;
      const rs = runs(text);
      // 一段的设置 (圆点、段后空) 只放在第一截上, 每截都放的话 pptxgenjs 会把粗体那截另起一段
      if (rs.length) rs[0].options = { ...rs[0].options, bullet, paraSpaceAfter: PT(bs * 0.55) };
      if (rs.length) rs[rs.length - 1].options.breakLine = true;
      paras.push(...rs);
    }
    if (paras.length) delete paras[paras.length - 1].options.breakLine;
    sl.addText(paras, {
      x: IN(80), y: IN(210), w: IN(1120), h: IN(440), valign: 'top', margin: 0,
      fontSize: PT(bs), color: C.body, lineSpacingMultiple: 1.2, lang: langTag, fontFace, fit: 'shrink',
    });
    sl.addText(String(k + 2), { x: IN(1100), y: IN(662), w: IN(100), h: IN(30), align: 'right', valign: 'middle', margin: 0, fontSize: PT(18), color: C.mute, fontFace });
  });
  return pres.write({ outputType: 'nodebuffer' });
}

module.exports = { makePptx };
