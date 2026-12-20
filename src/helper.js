// 运行苹果电脑上的小帮手 (native/helper.swift 编成的 shutong-helper): 认字、听写。
// 小帮手一行印一个 JSON, 这里一行一行交给 onLine; 出错时它印 { error } 再退出。

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

function helperPath() {
  // 打包以后在 Resources/bin 里; 开发时在仓库的 build/bin 里
  const packed = process.resourcesPath && path.join(process.resourcesPath, 'bin', 'shutong-helper');
  if (packed && fs.existsSync(packed)) return packed;
  return path.join(__dirname, '..', 'build', 'bin', 'shutong-helper');
}

const hasHelper = () => process.platform === 'darwin' && fs.existsSync(helperPath());

function runHelper(args, onLine, signal) {
  return new Promise((resolve, reject) => {
    if (!hasHelper()) return reject(Object.assign(new Error('没有小帮手'), { code: 'nohelper' }));
    const p = spawn(helperPath(), args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let buf = '';
    let err = null;
    let stderr = '';
    const abort = () => p.kill('SIGKILL');
    if (signal) {
      if (signal.aborted) abort();
      signal.addEventListener('abort', abort, { once: true });
    }
    p.stdout.setEncoding('utf8');
    p.stdout.on('data', d => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (!line.trim()) continue;
        let o;
        try { o = JSON.parse(line); } catch { continue; }
        if (o.error) err = Object.assign(new Error(o.message || o.error), { code: o.error });
        else {
          try { onLine(o); } catch (e) { err = e; abort(); }
        }
      }
    });
    p.stderr.on('data', d => { stderr = (stderr + d).slice(-2000); });
    p.on('error', reject);
    p.on('close', code => {
      if (signal) signal.removeEventListener('abort', abort);
      if (signal && signal.aborted) return reject(Object.assign(new Error('stopped'), { code: 'stopped' }));
      if (err) return reject(err);
      if (code) return reject(Object.assign(new Error(stderr.trim() || '小帮手出错 ' + code), { code: 'bad' }));
      resolve();
    });
  });
}

module.exports = { runHelper, hasHelper, helperPath };
