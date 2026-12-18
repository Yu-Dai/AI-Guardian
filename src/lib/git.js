'use strict';

/**
 * git 包裝與 plumbing。
 *
 * 「凍結工作區」一律用暫存 index（GIT_INDEX_FILE）做 add -A + write-tree，
 * 使用者自己的 .git/index 全程不會被動到，也自動尊重 .gitignore。
 */

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const GUARDIAN_IDENTITY = {
  GIT_AUTHOR_NAME: 'ai-guardian',
  GIT_AUTHOR_EMAIL: 'ai-guardian@local',
  GIT_COMMITTER_NAME: 'ai-guardian',
  GIT_COMMITTER_EMAIL: 'ai-guardian@local',
};
const MAX_BUFFER_BYTES = 512 * 1024 * 1024;
const TEMP_SUFFIX_BYTES = 6;

function run(args, opts = {}) {
  const res = spawnSync('git', ['-c', 'core.quotepath=false', ...args], {
    cwd: opts.cwd,
    // GIT_TERMINAL_PROMPT=0：fetch 遇到要帳密時直接失敗，不要卡住等輸入
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...(opts.env || {}) },
    encoding: 'utf8',
    input: opts.input,
    timeout: opts.timeoutMs,
    windowsHide: true,
    maxBuffer: MAX_BUFFER_BYTES,
  });
  return {
    status: res.status,
    stdout: res.stdout || '',
    stderr: res.stderr || '',
    error: res.error || null,
  };
}

function git(args, opts = {}) {
  const r = run(args, opts);
  if (r.status !== 0) {
    const reason = (r.stderr || (r.error && r.error.message) || `exit ${r.status}`).trim();
    throw new Error(`git ${args.join(' ')} 失敗：${reason}`);
  }
  return r.stdout;
}

function out(args, opts = {}) {
  return git(args, opts).trim();
}

function tryOut(args, opts = {}) {
  const r = run(args, opts);
  return r.status === 0 ? r.stdout.trim() : null;
}

/** 找出 cwd 所在的 repo；在子目錄執行也會回傳最上層。不是 repo 時回傳 null。 */
function locate(cwd) {
  const r = run(
    ['rev-parse', '--path-format=absolute', '--show-toplevel', '--git-dir', '--git-common-dir'],
    { cwd }
  );
  if (r.status !== 0) return null;
  const parts = r.stdout.split('\n').map(s => s.trim()).filter(Boolean);
  if (parts.length < 3) return null;
  const [root, gitDir, commonDir] = parts.map(p => path.resolve(p));
  return { root, gitDir, commonDir };
}

function hasHead(repo) {
  return tryOut(['rev-parse', '-q', '--verify', 'HEAD'], { cwd: repo.root }) !== null;
}

function treeOf(repo, rev) {
  return out(['rev-parse', `${rev}^{tree}`], { cwd: repo.root });
}

function emptyTree(repo) {
  return out(['mktree'], { cwd: repo.root, input: '' });
}

/** 使用者有設定 user.name / user.email 就用他的，沒有才用 guardian 身分，避免 commit 失敗。 */
function identityEnv(repo) {
  const name = tryOut(['config', 'user.name'], { cwd: repo.root });
  const email = tryOut(['config', 'user.email'], { cwd: repo.root });
  return name && email ? {} : GUARDIAN_IDENTITY;
}

function withWorktreeIndex(repo, fn) {
  const rand = crypto.randomBytes(TEMP_SUFFIX_BYTES).toString('hex');
  const tmpIndex = path.join(os.tmpdir(), `guardian-idx-${process.pid}-${rand}`);
  const realIndex = path.join(repo.gitDir, 'index');
  // 複製真實 index 當起點可以沿用它的 stat 快取，大目錄不必整包重新 hash
  if (fs.existsSync(realIndex)) {
    fs.copyFileSync(realIndex, tmpIndex);
    // 複本要沿用原 index 的修改時間：git 靠「index 的時間不晚於檔案的時間」判斷 stat 快取是否可信，
    // 複本的時間若是現在，同一秒內改過、大小又沒變的檔案會被當成沒變，算出來的 tree 就是舊的
    const { atime, mtime } = fs.statSync(realIndex);
    fs.utimesSync(tmpIndex, atime, mtime);
  }
  const env = { GIT_INDEX_FILE: tmpIndex };
  try {
    git(['add', '-A', '--', '.'], { cwd: repo.root, env });
    return fn(env);
  } finally {
    for (const f of [tmpIndex, `${tmpIndex}.lock`]) {
      try { fs.unlinkSync(f); } catch { /* 沒有就算了 */ }
    }
  }
}

/** 當下整個工作區（含未追蹤、扣除被忽略的檔案）的 tree hash。 */
function worktreeTree(repo) {
  return withWorktreeIndex(repo, env => out(['write-tree'], { cwd: repo.root, env }));
}

/** 把當下工作區凍結成一筆不在任何分支上的 commit。 */
function snapshotCommit(repo, message, tree = null) {
  const treeSha = tree || worktreeTree(repo);
  const args = ['commit-tree', treeSha, '-m', message];
  if (hasHead(repo)) args.push('-p', out(['rev-parse', 'HEAD'], { cwd: repo.root }));
  const commit = out(args, { cwd: repo.root, env: GUARDIAN_IDENTITY });
  return { commit, tree: treeSha };
}

/**
 * 兩個 tree（或 commit）之間的檔案異動。
 * rename 拆成 renamed 清單，呼叫端決定要當成「刪除 + 新增」還是別的。
 */
function diffTrees(repo, from, to) {
  const output = git(['diff', '--no-ext-diff', '--name-status', '-z', '-M', from, to], { cwd: repo.root });
  const result = { added: [], modified: [], deleted: [], renamed: [] };
  const tokens = output.split('\0');
  let i = 0;
  while (i < tokens.length) {
    const status = tokens[i++];
    if (!status) continue;
    const code = status[0];
    if (code === 'R') {
      result.renamed.push({ from: tokens[i++], to: tokens[i++] });
    } else if (code === 'C') {
      i++;
      result.added.push(tokens[i++]);
    } else if (code === 'A') {
      result.added.push(tokens[i++]);
    } else if (code === 'D') {
      result.deleted.push(tokens[i++]);
    } else {
      // M、T（型別變更）與未知狀態都當成修改
      result.modified.push(tokens[i++]);
    }
  }
  return result;
}

/** 每個檔案「相對 from 而言新增的行」，供靜態檢查做行級歸屬（既有的問題不算在這次任務頭上）。 */
function addedLines(repo, from, to) {
  const output = git(['diff', '--no-ext-diff', '--no-color', '--unified=0', '-M', from, to], { cwd: repo.root });
  const result = new Map();
  let file = null;
  let lineNo = 0;
  let inHunk = false;
  for (const line of output.split('\n')) {
    if (line.startsWith('diff --git')) {
      file = null;
      inHunk = false;
    } else if (!inHunk && line.startsWith('+++ ')) {
      const target = line.slice('+++ '.length).replace(/\t.*$/, '');
      file = target === '/dev/null' ? null : target.replace(/^b\//, '');
      if (file && !result.has(file)) result.set(file, []);
    } else if (line.startsWith('@@')) {
      const m = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
      inHunk = Boolean(m);
      if (m) lineNo = Number(m[1]);
    } else if (inHunk && file && line.startsWith('+')) {
      result.get(file).push({ line: lineNo, text: line.slice(1) });
      lineNo++;
    }
  }
  return result;
}

function diffText(repo, from, to) {
  return git(['diff', '--no-ext-diff', '--no-color', '-M', from, to], { cwd: repo.root });
}

function currentBranch(repo) {
  return tryOut(['symbolic-ref', '-q', '--short', 'HEAD'], { cwd: repo.root });
}

function upstreamOf(repo, branch) {
  return tryOut(['rev-parse', '--abbrev-ref', `${branch}@{upstream}`], { cwd: repo.root });
}

function countCommits(repo, range) {
  const n = tryOut(['rev-list', '--count', range], { cwd: repo.root });
  return n === null ? 0 : Number(n);
}

function statusLines(repo) {
  return git(['status', '--porcelain'], { cwd: repo.root }).split('\n').filter(Boolean);
}

module.exports = {
  GUARDIAN_IDENTITY,
  run,
  git,
  out,
  tryOut,
  locate,
  hasHead,
  treeOf,
  emptyTree,
  identityEnv,
  worktreeTree,
  snapshotCommit,
  diffTrees,
  addedLines,
  diffText,
  currentBranch,
  upstreamOf,
  countCommits,
  statusLines,
};
