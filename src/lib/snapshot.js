'use strict';

/**
 * 復原層：把工作區凍結成快照 commit，掛在專案自己 .git 的 refs/guardian/ 底下。
 * 不在任何分支上、不會被 push、有 ref 指著所以不會被 gc 回收。
 * worktree 的快照同樣存在主目錄的 .git 裡，worktree 資料夾被刪掉仍然救得回來。
 * 不備份到專案外：整個專案資料夾（或 .git）被刪除時無法復原，這是已知且接受的界線。
 */

const os = require('os');
const path = require('path');
const git = require('./git');
const { readJson, writeJson, sha256, nowIso } = require('./util');

const REF_ROOT = 'refs/guardian';
const PROJECT_HASH_LENGTH = 8;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** 專案外唯一會用到的位置，只放平行作業的 worktree。 */
function guardianHome() {
  return process.env.GUARDIAN_HOME || path.join(os.homedir(), '.ai-guardian');
}

/** 以主 repo 的位置命名，同一專案的所有 worktree 得到同一個代號。 */
function projectId(repo) {
  const projectDir = path.dirname(repo.commonDir);
  return `${path.basename(projectDir)}-${sha256(projectDir.toLowerCase()).slice(0, PROJECT_HASH_LENGTH)}`;
}

function worktreeKey(repo) {
  return repo.gitDir === repo.commonDir ? 'main' : path.basename(repo.gitDir);
}

function timestampId() {
  return nowIso().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
}

function lastSnapshotPath(repo) {
  return path.join(repo.stateDir, 'last-snapshot.json');
}

function readLastSnapshot(repo) {
  return readJson(lastSnapshotPath(repo));
}

/**
 * @param {{label?: string, force?: boolean}} opts force=false 時，內容與上一份快照相同就略過
 * @returns {{skipped: boolean, ref?: string, commit?: string, tree: string}}
 */
function takeSnapshot(repo, opts = {}) {
  const tree = git.worktreeTree(repo);
  const last = readLastSnapshot(repo);
  if (!opts.force && last && last.tree === tree) return { skipped: true, tree };

  const label = opts.label || 'snapshot';
  const { commit } = git.snapshotCommit(repo, `guardian ${label} ${nowIso()}`, tree);
  let ref = `${REF_ROOT}/snap/${worktreeKey(repo)}/${timestampId()}`;
  // 同一秒內連續兩份（例如還原前的保險快照緊接在手動快照之後）不能互相覆蓋
  for (let n = 2; git.tryOut(['rev-parse', '-q', '--verify', ref], { cwd: repo.root }) !== null; n++) {
    ref = `${REF_ROOT}/snap/${worktreeKey(repo)}/${timestampId()}-${n}`;
  }
  git.git(['update-ref', ref, commit], { cwd: repo.root });
  writeJson(lastSnapshotPath(repo), { tree, ref, commit, at: nowIso(), label });
  return { skipped: false, ref, commit, tree };
}

/** 任務的 baseline 也掛一個 ref，避免游離 commit 被 git gc 回收。 */
function saveBaseline(repo, taskId, commit) {
  const ref = `${REF_ROOT}/baseline/${taskId}`;
  git.git(['update-ref', ref, commit], { cwd: repo.root });
  return ref;
}

function listSnapshots(repo) {
  const output = git.git(
    ['for-each-ref', '--sort=-creatordate', '--format=%(refname)%09%(objectname)%09%(creatordate:iso-strict)%09%(subject)', `${REF_ROOT}/`],
    { cwd: repo.root }
  );
  return output.split('\n').filter(Boolean).map(line => {
    const [ref, commit, date, subject] = line.split('\t');
    return { ref, name: ref.slice(REF_ROOT.length + 1), commit, date, subject };
  });
}

/**
 * 讓工作區的已追蹤檔案回到指定快照的內容。還原前一定先留一份快照，所以還原本身也能反悔。
 * 快照之後才新增的未追蹤檔案不會被刪除（寧可多留，不替使用者刪檔）。
 */
function restoreTo(repo, commit) {
  const safety = takeSnapshot(repo, { label: 'before-restore', force: true });
  git.git(['restore', `--source=${commit}`, '--worktree', '--', '.'], { cwd: repo.root });
  return { safety };
}

/**
 * 清掉過期的快照。進行中任務的東西一律不刪。
 * @param {{keepDays: number, activeKeys: Set<string>, activeTaskIds: Set<string>}} opts
 *   activeKeys：有進行中任務的工作目錄代號；activeTaskIds：進行中任務的 id
 * @returns {number} 刪除的數量
 */
function pruneSnapshots(repo, { keepDays, activeKeys, activeTaskIds }) {
  const cutoff = Date.now() - keepDays * MS_PER_DAY;
  let removed = 0;
  for (const snap of listSnapshots(repo)) {
    const [kind, owner] = snap.name.split('/');
    const active = kind === 'snap' ? activeKeys.has(owner) : activeTaskIds.has(owner);
    if (active || new Date(snap.date).getTime() >= cutoff) continue;
    if (git.run(['update-ref', '-d', snap.ref], { cwd: repo.root }).status === 0) removed++;
  }
  return removed;
}

module.exports = {
  guardianHome,
  projectId,
  worktreeKey,
  readLastSnapshot,
  takeSnapshot,
  saveBaseline,
  listSnapshots,
  restoreTo,
  pruneSnapshots,
};
