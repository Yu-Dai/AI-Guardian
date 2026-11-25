'use strict';

/** 專案脈絡文件（預設 PROJECT.md）：跨 session 與交接時讓 AI 與人掌握專案方向。由 AI 維護，不列入保護路徑。 */

const fs = require('fs');
const path = require('path');
const { writeText } = require('./util');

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

module.exports = { ensureProjectDoc, projectDocState, STATE_OK, STATE_MISSING, STATE_UNFILLED };
