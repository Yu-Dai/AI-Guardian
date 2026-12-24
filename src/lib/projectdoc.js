'use strict';

/** 專案脈絡文件（預設 PROJECT.md）：跨 session 與交接時讓 AI 與人掌握專案方向。由 AI 維護，不列入保護路徑。 */

const fs = require('fs');
const path = require('path');
const { writeText, writeJson, readJson, nowIso } = require('./util');

const TEMPLATE_PATH = path.join(__dirname, '..', '..', 'templates', 'project.md');
// 模板裡的這個標記還在，代表還沒有人填寫
const UNFILLED_MARKER = 'guardian:project-template';
const STATE_OK = 'ok';
const STATE_MISSING = 'missing';
const STATE_UNFILLED = 'unfilled';

/** @returns {boolean} 是否建立了新檔。已存在的檔案一律不動。 */
function ensureProjectDoc(root, relative) {
  const file = path.join(root, relative);
  if (fs.existsSync(file)) return false;
  writeText(file, fs.readFileSync(TEMPLATE_PATH, 'utf8'));
  return true;
}

function projectDocState(root, relative) {
  const file = path.join(root, relative);
  if (!fs.existsSync(file)) return STATE_MISSING;
  return fs.readFileSync(file, 'utf8').includes(UNFILLED_MARKER) ? STATE_UNFILLED : STATE_OK;
}

// 「脈絡文件空白，但使用者表示不需要對齊」的紀錄，每份工作目錄各自一份
const alignRecordPath = repo => path.join(repo.sharedDir, 'align.json');

/**
 * 使用者說過不需要對齊，或這個專案已經有收尾過的任務（任務日誌進版控，別人拉下來也看得到）：
 * 第二個人不用再回答一次同樣的問題。
 */
function alignSkipped(repo) {
  if (readJson(alignRecordPath(repo))) return true;
  return fs.existsSync(repo.logsDir) && fs.readdirSync(repo.logsDir).some(f => f.endsWith('.md'));
}

function recordAlignSkipped(repo) {
  writeJson(alignRecordPath(repo), { skipped: true, at: nowIso() });
}

module.exports = { alignSkipped, recordAlignSkipped, ensureProjectDoc, projectDocState, STATE_OK, STATE_MISSING, STATE_UNFILLED };
