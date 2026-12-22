'use strict';

/**
 * 第 5 關：smoke test。清單來自 AI 維護的 .guardian/smoke.json 與設定檔的 smoke（見 lib/smoke.js）。
 * level=host 的指令在這裡執行；level=manual 是機器跑不了、只能由人確認的項目，不擋但會留在報告與日誌。
 */

const { runCommand } = require('./runner');
const { pass, fail, skip } = require('./result');

const smoke = require('../lib/smoke');

const { LEVEL_MANUAL } = smoke;
const DEFAULT_TIMEOUT_SEC = 300;

function run(ctx) {
  const items = smoke.all(ctx.repo, ctx.config);
  if (!items.length) return skip('還沒有任何 smoke test');

  const notes = [];
  for (const item of items) {
    const name = item.name || item.command;
    if (item.level === LEVEL_MANUAL) {
      notes.push(`待人工確認：${name}`);
      continue;
    }
    const result = runCommand(ctx.repo, `smoke-${name}`, item.command, item.timeoutSec || DEFAULT_TIMEOUT_SEC);
    if (!result.ok) {
      return fail(`smoke:${name}`, 'smoke-failed', {
        name, command: item.command, detail: result.tail, evidence: result.evidence,
      }, notes);
    }
    notes.push(`通過：${name}（${result.durationMs} ms），輸出：${result.evidence}`);
  }
  return pass(notes);
}

module.exports = { id: 'smoke', title: 'smoke test', run };
