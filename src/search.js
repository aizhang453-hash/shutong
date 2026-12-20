// 找相关段落: 两种办法合起来
// 1. 按意思找 (向量): 小模型把每段变成一串数字, 意思近的数字也近
// 2. 按字找 (BM25): 专有名词、编号这种要一字不差的
// 两边各排一个名次, 用 RRF (按名次倒数加起来) 合成一个。

'use strict';

const HAN = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;

// 英文去掉常见词尾: fees → fee, graded / grading / grade → grad, policies → policy
function stem(w) {
  if (w.length <= 3 || /\d/.test(w)) return w;
  if (w.length > 4 && w.endsWith('ies')) return w.slice(0, -3) + 'y';
  if (/(ss|us|is)$/.test(w)) return w;
  if (/(sses|xes|ches|shes)$/.test(w)) w = w.slice(0, -2);
  else if (w.endsWith('s')) w = w.slice(0, -1);
  if (w.length > 5 && w.endsWith('ing')) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith('ed')) w = w.slice(0, -2);
  if (w.length > 3 && w.endsWith('e')) w = w.slice(0, -1);
  return w;
}

// 汉字两个两个一组 (「停车收费」→ 停车 车收 收费), 英文按单词 (去词尾), 数字单独算
function tokens(text) {
  const out = [];
  const s = String(text || '').toLowerCase().normalize('NFKC');
  const re = /([\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3040-\u30ff]+)|((?:(?![\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3040-\u30ff])[\p{L}\p{N}])+)/gu;
  let m;
  while ((m = re.exec(s))) {
    if (m[1]) {
      const run = m[1];
      if (run.length === 1) out.push(run);
      for (let i = 0; i + 1 < run.length; i++) out.push(run.slice(i, i + 2));
    } else {
      const w = m[2];
      if (w.length > 1 || /\d/.test(w)) out.push(STOP.has(w) ? w : stem(w));
    }
  }
  return out;
}

// 很常见、不带意思的词, 检查出处时不算
const STOP = new Set(('的了 了 是 在 和 与 及 或 也 都 就 而 但 这 那 一个 这个 那个 我们 你们 他们 它们 可以 没有 什么 怎么 为什么 因为 所以 如果 而且 以及 其中 之一 进行 通过 根据 资料 来源 ' +
  'the a an of to in on at for and or but is are was were be been being it its this that these those with as by from not no can could would should will shall may might do does did have has had there their they he she we you i').split(/\s+/));

class BM25 {
  constructor(docs, k1 = 1.2, b = 0.75) {
    this.k1 = k1;
    this.b = b;
    this.n = docs.length;
    this.tf = [];
    this.len = new Float32Array(docs.length);
    this.df = new Map();
    let total = 0;
    docs.forEach((toks, i) => {
      const tf = new Map();
      for (const t of toks) tf.set(t, (tf.get(t) || 0) + 1);
      this.tf.push(tf);
      this.len[i] = toks.length;
      total += toks.length;
      for (const t of tf.keys()) this.df.set(t, (this.df.get(t) || 0) + 1);
    });
    this.avg = total / Math.max(1, docs.length) || 1;
  }
  scores(query) {
    const out = new Float32Array(this.n);
    const q = [...new Set(query)];
    for (const t of q) {
      const df = this.df.get(t);
      if (!df) continue;
      const idf = Math.log(1 + (this.n - df + 0.5) / (df + 0.5));
      for (let i = 0; i < this.n; i++) {
        const f = this.tf[i].get(t);
        if (!f) continue;
        out[i] += idf * f * (this.k1 + 1) / (f + this.k1 * (1 - this.b + this.b * this.len[i] / this.avg));
      }
    }
    return out;
  }
}

function normalize(v) {
  let s = 0;
  for (let i = 0; i < v.length; i++) s += v[i] * v[i];
  s = Math.sqrt(s) || 1;
  const out = new Float32Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = v[i] / s;
  return out;
}

// vecs: Float32Array, 每 dim 个数是一段
function dots(vecs, dim, q) {
  const n = Math.floor(vecs.length / dim);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    const o = i * dim;
    for (let j = 0; j < dim; j++) s += vecs[o + j] * q[j];
    out[i] = s;
  }
  return out;
}

// allow: 只在哪些里挑 (Uint8Array, 1 是能挑; 不给就都能挑)
function rank(scores, limit, min = -Infinity, allow = null) {
  const idx = [];
  for (let i = 0; i < scores.length; i++) if (scores[i] > min && (!allow || allow[i])) idx.push(i);
  idx.sort((a, b) => scores[b] - scores[a]);
  return idx.slice(0, limit);
}

// index: { bm25, vecs, dim, n }; 返回最相关的 topK 段的编号; allow: 只在勾上的资料里找
function retrieve(index, query, qVec, topK = 8, allow = null) {
  return retrieveAll(index, [{ text: query, vec: qVec }], topK, allow);
}

// 几个问法一起找 (问题和它翻成资料语言的那句), 名次合在一起
function retrieveAll(index, queries, topK = 8, allow = null) {
  const lists = [];
  for (const { text: query, vec: qVec } of queries) {
    if (qVec && index.vecs && index.dim) lists.push(rank(dots(index.vecs, index.dim, qVec), 50, -Infinity, allow));
    if (index.bm25) {
      // 按字找到的只留问题里一半以上的词都对上的段: 只对上一两个常见词的段排在前面,
      // 会把按意思找到的那段挤下去 (2026-12-20 评测: 第一名找对的从 69% 到 77%)
      const qt = [...new Set(tokens(query))].filter(t => !STOP.has(t));
      const tf = index.bm25.tf;
      const enough = i => qt.filter(t => tf[i].has(t)).length * 2 >= qt.length;
      lists.push(rank(index.bm25.scores(tokens(query)), 50, 0, allow).filter(enough));
    }
  }
  const fused = new Map();
  for (const list of lists) list.forEach((i, r) => fused.set(i, (fused.get(i) || 0) + 1 / (60 + r)));
  return [...fused.entries()].sort((a, b) => b[1] - a[1]).slice(0, topK).map(e => e[0]);
}

// 一段字是中文还是英文 (汉字比英文单词多就算中文)
function textLang(t) {
  const han = (String(t).match(/[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g) || []).length;
  const words = (String(t).match(/[a-z]{2,}/gi) || []).length;
  return han > words ? 'zh' : 'en';
}

module.exports = { stem, tokens, STOP, BM25, normalize, dots, rank, retrieve, retrieveAll, textLang, HAN };
