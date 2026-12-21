'use strict';

/** status：專案現況；sync：SVN 專案把使用者 svn update 後的變更記成一筆同步 commit。 */

const path = require('path');
const fs = require('fs');
const { spawnSync } = require('child_process');
const git = require('../lib/git');
const { requireRepo } = require('../lib/repo');
const { loadConfig, MODE_DEV } = require('../lib/config');
const { Blocked } = require('../lib/messages');
const { readTask, findStamp, audit } = require('../lib/state');
const { verifyManifest } = require('../lib/protect');
const { readLastSnapshot } = require('../lib/snapshot');
const { readJson } = require('../lib/util');
const daemon = require('../lib/daemon');
const { projectDocState, STATE_MISSING, STATE_UNFILLED } = require('../lib/projectdoc');
const { PROBLEM_LABELS } = require('./human');
const { describeEntries } = require('./worktree');

const SVN_TIMEOUT_MS = 15000;

function collectStatus(repo, config) {
  const task = readTask(repo);
  const dirty = git.statusLines(repo);
  const tree = git.worktreeTree(repo);
  return {
    root: repo.root,
    vcs: config.vcs,
    mode: config.mode,
    branch: git.currentBranch(repo),
    task: task
      ? { id: task.id, kind: task.kind || 'task', description: task.description, branch: task.branch, startedAt: task.startedAt, scopeLocked: Boolean(task.scope), checks: (task.checks || []).length }
      : null,
    uncommittedFiles: dirty.length,
    changedWithoutTask: !task && dirty.length > 0,
    currentContentStamped: Boolean(findStamp(repo, tree)),
    protectedIssues: verifyManifest(repo, config),
    lastSnapshot: readLastSnapshot(repo),
    idleWorktrees: describeEntries(repo)
      .filter(e => e.managed && !e.missing && e.idleDays >= config.worktree.idleDays)
      .map(e => ({ name: e.name, idleDays: e.idleDays, task: e.task ? e.task.description : null, dirty: e.dirty })),
    daemon: daemon.running(repo),
    // 專案起步時該有、但工具無法強制的東西；缺了只提醒
    smokeMissing: config.mode === MODE_DEV && !(config.smoke || []).length,
    archMapMissing: config.archMap && !fs.existsSync(path.join(repo.root, config.archMap)) ? config.archMap : null,
    projectDoc: config.projectDoc ? { file: config.projectDoc, state: projectDocState(repo.root, config.projectDoc) } : null,
  };
}

function runStatus(cwd, { flags }) {
  const repo = requireRepo(cwd);
  const config = loadConfig(repo);
  const status = collectStatus(repo, config);
  if (flags.json) {
    console.log(JSON.stringify(status, null, 2));
    return 0;
  }
  console.log(`[guardian] ${status.root}`);
  console.log(`  版控：${status.vcs}　模式：${status.mode}　目前分支：${status.branch || '（游離 HEAD）'}`);
  if (status.task) {
    console.log(`  ${status.task.kind === 'lab' ? '實驗' : '任務'}：${status.task.description}`);
    console.log(`    分支 ${status.task.branch}，開始於 ${status.task.startedAt}，範圍${status.task.scopeLocked ? '已鎖定' : '尚未鎖定'}，已 check ${status.task.checks} 次`);
  } else {
    console.log('  任務：（無）');
  }
  console.log(`  未 commit 的檔案：${status.uncommittedFiles}　目前內容${status.currentContentStamped ? '已' : '尚未'}通過 check`);
  if (status.changedWithoutTask) console.log('  [警告] 沒有進行中的任務，卻有未 commit 的變更。');
  for (const issue of status.protectedIssues) {
    console.log(`  [警告] 保護內容 ${issue.file}：${PROBLEM_LABELS[issue.problem]}（還原：guardian restore protected；確認是自己改的：guardian trust）`);
  }
  console.log(`  最近快照：${status.lastSnapshot ? `${status.lastSnapshot.at}（${status.lastSnapshot.label}）` : '（無）'}`);
  console.log(`  背景快照：${status.daemon ? `執行中（pid ${status.daemon.pid}）` : '沒有在執行（guardian daemon start）'}`);
  if (status.projectDoc && status.projectDoc.state === STATE_UNFILLED) {
    console.log(`  [提醒] ${status.projectDoc.file} 還是空白模板：請 AI 執行 guardian playbook align，找你對齊專案大方向後填寫。`);
  }
  if (status.projectDoc && status.projectDoc.state === STATE_MISSING) {
    console.log(`  [提醒] 找不到 ${status.projectDoc.file}：執行 guardian install 可重新建立模板。`);
  }
  if (status.archMapMissing) {
    console.log(`  [提醒] 還沒有架構圖（${status.archMapMissing}）：請 AI 執行 guardian playbook arch-map。`);
  }
  if (status.smokeMissing) {
    console.log('  [提醒] 沒有設定 smoke test，check 的第 5 關會略過：請 AI 執行 guardian playbook debug-system 後，由你填進設定檔。');
  }
  for (const w of status.idleWorktrees) {
    console.log(`  [提醒] worktree「${w.name}」已閒置 ${w.idleDays} 天，還有工作內容（${w.task ? `任務：${w.task}` : `${w.dirty} 個未 commit 的檔案`}），請決定去留。`);
  }
  return 0;
}

function runSync(cwd, { flags }) {
  const repo = requireRepo(cwd);
  const config = loadConfig(repo);
  if (config.vcs !== 'svn') {
    throw new Blocked('sync-not-allowed', { detail: '這不是 SVN 專案。', next: 'git 專案不需要同步 commit。' });
  }
  if (readTask(repo)) {
    throw new Blocked('sync-not-allowed', { detail: '目前有進行中的任務。', next: '先完成任務（guardian finish），再請使用者 svn update 後執行 guardian sync。' });
  }
  if (!git.statusLines(repo).length) {
    console.log('[guardian] 沒有需要同步的變更。');
    return 0;
  }
  const res = spawnSync('svn', ['info', '--show-item', 'revision'], {
    cwd: repo.root, encoding: 'utf8', timeout: SVN_TIMEOUT_MS, windowsHide: true,
  });
  const revision = res.status === 0 ? res.stdout.trim() : null;
  const message = typeof flags.message === 'string' && flags.message.trim()
    ? flags.message.trim()
    : `sync: svn ${revision ? `r${revision}` : 'update'}`;
  git.git(['add', '-A'], { cwd: repo.root });
  git.git(['commit', '--no-verify', '--quiet', '-m', message], { cwd: repo.root, env: git.identityEnv(repo) });
  audit(repo, 'svn-sync', { revision, message });
  console.log(`[guardian] 已記成同步 commit：${message}`);
  return 0;
}

module.exports = { runStatus, runSync };
