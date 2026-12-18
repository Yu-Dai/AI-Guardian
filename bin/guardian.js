#!/usr/bin/env node
'use strict';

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
