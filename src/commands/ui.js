'use strict';

/**
 * ui：在這台電腦上開一個本機網頁（控制台），顯示工作流程與目前位置，調整設定、playbook 與擋下訊息。
 *   - 只聽 127.0.0.1，不對外。
 *   - 讀取不需要確認。寫入的都是保護檔案，要先解鎖：伺服器把確認碼印在啟動它的終端機，由人抄到網頁上。
 *     AI 透過 IDE 啟動的沒有終端機，拿不到確認碼，只能看。這和 guardian trust 的判定方式一致。
 */

const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { requireRepo } = require('../lib/repo');
const { loadConfig } = require('../lib/config');
const consoleData = require('../lib/console');

const UI_DIR = path.join(__dirname, '..', '..', 'templates', 'ui');
const HOST = '127.0.0.1';
const DEFAULT_PORT = 4173;
const PORT_TRIES = 20;
const MAX_BODY_BYTES = 1024 * 1024;
const CODE_MIN = 100000;
const CODE_MAX = 1000000;
const MAX_CODE_ATTEMPTS = 5;
const KEY_HEADER = 'x-guardian-key';
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8',
};

function send(res, status, body, type = 'application/json; charset=utf-8') {
  const data = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  res.writeHead(status, { 'Content-Type': type, 'Content-Length': data.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(data);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', chunk => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new consoleData.Refused('送出的內容太大。'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new consoleData.Refused('送出的內容不是 JSON。'));
      }
    });
    req.on('error', reject);
  });
}

function serveStatic(res, urlPath) {
  const relative = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  const file = path.normalize(path.join(UI_DIR, relative));
  if (!file.startsWith(UI_DIR + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return send(res, 404, { error: '找不到這個頁面。' });
  return send(res, 200, fs.readFileSync(file), TYPES[path.extname(file)] || 'application/octet-stream');
}

/**
 * @param {object} repo
 * @param {{interactive: boolean, announce: (code: string) => void}} options
 *   interactive：啟動它的是不是有人在看的終端機；announce：把確認碼顯示給那個人
 */
function createServer(repo, { interactive, announce }) {
  let pending = null; // { code, attempts }
  const keys = new Set();

  const unlocked = req => keys.has(String(req.headers[KEY_HEADER] || ''));
  const requireKey = req => {
    if (!unlocked(req)) throw new consoleData.Refused('還沒有解鎖修改，或這個頁面是舊的。重新整理後再解鎖一次。');
  };

  async function api(req, res, route) {
    const method = req.method;
    if (method === 'GET' && route === 'state') {
      return send(res, 200, { ...consoleData.readState(repo), canUnlock: interactive, unlocked: unlocked(req) });
    }
    if (method === 'GET' && route === 'prompts') return send(res, 200, consoleData.readPrompts(repo));
    if (method === 'GET' && route === 'report') {
      return send(res, 200, fs.existsSync(repo.reportPath) ? fs.readFileSync(repo.reportPath, 'utf8') : '還沒有報告。', TYPES['.txt']);
    }
    if (method === 'POST' && route === 'unlock/request') {
      if (!interactive) throw new consoleData.Refused('這個控制台不是從終端機啟動的，只能看、不能修改。請你自己執行根目錄的啟動檔或 guardian ui。');
      pending = { code: String(crypto.randomInt(CODE_MIN, CODE_MAX)), attempts: 0 };
      announce(pending.code);
      return send(res, 200, { sent: true });
    }
    if (method === 'POST' && route === 'unlock') {
      const body = await readBody(req);
      if (!pending) throw new consoleData.Refused('還沒有要求確認碼。');
      pending.attempts += 1;
      if (String(body.code || '').trim() !== pending.code) {
        if (pending.attempts >= MAX_CODE_ATTEMPTS) pending = null;
        throw new consoleData.Refused(pending ? '確認碼不對。看一下啟動控制台的那個終端機視窗。' : '確認碼錯太多次，已作廢。請重新要求一組。');
      }
      pending = null;
      const key = crypto.randomBytes(24).toString('hex');
      keys.add(key);
      return send(res, 200, { key });
    }
    if (method === 'PUT' && route === 'settings') {
      requireKey(req);
      return send(res, 200, consoleData.saveSettings(repo, await readBody(req)));
    }
    const prompt = route.match(/^prompts\/(playbook|message)\/([\w-]+)$/);
    if (prompt && (method === 'PUT' || method === 'DELETE')) {
      requireKey(req);
      const text = method === 'DELETE' ? null : (await readBody(req)).text;
      const save = prompt[1] === 'playbook' ? consoleData.savePlaybook : consoleData.saveMessage;
      return send(res, 200, save(repo, prompt[2], text));
    }
    return send(res, 404, { error: '沒有這個操作。' });
  }

  return http.createServer((req, res) => {
    const url = new URL(req.url, `http://${HOST}`);
    // 只接受直接對本機位址發出的請求：擋掉別的網站借瀏覽器打過來的
    const host = String(req.headers.host || '').replace(/:\d+$/, '');
    if (host !== HOST && host !== 'localhost') return send(res, 403, { error: '只接受本機的請求。' });
    if (!url.pathname.startsWith('/api/')) {
      if (req.method !== 'GET') return send(res, 405, { error: '不支援的操作。' });
      return serveStatic(res, url.pathname);
    }
    return api(req, res, url.pathname.slice('/api/'.length)).catch(e => {
      if (e instanceof consoleData.Refused) return send(res, 400, { error: e.message });
      return send(res, 500, { error: `guardian 發生錯誤：${e.message}` });
    });
  });
}

function listen(server, port, triesLeft) {
  return new Promise((resolve, reject) => {
    server.once('error', e => {
      if (e.code === 'EADDRINUSE' && triesLeft > 0) resolve(listen(server, port + 1, triesLeft - 1));
      else reject(e);
    });
    server.listen(port, HOST, () => resolve(server.address().port));
  });
}

function openBrowser(url) {
  const [command, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try {
    spawn(command, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
  } catch { /* 開不了瀏覽器就讓使用者自己貼網址 */ }
}

async function runUi(cwd, { flags }) {
  const repo = requireRepo(cwd);
  loadConfig(repo);
  const interactive = Boolean(process.stdin.isTTY && process.stdout.isTTY);
  const server = createServer(repo, {
    interactive,
    announce: code => console.log(`\n[guardian] 網頁要求解鎖修改。確認碼：${code}\n  把它輸入到網頁上。不是你自己按的就不要輸入。\n`),
  });
  const first = flags.port ? Number(flags.port) : DEFAULT_PORT;
  if (!Number.isInteger(first) || first < 1 || first > 65535) throw new Error('--port 要是 1 到 65535 的整數。');
  const port = await listen(server, first, flags.port ? 0 : PORT_TRIES);
  const url = `http://${HOST}:${port}/`;
  console.log(`[guardian] 控制台：${url}`);
  console.log(interactive
    ? '  可以看流程與目前位置。要修改設定或 playbook 時，網頁會請你輸入顯示在這個視窗的確認碼。'
    : '  這次不是從終端機啟動，控制台只能看、不能修改。');
  console.log('  關掉這個視窗或按 Ctrl+C 就會停止。');
  if (!flags['no-open']) openBrowser(url);
  return null;
}

module.exports = { runUi, createServer };
