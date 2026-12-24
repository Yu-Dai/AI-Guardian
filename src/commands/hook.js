'use strict';

/**
 * pre-commit：不跑任何檢查，只比對「準備 commit 的內容」是否就是通過 check 的那一份。
 * 所以幾乎不花時間；耗時的 smoke 與 AI review 都在 check。
 */

const fs = require('fs');
const path = require('path');
const git = require('../lib/git');
const { locate } = require('../lib/repo');
const { loadConfig, MODE_DEV } = require('../lib/config');
const { Blocked } = require('../lib/messages');
const { readTask, readStamps } = require('../lib/state');
const { onlyDocs } = require('../lib/docs');
const { checkRequired } = require('../lib/required');

const SHORT_SHA_LENGTH = 10;
const HOOK_PRE_COMMIT = 'pre-commit';
const HOOK_RELOCK = 'relock';
const HOOK_PRE_PUSH = 'pre-push';
const MAX_LISTED = 8;

/**
 * 送出前：guardian 的必要檔案有沒有都在要送出的內容裡。
 * 這裡擋的是使用者本人（送出由人執行），所以訊息寫給人看，並告訴他可以叫 AI 處理。
 */
function runPrePush(cwd) {
  const repo = locate(cwd);
  if (!repo || !loadConfig(repo, { optional: true }) || !git.hasHead(repo)) return 0;
  const { missing, untracked, ignored } = checkRequired(repo, { committed: true });
  const lost = [...missing, ...untracked];
  if (!lost.length) return 0;
  const listed = lost.slice(0, MAX_LISTED).map(f => `    ${f}${ignored.includes(f) ? '（被 .gitignore 排除）' : missing.includes(f) ? '（檔案不見了）' : '（沒有進版控）'}`);
  console.error([
    '[guardian] 先不要送出：guardian 有檔案沒有包含在這次要送出的內容裡。',
    `  少了 ${lost.length} 個：`,
    ...listed,
    ...(lost.length > MAX_LISTED ? [`    …另外還有 ${lost.length - MAX_LISTED} 個`] : []),
    '  就這樣送出的話，同事拉下專案會拿到不完整的 guardian。',
    '  怎麼處理：跟你的 AI 說「我要 push，幫我看缺了什麼」，它會檢查並告訴你怎麼補。',
    '  確定要照現在這樣送出：git push --no-verify',
  ].join('\n'));
  return 1;
}

/** 這次 commit 相對於 HEAD 動到的檔案。 */
function stagedFiles(repo) {
  if (!git.hasHead(repo)) return [];
  return git.out(['diff', '--cached', '--name-only', '-z'], { cwd: repo.root }).split('\0').filter(Boolean);
}

function runHook(cwd, { positional }) {
  // 編輯鎖的補鎖已經由 cli 在每個指令結尾做了；這裡只要讓它整個重做
  if (positional[0] === HOOK_RELOCK) return 0;
  if (positional[0] === HOOK_PRE_PUSH) return runPrePush(cwd);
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
  // 沒有任務卻在合併中：是使用者自己 git pull 或 git merge 後解衝突的 commit
  if (!task && fs.existsSync(path.join(repo.gitDir, 'MERGE_HEAD'))) throw new Blocked('commit-merge-no-task');
  // 專案起步時還沒有任務：只動到專案文件（脈絡文件、架構圖）的 commit 放行
  if (!task && onlyDocs(stagedFiles(repo), config)) return 0;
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
