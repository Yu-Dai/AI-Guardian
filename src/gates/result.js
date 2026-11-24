'use strict';

const STATUS_PASS = 'pass';
const STATUS_FAIL = 'fail';
const STATUS_SKIP = 'skip';

/**
 * 每一關回傳同一種結構：
 *   status   pass / fail / skip
 *   ruleId   失敗的規則代號（用來計算「同一條規則連續失敗幾次」）
 *   messageId + vars  對應 templates/messages.md 的訊息
 *   notes    寫進報告的補充說明（警告、降級紀錄、待人工確認…）
 */
function pass(notes = []) {
  return { status: STATUS_PASS, notes };
}

function skip(reason, notes = []) {
  return { status: STATUS_SKIP, notes: [reason, ...notes] };
}

function fail(ruleId, messageId, vars, notes = []) {
  return { status: STATUS_FAIL, ruleId, messageId, vars, notes };
}

module.exports = { STATUS_PASS, STATUS_FAIL, STATUS_SKIP, pass, skip, fail };
