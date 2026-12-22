'use strict';

/** audit：commit 之後、finish 之前，產生給隔離審查者的交接檔與結果檔的固定格式。 */

const guide = require('../lib/guide');
const fs = require('fs');
const path = require('path');
const git = require('../lib/git');
const { requireRepo } = require('../lib/repo');
const { loadConfig, MODE_DEV } = require('../lib/config');
const { Blocked } = require('../lib/messages');
const { readTask, findStamp, audit: record } = require('../lib/state');
const { changeLines } = require('../lib/report');
const review = require('../lib/audit');
const lab = require('../lib/lab');
const { writeText, toPosix } = require('../lib/util');
const { display } = require('../lib/invoke');

const SHORT_SHA_LENGTH = 10;

function runAudit(cwd) {
  const repo = requireRepo(cwd);
  const config = loadConfig(repo);
  const task = readTask(repo);
  if (!task) throw new Blocked('no-task', { command: 'guardian audit' });
  if (lab.isLab(task) || config.mode !== MODE_DEV || !config.audit.enabled) {
    console.log('[guardian] 這個任務不需要隔離審查（實驗任務、腳本模式，或設定檔已關閉 audit）。');
    return 0;
  }

  const dirty = git.statusLines(repo);
  const tree = git.treeOf(repo, 'HEAD');
  const committed = git.out(['rev-parse', 'HEAD'], { cwd: repo.root }) !== task.baseCommit;
  if (dirty.length || !committed || !findStamp(repo, tree)) {
    throw new Blocked('audit-not-ready', {
      detail: dirty.length ? `還有未 commit 的變更：\n${dirty.join('\n')}` : (committed ? '目前的 commit 沒有通過 check 的戳記。' : '這個任務還沒有任何 commit。'),
    });
  }

  const declaration = fs.existsSync(repo.declarationPath) ? fs.readFileSync(repo.declarationPath, 'utf8') : '（找不到任務宣告）';
  const brief = review.renderBrief({
    repo, config, task, tree, declaration,
    changeList: changeLines(git.diffTrees(repo, task.baseCommit, 'HEAD')),
    base: task.baseCommit.slice(0, SHORT_SHA_LENGTH),
  });
  writeText(repo.auditBriefPath, display(brief));
  writeText(repo.auditResultPath, review.renderResultSkeleton(tree));
  record(repo, 'audit-brief', { task: task.id, tree });

  const briefFile = toPosix(path.relative(repo.root, repo.auditBriefPath));
  console.log(`[guardian] 審查交接檔已寫好：${briefFile}`);
  guide.print({ ...guide.auditHandoff(repo), now: '' }, { showNow: false });
  return 0;
}

module.exports = { runAudit };
