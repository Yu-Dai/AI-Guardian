'use strict';

/** 復原層的指令：snapshot（手動快照）、restore（列出／還原）、daemon（定時快照、巡檢與清理）。 */

const git = require('../lib/git');
const { locate, requireRepo } = require('../lib/repo');
const { loadConfig } = require('../lib/config');
const { readTask, audit } = require('../lib/state');
const { takeSnapshot, listSnapshots, restoreTo, pruneSnapshots, worktreeKey } = require('../lib/snapshot');
const { verifyManifest, BLOCK_KEY } = require('../lib/protect');
const agents = require('../lib/agents');
const worktrees = require('../lib/worktree');
const daemon = require('../lib/daemon');
const { writeJson, nowIso } = require('../lib/util');
const path = require('path');

const MS_PER_SEC = 1000;
const RESTORE_BASELINE = 'baseline';
const RESTORE_PROTECTED = 'protected';
const SHORT_SHA_LENGTH = 10;

function runSnapshot(cwd) {
  const repo = requireRepo(cwd);
  loadConfig(repo);
  const snap = takeSnapshot(repo, { label: 'manual', force: true });
  console.log(`[guardian] 已建立快照：${snap.ref.replace('refs/guardian/', '')}`);
  return 0;
}

function printSnapshotList(repo, task, snapshots) {
  const prefix = `snap/${worktreeKey(repo)}/`;
  console.log('[guardian] 可還原的時間點（新 → 舊）：');
  if (task) console.log(`  baseline　任務開始時的狀態（${task.startedAt}）`);
  for (const s of snapshots.filter(x => x.name.startsWith(prefix))) {
    console.log(`  ${s.name}　${s.date}　${s.subject}`);
  }
  const others = snapshots.filter(x => x.name.startsWith('snap/') && !x.name.startsWith(prefix)).length;
  if (others) console.log(`  （另有 ${others} 份屬於其他工作目錄的快照，可用完整名稱還原）`);
  console.log('  還原：guardian restore <名稱>（還原前會自動再留一份快照，可以反悔）');
  console.log('  還原被改動的規則或設定：guardian restore protected');
}

function resolveTarget(task, snapshots, name) {
  if (name === RESTORE_BASELINE) {
    if (!task) throw new Error('目前沒有進行中的任務，沒有 baseline 可還原。');
    return task.baselineCommit;
  }
  const hits = snapshots.filter(s => s.name === name || s.name.endsWith(`/${name}`));
  if (hits.length !== 1) {
    throw new Error(hits.length ? `「${name}」對應到多份快照，請寫完整名稱。` : `找不到快照「${name}」。用 guardian restore 列出可用的時間點。`);
  }
  return hits[0].commit;
}

/** 把被改動或消失的保護內容還原。還原後仍與紀錄不符的如實列出，交給人判斷。 */
function restoreProtected(repo, config) {
  const issues = verifyManifest(repo, config);
  if (!issues.length) {
    console.log('[guardian] 保護內容與紀錄一致，沒有需要還原的項目。');
    return 0;
  }
  takeSnapshot(repo, { label: 'before-restore-protected', force: true });
  for (const issue of issues.filter(i => i.problem !== 'untrusted')) {
    // AGENTS.md 只還原 guardian 那一段，檔案其餘部分是使用者的內容，不能整檔蓋回去
    if (issue.file === BLOCK_KEY) agents.ensureBlock(repo.root, config);
    else git.run(['checkout', 'HEAD', '--', issue.file], { cwd: repo.root });
  }
  const remaining = verifyManifest(repo, config);
  const restored = issues.filter(i => !remaining.some(r => r.file === i.file)).map(i => i.file);
  audit(repo, 'protected-restore', { restored, remaining });
  for (const file of restored) console.log(`[guardian] 已還原 ${file}`);
  for (const r of remaining) {
    const why = r.problem === 'untrusted' ? '新出現的檔案，沒有可還原的版本' : '還原後仍與紀錄不符';
    console.log(`[guardian] 未處理 ${r.file}：${why}。確認內容後由使用者執行 guardian trust，或手動刪除。`);
  }
  return remaining.length ? 1 : 0;
}

function runRestore(cwd, { positional }) {
  const repo = requireRepo(cwd);
  const config = loadConfig(repo);
  const task = readTask(repo);
  const name = positional[0];
  if (name === RESTORE_PROTECTED) return restoreProtected(repo, config);

  const snapshots = listSnapshots(repo);
  if (!name) {
    printSnapshotList(repo, task, snapshots);
    return 0;
  }
  const commit = resolveTarget(task, snapshots, name);
  const { safety } = restoreTo(repo, commit);
  audit(repo, 'restore', { task: task ? task.id : null, target: name, commit, safety: safety.ref });
  console.log(`[guardian] 已還原到 ${name}（${commit.slice(0, SHORT_SHA_LENGTH)}）。`);
  console.log(`  還原前的狀態已另存：${safety.ref.replace('refs/guardian/', '')}（反悔就還原到它）`);
  console.log('  該時間點之後才新增的未追蹤檔案不會被刪除，請自行確認。');
  return 0;
}

/**
 * 清理原則：guardian 只清「空的」，還有工作內容的一律留給人決定。
 *   - 任務已結束、當時刪不掉的 worktree：每輪重試。
 *   - 沒有任務、沒有未提交修改、閒置超過期限的 worktree：移除。
 *   - 其餘只回報閒置天數。
 */
function cleanWorktree(main, config, wt, info, task, dirty) {
  if (!info || !worktrees.isLinked(wt)) return null;
  const empty = !task && dirty === 0;
  const idleDays = worktrees.idleDays(wt, info);
  const due = info.pendingRemoval || idleDays >= config.worktree.idleDays;
  if (!empty || !due) return { idleDays, removed: false };
  const result = worktrees.remove(main.root, wt.root);
  if (result.ok) {
    audit(main, 'worktree-remove', { name: info.name, path: wt.root, by: 'daemon', reason: info.pendingRemoval ? '任務已結束' : `閒置 ${idleDays} 天` });
  }
  return { idleDays, removed: result.ok };
}

/** 巡一輪：每個工作目錄有變動就快照、清理空的 worktree 與過期快照、記錄異常。 */
function patrolOnce(main, config) {
  const entries = [];
  const activeKeys = new Set();
  const activeTaskIds = new Set();
  for (const item of worktrees.list(main)) {
    const wt = locate(item.path);
    if (!wt) {
      entries.push({ path: item.path, missing: true });
      continue;
    }
    const task = readTask(wt);
    const key = worktreeKey(wt);
    const entry = { path: wt.root, key, task: task ? { id: task.id, description: task.description, kind: task.kind } : null };
    try {
      const snap = takeSnapshot(wt, { label: 'daemon' });
      entry.snapshot = snap.skipped ? 'unchanged' : snap.ref;
      const dirty = git.statusLines(wt).length;
      entry.changedWithoutTask = !task && dirty > 0;
      const cleaned = cleanWorktree(main, config, wt, worktrees.readInfo(wt), task, dirty);
      if (cleaned) Object.assign(entry, cleaned);
      if (task && !entry.removed) {
        activeKeys.add(key);
        activeTaskIds.add(task.id);
      }
    } catch (e) {
      entry.error = e.message;
      // 出錯時寧可不清：把它當成還在用
      activeKeys.add(key);
      if (task) activeTaskIds.add(task.id);
    }
    entries.push(entry);
  }
  const pruned = pruneSnapshots(main, { keepDays: config.snapshot.keepDays, activeKeys, activeTaskIds });
  const status = { at: nowIso(), worktrees: entries, pruned, protectedIssues: verifyManifest(main, config) };
  writeJson(path.join(main.sharedDir, 'daemon-status.json'), status);
  return status;
}

function printPatrol(status, config) {
  for (const wt of status.worktrees) {
    const notes = [];
    if (wt.missing) notes.push('資料夾不見了（內容可用 guardian restore 從快照取回）');
    if (wt.snapshot && wt.snapshot !== 'unchanged') notes.push('已快照');
    if (wt.removed) notes.push('空的 worktree 已移除');
    if (wt.changedWithoutTask) notes.push('警告：沒有任務卻有變更');
    if (!wt.removed && wt.idleDays >= config.worktree.idleDays) notes.push(`已閒置 ${wt.idleDays} 天，還有工作內容，請使用者決定去留`);
    if (wt.error) notes.push(`錯誤：${wt.error}`);
    if (notes.length) console.log(`[guardian ${status.at}] ${wt.path}：${notes.join('；')}`);
  }
  if (status.pruned) console.log(`[guardian ${status.at}] 清掉 ${status.pruned} 份過期的快照`);
  for (const issue of status.protectedIssues) {
    console.log(`[guardian ${status.at}] 警告：保護內容 ${issue.file}（${issue.problem}）`);
  }
}

function daemonLoop(repo, config) {
  const tick = () => {
    try {
      // 設定可能在執行期間被調整，每輪重讀
      const current = loadConfig(repo);
      printPatrol(patrolOnce(repo, current), current);
    } catch (e) {
      console.error(`[guardian] 巡檢失敗：${e.message}`);
    }
  };
  daemon.register(repo);
  tick();
  setInterval(tick, config.snapshot.intervalSec * MS_PER_SEC);
}

/**
 * daemon：定時快照、巡檢與清理。只寫專案自己的 .git，不開任何 port。
 *   guardian daemon          前景執行
 *   guardian daemon start    背景執行（同一專案含所有 worktree 只會有一個）
 *   guardian daemon stop / status
 *   guardian daemon --once   巡一輪就結束
 */
async function runDaemon(cwd, { flags, positional }) {
  const repo = locate(worktrees.mainRoot(requireRepo(cwd)));
  const config = loadConfig(repo);
  const action = positional[0];

  if (flags.once) {
    printPatrol(patrolOnce(repo, config), config);
    return 0;
  }
  if (action === 'stop') {
    console.log(daemon.stop(repo) ? '[guardian] 已停止背景快照。' : '[guardian] 背景快照目前沒有在執行。');
    return 0;
  }
  if (action === 'status') {
    const info = daemon.running(repo);
    console.log(info
      ? `[guardian] 背景快照執行中（pid ${info.pid}，啟動於 ${info.startedAt}，每 ${config.snapshot.intervalSec} 秒一輪）。`
      : '[guardian] 背景快照沒有在執行。啟動：guardian daemon start');
    return info ? 0 : 1;
  }
  const existing = daemon.running(repo);
  if (existing) {
    console.log(`[guardian] 背景快照已在執行（pid ${existing.pid}），不重複啟動。`);
    return 0;
  }
  if (action === 'start') {
    const pid = await daemon.spawnBackground(repo);
    console.log(`[guardian] 背景快照已啟動（pid ${pid}），每 ${config.snapshot.intervalSec} 秒巡一輪，快照存在專案的 .git 裡。`);
    console.log('  停止：guardian daemon stop。電腦重開後要再執行一次 guardian daemon start。');
    return 0;
  }
  if (action !== undefined) throw new Error('用法：guardian daemon [start|stop|status] [--once]');
  console.log(`[guardian] 背景快照執行中，每 ${config.snapshot.intervalSec} 秒巡一輪（Ctrl+C 結束）`);
  daemonLoop(repo, config);
  return null;
}

module.exports = { runSnapshot, runRestore, runDaemon };
