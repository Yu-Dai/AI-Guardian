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
  require('../src/cli').main(args);
}
