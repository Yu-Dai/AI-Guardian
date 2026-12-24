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
const hookScript = name => [
  '#!/bin/sh',
  HOOK_MARKER,
  `[ -f ${PROJECT_BIN} ] || exit 0`,
  `exec ${PROJECT_INVOKE} hook ${name}`,
  '',
].join('\n');
const HOOK_PRE_COMMIT = 'pre-commit';
// 送出前檢查 guardian 的檔案有沒有漏：漏了，拉下專案的人會拿到不完整的工具
const HOOK_PRE_PUSH = 'pre-push';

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

function ensureOneHook(repo, report, name, label, { required }) {
  const hookPath = path.join(repo.commonDir, 'hooks', name);
  const script = hookScript(name);
  if (fs.existsSync(hookPath)) {
    const existing = fs.readFileSync(hookPath, 'utf8');
    if (existing === script) return;
    if (!existing.includes(HOOK_MARKER)) {
      if (existing.includes(`${PROJECT_BIN} hook ${name}`)) return;
      // 送出前的檢查只是多一層保險（別的工具如 Git LFS 也會用這個 hook）：已經有就不打擾
      if (required) report.push(`[注意] 已存在別的 ${name} hook，未覆蓋。請手動在該 hook 內加上：${PROJECT_INVOKE} hook ${name} || exit 1`);
      return;
    }
  }
  writeText(hookPath, script);
  try { fs.chmodSync(hookPath, 0o755); } catch { /* Windows 不需要 */ }
  report.push(label);
}

function ensureHook(repo, report) {
  ensureOneHook(repo, report, HOOK_PRE_COMMIT, '安裝 pre-commit hook（只比對戳記）', { required: true });
  ensureOneHook(repo, report, HOOK_PRE_PUSH, '安裝 pre-push hook（送出前檢查 guardian 的檔案有沒有漏）', { required: false });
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
