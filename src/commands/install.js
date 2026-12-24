'use strict';

/**
 * 安裝：同仁在專案資料夾手動執行。自動判斷環境（既有 git / SVN 工作目錄 / 都不是），詢問要支援的 IDE。
 * 原則：
 *   - 重複安裝只補缺少的部分，不覆蓋同仁改過的任何檔案；可用來加選 IDE。
 *   - 不改任何 IDE 的權限設定，不啟動背景程序，不在專案外建立任何東西。
 *   - 工具本體複製一份到專案的 .guardian/tool/ 並進版控：之後把專案拉下來的人不必安裝。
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
const invoke = require('../lib/invoke');
const { ensureExcludes, ensureHook } = require('../lib/localsetup');
const { ensureProjectDoc, projectDocState, STATE_UNFILLED } = require('../lib/projectdoc');
const { LAUNCHER_FILES, ensureLaunchers } = require('../lib/console');

const TEMPLATES_DIR = path.join(__dirname, '..', '..', 'templates');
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

/** 讀 SVN 的忽略設定轉成 .gitignore 樣式。沒有 svn 指令或失敗時回傳空陣列。 */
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
  // 範本只放和專案類型無關的雜項；編譯產物這類因專案而異的樣式來自 svn:ignore，或由使用者自己補
  const base = fs.readFileSync(path.join(TEMPLATES_DIR, 'gitignore-base.txt'), 'utf8');
  const parts = ['# 由 guardian install 產生（SVN 專案原本沒有 .gitignore）', '.svn/', ''];
  if (svnIgnores.length) parts.push('# --- 來自 SVN 的 svn:ignore ---', ...svnIgnores, '');
  parts.push(base);
  writeText(file, parts.join('\n'));
  toCommit.push('.gitignore');
  report.push(`建立 .gitignore（svn:ignore ${svnIgnores.length} 條 + 編輯器與系統雜項）`);
}

function ensureAgentsBlock(repo, report, toCommit) {
  const committable = canCommitAfterEdit(repo, agents.AGENTS_FILE);
  const action = agents.ensureBlock(repo.root, loadConfig(repo));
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

function listFiles(dir, base = dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? listFiles(full, base) : [toPosix(path.relative(base, full))];
  }).sort();
}

function sameTool(sourceRoot, targetRoot) {
  const packageFile = path.join(targetRoot, invoke.TOOL_PACKAGE_FILE);
  if (!fs.existsSync(packageFile) || fs.readFileSync(packageFile, 'utf8') !== invoke.TOOL_PACKAGE_TEXT) return false;
  for (const part of invoke.TOOL_PARTS) {
    const source = listFiles(path.join(sourceRoot, part));
    const target = listFiles(path.join(targetRoot, part));
    if (source.length !== target.length || source.some((f, i) => f !== target[i])) return false;
    const differs = source.some(f => !fs.readFileSync(path.join(sourceRoot, part, f)).equals(fs.readFileSync(path.join(targetRoot, part, f))));
    if (differs) return false;
  }
  return true;
}

/**
 * 把正在執行的這一份工具複製到專案的 .guardian/tool/。內容不同就整份換掉（升級）。
 * 用專案內的那一份執行 install 時，來源就是目的地，不必複製。
 * @returns {boolean} 是否有寫入
 */
function ensureTool(repo, report, toCommit) {
  const target = path.join(repo.root, invoke.TOOL_DIR);
  if (invoke.runningFromProject(repo.root)) return false;
  const existed = fs.existsSync(target);
  if (existed && sameTool(invoke.SOURCE_ROOT, target) && fs.existsSync(path.join(target, invoke.TOOL_MANIFEST_FILE))) return false;
  const committable = canCommitAfterEdit(repo, invoke.TOOL_DIR);
  for (const part of invoke.TOOL_PARTS) {
    fs.rmSync(path.join(target, part), { recursive: true, force: true });
    fs.cpSync(path.join(invoke.SOURCE_ROOT, part), path.join(target, part), { recursive: true });
  }
  writeText(path.join(target, invoke.TOOL_PACKAGE_FILE), invoke.TOOL_PACKAGE_TEXT);
  const manifest = [invoke.TOOL_PACKAGE_FILE, ...invoke.TOOL_PARTS.flatMap(part => listFiles(path.join(target, part)).map(f => `${part}/${toPosix(f)}`))];
  writeText(path.join(target, invoke.TOOL_MANIFEST_FILE), `${JSON.stringify(manifest, null, 1)}\n`);
  if (committable) toCommit.push(invoke.TOOL_DIR);
  const label = existed ? `更新專案內的工具複本 ${invoke.TOOL_DIR}/` : `把工具本體複製到 ${invoke.TOOL_DIR}/（進版控，拉下專案的人不必另外安裝）`;
  report.push(committable ? label : `${label}。這個目錄有你尚未提交的修改，請自行提交`);
  return true;
}

/** 把工具複本與所選 IDE 的 skill 目錄加進保護路徑。只增不減：使用者自己加的保護路徑要保留。 */
function ensureIdeConfig(repo, ides) {
  const config = readJson(repo.configPath);
  const nextIdes = [...new Set([...(config.ides || []), ...ides])];
  const skillDirs = nextIdes.map(k => IDES[k].skillDir);
  const nextProtected = [...new Set([...config.protectedPaths, `${invoke.TOOL_DIR}/`, ...LAUNCHER_FILES, ...skillDirs])];
  if (nextIdes.length === (config.ides || []).length && nextProtected.length === config.protectedPaths.length) return false;
  config.ides = nextIdes;
  config.protectedPaths = nextProtected;
  writeJson(repo.configPath, config);
  return true;
}

/**
 * 既有 git 專案：把 guardian 這次寫入的檔案自己提交成一筆，
 * 否則它們會一直是未提交狀態，混進第一個 AI 任務的 commit，新開的 worktree 裡也不會有。
 * 只提交這幾個路徑，使用者暫存區裡的其他東西不受影響。
 */
function commitFiles(repo, files, report) {
  const staged = [...new Set(files)].filter(file => {
    if (git.run(['add', '-A', '--', file], { cwd: repo.root }).status !== 0) return false;
    return git.run(['diff', '--cached', '--quiet', '--', file], { cwd: repo.root }).status === 1;
  });
  if (!staged.length) return;
  git.git(['commit', '--no-verify', '--quiet', '-m', 'guardian: 安裝設定', '--', ...staged], {
    cwd: repo.root,
    env: git.identityEnv(repo),
  });
  report.push(`把 guardian 寫入的檔案提交成一筆 commit（${staged.join('、')}）`);
}

const NESTED_SCAN_DEPTH = 4;
const NESTED_SKIP = new Set(['.git', 'node_modules', '.guardian']);

/** 找出專案裡另外帶著 .git 的資料夾（多半是 clone 進來的參考專案）。 */
function findNestedRepos(root, dir = '', depth = 0) {
  if (depth >= NESTED_SCAN_DEPTH) return [];
  const found = [];
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    if (!entry.isDirectory() || NESTED_SKIP.has(entry.name)) continue;
    const rel = dir ? `${dir}/${entry.name}` : entry.name;
    if (fs.existsSync(path.join(root, rel, '.git'))) found.push(rel);
    else found.push(...findNestedRepos(root, rel, depth + 1));
  }
  return found;
}

/**
 * git 會把「帶著 .git 的子資料夾」記成一個連結而不是內容：內容沒進版控、快照不涵蓋、別人拉下來是空資料夾，而且沒有任何提示。
 * 先把它們排除在這份工作目錄之外並告訴使用者，要不要納入由使用者決定。
 */
function excludeNestedRepos(repo, report) {
  const tracked = new Set(git.git(['ls-files', '-z', '--stage'], { cwd: repo.root }).split('\0').filter(l => l.startsWith('160000')).map(l => l.split('\t')[1]));
  const all = findNestedRepos(repo.root);
  const linked = all.filter(dir => tracked.has(dir));
  if (linked.length) report.push(`[注意] 這些資料夾自己是另一個 git repo，而且已經被這個專案記成「連結」而不是內容：${linked.join('、')}。它們的內容沒有進版控，快照不涵蓋，別人拉下專案會得到空資料夾。要改成納入內容或排除，請自行處理（git rm --cached <資料夾> 之後再決定）`);
  const nested = all.filter(dir => !tracked.has(dir));
  if (!nested.length) return;
  const file = path.join(repo.commonDir, 'info', 'exclude');
  const existing = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const lines = existing.split(/\r?\n/);
  const missing = nested.map(d => `/${d}/`).filter(l => !lines.includes(l));
  if (missing.length) writeText(file, `${existing}${existing && !existing.endsWith('\n') ? '\n' : ''}${missing.join('\n')}\n`);
  report.push(`[注意] 這些資料夾自己是另一個 git repo（多半是 clone 進來的參考專案）：${nested.join('、')}。它們的內容不會進這個專案的版控，快照也不涵蓋，已先在這份工作目錄排除。要把內容納入：刪掉裡面的 .git，再從 .git/info/exclude 拿掉對應那一行`);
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

/**
 * SVN 專案：guardian 寫進專案的檔案要由人加進 SVN，同仁 checkout 後才有。
 * 問得到 svn 就只列還沒加入的；問不到（沒有 svn 指令）就全部列出。
 */
function printSvnTodo(repo, config) {
  const candidates = [
    agents.AGENTS_FILE,
    '.guardian',
    ...(config.projectDoc ? [config.projectDoc] : []),
    ...config.ides.map(k => IDES[k].pointer && IDES[k].pointer.file).filter(Boolean),
  ].filter(f => fs.existsSync(path.join(repo.root, f)));
  const res = spawnSync('svn', ['status', '--depth=empty', '--', ...candidates], {
    cwd: repo.root, encoding: 'utf8', timeout: SVN_TIMEOUT_MS, windowsHide: true,
  });
  const known = res.status === 0;
  const pending = known
    ? candidates.filter(f => res.stdout.split(/\r?\n/).some(l => l.startsWith('?') && toPosix(l.slice(1).trim()) === f))
    : candidates;
  if (pending.length) {
    console.log(`  SVN：以下${known ? '還沒加入 SVN' : '若還沒加入 SVN'}，請你加入並 svn commit，同仁 checkout 後才有規則與工具：`);
    for (const f of pending) console.log(`    svn add "${f}"`);
  }
  console.log('  SVN：.git 不進 SVN，所以每位同仁 checkout 後要各自執行一次 guardian install（用專案內的這一份即可）。');
  console.log('  SVN：.git、.guardian/current-task.md、.guardian/report.md、.guardian/audit-brief.md、.guardian/audit-result.md 不要加進 SVN。');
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
  // install 之後一律用專案內的那一份，印出來的指令也照那個寫法
  invoke.enableProjectForm();
  const mode = flags.mode || MODE_DEV;
  if (!MODES.includes(mode)) throw new Error(`--mode 必須是 ${MODES.join(' 或 ')}`);

  const env = detectEnvironment(cwd);
  // SVN 專案由同仁 checkout 下來時沒有本機 git，但設定檔已經在：沿用裡面選好的 IDE
  const previousConfig = readJson(path.join(env.root, CONFIG_FILE));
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
  excludeNestedRepos(repo, report);
  const toolChanged = ensureTool(repo, report, toCommit);
  const blockChanged = ensureAgentsBlock(repo, report, toCommit);
  ensurePointers(repo, ides, (previousConfig && previousConfig.ides) || [], report, toCommit);
  ensureHook(repo, report);
  const launcherCommittable = LAUNCHER_FILES.filter(f => canCommitAfterEdit(repo, f));
  const launchersChanged = ensureLaunchers(repo.root);
  if (launchersChanged.length) {
    toCommit.push(...launchersChanged.filter(f => launcherCommittable.includes(f)));
    report.push(`建立控制台的啟動檔 ${launchersChanged.join('、')}（看工作流程與目前位置、調整設定與 playbook；Windows 點兩下 .bat，macOS 與 Linux 執行 .sh）`);
  }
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
  if (toolChanged) refresh.push(`${invoke.TOOL_DIR}/`);
  refresh.push(...launchersChanged);
  recordManifest(repo, config, { refresh });
  takeSnapshot(repo, { label: 'install' });
  audit(repo, 'install', { env: env.kind, mode: config.mode, ides: config.ides });

  console.log(`[guardian] 安裝完成：${repo.root}`);
  console.log(`  環境：${ENV_LABELS[env.kind]}　模式：${config.mode}　IDE：${config.ides.length ? config.ides.map(k => IDES[k].label).join('、') : '（未指定，只寫 AGENTS.md）'}`);
  if (report.length === 0) console.log('  沒有需要補的項目（已安裝過）。');
  for (const line of report) console.log(`  - ${line}`);
  if (env.kind === ENV_SVN) printSvnTodo(repo, config);
  if (!config.ides.length) console.log(`  要加選 IDE：guardian install --ides=<${IDE_KEYS.join('|')}>（可用逗號複選）`);
  const docUnfilled = projectDoc && projectDocState(repo.root, projectDoc) === STATE_UNFILLED;
  if (docUnfilled) {
    console.log(`  ${projectDoc} 還是空白模板：動工前 AI 會先找你把它填起來（新專案問你想開發什麼；既有專案先讀程式，再請你糾正與補充）。`);
  }
  console.log(`  控制台：Windows 點兩下 ${LAUNCHER_FILES[0]}，macOS 與 Linux 執行 ./${LAUNCHER_FILES[1]}（或 guardian ui）。顯示工作流程與目前位置，也可以調整設定與 playbook。`);
  console.log('  背景快照：guardian daemon start（每台電腦各自執行，重開機後要再執行一次）');
  // 不催促送出：專案可能只在本機，要不要送、什麼時候送由使用者決定
  console.log('  安裝已提交在本機，不必另外送出。日後這個專案送出時會一起帶出去；拉下專案的人用上面選的 IDE 開啟，直接告訴 AI 要做什麼即可，不必再安裝。');
  // 安裝常常是 AI 代為執行的，而 IDE 多半在 session 開始時才載入 AGENTS.md：規則直接印在這裡，它才看得到
  console.log('');
  console.log('  給 AI（這次安裝如果是你執行的）：這個專案從現在起由 guardian 管理，包含目前這個 session。');
  console.log('    1. 現在就讀 AGENTS.md 裡「guardian 工作流程」那一段。');
  console.log('    2. 之後修改任何檔案之前，先執行 guardian start "<任務描述>"，再小的修改、和使用者討論完才動工也一樣。');
  console.log('    3. guardian finish 成功之前，任務不算完成，不要向使用者回報完成。');
  if (docUnfilled) {
    const intro = require('../lib/guide').alignIntro(repo, config);
    console.log(`    4. ${projectDoc} 還是空白模板：由你現在就處理，不要把指令交給使用者去執行。執行 guardian playbook ${intro.playbook} 照步驟做。${intro.lead}`);
    for (const line of intro.opening) console.log(`         ${line}`);
    console.log('       使用者自己明確表示不需要對齊時（例如這是既有專案，只是要加功能）才跳過。');
  }
  return 0;
}

module.exports = { runInstall };
