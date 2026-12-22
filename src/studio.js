// Studio: 从整本笔记本的资料生成东西 (报告、思维导图)。
// 资料多的时候不能全塞给千问 (一次只看得下 8192 个词元), 就挑「有代表性」的几段:
// 按意思把段落分成几堆 (k-means), 每堆挑最中间那段, 再按原来的先后排好。

'use strict';

const { HAN } = require('./search');
const { stripCites, passageHead } = require('./answer');

// 大约多少词元 (千问: 一个汉字不到一个, 一个英文词一个多)
function estTokens(text) {
  const han = (String(text).match(new RegExp(HAN.source, 'g')) || []).length;
  const words = (String(text).replace(new RegExp(HAN.source, 'g'), ' ').match(/[A-Za-z0-9]+/g) || []).length;
  return Math.ceil(han * 0.9 + words * 1.4 + 8);
}

// idx: { chunks: [{ sid, i, text, page }], vecs (已归一化), dim }; order: 资料编号的先后
// 返回挑中的段落在 idx.chunks 里的位置, 按原来先后排
function pickPassages(idx, budget = 4600, order = []) {
  const n = idx.chunks.length;
  const pos = k => {
    const c = idx.chunks[k];
    const s = order.indexOf(c.sid);
    return (s < 0 ? 1e6 : s) * 1e6 + (c.i != null ? c.i : c.a || 0);
  };
  const byOrder = ks => ks.sort((a, b) => pos(a) - pos(b));
  const cost = idx.chunks.map(c => estTokens(c.text));
  const total = cost.reduce((a, b) => a + b, 0);
  if (total <= budget) return byOrder([...Array(n).keys()]);

  const avg = total / n;
  const k = Math.max(2, Math.min(n, Math.round(budget / avg)));
  const { dim, vecs } = idx;
  const dot = (a, b) => {
    let s = 0;
    const oa = a * dim;
    const ob = b * dim;
    for (let j = 0; j < dim; j++) s += vecs[oa + j] * vecs[ob + j];
    return s;
  };
  // 先挑 k 个彼此最不像的当中心 (从第一段开始, 每次挑离已有中心最远的; 不用随机, 每次结果一样)
  const centers = [0];
  const near = new Float64Array(n).fill(-Infinity);
  while (centers.length < k) {
    const c = centers[centers.length - 1];
    let far = -1;
    let farSim = Infinity;
    for (let x = 0; x < n; x++) {
      near[x] = Math.max(near[x], dot(x, c));
      if (near[x] < farSim) { farSim = near[x]; far = x; }
    }
    if (far < 0 || centers.includes(far)) break;
    centers.push(far);
  }
  // 再按 k-means 调几轮
  let cent = centers.map(c => Float64Array.from(vecs.subarray(c * dim, (c + 1) * dim)));
  let assign = new Int32Array(n);
  for (let round = 0; round < 8; round++) {
    for (let x = 0; x < n; x++) {
      let best = 0;
      let bestSim = -Infinity;
      for (let c = 0; c < cent.length; c++) {
        let s = 0;
        const o = x * dim;
        for (let j = 0; j < dim; j++) s += vecs[o + j] * cent[c][j];
        if (s > bestSim) { bestSim = s; best = c; }
      }
      assign[x] = best;
    }
    const next = cent.map(() => new Float64Array(dim));
    const count = new Int32Array(cent.length);
    for (let x = 0; x < n; x++) {
      count[assign[x]]++;
      const o = x * dim;
      for (let j = 0; j < dim; j++) next[assign[x]][j] += vecs[o + j];
    }
    // 中心要缩回长度 1 (只加起来的话, 大的堆越来越「重」, 最后所有段都分到一堆里)
    cent = next.map((v, c) => {
      if (!count[c]) return cent[c];
      let s = 0;
      for (let j = 0; j < dim; j++) s += v[j] * v[j];
      s = Math.sqrt(s) || 1;
      for (let j = 0; j < dim; j++) v[j] /= s;
      return v;
    });
  }
  // 每堆挑离中心最近的那段; 大的堆先放, 放到装不下为止
  const groups = cent.map(() => []);
  for (let x = 0; x < n; x++) groups[assign[x]].push(x);
  const picks = [];
  groups.forEach((g, c) => {
    if (!g.length) return;
    let best = g[0];
    let bestSim = -Infinity;
    for (const x of g) {
      let s = 0;
      const o = x * dim;
      for (let j = 0; j < dim; j++) s += vecs[o + j] * cent[c][j];
      if (s > bestSim) { bestSim = s; best = x; }
    }
    picks.push({ x: best, size: g.length });
  });
  picks.sort((a, b) => b.size - a.size || pos(a.x) - pos(b.x));
  const out = [];
  let used = 0;
  for (const p of picks) {
    if (used + cost[p.x] > budget && out.length) continue;
    out.push(p.x);
    used += cost[p.x];
  }
  return byOrder(out);
}

// ---------- 报告 ----------

const RULES = {
  zh: `你是「书童」，只根据用户给的编号资料写东西。
规则：
1. 只用编号资料里明明白白写着的内容。不用你自己知道的知识，不推测，不补充资料里没有的东西。
2. 每句话末尾都标出处，写成 [编号]，比如 [2]；一句话用到几段资料就写 [1][3]。开头的概括、每一条要点都要标；标题不用标。
3. 只有一份资料说的事，不要说成几份资料都这样。
4. 数字、日期、时间、金额、百分比、人名、地名都照资料原样写，不要换算、不要改；资料是英文的，先用中文写，再在后面括号里附上英文原文，比如「10 月 14 日（October 14）」，不要只写英文。
5. 全部用中文写，自测题的答案也用中文。直接开始，不要开场白，不要客套话。
6. 用 Markdown：第一行是「# 标题」，小标题用「## 」，列表用「- 」。`,
  en: `You are "Shutong". Write using only the numbered sources the user gives.
Rules:
1. Use only what the numbered sources clearly say. Do not use your own knowledge, do not guess, do not add anything the sources do not say.
2. End every sentence with its source as [number], for example [2]; if a sentence uses several sources, write [1][3]. This includes the opening overview and every key point; headings need no source.
3. Do not say several sources say something when only one of them does.
4. Write numbers, dates, times, amounts and names exactly as the sources do; do not convert or change them.
5. Write in English. Start directly, with no preamble.
6. Use Markdown: the first line is "# Title", subheadings use "## ", lists use "- ".`,
};

const TASKS = {
  summary: {
    zh: '写一份总结：先用两三句话说这些资料整体讲什么，再分几个小标题，把主要内容一段一段讲清楚。',
    en: 'Write a summary: first say in two or three sentences what the sources are about as a whole, then use a few subheadings to explain the main content section by section.',
  },
  guide: {
    zh: '写一份学习指南，分三部分：「## 重点」列出最重要的概念和内容，每条一两句解释；「## 自测题」出 5 道简答题，每道题单独一行、用问号结尾，下一行写「答：」和答案；「## 名词解释」列出资料里的重要名词，每个一句解释。',
    en: 'Write a study guide in three parts: "## Key points" lists the most important ideas, each explained in a sentence or two; "## Self-test" gives 5 short-answer questions, each on its own line ending with a question mark, with the next line starting "Answer:" and giving the answer; "## Glossary" lists the important terms in the sources, each explained in one sentence.',
  },
  brief: {
    zh: '写一份简报，给没时间读全部资料的人看，分三部分：「## 主要内容」用三四句话概括；「## 要点」列出最重要的几条；「## 重要的数字和日期」列出资料里重要的数字、日期、期限。',
    en: 'Write a briefing for someone with no time to read all the sources, in three parts: "## Overview" sums up in three or four sentences; "## Key points" lists the most important points; "## Key numbers and dates" lists the important numbers, dates and deadlines in the sources.',
  },
};

const head = passageHead;

function reportMessages(type, passages, lang) {
  const body = passages.map((p, i) => head(i + 1, p, lang) + '\n' + p.text.trim()).join('\n\n');
  const label = lang === 'zh' ? ['资料：', '任务：'] : ['Sources:', 'Task:'];
  return [
    { role: 'system', content: RULES[lang] },
    { role: 'user', content: `${label[0]}\n\n${body}\n\n${label[1]}${TASKS[type][lang]}` },
  ];
}

// 第一行「# 标题」拿出来当标题
function splitTitle(text) {
  const lines = String(text || '').split('\n');
  const k = lines.findIndex(l => l.trim());
  if (k >= 0) {
    const m = lines[k].match(/^\s*#\s+(.+)$/);
    if (m) {
      const title = stripCites(m[1]).replace(/\*\*/g, '').trim();
      if (title) return { title, body: lines.slice(k + 1).join('\n').trim() };
    }
  }
  return { title: '', body: String(text || '').trim() };
}

// ---------- 幻灯片 ----------
// 千问照报告的规矩写 (每句标出处、写完核对), 格式是「# 标题」+ 每页「## 页标题」和下面的「- 」

const SLIDE_TASKS = {
  points: {
    zh: '做一套幻灯片，给上台讲的人用，一共 6 到 10 页。每页先写「## 页标题」（不超过 14 个字），下面写 3 到 5 条「- 」要点；每条要点是简短的一句话，不超过 25 个字，末尾标出处。第一页概括这些资料讲什么，最后一页写总结。不要写「第几页」，不要写讲稿。',
    en: 'Make a slide deck for someone presenting it, 6 to 10 slides in all. Each slide starts with "## Slide title" (at most 7 words), followed by 3 to 5 "- " points; each point is one short sentence of at most 15 words, ending with its source. The first slide gives an overview of what the sources cover, the last one sums up. Do not write slide numbers or speaker notes.',
  },
  detail: {
    zh: '做一套幻灯片，给没人讲解、自己读的人看，一共 5 到 8 页。每页先写「## 页标题」（不超过 14 个字），下面写 2 到 4 条「- 」；每条是完整的一两句话，把这页的内容讲清楚，末尾标出处；每条都用「- 」开头，不要写成一大段。第一页概括这些资料讲什么，最后一页写总结。不要写「第几页」。',
    en: 'Make a slide deck meant to be read without a presenter, 5 to 8 slides in all. Each slide starts with "## Slide title" (at most 7 words), followed by 2 to 4 "- " points; each point is one or two complete sentences that explain the slide clearly, ending with its source; start every point with "- " instead of writing a paragraph. The first slide gives an overview of what the sources cover, the last one sums up. Do not write slide numbers.',
  },
};

function slidesMessages(type, passages, lang) {
  const body = passages.map((p, i) => head(i + 1, p, lang) + '\n' + p.text.trim()).join('\n\n');
  const label = lang === 'zh' ? ['资料：', '任务：'] : ['Sources:', 'Task:'];
  return [
    { role: 'system', content: RULES[lang] },
    { role: 'user', content: `${label[0]}\n\n${body}\n\n${label[1]}${SLIDE_TASKS[type][lang]}` },
  ];
}

// 核对过的大纲 (parseAnswer 的 blocks) → 每页 { t: 页标题, blocks }; 没有内容的页不要
function toSlides(parsed) {
  const slides = [];
  let cur = null;
  for (const b of parsed.blocks) {
    if (b.kind === 'h') {
      const t = stripCites(b.items.map(x => x.text).join('')).replace(/\*\*/g, '').replace(/^\s*(?:第\s*\d+\s*页|slide\s*\d+)\s*[：:.\-—]*\s*/i, '').trim();
      cur = { t, blocks: [] };
      slides.push(cur);
    } else {
      if (!cur) { cur = { t: '', blocks: [] }; slides.push(cur); }
      cur.blocks.push(b);
    }
  }
  return slides.filter(s => s.blocks.some(b => b.items.some(x => x.text.trim())));
}

// ---------- 思维导图 ----------

const MAP_TASK = {
  zh: `把上面资料的内容整理成思维导图的大纲。
格式：第一行是「# 中心主题」；下面每一项一行，用「- 」开头，下一层比上一层多缩进两个空格。
要求：4 到 7 个主要分支，每个分支下面 2 到 5 个小分支，最多三层；每一项是简短的词语（不超过 12 个字），不要写成句子，不要标出处；只用资料里有的内容。用中文写；数字、日期用阿拉伯数字（比如「10 月 14 日」「35%」）；只有英文的人名照原文写（比如「Dr. Maya Ellison」），别的内容都翻成中文。只输出大纲，不要别的话。`,
  en: `Turn the content of the sources above into a mind map outline.
Format: the first line is "# Central topic"; every item below is on its own line starting with "- ", and each deeper level is indented two more spaces.
Requirements: 4 to 7 main branches, each with 2 to 5 sub-branches, at most three levels; every item is a short phrase (at most 6 words), not a sentence, with no source numbers; use only what the sources contain. Keep numbers, dates and names exactly as the sources write them. Write in English. Output only the outline, nothing else.`,
};

function mapMessages(passages, lang) {
  const body = passages.map((p, i) => head(i + 1, p, lang) + '\n' + p.text.trim()).join('\n\n');
  const sys = lang === 'zh' ? '你是「书童」，只根据用户给的资料整理要点。' : 'You are "Shutong". You organize the key points of the sources the user gives, using only those sources.';
  return [
    { role: 'system', content: sys },
    { role: 'user', content: `${lang === 'zh' ? '资料：' : 'Sources:'}\n\n${body}\n\n${MAP_TASK[lang]}` },
  ];
}

// 大纲变成一棵树: { t, c: [...] }; 认不出来返回 null
function parseOutline(text, fallbackRoot = '') {
  const clean = s => stripCites(s).replace(/\*\*|__|`/g, '').replace(/[：:]\s*$/, '').trim();
  let root = null;
  const stack = []; // [{ indent, node }]
  for (const raw of String(text || '').replace(/\t/g, '    ').split('\n')) {
    if (!raw.trim() || /^\s*```/.test(raw)) continue;
    let m;
    if (!root && (m = raw.match(/^\s*#{1,3}\s+(.+)$/))) { root = { t: clean(m[1]), c: [] }; continue; }
    m = raw.match(/^(\s*)(?:[-*•+]|\d+[.)、])\s+(.+)$/);
    if (!m) {
      // 「## 分支」这种小标题也当第一层
      const h = raw.match(/^\s*#{2,6}\s+(.+)$/);
      if (!h) continue;
      m = [raw, '', h[1]];
    }
    const t = clean(m[2]);
    if (!t) continue;
    if (!root) root = { t: fallbackRoot || '', c: [] };
    const indent = m[1].length;
    while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop();
    if (stack.length >= 3) continue; // 最多三层
    const node = { t: t.length > 60 ? t.slice(0, 60) + '…' : t, c: [] };
    (stack.length ? stack[stack.length - 1].node : root).c.push(node);
    stack.push({ indent, node });
  }
  if (!root || !root.c.length) return null;
  if (!root.t) root.t = fallbackRoot || '';
  const prune = n => { if (!n.c.length) delete n.c; else n.c.forEach(prune); return n; };
  return prune(root);
}

function countNodes(n) {
  return 1 + (n.c || []).reduce((a, x) => a + countNodes(x), 0);
}

module.exports = { estTokens, pickPassages, reportMessages, splitTitle, mapMessages, parseOutline, countNodes, TASKS, SLIDE_TASKS, slidesMessages, toSlides };
