// 自动检查: SHUTONG_SHOT=<文件夹> electron .
// 资料放在临时文件夹 (不碰真的笔记本), 窗口不显示也不抢前台; 用真的千问回答。
// 每项印「对 / 错!」, 截图存进那个文件夹。

'use strict';

const { BrowserWindow, app } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const FIXTURE = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
body { font: 15px/1.9 "PingFang SC", sans-serif; margin: 0; }
h1 { font-size: 22px; text-align: center; }
p { text-indent: 2em; margin: 0 0 10px; }
.pb { break-after: page; }
</style></head><body>
<h1>青石镇停车管理办法</h1>
<p>第一条　为了规范青石镇镇区机动车停放秩序，方便居民和游客出行，根据有关规定，结合本镇实际，制定本办法。</p>
<p>第二条　镇区公共停车场白天（早上七点到晚上十点）每小时收费三元，同一辆车一天最多收费二十元。</p>
<p>第三条　晚上十点以后到第二天早上七点，在镇区公共停车场停车免费。</p>
<p>第四条　残疾人专用车辆凭有效证件免费停放，救护车、消防车执行任务时不受本办法限制。</p>
${Array.from({ length: 6 }, (_, i) => `<p>第${'五六七八九十'[i]}条之说明　镇区道路较窄，节假日游客较多。停车场管理人员应当引导车辆有序进出，保持消防通道畅通，不得占用人行道。第${i + 1}号停车场位于老街东口，共有车位${40 + i * 5}个。</p>`).join('')}
<p class="pb">第十一条　违规停放车辆的，由镇交通管理所责令改正，并处五十元罚款。</p>
<h1>附则</h1>
<p>第十二条　本办法由青石镇第十二次镇民代表大会于2024年5月18日表决通过（第2024-12号决议），自2024年7月1日起施行。</p>
<p class="pb">第十三条　本办法由镇交通管理所负责解释。</p>
<p>Appendix. The Qingshi Town parking office is located at 18 Willow Lane. It is open from 9 am to 5 pm on weekdays, and visitors can buy monthly parking passes there.</p>
</body></html>`;

const SYLLABUS = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
body { font: 13px/1.5 Georgia, serif; margin: 0; }
h1 { font-size: 20px; } h2 { font-size: 15px; margin: 18px 0 6px; }
p { margin: 0 0 8px; } .pb { break-after: page; }
</style></head><body>
<h1>BIO 101: Introduction to Cell Biology</h1>
<p>Fall 2026 Syllabus. Instructor: Dr. Maya Ellison. Office hours are on Tuesdays from 3 to 5 pm in Room 214, Hartley Hall. The best way to reach the instructor is through the course message board.</p>
<h2>Grading</h2>
<p>Your final grade is made up of homework (20%), lab reports (15%), the midterm exam (30%), and the final exam (35%). Letter grades follow the usual scale, and grades are not curved.</p>
<h2>Exams</h2>
<p>The midterm exam is on Wednesday, October 14, during the regular class meeting. The final exam is on December 9 at 8 am in the main lecture hall. Bring a pencil and your student ID to both exams.</p>
${['cell structure and membranes', 'proteins and enzymes', 'cellular respiration', 'photosynthesis', 'the cell cycle and mitosis', 'meiosis and inheritance'].map((t, i) => `<p>Week ${i + 1} covers ${t}. Before each class, read the assigned chapter and answer the short reading questions on the course website. Reading questions are graded for completion and count toward homework.</p>`).join('')}
<div class="pb"></div>
<h2>Late policy</h2>
<p>Late homework loses 10 percent of its points for each day it is late. Work that is more than three days late is not accepted unless you have a documented emergency.</p>
<h2>Lab safety</h2>
<p>Closed-toe shoes and safety goggles are required in every lab session. Students who arrive without them will be asked to leave and will lose the points for that lab.</p>
</body></html>`;

const ARTICLE = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Shuttle changes this fall | Campus News</title></head><body>
<header><nav><a href="/">Home</a> <a href="/sports">Sports</a> <a href="/events">Events</a> <a href="/about">About us</a></nav></header>
<main><article><h1>Shuttle changes this fall</h1><p class="by">By the Campus News staff</p>
<p>Starting this fall, the campus shuttle bus runs every 20 minutes from Maple Station between 7 am and 11 pm on weekdays. On weekends the shuttle runs every 40 minutes, and the last bus leaves Maple Station at 9 pm.</p>
<p>The transportation office says the new schedule is based on a survey of more than two thousand students. Most students said they wanted buses to come more often in the morning, when classes begin, and they did not mind waiting longer on weekends.</p>
<p>Riders still need to show a student ID when they board. Bikes can be carried on the front rack, which holds two bikes at a time. The office asks riders to report late buses through the transit page so that drivers can adjust the routes.</p>
</article></main>
<aside><h3>Most read</h3><ul><li><a href="/a">Library hours</a></li><li><a href="/b">Dining hall menu</a></li></ul></aside>
<footer>Campus News, all rights reserved. Contact the editors. Privacy policy. Terms of use.</footer>
</body></html>`;

// 做照片、扫描件用: 一张写着字的图
const picHtml = lines => `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
body { margin: 0; background: #fbfaf4; font: 34px/1.6 "PingFang SC", Georgia, sans-serif; color: #222; padding: 40px 50px; }
</style></head><body>${lines.map(l => `<p style="margin:0 0 22px">${l}</p>`).join('')}</body></html>`;

function makeZip(files) { // 不压缩的 zip (做 PPT 用)
  const zlib = require('node:zlib');
  const parts = [];
  const central = [];
  let off = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text, 'utf8');
    const nm = Buffer.from(name, 'utf8');
    const crc = zlib.crc32(data);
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
  const n = Object.keys(files).length;
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(n, 8); end.writeUInt16LE(n, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, end]);
}

function makePptx() {
  const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const P = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
  const slide = (...ps) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sld ${P}><p:cSld><p:spTree>${ps.map(t => `<p:sp><p:txBody><a:bodyPr/><a:p><a:r><a:rPr lang="en-US"/><a:t>${t}</a:t></a:r></a:p></p:txBody></p:sp>`).join('')}</p:spTree></p:cSld></p:sld>`;
  return makeZip({
    '[Content_Types].xml': '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
    'ppt/presentation.xml': `<?xml version="1.0"?><p:presentation ${P}><p:sldIdLst><p:sldId id="256" r:id="rId7"/><p:sldId id="257" r:id="rId8"/></p:sldIdLst></p:presentation>`,
    'ppt/_rels/presentation.xml.rels': `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId7" Type="${R}/slide" Target="slides/slide1.xml"/><Relationship Id="rId8" Type="${R}/slide" Target="slides/slide2.xml"/></Relationships>`,
    'ppt/slides/slide1.xml': slide('Lecture 6: Photosynthesis', 'Light reactions and the Calvin cycle'),
    'ppt/slides/slide2.xml': slide('Where it happens', 'Photosynthesis takes place in the chloroplast, inside leaf cells.', 'Chlorophyll absorbs red and blue light.'),
  });
}

function makeXlsx() { // 课程表: 表头、日期格式、百分比
  const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const S = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="' + R + '"';
  const words = ['Week', 'Topic', 'Assignment', 'Due', 'Weight', 'Cells', 'Problem Set 1', 'Genetics', 'Problem Set 2', 'Evolution', 'Lab Report'];
  const s = w => `<c t="s"><v>${words.indexOf(w)}</v></c>`;
  const n = (v, st) => `<c${st ? ` s="${st}"` : ''}><v>${v}</v></c>`;
  const row = (r, cells) => `<row r="${r}">${cells.join('')}</row>`;
  return makeZip({
    '[Content_Types].xml': '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
    'xl/workbook.xml': `<?xml version="1.0"?><workbook ${S}><sheets><sheet name="Schedule" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
    'xl/sharedStrings.xml': `<?xml version="1.0"?><sst ${S}>${words.map(w => `<si><t>${w}</t></si>`).join('')}</sst>`,
    'xl/styles.xml': `<?xml version="1.0"?><styleSheet ${S}><cellXfs count="3"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="9"/></cellXfs></styleSheet>`,
    'xl/worksheets/sheet1.xml': `<?xml version="1.0"?><worksheet ${S}><sheetData>`
      + row(1, ['Week', 'Topic', 'Assignment', 'Due', 'Weight'].map(s))
      + row(2, [n(1), s('Cells'), s('Problem Set 1'), n(46276, 1), n(0.05, 2)])
      + row(3, [n(2), s('Genetics'), s('Problem Set 2'), n(46283, 1), n(0.05, 2)])
      + row(4, [n(3), s('Evolution'), s('Lab Report'), n(46290, 1), n(0.1, 2)])
      + `</sheetData></worksheet>`,
  });
}

const NOTE_TEXT = `温温的小窝

小乌龟温温住在一个蓝色的玻璃缸里，缸里有两块圆圆的鹅卵石。

温温最喜欢吃的是蒲公英叶子，每天早上八点吃一次，吃完就趴在鹅卵石上晒太阳。`;

module.exports = function shot(win, { dir, nbOf, shotMenu, shotDirs, shotFiles, defaultRoot }) {
  const results = [];
  const log = (...a) => {
    const line = a.join(' ');
    console.log(line);
    fs.appendFileSync(path.join(dir, 'log.txt'), line + '\n');
  };
  const check = (name, ok, extra = '') => {
    results.push(!!ok);
    log(ok ? '对' : '错!', name, extra);
    // SHUTONG_SHOT_STOP=<检查名的开头>: 查完这项就停 (只跑前面一部分)
    if (process.env.SHUTONG_SHOT_STOP && name.startsWith(process.env.SHUTONG_SHOT_STOP)) {
      const bad = results.filter(x => !x).length;
      log(bad ? `错了 ${bad} 项 (只跑到这里, ${results.length} 项)` : `全部对 (只跑到这里, ${results.length} 项)`);
      app.exit(0);
    }
  };
  const js = code => win.webContents.executeJavaScript(code, true);
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  async function until(code, ms = 60000) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      try { if (await js(code)) return true; } catch {}
      await sleep(200);
    }
    return false;
  }
  async function cap(name) {
    await sleep(400);
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(dir, name + '.png'), img.toPNG());
  }
  async function askAndWait(q) {
    await js(`(() => { const t = document.getElementById('q'); t.value = ${JSON.stringify(q)}; t.dispatchEvent(new Event('input')); document.getElementById('askForm').requestSubmit(); })()`);
    await sleep(300);
    const t0 = Date.now();
    const done = await until(`!document.getElementById('send').classList.contains('stop')`, 240000);
    return { done, secs: ((Date.now() - t0) / 1000).toFixed(1) };
  }
  const lastAnswer = `(() => { const a = [...document.querySelectorAll('.msg .a')].pop(); return { text: a.innerText, none: a.classList.contains('none'), chips: a.querySelectorAll('.chip').length, flags: [...a.querySelectorAll('.flag')].map(f => f.textContent) }; })()`;

  win.setSize(1280, 820);
  win.webContents.on('console-message', e => {
    if (e.level === 'warning' || e.level === 'error') log('网页说:', e.level, e.message);
  });
  win.webContents.once('did-finish-load', async () => {
    try {
      fs.writeFileSync(path.join(dir, 'log.txt'), '');
      // 先做一份测试用的 PDF (三页: 中文规定 + 英文附录)
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shutong-fixture-'));
      const maker = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
      await maker.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(FIXTURE));
      const pdf = await maker.webContents.printToPDF({ pageSize: 'A5', margins: { top: 0.6, bottom: 0.6, left: 0.6, right: 0.6 } });
      maker.destroy();
      const pdfFile = path.join(tmp, '青石镇停车管理办法.pdf');
      fs.writeFileSync(pdfFile, pdf);

      await until(`document.querySelector('.card.new')`);
      await cap('1-首页');
      // 新建笔记本
      await js(`document.querySelector('.card.new').click()`);
      await until(`!document.getElementById('modal').hidden`);
      await js(`(() => { const i = document.querySelector('#modal input'); i.value = '测试笔记本'; document.querySelector('#modal form').requestSubmit(); })()`);
      check('新建笔记本', await until(`!document.getElementById('book').hidden && document.getElementById('title').textContent === '测试笔记本'`));
      check('没资料时不能问', await js(`document.getElementById('send').disabled && document.getElementById('q').placeholder === S.addFirst`));

      // 放 PDF
      const id = await js(`(async () => { const l = await shutong.listNotebooks(); return l[0].id; })()`);
      await js(`shutong.addFiles(${JSON.stringify(id)}, [${JSON.stringify(pdfFile)}]).then(() => 1)`);
      const pdfOk = await until(`document.querySelectorAll('#srcList li').length === 1 && (!document.querySelector('#srcList .state:not(.sum)') || document.querySelector('#srcList .state.bad'))`, 120000);
      const src = nbOf(id).sources[0];
      check('PDF 读完、建好索引', pdfOk && src.status === 'ready', `${src.pages} 页 ${src.chunks} 段 ${src.error || ''}`);

      // 贴文字 (点「添加」→ 菜单选「贴文字…」→ 填框)
      shotMenu.push('text');
      await js(`document.getElementById('addBtn').click()`);
      await until(`!document.getElementById('modal').hidden`);
      await js(`(() => { const d = document.querySelector('#modal'); d.querySelector('input').value = '温温的小窝'; const t = d.querySelector('textarea'); t.value = ${JSON.stringify(NOTE_TEXT)}; t.dispatchEvent(new Event('input')); d.querySelector('form').requestSubmit(); })()`);
      const txtOk = await until(`document.querySelectorAll('#srcList li').length === 2 && !document.querySelector('#srcList .state:not(.sum)')`, 60000);
      check('贴的文字建好索引', txtOk);
      check('能问了', await js(`!document.getElementById('q').disabled && document.getElementById('q').placeholder === S.ask`));

      // 问一个资料里有的
      let r = await askAndWait('青石镇晚上停车要钱吗？');
      let a = await js(lastAnswer);
      check('问「晚上停车要钱吗」: 答了、带出处', r.done && a.chips > 0 && /免费/.test(a.text) && !a.none, `${r.secs} 秒: ${a.text.replace(/\s+/g, ' ')} 划线: ${JSON.stringify(a.flags)}`);
      await cap('2-回答');

      // 点出处看原文
      await js(`[...document.querySelectorAll('.msg .a')].pop().querySelector('.chip').click()`);
      const hl = await until(`!document.getElementById('viewer').hidden && document.querySelector('#vBody .pg[data-drawn] .hl')`, 30000);
      check('点出处: 打开 PDF 原页、标黄', hl, await js(`document.querySelectorAll('#vBody .hl').length + ' 行'`));
      const strong = await js(`document.querySelectorAll('#vBody .hl:not(.soft)').length`);
      const f = await js(`(async () => { const r = nb => 0; const ref = ${JSON.stringify(nbOf(id).chat[0].refs)}; const a = [...document.querySelectorAll('.msg .a')][0]; const n = +a.querySelector('.chip').textContent; const sent = a.querySelector('span').textContent; const c = await shutong.chunk(${JSON.stringify(id)}, ref[n - 1].sid, ref[n - 1].i, sent); return c.focus ? c.lt.slice(c.focus[0], c.focus[1] + 1).join('') : ''; })()`);
      check('标深黄的是回答用到的那一两行', strong >= 1 && strong <= 4 && /十点/.test(f), `${strong} 行: ${f}`);
      await cap('3-看原文');

      // 接着问 (简短的追问)
      r = await askAndWait('那这个办法是哪天通过的？');
      a = await js(lastAnswer);
      check('追问「哪天通过的」', r.done && a.chips > 0 && /5\s*月\s*18|5月18|2024-05-18/.test(a.text), `${r.secs} 秒: ${a.text.replace(/\s+/g, ' ')} 划线: ${JSON.stringify(a.flags)}`);

      // 资料里没有的
      r = await askAndWait('青石镇的镇长叫什么名字？');
      a = await js(lastAnswer);
      check('问资料里没有的: 说没找到', r.done && a.none, `${r.secs} 秒: ${a.text.replace(/\s+/g, ' ')}`);

      // 贴的文字里的
      r = await askAndWait('温温喜欢吃什么？');
      a = await js(lastAnswer);
      check('问贴的文字里的', r.done && a.chips > 0 && /蒲公英/.test(a.text), `${r.secs} 秒: ${a.text.replace(/\s+/g, ' ')}`);
      await js(`(() => { const a = [...document.querySelectorAll('.msg .a')].pop(); const c = [...a.querySelectorAll('.chip')].find(c => c.title.startsWith('温温')) || a.querySelector('.chip'); c.click(); })()`);
      check('点出处: 文字里那句标深黄', await until(`(document.querySelector('#vBody mark:not(.soft)') || {}).textContent?.includes('蒲公英') && !document.querySelector('#vBody mark:not(.soft)').textContent.includes('玻璃缸')`, 10000), await js(`(document.querySelector('#vBody mark:not(.soft)') || {}).textContent`));
      await cap('4-看贴的文字');

      // 英文问
      r = await askAndWait('Where is the parking office?');
      a = await js(lastAnswer);
      check('英文问英文答', r.done && a.chips > 0 && /Willow/i.test(a.text) && !/[\u4e00-\u9fff]{4}/.test(a.text), `${r.secs} 秒: ${a.text.replace(/\s+/g, ' ')}`);

      // 存成笔记
      await js(`document.querySelector('.msg .save').click()`);
      check('存成笔记: 放进 Studio', await until(`document.querySelectorAll('#outs .out[data-kind=note]').length === 1 && document.querySelector('.msg .save').disabled`, 5000));
      await js(`document.getElementById('vBack').click()`);
      await cap('5-笔记');

      // 停止回答
      await js(`(() => { const t = document.getElementById('q'); t.value = '把第二条到第十一条都详细讲一遍'; t.dispatchEvent(new Event('input')); document.getElementById('askForm').requestSubmit(); })()`);
      await until(`document.querySelector('.msg:last-child .a').innerText.length > 5`, 60000);
      await js(`document.getElementById('send').click()`);
      check('停止回答', await until(`!document.getElementById('send').classList.contains('stop')`, 15000) && nbOf(id).chat.slice(-1)[0].stopped === true);

      // 回首页
      await js(`document.getElementById('back').click()`);
      check('首页显示资料份数', await until(`(document.querySelector('.card[data-id]') || {}).innerText?.includes(S.sourcesN(2))`, 5000));
      await cap('6-回首页');

      // ---------- 英文资料 (中文问、英文问) ----------
      const maker2 = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
      await maker2.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(SYLLABUS));
      const pdf2 = await maker2.webContents.printToPDF({ pageSize: 'Letter', margins: { top: 0.7, bottom: 0.7, left: 0.8, right: 0.8 } });
      maker2.destroy();
      const pdf2File = path.join(tmp, 'BIO 101 Syllabus.pdf');
      fs.writeFileSync(pdf2File, pdf2);
      await js(`document.querySelector('.card.new').click()`);
      await until(`!document.getElementById('modal').hidden`);
      await js(`(() => { const i = document.querySelector('#modal input'); i.value = 'BIO 101'; document.querySelector('#modal form').requestSubmit(); })()`);
      await until(`document.getElementById('title').textContent === 'BIO 101'`);
      const id2 = await js(`(async () => (await shutong.listNotebooks()).find(n => n.name === 'BIO 101').id)()`);
      await js(`shutong.addFiles(${JSON.stringify(id2)}, [${JSON.stringify(pdf2File)}]).then(() => 1)`);
      await until(`document.querySelectorAll('#srcList li').length === 1 && (!document.querySelector('#srcList .state:not(.sum)') || document.querySelector('#srcList .state.bad'))`, 120000);
      const src2 = nbOf(id2).sources[0];
      check('英文 PDF 读完、建好索引', src2.status === 'ready', `${src2.pages} 页 ${src2.chunks} 段`);
      const firstChunk = await js(`shutong.chunk(${JSON.stringify(id2)}, ${JSON.stringify(src2.id)}, 0).then(c => c.text)`);
      check('英文的词之间有空格、连写字母拆开了', /Introduction to Cell Biology/.test(firstChunk) && /Office hours/.test(firstChunk) && !/[\uFB00-\uFB06]/.test(firstChunk), firstChunk.slice(0, 120).replace(/\s+/g, ' '));

      r = await askAndWait('期中考试是哪天？');
      a = await js(lastAnswer);
      check('中文问英文资料: 期中考试哪天', r.done && a.chips > 0 && /10\s*月\s*14|十月十四|October 14/.test(a.text) && !a.flags.length, `${r.secs} 秒: ${a.text.replace(/\s+/g, ' ')} 划线: ${JSON.stringify(a.flags)}`);
      await js(`[...document.querySelectorAll('.msg .a')].pop().querySelector('.chip').click()`);
      await until(`document.querySelector('#vBody .pg[data-drawn] .hl')`, 30000);
      await sleep(500);
      const strong2 = await js(`document.querySelectorAll('#vBody .hl:not(.soft)').length`);
      const f2 = await js(`(async () => { const ref = ${JSON.stringify(nbOf(id2).chat[0].refs)}; const a = [...document.querySelectorAll('.msg .a')].pop(); const n = +a.querySelector('.chip').textContent; const sent = a.querySelector('span').textContent; const c = await shutong.chunk(${JSON.stringify(id2)}, ref[n - 1].sid, ref[n - 1].i, sent); return c.focus ? c.lt.slice(c.focus[0], c.focus[1] + 1).join(' ') : ''; })()`);
      check('中文回答点出处: 英文原文标深黄的是那一两行', strong2 >= 1 && strong2 <= 3 && /October 14/.test(f2), `${strong2} 行: ${f2}`);
      await cap('7-英文原文');

      r = await askAndWait('作业迟交了怎么扣分？');
      a = await js(lastAnswer);
      check('中文问英文资料: 迟交扣分', r.done && a.chips > 0 && /10|十/.test(a.text) && !a.flags.length, `${r.secs} 秒: ${a.text.replace(/\s+/g, ' ')} 划线: ${JSON.stringify(a.flags)}`);

      // ---------- Studio: 学习指南、思维导图 ----------
      const stDone = n => `(async () => (await shutong.openNotebook(${JSON.stringify(id2)})).studio.length === ${n})()`;
      check('Studio 三个方块能点', await js(`[...document.querySelectorAll('#tools .tool')].map(b => b.dataset.kind + (b.disabled ? '关' : '开')).join(',') === 'report开,map开,slides开'`));
      shotMenu.push('guide');
      await js(`document.querySelector('#tools .tool[data-kind=report]').click()`);
      check('点「报告」选学习指南: 列表里出现正在生成', await until(`document.querySelector('#outs .out.making') && document.querySelector('#tools .tool').disabled`, 5000));
      await js(`document.querySelector('#outs .out.making').click()`);
      check('生成中打开: 一边写一边显示', await until(`document.querySelector('#stBody .doc .chip')`, 120000));
      check('写完以后一句一句核对: 显示正在核对', await until(`document.querySelector('#stBody .checking') && /核对|Checking/.test(document.querySelector('#outs .out.making .sub').textContent)`, 300000),
        await js(`(document.querySelector('#stBody .checking') || {}).textContent`));
      await cap('14d-正在核对');
      let t0 = Date.now();
      const repOk = await until(`!document.querySelector('#outs .out.making') && document.querySelector('#stBody .doc:not(.wait)')`, 300000);
      const rep = await js(`(() => { const d = document.querySelector('#stBody .doc'); return { title: document.getElementById('stName').textContent, heads: [...d.querySelectorAll('h4')].map(h => h.textContent), chips: d.querySelectorAll('.chip').length, flags: d.querySelectorAll('.flag').length, text: d.innerText }; })()`);
      const flagged = await js(`[...document.querySelectorAll('#stBody .doc .flag')].map(f => f.textContent)`);
      check('学习指南写完: 有标题、分几部分、每句带出处', repOk && rep.title && rep.heads.length >= 2 && rep.chips >= 5 && await js(stDone(1)) && flagged.length <= 2,
        `${((Date.now() - t0) / 1000).toFixed(0)} 秒; 标题「${rep.title}」; 小标题 ${JSON.stringify(rep.heads)}; 出处 ${rep.chips} 个; 划线 ${rep.flags} 句 ${JSON.stringify(flagged)}`);
      log('   学习指南:', rep.text.replace(/\s+/g, ' ').slice(0, 600));
      const quiz = await js(`[...document.querySelectorAll('#stBody .doc > *')].map(x => x.textContent.trim()).filter(t => /^(答|答案|Answer)\\s*[：:]\\s*\\S/.test(t))`);
      check('自测题的答案都在 (核对时没被删掉)', quiz.length >= 4, JSON.stringify(quiz).slice(0, 300));
      check('学习指南里有考试日期', /10\s*月\s*14|October 14|12\s*月\s*9|December 9/.test(rep.text));
      check('Studio 打开时右栏变宽', await js(`document.getElementById('book').classList.contains('studio') && document.getElementById('right').offsetWidth > 400`));
      await cap('14-学习指南');
      await js(`document.querySelector('#stBody .chip').click()`);
      check('点报告里的出处: 左边打开原文标黄', await until(`!document.getElementById('viewer').hidden && document.querySelector('#vBody .pg[data-drawn] .hl')`, 30000));
      await sleep(300);
      await cap('14c-报告点出处');
      await js(`document.getElementById('vBack').click()`);
      await js(`document.getElementById('stBack').click()`);
      check('返回 Studio 列表', await until(`!document.getElementById('stPane').hidden && document.querySelectorAll('#outs .out[data-kind=report]').length === 1 && !document.getElementById('book').classList.contains('studio')`, 3000));
      await cap('14b-Studio列表');

      await js(`document.querySelector('#tools .tool[data-kind=map]').click()`);
      t0 = Date.now();
      const mapOk = await until(`!document.querySelector('#outs .out.making') && document.querySelectorAll('#outs .out[data-kind=map]').length === 1`, 300000);
      const tree = (nbOf(id2).studio.find(x => x.kind === 'map') || {}).tree;
      const nodesIn = t => t ? 1 + (t.c || []).reduce((a, x) => a + nodesIn(x), 0) : 0;
      check('思维导图生成了', mapOk && nodesIn(tree) >= 8, `${((Date.now() - t0) / 1000).toFixed(0)} 秒; ${nodesIn(tree)} 项: ${JSON.stringify(tree).slice(0, 400)}`);
      await js(`document.querySelector('#outs .out[data-kind=map]').click()`);
      await until(`document.querySelector('#stBody .mmn')`, 5000);
      const firstShown = await js(`document.querySelectorAll('#stBody .mmn').length`);
      check('打开思维导图: 中心和第一层', firstShown === 1 + (tree.c || []).length, `${firstShown} 项`);
      await js(`document.querySelector('#stBody .mmn.d1 + .mmt').click()`);
      const afterOpen = await js(`document.querySelectorAll('#stBody .mmn').length`);
      const overlap = await js(`(() => { const r = [...document.querySelectorAll('#stBody .mmn')].map(n => n.getBoundingClientRect()); for (let i = 0; i < r.length; i++) for (let j = i + 1; j < r.length; j++) { const a = r[i], b = r[j]; if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) return true; } return false; })()`);
      check('点小圆圈展开一支: 多出来、不叠在一起', afterOpen > firstShown && !overlap, `${firstShown} → ${afterOpen} 项`);
      await cap('15-思维导图');
      const nodeText = await js(`document.querySelectorAll('#stBody .mmn.d2')[0].textContent`);
      await js(`document.querySelectorAll('#stBody .mmn.d2')[0].click()`);
      await sleep(300);
      const t1 = Date.now();
      const mmDone = await until(`!document.getElementById('send').classList.contains('stop')`, 240000);
      a = await js(lastAnswer);
      const lastQ = await js(`[...document.querySelectorAll('.msg .q')].pop().textContent`);
      check('点思维导图的一项: 到对话里问', mmDone && lastQ.includes(nodeText) && (a.chips > 0 || a.none), `${((Date.now() - t1) / 1000).toFixed(1)} 秒: 问「${lastQ}」答: ${a.text.replace(/\s+/g, ' ').slice(0, 160)}`);

      // ---------- 幻灯片: 生成、打开、点出处、放映、导出 PDF 和 PPT ----------
      shotMenu.push(/^zh/.test(await js('shutong.lang')) ? 'points' : 'detail'); // 中文界面试要点, 英文界面试详细
      await js(`document.querySelector('#tools .tool[data-kind=slides]').click()`);
      t0 = Date.now();
      const slOk = await until(`!document.querySelector('#outs .out.making') && document.querySelectorAll('#outs .out[data-kind=slides]').length === 1`, 400000);
      const deckItem = nbOf(id2).studio.find(x => x.kind === 'slides');
      check('幻灯片生成了: 有封面标题、好几页、每页有内容', slOk && deckItem && deckItem.title && deckItem.slides.length >= 3 && deckItem.slides.every(s => s.t && s.blocks.length),
        deckItem ? `${((Date.now() - t0) / 1000).toFixed(0)} 秒; 「${deckItem.title}」 ${deckItem.slides.length} 页: ${deckItem.slides.map(s => s.t + '(' + s.blocks.length + ')').join(' | ')}` : '没生成出来');
      if (deckItem) log('   幻灯片:', deckItem.slides.map(s => s.t + '：' + s.blocks.map(b => b.items.map(x => x.text).join('')).join(' / ')).join(' ‖ ').slice(0, 900));
      await js(`document.querySelector('#outs .out[data-kind=slides]').click()`);
      await until(`document.querySelectorAll('#stBody .slw').length > 1`, 5000);
      await sleep(300);
      const dk = await js(`(() => { const ws = [...document.querySelectorAll('#stBody .slw')]; const r = ws[0].getBoundingClientRect(); return { n: ws.length, chips: document.querySelectorAll('#stBody .sl .chip').length, over: ws.filter(w => { const sb = w.querySelector('.sb'), x = w.querySelector('.sbx'), st = w.querySelector('.st'), t = w.querySelector('.stx'); return (sb && x.offsetHeight > sb.clientHeight + 1) || t.offsetHeight > st.clientHeight + 1; }).length, ratio: r.width / r.height, scaled: ws[0].querySelector('.sl').getBoundingClientRect().width, w: r.width, sizes: ws.map(w => (w.querySelector('.sb') || w.querySelector('.st')).style.fontSize).join(','), play: !document.getElementById('stPlay').hidden, exp: !document.getElementById('stExport').hidden }; })()`);
      check('打开幻灯片: 封面加每页、16:9、字都装得下、带出处、有放映和导出', deckItem && dk.n === deckItem.slides.length + 1 && dk.chips >= deckItem.slides.length && dk.over === 0 && Math.abs(dk.ratio - 16 / 9) < 0.02 && Math.abs(dk.scaled - dk.w) < 2 && dk.play && dk.exp, JSON.stringify(dk));
      await cap('25-幻灯片');
      await js(`document.querySelector('#stBody .slw:nth-child(2)').scrollIntoView()`);
      await cap('25b-幻灯片第二页');
      await js(`document.querySelector('#stBody .sl .chip').click()`);
      check('点幻灯片上的出处: 左边打开原文标黄', await until(`!document.getElementById('viewer').hidden && document.querySelector('#vBody .pg[data-drawn] .hl')`, 30000));
      await js(`document.getElementById('vBack').click()`);
      await js(`document.getElementById('stPlay').click()`);
      await sleep(400);
      const showOf = `(() => { const s = document.getElementById('show'); if (!s) return null; const v = [...s.querySelectorAll('.sl')].filter(x => !x.hidden); const r = v[0].getBoundingClientRect(); return { at: s.dataset.at, vis: v.length, chips: s.querySelectorAll('.chip').length, w: Math.round(r.width), h: Math.round(r.height), iw: innerWidth, ih: innerHeight }; })()`;
      const sh1 = await js(showOf);
      await cap('26-放映封面');
      await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))`);
      const sh2 = await js(showOf);
      await cap('26b-放映第二页');
      await js(`document.getElementById('show').click()`);
      const sh3 = await js(showOf);
      await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }))`);
      const sh4 = await js(showOf);
      await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
      const slGone = await js(`!document.getElementById('show')`);
      check('放映: 一次一页、铺满、不带出处; → 和点一下下一页, ← 上一页, Esc 退出',
        sh1 && sh1.at === '0' && sh1.vis === 1 && sh2.chips === 0 && (Math.abs(sh1.w - sh1.iw) < 2 || Math.abs(sh1.h - sh1.ih) < 2) && sh2.at === '1' && sh3.at === '2' && sh4.at === '1' && slGone,
        `${JSON.stringify(sh1)} → ${sh2 && sh2.at} → ${sh3 && sh3.at} → ${sh4 && sh4.at} 退出 ${slGone}`);
      const waitFile = async (f, ms) => { const end = Date.now() + ms; while (Date.now() < end) { if (fs.existsSync(f) && fs.statSync(f).size > 1000) return true; await sleep(200); } return false; };
      for (const f of ['export.pdf', 'export.pptx']) fs.rmSync(path.join(dir, f), { force: true });
      shotMenu.push('pdf');
      await js(`document.getElementById('stExport').click()`);
      const slPdfOk = await waitFile(path.join(dir, 'export.pdf'), 60000);
      await until(`!document.getElementById('printDeck')`, 10000);
      const slPdfBuf = slPdfOk ? fs.readFileSync(path.join(dir, 'export.pdf')) : Buffer.alloc(0);
      const slPdfPages = (slPdfBuf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;
      const slBox = (slPdfBuf.toString('latin1').match(/\/MediaBox\s*\[\s*0 0 ([\d.]+) ([\d.]+)/) || []).slice(1).map(Number);
      check('导出 PDF: 一页一张幻灯片、16:9、看不见的排版拿掉了', slPdfOk && slPdfBuf.slice(0, 4).toString() === '%PDF' && deckItem && slPdfPages === deckItem.slides.length + 1 && slBox.length === 2 && Math.abs(slBox[0] / slBox[1] - 16 / 9) < 0.02 && await js(`!document.getElementById('printDeck')`),
        `${slPdfBuf.length} 字节, ${slPdfPages} 页, 大小 ${slBox.join('×')}`);
      shotMenu.push('pptx');
      await js(`document.getElementById('stExport').click()`);
      const slPptOk = await waitFile(path.join(dir, 'export.pptx'), 60000);
      let pptSlides = 0, pptText = '';
      if (slPptOk) {
        await sleep(300);
        const xml = require('../src/extract').unzip(fs.readFileSync(path.join(dir, 'export.pptx')));
        while (xml(`ppt/slides/slide${pptSlides + 1}.xml`)) { pptText += xml(`ppt/slides/slide${pptSlides + 1}.xml`); pptSlides++; }
      }
      const firstPoint = deckItem ? deckItem.slides[0].blocks[0].items[0].text.replace(/\*\*/g, '').slice(0, 6) : '?';
      check('导出 PPT: 封面加每页、字在里面、没有出处编号', slPptOk && deckItem && pptSlides === deckItem.slides.length + 1 && pptText.includes(firstPoint) && !/\[\d+\]/.test(pptText), `${pptSlides} 页; 第一条开头「${firstPoint}」`);
      await js(`document.getElementById('stBack').click()`);
      check('关掉幻灯片: 放映和导出按钮收起来', await js(`document.getElementById('stPlay').hidden && document.getElementById('stExport').hidden`));
      await js(`document.querySelector('#outs .out[data-kind=map]').click()`); // 后面看窄窗口里的思维导图

      // 窗口拉窄: 三个分页
      win.setSize(800, 820);
      await sleep(600);
      check('窗口窄了: 变成三个分页, 先看对话', await js(`getComputedStyle(document.getElementById('tabs')).display === 'flex' && document.getElementById('book').dataset.tab === 'chat'`));
      await js(`document.querySelector('#tabs button[data-tab=chat]').click()`);
      check('对话分页: 只看得见对话', await js(`document.getElementById('center').offsetWidth > 700 && document.getElementById('left').offsetWidth === 0 && document.getElementById('right').offsetWidth === 0`));
      await cap('16-窄窗口对话');
      await js(`[...document.querySelectorAll('.msg .a .chip')].pop().click()`);
      check('点出处: 跳到资料分页看原文', await until(`document.getElementById('book').dataset.tab === 'sources' && !document.getElementById('viewer').hidden && document.querySelector('#vBody .pg[data-drawn] .hl')`, 30000));
      await js(`document.querySelector('#tabs button[data-tab=studio]').click()`);
      check('Studio 分页: 思维导图还开着、画得出来', await until(`document.getElementById('right').offsetWidth > 700 && document.querySelector('#stBody .mmn') && document.querySelector('#stBody .mmn').offsetWidth > 20`, 5000));
      await cap('17-窄窗口Studio');
      await js(`document.getElementById('stBack').click()`);
      await js(`document.querySelector('#tabs button[data-tab=chat]').click()`);
      win.setSize(1280, 820);
      await sleep(600);
      check('拉宽回三栏', await js(`getComputedStyle(document.getElementById('tabs')).display === 'none' && document.getElementById('left').offsetWidth > 200 && document.getElementById('right').offsetWidth > 200`));
      await js(`document.getElementById('vBack').click()`);

      r = await askAndWait('How much of the grade is the final exam?');
      a = await js(lastAnswer);
      check('英文问英文资料: 期末考占多少', r.done && a.chips > 0 && /35/.test(a.text) && !/[\u4e00-\u9fff]/.test(a.text) && !a.flags.length, `${r.secs} 秒: ${a.text.replace(/\s+/g, ' ')} 划线: ${JSON.stringify(a.flags)}`);

      r = await askAndWait('这门课的老师养了什么宠物？');
      a = await js(lastAnswer);
      check('中文问英文资料里没有的: 说没找到', r.done && a.none, `${r.secs} 秒: ${a.text.replace(/\s+/g, ' ')}`);
      await cap('8-英文资料对话');

      // ---------- 各种资料: Word、PPT、Excel、CSV、纯文字、网页、照片、扫描件、录音、视频 ----------
      {
        const { execFileSync } = require('node:child_process');
        const http = require('node:http');
        const mk = (name, data) => { const f = path.join(tmp, name); fs.writeFileSync(f, data); return f; };
        // Word: 苹果的 textutil 从网页转成真的 .docx
        const docHtml = mk('lab.html', '<html><head><meta charset="utf-8"></head><body><h1>化学实验课须知</h1><p>化学实验报告每周五中午十二点以前交到 Room 305，晚交的不收。</p><ul><li>进实验室要戴护目镜</li></ul><table><tr><td>助教</td><td>Kevin Park</td></tr></table></body></html>');
        const docx = path.join(tmp, '化学实验课须知.docx');
        execFileSync('/usr/bin/textutil', ['-convert', 'docx', docHtml, '-output', docx]);
        const pptx = mk('Lecture 6.pptx', makePptx());
        const xlsx = mk('BIO 101 schedule.xlsx', makeXlsx());
        // CSV: Excel 存的那种 (带 BOM, 逗号在引号里)
        const csv = mk('社团活动.csv', '\uFEFF活动,地点,时间\r\n桌游之夜,"Student Center 201, 二楼",周五晚上七点\r\n读书会,Baker Library 3 楼,周二下午四点\r\n');
        // 纯文字: 中文 Windows 那种 GB18030 编码
        const txt = mk('图书馆.txt', execFileSync('/usr/bin/iconv', ['-f', 'UTF-8', '-t', 'GB18030'], { input: '学校图书馆每周日关门，平时早上八点开门、晚上十点关门。\r\n借书最多借十本。' }));
        // 照片 (HEIC, 手机拍的那种) 和扫描件 (PDF 里只有图)
        const picOf = async (lines, w, h) => {
          const m = new BrowserWindow({ show: false, width: w, height: h, webPreferences: { offscreen: true } });
          await m.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(picHtml(lines)));
          await sleep(300);
          const img = await m.webContents.capturePage();
          m.destroy();
          return img.toPNG();
        };
        const png = mk('review.png', await picOf(['期末复习课改到周四下午两点。', '地点在 Hartley Hall 102 教室。', 'Bring your old quizzes.'], 900, 420));
        const heic = path.join(tmp, '复习课通知.heic');
        execFileSync('/usr/bin/sips', ['-s', 'format', 'heic', png, '--out', heic], { stdio: 'ignore' });
        const scanPng = await picOf(['Lab Final Notice', 'The lab final will be held in Room 108 on December 3.', 'Arrive ten minutes early and bring your lab notebook.'], 1100, 380);
        const sm = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
        await sm.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(`<html><body style="margin:0"><img style="width:100%" src="data:image/png;base64,${scanPng.toString('base64')}"></body></html>`));
        const scan = mk('Lab final scan.pdf', await sm.webContents.printToPDF({ pageSize: 'Letter' }));
        sm.destroy();
        // 录音 (英文) 和视频 (中文, .mov)
        const aiff = path.join(tmp, 'lecture.aiff');
        execFileSync('/usr/bin/say', ['-v', 'Samantha', '-o', aiff, 'Today we talk about mitochondria, the power plants of the cell. [[slnc 1200]] The quiz next Monday covers chapter five.']);
        const zhAiff = path.join(tmp, 'zh.aiff');
        execFileSync('/usr/bin/say', ['-v', 'Tingting', '-o', zhAiff, '这周的读书报告要写一千五百字，下周三交。']);
        const mov = path.join(tmp, '读书报告说明.mov');
        execFileSync('/usr/bin/avconvert', ['--preset', 'PresetPassthrough', '--source', zhAiff, '--output', mov], { stdio: 'ignore' });
        // 网页: 本机开个小网站 (文章 + 一个 PDF 链接)
        const handout = await (async () => {
          const m = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
          await m.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent('<html><body><h1>Tutoring Center</h1><p>The tutoring center in Baker Library is open Monday to Thursday from 4 pm to 8 pm. No appointment is needed for chemistry and biology.</p></body></html>'));
          const b = await m.webContents.printToPDF({});
          m.destroy();
          return b;
        })();
        const server = http.createServer((req, res) => {
          const at = req.url.split('?')[0];
          if (at === '/news/shuttle') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(ARTICLE); }
          else if (at === '/files/tutoring') { res.writeHead(200, { 'content-type': 'application/pdf' }); res.end(handout); }
          else { res.writeHead(404); res.end('no'); }
        });
        await new Promise(r => server.listen(0, '127.0.0.1', r));
        const base = `http://127.0.0.1:${server.address().port}`;

        await js(`document.querySelector('#back').click()`);
        await until(`document.querySelector('.card.new')`);
        await js(`document.querySelector('.card.new').click()`);
        await until(`!document.getElementById('modal').hidden`);
        await js(`(() => { const i = document.querySelector('#modal input'); i.value = '各种资料'; document.querySelector('#modal form').requestSubmit(); })()`);
        await until(`document.getElementById('title').textContent === '各种资料'`);
        const id3 = await js(`(async () => (await shutong.listNotebooks()).find(n => n.name === '各种资料').id)()`);

        // 点「添加」→「文件…」(选文件的框在检查时直接给)
        shotMenu.push('file');
        shotFiles.push(docx, pptx, xlsx, csv, txt, heic, scan, aiff, mov, path.join(tmp, 'notes.key'));
        await js(`document.getElementById('addBtn').click()`);
        check('选文件: 九份都放进来了 (不认识的不放)', await until(`document.querySelectorAll('#srcList li').length === 9`, 5000));
        // 网页链接: 先填个不是网址的
        shotMenu.push('link');
        await js(`document.getElementById('addBtn').click()`);
        await until(`!document.getElementById('modal').hidden && document.querySelector('#modal input')`);
        await js(`(() => { const i = document.querySelector('#modal input'); i.value = 'not a link'; i.dispatchEvent(new Event('input')); document.querySelector('#modal form').requestSubmit(); })()`);
        check('填的不是网址: 说一声、框还开着', await until(`document.querySelector('#modal .err') && document.querySelector('#modal .err').textContent === S.badLink`, 3000));
        await js(`(() => { const i = document.querySelector('#modal input'); i.value = ${JSON.stringify(base + '/news/shuttle?utm_source=x')}; i.dispatchEvent(new Event('input')); document.querySelector('#modal form').requestSubmit(); })()`);
        await until(`document.getElementById('modal').hidden`, 3000);
        await js(`shutong.addLink(${JSON.stringify(id3)}, ${JSON.stringify(base + '/files/tutoring')})`);
        const t0 = Date.now();
        const allDone = await until(`document.querySelectorAll('#srcList li').length === 11 && !document.querySelector('#srcList .state:not(.bad):not(.sum)')`, 300000);
        const srcs = nbOf(id3).sources;
        const by = k => srcs.find(s => s.kind === k);
        log('   资料:', JSON.stringify(srcs.map(s => [s.kind, s.name, s.status, s.why || s.error || '', s.chunks || 0])));
        check('十一份资料都处理完', allDone && srcs.every(s => s.status === 'ready'), `${((Date.now() - t0) / 1000).toFixed(0)} 秒`);
        const badges = await js(`[...document.querySelectorAll('#srcList .kind')].map(k => k.textContent).join(',')`);
        const badgeWant = await js(`['docx', 'pptx', 'xlsx', 'csv', 'txt', 'photo', 'pdf', 'media', 'video', 'web', 'pdf'].map(k => S.kinds[k]).join(',')`);
        check('资料前面的小标签', badges === badgeWant, badges);
        const web = srcs.find(s => s.kind === 'web');
        check('网页: 名字是文章标题、只拿了正文', web && /Shuttle changes this fall/.test(web.name) && !/Privacy policy|Most read/.test(await js(`shutong.sourceText(${JSON.stringify(id3)}, ${JSON.stringify(web && web.id)})`)), web && web.name);
        const pdfLink = srcs.filter(s => s.kind === 'pdf').find(s => s.name !== 'Lab final scan');
        check('PDF 链接: 下载下来当 PDF 放', pdfLink && pdfLink.status === 'ready', pdfLink && pdfLink.name);
        const scanSrc = srcs.find(s => s.name === 'Lab final scan');
        check('扫描版 PDF: 认了字', scanSrc && scanSrc.ocr >= 1 && scanSrc.status === 'ready', scanSrc && `认了 ${scanSrc.ocr} 页`);
        const media = by('media');
        const video = srcs.find(s => s.kind === 'media' && s.video);
        check('录音视频: 自己听出中文英文', media && media.lang === 'en' && video && video.lang === 'zh', `${media && media.lang} ${video && video.lang}`);
        check('视频不拷进笔记本, 只存声音', video && !video.from && fs.existsSync(path.join(defaultRoot, id3, 'sources', video.id + '.m4a')) && !fs.readdirSync(path.join(defaultRoot, id3, 'sources')).some(f => f.endsWith('.mov')));
        check('照片: 转成 JPEG 存着, 原来的 HEIC 不留', fs.existsSync(path.join(defaultRoot, id3, 'sources', by('photo').id + '.jpg')) && !fs.readdirSync(path.join(defaultRoot, id3, 'sources')).some(f => /heic$/i.test(f)));

        const chipOf = `[...document.querySelectorAll('.msg .a')].pop().querySelector('.chip')`;
        const askCheck = async (name, q, re) => {
          const rr = await askAndWait(q);
          const aa = await js(lastAnswer);
          check(name, rr.done && aa.chips > 0 && re.test(aa.text) && !aa.none, `${rr.secs} 秒: ${aa.text.replace(/\s+/g, ' ')} 划线: ${JSON.stringify(aa.flags)}`);
          return aa;
        };
        await askCheck('问 Word 里的: 实验报告哪天交', '化学实验报告什么时候交？', /周五|星期五|Friday/);
        await js(`${chipOf}.click()`);
        check('点出处: Word 的字标黄', await until(`!document.getElementById('viewer').hidden && /周五/.test((document.querySelector('#vBody .txt mark:not(.soft)') || document.querySelector('#vBody .txt mark') || {}).textContent || '')`, 5000));
        await askCheck('问 PPT 里的: 光合作用在哪', 'Where does photosynthesis take place?', /chloroplast/i);
        const sheet = await js(`shutong.sourceText(${JSON.stringify(id3)}, ${JSON.stringify(by('xlsx').id)})`);
        check('Excel: 每行带上列名、日期百分比照显示的样子', /Assignment: Lab Report \| Due: 2026-09-25 \| Weight: 10%/.test(sheet), sheet.replace(/\s+/g, ' ').slice(0, 200));
        await askCheck('问 Excel 里的: 实验报告哪天交', 'When is the lab report due?', /25/);
        await js(`${chipOf}.click()`);
        check('点出处: 表格那一行标黄', await until(`!document.getElementById('viewer').hidden && /Lab Report/.test((document.querySelector('#vBody .txt mark:not(.soft)') || {}).textContent || '')`, 5000));
        await askCheck('问 CSV 里的: 桌游之夜在哪', '桌游之夜在哪里？', /201/);
        await askCheck('问 GB18030 的纯文字: 图书馆哪天关门', '图书馆哪天关门？', /周日|星期日|星期天/);
        await askCheck('问网页里的: 校车多久一班', 'How often does the campus shuttle run on weekdays?', /20/);
        await js(`${chipOf}.click()`);
        check('点出处: 网页的字标黄、能打开原网页', await until(`!document.getElementById('viewer').hidden && document.querySelector('#vBody .txt mark') && !document.getElementById('vOpen').hidden`, 5000));
        await askCheck('问照片上的: 复习课什么时候', '期末复习课在什么时候？', /周四|星期四|Thursday/);
        await js(`${chipOf}.click()`);
        check('点出处: 照片上那几行标黄', await until(`!document.getElementById('viewer').hidden && document.querySelector('#vBody .pg.photo img') && document.querySelector('#vBody .pg.photo img').naturalWidth > 100 && document.querySelector('#vBody .pg.photo .hl')`, 8000));
        await cap('18-照片标黄');
        await askCheck('问扫描件上的: 实验期末在哪', 'Where will the lab final be held?', /108/);
        await js(`${chipOf}.click()`);
        check('点出处: 扫描件那页标黄', await until(`!document.getElementById('viewer').hidden && document.querySelector('#vBody .pg[data-drawn] .hl')`, 30000));
        await cap('19-扫描件标黄');
        await askCheck('问录音里的: 下周一小测验考什么', "What does next Monday's quiz cover?", /five|5/i);
        await js(`${chipOf}.click()`);
        check('点出处: 听写的字标黄, 声音跳到那句', await until(`!document.getElementById('viewer').hidden && document.querySelector('#vBody .player audio') && document.querySelector('#vBody .txt mark') && document.querySelector('#vBody audio').currentTime > 1`, 8000),
          `从第 ${await js(`(document.querySelector('#vBody audio') || {}).currentTime`)} 秒`);
        const playable = await until(`document.querySelector('#vBody audio').readyState >= 1 && document.querySelector('#vBody audio').duration > 5`, 8000);
        check('声音能放 (拿得到长度)', playable, `${await js(`(document.querySelector('#vBody audio') || {}).duration`)} 秒`);
        await cap('20-录音');
        await askCheck('问视频里的: 读书报告写多少字', '读书报告要写多少字？', /1500|1,500|一千五百|1 500/);
        // 处理到一半删掉
        await js(`shutong.addFiles(${JSON.stringify(id3)}, [${JSON.stringify(aiff)}])`);
        await until(`document.querySelectorAll('#srcList li').length === 12`, 3000);
        const late = nbOf(id3).sources[11];
        await js(`shutong.deleteSource(${JSON.stringify(id3)}, ${JSON.stringify(late.id)})`);
        await sleep(1500);
        check('处理到一半删掉: 停下、没留文件', !nbOf(id3).sources.some(s => s.id === late.id) && !fs.readdirSync(path.join(defaultRoot, id3, 'sources')).some(f => f.startsWith(late.id)));
        await js(`document.getElementById('vBack').click()`);
        server.close();

        // 清除对话: 存成的笔记留着
        await js(`[...document.querySelectorAll('.msg .save')].pop().click()`);
        await until(`(async () => (await shutong.openNotebook(${JSON.stringify(id3)})).notes.length === 1)()`, 3000);
        check('对话多了有「清除」', await js(`!document.getElementById('clearBtn').hidden && document.getElementById('clearBtn').textContent === S.clearChat`));
        await js(`document.getElementById('clearBtn').click()`);
        check('点「清除」: 对话没了, 存成的笔记还在, 按钮藏起来', await until(`!document.querySelector('#msgs .msg') && document.getElementById('clearBtn').hidden`, 3000) && nbOf(id3).chat.length === 0 && nbOf(id3).notes.length === 1);
        await cap('21-清除对话后');
      }

      // ---------- 两封录取信 (用户发现的: 简报把一份资料说的事说成两份都这样) ----------
      {
        await js(`document.querySelector('#back').click()`);
        await until(`document.querySelector('.card.new')`);
        await js(`document.querySelector('.card.new').click()`);
        await until(`!document.getElementById('modal').hidden`);
        await js(`(() => { const i = document.querySelector('#modal input'); i.value = '两封录取信'; document.querySelector('#modal form').requestSubmit(); })()`);
        await until(`document.getElementById('title').textContent === '两封录取信'`);
        const id4 = await js(`(async () => (await shutong.listNotebooks()).find(n => n.name === '两封录取信').id)()`);
        await js(`shutong.addText(${JSON.stringify(id4)}, 'Lakeview offer', ${JSON.stringify('Dear Alex Rivera,\n\nCongratulations! You have been admitted to Lakeview University, College of Arts and Sciences, for the Fall 2027 semester. Your intended major is Biology.\n\nOur review shows that you did not complete the high school world language requirement. You must complete two semesters of a world language before the start of your second year. Because your English proficiency scores did not meet our standard, you are required to take ESL 101 and ESL 102 during your first year.\n\nTo accept this offer, pay the $300 enrollment fee by May 3, 2027 through the admissions portal.')})`);
        await js(`shutong.addText(${JSON.stringify(id4)}, 'Northfield admission', ${JSON.stringify('Dear Alex Rivera,\n\nWe are pleased to offer you admission to Northfield State University, College of Natural Sciences, for Fall 2027. You have been classified as a Non-Resident for tuition purposes.\n\nPlease accept your offer by May 1, 2027. International students must submit financial documents to receive an I-20 for the F-1 visa. Housing applications open on February 15, 2027.')})`);
        await until(`document.querySelectorAll('#srcList li').length === 2 && !document.querySelector('#srcList .state:not(.sum)')`, 120000);
        shotMenu.push('brief');
        await js(`document.querySelector('#tools .tool[data-kind=report]').click()`);
        const t0b = Date.now();
        await until(`document.querySelector('#outs .out.making')`, 5000);
        const briefOk = await until(`(async () => (await shutong.openNotebook(${JSON.stringify(id4)})).studio.length === 1)()`, 300000);
        await js(`document.querySelector('#outs .out[data-kind=report]').click()`);
        await until(`document.querySelector('#stBody .doc:not(.wait)')`, 3000);
        const brief = await js(`(() => { const d = document.querySelector('#stBody .doc'); return { text: d.innerText, said: [...d.querySelectorAll('p > span, li > span')].map(s => s.textContent), flags: [...d.querySelectorAll('.flag')].map(f => f.textContent), chips: d.querySelectorAll('.chip').length }; })()`);
        log('   简报:', brief.text.replace(/\s+/g, ' ').slice(0, 900));
        const both = brief.said.filter(s => /两份|两所|两封|两校|二者|都|均|both|all/i.test(s) && /语言|ESL|英语|language/i.test(s) && !/Lakeview[^，,；;]*(?:而|while|but|whereas)/i.test(s));
        check('简报: 没把一封信的要求说成两封都有', briefOk && !both.length, `${((Date.now() - t0b) / 1000).toFixed(0)} 秒; ${JSON.stringify(both)}`);
        check('简报: 句子都带出处、没划线', briefOk && brief.chips >= 4 && brief.flags.length === 0, `出处 ${brief.chips} 个; 划线 ${JSON.stringify(brief.flags)}`);
        await cap('22-两封录取信简报');
        await js(`document.getElementById('stBack').click()`);

        // ---------- 摘要 ----------
        const sumsDone = await until(`(async () => (await shutong.openNotebook(${JSON.stringify(id4)})).sources.every(s => s.sum === 'done'))()`, 300000);
        check('两封信都在后台写好了摘要', sumsDone);
        await until(`!document.querySelector('#srcList .state')`, 5000);
        await js(`document.querySelector('#srcList li .meta').click()`);
        const sumShown = await until(`!document.getElementById('vSum').hidden && !document.getElementById('vSum').classList.contains('closed') && document.querySelectorAll('#vSum .sumBody .chip').length > 0`, 8000);
        const sumText = await js(`document.querySelector('#vSum .sumBody') ? document.querySelector('#vSum .sumBody').innerText : ''`);
        check('从列表打开资料: 上面有摘要、句子带出处', sumShown && /Lakeview|ESL|300/.test(sumText), sumText.replace(/\s+/g, ' ').slice(0, 300));
        await cap('23-资料摘要');
        await js(`document.querySelector('#vSum .sumBody .chip').click()`);
        check('点摘要里的出处: 原文标黄、摘要还开着', await until(`document.querySelector('#vBody .txt mark') && !document.getElementById('vSum').hidden && !document.getElementById('vSum').classList.contains('closed')`, 8000));
        await js(`document.querySelector('#vSum .sumHead').click()`);
        check('摘要能收起来', await js(`document.getElementById('vSum').classList.contains('closed') && getComputedStyle(document.querySelector('#vSum .sumBody')).display === 'none'`));
        await js(`document.getElementById('vBack').click()`);
        const ov = await askAndWait('这两封信分别讲了什么？');
        const ovMsg = nbOf(id4).chat[nbOf(id4).chat.length - 1];
        const ova = await js(lastAnswer);
        check('问「分别讲了什么」: 用上了摘要、两封都讲到', ov.done && ovMsg.refs.some(r => r.s) && /Lakeview/.test(ova.text) && /Northfield/.test(ova.text), `${ov.secs} 秒: ${ova.text.replace(/\s+/g, ' ').slice(0, 300)}`);

        // ---------- 勾选 ----------
        const boxes = `[...document.querySelectorAll('#srcList li input.pick')]`;
        const northId = nbOf(id4).sources[1].id;
        await js(`${boxes}[1].click()`);
        await sleep(400);
        check('不勾一份: 全选变成半勾、记下来了', await js(`document.querySelector('#allPick input').indeterminate`) && (nbOf(id4).off || []).includes(northId));
        const nf = await askAndWait('Northfield 要求什么时候以前接受录取？');
        const nfMsg = nbOf(id4).chat[nbOf(id4).chat.length - 1];
        check('不勾的资料不拿来回答', nf.done && nfMsg.refs.length > 0 && nfMsg.refs.every(r => r.sid !== northId), `${nf.secs} 秒: ${nfMsg.a.replace(/\s+/g, ' ').slice(0, 200)}`);
        await js(`document.querySelector('#allPick input').click()`);
        await sleep(400);
        check('点全选: 都勾上', !(nbOf(id4).off || []).length && await js(`${boxes}.every(b => b.checked)`));
        await js(`document.querySelector('#allPick input').click()`);
        await sleep(400);
        check('全不勾: 问不了、生成不了', (nbOf(id4).off || []).length === 2 && await js(`document.getElementById('q').placeholder === S.pickFirst && document.getElementById('send').disabled && [...document.querySelectorAll('#tools .tool')].every(b => b.disabled)`));
        await cap('24-全不勾');
        await js(`document.querySelector('#allPick input').click()`);
        await sleep(400);
      }

      // ---------- 设置 ----------
      const settingsFile = path.join(app.getPath('userData'), 'settings.json');
      const saved = () => JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
      const flagsNow = `document.querySelectorAll('.msg .flag').length`;
      // 放一条有波浪线的回答进去, 重新打开这本
      nbOf(id2).chat.push({ id: '0123456789', q: '测试波浪线', a: '这句没有出处。', at: Date.now(), refs: [],
        parsed: { notFound: false, blocks: [{ kind: 'p', mark: '', items: [{ text: '这句没有出处。', cites: [], flag: 'nocite' }] }] } });
      await js(`document.getElementById('back').click()`);
      await until(`document.querySelector('.card[data-id="${id2}"]')`);
      await js(`document.querySelector('.card[data-id="${id2}"]').click()`);
      await until(`document.getElementById('title').textContent === 'BIO 101' && ${flagsNow} > 0`, 5000);

      await js(`document.getElementById('gear').click()`);
      check('点齿轮打开设置', await until(`!document.getElementById('settings').hidden && document.getElementById('title').textContent === S.settings && document.getElementById('book').hidden`, 5000));
      await until(`[...document.getElementById('sModel').options].length > 0`, 5000);
      await sleep(2500); // 等问完 Ollama 装了哪些模型
      const models = await js(`[...document.getElementById('sModel').options].map(o => o.value)`);
      check('模型单子: 有千问、没有找段落用的', models.includes('qwen3.5:9b') && !models.some(m => /embed/.test(m)), JSON.stringify(models));
      await cap('9-设置');

      // 波浪线关掉
      await js(`document.getElementById('sFlags').click()`);
      await until(`!document.getElementById('sFlags').checked`, 2000);
      await sleep(300);
      await js(`document.getElementById('back').click()`);
      await until(`!document.getElementById('book').hidden`, 5000);
      check('关掉波浪线: 回答里不划了、存下来了', await js(flagsNow) === 0 && saved().flags === false, `划线 ${await js(flagsNow)} 处`);
      await js(`document.getElementById('gear').click()`);
      await until(`!document.getElementById('settings').hidden`);
      await js(`document.getElementById('sFlags').click()`);
      await sleep(300);
      await js(`document.getElementById('back').click()`);
      await until(`!document.getElementById('book').hidden`, 5000);
      check('打开波浪线: 又划了', await js(flagsNow) > 0 && saved().flags === true);

      // 深色浅色
      await js(`document.getElementById('gear').click()`);
      await until(`!document.getElementById('settings').hidden`);
      const setSel = (sel, v) => js(`(() => { const s = document.getElementById('${sel}'); s.value = '${v}'; s.dispatchEvent(new Event('change')); })()`);
      await setSel('sTheme', 'dark');
      check('换成深色', await until(`matchMedia('(prefers-color-scheme: dark)').matches`, 3000));
      await cap('10-设置深色');
      await setSel('sTheme', 'light');
      check('换成浅色', await until(`!matchMedia('(prefers-color-scheme: dark)').matches`, 3000) && saved().theme === 'light');
      await cap('11-设置浅色');
      await setSel('sTheme', 'system');
      await sleep(300);

      // 界面语言: 换了重新载入, 还停在设置
      await js(`window.__old = 1`); // 换语言会重新载入: 等新页面
      await setSel('sLang', 'en');
      check('界面换英文', await until(`!window.__old && !document.getElementById('settings').hidden && document.getElementById('title').textContent === 'Settings' && S.appName === 'Shutong'`, 10000));
      await cap('12-设置英文');
      await js(`document.getElementById('back').click()`);
      check('从设置回到原来的笔记本', await until(`!document.getElementById('book').hidden && document.getElementById('title').textContent === 'BIO 101' && document.getElementById('q').placeholder === 'Ask your sources'`, 5000));
      await js(`document.getElementById('gear').click()`);
      await until(`!document.getElementById('settings').hidden`);
      await js(`window.__old = 1`);
      await setSel('sLang', 'zh');
      check('界面换中文', await until(`!window.__old && document.getElementById('title').textContent === '设置' && S.appName === '书童'`, 10000));
      await js(`window.__old = 1`);
      await setSel('sLang', 'system');
      await until(`!window.__old && !document.getElementById('settings').hidden && document.getElementById('sLang') && document.getElementById('sLang').value === 'system'`, 10000);

      // 资料位置: 搬到别的文件夹
      const drive = path.join(tmp, 'drive');
      fs.mkdirSync(drive);
      shotDirs.push(drive);
      await js(`document.getElementById('sDirBtn').click()`);
      await until(`!document.getElementById('sDirReset').hidden`, 30000);
      const newRoot = path.join(drive, fs.readdirSync(drive)[0] || '');
      const nbDirs = d => fs.existsSync(d) ? fs.readdirSync(d).filter(n => /^[0-9a-f]{10}$/.test(n)).length : -1;
      check('资料搬到新文件夹', nbDirs(newRoot) === 4 && nbDirs(defaultRoot) === 0 && saved().dataDir === newRoot,
        `${newRoot}: ${nbDirs(newRoot)} 本, 原来的地方 ${nbDirs(defaultRoot)} 本; 页面上 ${await js(`document.getElementById('sDir').textContent`)}`);
      await js(`document.getElementById('back').click()`);
      check('搬完回首页: 四本都在', await until(`!document.getElementById('home').hidden && document.querySelectorAll('.card[data-id]').length === 4`, 5000));
      await js(`document.querySelector('.card[data-id="${id2}"]').click()`);
      await until(`document.getElementById('title').textContent === 'BIO 101'`);
      r = await askAndWait('期末考试是哪天？');
      a = await js(lastAnswer);
      check('搬家以后照样能问 (上一轮是英文, 中文问照样中文答)', r.done && a.chips > 0 && /12\s*月\s*9/.test(a.text), `${r.secs} 秒: ${a.text.replace(/\s+/g, ' ')}`);

      // 硬盘拔了
      fs.renameSync(drive, drive + '-gone');
      await js(`document.getElementById('back').click()`);
      check('资料文件夹找不到: 首页说一声、不能新建', await until(`!document.getElementById('homeMsg').hidden && !document.querySelector('.card.new')`, 5000) && !fs.existsSync(drive),
        await js(`document.getElementById('homeMsg').textContent`));
      await cap('13-找不到资料文件夹');
      fs.renameSync(drive + '-gone', drive);
      await js(`document.getElementById('gear').click()`);
      await until(`!document.getElementById('settings').hidden`);
      await js(`document.getElementById('back').click()`);
      check('插回来: 又都在了', await until(`document.getElementById('homeMsg').hidden && document.querySelectorAll('.card[data-id]').length === 4`, 5000));

      // 恢复默认
      await js(`document.getElementById('gear').click()`);
      await until(`!document.getElementById('settings').hidden`);
      await js(`document.getElementById('sDirReset').click()`);
      await until(`document.getElementById('sDirReset').hidden`, 30000);
      check('恢复默认: 搬回来了', nbDirs(defaultRoot) === 4 && nbDirs(newRoot) === 0 && saved().dataDir === null);
      await js(`document.getElementById('back').click()`);
      await until(`document.querySelectorAll('.card[data-id]').length === 4`, 5000);

      const bad = results.filter(x => !x).length;
      log(bad ? `错了 ${bad} 项 (共 ${results.length} 项)` : `全部对 (${results.length} 项)`);
    } catch (e) {
      log('错! 检查程序出错', e && e.stack || e);
    }
    app.exit(0);
  });
};
