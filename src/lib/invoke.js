'use strict';

/**
 * 工具本體放在專案的 .guardian/tool/ 裡、跟著版控走：把專案拉下來的人不必另外安裝。
 * 這裡集中管理「指令怎麼打」：程式與範本裡一律寫 `guardian <指令>`，
 * 顯示給 AI 與使用者時轉成從專案根目錄就能執行的寫法。
 */

const fs = require('fs');
const path = require('path');

const TOOL_DIR = '.guardian/tool';
const TOOL_PARTS = ['bin', 'src', 'templates'];
// 工具是 CommonJS。專案自己的 package.json 若宣告 "type": "module"，沒有這個檔 Node 會把複本當成 ESM 而無法執行
const TOOL_PACKAGE_FILE = 'package.json';
// 工具複本的檔案清單：少了任何一個就退讓（bin/broken.js），不讓半套的工具把人卡住
const TOOL_MANIFEST_FILE = 'files.json';
const TOOL_PACKAGE_TEXT = `${JSON.stringify({ private: true, type: 'commonjs' }, null, 2)}\n`;
const PROJECT_BIN = `${TOOL_DIR}/bin/guardian.js`;
const PROJECT_INVOKE = `node ${PROJECT_BIN}`;
const SOURCE_ROOT = path.join(__dirname, '..', '..');
const COMMANDS = [
  'install', 'start', 'scope', 'check', 'audit', 'playbook', 'hook', 'finish', 'snapshot', 'restore',
  'daemon', 'status', 'worktree', 'sync', 'bypass', 'trust', 'ui', 'smoke', 'help', 'uninstall',
];
const COMMAND_RE = new RegExp(`(?<![\\w./-])guardian (${COMMANDS.join('|')})\\b`, 'g');

let projectForm = false;

function toProjectForm(text) {
  return text.replace(COMMAND_RE, `${PROJECT_INVOKE} $1`);
}

/** 寫進檔案的文字用這個：只有在以專案內的複本執行時才轉換。 */
function display(text) {
  return projectForm ? toProjectForm(text) : text;
}

function realpath(p) {
  try { return fs.realpathSync(p); } catch { return path.resolve(p); }
}

/** 目前執行的程式是不是 root 專案自己的那一份複本。 */
function runningFromProject(root) {
  return realpath(SOURCE_ROOT) === realpath(path.join(root, TOOL_DIR));
}

/** 目前執行的程式是不是某個專案裡的複本（不論那個專案的本機 git 建好了沒）。 */
function runningAsProjectCopy() {
  return realpath(SOURCE_ROOT).split(path.sep).slice(-2).join('/') === TOOL_DIR;
}

/** 之後所有印到終端機的文字，指令都轉成專案內的寫法。 */
function enableProjectForm() {
  if (projectForm) return;
  projectForm = true;
  for (const stream of [process.stdout, process.stderr]) {
    const write = stream.write.bind(stream);
    stream.write = (chunk, ...rest) => write(typeof chunk === 'string' ? toProjectForm(chunk) : chunk, ...rest);
  }
}

module.exports = {
  TOOL_MANIFEST_FILE,
  TOOL_DIR, TOOL_PARTS, TOOL_PACKAGE_FILE, TOOL_PACKAGE_TEXT, PROJECT_BIN, PROJECT_INVOKE, SOURCE_ROOT, COMMANDS,
  toProjectForm, display, runningFromProject, runningAsProjectCopy, enableProjectForm, realpath,
};
