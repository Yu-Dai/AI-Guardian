'use strict';

/** 編譯與 smoke test 共用：由 guardian 親自執行指令並把完整輸出存成證據，不採信 AI 的自述。 */

const path = require('path');
const { spawnSync } = require('child_process');
const { writeText, nowIso } = require('../lib/util');

const MS_PER_SEC = 1000;
const TAIL_LINES = 20;
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;

function safeName(name) {
  return String(name).replace(/[^\w.-]+/g, '_');
}

/**
 * @returns {{ok: boolean, timedOut: boolean, tail: string, evidence: string, durationMs: number}}
 */
function runCommand(repo, label, command, timeoutSec) {
  const startedAt = Date.now();
  const res = spawnSync(command, {
    cwd: repo.root,
    shell: true,
    encoding: 'utf8',
    timeout: timeoutSec * MS_PER_SEC,
    maxBuffer: MAX_OUTPUT_BYTES,
    windowsHide: true,
  });
  const durationMs = Date.now() - startedAt;
  const timedOut = Boolean(res.error && res.error.code === 'ETIMEDOUT');
  const output = `${res.stdout || ''}${res.stderr || ''}`;
  const evidence = path.join(repo.stateDir, 'evidence', `${safeName(label)}.log`);
  writeText(evidence, [
    `# 指令：${command}`,
    `# 時間：${nowIso()}　耗時：${durationMs} ms　結束碼：${res.status}${timedOut ? '（逾時）' : ''}`,
    '',
    output,
  ].join('\n'));

  const lines = output.trimEnd().split(/\r?\n/);
  let tail = lines.slice(-TAIL_LINES).join('\n');
  if (timedOut) tail += `\n（超過 ${timeoutSec} 秒逾時）`;
  if (res.error && !timedOut) tail += `\n（無法執行：${res.error.message}）`;
  return { ok: res.status === 0, timedOut, tail, evidence, durationMs };
}

module.exports = { runCommand };
