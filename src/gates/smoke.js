'use strict';

/**
 * 第 5 關：smoke test。
 * driver 的驗證分三級：編譯通過（第 4 關）、主機端腳本（level=host，這裡執行）、
 * 上板驗證（level=manual，機器跑不了，標記為待人工確認，不擋但會留在報告與日誌）。
 */

const { runCommand } = require('./runner');
const { pass, fail, skip } = require('./result');

const LEVEL_MANUAL = 'manual';
const DEFAULT_TIMEOUT_SEC = 300;

function run(ctx) {
  const items = ctx.config.smoke || [];
  if (!items.length) return skip('未設定 smoke test（.guardian/config.json 的 smoke）');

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
