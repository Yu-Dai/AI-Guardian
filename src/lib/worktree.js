'use strict';

/**
 * 平行作業用的 worktree。只由 guardian 建立與移除：放在專案目錄外、上鎖，
 * AI 就算刪掉專案資料夾或下 git worktree prune 也動不到它。
 */

const fs = require('fs');
const path = require('path');
const git = require('./git');
const { projectId, guardianHome, readLastSnapshot } = require('./snapshot');
const { readJson, writeJson, nowIso } = require('./util');

const MS_PER_DAY = 24 * 60 * 60 * 1000;

const LOCK_REASON = 'ai-guardian managed worktree';
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

const infoPath = repo => path.join(repo.stateDir, 'worktree.json');

/** 主工作目錄（.git 所在的那一個）。 */
function mainRoot(repo) {
  return path.dirname(repo.commonDir);
}

function isLinked(repo) {
  return repo.gitDir !== repo.commonDir;
}

function worktreesHome(repo) {
  return path.join(guardianHome(), 'worktrees', projectId(repo));
}

function samePath(a, b) {
  const norm = p => {
    const resolved = path.resolve(p);
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  };
  return norm(a) === norm(b);
}

/** @returns {Array<{path: string, branch: string|null, locked: boolean}>} */
function list(repo) {
  const output = git.git(['worktree', 'list', '--porcelain'], { cwd: repo.root });
  const entries = [];
  let current = null;
  for (const line of output.split('\n')) {
    if (line.startsWith('worktree ')) {
      current = { path: path.resolve(line.slice('worktree '.length)), branch: null, locked: false };
      entries.push(current);
    } else if (current && line.startsWith('branch ')) {
      current.branch = line.slice('branch '.length).replace(/^refs\/heads\//, '');
    } else if (current && line.startsWith('locked')) {
      current.locked = true;
    }
  }
  return entries;
}

function findByBranch(repo, branch) {
  return list(repo).find(w => w.branch === branch) || null;
}

/** guardian 建立 worktree 時留下的紀錄（名稱、完成後要回到哪個分支）。不是 guardian 建的就回傳 null。 */
function readInfo(repo) {
  return readJson(infoPath(repo));
}

function writeInfo(repo, info) {
  writeJson(infoPath(repo), info);
}

/** 記下這個 worktree 剛被使用過（開始任務時）。不是 guardian 建的就不理會。 */
function touch(repo) {
  if (!isLinked(repo)) return;
  const info = readInfo(repo);
  if (info) writeInfo(repo, { ...info, lastActiveAt: nowIso() });
}

/** 距離最後一次活動（建立、開始任務、內容有變動而留下快照）過了幾天。 */
function idleDays(repo, info) {
  const last = readLastSnapshot(repo);
  const times = [info.createdAt, info.lastActiveAt, last && last.at].filter(Boolean).map(t => new Date(t).getTime());
  return Math.floor((Date.now() - Math.max(...times)) / MS_PER_DAY);
}

/**
 * 解鎖並移除。失敗（常見原因：Windows 上該資料夾還被 VS Code 或終端機佔用）時重新上鎖，回報給呼叫端。
 * 必須從 worktree 以外的目錄執行。
 */
function remove(mainDir, worktreePath, { force = false } = {}) {
  git.run(['worktree', 'unlock', worktreePath], { cwd: mainDir });
  const args = ['worktree', 'remove'];
  if (force) args.push('--force');
  const r = git.run([...args, worktreePath], { cwd: mainDir });
  if (r.status !== 0) {
    git.run(['worktree', 'lock', '--reason', LOCK_REASON, worktreePath], { cwd: mainDir });
    return { ok: false, error: (r.stderr || '').trim() };
  }
  // git 只刪它管的檔案；被忽略的編譯產物可能讓空殼資料夾留下
  try { fs.rmSync(worktreePath, { recursive: true, force: true }); } catch { /* 留著也無妨 */ }
  return { ok: true };
}

module.exports = {
  LOCK_REASON,
  NAME_RE,
  mainRoot,
  isLinked,
  worktreesHome,
  samePath,
  list,
  findByBranch,
  readInfo,
  writeInfo,
  touch,
  idleDays,
  remove,
};
