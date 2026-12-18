'use strict';

/**
 * 每個人本機才有、不進版控的三樣東西：pre-commit hook、.git/info/exclude 的項目、保護內容的 hash 紀錄。
 * install 會建立；把專案拉下來的人沒跑過 install，所以每個指令開頭都檢查一次，缺了就補。
 */

const fs = require('fs');
const path = require('path');
const { recordManifest, hasManifest } = require('./protect');
const { PROJECT_BIN, PROJECT_INVOKE } = require('./invoke');
const { writeText } = require('./util');

const HOOK_MARKER = '# ai-guardian-team managed hook';
const EXCLUDE_ENTRIES = ['.guardian/current-task.md', '.guardian/report.md', '.guardian/audit-brief.md', '.guardian/audit-result.md'];
// hook 的工作目錄是工作區根目錄，用相對路徑：專案搬位置、換電腦、開 worktree 都不用重裝
// 取出沒有 guardian 的舊版本時不擋
const HOOK_SCRIPT = [
  '#!/bin/sh',
  HOOK_MARKER,
  `[ -f ${PROJECT_BIN} ] || exit 0`,
  `exec ${PROJECT_INVOKE} hook pre-commit`,
  '',
].join('\n');

function ensureExcludes(repo, report) {
  const file = path.join(repo.commonDir, 'info', 'exclude');
  const existing = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const lines = existing.split(/\r?\n/);
  const missing = EXCLUDE_ENTRIES.filter(e => !lines.includes(e));
  if (!missing.length) return;
  const prefix = existing && !existing.endsWith('\n') ? '\n' : '';
  writeText(file, existing + prefix + missing.join('\n') + '\n');
  report.push('把進行中的宣告檔、報告檔與審查檔加入 .git/info/exclude');
}

function ensureHook(repo, report) {
  const hookPath = path.join(repo.commonDir, 'hooks', 'pre-commit');
  if (fs.existsSync(hookPath)) {
    const existing = fs.readFileSync(hookPath, 'utf8');
    if (existing === HOOK_SCRIPT) return;
    if (!existing.includes(HOOK_MARKER)) {
      if (existing.includes(`${PROJECT_BIN} hook pre-commit`)) return;
      report.push(`[注意] 已存在別的 pre-commit hook，未覆蓋。請手動在該 hook 內加上：${PROJECT_INVOKE} hook pre-commit || exit 1`);
      return;
    }
  }
  writeText(hookPath, HOOK_SCRIPT);
  try { fs.chmodSync(hookPath, 0o755); } catch { /* Windows 不需要 */ }
  report.push('安裝 pre-commit hook（只比對戳記）');
}

/** 沒有紀錄代表這份工作目錄第一次使用：以拉下來的內容為準。 */
function ensureManifest(repo, config, report) {
  if (hasManifest(repo)) return;
  recordManifest(repo, config);
  report.push('記錄保護內容的 hash（以目前的內容為準）');
}

/** @returns {string[]} 這次補了什麼 */
function ensureLocal(repo, config) {
  const report = [];
  ensureExcludes(repo, report);
  ensureHook(repo, report);
  ensureManifest(repo, config, report);
  return report;
}

module.exports = { ensureExcludes, ensureHook, ensureLocal };
