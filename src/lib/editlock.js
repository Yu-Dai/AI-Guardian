'use strict';

/**
 * 編輯鎖（選用，預設關閉；設定檔的 editLock.enabled）。
 * 沒有進行中的任務時，把進版控的檔案設成唯讀：AI 沒有先 guardian start 就改檔，寫入會直接失敗。
 * 不綁 IDE，靠的是檔案系統的唯讀屬性。它是提醒，不是防線：改得掉權限的人就繞得過。
 *
 * 不鎖的檔案：保護路徑與 AGENTS.md（另有 hash 比對在管）、專案脈絡文件與架構圖（對齊階段沒有任務也要能寫）。
 * 鎖不到的事：新增檔案（那要鎖目錄，副作用太大）。
 */

const fs = require('fs');
const path = require('path');
const git = require('./git');
const { readTask } = require('./state');
const { matchesAny } = require('./match');
const { AGENTS_FILE } = require('./agents');
const { PROJECT_BIN, PROJECT_INVOKE } = require('./invoke');
const { readJson, writeJson, writeText } = require('./util');

const WRITE_BITS = 0o222;
const OWNER_WRITE = 0o200;
const HOOK_MARKER = '# ai-guardian-team edit-lock hook';
// git 換掉檔案（切分支、pull）之後新寫出的檔案是可寫的：這兩個 hook 負責補鎖
const RELOCK_HOOKS = ['post-checkout', 'post-merge'];
const HOOK_SCRIPT = [
  '#!/bin/sh',
  HOOK_MARKER,
  `[ -f ${PROJECT_BIN} ] || exit 0`,
  `${PROJECT_INVOKE} hook relock || exit 0`,
  '',
].join('\n');

const markerPath = repo => path.join(repo.stateDir, 'editlock.json');

function enabled(config) {
  return Boolean(config.editLock && config.editLock.enabled);
}

function lockableFiles(repo, config) {
  const skip = [...config.protectedPaths, '.guardian/', AGENTS_FILE, config.projectDoc, config.archMap].filter(Boolean);
  return git.git(['ls-files', '-z'], { cwd: repo.root }).split('\0')
    .filter(f => f && !matchesAny(f, skip));
}

/** @returns {number} 實際改了權限的檔案數 */
function apply(repo, config, locked) {
  let changed = 0;
  for (const file of lockableFiles(repo, config)) {
    const full = path.join(repo.root, file);
    let stat;
    try { stat = fs.lstatSync(full); } catch { continue; }
    if (!stat.isFile()) continue;
    const mode = locked ? stat.mode & ~WRITE_BITS : stat.mode | OWNER_WRITE;
    if (mode === stat.mode) continue;
    try { fs.chmodSync(full, mode); changed += 1; } catch { /* 改不了的檔案不影響其他檔案 */ }
  }
  return changed;
}

function ensureHooks(repo) {
  for (const name of RELOCK_HOOKS) {
    const hookPath = path.join(repo.commonDir, 'hooks', name);
    if (fs.existsSync(hookPath)) {
      // 別人的 hook 不覆蓋；少了它只是切分支後要等下一個 guardian 指令才補鎖
      if (!fs.readFileSync(hookPath, 'utf8').includes(HOOK_MARKER)) continue;
      if (fs.readFileSync(hookPath, 'utf8') === HOOK_SCRIPT) continue;
    }
    writeText(hookPath, HOOK_SCRIPT);
    try { fs.chmodSync(hookPath, 0o755); } catch { /* Windows 不需要 */ }
  }
}

/**
 * 讓檔案的唯讀狀態符合現況：啟用且沒有任務就鎖，其餘情況解鎖。每個指令的開頭與結尾各呼叫一次。
 * @param {{force?: boolean}} options force：不看上次的紀錄，整個重做（git 剛換過檔案時）
 * @returns {'locked'|'unlocked'|null} 這次有改變狀態時回傳新狀態
 */
function reconcile(repo, config, { force = false } = {}) {
  const on = enabled(config);
  const marker = readJson(markerPath(repo));
  // 從沒啟用過的專案：什麼都不碰
  if (!on && !marker) return null;
  const want = on && !readTask(repo);
  const head = git.hasHead(repo) ? git.out(['rev-parse', 'HEAD'], { cwd: repo.root }) : null;
  // SVN 的 update 不會動 git 的 HEAD，沒辦法從紀錄看出檔案被換過：每次都重做
  const fresh = marker && marker.locked === want && marker.head === head && config.vcs !== 'svn';
  if (fresh && !force) return null;
  if (on) ensureHooks(repo);
  apply(repo, config, want);
  writeJson(markerPath(repo), { locked: want, head });
  return !marker || marker.locked !== want ? (want ? 'locked' : 'unlocked') : null;
}

/** 會直接寫入進版控檔案的指令（還原、安裝、信任）執行前先解鎖；結尾的 reconcile 會再鎖回去。 */
function release(repo, config) {
  if (!readJson(markerPath(repo))) return;
  apply(repo, config, false);
  writeJson(markerPath(repo), { locked: false, head: null });
}

module.exports = { enabled, reconcile, release };
