'use strict';

/** playbook：不帶名稱列出全部；帶名稱印出內容（專案有覆寫就印專案的）。 */

const { locate } = require('../lib/repo');
const playbook = require('../lib/playbook');

function runPlaybook(cwd, { positional }) {
  const repo = locate(cwd);
  const root = repo ? repo.root : null;
  const name = positional[0];
  if (!name) {
    console.log('[guardian] 可用的 playbook（guardian playbook <名稱> 印出內容）：');
    for (const n of playbook.names()) {
      const item = playbook.load(root, n);
      console.log(`  ${n.padEnd(14)}${playbook.titleOf(item.text)}${item.overridden ? '　[專案覆寫]' : ''}`);
    }
    return 0;
  }
  const item = playbook.load(root, name);
  if (!item) throw new Error(`沒有名為「${name}」的 playbook。可用的名稱：${playbook.names().join('、')}`);
  console.log(item.text.trimEnd());
  return 0;
}

module.exports = { runPlaybook };
