'use strict';

/**
 * 安裝：同仁在專案資料夾手動執行。自動判斷環境（既有 git / SVN 工作目錄 / 都不是），詢問要支援的 IDE。
 * 原則：
 *   - 重複安裝只補缺少的部分，不覆蓋同仁改過的任何檔案；可用來加選 IDE。
 *   - 不改任何 IDE 的權限設定，不啟動背景程序，不在專案外建立任何東西。
 */

const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { spawnSync } = require('child_process');
const git = require('../lib/git');
const { locate } = require('../lib/repo');
const { ensureConfig, loadConfig, MODES, MODE_DEV } = require('../lib/config');
const { recordManifest, BLOCK_KEY } = require('../lib/protect');
const { takeSnapshot } = require('../lib/snapshot');
const { audit } = require('../lib/state');
const agents = require('../lib/agents');
const { IDES, IDE_KEYS, parseSelection, ensurePointer } = require('../lib/ide');
const { readJson, writeJson, writeText, toPosix } = require('../lib/util');
const { ensureProjectDoc, projectDocState, STATE_UNFILLED } = require('../lib/projectdoc');

const TEMPLATES_DIR = path.join(__dirname, '..', '..', 'templates');
const BIN_PATH = path.join(__dirname, '..', '..', 'bin', 'guardian.js');
const HOOK_MARKER = '# ai-guardian-team managed hook';
const EXCLUDE_ENTRIES = ['.guardian/current-task.md', '.guardian/report.md', '.guardian/audit-brief.md', '.guardian/audit-result.md'];
const CONFIG_FILE = '.guardian/config.json';
const SVN_TIMEOUT_MS = 60000;
const ENV_GIT = 'git';
const ENV_SVN = 'svn';
const ENV_NEW = 'new';
const ENV_LABELS = { [ENV_GIT]: '既有 git 專案', [ENV_SVN]: 'SVN 工作目錄', [ENV_NEW]: '新專案' };

function findUp(startDir, name) {
  let dir = path.resolve(startDir);
  for (;;) {
    if (fs.existsSync(path.join(dir, name))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function detectEnvironment(cwd) {
  const existing = locate(cwd);
  if (existing) {
    const kind = fs.existsSync(path.join(existing.root, '.svn')) ? ENV_SVN : ENV_GIT;
    return { kind, root: existing.root, createdGit: false };
  }
  const svnRoot = findUp(cwd, '.svn');
  return { kind: svnRoot ? ENV_SVN : ENV_NEW, root: svnRoot || path.resolve(cwd), createdGit: true };
}

/** 讀 SVN 的忽略設定轉成 .gitignore 樣式。沒有 svn 指令或失敗時回傳空陣列，由 driver 範本撐著。 */
function readSvnIgnores(root) {
  const res = spawnSync('svn', ['propget', 'svn:ignore', '-R', '.'], {
    cwd: root, encoding: 'utf8', timeout: SVN_TIMEOUT_MS, windowsHide: true,
  });
  if (res.status !== 0 || !res.stdout) return [];
  const patterns = [];
  let dir = '';
  for (const rawLine of res.stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    // 每個目錄的第一行是「<目錄> - <樣式>」，其後各行只有樣式
    const head = line.match(/^(.*?) - (.*)$/);
    let pattern = line;
    if (head) {
      dir = head[1] === '.' ? '' : toPosix(head[1]).replace(/\/$/, '') + '/';
      pattern = head[2].trim();
    }
    if (pattern) patterns.push(`/${dir}${pattern}`);
  }
  return [...new Set(patterns)];
}

/**
 * guardian 改動使用者可能已有的檔案之前先問：改完之後能不能替他提交？
 * 只有「原本不存在」或「已追蹤且沒有未提交的修改」才可以，否則會把使用者自己還沒提交的內容一起帶進去。
 */
function canCommitAfterEdit(repo, relative) {
  if (!fs.existsSync(path.join(repo.root, relative))) return true;
  const tracked = git.run(['ls-files', '--error-unmatch', '--', relative], { cwd: repo.root }).status === 0;
  if (!tracked) return false;
  return git.out(['status', '--porcelain', '--', relative], { cwd: repo.root }) === '';
}

function ensureGitignoreForSvn(repo, report, toCommit) {
  const file = path.join(repo.root, '.gitignore');
  if (fs.existsSync(file)) return;
  const svnIgnores = readSvnIgnores(repo.root);
  const driver = fs.readFileSync(path.join(TEMPLATES_DIR, 'gitignore-driver.txt'), 'utf8');
  const parts = ['# 由 guardian install 產生（SVN 專案原本沒有 .gitignore）', '.svn/', ''];
  if (svnIgnores.length) parts.push('# --- 來自 SVN 的 svn:ignore ---', ...svnIgnores, '');
  parts.push(driver);
  writeText(file, parts.join('\n'));
  toCommit.push('.gitignore');
  report.push(`建立 .gitignore（svn:ignore ${svnIgnores.length} 條 + driver 範本）`);
}

function ensureExcludes(repo, report) {
  const file = path.join(repo.commonDir, 'info', 'exclude');
  const existing = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const lines = existing.split(/\r?\n/);
  const missing = EXCLUDE_ENTRIES.filter(e => !lines.includes(e));
  if (!missing.length) return;
  const prefix = existing && !existing.endsWith('\n') ? '\n' : '';
  writeText(file, existing + prefix + missing.join('\n') + '\n');
  report.push('把進行中的宣告檔、報告檔與審查檔加入 .git/info/exclude');
}

function ensureAgentsBlock(repo, report, toCommit) {
  const committable = canCommitAfterEdit(repo, agents.AGENTS_FILE);
  const action = agents.ensureBlock(repo.root);
  if (action === 'unchanged') return false;
  if (committable) toCommit.push(agents.AGENTS_FILE);
  const label = { created: '建立 AGENTS.md', appended: '在既有的 AGENTS.md 末端加入 guardian 區塊（其餘內容未動）', updated: '更新 AGENTS.md 裡的 guardian 區塊' }[action];
  report.push(committable ? label : `${label}。這個檔案有你尚未提交的修改，請自行提交`);
  return true;
}

function ensurePointers(repo, ides, alreadySelected, report, toCommit) {
  for (const key of ides) {
    const { label, pointer } = IDES[key];
    if (!pointer) {
      // 只在第一次選到時說明，重複安裝不再重複
      if (!alreadySelected.includes(key)) report.push(`${label}：原生讀取 AGENTS.md，不需要額外檔案`);
      continue;
    }
    const committable = canCommitAfterEdit(repo, pointer.file);
    const result = ensurePointer(repo.root, key);
    if (result.action === 'unchanged') continue;
    if (committable) toCommit.push(result.file);
    const verb = result.action === 'created' ? '建立' : '在既有檔案加入一行指向 AGENTS.md：';
    report.push(`${label}：${verb} ${result.file}${committable ? '' : '（有你尚未提交的修改，請自行提交）'}`);
  }
}

/** 把所選 IDE 的 skill 目錄加進保護路徑。只增不減：使用者自己加的保護路徑要保留。 */
function ensureIdeConfig(repo, ides) {
  const config = readJson(repo.configPath);
  const nextIdes = [...new Set([...(config.ides || []), ...ides])];
  const skillDirs = nextIdes.map(k => IDES[k].skillDir);
  const nextProtected = [...new Set([...config.protectedPaths, ...skillDirs])];
  if (nextIdes.length === (config.ides || []).length && nextProtected.length === config.protectedPaths.length) return false;
  config.ides = nextIdes;
  config.protectedPaths = nextProtected;
  writeJson(repo.configPath, config);
  return true;
}

function ensureHook(repo, report) {
  const hookPath = path.join(repo.commonDir, 'hooks', 'pre-commit');
  const script = ['#!/bin/sh', HOOK_MARKER, `exec node "${toPosix(BIN_PATH)}" hook pre-commit`, ''].join('\n');
  if (fs.existsSync(hookPath)) {
    const existing = fs.readFileSync(hookPath, 'utf8');
    if (existing === script) return;
    if (!existing.includes(HOOK_MARKER)) {
      report.push('[注意] 已存在別的 pre-commit hook，未覆蓋。請手動在該 hook 內加上：');
      report.push(`        node "${toPosix(BIN_PATH)}" hook pre-commit || exit 1`);
      return;
    }
  }
  writeText(hookPath, script);
  try { fs.chmodSync(hookPath, 0o755); } catch { /* Windows 不需要 */ }
  report.push('安裝 pre-commit hook（只比對戳記）');
}

/**
 * 既有 git 專案：把 guardian 這次寫入的檔案自己提交成一筆，
 * 否則它們會一直是未提交狀態，混進第一個 AI 任務的 commit，新開的 worktree 裡也不會有。
 * 只提交這幾個路徑，使用者暫存區裡的其他東西不受影響。
 */
function commitFiles(repo, files, report) {
  const staged = [...new Set(files)].filter(file => {
    if (git.run(['add', '--', file], { cwd: repo.root }).status !== 0) return false;
    return git.run(['diff', '--cached', '--quiet', '--', file], { cwd: repo.root }).status === 1;
  });
  if (!staged.length) return;
  git.git(['commit', '--no-verify', '--quiet', '-m', 'guardian: 安裝設定', '--', ...staged], {
    cwd: repo.root,
    env: git.identityEnv(repo),
  });
  report.push(`把 guardian 寫入的檔案提交成一筆 commit（${staged.join('、')}）`);
}

function initialCommit(repo, env, report) {
  git.git(['add', '-A'], { cwd: repo.root });
  const message = env.kind === ENV_SVN ? 'guardian: 匯入 SVN 工作目錄現有內容' : 'guardian: 初始內容';
  git.git(['commit', '--no-verify', '--allow-empty', '--quiet', '-m', message], {
    cwd: repo.root,
    env: git.identityEnv(repo),
  });
  report.push(`現有內容記成 main 的第一筆 commit（${message}）`);
}

async function askIdes() {
  console.log('要支援哪些 IDE／工具？（可複選，用逗號分隔，例如 1,2）');
  IDE_KEYS.forEach((key, i) => {
    const { label, pointer } = IDES[key];
    console.log(`  ${i + 1}. ${label.padEnd(12)} ${pointer ? `寫入 ${pointer.file}` : '原生讀取 AGENTS.md'}`);
  });
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    for (;;) {
      const answer = await new Promise(resolve => rl.question('你的選擇：', resolve));
      const { keys, unknown } = parseSelection(answer);
      if (keys.length && !unknown.length) return keys;
      console.log(unknown.length ? `  不認得：${unknown.join('、')}` : '  至少選一個。');
    }
  } finally {
    rl.close();
  }
}

/**
 * 決定這次要處理哪些 IDE：
 *   --ides= 有給就用它；沒給但以前選過就沿用；都沒有且在互動式終端機就問；
 *   非互動環境不問，只寫 AGENTS.md（原生讀取它的工具已經涵蓋）。
 */
async function resolveIdes(flags, previous) {
  if (typeof flags.ides === 'string') {
    const { keys, unknown } = parseSelection(flags.ides);
    if (unknown.length || !keys.length) {
      throw new Error(`--ides 可用的名稱：${IDE_KEYS.join('、')}${unknown.length ? `（不認得：${unknown.join('、')}）` : ''}`);
    }
    return keys;
  }
  if (previous.length) return previous;
  if (process.stdin.isTTY && process.stdout.isTTY) return askIdes();
  return [];
}

async function runInstall(cwd, { flags }) {
  const mode = flags.mode || MODE_DEV;
  if (!MODES.includes(mode)) throw new Error(`--mode 必須是 ${MODES.join(' 或 ')}`);

  const env = detectEnvironment(cwd);
  const previousConfig = env.createdGit ? null : readJson(path.join(env.root, CONFIG_FILE));
  const ides = await resolveIdes(flags, (previousConfig && previousConfig.ides) || []);

  const report = [];
  if (env.createdGit) {
    git.git(['init', '--quiet'], { cwd: env.root });
    git.git(['symbolic-ref', 'HEAD', 'refs/heads/main'], { cwd: env.root });
    report.push(env.kind === ENV_SVN ? '在 SVN 工作目錄上建立本機 git' : '建立新的 git repo');
  }
  const repo = locate(env.root);
  const hadHead = git.hasHead(repo);

  const toCommit = [];
  if (env.kind === ENV_SVN) ensureGitignoreForSvn(repo, report, toCommit);

  const configCommittable = canCommitAfterEdit(repo, CONFIG_FILE);
  let configChanged = ensureConfig(repo, { mode, vcs: env.kind === ENV_SVN ? 'svn' : 'git' });
  if (configChanged) report.push(`寫入專案設定檔 ${CONFIG_FILE}`);
  if (ensureIdeConfig(repo, ides)) {
    configChanged = true;
    report.push(`記錄所選的 IDE 並保護其 skill 目錄（${ides.map(k => IDES[k].label).join('、')}）`);
  }
  if (configChanged && configCommittable) toCommit.push(CONFIG_FILE);

  ensureExcludes(repo, report);
  const blockChanged = ensureAgentsBlock(repo, report, toCommit);
  ensurePointers(repo, ides, (previousConfig && previousConfig.ides) || [], report, toCommit);
  ensureHook(repo, report);
  const projectDoc = loadConfig(repo).projectDoc;
  if (projectDoc && ensureProjectDoc(repo.root, projectDoc)) {
    toCommit.push(projectDoc);
    report.push(`建立專案脈絡文件 ${projectDoc}（空白模板，待填寫）`);
  }
  if (hadHead) commitFiles(repo, toCommit, report);
  else initialCommit(repo, env, report);

  const config = loadConfig(repo);
  // guardian 自己剛寫入的區塊與設定以現在的內容為準；其他既有紀錄不動
  const refresh = [];
  if (blockChanged) refresh.push(BLOCK_KEY);
  if (configChanged) refresh.push(CONFIG_FILE);
  recordManifest(repo, config, { refresh });
  takeSnapshot(repo, { label: 'install' });
  audit(repo, 'install', { env: env.kind, mode: config.mode, ides: config.ides });

  console.log(`[guardian] 安裝完成：${repo.root}`);
  console.log(`  環境：${ENV_LABELS[env.kind]}　模式：${config.mode}　IDE：${config.ides.length ? config.ides.map(k => IDES[k].label).join('、') : '（未指定，只寫 AGENTS.md）'}`);
  if (report.length === 0) console.log('  沒有需要補的項目（已安裝過）。');
  for (const line of report) console.log(`  - ${line}`);
  if (env.kind === ENV_SVN) console.log('  提醒：.git 與 .guardian/current-task.md 不要加進 SVN。');
  if (!config.ides.length) console.log(`  要加選 IDE：guardian install --ides=<${IDE_KEYS.join('|')}>（可用逗號複選）`);
  if (projectDoc && projectDocState(repo.root, projectDoc) === STATE_UNFILLED) {
    console.log('  背景快照：guardian daemon start（電腦重開後要再執行一次）');
    console.log(`  ${projectDoc} 還是空白模板。這是換 session 或交接時掌握專案脈絡的入口，先填它再開工。`);
    console.log('  下一步：請 AI 執行 guardian playbook align，照著和你對談。');
    return 0;
  }
  console.log('  背景快照：guardian daemon start（電腦重開後要再執行一次）');
  console.log('  下一步：請 AI 以 guardian start "<任務描述>" 開始任務。');
  return 0;
}

module.exports = { runInstall };
