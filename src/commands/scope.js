'use strict';

/** scope：範圍鎖定後唯一的擴大出口，必須附理由，紀錄會進報告與任務日誌。 */

const fs = require('fs');
const { requireRepo } = require('../lib/repo');
const { loadConfig } = require('../lib/config');
const { Blocked } = require('../lib/messages');
const { readTask, writeTask, audit } = require('../lib/state');
const { SCOPE_KINDS, SCOPE_LABELS, rewriteScope } = require('../lib/declaration');
const { normalize } = require('../lib/match');
const { writeText, nowIso } = require('../lib/util');

const MIN_REASON_LENGTH = 4;
// 一次涵蓋整個專案等於沒有範圍
const WHOLE_PROJECT_PATTERNS = ['**', '*', '', '.', '**/*'];

function runScope(cwd, { flags, positional }) {
  const repo = requireRepo(cwd);
  loadConfig(repo);
  const task = readTask(repo);
  if (!task) throw new Blocked('no-task', { command: 'guardian scope' });

  if (task.kind === 'lab') throw new Blocked('scope-usage', { detail: '實驗任務不需要宣告範圍。' });

  const [kind, ...rawPaths] = positional;
  const reason = typeof flags.reason === 'string' ? flags.reason.trim() : '';
  if (!SCOPE_KINDS.includes(kind)) {
    throw new Blocked('scope-usage', { detail: `第一個參數必須是 ${SCOPE_KINDS.join(' / ')}。` });
  }
  const paths = rawPaths.map(normalize);
  if (!paths.length) throw new Blocked('scope-usage', { detail: '沒有指定路徑。' });
  if (paths.some(p => WHOLE_PROJECT_PATTERNS.includes(p.replace(/\/$/, '')))) {
    throw new Blocked('scope-usage', { detail: '不能把整個專案宣告成範圍。' });
  }
  if (reason.length < MIN_REASON_LENGTH) {
    throw new Blocked('scope-usage', { detail: '缺少 --reason="<理由>"，或理由太短。' });
  }
  if (!task.scope) {
    throw new Blocked('scope-usage', { detail: '範圍還沒鎖定，直接編輯 .guardian/current-task.md 的清單即可。' });
  }

  const added = paths.filter(p => !task.scope[kind].includes(p));
  if (!added.length) {
    console.log('[guardian] 這些路徑已經在範圍內，沒有變更。');
    return 0;
  }
  task.scope[kind] = [...task.scope[kind], ...added];
  const entry = { at: nowIso(), kind, paths: added, reason };
  task.scopeLog.push(entry);
  writeTask(repo, task);

  if (fs.existsSync(repo.declarationPath)) {
    const logLine = `${entry.at}　${SCOPE_LABELS[kind]} +${added.join('、')}　理由：${reason}`;
    writeText(repo.declarationPath, rewriteScope(fs.readFileSync(repo.declarationPath, 'utf8'), task.scope, logLine));
  }
  audit(repo, 'scope-change', { task: task.id, kind, paths: added, reason });

  console.log(`[guardian] 範圍已擴大（${SCOPE_LABELS[kind]}）：${added.join('、')}`);
  console.log(`  理由：${reason}`);
  console.log('  這筆修改會出現在 check 報告與任務日誌。下一步：guardian check');
  return 0;
}

module.exports = { runScope };
