'use strict';

/** smoke：AI 自己維護「怎麼確認做出來的東西真的能動」的指令清單。check 的第 5 關會逐條執行。 */

const { requireRepo } = require('../lib/repo');
const { loadConfig } = require('../lib/config');
const { Blocked } = require('../lib/messages');
const { readTask, audit } = require('../lib/state');
const { runCommand } = require('../gates/runner');
const smoke = require('../lib/smoke');

const ADD_TIMEOUT_SEC = 300;

function list(repo, config) {
  const items = smoke.all(repo, config);
  if (!items.length) {
    console.log('[guardian] 還沒有任何 smoke test。');
    console.log('  新增：guardian smoke add "<名稱>" "<指令>"（指令成功時結束碼是 0）');
    return 0;
  }
  console.log('[guardian] smoke test（check 的第 5 關會逐條執行）：');
  for (const s of items) {
    const where = s.source === 'config' ? '設定檔，只有使用者能改' : '由你維護';
    console.log(`  - ${s.name}：${s.level === smoke.LEVEL_MANUAL ? '（人工確認，不會自動執行）' : s.command}　[${where}]`);
  }
  return 0;
}

function add(repo, config, [name, command]) {
  if (!name || !command) throw new Blocked('smoke-usage', { detail: '新增要給名稱與指令兩個參數。' });
  const own = smoke.readOwn(repo);
  if (smoke.all(repo, config).some(s => s.name === name)) {
    throw new Blocked('smoke-usage', { detail: `已經有一條叫「${name}」的 smoke test。要換掉它，先 guardian smoke remove "${name}"。` });
  }
  // 先當場跑一次：跑不過的指令收進來，下一次 check 一定卡住
  const result = runCommand(repo, `smoke-add-${name}`, command, ADD_TIMEOUT_SEC);
  if (!result.ok) throw new Blocked('smoke-add-failed', { name, command, detail: result.tail, evidence: result.evidence });
  smoke.writeOwn(repo, [...own, { name, command, level: 'host' }]);
  audit(repo, 'smoke-add', { name, command });
  console.log(`[guardian] 已新增 smoke test「${name}」（剛剛執行通過，${result.durationMs} ms）。之後每次 check 都會執行。`);
  console.log(`  清單存在 ${smoke.SMOKE_FILE}，會跟著這次任務一起提交，不用另外宣告範圍。`);
  return 0;
}

function remove(repo, config, [name]) {
  if (!name) throw new Blocked('smoke-usage', { detail: '移除要給名稱。' });
  const own = smoke.readOwn(repo);
  if (!own.some(s => s.name === name)) {
    const locked = smoke.all(repo, config).some(s => s.name === name && s.source === 'config');
    throw new Blocked('smoke-usage', {
      detail: locked ? `「${name}」寫在設定檔裡，只有使用者能改。` : `找不到叫「${name}」的 smoke test（guardian smoke 列出全部）。`,
    });
  }
  smoke.writeOwn(repo, own.filter(s => s.name !== name));
  audit(repo, 'smoke-remove', { name });
  console.log(`[guardian] 已移除 smoke test「${name}」。`);
  return 0;
}

function runSmoke(cwd, { positional }) {
  const repo = requireRepo(cwd);
  const config = loadConfig(repo);
  const [action, ...rest] = positional;
  if (!action || action === 'list') return list(repo, config);
  if (!['add', 'remove'].includes(action)) throw new Blocked('smoke-usage', { detail: `不認得的動作：${action}。` });
  // 清單是進版控的檔案：在任務裡改，才會跟著任務一起檢查與提交
  if (!readTask(repo)) throw new Blocked('no-task', { command: `guardian smoke ${action}` });
  return action === 'add' ? add(repo, config, rest) : remove(repo, config, rest);
}

module.exports = { runSmoke };
