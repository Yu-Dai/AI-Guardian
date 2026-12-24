'use strict';

/**
 * 解除安裝：把 guardian 放進專案的東西拿掉，使用者自己的內容（專案脈絡文件、架構圖）預設保留。
 * 執行中途會刪掉正在執行的這一份工具，所以用到的模組都在檔案開頭載入完。
 */

const fs = require('fs');
const path = require('path');
const git = require('./git');
const editlock = require('./editlock');
const daemon = require('./daemon');
const invoke = require('./invoke');
const agents = require('./agents');
const { IDES } = require('./ide');
const { LAUNCHER_FILES } = require('./console');
const { readTask } = require('./state');
const { writeText } = require('./util');

const HOOK_MARKERS = ['# ai-guardian-team managed hook', '# ai-guardian-team edit-lock hook'];
const HOOK_NAMES = ['pre-commit', 'pre-push', 'post-checkout', 'post-merge'];
const EXCLUDE_PREFIX = '.guardian/';
const COMMIT_MESSAGE = 'guardian: 解除安裝';

/** AGENTS.md 拿掉 guardian 區塊之後剩下的內容；只剩標題就整個檔案刪掉 */
function agentsWithoutBlock(root) {
  const file = path.join(root, agents.AGENTS_FILE);
  if (!fs.existsSync(file) || agents.readBlock(root) === null) return undefined;
  const content = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const rest = content.replace(agents.readBlock(root), '').replace(/\n{3,}/g, '\n\n').trim();
  return rest === '' || rest === '# AGENTS.md' ? null : `${rest}\n`;
}

/** 各 IDE 的指向檔：guardian 建立的（內容只有那一行）就刪，使用者原本就有的只拿掉那一行 */
function pointerPlans(root, config) {
  const plans = [];
  for (const key of config.ides || []) {
    const pointer = IDES[key] && IDES[key].pointer;
    if (!pointer) continue;
    const target = path.join(root, pointer.file);
    if (!fs.existsSync(target)) continue;
    const content = fs.readFileSync(target, 'utf8');
    if (pointer.kind === 'file') {
      if (content === pointer.content) plans.push({ file: pointer.file, next: null });
      continue;
    }
    const lines = content.split(/\r?\n/);
    if (!lines.some(l => l.trim() === pointer.line)) continue;
    const rest = lines.filter(l => l.trim() !== pointer.line).join('\n').replace(/\n{3,}/g, '\n\n').trim();
    plans.push({ file: pointer.file, next: rest ? `${rest}\n` : null });
  }
  return plans;
}

/**
 * @param {{all?: boolean}} options all：連使用者的專案脈絡文件與架構圖也移除
 * @returns {{remove: string[], edit: string[], keep: string[], local: string[], blocker: string|null}}
 */
function plan(repo, config, { all = false } = {}) {
  const exists = rel => fs.existsSync(path.join(repo.root, rel));
  const remove = ['.guardian/', ...LAUNCHER_FILES].filter(exists);
  const edit = [];
  const agentsNext = agentsWithoutBlock(repo.root);
  if (agentsNext === null) remove.push(agents.AGENTS_FILE);
  else if (agentsNext !== undefined) edit.push(`${agents.AGENTS_FILE}（只拿掉 guardian 的流程說明，其餘內容不動）`);
  for (const p of pointerPlans(repo.root, config)) {
    if (p.next === null) remove.push(p.file);
    else edit.push(`${p.file}（只拿掉指向 AGENTS.md 的那一行）`);
  }
  const mine = [config.projectDoc, config.archMap].filter(Boolean).filter(exists);
  const task = readTask(repo);
  const dirty = git.statusLines(repo).length;
  return {
    remove: all ? [...remove, ...mine] : remove,
    edit,
    keep: all ? [] : mine,
    local: ['git hook（pre-commit、pre-push、post-checkout、post-merge 裡 guardian 裝的那幾個）', '任務狀態、快照與稽核紀錄（.git/guardian/）', '檔案的唯讀屬性（編輯鎖）'],
    blocker: task ? `還有進行中的任務「${task.description}」。先把它收尾（guardian finish）或丟掉，再解除安裝。`
      : dirty ? `還有 ${dirty} 個沒提交的修改。先提交或還原，解除安裝才不會把它們混進同一筆 commit。` : null,
  };
}

function removeLocal(repo) {
  for (const name of HOOK_NAMES) {
    const hook = path.join(repo.commonDir, 'hooks', name);
    if (fs.existsSync(hook) && HOOK_MARKERS.some(m => fs.readFileSync(hook, 'utf8').includes(m))) fs.rmSync(hook);
  }
  const exclude = path.join(repo.commonDir, 'info', 'exclude');
  if (fs.existsSync(exclude)) {
    writeText(exclude, fs.readFileSync(exclude, 'utf8').split(/\r?\n/).filter(l => !l.startsWith(EXCLUDE_PREFIX)).join('\n'));
  }
  for (const dir of new Set([repo.stateDir, repo.sharedDir])) fs.rmSync(dir, { recursive: true, force: true });
}

/**
 * @returns {{commit: string|null, removed: string[], kept: string[]}}
 */
function execute(repo, config, options = {}) {
  const todo = plan(repo, config, options);
  if (todo.blocker) throw new Error(todo.blocker);
  daemon.stop(repo);
  // 先解鎖：接下來要改 AGENTS.md，之後也不會再有人把檔案改回可寫
  editlock.release(repo, { ...config, editLock: { enabled: true } });
  const identity = git.identityEnv(repo);

  const agentsNext = agentsWithoutBlock(repo.root);
  if (agentsNext) writeText(path.join(repo.root, agents.AGENTS_FILE), agentsNext);
  for (const p of pointerPlans(repo.root, config)) {
    if (p.next !== null) writeText(path.join(repo.root, p.file), p.next);
  }
  for (const rel of todo.remove) fs.rmSync(path.join(repo.root, rel), { recursive: true, force: true });
  // 先拿掉 hook 再提交：工具已經刪了，hook 不該再被呼叫
  removeLocal(repo);

  git.git(['add', '-A'], { cwd: repo.root });
  let commit = null;
  if (git.statusLines(repo).length) {
    git.git(['commit', '--no-verify', '--quiet', '-m', COMMIT_MESSAGE], { cwd: repo.root, env: identity });
    commit = git.out(['rev-parse', '--short', 'HEAD'], { cwd: repo.root });
  }
  return { commit, removed: todo.remove, edited: todo.edit, kept: todo.keep };
}

module.exports = { plan, execute, invokeHint: () => invoke.TOOL_DIR };
