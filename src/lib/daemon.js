'use strict';

/** 背景快照程序的啟動、停止與狀態。同一個專案（含所有 worktree）只會有一個，用 pid 檔辨識。 */

const path = require('path');
const { spawn } = require('child_process');
const { readJson, writeJson, removeIfExists, nowIso } = require('./util');

const BIN_PATH = path.join(__dirname, '..', '..', 'bin', 'guardian.js');
const START_TIMEOUT_MS = 10000;
const POLL_INTERVAL_MS = 150;

const infoPath = repo => path.join(repo.sharedDir, 'daemon.json');

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** @returns {{pid: number, startedAt: string}|null} */
function running(repo) {
  const info = readJson(infoPath(repo));
  if (!info) return null;
  if (isAlive(info.pid)) return info;
  removeIfExists(infoPath(repo));
  return null;
}

/** 由常駐的那個程序自己呼叫：登記 pid，結束時清掉。 */
function register(repo) {
  writeJson(infoPath(repo), { pid: process.pid, startedAt: nowIso() });
  process.on('exit', () => {
    const info = readJson(infoPath(repo));
    if (info && info.pid === process.pid) removeIfExists(infoPath(repo));
  });
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(0));
}

function stop(repo) {
  const info = running(repo);
  if (!info) return false;
  try { process.kill(info.pid); } catch { /* 已經結束 */ }
  removeIfExists(infoPath(repo));
  return true;
}

async function spawnBackground(repo) {
  const child = spawn(process.execPath, [BIN_PATH, 'daemon'], {
    cwd: repo.root,
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  child.unref();
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const info = readJson(infoPath(repo));
    if (info && info.pid === child.pid) return child.pid;
    if (child.exitCode !== null) break;
    await new Promise(resolve => setTimeout(resolve, POLL_INTERVAL_MS));
  }
  throw new Error('背景快照沒有在預期時間內啟動。可改用 guardian daemon 在前景執行查看錯誤訊息。');
}

module.exports = { running, register, stop, spawnBackground };
