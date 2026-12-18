'use strict';

const path = require('path');
const git = require('./git');
const { Blocked } = require('./messages');

/** 所有 guardian 用到的路徑集中在這裡，其他模組不自己拼路徑。 */
function locate(cwd) {
  const info = git.locate(cwd);
  if (!info) return null;
  const guardianDir = path.join(info.root, '.guardian');
  return {
    ...info,
    guardianDir,
    configPath: path.join(guardianDir, 'config.json'),
    declarationPath: path.join(guardianDir, 'current-task.md'),
    reportPath: path.join(guardianDir, 'report.md'),
    auditBriefPath: path.join(guardianDir, 'audit-brief.md'),
    auditResultPath: path.join(guardianDir, 'audit-result.md'),
    logsDir: path.join(guardianDir, 'logs'),
    // 每個 worktree 各自的狀態
    stateDir: path.join(info.gitDir, 'guardian'),
    // 所有 worktree 共用的狀態
    sharedDir: path.join(info.commonDir, 'guardian'),
  };
}

function requireRepo(cwd) {
  const repo = locate(cwd);
  if (!repo) throw new Blocked('not-installed');
  return repo;
}

module.exports = { locate, requireRepo };
