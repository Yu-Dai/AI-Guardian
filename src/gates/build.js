'use strict';

/** 第 4 關：編譯。 */

const { runCommand } = require('./runner');
const { pass, fail, skip } = require('./result');

function run(ctx) {
  const { command, timeoutSec } = ctx.config.build;
  if (!command) return skip('未設定編譯指令（.guardian/config.json 的 build.command）');
  const result = runCommand(ctx.repo, 'build', command, timeoutSec);
  if (!result.ok) {
    return fail('build', 'build-failed', { command, detail: result.tail, evidence: result.evidence });
  }
  return pass([`編譯通過（${result.durationMs} ms），輸出：${result.evidence}`]);
}

module.exports = { id: 'build', title: '編譯', run };
