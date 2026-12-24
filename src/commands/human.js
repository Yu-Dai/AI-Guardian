'use strict';

/** 只能由人執行的指令：bypass（繞過關卡）與 trust（重新信任保護檔案）。兩者都會寫入稽核紀錄。 */

const git = require('../lib/git');
const { requireRepo } = require('../lib/repo');
const { loadConfig } = require('../lib/config');
const { requireHuman } = require('../lib/human');
const agents = require('../lib/agents');
const { readTask, addStamp, audit } = require('../lib/state');
const { recordManifest, verifyManifest, fileOf } = require('../lib/protect');

const MIN_REASON_LENGTH = 4;
const PROBLEM_LABELS = { modified: '內容被改動', missing: '檔案不見了', hidden: '檔案還在，但被移出版控或被 .gitignore 排除（guardian help push 會說怎麼處理）', untrusted: '新出現、尚未信任' };

async function runBypass(cwd, { flags }) {
  const repo = requireRepo(cwd);
  const config = loadConfig(repo);
  const reason = typeof flags.reason === 'string' ? flags.reason.trim() : '';
  await requireHuman('guardian bypass', '即將為「目前工作區的內容」發出繞過戳記，之後這份內容可以直接 commit、也能通過 finish 的檢查。');
  if (reason.length < MIN_REASON_LENGTH) throw new Error('請附上理由：guardian bypass --reason="<為什麼要繞過>"');

  const task = readTask(repo);
  const tree = git.worktreeTree(repo);
  addStamp(repo, { tree, task: task ? task.id : null, mode: config.mode, bypass: true, reason });
  // 已經用 --no-verify 提交的 commit 也一併補上，否則 finish 仍會擋
  if (git.hasHead(repo)) {
    const range = task ? `${task.baseCommit}..HEAD` : 'HEAD -1';
    const commits = git.out(['rev-list', ...range.split(' ')], { cwd: repo.root }).split('\n').filter(Boolean);
    const trees = new Set(commits.map(sha => git.treeOf(repo, sha)));
    trees.delete(tree);
    for (const t of trees) addStamp(repo, { tree: t, task: task ? task.id : null, mode: config.mode, bypass: true, reason });
  }
  audit(repo, 'bypass', { task: task ? task.id : null, tree, reason });
  console.log('[guardian] 已發出繞過戳記並寫入稽核紀錄。現在可以 git add -A && git commit。');
  return 0;
}

async function runTrust(cwd) {
  const repo = requireRepo(cwd);
  const config = loadConfig(repo);
  const issues = verifyManifest(repo, config);
  if (!issues.length) {
    console.log('[guardian] 保護檔案與紀錄一致，沒有需要重新信任的項目。');
    return 0;
  }
  // 任務進行中提交保護檔案，會讓它們變成「這個任務改的」而被範圍比對擋下
  if (readTask(repo)) throw new Error('這個目錄有進行中的任務，請等任務結束（guardian finish）後再執行 guardian trust。');
  const listing = issues.map(i => `  - ${i.file}（${PROBLEM_LABELS[i.problem]}）`).join('\n');
  await requireHuman('guardian trust', `以下保護檔案與紀錄不一致，確認後會以目前的內容為準：\n${listing}`);
  const committed = acceptProtected(repo, config, issues);
  console.log('[guardian] 已更新保護檔案的 hash 紀錄。');
  if (committed.length) console.log(`  已提交：${committed.join('、')}`);
  return 0;
}

/**
 * 以保護檔案目前的內容為準：更新 hash 紀錄、提交、寫入稽核紀錄。呼叫前必須已經確認是人在操作。
 * trust 指令與控制台（guardian ui）共用。
 * @param {object} extra 併入稽核紀錄的欄位（例如從哪裡操作）
 * @returns {string[]} 這次提交的檔案
 */
function acceptProtected(repo, config, issues, extra = {}) {
  // 設定檔裡選用功能的開關改了，AGENTS.md 的對應段落跟著加上或拿掉
  const blockChanged = agents.ensureBlock(repo.root, config) !== 'unchanged';
  recordManifest(repo, config, { overwrite: true });
  const committed = commitProtected(repo, [...new Set([...issues.map(i => fileOf(i.file)), ...(blockChanged ? [agents.AGENTS_FILE] : [])])]);
  audit(repo, 'trust', { files: issues, committed, ...extra });
  return committed;
}

/**
 * 人改完設定檔或規則檔後，順便替他提交這幾個檔案，省掉再跑一次 bypass。
 * 只提交這幾個路徑；被忽略或沒有變更的略過。
 */
function commitProtected(repo, files) {
  if (!git.hasHead(repo)) return [];
  const staged = files.filter(file => {
    git.run(['add', '-A', '--', file], { cwd: repo.root });
    return git.run(['diff', '--cached', '--quiet', '--', file], { cwd: repo.root }).status === 1;
  });
  if (!staged.length) return [];
  const r = git.run(['commit', '--no-verify', '--quiet', '-m', 'guardian: 更新保護檔案（由人確認）', '--', ...staged], {
    cwd: repo.root,
    env: git.identityEnv(repo),
  });
  return r.status === 0 ? staged : [];
}

module.exports = { runBypass, runTrust, acceptProtected, PROBLEM_LABELS };
