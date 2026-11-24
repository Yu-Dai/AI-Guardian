'use strict';

/**
 * 實驗任務（lab）：任務分支本身就是隔離的實驗場。
 * 不用宣告、不跑關卡、commit 不擋，只有快照保護；這條分支永遠不合併。
 * 值得留下的內容要「轉正」成一般任務，走完整關卡才能進主線。
 */

const fs = require('fs');
const path = require('path');
const git = require('./git');
const { locate } = require('./repo');
const { readTask, archiveTask } = require('./state');
const { takeSnapshot } = require('./snapshot');
const { matchesAny } = require('./match');
const worktrees = require('./worktree');
const { readJson, nowIso } = require('./util');

const KIND_LAB = 'lab';

function isLab(task) {
  return Boolean(task) && task.kind === KIND_LAB;
}

function matchesName(task, name) {
  return task.branch === name || task.branch === `lab/${name}` || task.branch.endsWith(name) || task.id === name;
}

/**
 * 離開實驗：工作區回到實驗開始時的狀態，實驗分支刪除。實驗的內容留在 finalSnapshot 裡。
 * @returns {object} 歸檔後的任務紀錄
 */
function leaveLab(repo, task, outcome) {
  const snap = takeSnapshot(repo, { label: `lab ${outcome} ${task.id}`, force: true });
  if (task.startBranch) git.git(['checkout', '-f', '--quiet', task.startBranch], { cwd: repo.root });
  else git.git(['checkout', '-f', '--quiet', '--detach', task.baseCommit], { cwd: repo.root });
  // 實驗開始前就存在、還沒提交的改動放回去
  git.git(['restore', `--source=${task.baselineCommit}`, '--worktree', '--', '.'], { cwd: repo.root });
  // 實驗期間新增的檔案 checkout 不會帶走，逐一清掉；內容都在剛才的快照裡
  const changes = git.diffTrees(repo, task.baselineTree, snap.tree);
  for (const file of [...changes.added, ...changes.renamed.map(r => r.to)]) {
    fs.rmSync(path.join(repo.root, file), { force: true });
  }
  git.run(['branch', '-D', task.branch], { cwd: repo.root });
  const archived = { ...task, finishedAt: nowIso(), outcome, finalSnapshot: snap.commit };
  archiveTask(repo, archived);
  return archived;
}

function findActiveLab(repo, name) {
  for (const entry of worktrees.list(repo)) {
    const wt = locate(entry.path);
    const task = wt ? readTask(wt) : null;
    if (isLab(task) && matchesName(task, name)) return { wt, task };
  }
  return null;
}

function findArchivedLab(repo, name) {
  const dir = path.join(repo.sharedDir, 'archive');
  if (!fs.existsSync(dir)) return null;
  const tasks = fs.readdirSync(dir).filter(f => f.endsWith('.json')).map(f => readJson(path.join(dir, f)));
  return tasks.filter(t => isLab(t) && t.finalSnapshot && matchesName(t, name)).sort((a, b) => b.id.localeCompare(a.id))[0] || null;
}

/**
 * 找出轉正的來源。
 * @param {true|string} ref true：這個目錄正在進行的實驗；字串：別處的實驗（分支名或名稱）
 * @returns {{task: object, commit: string, tree: string, here: boolean}}
 */
function resolveSource(repo, ref) {
  const current = readTask(repo);
  if (ref === true || (isLab(current) && matchesName(current, ref))) {
    if (!isLab(current)) throw new Error('這個目錄沒有進行中的實驗任務。要引用別處的實驗請用 --from-lab=<名稱>。');
    const snap = takeSnapshot(repo, { label: `lab source ${current.id}`, force: true });
    return { task: current, commit: snap.commit, tree: snap.tree, here: true };
  }
  const active = findActiveLab(repo, ref);
  if (active) {
    const snap = takeSnapshot(active.wt, { label: `lab source ${active.task.id}`, force: true });
    return { task: active.task, commit: snap.commit, tree: snap.tree, here: false };
  }
  const archived = findArchivedLab(repo, ref);
  if (archived && git.tryOut(['cat-file', '-e', `${archived.finalSnapshot}^{commit}`], { cwd: repo.root }) !== null) {
    return { task: archived, commit: archived.finalSnapshot, tree: git.treeOf(repo, archived.finalSnapshot), here: false };
  }
  throw new Error(`找不到實驗「${ref}」（進行中的與保留期內已結束的都沒有）。用 guardian worktree list 查看。`);
}

/** 實驗改了哪些檔案，再依使用者指定的路徑篩選。 */
function selectFiles(repo, source, paths) {
  const changes = git.diffTrees(repo, source.task.baselineTree, source.tree);
  const wanted = file => !paths.length || matchesAny(file, paths);
  return {
    take: [...changes.added, ...changes.modified, ...changes.renamed.map(r => r.to)].filter(wanted),
    remove: [...changes.deleted, ...changes.renamed.map(r => r.from)].filter(wanted),
  };
}

/**
 * 把選定的檔案從實驗帶進目前的工作區（整檔取用），回傳對應的宣告範圍。
 * @param {string} baselineTree 新任務的 baseline，用來分辨「修改既有檔案」還是「新增」
 */
function applyFiles(repo, source, files, baselineTree) {
  const inBaseline = file => git.run(['cat-file', '-e', `${baselineTree}:${file}`], { cwd: repo.root }).status === 0;
  const scope = { modify: [], add: [], delete: [] };
  for (const file of files.take) {
    (inBaseline(file) ? scope.modify : scope.add).push(file);
  }
  if (files.take.length) {
    git.git(['restore', `--source=${source.commit}`, '--worktree', '--', ...files.take], { cwd: repo.root });
  }
  for (const file of files.remove) {
    if (!inBaseline(file)) continue;
    fs.rmSync(path.join(repo.root, file), { force: true });
    scope.delete.push(file);
  }
  return scope;
}

module.exports = { KIND_LAB, isLab, leaveLab, resolveSource, selectFiles, applyFiles };
