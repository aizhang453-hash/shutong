'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { chunkText, chunkPdf, sentences, units } = require('../src/chunk');
const { tokens, BM25, retrieve, normalize } = require('../src/search');
const { parseAnswer, splitLine, buildMessages, langOf, citeNums, stripCites } = require('../src/answer');

test('汉字两个一组, 英文按词', () => {
  assert.deepStrictEqual(tokens('停车收费'), ['停车', '车收', '收费']);
  assert.deepStrictEqual(tokens('Ordinance 2024-12 passed'), ['ordinanc', '2024', '12', 'pass']);
  assert.deepStrictEqual(tokens('镇'), ['镇']);
});

test('按句子切', () => {
  assert.deepStrictEqual(sentences('第一句。第二句！第三句'), ['第一句。', '第二句！', '第三句']);
  assert.deepStrictEqual(sentences('It is 3.5 m. Next one.'), ['It is 3.5 m.', ' Next one.']);
});

test('贴的文字: 分段并记住位置', () => {
  const text = '第一段第一行\n第一段第二行\n\n  第二段。\n';
  const chunks = chunkText(text);
  assert.strictEqual(chunks.length, 1);
  assert.strictEqual(text.slice(chunks[0].start, chunks[0].end), '第一段第一行\n第一段第二行\n\n  第二段。');
  const long = Array.from({ length: 60 }, (_, i) => `这是第${i}句话，内容随便写一点。`).join('');
  const parts = chunkText(long);
  assert.ok(parts.length > 1);
  for (const c of parts) {
    assert.ok(units(c.text) <= 520);
    assert.strictEqual(long.slice(c.start, c.end).trim(), c.text);
  }
});

test('PDF: 文字块拼成行和段落, 去掉页码', () => {
  const item = (str, x, y, eol) => ({ str, x, y, w: str.length * 10, h: 10, eol });
  const pages = [1, 2, 3].map(page => ({
    page, width: 600, height: 800,
    items: [
      item('报告标题', 100, 780, true),
      item('青石镇停车', 100, 700, false), item('收费标准。', 150, 700, true),
      item('第二段开头', 100, 660, true),
      item(String(page), 300, 20, true),
    ],
  }));
  const chunks = chunkPdf(pages);
  const all = chunks.map(c => c.text).join('\n');
  assert.ok(all.includes('青石镇停车收费标准。'));
  assert.ok(!/\n[123]\n|\n[123]$/.test(all), '页码去掉了');
  assert.ok(!all.includes('报告标题'), '每页都有的页眉去掉了');
  for (const c of chunks) for (const r of c.rects) assert.strictEqual(r.length, 5);
});

test('BM25 和合并排名', () => {
  const docs = ['青石镇停车收费标准是每小时三元', '今天天气很好', 'Ordinance 2024-12 about parking fees'];
  const bm = new BM25(docs.map(tokens));
  const s = bm.scores(tokens('停车收费'));
  assert.ok(s[0] > 0 && s[1] === 0);
  const vecs = new Float32Array([1, 0, 0, 1, 0.7, 0.7]);
  const top = retrieve({ bm25: bm, vecs, dim: 2 }, '2024-12', normalize([0.6, 0.8]), 2);
  assert.strictEqual(top[0], 2);
});

test('认出处编号', () => {
  assert.deepStrictEqual(citeNums('1, 3'), [1, 3]);
  assert.deepStrictEqual(citeNums('2-4'), [2, 3, 4]);
  const s = splitLine('晚上停车免费。[1][2] 白天每小时三元【3】。最后一句');
  assert.strictEqual(s.length, 3);
  assert.deepStrictEqual(s[0].cites, [1, 2]);
  assert.strictEqual(s[1].text.trim(), '白天每小时三元。');
  assert.deepStrictEqual(s[1].cites, [3]);
  assert.deepStrictEqual(s[2].cites, []);
  assert.strictEqual(stripCites('免费 [1]。'), '免费。');
});

test('检查回答: 没出处、编错数字、没找到', () => {
  const passages = [{ name: 'a', text: '青石镇停车收费：白天每小时三元，夜间二十二点以后免费。' }];
  const r = parseAnswer('白天每小时 3 元 [1]。晚上 22 点以后免费 [1]。罚款 200 元 [1]。镇长很喜欢停车场。', passages);
  const items = r.blocks.flatMap(b => b.items);
  assert.strictEqual(items[0].flag, undefined, '三元 = 3 元');
  assert.strictEqual(items[1].flag, undefined, '二十二 = 22');
  assert.strictEqual(items[2].flag, 'weak', '原文没有 200');
  assert.strictEqual(items[3].flag, 'nocite');
  assert.strictEqual(parseAnswer('资料里没找到。', passages).notFound, true);
  assert.strictEqual(parseAnswer('Not found in the sources.', passages).notFound, true);
  const bad = parseAnswer('白天每小时三元 [5]。', passages).blocks[0].items[0];
  assert.deepStrictEqual(bad.cites, []);
  assert.strictEqual(bad.flag, 'nocite', '编号超出范围的去掉');
});

test('列表和标题', () => {
  const r = parseAnswer('收费如下：\n- 白天三元 [1]\n- 夜间免费 [1]\n1. 第一条 [1]', [{ text: '白天三元 夜间免费 第一条' }]);
  assert.deepStrictEqual(r.blocks.map(b => b.kind), ['p', 'li', 'li', 'ol']);
  assert.strictEqual(r.blocks[0].items[0].flag, undefined, '冒号结尾的引子不算');
});

test('提示词', () => {
  assert.strictEqual(langOf('晚上要钱吗'), 'zh');
  assert.strictEqual(langOf('Is it free?'), 'en');
  const m = buildMessages('晚上要钱吗？', [{ name: '规定', page: 3, text: '夜间免费' }], [{ q: '白天呢', a: '三元 [1]。' }]);
  assert.strictEqual(m[0].role, 'system');
  assert.strictEqual(m[2].content, '三元。');
  assert.ok(m[3].content.includes('[1] 《规定》第 3 页\n夜间免费'));
  assert.ok(m[3].content.includes('问题：晚上要钱吗？\n（用中文回答'));
  assert.ok(m[0].content.includes('用中文回答'));
  assert.ok(buildMessages('Is it free?', [{ name: 'Rules', text: 'Free at night.' }])[0].content.includes('Answer in English'), '英文问题用英文的规矩');
});

test('中文回答、英文原文: 不拿汉字跟英文比', () => {
  const { supportFlag } = require('../src/answer');
  const src = 'The midterm exam is on Wednesday, October 14, during the regular class meeting.';
  assert.strictEqual(supportFlag('期中考试的日期是 10 月 14 日（Wednesday, October 14）。', [src]), null);
  assert.strictEqual(supportFlag('期中考试在 10 月 14 日，地点是 Hartley Hall 的 Room 214 教室。', [src]), 'weak', '214 原文没有');
  assert.strictEqual(supportFlag('期中考试在十月中旬。', [src]), null, '没有能比的就不划');
});

test('PDF 里的部首同形字换回普通汉字', () => {
  const { normCJK } = require('../src/chunk');
  assert.strictEqual(normCJK('⻘⽯镇停⻋，⺠⽤，5 ⽉18⽇'), '青石镇停车，民用，5 月18日');
  assert.strictEqual(normCJK('，（）：'), '，（）：', '中文标点不动');
});

test('汉字和数字分开算', () => {
  assert.deepStrictEqual(tokens('于2024年5月18日表决'), ['于', '2024', '年', '5', '月', '18', '日表', '表决']);
});

test('找出原文里对得上的那几行', () => {
  const { focusSpan } = require('../src/answer');
  const lines = ['第一条 为了规范停车秩序，制定本办法。', '第二条 白天每小时收费三元，', '一天最多收费二十元。', '第三条 晚上十点以后到第二天早上', '七点停车免费。', '第四条 残疾人车辆免费。'];
  assert.deepStrictEqual(focusSpan(lines, '晚上十点以后到早上七点停车免费 [1]。'), [3, 4]);
  assert.deepStrictEqual(focusSpan(lines, '白天每小时三元'), [1, 1]);
  assert.strictEqual(focusSpan(lines, '镇长叫张三'), null);
});

test('英文去词尾', () => {
  const { stem } = require('../src/search');
  assert.strictEqual(stem('fees'), stem('fee'));
  assert.strictEqual(stem('graded'), stem('grade'));
  assert.strictEqual(stem('grading'), stem('grade'));
  assert.strictEqual(stem('policies'), stem('policy'));
  assert.strictEqual(stem('analysis'), 'analysis');
  assert.deepStrictEqual(tokens('This class'), ['this', 'class'], '常用词不动');
});

test('英文原文的数字: 月份名、英文数字也算', () => {
  const { hasNumber, supportFlag } = require('../src/answer');
  const src = 'The midterm exam is on October 14. Late work loses ten percent per day. Office hours: Tue 3-5 pm.';
  assert.ok(hasNumber(src, '10'), '10 月 = October');
  assert.ok(hasNumber(src, '14'));
  assert.ok(hasNumber(src, '10') && !hasNumber(src, '11'));
  assert.strictEqual(supportFlag('期中考试在10月14日。', [src]), null);
  assert.strictEqual(supportFlag('迟交每天扣10%。', [src]), null, 'ten = 10');
  assert.strictEqual(supportFlag('期中考试在10月21日。', [src]), 'weak', '21 原文没有');
  assert.strictEqual(supportFlag('The midterm exam is on October 14.', [src]), null);
});

test('PDF 英文连写字母拆开', () => {
  const { normCJK } = require('../src/chunk');
  assert.strictEqual(normCJK('ﬁnal ﬂoor of\u00ADﬁce'), 'final floor office');
});

test('设置: 不认的值换回默认', () => {
  const { clean, DEFAULTS } = require('../src/settings');
  assert.deepStrictEqual(clean(null), { ...DEFAULTS });
  assert.deepStrictEqual(clean({ model: ' llama3:8b ', flags: false, lang: 'en', theme: 'dark', dataDir: '/Volumes/X/书童' }),
    { model: 'llama3:8b', flags: false, lang: 'en', theme: 'dark', dataDir: '/Volumes/X/书童' });
  const bad = clean({ model: '', flags: 'no', lang: 'fr', theme: 'blue', dataDir: 'relative/path' });
  assert.deepStrictEqual(bad, { ...DEFAULTS });
});

test('资料文件夹: 外接硬盘拔了不在原地新建', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const store = require('../src/store');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shutong-unit-'));
  try {
    const drive = path.join(tmp, 'drive');
    fs.mkdirSync(drive);
    store.init(path.join(drive, '书童'), { external: true });
    const nb = store.create('甲');
    assert.strictEqual(store.list().length, 1);
    fs.renameSync(drive, drive + '-gone');           // 拔了
    assert.strictEqual(store.list(), null);
    assert.throws(() => store.create('乙'), /missing/);
    assert.ok(!fs.existsSync(drive), '没有在原地新建文件夹');
    fs.renameSync(drive + '-gone', drive);           // 插回来
    assert.deepStrictEqual(store.list().map(n => n.id), [nb.id]);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Studio: 思维导图大纲认成一棵树', () => {
  const { parseOutline, countNodes } = require('../src/studio');
  const t = parseOutline(`好的，下面是大纲：
# 细胞生物学
- 课程信息
  - 老师 [1]
  - **答疑时间**
- 成绩
  - 作业 20%
    - 阅读题
      - 太深的第四层不要
- 考试：
1. 期中
2. 期末`, '备用');
  assert.strictEqual(t.t, '细胞生物学');
  assert.deepStrictEqual(t.c.map(x => x.t), ['课程信息', '成绩', '考试', '期中', '期末']);
  assert.deepStrictEqual(t.c[0].c.map(x => x.t), ['老师', '答疑时间']);
  assert.deepStrictEqual(t.c[1].c[0].c.map(x => x.t), ['阅读题']);
  assert.strictEqual(t.c[1].c[0].c[0].c, undefined, '最多三层');
  assert.strictEqual(countNodes(t), 10);
  // 没写中心主题: 用笔记本名字
  assert.strictEqual(parseOutline('- a\n  - b', '笔记本').t, '笔记本');
  assert.strictEqual(parseOutline('什么都没有'), null);
});

test('Studio: 报告第一行标题拿出来', () => {
  const { splitTitle } = require('../src/studio');
  assert.deepStrictEqual(splitTitle('\n# BIO 101 学习指南 [1]\n\n## 重点\n- 期中 [1]'), { title: 'BIO 101 学习指南', body: '## 重点\n- 期中 [1]' });
  assert.deepStrictEqual(splitTitle('## 重点\n- a'), { title: '', body: '## 重点\n- a' });
});

test('Studio: 资料多的时候挑有代表性的几段, 不超出, 按原来先后', () => {
  const { pickPassages, estTokens } = require('../src/studio');
  const { normalize } = require('../src/search');
  // 三个话题, 每个 40 段; 向量按话题分开
  const dim = 8;
  const chunks = [];
  const vecs = new Float32Array(120 * dim);
  for (let k = 0; k < 120; k++) {
    const topic = Math.floor(k / 40);
    chunks.push({ sid: 's' + (k % 2), i: k, text: '这是一段关于第' + topic + '个话题的资料，'.repeat(20) });
    const v = new Float32Array(dim);
    v[topic] = 1;
    v[3 + (k % 5)] = 0.2;
    vecs.set(normalize(v), k * dim);
  }
  const idx = { chunks, vecs, dim };
  const budget = 2000;
  const got = pickPassages(idx, budget, ['s0', 's1']);
  const cost = got.reduce((a, k) => a + estTokens(chunks[k].text), 0);
  assert.ok(cost <= budget, `${cost} 超了`);
  assert.ok(got.length >= 3);
  const topics = new Set(got.map(k => Math.floor(k / 40)));
  assert.strictEqual(topics.size, 3, '三个话题都挑到');
  const order = got.map(k => (k % 2) * 1e6 + k);
  assert.deepStrictEqual(order, [...order].sort((a, b) => a - b), '按资料、段落先后');
  assert.deepStrictEqual(pickPassages(idx, budget, ['s0', 's1']), got, '每次结果一样');
  // 资料少: 全都要
  assert.strictEqual(pickPassages({ chunks: chunks.slice(0, 3), vecs: vecs.slice(0, 3 * dim), dim }, budget).length, 3);
});

test('Studio: 报告的规矩跟着界面语言, 自测题不划线', () => {
  const { reportMessages } = require('../src/studio');
  const { parseAnswer } = require('../src/answer');
  const ps = [{ name: 'BIO 101', page: 1, text: 'The midterm exam is on Wednesday, October 14.' }];
  const zh = reportMessages('guide', ps, 'zh');
  assert.ok(zh[0].content.includes('用中文写') && zh[1].content.includes('自测题') && zh[1].content.includes('《BIO 101》第 1 页'));
  const en = reportMessages('brief', ps, 'en');
  assert.ok(en[0].content.includes('Write in English') && en[1].content.includes('Key numbers and dates'));
  const p = parseAnswer('## 自测题\n1. 期中考试是哪天？\n答：10 月 14 日（October 14）[1]。', ps);
  const flags = p.blocks.flatMap(b => b.items).filter(x => x.flag);
  assert.deepStrictEqual(flags, []);
});

test('英文缩写的点不断句; 「答：」上面那行是题目不划线', () => {
  const { splitLine, parseAnswer } = require('../src/answer');
  assert.deepStrictEqual(splitLine('课程由 Dr. Maya Ellison 教授 [1]。期末在 8 a.m. 开始 [1]。').map(x => [x.text.trim(), x.cites]),
    [['课程由 Dr. Maya Ellison 教授。', [1]], ['期末在 8 a.m. 开始。', [1]]]);
  assert.strictEqual(splitLine('It ends here. Then more [1].').length, 2);
  const ps = [{ text: 'Late homework loses 10 percent of its points for each day it is late.' }];
  const p = parseAnswer('简述迟交作业的规定。\n答：每迟交一天扣 10%（10 percent）[1]。\n这句没有出处。', ps);
  const flags = p.blocks.flatMap(b => b.items).map(x => x.flag || '');
  assert.deepStrictEqual(flags, ['', '', 'nocite']);
});

test('括号里引的英文带省略号不断句', () => {
  const { splitLine } = require('../src/answer');
  const s = splitLine('期中考试：占 30%（the midterm exam (30%)...）[1]。下一句 [2]。');
  assert.deepStrictEqual(s.map(x => x.cites), [[1], [2]]);
});

// ---------- 各种文件取字 ----------

const zlibT = require('node:zlib');
function makeZip(files) { // 测试用: 不压缩的 zip
  const parts = [];
  const central = [];
  let off = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text, 'utf8');
    const nm = Buffer.from(name, 'utf8');
    const crc = zlibT.crc32(data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nm.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(nm.length, 28); ch.writeUInt32LE(off, 42);
    parts.push(lh, nm, data);
    central.push(ch, nm);
    off += 30 + nm.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, end]);
}

test('纯文字文件: UTF-8、GB18030、UTF-16 都认得', () => {
  const { decodeText } = require('../src/extract');
  assert.strictEqual(decodeText(Buffer.from('期中考试 midterm', 'utf8')), '期中考试 midterm');
  assert.strictEqual(decodeText(Buffer.from([0xd6, 0xd0, 0xce, 0xc4])), '中文');
  assert.strictEqual(decodeText(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('课程', 'utf16le')])), '课程');
});

test('Word: 段落、列表、表格、删掉的字、文本框', () => {
  const { docxParas } = require('../src/extract');
  const xml = `<?xml version="1.0"?><w:document xmlns:w="x"><w:body>
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Grading</w:t></w:r></w:p>
    <w:p><w:r><w:t xml:space="preserve">Homework is </w:t></w:r><w:r><w:t>20%</w:t></w:r><w:del><w:r><w:delText>30%</w:delText></w:r></w:del><w:r><w:t> &amp; labs.</w:t></w:r></w:p>
    <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/></w:numPr></w:pPr><w:r><w:t>Bring a pencil</w:t></w:r></w:p>
    <w:p/>
    <w:tbl><w:tr><w:tc><w:p><w:r><w:t>Midterm</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Oct 14</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
    <w:p><w:r><w:t>Before box.</w:t></w:r><w:r><w:pict><w:txbxContent><w:p><w:r><w:t>In a box</w:t></w:r></w:p></w:txbxContent></w:pict></w:r></w:p>
  </w:body></w:document>`;
  assert.deepStrictEqual(docxParas(xml), ['Grading', 'Homework is 20% & labs.', '• Bring a pencil', 'Midterm | Oct 14', 'In a box', 'Before box.']);
});

test('Word: 苹果 textutil 存的真 .docx 读得出来', { skip: process.platform !== 'darwin' }, () => {
  const { readDocx } = require('../src/extract');
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { execFileSync } = require('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shutong-fixture-'));
  const html = path.join(dir, 'a.html');
  fs.writeFileSync(html, '<html><head><meta charset="utf-8"></head><body><h1>期中考试</h1><p>期中考试在 10 月 14 日。</p><ul><li>带铅笔</li></ul><table><tr><td>Final</td><td>Dec 9</td></tr></table></body></html>');
  execFileSync('/usr/bin/textutil', ['-convert', 'docx', html, '-output', path.join(dir, 'a.docx')]);
  const text = readDocx(path.join(dir, 'a.docx'));
  fs.rmSync(dir, { recursive: true, force: true });
  for (const s of ['期中考试', '10 月 14 日', '带铅笔', 'Final', 'Dec 9']) assert.ok(text.includes(s), s + ' 不在: ' + text);
  assert.ok(/\n\n/.test(text));
});

test('PPT: 按放映顺序、一页一段、带备注、不要页码', () => {
  const { readPptx } = require('../src/extract');
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const slide = (...ps) => `<p:sld xmlns:p="p" xmlns:a="a"><p:cSld><p:spTree><p:sp><p:txBody>${ps.map(t => `<a:p><a:r><a:t>${t}</a:t></a:r></a:p>`).join('')}<a:p><a:fld type="slidenum"><a:t>9</a:t></a:fld></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`;
  const zip = makeZip({
    'ppt/presentation.xml': '<p:presentation xmlns:p="p" xmlns:r="r"><p:sldIdLst><p:sldId id="256" r:id="rId3"/><p:sldId id="257" r:id="rId2"/></p:sldIdLst></p:presentation>',
    'ppt/_rels/presentation.xml.rels': `<Relationships><Relationship Id="rId2" Type="${R}/slide" Target="slides/slide1.xml"/><Relationship Id="rId3" Type="${R}/slide" Target="slides/slide2.xml"/></Relationships>`,
    'ppt/slides/slide1.xml': slide('Cell respiration', 'ATP &amp; NADH'),
    'ppt/slides/slide2.xml': slide('BIO 101', 'Week 1'),
    'ppt/slides/_rels/slide1.xml.rels': `<Relationships><Relationship Id="rId1" Type="${R}/notesSlide" Target="../notesSlides/notesSlide1.xml"/></Relationships>`,
    'ppt/notesSlides/notesSlide1.xml': '<p:notes xmlns:p="p" xmlns:a="a"><p:cSld><p:spTree><p:sp><p:nvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr></p:sp><p:sp><p:nvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>Mention the quiz.</a:t></a:r></a:p></p:txBody></p:sp><p:sp><p:nvSpPr><p:nvPr><p:ph type="sldNum"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>1</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:notes>',
  });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shutong-fixture-'));
  fs.writeFileSync(path.join(dir, 'a.pptx'), zip);
  const zh = readPptx(path.join(dir, 'a.pptx'), 'zh');
  const en = readPptx(path.join(dir, 'a.pptx'), 'en');
  fs.rmSync(dir, { recursive: true, force: true });
  assert.strictEqual(zh, '第 1 页\nBIO 101\nWeek 1\n\n第 2 页\nCell respiration\nATP & NADH\n备注：Mention the quiz.');
  assert.ok(en.startsWith('Slide 1\nBIO 101'));
});

test('听写: 停顿久了分段, 每句的位置对得上字', () => {
  const { transcriptText } = require('../src/chunk');
  const segs = [[0, 3.3, 'The midterm exam is on Wednesday, October 14th.'], [3.4, 7.2, 'Late homework loses 10% of its points.'], [12, 14, 'Next topic.']];
  const r = transcriptText(segs, 'en');
  assert.strictEqual(r.text, 'The midterm exam is on Wednesday, October 14th. Late homework loses 10% of its points.\n\nNext topic.');
  for (const [t0, , a, b] of r.map) assert.strictEqual(r.text.slice(a, b), segs.find(s => s[0] === t0)[2]);
  const z = transcriptText([[0, 2, '期中考试在 10月 14日。'], [2.1, 4, '作业迟交扣分。']], 'zh');
  assert.strictEqual(z.text, '期中考试在 10月 14日。作业迟交扣分。');
});

test('认字的行拆成段, 标黄的框就是认出的框', () => {
  const { chunkPdf, ocrItems } = require('../src/chunk');
  const lines = [
    { t: 'Late policy', x: 100, y: 900, w: 200, h: 40 },
    { t: 'Late homework loses 10 percent of its points', x: 100, y: 840, w: 800, h: 30 },
    { t: 'for each day it is late.', x: 100, y: 800, w: 400, h: 30 },
  ];
  const cs = chunkPdf([{ page: 1, y0: 0, width: 1000, height: 1200, items: ocrItems(lines) }]);
  assert.strictEqual(cs.length, 1);
  assert.ok(cs[0].text.includes('loses 10 percent of its points for each day'));
  const r = cs[0].rects[1];
  assert.deepStrictEqual(r.map(v => Math.round(v)), [1, 100, 840, 800, 30]);
});

test('核对: 看懂千问的回答、去掉没依据的句子', () => {
  const { readVerdicts, checkMessages, parseAnswer, applyChecks, parsedText } = require('../src/answer');
  assert.deepEqual(readVerdicts('1. 是 [1][3]\n2. 否（资料里没写）\n**4.** Yes [2], [9]\n我觉得可以', 5, 4),
    [{ ok: true, cites: [1, 3] }, { ok: false, cites: [] }, null, { ok: true, cites: [2] }, null]);
  assert.deepEqual(readVerdicts('1. [1][2]. 是\n2. [3]. 否\n3. Not stated: No\n4. [4] Yes', 4, 4),
    [{ ok: true, cites: [1, 2] }, { ok: false, cites: [3] }, { ok: false, cites: [] }, { ok: true, cites: [4] }]);
  const cm = checkMessages(['甲。', '乙。'], [{ name: 'a', text: 'x' }, { name: 'b', page: 2, text: 'y' }, { name: 'c', text: 'z' }], 'zh', [1, 3]);
  assert.match(cm[1].content, /\[1\] 《a》\nx\n\n\[3\] 《c》\nz/);
  assert.ok(!/《b》/.test(cm[1].content));
  assert.match(cm[1].content, /A\. 甲。\nB\. 乙。$/);
  // 字母编号 (现在用的)
  assert.deepEqual(readVerdicts('A. 是 [1][3]\nB. 否\n**C.** Yes [2]\nZ. 是', 4, 4),
    [{ ok: true, cites: [1, 3] }, { ok: false, cites: [] }, { ok: true, cites: [2] }, null]);
  const P = [{ text: 'Lakeview requires two semesters of a world language.' }, { text: 'Northfield: accept by May 1, 2027.' }];
  const p = parseAnswer('## 主要内容\n两份录取都要求补修语言课。\n## 要点\n- Lakeview 要求补修两个学期的语言课 [1]。\n- 截止日期是 5 月 1 日 [2]。', P, { mark: true });
  const claims = p.blocks.flatMap(b => b.items).filter(x => x.claim);
  assert.equal(claims.length, 3);
  claims[0].drop = true;
  assert.equal(applyChecks(p), 1);
  assert.deepEqual(p.blocks.map(b => b.kind), ['h', 'li', 'li']); // 「主要内容」下面空了, 小标题也去掉
  assert.ok(!p.blocks.flatMap(b => b.items).some(x => 'claim' in x));
  assert.equal(parsedText(p), '## 要点\n- Lakeview 要求补修两个学期的语言课。[1]\n- 截止日期是 5 月 1 日。[2]');
});

test('Excel: 表头、日期、百分比、隐藏的工作表', () => {
  const { readXlsx } = require('../src/extract');
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const S = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="' + R + '"';
  const c = (ref, v, t, s) => `<c r="${ref}"${t ? ` t="${t}"` : ''}${s ? ` s="${s}"` : ''}><v>${v}</v></c>`;
  const file = path.join(os.tmpdir(), `shutong-x-${process.pid}.xlsx`);
  fs.writeFileSync(file, makeZip({
    'xl/workbook.xml': `<?xml version="1.0"?><workbook ${S}><sheets><sheet name="Grades" sheetId="1" r:id="rId1"/><sheet name="Secret" sheetId="2" state="hidden" r:id="rId2"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${R}/worksheet" Target="/xl/worksheets/sheet2.xml"/></Relationships>`,
    'xl/sharedStrings.xml': `<?xml version="1.0"?><sst ${S}><si><t>Fall 2026</t></si><si><t>Assignment</t></si><si><t>Due</t></si><si><t>Points</t></si><si><t>Weight</t></si><si><r><t>Lab </t></r><r><t>1</t></r></si><si><t>期中考试</t><rPh><t>きまつ</t></rPh></si><si><t>hidden stuff</t></si></sst>`,
    'xl/styles.xml': `<?xml version="1.0"?><styleSheet ${S}><numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy&quot;年&quot;m&quot;月&quot;d&quot;日&quot;"/></numFmts><cellStyleXfs count="1"><xf numFmtId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="9"/><xf numFmtId="164"/></cellXfs></styleSheet>`,
    'xl/worksheets/sheet1.xml': `<?xml version="1.0"?><worksheet ${S}><sheetData>`
      + `<row r="1">${c('A1', 0, 's')}</row>`
      + `<row r="3">${c('A3', 1, 's')}${c('B3', 2, 's')}${c('C3', 3, 's')}${c('D3', 4, 's')}</row>`
      + `<row r="4">${c('A4', 5, 's')}${c('B4', 46277, '', 1)}${c('C4', 20)}${c('D4', 0.15, '', 2)}</row>`
      + `<row r="5">${c('A5', 6, 's')}${c('B5', 46309, '', 3)}<c r="C5"><f>C4*5</f><v>100</v></c>${c('D5', 0.30000000000000004, '', 2)}</row>`
      + `<row r="6"><c r="A6" t="inlineStr"><is><t>Bonus</t></is></c><c r="D6" t="b"><v>1</v></c></row>`
      + `</sheetData></worksheet>`,
    'xl/worksheets/sheet2.xml': `<?xml version="1.0"?><worksheet ${S}><sheetData><row r="1">${c('A1', 7, 's')}</row></sheetData></worksheet>`,
  }));
  try {
    assert.equal(readXlsx(file, 'zh-CN'), [
      '工作表「Grades」',
      'Fall 2026',
      'Assignment | Due | Points | Weight',
      'Assignment: Lab 1 | Due: 2026-09-12 | Points: 20 | Weight: 15%',
      'Assignment: 期中考试 | Due: 2026-10-14 | Points: 100 | Weight: 30%',
      'Assignment: Bonus | Weight: TRUE',
    ].join('\n'));
    assert.match(readXlsx(file, 'en'), /^Sheet: Grades\n/);
  } finally { fs.rmSync(file, { force: true }); }
});

test('CSV: 引号、逗号、换行、分号分隔', () => {
  const { parseCsv, tableLines } = require('../src/extract');
  assert.deepEqual(parseCsv('a,b\r\n"x, y","say ""hi""\nthere"\n'), [['a', 'b'], ['x, y', 'say "hi"\nthere']]);
  assert.deepEqual(parseCsv('名字;分数\n小明;90'), [['名字', '分数'], ['小明', '90']]);
  assert.deepEqual(tableLines([[{ v: 'Name', text: true }, { v: 'Score', text: true }], [{ v: 'Ann', text: true }, { v: '90', text: false }], [null, { v: '7', text: false }]]),
    ['Name | Score', 'Name: Ann | Score: 90', 'Score: 7']);
});

test('切段: 一大张表 (没有句号) 也切成小段', () => {
  const { chunkText, units } = require('../src/chunk');
  const text = Array.from({ length: 300 }, (_, k) => `Student: S${k} | Score: ${k % 100} | Section: ${k % 7}`).join('\n');
  const cs = chunkText(text);
  assert.ok(cs.length > 5, String(cs.length));
  assert.ok(cs.every(c => units(c.text) < 700));
  assert.equal(text.slice(cs[3].start, cs[3].end), cs[3].text);
});

test('摘要: 分批、一层层往上、记住依据的原文段', () => {
  const sm = require('../src/summary');
  const { parseAnswer } = require('../src/answer');
  assert.deepEqual(sm.groups([3, 3, 3, 3, 3], 7), [[0, 1], [2, 3], [4, 4]]);
  assert.deepEqual(sm.groups([10, 1], 5), [[0, 0], [1, 1]]); // 一个太大也自己成一批
  // 五段原文、每批两段: 第一层三批, 第二层合成一批 = 整份的
  const costs = [3, 3, 3, 3, 3];
  const levels = [];
  let step = sm.nextStep(levels, costs, 7, 100);
  assert.deepEqual(step, { level: 0, from: 0, to: 1, whole: false, total: 3 });
  const node = (a, b, sents) => ({ a, b, sents });
  levels.push([node(0, 1, [{ t: 'A', c: [0] }]), node(2, 3, [{ t: 'B', c: [3] }])]);
  assert.deepEqual(sm.nextStep(levels, costs, 7, 100), { level: 0, from: 4, to: 4, whole: false, total: 3 });
  levels[0].push(node(4, 4, [{ t: 'C', c: [4] }]));
  assert.deepEqual(sm.nextStep(levels, costs, 7, 100), { level: 1, from: 0, to: 2, whole: true, total: 1 });
  levels.push([node(0, 4, [{ t: 'ABC', c: [0, 3] }])]);
  assert.equal(sm.nextStep(levels, costs, 7, 100), null);
  assert.equal(sm.topNode({ done: true, levels }).sents[0].t, 'ABC');
  assert.deepEqual(sm.childrenOf({ levels }, 1, 0), [0, 1, 2]);
  // 短资料: 一批就是整份的
  assert.deepEqual(sm.nextStep([], [3], 7, 100), { level: 0, from: 0, to: 0, whole: true, total: 1 });
  // 千问写的句子 → 节点: 编号换成原文段的编号, 没标的不要
  const passages = [{ text: 'x' }, { text: 'y' }];
  const parsed = parseAnswer('- 第一句讲细胞结构 [1][2]\n- 第二句没有出处\n- 第三句讲遗传 [2]', passages);
  const n = sm.makeNode(parsed, k => [10 + k], 11, 12);
  assert.deepEqual(n, { a: 11, b: 12, sents: [{ t: '第一句讲细胞结构', c: [11, 12] }, { t: '第三句讲遗传', c: [12] }] });
  // 提示词: 写几句看看了多少
  assert.deepEqual(sm.howMany(4500, false), [3, 6]);
  assert.deepEqual(sm.howMany(4500, true), [4, 8]);
  assert.deepEqual(sm.howMany(100, true), [2, 3]); // 短资料整份的也至少三句 (两句会漏掉要紧的)
  assert.deepEqual(sm.howMany(100, false), [1, 2]);
  const msgs = sm.sumMessages([{ text: 'Lab reports are due Friday.', page: 3 }], { name: 'BIO 101', lang: 'zh', whole: true });
  assert.match(msgs[1].content, /\[1\] 第 3 页\nLab reports/);
  assert.match(msgs[1].content, /《BIO 101》。用 2 到 3 句话/);
});

test('报告用哪些: 资料少全用原文, 多了从整份摘要往下换细的', () => {
  const sm = require('../src/summary');
  const words = n => Array.from({ length: n }, (_, k) => 'word' + k).join(' ');
  const chunks = Array.from({ length: 8 }, () => ({ text: words(70) })); // 每段大约 100 词元
  const sents = (t, c) => [{ t, c }];
  const sum = {
    done: true,
    levels: [
      [{ a: 0, b: 3, sents: sents(words(20), [0]) }, { a: 4, b: 7, sents: sents(words(20), [5]) }],
      [{ a: 0, b: 7, sents: sents(words(10), [0, 5]) }],
    ],
  };
  const src = { sid: 'A', chunks, sum };
  // 放得下原文
  assert.equal(sm.pickUnits([src], 5000).length, 8);
  // 放不下原文: 整份的摘要换成第一层的两个
  const u = sm.pickUnits([src], 300);
  assert.deepEqual(u.map(x => [x.level, x.k]), [[0, 0], [0, 1]]);
  // 地方再小一点: 只放得下整份的
  assert.deepEqual(sm.pickUnits([src], 60).map(x => [x.level, x.k]), [[1, 0]]);
  // 地方够把第一个换成原文 (4 段大约 424) 再加第二个摘要 (48)
  const v = sm.pickUnits([src], 480);
  assert.deepEqual(v.map(x => (x.level != null ? 's' + x.k : x.i)), [0, 1, 2, 3, 's1']);
  // 没写好摘要的资料: 原文 (加起来太多, 由调用的再挑)
  const w = sm.pickUnits([src, { sid: 'B', chunks, sum: null }], 300);
  assert.equal(w.filter(x => x.sid === 'B').length, 8);
});

test('找段落: 只在勾上的资料里找', () => {
  const { BM25, tokens, retrieve } = require('../src/search');
  const texts = ['lab report due friday', 'lab report due monday', 'library hours'];
  const index = { bm25: new BM25(texts.map(t => tokens(t))) };
  assert.deepEqual(retrieve(index, 'lab report', null, 8), [0, 1]);
  assert.deepEqual(retrieve(index, 'lab report', null, 8, Uint8Array.from([0, 1, 1])), [1]);
});

test('摘要: 认出参考文献那种段', () => {
  const { isReference } = require('../src/summary');
  const refs = Array.from({ length: 6 }, (_, k) => `Smith J, Lee K, et al. (20${10 + k}). "Light reactions". Plant Physiol. 12 (3): 45–67. doi:10.1104/pp.${k}. PMID 1234${k}.`).join(' ');
  assert.ok(isReference(refs));
  assert.ok(!isReference('Photosynthesis occurs in two stages. In the first stage, light-dependent reactions capture the energy of light (Smith 2003).'));
  assert.ok(isReference('[1] 王明. 光合作用研究[J]. 植物学报, 2003. [2] 李华. 植物生理学[M]. 北京: 科学出版社, 2010. [3] 张三. 碳固定[J]. 生态学报, 2015. [4] 赵四. 叶绿体[M]. 高等教育出版社, 2008.'));
});

test('报告挑有代表性的段: 分成几堆、每堆挑一段 (不会全分到一堆里)', () => {
  const { pickPassages } = require('../src/studio');
  const { normalize } = require('../src/search');
  const dim = 8;
  const n = 40;
  const chunks = [];
  const vecs = new Float32Array(n * dim);
  for (let i = 0; i < n; i++) {
    chunks.push({ sid: 'A', i, text: 'word '.repeat(60) });
    const v = new Float32Array(dim);
    v[i % 4] = 1; // 四种意思
    v[4 + (i % 3)] = 0.1 * (i % 5);
    vecs.set(normalize(v), i * dim);
  }
  const got = pickPassages({ chunks, vecs, dim }, 800, ['A']);
  assert.ok(got.length >= 4, String(got.length));
  assert.equal(new Set(got.map(i => i % 4)).size, 4); // 四种意思都挑到了
});

test('按字找: 只对上一个常见词的段不算', () => {
  const { BM25, tokens, retrieve } = require('../src/search');
  const docs = ['The final exam is on December 9 in Hall B.', 'Late work loses points each day.', 'Exam review session notes.'];
  const index = { bm25: new BM25(docs.map(tokens)) };
  // 「when is the final exam」: 第一段对上 final、exam; 第三段只对上 exam (一半不到) → 不要
  assert.deepEqual(retrieve(index, 'when is the final exam', null, 8), [0]);
});

test('幻灯片一页一段', () => {
  const { chunkText, chunkPdf } = require('../src/chunk');
  const text = 'Slide 1\nCell respiration\nATP\n\nSlide 2\nQuiz on Friday covers slides 2 to 4\n\nSlide 3\nThe G1 checkpoint';
  assert.equal(chunkText(text, true).length, 3);
  assert.equal(chunkText(text).length, 1);
  // 横着的 PDF 页一页一段, 竖着的照旧装在一起
  const page = (n, w, h, str) => ({ page: n, width: w, height: h, y0: 0, items: [{ str, x: 50, y: 300, w: 200, h: 20, eol: true }] });
  const wide = chunkPdf([page(1, 960, 540, 'Cell respiration overview'), page(2, 960, 540, 'Quiz on Friday covers slides 2 to 4')]);
  assert.deepEqual(wide.map(c => c.page), [1, 2]);
  const tall = chunkPdf([page(1, 612, 792, 'Cell respiration overview'), page(2, 612, 792, 'Quiz on Friday covers slides 2 to 4')]);
  assert.equal(tall.length, 1);
});

test('一段是中文还是英文', () => {
  const { textLang, retrieveAll, BM25, tokens } = require('../src/search');
  assert.equal(textLang('长城是中国古代的军事防御工程'), 'zh');
  assert.equal(textLang('The Great Wall (长城) is a series of fortifications.'), 'en');
  // 两个问法: 中文的问法按字对不上英文, 翻过来的那句对上了
  const docs = ['The Coup of 18 Brumaire took place on 9 November 1799.', 'Robespierre was executed on 28 July.'];
  const index = { bm25: new BM25(docs.map(tokens)) };
  assert.deepEqual(retrieveAll(index, [{ text: '雾月十八日政变是哪一天' }], 8), []);
  assert.deepEqual(retrieveAll(index, [{ text: '雾月十八日政变是哪一天' }, { text: 'What date was the Coup of 18 Brumaire?' }], 8), [0]);
});

test('故意做坏的压缩包: 解开太大就不读', () => {
  const zlib = require('node:zlib');
  const { unzip } = require('../src/extract');
  // 做一个只有一个文件的 zip: 500 MB 的 0 压成不到 1 MB
  const big = zlib.deflateRawSync(Buffer.alloc(500 * 1024 * 1024));
  const name = Buffer.from('word/document.xml');
  const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt32LE(big.length, 18); local.writeUInt16LE(name.length, 26);
  const cen = Buffer.alloc(46); cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(8, 10); cen.writeUInt32LE(big.length, 20); cen.writeUInt16LE(name.length, 28); cen.writeUInt32LE(0, 42);
  const body = Buffer.concat([local, name, big]);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(46 + name.length, 12); end.writeUInt32LE(body.length, 16);
  const get = unzip(Buffer.concat([body, cen, name, end]));
  assert.throws(() => get('word/document.xml'), e => e.code === 'bad');
});

test('回答里照抄的另一种语言整句', () => {
  const { foreignRuns } = require('../src/answer');
  const zh = '卡尔文循环是由 Melvin Calvin 等人阐明的 [1]；Melvin Calvin and Andrew Benson, along with James Bassham, elucidated the path of carbon assimilation in plants [3]。期中考试是 10 月 14 日（Wednesday, October 14, in Hall B at nine in the morning）[1]。';
  assert.deepEqual(foreignRuns(zh, 'zh').map(x => x.text), ['Melvin Calvin and Andrew Benson, along with James Bassham, elucidated the path of carbon assimilation in plants']);
  assert.deepEqual(foreignRuns('The wall is long [1]. 西起甘肃嘉峪关，东至辽东虎山，全长8851.8公里 [2]. It starts at Jiayu Pass (嘉峪关).', 'en').map(x => x.text), ['西起甘肃嘉峪关，东至辽东虎山，全长8851.8公里']);
});

test('幻灯片: 大纲分成一页页, 空的页不要, 页标题去掉「第几页」', () => {
  const { toSlides } = require('../src/studio');
  const ps = [{ text: '期中考试在 10 月 14 日。迟交每天扣 10%。' }];
  const parsed = parseAnswer('## 第 1 页：考试\n- 期中考试在 10 月 14 日 [1]\n## 空的\n## **迟交**\n- 迟交每天扣 10% [1]\n- 第二条 [1]', ps);
  const s = toSlides(parsed);
  assert.deepStrictEqual(s.map(x => x.t), ['考试', '迟交']);
  assert.strictEqual(s[1].blocks.length, 2);
  assert.deepStrictEqual(s[0].blocks[0].items[0].cites, [1]);
});

test('幻灯片: 做成 PPT 文件 (封面 + 每页, 字照写, 出处不要)', async () => {
  const { makePptx } = require('../src/slides-export');
  const { unzip } = require('../src/extract');
  const item = { title: 'BIO 101 课程', type: 'points', slides: [
    { t: '考试', blocks: [{ kind: 'li', items: [{ text: '期中考试在 **10 月 14 日**', cites: [1] }] }, { kind: 'li', items: [{ text: '带铅笔[2]', cites: [2] }] }] },
    { t: 'Late policy', blocks: [{ kind: 'p', items: [{ text: 'Late work loses 10 percent.', cites: [1] }] }] },
  ] };
  const buf = await makePptx(item, [{ t: 60 }, { t: 44, b: 30 }, { t: 40, b: 28 }], 'zh');
  const xml = unzip(buf);
  assert.ok(xml('ppt/slides/slide3.xml') && !xml('ppt/slides/slide4.xml'), '三页');
  assert.ok(xml('ppt/slides/slide1.xml').includes('BIO 101 课程'));
  const s2 = xml('ppt/slides/slide2.xml');
  assert.ok(s2.includes('期中考试在 ') && s2.includes('10 月 14 日') && s2.includes('带铅笔'));
  assert.ok(!/\[\d\]/.test(s2), '出处不要');
  assert.ok(s2.includes('sz="2250"'), '字号照量好的: 30 像素 = 22.5 磅');
  assert.ok(xml('ppt/slides/slide3.xml').includes('Late work loses 10 percent.'));
});

test('核对自测题的答案: 连着题目一起看; 答案没依据的, 题目一起去掉', () => {
  const { applyChecks, parsedText } = require('../src/answer');
  const ps = [{ text: 'The midterm exam is on Wednesday, October 14. Homework is 20% of the grade.' }];
  const p = parseAnswer('## Self-test\n1. **When is the midterm exam?**\nAnswer: Wednesday, October 14 [1]\n2. How much is homework?\nAnswer: 20% [1]\n3. Who teaches it?\nAnswer: Dr. Nobody Atall [1]\n## Glossary\nHomework is graded work [1].', ps, { mark: true });
  const claims = p.blocks.flatMap(b => b.items.filter(x => x.claim));
  assert.deepStrictEqual(claims.map(x => x.q || ''), ['When is the midterm exam?', 'How much is homework?', 'Who teaches it?', '']);
  claims[2].drop = true;
  assert.strictEqual(applyChecks(p), 1);
  const t = parsedText(p);
  assert.ok(t.includes('October 14') && t.includes('20%') && !t.includes('Who teaches'), t);
  assert.ok(!/"(q|ask|claim|drop)"/.test(JSON.stringify(p)), '核对用的记号不留下');
  // 没有要核对的时候 (对话里), 不记题目
  assert.ok(!JSON.stringify(parseAnswer('What is it?\nAnswer: 20% [1]', ps)).includes('"q"'));
});
