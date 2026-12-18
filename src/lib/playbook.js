'use strict';

/**
 * Playbook：寫得下來、但程式判定不了對錯的做法（對談、設計、審查要看什麼）。
 * 內建的放在 templates/playbooks/，專案可在 .guardian/playbooks/ 放同名檔案整份覆寫，調整做法不用改程式。
 * 指令的回傳以名稱指向它，AI 用 guardian playbook <名稱> 取得內容。
 */

const fs = require('fs');
const path = require('path');

const BUILTIN_DIR = path.join(__dirname, '..', '..', 'templates', 'playbooks');
const OVERRIDE_RELATIVE = path.join('.guardian', 'playbooks');
const EXT = '.md';

function names() {
  return fs.readdirSync(BUILTIN_DIR)
    .filter(f => f.endsWith(EXT))
    .map(f => f.slice(0, -EXT.length))
    .sort();
}

/** 第一行標題（去掉「# Playbook：」）當成清單上的說明。 */
function titleOf(text) {
  const first = text.split(/\r?\n/).find(l => l.startsWith('# ')) || '';
  return first.replace(/^#\s*(Playbook[:：]\s*)?/, '').trim();
}

/** @returns {{name: string, text: string, overridden: boolean} | null} 不認得的名稱回傳 null */
function load(root, name) {
  if (!names().includes(name)) return null;
  const override = root ? path.join(root, OVERRIDE_RELATIVE, name + EXT) : null;
  if (override && fs.existsSync(override)) {
    return { name, text: fs.readFileSync(override, 'utf8'), overridden: true };
  }
  return { name, text: fs.readFileSync(path.join(BUILTIN_DIR, name + EXT), 'utf8'), overridden: false };
}

module.exports = { names, load, titleOf };
