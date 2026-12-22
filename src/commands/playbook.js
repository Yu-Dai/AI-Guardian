'use strict';

/** playbook：不帶名稱列出全部；帶名稱印出內容（專案有覆寫就印專案的）。 */

const { locate } = require('../lib/repo');
const playbook = require('../lib/playbook');
const { loadConfig } = require('../lib/config');
const { projectDocState, STATE_UNFILLED } = require('../lib/projectdoc');
const { alignIntro } = require('../lib/guide');

const STARTING = ['align', 'onboard'];

/** 專案脈絡文件空白時，align 與 onboard 只有一個適用；拿到另一個就在開頭講。 */
function wrongStartingPlaybook(repo, name) {
  if (!repo || !STARTING.includes(name)) return null;
  const config = loadConfig(repo, { optional: true });
  if (!config || !config.projectDoc || projectDocState(repo.root, config.projectDoc) !== STATE_UNFILLED) return null;
  const intro = alignIntro(repo, config);
  if (intro.playbook === name) return null;
  return name === 'align'
    ? `[注意] 這個專案已經有自己的程式，適用的是 guardian playbook onboard（先調查再請使用者糾正），不是這一份。請改執行它。確定現有的檔案全都是參考資料、還沒有自己的程式時，才照下面這一份做。`
    : `[注意] 這個專案還沒有多少自己的程式，適用的是 guardian playbook align（先問使用者想做什麼），不是這一份。請改執行它。`;
}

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
  const hint = wrongStartingPlaybook(repo, name);
  if (hint) console.log(`${hint}\n`);
  console.log(item.text.trimEnd());
  return 0;
}

module.exports = { runPlaybook };
