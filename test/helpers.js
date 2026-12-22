'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, spawn } = require('child_process');

const BIN = path.join(__dirname, '..', 'bin', 'guardian.js');
const TMP_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'guardian-test-'));
// 保險庫導到暫存目錄，測試不碰使用者家目錄
const ENV = { ...process.env, GUARDIAN_HOME: path.join(TMP_ROOT, 'home') };

process.on('exit', () => {
  try { fs.rmSync(TMP_ROOT, { recursive: true, force: true }); } catch { /* Windows 偶爾鎖檔，留給系統清 */ }
});

let counter = 0;
function tempDir(name = 'repo') {
  const dir = path.join(TMP_ROOT, `${name}-${++counter}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function guardian(cwd, ...args) {
  const res = spawnSync(process.execPath, [BIN, ...args], { cwd, env: ENV, encoding: 'utf8' });
  return { code: res.status, out: res.stdout, err: res.stderr, all: `${res.stdout}${res.stderr}` };
}

function guardianAsync(cwd, ...args) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [BIN, ...args], { cwd, env: ENV });
    let all = '';
    child.stdout.on('data', d => { all += d; });
    child.stderr.on('data', d => { all += d; });
    child.on('close', code => resolve({ code, all }));
  });
}

function git(cwd, ...args) {
  const res = spawnSync('git', args, { cwd, env: ENV, encoding: 'utf8' });
  return { code: res.status, out: res.stdout.trim(), err: res.stderr };
}

function write(dir, file, content) {
  const target = path.join(dir, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
}

function read(dir, file) {
  return fs.readFileSync(path.join(dir, file), 'utf8');
}

function exists(dir, file) {
  return fs.existsSync(path.join(dir, file));
}

/**
 * 已有一筆 commit 的 git 專案，並完成 guardian install。
 * 預設關掉展示關卡（finish 不必帶 --approved）與隔離審查，讓其他測試專注在各自要驗的事；
 * 要測它們時傳 approval: true、audit: true；要保留預設開啟的編輯鎖傳 editLock: true；要測「脈絡文件空白時先問使用者」傳 align: true。
 */
function installedRepo(files = { 'src/a.c': 'int a(void) { return 1; }\n', 'src/b.c': 'int b(void) { return 2; }\n' }, { approval = false, audit = false, ides = 'kilo,claude', align = false, editLock = false } = {}) {
  const dir = tempDir();
  git(dir, 'init', '--quiet');
  git(dir, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  git(dir, 'config', 'user.name', 'tester');
  git(dir, 'config', 'user.email', 'tester@example.com');
  git(dir, 'config', 'core.autocrlf', 'false');
  for (const [file, content] of Object.entries(files)) write(dir, file, content);
  const preset = {};
  if (!approval) preset.finish = { mode: 'merge', requireApproval: false };
  if (!audit) preset.audit = { enabled: false };
  // 編輯鎖預設開啟；多數測試會在任務外直接改檔來佈置情境，所以這裡預設關掉
  if (!editLock) preset.editLock = { enabled: false };
  if (Object.keys(preset).length) write(dir, '.guardian/config.json', JSON.stringify(preset, null, 2) + '\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '--quiet', '-m', 'init');
  const res = guardian(dir, 'install', `--ides=${ides}`);
  if (res.code !== 0) throw new Error(`install 失敗：${res.all}`);
  // 「脈絡文件空白，先問使用者」只問一次；預設當成使用者已回答過直接開工
  if (!align) write(dir, '.git/guardian/align.json', '{"skipped":true}\n');
  return dir;
}

const DECLARATION = '.guardian/current-task.md';

function insertAfterHeading(text, headingPattern, content) {
  const lines = text.split(/\r?\n/);
  const index = lines.findIndex(l => /^#{2,3}\s/.test(l) && headingPattern.test(l));
  if (index === -1) throw new Error(`找不到標題 ${headingPattern}`);
  lines.splice(index + 1, 0, '', ...content);
  return lines.join('\n');
}

function fillDeclaration(dir, { modify = [], add = [], del = [] } = {}) {
  const asList = items => (items.length ? items.map(i => `- ${i}`) : ['- 無']);
  let text = read(dir, DECLARATION);
  text = insertAfterHeading(text, /要修改/, asList(modify));
  text = insertAfterHeading(text, /要新增/, asList(add));
  text = insertAfterHeading(text, /要刪除/, asList(del));
  text = insertAfterHeading(text, /入口/, ['a()']);
  text = insertAfterHeading(text, /驗證/, ['guardian check']);
  text = insertAfterHeading(text, /不做/, ['不重構其他檔案']);
  write(dir, DECLARATION, text);
}

function fillSummary(dir) {
  let text = read(dir, DECLARATION);
  text = insertAfterHeading(text, /做了什麼/, ['改了 a()']);
  text = insertAfterHeading(text, /為什麼/, ['需求']);
  text = insertAfterHeading(text, /遺留/, ['無']);
  text = insertAfterHeading(text, /專案文件/, ['不需要：沒有改變方向或架構']);
  write(dir, DECLARATION, text);
}

const AUDIT_RESULT = '.guardian/audit-result.md';

/** 扮演審查者：把結果檔每一項填上結論與證據。verdicts 可指定個別項目的結論，其餘為「通過」。 */
function fillAudit(dir, verdicts = {}, { skip = [] } = {}) {
  let id = null;
  const lines = read(dir, AUDIT_RESULT).split('\n').map(line => {
    const section = line.match(/^##\s+([\w-]+)/);
    if (section) id = section[1];
    if (!id || skip.includes(id)) return line;
    if (line.startsWith('結論：')) return `結論：${verdicts[id] || '通過'}`;
    if (line.startsWith('證據：')) return '證據：src/a.c:1';
    return line;
  });
  write(dir, AUDIT_RESULT, lines.join('\n'));
}

function setConfig(dir, mutate) {
  const file = path.join(dir, '.guardian', 'config.json');
  const config = JSON.parse(fs.readFileSync(file, 'utf8'));
  mutate(config);
  fs.writeFileSync(file, JSON.stringify(config, null, 2) + '\n');
  // 設定檔是保護路徑：由「人」在任務開始前改好並提交
  git(dir, 'add', '-A');
  git(dir, 'commit', '--quiet', '--no-verify', '-m', 'config');
}

module.exports = {
  tempDir, guardian, guardianAsync, git, write, read, exists,
  installedRepo, fillDeclaration, fillSummary, fillAudit, setConfig, DECLARATION, AUDIT_RESULT,
};
