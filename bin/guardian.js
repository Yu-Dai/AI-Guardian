#!/usr/bin/env node
'use strict';

/**
 * AI Guardian 的唯一進入點（純 Node.js，沒有任何相依套件，不連網）。
 * 用法：node guardian.js <指令>。常用指令：
 *   install  替專案安裝：把這套工具複製到專案的 .guardian/tool/、在 AGENTS.md 寫入流程說明、
 *            安裝 git 的 pre-commit hook，並把寫入的檔案提交成一筆 commit。只動專案資料夾內的東西。
 *   start / check / audit / finish  一個 AI 任務的開始、本機檢查、隔離審查與收尾。
 *   status   專案現況與下一步。
 * 完整指令表見 src/cli.js 的 HELP。
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const PROJECT_BIN = path.join('.guardian', 'tool', 'bin', 'guardian.js');
const args = process.argv.slice(2);

/** 專案裡有自己的那一份工具時一律用它，同一個專案才不會有兩個版本在跑；install 例外（它負責更新那一份）。 */
function findProjectBin() {
  let dir = process.cwd();
  for (;;) {
    const candidate = path.join(dir, PROJECT_BIN);
    if (fs.existsSync(candidate)) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

const projectBin = args[0] === 'install' ? null : findProjectBin();
if (projectBin && fs.realpathSync(projectBin) !== fs.realpathSync(__filename)) {
  const res = spawnSync(process.execPath, [projectBin, ...args], { stdio: 'inherit' });
  process.exitCode = res.status === null ? 1 : res.status;
} else {
  runHere();
}

/** 執行這一份工具。它是專案內的複本而且不完整時，改走退路（見 broken.js），不讓使用者卡在半套的狀態。 */
function runHere() {
  const toolRoot = path.join(__dirname, '..');
  const isProjectCopy = path.basename(toolRoot) === 'tool' && path.basename(path.dirname(toolRoot)) === '.guardian';
  let broken = null;
  try { broken = require('./broken'); } catch { /* 連退路都不見了：下面載入失敗時只能印最基本的說明 */ }
  if (isProjectCopy && broken && args[0] !== 'install') {
    const missing = broken.missingFiles(toolRoot);
    if (missing.length) {
      process.exitCode = broken.retreat(toolRoot, args, missing);
      return;
    }
  }
  let cli;
  try {
    cli = require('../src/cli');
  } catch (e) {
    if (!isProjectCopy) throw e;
    if (broken) process.exitCode = broken.retreat(toolRoot, args, [], e.message.split('\n')[0]);
    else {
      console.error('[guardian 無法運作] 這個專案裡的 guardian 檔案不完整。告訴使用者這件事，然後照一般方式繼續開發。');
      process.exitCode = args[0] === 'hook' ? 0 : 1;
    }
    return;
  }
  cli.main(args);
}
