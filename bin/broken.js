'use strict';

/**
 * 專案裡的工具複本不完整時（有人漏上檔案、合併時弄丟）的退路。
 * 這個檔案只用 Node 內建模組，不依賴 src/：它要在其他檔案都壞掉時還能執行。
 * 原則是退讓：不上鎖、不擋提交、把已經上的鎖解開，並用白話說明現在的狀況。寧可少一次檢查，也不要把人卡死。
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const MANIFEST = 'files.json';
const OWNER_WRITE = 0o200;
const MAX_LISTED = 8;

/** @returns {string[]} 清單上有、實際上不存在的檔案。沒有清單（舊版安裝）就當成完整 */
function missingFiles(toolRoot) {
  let listed;
  try {
    listed = JSON.parse(fs.readFileSync(path.join(toolRoot, MANIFEST), 'utf8'));
  } catch {
    return [];
  }
  if (!Array.isArray(listed)) return [];
  return listed.filter(f => !fs.existsSync(path.join(toolRoot, f)));
}

/** 把進版控的檔案改回可寫：編輯鎖可能在工具壞掉之前就鎖上了 */
function unlockTrackedFiles(projectRoot) {
  const res = spawnSync('git', ['ls-files', '-z'], { cwd: projectRoot, encoding: 'utf8', windowsHide: true });
  if (res.status !== 0 || !res.stdout) return;
  for (const file of res.stdout.split('\0')) {
    if (!file) continue;
    try {
      const full = path.join(projectRoot, file);
      const stat = fs.lstatSync(full);
      if (stat.isFile() && !(stat.mode & OWNER_WRITE)) fs.chmodSync(full, stat.mode | OWNER_WRITE);
    } catch { /* 改不了的檔案不影響其他檔案 */ }
  }
}

/**
 * @param {string} toolRoot 專案內的工具目錄
 * @param {string[]} args 這次的指令
 * @param {string[]} missing 缺的檔案（可以是空的：載入時才發現壞掉）
 * @param {string} [detail] 載入失敗時的原始錯誤
 * @returns {number} 結束碼
 */
function retreat(toolRoot, args, missing, detail) {
  const projectRoot = path.resolve(toolRoot, '..', '..');
  unlockTrackedFiles(projectRoot);
  // git hook 呼叫的：不出聲地放行，不擋使用者的 commit、切分支與合併
  if (args[0] === 'hook') return 0;
  const lines = [
    '[guardian 無法運作] 這個專案裡的 guardian 檔案不完整。',
    '■ 現況',
    missing.length
      ? `  .guardian/tool/ 少了 ${missing.length} 個檔案：${missing.slice(0, MAX_LISTED).join('、')}${missing.length > MAX_LISTED ? ' 等' : ''}`
      : `  .guardian/tool/ 的程式載入失敗：${detail || '原因不明'}`,
    '  多半是把專案送出時漏了檔案，或合併時弄丟了。',
    '  guardian 已經退讓：檔案沒有上鎖、commit 不會被擋，但也不會做任何檢查。',
    '■ 下一步',
    '  把上面這段現況告訴使用者，然後照一般方式繼續開發，不用執行 guardian 的指令（專案脈絡文件沒填也不用先填）。',
    '  改完之後要不要 commit，問使用者。',
    '  要恢復 guardian：請原本安裝的人把完整的 .guardian/tool/ 送出再拉下來，或在這個專案重新安裝一次。',
    '■ 禁止的捷徑',
    '  不要自己動手修或補 .guardian/tool/ 裡的檔案。',
  ];
  console.error(lines.join('\n'));
  return 1;
}

module.exports = { MANIFEST, missingFiles, retreat };
