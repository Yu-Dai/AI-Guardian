'use strict';

const { parseArgs } = require('./lib/args');
const { Blocked, render } = require('./lib/messages');
const git = require('./lib/git');
const invoke = require('./lib/invoke');

const EXIT_BLOCKED = 1;
const EXIT_ERROR = 2;

const HELP = `
guardian — AI Guardian 團隊版

一般任務（AI 執行）：
  guardian start "<任務描述>" [--base=latest|current]   開始任務：建立分支、宣告檔與 baseline
  guardian scope <modify|add|delete> <路徑...> --reason="<理由>"   範圍鎖定後擴大範圍
  guardian check                                         本機 CI，全過才發戳記
  git add -A && git commit -m "<訊息>"                   pre-commit 只比對戳記
  guardian audit                                         產生交接檔，交給隔離的審查者（subagent 或新 session）
  guardian finish [--approved] [--upstream=merge|skip]   收尾：使用者同意後併回、寫任務日誌

實驗任務（AI 執行）：
  guardian start --lab "<描述>"                          開實驗分支：不用宣告、不跑關卡、不會被合併
  guardian finish --discard                              丟掉實驗，回到開始時的狀態
  guardian start "<任務描述>" --from-lab[=<名稱>] [路徑...]   轉正：把實驗的變更帶進一般任務

使用者問到 guardian 本身的事（AI 先問這裡，再回答）：
  guardian help push [--fix]   怎麼把專案送出、該上哪些檔案（會檢查這個專案有沒有漏；--fix 把漏掉的加回版控）
  guardian help uninstall   怎麼解除安裝、會移除與保留什麼
  guardian help doctor      檢查安裝是否完整、為什麼卡住
  guardian uninstall [--all] [--approved]   解除安裝（第一次只列清單，使用者同意後才帶 --approved）

做法指引：
  guardian playbook [<名稱>]        不帶參數列出全部；帶名稱印出該份做法（對談、設計、實驗、文件、審查）

復原：
  guardian snapshot                 立刻建立一份快照
  guardian restore [<名稱>]         不帶參數列出時間點；帶名稱（或 baseline）還原
  guardian restore protected        還原被改動的 guardian 規則區塊、設定檔與 skill
  guardian status [--json]          專案現況
  guardian daemon start|stop|status 背景快照、巡檢與清理（只寫專案的 .git）

由人執行：
  guardian install [--ides=kilo,claude,...] [--mode=dev|script]   安裝或升級（專案只要做一次，工具會複製進 .guardian/tool/ 跟著版控走）
  guardian worktree add <名稱> [--from=<版本>]   平行作業：建立上鎖的 worktree
  guardian worktree list                 各工作目錄與任務
  guardian worktree remove <名稱> [--force]      移除（finish 會自動移除，這是補救用）
  guardian sync [--message="<訊息>"]     SVN 專案：svn update 後記成一筆同步 commit
  guardian bypass --reason="<理由>"      繞過關卡（寫入稽核紀錄）
  guardian trust                         確認並提交你手改的設定、規則或 skill
`;

const COMMANDS = {
  install: { load: () => require('./commands/install').runInstall, valueFlags: ['ides', 'mode'] },
  start: { load: () => require('./commands/start').runStart },
  scope: { load: () => require('./commands/scope').runScope, valueFlags: ['reason'] },
  smoke: { load: () => require('./commands/smoke').runSmoke },
  check: { load: () => require('./commands/check').runCheck },
  audit: { load: () => require('./commands/audit').runAudit },
  playbook: { load: () => require('./commands/playbook').runPlaybook },
  hook: { load: () => require('./commands/hook').runHook },
  finish: { load: () => require('./commands/finish').runFinish },
  snapshot: { load: () => require('./commands/recover').runSnapshot },
  restore: { load: () => require('./commands/recover').runRestore },
  daemon: { load: () => require('./commands/recover').runDaemon },
  status: { load: () => require('./commands/status').runStatus },
  worktree: { load: () => require('./commands/worktree').runWorktree, valueFlags: ['from'] },
  sync: { load: () => require('./commands/status').runSync, valueFlags: ['message'] },
  bypass: { load: () => require('./commands/human').runBypass, valueFlags: ['reason'] },
  trust: { load: () => require('./commands/human').runTrust },
  ui: { load: () => require('./commands/ui').runUi, valueFlags: ['port'] },
  uninstall: { load: () => require('./commands/uninstall').runUninstall },
  help: { load: () => (cwd, parsed) => require('./commands/help').runHelp(cwd, parsed, { commands: HELP }) },
};

/** 以專案內的複本執行時，印出的指令都用專案內的寫法；本機缺的設定（剛把專案拉下來）順手補上。 */
function prepare(cwd) {
  // 還沒有本機 git 時（SVN 專案剛 checkout）也要轉：「還沒安裝」的訊息才會指向專案內的那一份
  if (invoke.runningAsProjectCopy()) invoke.enableProjectForm();
  const { locate } = require('./lib/repo');
  const repo = locate(cwd);
  if (!repo) return;
  const config = require('./lib/config').loadConfig(repo, { optional: true });
  if (!config) return;
  const fixed = require('./lib/localsetup').ensureLocal(repo, config);
  // 印到 stderr：不干擾 status --json 這類給程式讀的輸出
  if (fixed.length) console.error(`[guardian] 這份工作目錄第一次使用，已補上本機設定：${fixed.join('；')}`);
}

// 不替這份工作目錄補本機設定的指令：install 自己會做，help 只看不動
const QUIET_COMMANDS = ['install', 'help'];
// 會直接寫入進版控檔案的指令：執行前先解開編輯鎖
const WRITES_TRACKED_FILES = ['install', 'restore', 'trust', 'sync'];

/** 編輯鎖：指令開頭與結尾各對一次，讓檔案的唯讀狀態跟上「有沒有進行中的任務」。 */
function syncEditLock(cwd, name, argv, phase) {
  const { locate } = require('./lib/repo');
  const repo = locate(cwd);
  if (!repo) return;
  const config = require('./lib/config').loadConfig(repo, { optional: true });
  if (!config) return;
  const editlock = require('./lib/editlock');
  if (phase === 'before') {
    if (WRITES_TRACKED_FILES.includes(name)) editlock.release(repo, config);
    return;
  }
  const state = editlock.reconcile(repo, config, { force: name === 'hook' && argv[0] === 'relock' });
  const text = {
    locked: '編輯鎖：沒有進行中的任務，進版控的檔案已設成唯讀。修改之前先 guardian start "<任務描述>"。',
    unlocked: editlock.enabled(config) ? '編輯鎖：任務進行中，檔案已解鎖。' : '編輯鎖已停用，檔案已解鎖。',
  }[state];
  if (text) console.error(`[guardian] ${invoke.display(text)}`);
}

async function main(argv) {
  const [name, ...rest] = argv;
  const command = COMMANDS[name];
  if (!command) {
    console.log(HELP);
    process.exitCode = name && !['--help', '-h'].includes(name) ? EXIT_ERROR : 0;
    return;
  }
  const cwd = process.cwd();
  try {
    // help 只看不動：不補本機設定、不碰鎖，壞掉的專案也要問得到
    if (!QUIET_COMMANDS.includes(name)) prepare(cwd);
    else if (invoke.runningAsProjectCopy()) invoke.enableProjectForm();
    if (name !== 'help') syncEditLock(cwd, name, rest, 'before');
    const code = await command.load()(cwd, parseArgs(rest, command.valueFlags));
    // daemon 回傳 null 表示要持續執行，不設定結束碼
    if (code !== null) process.exitCode = code || 0;
  } catch (e) {
    if (e instanceof Blocked) {
      const info = git.locate(cwd);
      console.error(render(e.messageId, e.vars, { root: info ? info.root : null }));
      process.exitCode = EXIT_BLOCKED;
    } else {
      console.error(`[guardian 錯誤] ${e.message}`);
      console.error(invoke.display('  不確定怎麼處理：guardian help doctor（檢查安裝與目前狀態）'));
      process.exitCode = EXIT_ERROR;
    }
  }
  // 被擋下或出錯也要對一次：例如 finish 做到一半失敗，任務還在，檔案就該維持可寫
  // 解除安裝之後專案裡已經沒有 guardian，不能再把檔案鎖回去
  if (name === 'help' || name === 'uninstall') return;
  try { syncEditLock(cwd, name, rest, 'after'); } catch (e) { console.error(`[guardian] 編輯鎖沒有更新：${e.message}`); }
}

module.exports = { main, COMMAND_NAMES: Object.keys(COMMANDS) };
