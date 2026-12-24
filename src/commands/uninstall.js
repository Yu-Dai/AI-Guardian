'use strict';

/**
 * uninstall：解除安裝。第一次執行只列出會移除與保留的東西並停下來，
 * 要 AI 給使用者看過、取得同意後帶 --approved 才真的執行（和 finish 的同意關卡同一個做法）。
 */

const path = require('path');
const { requireRepo } = require('../lib/repo');
const { loadConfig } = require('../lib/config');
const { Blocked } = require('../lib/messages');
const uninstall = require('../lib/uninstall');
const { writeJson, readJson } = require('../lib/util');

const shownPath = repo => path.join(repo.stateDir, 'uninstall-shown.json');
const bullets = (items, empty) => (items.length ? items.map(i => `  - ${i}`).join('\n') : `  ${empty}`);

function describe(todo) {
  return [
    '會從專案移除（提交成一筆 commit，之後可以還原）：',
    bullets(todo.remove, '（沒有）'),
    ...(todo.edit.length ? ['會修改：', bullets(todo.edit)] : []),
    '會保留（這些是使用者自己的內容）：',
    bullets(todo.keep, '（沒有；這次連專案脈絡文件與架構圖也一起移除）'),
    '會清掉這台電腦上的：',
    bullets(todo.local),
  ].join('\n');
}

function printDone(result) {
  console.log('[guardian] 已解除安裝。');
  console.log(result.commit ? `  移除的內容提交在 ${result.commit}（只在本機，還沒送出）。` : '  沒有需要提交的變更。');
  if (result.kept.length) console.log(`  保留了：${result.kept.join('、')}`);
  console.log('  其他同事拉到這筆 commit 之後，專案就不再有 guardian；他們電腦上殘留的 git hook 會自動失效。');
  if (result.commit) console.log(`  反悔的話：git revert ${result.commit}，就會把 guardian 放回來。`);
}

/** 記下使用者看到的是哪一份清單（help uninstall 列出的也算） */
function markShown(repo, all) {
  writeJson(shownPath(repo), { all });
}

function runUninstall(cwd, { flags }) {
  const repo = requireRepo(cwd);
  const config = loadConfig(repo);
  const options = { all: Boolean(flags.all) };
  const todo = uninstall.plan(repo, config, options);
  if (todo.blocker) throw new Blocked('uninstall-blocked', { detail: todo.blocker });
  // 使用者看過的清單要和這次要執行的是同一份：看過「保留文件」的版本，不能拿來執行「全部移除」
  const record = readJson(shownPath(repo));
  const shown = Boolean(record) && record.all === options.all;
  if (!flags.approved || !shown) {
    markShown(repo, options.all);
    throw new Blocked('uninstall-approval', {
      detail: describe(todo), flag: options.all ? ' --all' : '',
      premature: !flags.approved ? ''
        : record ? `使用者看過的是${record.all ? '「全部移除」' : '「保留專案脈絡文件與架構圖」'}的清單，和這次要執行的不一樣，所以 --approved 不算數。下面是這次會做的事：\n`
          : '使用者還沒看過會移除什麼，所以 --approved 不算數。\n',
    });
  }
  printDone(uninstall.execute(repo, config, options));
  return 0;
}

module.exports = { runUninstall, describe, markShown };
