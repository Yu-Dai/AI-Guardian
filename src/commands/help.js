'use strict';

/**
 * help：使用者問到 guardian 本身的事（怎麼送出、怎麼解除安裝、是不是壞了）時，AI 來這裡問。
 * 回答是依這個專案的實際狀況檢查出來的，不是一篇固定的說明。
 */

const fs = require('fs');
const path = require('path');
const git = require('../lib/git');
const invoke = require('../lib/invoke');
const agents = require('../lib/agents');
const editlock = require('../lib/editlock');
const { locate } = require('../lib/repo');
const { loadConfig } = require('../lib/config');
const { readTask } = require('../lib/state');
const { verifyManifest } = require('../lib/protect');
const { LAUNCHER_FILES } = require('../lib/console');
const { readJson } = require('../lib/util');
const uninstall = require('../lib/uninstall');
const { describe, markShown } = require('./uninstall');

const TOPICS = {
  push: '使用者想把專案送出（上 Code、push、commit 到 SVN），或問該上哪些檔案',
  uninstall: '使用者想解除安裝、移除 guardian，或只想留下部分檔案',
  doctor: 'guardian 怪怪的、被卡住、指令出錯，或想確認安裝是否完整',
};
const MAX_LISTED = 10;

const out = text => console.log(invoke.display(text));
const short = items => (items.length > MAX_LISTED ? [...items.slice(0, MAX_LISTED), `…另外還有 ${items.length - MAX_LISTED} 個`] : items);

function listTopics() {
  out('[guardian] 使用者問到 guardian 本身的事時，先執行對應的主題，依輸出回答，不要憑印象：');
  for (const [name, when] of Object.entries(TOPICS)) out(`  guardian help ${name}　　${when}`);
  out('  指令總表：guardian help commands');
  return 0;
}

/** guardian 自己放進專案、別人拉下來必須拿得到的檔案 */
function requiredFiles(repo) {
  const toolRoot = path.join(repo.root, invoke.TOOL_DIR);
  const manifest = readJson(path.join(toolRoot, invoke.TOOL_MANIFEST_FILE), []);
  return [
    '.guardian/config.json', agents.AGENTS_FILE, ...LAUNCHER_FILES,
    `${invoke.TOOL_DIR}/${invoke.TOOL_MANIFEST_FILE}`, ...manifest.map(f => `${invoke.TOOL_DIR}/${f}`),
  ];
}

/** @returns {{missing: string[], untracked: string[], ignored: string[]}} */
function checkRequired(repo) {
  const required = requiredFiles(repo);
  const tracked = new Set(git.git(['ls-files', '-z'], { cwd: repo.root }).split('\0'));
  const missing = required.filter(f => !fs.existsSync(path.join(repo.root, f)));
  const untracked = required.filter(f => !missing.includes(f) && !tracked.has(f));
  const ignored = untracked.filter(f => git.run(['check-ignore', '-q', '--', f], { cwd: repo.root }).status === 0);
  return { missing, untracked, ignored };
}

function helpPush(repo, config) {
  const task = readTask(repo);
  const required = checkRequired(repo);
  const dirty = git.statusLines(repo);
  const branch = git.currentBranch(repo);
  const upstream = branch ? git.upstreamOf(repo, branch) : null;
  const ahead = upstream ? git.countCommits(repo, `${upstream}..HEAD`) : null;
  const problems = [];
  if (required.missing.length) problems.push(`guardian 的檔案不見了（${required.missing.length} 個）：\n${short(required.missing).map(f => `      ${f}`).join('\n')}\n    處理：請使用者重新安裝一次。`);
  if (required.ignored.length) problems.push(`這些必要的檔案被 .gitignore 排除了，送不出去：\n${short(required.ignored).map(f => `      ${f}`).join('\n')}\n    處理：請使用者把 .gitignore 裡擋到它們的那一條拿掉。`);
  const plain = required.untracked.filter(f => !required.ignored.includes(f));
  if (plain.length) problems.push(`這些必要的檔案還沒進版控：\n${short(plain).map(f => `      ${f}`).join('\n')}\n    處理：請使用者重新執行一次安裝，它會把這些檔案提交。`);
  if (task) problems.push(`還有進行中的任務「${task.description}」。它的修改在任務分支上，要先收尾（guardian finish）才會併回 ${task.returnTo || '原本的分支'}。`);
  if (!task && dirty.length) problems.push(`有 ${dirty.length} 個修改還沒提交，現在送出不會包含它們。`);

  out('[guardian] 送出專案（上 Code）');
  out('■ 該上哪些東西');
  out('  不用挑。guardian 需要的檔案都已經提交在專案裡，照平常的方式整個送出就好。');
  out('  會跟著專案走：.guardian/（設定、工具、任務日誌）、AGENTS.md、控制台啟動檔，以及專案脈絡文件。');
  out('  不用上、也上不了的：git hook、任務狀態、快照。它們只在每個人自己的電腦，拉下專案後第一次用 guardian 會自動補上。');
  out('■ 這個專案現在的狀況');
  if (problems.length) problems.forEach(p => out(`  [要處理] ${p}`));
  else out('  必要的檔案都在版控裡，沒有還沒提交的修改。');
  if (config.vcs === 'svn') out('  這是 SVN 專案：送出用 svn commit。.guardian/ 與 AGENTS.md 也要一起 svn add。');
  else if (upstream) out(ahead ? `  分支 ${branch} 有 ${ahead} 筆 commit 還沒送到 ${upstream}。` : `  分支 ${branch} 沒有還沒送出的 commit。`);
  else out(`  分支 ${branch || '（不明）'} 還沒有對應的遠端分支。`);
  out('■ 下一步');
  out('  用白話回答使用者，三件事都要講到：不用挑檔案、整個送出就好；這個專案現在的狀況（上面那一段）；');
  out(problems.length ? '  以及「要處理」的每一項和處理方式。處理完再送出。' : `  以及現在可以送出了，由他執行 ${config.vcs === 'svn' ? 'svn commit' : 'git push'}。`);
  out('■ 不要做');
  out('  送出由使用者執行，你不要自己 push。不要為了送出而把 .guardian/ 加進 .gitignore 或刪掉其中的檔案。');
  return 0;
}

function helpUninstall(repo, config) {
  const todo = uninstall.plan(repo, config);
  // 這裡列出的清單就是預設會執行的那一份：使用者看過並同意後，不用再看第二次
  if (!todo.blocker) markShown(repo, false);
  out('[guardian] 解除安裝');
  out('■ 會發生什麼');
  out(describe(todo).split('\n').map(l => `  ${l}`).join('\n'));
  out('■ 使用者想要的可能是');
  out('  移除 guardian、保留專案脈絡文件與架構圖：這是預設，照下一步做。');
  out('  連專案脈絡文件與架構圖也移除：只有使用者明確這樣說才做。執行 guardian uninstall --all，它會另外列一份清單給使用者確認。');
  out('  只是暫時不想被擋：不用解除安裝。編輯鎖可以在控制台的「設定」關掉。');
  out('■ 下一步');
  if (todo.blocker) out(`  現在還不能解除安裝：${todo.blocker}`);
  out('  把上面「會發生什麼」的清單完整列給使用者看（每一項都要，不要省略），問他：「確定要解除安裝嗎？」');
  out('  使用者確認之後有兩種做法：');
  out('    你來執行：guardian uninstall --approved（使用者想保留的東西不要加 --all）');
  out('    使用者自己來：打開控制台（專案根目錄的 guardian-ui.bat 或 guardian-ui.sh），到「設定」頁最下面。');
  out('■ 不要做');
  out('  不要自己手動刪 .guardian/ 或 git hook：會留下唯讀的檔案與失效的設定。不要沒問過使用者就執行。');
  return 0;
}

function helpDoctor(repo, config) {
  const checks = [];
  const add = (ok, label, fix) => checks.push({ ok, label, fix });
  const required = checkRequired(repo);
  add(!required.missing.length, required.missing.length ? `guardian 的檔案少了 ${required.missing.length} 個：${short(required.missing).join('、')}` : 'guardian 的檔案完整', '請使用者重新安裝一次。');
  add(!required.untracked.length, required.untracked.length ? `有 ${required.untracked.length} 個必要的檔案沒進版控（別人拉下來會拿不到）` : '必要的檔案都在版控裡', '執行 guardian help push 看是哪些、怎麼處理。');
  const hook = path.join(repo.commonDir, 'hooks', 'pre-commit');
  const hooked = fs.existsSync(hook) && fs.readFileSync(hook, 'utf8').includes('guardian');
  add(hooked, hooked ? 'git 的 pre-commit hook 已安裝' : 'git 的 pre-commit hook 沒有接上 guardian（commit 不會被檢查）', '這台電腦已有別的 pre-commit hook 時不會覆蓋；請使用者在那個 hook 裡加上 guardian 的那一行（重新執行安裝會印出來）。');
  const block = agents.readBlock(repo.root) !== null;
  add(block, block ? 'AGENTS.md 有 guardian 的流程說明' : 'AGENTS.md 沒有 guardian 的流程說明（新對話的 AI 不會知道有這套流程）', '請使用者重新安裝一次，會補回來。');
  const issues = verifyManifest(repo, config);
  add(!issues.length, issues.length ? `保護檔案被改過、還沒由使用者確認：${issues.map(i => i.file).join('、')}` : '保護檔案沒有待確認的修改', '請使用者確認是不是他改的：是就執行 guardian trust（或在控制台儲存一次），不是就還原。');
  const task = readTask(repo);
  const branch = git.currentBranch(repo);
  if (task) add(task.branch === branch, task.branch === branch ? `進行中的任務：${task.description}` : `進行中的任務「${task.description}」在分支 ${task.branch}，但現在在 ${branch}`, `切回任務分支：git checkout ${task.branch}。`);
  else add(true, '沒有進行中的任務', '');
  const tracked = git.git(['ls-files', '-z'], { cwd: repo.root }).split('\0').filter(Boolean);
  const readonly = tracked.filter(f => { try { return !(fs.statSync(path.join(repo.root, f)).mode & 0o200); } catch { return false; } }).length;
  const shouldLock = editlock.enabled(config) && !task;
  if (shouldLock) add(true, `編輯鎖開啟、沒有任務：${readonly} 個檔案是唯讀的（這是正常的；開任務就會解鎖）`, '');
  else add(readonly === 0, readonly ? `有 ${readonly} 個檔案是唯讀的，但現在不該上鎖` : '檔案沒有被鎖住', '執行 guardian status，它會把鎖的狀態對回來。');

  const bad = checks.filter(c => !c.ok);
  out(`[guardian] 檢查安裝與目前狀態：${bad.length ? `有 ${bad.length} 項要處理` : '沒有發現問題'}`);
  for (const c of checks) {
    out(`  ${c.ok ? '[正常]' : '[要處理]'} ${c.label}`);
    if (!c.ok && c.fix) out(`           處理：${c.fix}`);
  }
  out('■ 下一步');
  out(bad.length ? '  把「要處理」的項目和處理方式告訴使用者。標明「請使用者」的由他執行，不要代做。' : '  安裝沒有問題。卡在流程的哪一步，執行 guardian status 看現在該做什麼。');
  out('  還是走不下去、而且使用者想先不管 guardian：guardian help uninstall。');
  return 0;
}

function runHelp(cwd, { positional }, { commands }) {
  const topic = positional[0];
  if (topic === 'commands') { console.log(commands); return 0; }
  if (!topic) return listTopics();
  if (!TOPICS[topic]) {
    out(`[guardian] 沒有「${topic}」這個主題。`);
    return listTopics();
  }
  const repo = locate(cwd);
  const config = repo ? loadConfig(repo, { optional: true }) : null;
  if (!repo || !config) {
    out('[guardian] 這個資料夾沒有安裝 guardian（找不到 .guardian/config.json），所以沒有東西可以檢查。');
    out('  告訴使用者這件事。要安裝或重新安裝，請使用者執行安裝指令。');
    return 0;
  }
  return { push: helpPush, uninstall: helpUninstall, doctor: helpDoctor }[topic](repo, config);
}

module.exports = { runHelp, TOPICS };
