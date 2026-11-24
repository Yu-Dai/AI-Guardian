'use strict';

/**
 * worktree：平行作業。由人建立新的 worktree 並在新的編輯器視窗開啟，AI 在裡面照一般流程 start → finish，
 * finish 會自動併回並移除。AI 的 session 綁在開啟的資料夾上，中途無法自己換到另一個 worktree。
 */

const fs = require('fs');
const path = require('path');
const git = require('../lib/git');
const { locate, requireRepo } = require('../lib/repo');
const { loadConfig } = require('../lib/config');
const { Blocked } = require('../lib/messages');
const { requireHuman } = require('../lib/human');
const { readTask, audit } = require('../lib/state');
const { takeSnapshot } = require('../lib/snapshot');
const worktrees = require('../lib/worktree');
const { nowIso, toPosix } = require('../lib/util');

const SHORT_SHA_LENGTH = 10;
const USAGE = [
  'guardian worktree add <名稱> [--from=<分支、tag 或 commit>]',
  'guardian worktree list',
  'guardian worktree remove <名稱> [--force]',
].join('\n');

function usage(detail) {
  return new Blocked('worktree-usage', { detail, usage: USAGE });
}

function branchExists(repo, name) {
  return git.tryOut(['rev-parse', '-q', '--verify', `refs/heads/${name}`], { cwd: repo.root }) !== null;
}

/**
 * 沒指定 --from 時的基礎：這個目錄有進行中的任務就用它的來源分支
 * （人想平行開工時，要的是主線而不是做到一半的任務分支），否則用目前所在的分支。
 */
function defaultBase(repo) {
  const task = readTask(repo);
  if (task) return task.baseBranch || task.baseCommit;
  return git.currentBranch(repo) || git.out(['rev-parse', 'HEAD'], { cwd: repo.root });
}

function add(repo, config, name, from) {
  if (!name || !worktrees.NAME_RE.test(name)) {
    throw usage('名稱只能用英數字、點、底線與連字號，例如 fix-irq。');
  }
  if (!git.hasHead(repo)) throw usage('這個專案還沒有任何 commit，無法建立 worktree。');
  const target = path.join(worktrees.worktreesHome(repo), name);
  if (fs.existsSync(target)) throw usage(`已經有同名的 worktree：${target}`);

  const base = from || defaultBase(repo);
  const commit = git.tryOut(['rev-parse', '-q', '--verify', `${base}^{commit}`], { cwd: repo.root });
  if (!commit) throw usage(`找不到 --from 指定的版本：${base}`);
  const baseBranch = branchExists(repo, base) ? base : null;

  // 游離 HEAD：目標分支多半已在主目錄取出，git 不允許同一分支取出兩次；任務分支由 start 建立
  fs.mkdirSync(path.dirname(target), { recursive: true });
  git.git(['worktree', 'add', '--quiet', '--detach', '--lock', '--reason', worktrees.LOCK_REASON, target, commit], { cwd: repo.root });

  const created = locate(target);
  worktrees.writeInfo(created, { name, baseBranch, baseCommit: commit, createdAt: nowIso() });
  const notes = [];
  if (!fs.existsSync(created.configPath)) {
    // 設定檔沒進版控（例如被忽略）時，新的 worktree 裡不會有，從這裡帶一份過去
    fs.mkdirSync(created.guardianDir, { recursive: true });
    fs.copyFileSync(repo.configPath, created.configPath);
    notes.push('設定檔未進版控，已從目前目錄複製一份過去');
  }
  takeSnapshot(created, { label: `worktree ${name}` });
  audit(repo, 'worktree-add', { name, path: target, base, commit });

  console.log(`[guardian] 已建立 worktree「${name}」（已上鎖，位於專案目錄外）`);
  console.log(`  位置：${target}`);
  console.log(`  基於：${baseBranch ? `分支 ${baseBranch}` : base}（${commit.slice(0, SHORT_SHA_LENGTH)}）　完成後：${baseBranch ? `併回 ${baseBranch}` : '保留任務分支交給人'}`);
  for (const note of notes) console.log(`  ${note}`);
  console.log('  下一步（由使用者）：用新的編輯器視窗開啟上面的位置，例如：');
  console.log(`    code "${toPosix(target)}"`);
  console.log('  然後在那個視窗請 AI 以 guardian start "<任務描述>" 開始。finish 會自動併回並移除這個 worktree。');
  return 0;
}

function describeEntries(repo) {
  const home = worktrees.worktreesHome(repo);
  return worktrees.list(repo).map(entry => {
    const wt = locate(entry.path);
    const info = wt && worktrees.isLinked(wt) ? worktrees.readInfo(wt) : null;
    const task = wt ? readTask(wt) : null;
    return {
      ...entry,
      name: info ? info.name : null,
      managed: Boolean(info) && toPosix(entry.path).toLowerCase().startsWith(toPosix(home).toLowerCase()),
      main: Boolean(wt) && !worktrees.isLinked(wt),
      missing: !wt,
      task,
      dirty: wt ? git.statusLines(wt).length : 0,
      idleDays: wt && info ? worktrees.idleDays(wt, info) : 0,
    };
  });
}

function listAll(repo) {
  console.log('[guardian] 工作目錄與任務：');
  for (const e of describeEntries(repo)) {
    const label = e.main ? '主目錄' : (e.name ? `worktree「${e.name}」` : '非 guardian 建立的 worktree');
    console.log(`  ${label}　${e.path}`);
    if (e.missing) {
      console.log('    [警告] 資料夾不見了。內容還在專案 .git 的快照裡，可用 guardian restore 取回。');
      continue;
    }
    console.log(`    分支：${e.branch || '（游離 HEAD）'}　未 commit 的檔案：${e.dirty}${e.locked ? '　已上鎖' : ''}`);
    console.log(`    ${e.task && e.task.kind === 'lab' ? '實驗' : '任務'}：${e.task ? `${e.task.description}（開始於 ${e.task.startedAt}）` : '（無）'}`);
    if (e.managed && e.idleDays > 0) console.log(`    已閒置 ${e.idleDays} 天${!e.task && !e.dirty ? '（空的，到期會自動移除）' : ''}`);
  }
  return 0;
}

async function remove(repo, config, name, force) {
  const entry = describeEntries(repo).find(e => e.name === name);
  if (!entry) throw usage(`找不到 guardian 建立的 worktree「${name}」。用 guardian worktree list 查看。`);
  if (worktrees.samePath(entry.path, repo.root)) {
    throw usage('不能在要移除的 worktree 裡執行，請回到主目錄再執行。');
  }

  const busy = [];
  if (entry.task) busy.push(`有進行中的任務：${entry.task.description}`);
  if (entry.dirty) busy.push(`有 ${entry.dirty} 個未 commit 的檔案`);
  if (busy.length) {
    if (!force) throw new Blocked('worktree-busy', { name, detail: busy.map(b => `- ${b}`).join('\n') });
    await requireHuman('guardian worktree remove --force', `即將移除 worktree「${name}」，其中：\n${busy.map(b => `  - ${b}`).join('\n')}\n移除前會先留一份快照。`);
  }

  let snapshotRef = null;
  if (!entry.missing) {
    snapshotRef = takeSnapshot(locate(entry.path), { label: `before-remove ${name}`, force: true }).ref;
  }
  const result = worktrees.remove(worktrees.mainRoot(repo), entry.path, { force: Boolean(busy.length) || entry.missing });
  audit(repo, 'worktree-remove', { name, path: entry.path, forced: Boolean(busy.length), ok: result.ok, error: result.error, snapshot: snapshotRef });
  if (!result.ok) {
    throw new Error(`無法移除 worktree「${name}」：${result.error}\n資料夾可能還被編輯器或終端機佔用，關閉後再試一次。`);
  }
  console.log(`[guardian] 已移除 worktree「${name}」。`);
  if (snapshotRef) console.log(`  最後一份快照：${snapshotRef.replace('refs/guardian/', '')}（存在專案的 .git 裡，可用 guardian restore 取回內容）`);
  return 0;
}

async function runWorktree(cwd, { flags, positional }) {
  const repo = requireRepo(cwd);
  const config = loadConfig(repo);
  const [action, name] = positional;
  if (action === 'add') return add(repo, config, name, typeof flags.from === 'string' ? flags.from : null);
  if (action === 'list' || action === undefined) return listAll(repo);
  if (action === 'remove') return remove(repo, config, name, Boolean(flags.force));
  throw usage(`不認得的動作：${action}`);
}

module.exports = { runWorktree, describeEntries };
