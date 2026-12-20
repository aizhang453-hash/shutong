// 摘要: 资料放进去以后在后台写好, 资料多的时候提问、报告、思维导图都能用上。
// 一份资料分好几层: 第一层把原文一批一批 (每批大约 4500 词元) 交给千问, 每批写几句;
// 上一层的句子再一批一批往上合, 合到只剩一批, 那一批写的就是整份资料的摘要。
// 每一句都记着依据的是原文哪几段 (段的编号), 写完一批就核对一批 (对照它看到的那些东西)。

'use strict';

const { estTokens } = require('./studio');

const SUM_SYS = {
  zh: `你是「书童」，只根据给的编号资料写摘要。
规则：
1. 只用资料里明明白白写着的内容，不用你自己知道的知识，不推测。
2. 每句一行，用「- 」开头；每句末尾标上依据的资料编号，写成 [编号]，比如 [2]，用到几段就写 [1][3]。
3. 数字、日期、金额、百分比、人名、地名照资料原样写；资料是英文的，先用中文写，再在后面括号里附上英文原文，比如「10 月 14 日（October 14）」。
4. 参考文献、引用列表、外部链接、目录、版权声明这类不算内容，不用写；资料里只有这些时，只写一行「无」。
5. 用中文写。不要标题，不要开场白，只写摘要的句子。`,
  en: `You are "Shutong". You write summaries using only the numbered sources given.
Rules:
1. Use only what the sources clearly say. Do not use your own knowledge, do not guess.
2. One sentence per line, starting with "- "; end every sentence with the sources it is based on, as [number], for example [2], or [1][3] for several.
3. Write numbers, dates, amounts and names exactly as the sources do.
4. Reference lists, citations, external links, tables of contents and copyright notices are not content; leave them out. If the sources contain only such things, write only "None".
5. Write in English. No title, no preamble, only the summary sentences.`,
};

// 一批写几句: 看得越多写得越多 (整份资料的摘要多写几句)
function howMany(tokens, whole) {
  const hi = Math.max(whole ? 3 : 2, Math.min(whole ? 8 : 6, Math.round(tokens / 100)));
  return [Math.max(1, Math.ceil(hi / 2)), hi];
}

// items: [{ text, page, part }] 给千问看的东西 (原文的段, 或者下一层的句子); 编号从 1 开始
// 往上合的时候 (下一层的句子) 带 part: 第几部分, 按部分分开写, 要求每部分都讲到 (不然只讲开头)
function sumMessages(items, { name, lang, whole }) {
  const zh = lang === 'zh';
  const merge = items.some(x => x.part != null);
  let part = null;
  let parts = 0;
  const body = items.map((x, k) => {
    let head = '';
    if (merge && x.part !== part) {
      part = x.part;
      parts++;
      head = (zh ? `（第 ${parts} 部分）` : `(Part ${parts})`) + '\n';
    }
    if (merge) return head + `[${k + 1}] ` + String(x.text).trim();
    const h = x.page ? (zh ? `[${k + 1}] 第 ${x.page} 页` : `[${k + 1}] page ${x.page}`) : `[${k + 1}]`;
    return h + '\n' + String(x.text).trim();
  }).join(merge ? '\n' : '\n\n').replace(/\n(（第|\(Part)/g, '\n\n$1');
  const tokens = items.reduce((n, x) => n + estTokens(x.text), 0);
  let [lo, hi] = howMany(tokens, whole);
  if (merge) { lo = Math.max(lo, Math.min(parts, 8)); hi = Math.max(hi, Math.min(parts + 2, 10)); }
  const what = zh ? (whole ? `《${name}》` : `《${name}》的一部分`) : (whole ? `"${name}"` : `part of "${name}"`);
  let task;
  if (merge) {
    task = zh
      ? `上面是${what}从头到尾分成 ${parts} 部分的摘要。把它们合成一份摘要，用 ${lo} 到 ${hi} 句话；每一部分的主要内容都要讲到，不要只讲开头。`
      : `Above are summaries of ${what}, from start to end, in ${parts} parts. Combine them into one summary of ${lo} to ${hi} sentences; cover the main content of every part, not just the beginning.`;
  } else {
    task = zh
      ? `上面是${what}。用 ${lo} 到 ${hi} 句话概括它讲了什么，挑最重要的内容。`
      : `Above is ${what}. Sum up what it says in ${lo} to ${hi} sentences, picking the most important points.`;
  }
  return [
    { role: 'system', content: SUM_SYS[lang] },
    { role: 'user', content: `${zh ? '资料：' : 'Sources:'}\n\n${body}\n\n${task}` },
  ];
}

// 按先后把东西分成一批一批, 每批不超过 budget 词元 (一个东西太大也自己成一批)
function groups(costs, budget) {
  const out = [];
  let a = 0;
  let used = 0;
  costs.forEach((c, k) => {
    if (k > a && used + c > budget) { out.push([a, k - 1]); a = k; used = 0; }
    used += c;
  });
  if (costs.length) out.push([a, costs.length - 1]);
  return out;
}

// 参考文献、引用列表那种段 (满是年份、doi、et al.): 写摘要时跳过 (提问时照样找得到)
const REF_RE = /\bdoi\b|\bISBN\b|\bPMID\b|\bISSN\b|\bRetrieved\b|\bArchived\b|\barXiv\b|\bet al\.|\bpp?\.\s*\d|\((?:19|20)\d{2}[a-z]?\)|\[[JMCDRN]\]|出版社|学报/gi;
function isReference(text) {
  const hits = (String(text).match(REF_RE) || []).length;
  return hits >= 6 && hits * 45 >= estTokens(text);
}

// 千问写的 (已经拆好、核对过的) 句子 → 节点; cite: 编号 → 原文段的编号 (数组)
function makeNode(parsed, cite, a, b) {
  const sents = [];
  for (const blk of parsed.blocks) {
    if (blk.kind === 'h') continue;
    for (const it of blk.items) {
      const t = it.text.replace(/\*\*/g, '').trim();
      if (!t || !it.cites.length) continue; // 没有依据的不要
      const c = [];
      for (const n of it.cites) for (const i of cite(n) || []) if (!c.includes(i)) c.push(i);
      if (c.length) sents.push({ t, c: c.slice(0, 4) });
    }
  }
  return { a, b, sents };
}

const nodeText = node => node.sents.map(s => s.t).join(' ');

// 一层一层往上: levels[0] 是第一层 (从原文写的), 最后一层只有一个节点 = 整份资料的摘要
// 返回下一步要写的: { level, from, to, whole } (第几层、用上一层的第几到第几个); 写完了返回 null
// chunkCosts: 原文每段的词元数; budget: 第一层每批多少; up: 往上合时每批多少
function nextStep(levels, chunkCosts, budget, up) {
  const L = levels.length;
  const plan = lv => {
    if (lv === 0) return groups(chunkCosts, budget);
    return groups(levels[lv - 1].map(n => estTokens(nodeText(n)) + 6 * n.sents.length), up);
  };
  for (let lv = 0; lv <= L; lv++) {
    if (lv > 0 && levels[lv - 1].length <= 1) return null; // 上一层只有一个: 它就是整份的
    const g = plan(lv);
    const have = (levels[lv] || []).length;
    if (have < g.length) return { level: lv, from: g[have][0], to: g[have][1], whole: g.length === 1, total: g.length };
  }
  return null;
}

// 整份资料的摘要 (最上面那个节点)
function topNode(sum) {
  if (!sum || !sum.done || !sum.levels || !sum.levels.length) return null;
  const last = sum.levels[sum.levels.length - 1];
  return last.length === 1 ? last[0] : null;
}

// 一个节点下面一层是哪几个: 第一层的下面是原文的段 (返回 null)
function childrenOf(sum, level, k) {
  if (level === 0) return null;
  const node = sum.levels[level][k];
  const out = [];
  sum.levels[level - 1].forEach((n, j) => { if (n.a >= node.a && n.b <= node.b) out.push(j); });
  return out;
}

// ---------- 报告、思维导图用哪些 ----------
// 资料加起来不多: 全用原文。多了: 每份写好摘要的资料先放整份的摘要, 还有地方就把管得最宽的那个换成下一层更细的,
// 一直换到放不下 (第一层再往下就是原文的段)。没写好摘要的资料放原文的段。
// srcs: [{ sid, chunks: [{ text }], sum (写好的才给) }]
// 返回 [{ sid, i } 原文的段, 或 { sid, level, k } 摘要的节点], 每个带 t (词元数), 按资料先后、原文先后排。
// 加起来还是可能超过 budget (资料太多、有的还没写好摘要), 那时由调用的再挑。
function pickUnits(srcs, budget) {
  const raw = s => s.chunks.map((c, i) => ({ sid: s.sid, i, a: i, t: estTokens(c.text) }));
  const all = srcs.flatMap(raw);
  const sum = us => us.reduce((n, u) => n + u.t, 0);
  if (sum(all) <= budget) return all;
  const nodeUnit = (s, level, k) => {
    const n = s.sum.levels[level][k];
    return { sid: s.sid, level, k, a: n.a, b: n.b, t: estTokens(nodeText(n)) + 12, empty: !n.sents.length };
  };
  let units = [];
  for (const s of srcs) {
    if (topNode(s.sum)) units.push(nodeUnit(s, s.sum.levels.length - 1, 0));
    else units.push(...raw(s));
  }
  const bySid = new Map(srcs.map(s => [s.sid, s]));
  for (;;) {
    const used = sum(units);
    let best = -1;
    let bestKids = null;
    units.forEach((u, j) => {
      if (u.level == null) return;
      const s = bySid.get(u.sid);
      const kids = u.level === 0
        ? raw(s).slice(u.a, u.b + 1).filter(x => !isReference(s.chunks[x.i].text)) // 参考文献那种段不要
        : childrenOf(s.sum, u.level, u.k).map(k => nodeUnit(s, u.level - 1, k)).filter(x => !x.empty); // 没写出东西的 (只有参考文献) 不要
      if (!kids.length || used - u.t + sum(kids) > budget) return;
      if (best < 0 || u.b - u.a > units[best].b - units[best].a) { best = j; bestKids = kids; }
    });
    if (best < 0) break;
    units = [...units.slice(0, best), ...bestKids, ...units.slice(best + 1)];
  }
  const order = new Map(srcs.map((s, k) => [s.sid, k]));
  return units.sort((x, y) => order.get(x.sid) - order.get(y.sid) || x.a - y.a || (x.level != null) - (y.level != null));
}

module.exports = { isReference, SUM_SYS, howMany, sumMessages, groups, makeNode, nodeText, nextStep, topNode, childrenOf, pickUnits };
