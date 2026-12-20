// 跟电脑上的 Ollama 说话 (http://127.0.0.1:11434)。资料和问题都只在这台电脑上。

'use strict';

const BASE = process.env.SHUTONG_OLLAMA || 'http://127.0.0.1:11434';
const CHAT_MODEL = 'qwen3.5:9b';
const EMBED_MODEL = 'qwen3-embedding:0.6b';
let chatModel = CHAT_MODEL;
const setChatModel = m => { chatModel = m || CHAT_MODEL; };
const caps = new Map(); // 模型名 → 能做什么 (completion、thinking、embedding……)

async function capsOf(name) {
  if (!caps.has(name)) {
    const res = await post('/api/show', { model: name });
    caps.set(name, (await res.json()).capabilities || []);
  }
  return caps.get(name);
}

const QUERY_TASK = 'Given a question, retrieve passages from the user\'s documents that answer it';

async function post(path, body, signal) {
  const res = await fetch(BASE + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) {
    let msg = '';
    try { msg = (await res.json()).error || ''; } catch {}
    const err = new Error(msg || 'HTTP ' + res.status);
    err.status = res.status;
    throw err;
  }
  return res;
}

// 'ok' / 'down' (Ollama 没开) / { missing: [...] } (缺模型)
async function status() {
  try {
    const res = await fetch(BASE + '/api/tags', { signal: AbortSignal.timeout(3000) });
    const { models = [] } = await res.json();
    const have = new Set(models.map(m => m.name));
    const missing = [chatModel, EMBED_MODEL].filter(m => !have.has(m) && !have.has(m + ':latest'));
    return missing.length ? { missing } : 'ok';
  } catch {
    return 'down';
  }
}

// 装了的、能回答问题的模型 (找段落用的那种不算)
async function chatModels() {
  const res = await fetch(BASE + '/api/tags', { signal: AbortSignal.timeout(3000) });
  const { models = [] } = await res.json();
  const out = [];
  for (const m of models) {
    try { if ((await capsOf(m.name)).includes('completion')) out.push(m.name); } catch {}
  }
  return out.sort();
}

async function embed(texts, signal) {
  const res = await post('/api/embed', { model: EMBED_MODEL, input: texts, truncate: true, keep_alive: '10m' }, signal);
  const { embeddings } = await res.json();
  return embeddings;
}

async function embedQuery(q, signal, task = QUERY_TASK) {
  const [v] = await embed([`Instruct: ${task}\nQuery:${q}`], signal);
  return v;
}

// 一个字一个字收回答; onText(到目前为止的全文); most: 最多写多少词元
async function chat(messages, onText, signal, most) {
  const body = {
    model: chatModel,
    messages,
    stream: true,
    keep_alive: '10m',
    options: { temperature: 0, num_ctx: 8192 }, // 不要随机: 同样的资料同样的问题, 回答一样
  };
  if (most) body.options.num_predict = most;
  // 会「先想一想」的模型关掉想的那段 (慢, 而且想的东西不给人看)
  try { if ((await capsOf(chatModel)).includes('thinking')) body.think = false; } catch {}
  const res = await post('/api/chat', body, signal);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      const msg = JSON.parse(line);
      if (msg.error) throw new Error(msg.error);
      const piece = msg.message && msg.message.content;
      if (piece) {
        text += piece;
        onText(text);
      }
    }
  }
  return text;
}

module.exports = { status, chatModels, setChatModel, embed, embedQuery, chat, CHAT_MODEL, EMBED_MODEL };
