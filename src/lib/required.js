'use strict';

/**
 * guardian 放進專案、別人拉下來必須拿得到的檔案，以及它們是不是真的進了版控。
 * help push（送出前問）與 pre-push hook（真的送出時）用同一份檢查。
 */

const fs = require('fs');
const path = require('path');
const git = require('./git');
const invoke = require('./invoke');
const agents = require('./agents');
const { LAUNCHER_FILES } = require('./console');
const { readJson } = require('./util');

function requiredFiles(repo) {
  const toolRoot = path.join(repo.root, invoke.TOOL_DIR);
  const manifest = readJson(path.join(toolRoot, invoke.TOOL_MANIFEST_FILE), []);
  return [
    '.guardian/config.json', agents.AGENTS_FILE, ...LAUNCHER_FILES,
    `${invoke.TOOL_DIR}/${invoke.TOOL_MANIFEST_FILE}`, ...manifest.map(f => `${invoke.TOOL_DIR}/${f}`),
  ];
}

/**
 * @param {{committed?: boolean}} options committed：看已經提交的內容（要被送出的那一份），不看暫存區
 * @returns {{missing: string[], untracked: string[], ignored: string[]}}
 *   missing：檔案不存在；untracked：檔案在、但不在版控裡；ignored：untracked 當中被 .gitignore 排除的
 */
function checkRequired(repo, { committed = false } = {}) {
  const required = requiredFiles(repo);
  const listing = committed
    ? git.git(['ls-tree', '-r', '-z', '--name-only', 'HEAD'], { cwd: repo.root })
    : git.git(['ls-files', '-z'], { cwd: repo.root });
  const tracked = new Set(listing.split('\0'));
  const missing = required.filter(f => !fs.existsSync(path.join(repo.root, f)));
  const untracked = required.filter(f => !missing.includes(f) && !tracked.has(f));
  const ignored = untracked.filter(f => git.run(['check-ignore', '-q', '--', f], { cwd: repo.root }).status === 0);
  return { missing, untracked, ignored };
}

module.exports = { requiredFiles, checkRequired };
