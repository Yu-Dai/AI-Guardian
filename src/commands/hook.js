'use strict';

/**
 * pre-commit：不跑任何檢查，只比對「準備 commit 的內容」是否就是通過 check 的那一份。
 * 所以幾乎不花時間；耗時的 smoke 與 AI review 都在 check。
 */

const git = require('../lib/git');
const { locate } = require('../lib/repo');
const { loadConfig, MODE_DEV } = require('../lib/config');
const { Blocked } = require('../lib/messages');
const { readTask, readStamps } = require('../lib/state');

const SHORT_SHA_LENGTH = 10;
const HOOK_PRE_COMMIT = 'pre-commit';

function runHook(cwd, { positional }) {
  if (positional[0] !== HOOK_PRE_COMMIT) return 0;
  const repo = locate(cwd);
  if (!repo) return 0;
  const config = loadConfig(repo, { optional: true });
  // 腳本與分析模式沒有 commit 關卡
  if (!config || config.mode !== MODE_DEV) return 0;

  // git 執行 hook 時已把 GIT_INDEX_FILE 指向這次 commit 用的 index，write-tree 得到的就是將被提交的內容
  const staged = git.out(['write-tree'], { cwd: repo.root });
  const stamps = readStamps(repo);
  const stamp = stamps.reverse().find(s => s.tree === staged);
  if (stamp && stamp.bypass) return 0;

  const task = readTask(repo);
  if (!task) throw new Blocked('commit-no-task');
  // 實驗任務可以自由 commit：它的分支不會被合併，進主線前還要轉正走完整關卡
  if (task.kind === 'lab') return 0;
  if (stamp) return 0;

  const lastForTask = stamps.find(s => s.task === task.id);
  if (!lastForTask) throw new Blocked('commit-no-stamp');
  throw new Blocked('commit-stamp-mismatch', {
    stamped: lastForTask.tree.slice(0, SHORT_SHA_LENGTH),
    staged: staged.slice(0, SHORT_SHA_LENGTH),
  });
}

module.exports = { runHook };
