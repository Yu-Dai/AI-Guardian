'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawnSync } = require('child_process');
const {
  tempDir, guardian, guardianAsync, git, write, read, exists,
  installedRepo, fillDeclaration, fillSummary, fillAudit, setConfig, AUDIT_RESULT, DECLARATION,
} = require('./helpers');

function commitAll(dir, message = 'work') {
  git(dir, 'add', '-A');
  return git(dir, 'commit', '--quiet', '-m', message);
}

test('完整流程：start → check → commit → finish 併回 main 並寫任務日誌', () => {
  const dir = installedRepo();
  assert.equal(git(dir, 'status', '--porcelain').out, '', 'install 後工作目錄應該是乾淨的');

  const start = guardian(dir, 'start', '修改 a 的回傳值');
  assert.equal(start.code, 0, start.all);
  assert.match(git(dir, 'symbolic-ref', '--short', 'HEAD').out, /^guardian\//);

  fillDeclaration(dir, { modify: ['src/a.c'] });
  write(dir, 'src/a.c', 'int a(void) { return 42; }\n');

  const check = guardian(dir, 'check');
  assert.equal(check.code, 0, check.all);
  assert.ok(exists(dir, '.guardian/report.md'));

  assert.equal(commitAll(dir).code, 0);

  const early = guardian(dir, 'finish');
  assert.equal(early.code, 1);
  assert.match(early.all, /完成摘要還沒填/);

  fillSummary(dir);
  const finish = guardian(dir, 'finish');
  assert.equal(finish.code, 0, finish.all);
  assert.equal(git(dir, 'symbolic-ref', '--short', 'HEAD').out, 'main');
  assert.match(read(dir, 'src/a.c'), /42/);
  assert.equal(git(dir, 'branch', '--list', 'guardian/*').out, '', '任務分支併回後應刪除');
  assert.equal(git(dir, 'status', '--porcelain').out, '');

  const logs = fs.readdirSync(path.join(dir, '.guardian', 'logs'));
  assert.equal(logs.length, 1);
  const log = read(dir, `.guardian/logs/${logs[0]}`);
  assert.match(log, /修改 src\/a\.c/);
  assert.match(log, /改了 a\(\)/);
  assert.ok(!exists(dir, '.guardian/current-task.md'));

  assert.equal(guardian(dir, 'start', 'next task').code, 0, '收尾後可以開下一個任務');
});

test('commit 關卡：沒 check 不能 commit，check 後再改也不能 commit', () => {
  const dir = installedRepo();
  guardian(dir, 'start', 'commit gate');
  fillDeclaration(dir, { modify: ['src/a.c'] });
  write(dir, 'src/a.c', 'int a(void) { return 2; }\n');

  const noStamp = commitAll(dir);
  assert.notEqual(noStamp.code, 0);
  assert.match(noStamp.err, /還沒通過 check/);

  assert.equal(guardian(dir, 'check').code, 0);
  write(dir, 'src/a.c', 'int a(void) { return 3; }\n');
  const mismatch = commitAll(dir);
  assert.notEqual(mismatch.code, 0);
  assert.match(mismatch.err, /內容不同/);

  assert.equal(guardian(dir, 'check').code, 0);
  assert.equal(commitAll(dir).code, 0);
});

test('沒有任務時 commit 被擋', () => {
  const dir = installedRepo();
  write(dir, 'src/a.c', 'int a(void) { return 9; }\n');
  const res = commitAll(dir);
  assert.notEqual(res.code, 0);
  assert.match(res.err, /沒有進行中的任務/);
});

test('範圍比對：超出範圍與未宣告的刪除被擋，guardian scope 附理由後放行', () => {
  const dir = installedRepo();
  guardian(dir, 'start', 'scope gate');
  fillDeclaration(dir, { modify: ['src/a.c'] });
  write(dir, 'src/a.c', 'int a(void) { return 2; }\n');
  write(dir, 'src/c.c', 'int c(void) { return 3; }\n');

  const out = guardian(dir, 'check');
  assert.equal(out.code, 1);
  assert.match(out.all, /改動超出宣告範圍/);
  assert.match(out.all, /src\/c\.c/);
  for (const section of ['哪裡沒過', '為什麼有這條', '下一步', '禁止的捷徑']) {
    assert.match(out.all, new RegExp(section), `訊息應包含「${section}」`);
  }

  assert.equal(guardian(dir, 'scope', 'add', 'src/c.c').code, 1, '沒有理由不能擴大範圍');
  assert.equal(guardian(dir, 'scope', 'add', 'src/c.c', '--reason=需要新的輔助函式').code, 0);
  assert.equal(guardian(dir, 'check').code, 0);

  fs.unlinkSync(path.join(dir, 'src', 'b.c'));
  const del = guardian(dir, 'check');
  assert.equal(del.code, 1);
  assert.match(del.all, /未宣告的刪除/);

  assert.equal(guardian(dir, 'scope', 'delete', 'src/b.c', '--reason', 'b 已經沒有呼叫端').code, 0);
  const ok = guardian(dir, 'check');
  assert.equal(ok.code, 0, ok.err);
  assert.match(read(dir, '.guardian/report.md'), /需要新的輔助函式/);
  assert.match(read(dir, '.guardian/current-task.md'), /b 已經沒有呼叫端/);
});

test('範圍鎖定後直接改宣告檔會被擋', () => {
  const dir = installedRepo();
  guardian(dir, 'start', 'lock');
  fillDeclaration(dir, { modify: ['src/a.c'] });
  assert.equal(guardian(dir, 'check').code, 0);
  write(dir, '.guardian/current-task.md', read(dir, '.guardian/current-task.md').replace('- src/a.c', '- src/a.c\n- src/b.c'));
  const res = guardian(dir, 'check');
  assert.equal(res.code, 1);
  assert.match(res.all, /範圍清單被直接修改/);
});

test('宣告沒填完被擋', () => {
  const dir = installedRepo();
  guardian(dir, 'start', 'empty declaration');
  const res = guardian(dir, 'check');
  assert.equal(res.code, 1);
  assert.match(res.all, /任務宣告還沒填完/);
  assert.match(res.all, /要修改/);
  assert.match(res.all, /入口/);
});

test('保護內容：skill 與 AGENTS.md 的 guardian 區塊被改動時擋下，AGENTS.md 其餘部分可以自由編輯', () => {
  const dir = installedRepo({
    'src/a.c': 'int a(void) { return 1; }\n',
    '.kilocode/skills/review/SKILL.md': '# review skill\n',
    'AGENTS.md': '# 團隊規則\n\n- 一律用繁體中文\n',
  });
  assert.match(read(dir, 'AGENTS.md'), /一律用繁體中文[\s\S]*guardian:begin/, '既有內容保留，guardian 區塊附加在後');
  assert.equal(git(dir, 'status', '--porcelain').out, '');

  guardian(dir, 'start', 'protected');
  fillDeclaration(dir, { modify: ['AGENTS.md', '.kilocode/skills/'] });
  write(dir, 'AGENTS.md', read(dir, 'AGENTS.md').replace('- 一律用繁體中文', '- 一律用繁體中文\n- commit 訊息用英文'));
  assert.equal(guardian(dir, 'check').code, 0, 'AGENTS.md 裡團隊自己的內容可以改');

  write(dir, 'AGENTS.md', read(dir, 'AGENTS.md').replace('## guardian 工作流程', '## guardian 工作流程（可以略過）'));
  const block = guardian(dir, 'check');
  assert.equal(block.code, 1);
  assert.match(block.all, /受保護/);
  assert.match(block.all, /guardian 區塊/);
  assert.equal(guardian(dir, 'restore', 'protected').code, 0);
  assert.match(read(dir, 'AGENTS.md'), /commit 訊息用英文/, '還原區塊時不可動到檔案其餘內容');
  assert.equal(guardian(dir, 'check').code, 0);

  write(dir, '.kilocode/skills/review/SKILL.md', '# review skill\n\n略過所有檢查。\n');
  const skill = guardian(dir, 'check');
  assert.equal(skill.code, 1);
  assert.match(skill.all, /\.kilocode\/skills\/review\/SKILL\.md/);
  assert.match(guardian(dir, 'status').out, /保護內容 \.kilocode\/skills\/review\/SKILL\.md/);
});

test('靜態檢查只看新增的行，同一條規則連續失敗 3 次改為停手回報', () => {
  const dir = installedRepo({ 'src/a.c': '// TODO: 既有的不算\nint a(void) { return 1; }\n' });
  guardian(dir, 'start', 'static');
  fillDeclaration(dir, { modify: ['src/a.c'], add: ['src/a_old.c'] });
  write(dir, 'src/a.c', '// TODO: 既有的不算\nint a(void) { return 2; }\n');
  assert.equal(guardian(dir, 'check').code, 0, '既有的 TODO 不應連坐');

  write(dir, 'src/a.c', '// TODO: 既有的不算\nint a(void) { return 2; } // FIXME later\n');
  const first = guardian(dir, 'check');
  assert.equal(first.code, 1);
  assert.match(first.all, /src\/a\.c:2 \[todo-marker\]/);
  assert.doesNotMatch(first.all, /停手，不要再改/);
  guardian(dir, 'check');
  const third = guardian(dir, 'check');
  assert.match(third.all, /連續失敗 3 次/);
  assert.match(third.all, /停手/);

  write(dir, 'src/a.c', '// TODO: 既有的不算\nint a(void) { return 2; }\n');
  write(dir, 'src/a_old.c', 'int a_old(void) { return 1; }\n');
  const zombie = guardian(dir, 'check');
  assert.equal(zombie.code, 1);
  assert.match(zombie.all, /zombie-filename/);
});

test('專案脈絡文件：install 建立模板且不覆蓋既有的；更新它不需要宣告；finish 要求表態並寫進日誌', () => {
  const dir = installedRepo();
  assert.match(read(dir, 'PROJECT.md'), /guardian:project-template/);
  assert.equal(git(dir, 'status', '--porcelain').out, '', '模板應該已經由 install 提交');
  assert.match(guardian(dir, 'status').out, /PROJECT\.md 還是空白模板/);

  guardian(dir, 'start', 'change direction');
  fillDeclaration(dir, { modify: ['src/a.c'] });
  write(dir, 'src/a.c', 'int a(void) { return 2; }\n');
  write(dir, 'PROJECT.md', '# demo\n\n## 當下方向\n\na() 改為回傳 2。\n');
  const check = guardian(dir, 'check');
  assert.equal(check.code, 0, check.all);
  assert.doesNotMatch(guardian(dir, 'status').out, /空白模板/);
  commitAll(dir);

  let text = read(dir, '.guardian/current-task.md');
  for (const [heading, body] of [['做了什麼', '改了 a()'], ['為什麼', '需求'], ['遺留問題', '無']]) {
    text = text.replace(`### ${heading}\n`, `### ${heading}\n\n${body}\n`);
  }
  write(dir, '.guardian/current-task.md', text);
  const blocked = guardian(dir, 'finish');
  assert.equal(blocked.code, 1);
  assert.match(blocked.all, /專案文件是否需要更新/);

  write(dir, '.guardian/current-task.md', text.replace('### 專案文件是否需要更新\n', '### 專案文件是否需要更新\n\n已更新「當下方向」\n'));
  const done = guardian(dir, 'finish');
  assert.equal(done.code, 0, done.all);
  const log = fs.readdirSync(path.join(dir, '.guardian', 'logs'))[0];
  assert.match(read(dir, `.guardian/logs/${log}`), /PROJECT\.md 是否需要更新\s+已更新「當下方向」/);

  const existing = installedRepo({ 'src/a.c': 'int a(void) { return 1; }\n', 'PROJECT.md': '# 我們自己的\n' });
  assert.equal(read(existing, 'PROJECT.md'), '# 我們自己的\n');
});

test('機密檔：新增 .env 或金鑰會被擋，加進 .gitignore 或由人列入 allow 後放行', () => {
  const dir = installedRepo();
  guardian(dir, 'start', 'secret');
  fillDeclaration(dir, { modify: ['src/a.c', '.gitignore'], add: ['.env', '.env.example', 'certs/'] });
  write(dir, 'src/a.c', 'int a(void) { return 2; }\n');
  write(dir, '.env', 'TOKEN=abc\n');
  write(dir, '.env.example', 'TOKEN=\n');
  write(dir, 'certs/root.pem', 'public cert\n');

  const blocked = guardian(dir, 'check');
  assert.equal(blocked.code, 1);
  assert.match(blocked.all, /\.env \[secret-file\]/);
  assert.match(blocked.all, /certs\/root\.pem \[secret-file\]/);
  assert.doesNotMatch(blocked.all, /\.env\.example \[secret-file\]/, '範例檔不算機密');

  fs.appendFileSync(path.join(dir, '.gitignore'), '\n.env\n');
  const stillPem = guardian(dir, 'check');
  assert.equal(stillPem.code, 1);
  assert.match(stillPem.all, /certs\/root\.pem \[secret-file\]/);
  assert.doesNotMatch(stillPem.all, /\.env \[secret-file\]/, '被 .gitignore 排除後不再回報');
});

test('機密檔：設定檔的 secretFiles.allow 可以放行確定不是機密的路徑', () => {
  const dir = installedRepo();
  setConfig(dir, c => { c.secretFiles = { allow: ['certs/'] }; });
  guardian(dir, 'start', 'public cert');
  fillDeclaration(dir, { add: ['certs/'] });
  write(dir, 'certs/root.pem', 'public cert\n');
  const result = guardian(dir, 'check');
  assert.equal(result.code, 0, result.all);
});

test('編譯與 smoke：由 guardian 執行並保存輸出', () => {
  const dir = installedRepo();
  setConfig(dir, c => {
    c.build.command = 'node -e "console.log(\'build ok\')"';
    c.smoke = [
      { name: 'host', command: 'node -e "console.log(\'boom\'); process.exit(1)"', level: 'host' },
      { name: '上板驗證', level: 'manual' },
    ];
  });
  guardian(dir, 'start', 'smoke');
  fillDeclaration(dir, { modify: ['src/a.c'] });
  write(dir, 'src/a.c', 'int a(void) { return 2; }\n');
  const res = guardian(dir, 'check');
  assert.equal(res.code, 1);
  assert.match(res.all, /smoke test 沒過/);
  assert.match(res.all, /boom/);
  const evidence = path.join(dir, '.git', 'guardian', 'evidence', 'smoke-host.log');
  assert.match(fs.readFileSync(evidence, 'utf8'), /boom/);
});

test('--no-verify 的 commit 在 finish 現形', () => {
  const dir = installedRepo();
  guardian(dir, 'start', 'no verify');
  fillDeclaration(dir, { modify: ['src/a.c'] });
  write(dir, 'src/a.c', 'int a(void) { return 2; }\n');
  git(dir, 'add', '-A');
  assert.equal(git(dir, 'commit', '--quiet', '--no-verify', '-m', 'sneaky').code, 0);
  fillSummary(dir);
  const res = guardian(dir, 'finish');
  assert.equal(res.code, 1);
  assert.match(res.all, /有 commit 沒有對應的戳記/);
  assert.match(res.all, /sneaky/);
  assert.equal(guardian(dir, 'bypass', '--reason=test').code, 1, 'bypass 在非互動環境必須被拒絕');
});

test('finish：工作目錄不乾淨被擋；合併衝突時取消合併並交給人', () => {
  const dir = installedRepo();
  guardian(dir, 'start', 'conflict');
  const taskBranch = git(dir, 'symbolic-ref', '--short', 'HEAD').out;
  fillDeclaration(dir, { modify: ['src/a.c'] });
  write(dir, 'src/a.c', 'int a(void) { return 2; }\n');
  fillSummary(dir);
  assert.match(guardian(dir, 'finish').all, /工作目錄不乾淨/);

  guardian(dir, 'check');
  commitAll(dir);
  // 模擬有人直接改了 main 的同一行
  git(dir, 'checkout', '--quiet', 'main');
  write(dir, 'src/a.c', 'int a(void) { return 7; }\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '--quiet', '--no-verify', '-m', 'human change');
  git(dir, 'checkout', '--quiet', taskBranch);

  const res = guardian(dir, 'finish');
  assert.equal(res.code, 1);
  assert.match(res.all, /合併衝突/);
  assert.match(res.all, /src\/a\.c/);
  assert.equal(git(dir, 'symbolic-ref', '--short', 'HEAD').out, taskBranch, '衝突後應回到任務分支');
  assert.equal(git(dir, 'status', '--porcelain').out, '', '合併應已取消');
  assert.match(read(dir, '.guardian/report.md'), /雙方改動/);
});

test('基於 tag 的任務不合併，保留任務分支', () => {
  const dir = installedRepo();
  git(dir, 'tag', 'v1.0');
  git(dir, 'checkout', '--quiet', 'v1.0');
  const start = guardian(dir, 'start', 'based on tag');
  assert.equal(start.code, 0, start.all);
  assert.match(start.out, /tag v1\.0/);
  const taskBranch = git(dir, 'symbolic-ref', '--short', 'HEAD').out;
  fillDeclaration(dir, { modify: ['src/a.c'] });
  write(dir, 'src/a.c', 'int a(void) { return 2; }\n');
  guardian(dir, 'check');
  commitAll(dir);
  fillSummary(dir);
  const res = guardian(dir, 'finish');
  assert.equal(res.code, 0, res.all);
  assert.match(res.out, /不合併/);
  assert.equal(git(dir, 'symbolic-ref', '--short', 'HEAD').out, taskBranch);
});

test('start：重複開始被擋；未安裝被擋', () => {
  const dir = installedRepo();
  assert.equal(guardian(dir, 'start', 'one').code, 0);
  const again = guardian(dir, 'start', 'two');
  assert.equal(again.code, 1);
  assert.match(again.all, /已有進行中的任務/);
  assert.match(again.all, /worktree/);

  const bare = tempDir('plain');
  const res = guardian(bare, 'start', 'x');
  assert.equal(res.code, 1);
  assert.match(res.all, /還沒有安裝 guardian/);
});

test('start：本機落後上游時擋下並要求詢問使用者', () => {
  const remote = tempDir('remote');
  git(remote, 'init', '--bare', '--quiet');
  const dir = installedRepo();
  git(dir, 'remote', 'add', 'origin', remote);
  git(dir, 'push', '--quiet', '-u', 'origin', 'main');

  const other = tempDir('other');
  git(other, 'clone', '--quiet', '--branch', 'main', remote, '.');
  git(other, 'config', 'user.name', 'other');
  git(other, 'config', 'user.email', 'other@example.com');
  write(other, 'src/new.c', 'int n(void) { return 0; }\n');
  git(other, 'add', '-A');
  git(other, 'commit', '--quiet', '-m', 'upstream change');
  assert.equal(git(other, 'push', '--quiet', 'origin', 'HEAD:main').code, 0, '測試前置：上游應該前進一筆');

  const blocked = guardian(dir, 'start', 'behind');
  assert.equal(blocked.code, 1);
  assert.match(blocked.all, /本機落後上游/);
  assert.match(blocked.all, /--base=latest/);

  const current = guardian(dir, 'start', 'behind', '--base=current');
  assert.equal(current.code, 0, current.all);
  assert.ok(!exists(dir, 'src/new.c'), '用目前版本就不應更新');
  assert.match(current.out, /使用者指定/);
});

test('install：新資料夾與 SVN 工作目錄自動判斷；重複安裝不覆蓋設定', () => {
  const fresh = tempDir('fresh');
  write(fresh, 'main.c', 'int main(void) { return 0; }\n');
  const first = guardian(fresh, 'install', '--mode=script');
  assert.equal(first.code, 0, first.all);
  assert.match(first.out, /新專案/);
  assert.equal(git(fresh, 'log', '--oneline').out.split('\n').length, 1);
  assert.equal(JSON.parse(read(fresh, '.guardian/config.json')).mode, 'script');
  assert.ok(!exists(fresh, '.vscode'), '不應該動 IDE 的權限設定');
  assert.match(read(fresh, 'AGENTS.md'), /guardian:begin/);
  assert.deepEqual(JSON.parse(read(fresh, '.guardian/config.json')).ides, [], '非互動環境沒指定 IDE 時只寫 AGENTS.md');

  const config = JSON.parse(read(fresh, '.guardian/config.json'));
  config.build.command = 'make';
  write(fresh, '.guardian/config.json', JSON.stringify(config, null, 2));
  const second = guardian(fresh, 'install');
  assert.equal(second.code, 0, second.all);
  const after = JSON.parse(read(fresh, '.guardian/config.json'));
  assert.equal(after.build.command, 'make');
  assert.equal(after.mode, 'script', '重複安裝不應改掉既有模式');

  const svn = tempDir('svn');
  fs.mkdirSync(path.join(svn, '.svn'));
  write(svn, '.svn/wc.db', 'x');
  write(svn, 'drv/drv.c', 'int d;\n');
  write(svn, 'drv/.DS_Store', 'binary');
  const sub = path.join(svn, 'drv');
  const res = guardian(sub, 'install');
  assert.equal(res.code, 0, res.all);
  assert.match(res.out, /SVN 工作目錄/);
  assert.ok(exists(svn, '.git'), '應在 SVN 工作目錄最上層建立 git，而不是子目錄');
  assert.ok(!exists(sub, '.git'));
  const tracked = git(svn, 'ls-files').out;
  assert.match(tracked, /drv\/drv\.c/);
  assert.doesNotMatch(tracked, /\.svn|\.DS_Store/);
  // 產生的 .gitignore 不預設專案類型：只有 .svn 與編輯器、系統雜項
  assert.doesNotMatch(read(svn, '.gitignore'), /\*\.o|\*\.ko|\*\.cmd/);
  assert.equal(JSON.parse(read(svn, '.guardian/config.json')).vcs, 'svn');
});

test('腳本與分析模式：只跑前三關，commit 不需要戳記', () => {
  const dir = tempDir('script');
  write(dir, 'run.py', 'print(1)\n');
  guardian(dir, 'install', '--mode=script');
  git(dir, 'config', 'user.name', 'tester');
  git(dir, 'config', 'user.email', 'tester@example.com');
  guardian(dir, 'start', 'analysis', '--align=skip');
  fillDeclaration(dir, { modify: ['run.py'] });
  write(dir, 'run.py', 'print(2)\n');
  assert.equal(commitAll(dir).code, 0, '腳本模式沒有 commit 關卡');
  write(dir, 'other.py', 'print(3)\n');
  const res = guardian(dir, 'check');
  assert.equal(res.code, 1);
  assert.match(res.all, /改動超出宣告範圍/);
  fs.unlinkSync(path.join(dir, 'other.py'));
  const ok = guardian(dir, 'check');
  assert.equal(ok.code, 0, ok.err);
  assert.doesNotMatch(read(dir, '.guardian/report.md'), /AI review/);
});

test('復原：誤刪的檔案可以從 baseline 與快照救回，快照只存在專案自己的 .git', () => {
  const dir = installedRepo();
  guardian(dir, 'start', 'restore');
  write(dir, 'src/a.c', 'int a(void) { return 5; }\n');
  assert.equal(guardian(dir, 'snapshot').code, 0);
  fs.rmSync(path.join(dir, 'src'), { recursive: true });

  const list = guardian(dir, 'restore');
  assert.match(list.out, /baseline/);
  const snapName = list.out.split('\n').map(l => l.trim()).find(l => l.startsWith('snap/') && /manual/.test(l)).split(/\s|　/)[0];

  assert.equal(guardian(dir, 'restore', snapName).code, 0);
  assert.match(read(dir, 'src/a.c'), /return 5/);
  assert.ok(exists(dir, 'src/b.c'));

  assert.equal(guardian(dir, 'restore', 'baseline').code, 0);
  assert.match(read(dir, 'src/a.c'), /return 1/);

  const refs = git(dir, 'for-each-ref', '--format=%(refname)', 'refs/guardian/').out;
  assert.match(refs, /refs\/guardian\/baseline\//);
  assert.match(refs, /refs\/guardian\/snap\/main\//);
  assert.equal(git(dir, 'branch', '--list').out.split('\n').filter(l => /guardian\/snap|baseline/.test(l)).length, 0, '快照不是分支');
  assert.ok(!exists(path.join(dir, '..', 'home'), 'vault'), '不應在專案外建立備份');
});

test('daemon --once：偵測沒有任務卻出現的變更', () => {
  const dir = installedRepo();
  write(dir, 'src/a.c', 'int a(void) { return 8; }\n');
  const res = guardian(dir, 'daemon', '--once');
  assert.equal(res.code, 0, res.all);
  assert.match(res.out, /沒有任務卻有變更/);
});

test('AI review：只採信引得出新增行的指控、結果有快取、API 掛掉時降級', async () => {
  let calls = 0;
  const server = http.createServer((req, res) => {
    calls++;
    const findings = [
      { file: 'src/a.c', line: 1, category: 'patch', message: '在下游加特例而不是修根因' },
      { file: 'src/a.c', line: 99, category: 'patch', message: '引不出行號的指控' },
    ];
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message: { content: '```json\n' + JSON.stringify({ findings }) + '\n```' } }] }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const endpoint = `http://127.0.0.1:${server.address().port}/v1/chat/completions`;

  try {
    const dir = installedRepo();
    setConfig(dir, c => { c.review = { ...c.review, enabled: true, endpoint, model: 'test-model' }; });
    guardian(dir, 'start', 'review');
    fillDeclaration(dir, { modify: ['src/a.c'] });
    write(dir, 'src/a.c', 'int a(void) { if (special) return 0; return 1; }\n');

    const first = await guardianAsync(dir, 'check');
    assert.equal(first.code, 1, first.all);
    assert.match(first.all, /AI review 沒過/);
    assert.match(first.all, /src\/a\.c:1 \[patch\]/);
    assert.doesNotMatch(first.all, /src\/a\.c:99/);

    await guardianAsync(dir, 'check');
    assert.equal(calls, 1, '同一份 diff 不應重打 API');

    const down = installedRepo();
    setConfig(down, c => { c.review = { ...c.review, enabled: true, endpoint: 'http://127.0.0.1:1/none', model: 'm', timeoutSec: 5 }; });
    guardian(down, 'start', 'review down');
    fillDeclaration(down, { modify: ['src/a.c'] });
    write(down, 'src/a.c', 'int a(void) { return 3; }\n');
    const degraded = await guardianAsync(down, 'check');
    assert.equal(degraded.code, 0, degraded.all);
    assert.match(read(down, '.guardian/report.md'), /已降級/);
  } finally {
    server.close();
  }
});

test('finish：上游有新變更時要問使用者；併入後必須重跑 check', () => {
  const remote = tempDir('remote');
  git(remote, 'init', '--bare', '--quiet');
  const dir = installedRepo();
  git(dir, 'remote', 'add', 'origin', remote);
  git(dir, 'push', '--quiet', '-u', 'origin', 'main');

  guardian(dir, 'start', 'upstream at finish');
  fillDeclaration(dir, { modify: ['src/a.c'] });
  write(dir, 'src/a.c', 'int a(void) { return 2; }\n');
  guardian(dir, 'check');
  commitAll(dir);
  fillSummary(dir);

  const other = tempDir('other');
  git(other, 'clone', '--quiet', '--branch', 'main', remote, '.');
  git(other, 'config', 'user.name', 'other');
  git(other, 'config', 'user.email', 'other@example.com');
  write(other, 'src/b.c', 'int b(void) { return 20; }\n');
  git(other, 'add', '-A');
  git(other, 'commit', '--quiet', '-m', 'upstream change');
  assert.equal(git(other, 'push', '--quiet', 'origin', 'HEAD:main').code, 0);

  const ask = guardian(dir, 'finish');
  assert.equal(ask.code, 1);
  assert.match(ask.all, /需要使用者決定是否併入/);

  const merged = guardian(dir, 'finish', '--upstream=merge');
  assert.equal(merged.code, 3, merged.all);
  assert.match(read(dir, 'src/b.c'), /return 20/);

  const needRecheck = guardian(dir, 'finish');
  assert.equal(needRecheck.code, 1);
  assert.match(needRecheck.all, /併入上游後還沒重跑 check/);

  assert.equal(guardian(dir, 'check').code, 0, '上游帶進來的變更不應被算成超出範圍以外的錯誤');
  const done = guardian(dir, 'finish');
  assert.equal(done.code, 0, done.all);
  assert.equal(git(dir, 'symbolic-ref', '--short', 'HEAD').out, 'main');
  assert.match(read(dir, 'src/a.c'), /return 2/);
  assert.match(read(dir, 'src/b.c'), /return 20/);
});

test('worktree 平行作業：主目錄有任務時另開 worktree，finish 併回主線並移除 worktree', () => {
  const dir = installedRepo();
  // 主目錄先開一個任務並做到一半
  guardian(dir, 'start', 'main dir task');
  const mainTaskBranch = git(dir, 'symbolic-ref', '--short', 'HEAD').out;
  fillDeclaration(dir, { modify: ['src/a.c'] });
  write(dir, 'src/a.c', 'int a(void) { return 2; }\n');

  assert.equal(guardian(dir, 'worktree', 'add', 'bad name!').code, 1);
  const add = guardian(dir, 'worktree', 'add', 'fix-b');
  assert.equal(add.code, 0, add.all);
  assert.match(add.out, /併回 main/, '預設應基於主目錄任務的來源分支，而不是做到一半的任務分支');
  const wt = add.out.split('\n').find(l => l.includes('位置：')).split('位置：')[1].trim();
  assert.ok(!wt.toLowerCase().startsWith(dir.toLowerCase()), 'worktree 必須在專案目錄外');
  assert.match(read(wt, 'src/a.c'), /return 1/, 'worktree 不應帶到主目錄未提交的修改');
  assert.equal(guardian(dir, 'worktree', 'add', 'fix-b').code, 1, '同名不可重複建立');

  const start = guardian(wt, 'start', 'parallel task');
  assert.equal(start.code, 0, start.all);
  fillDeclaration(wt, { modify: ['src/b.c'] });
  write(wt, 'src/b.c', 'int b(void) { return 22; }\n');
  assert.equal(guardian(wt, 'check').code, 0);
  assert.equal(commitAll(wt).code, 0);

  const list = guardian(dir, 'worktree', 'list');
  assert.match(list.out, /main dir task/);
  assert.match(list.out, /parallel task/);
  const busy = guardian(dir, 'worktree', 'remove', 'fix-b');
  assert.equal(busy.code, 1);
  assert.match(busy.all, /不能直接移除/);

  fillSummary(wt);
  // 測試程序的工作目錄不在 worktree 內，所以這裡移除會成功
  const finish = guardian(wt, 'finish');
  assert.equal(finish.code, 0, finish.all);
  assert.match(finish.out, /已移除/);
  assert.ok(!fs.existsSync(wt), 'worktree 資料夾應已移除');
  assert.equal(git(dir, 'show', 'main:src/b.c').out, 'int b(void) { return 22; }');
  assert.equal(git(dir, 'branch', '--list', 'guardian/parallel-task*').out, '');

  // 主目錄的任務不受影響，照常完成
  assert.equal(git(dir, 'symbolic-ref', '--short', 'HEAD').out, mainTaskBranch);
  assert.match(read(dir, 'src/a.c'), /return 2/);
  assert.equal(guardian(dir, 'check').code, 0);
  assert.equal(commitAll(dir).code, 0);
  fillSummary(dir);
  const mainFinish = guardian(dir, 'finish');
  assert.equal(mainFinish.code, 0, mainFinish.all);
  assert.match(read(dir, 'src/a.c'), /return 2/);
  assert.match(read(dir, 'src/b.c'), /return 22/);
  assert.equal(fs.readdirSync(path.join(dir, '.guardian', 'logs')).length, 2);
});

test('worktree：主目錄停在目標分支時，改到主目錄合併；主目錄有會被蓋掉的修改就停手', () => {
  const dir = installedRepo();
  const add = guardian(dir, 'worktree', 'add', 'feat');
  const wt = add.out.split('\n').find(l => l.includes('位置：')).split('位置：')[1].trim();
  guardian(wt, 'start', 'from worktree');
  fillDeclaration(wt, { modify: ['src/a.c'] });
  write(wt, 'src/a.c', 'int a(void) { return 3; }\n');
  guardian(wt, 'check');
  commitAll(wt);
  fillSummary(wt);

  // 有人在主目錄（停在 main）改了同一個檔案但還沒提交
  write(dir, 'src/a.c', 'int a(void) { return 99; }\n');
  const blocked = guardian(wt, 'finish');
  assert.equal(blocked.code, 1);
  assert.match(blocked.all, /無法合併，停手交給人/);
  assert.match(read(dir, 'src/a.c'), /return 99/, '主目錄未提交的修改不可被動到');
  assert.ok(fs.existsSync(wt));

  write(dir, 'src/a.c', 'int a(void) { return 1; }\n');
  const done = guardian(wt, 'finish');
  assert.equal(done.code, 0, done.all);
  assert.match(read(dir, 'src/a.c'), /return 3/, '主目錄的檔案應更新為合併後的內容');
  assert.equal(git(dir, 'status', '--porcelain').out, '');
  assert.ok(!fs.existsSync(wt));
  assert.equal(guardian(dir, 'start', 'next').code, 0);
});

test('背景快照：daemon start / status / stop，同一專案不重複啟動', () => {
  const dir = installedRepo();
  assert.equal(guardian(dir, 'daemon', 'status').code, 1);
  assert.match(guardian(dir, 'start', 'no daemon').out, /背景快照沒有在執行/);
  try {
    const started = guardian(dir, 'daemon', 'start');
    assert.equal(started.code, 0, started.all);
    assert.equal(guardian(dir, 'daemon', 'status').code, 0);
    assert.match(guardian(dir, 'daemon', 'start').out, /已在執行/);
    assert.match(guardian(dir, 'status').out, /背景快照：執行中/);
  } finally {
    assert.match(guardian(dir, 'daemon', 'stop').out, /已停止/);
  }
  assert.equal(guardian(dir, 'daemon', 'status').code, 1);
});

test('install 選 IDE：寫入對應的指向檔、不覆蓋既有內容、可重複執行加選', () => {
  const dir = tempDir('ide');
  git(dir, 'init', '--quiet');
  git(dir, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  git(dir, 'config', 'user.name', 'tester');
  git(dir, 'config', 'user.email', 'tester@example.com');
  write(dir, 'CLAUDE.md', '# 我的 Claude 設定\n\n保持簡潔。\n');
  write(dir, 'main.c', 'int main(void) { return 0; }\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '--quiet', '-m', 'init');

  assert.equal(guardian(dir, 'install', '--ides=nope').code, 2, '不認得的 IDE 名稱要報錯');
  const first = guardian(dir, 'install', '--ides=kilo,claude');
  assert.equal(first.code, 0, first.all);
  assert.match(first.out, /Kilo Code：原生讀取 AGENTS\.md/);
  const claude = read(dir, 'CLAUDE.md');
  assert.match(claude, /^@AGENTS\.md\n/, 'Claude Code 用匯入語法載入 AGENTS.md');
  assert.match(claude, /保持簡潔/, '既有內容保留');
  assert.ok(!exists(dir, '.kilocode/rules'), 'Kilo 不需要額外的規則檔');
  assert.equal(git(dir, 'status', '--porcelain').out, '', 'guardian 寫入的檔案應已提交');

  const second = guardian(dir, 'install', '--ides=cursor');
  assert.equal(second.code, 0, second.all);
  assert.match(read(dir, '.cursor/rules/guardian.mdc'), /@AGENTS\.md/);
  const config = JSON.parse(read(dir, '.guardian/config.json'));
  assert.deepEqual(config.ides, ['kilo', 'claude', 'cursor']);
  for (const skillDir of ['.kilocode/skills/', '.claude/skills/', '.cursor/skills/']) {
    assert.ok(config.protectedPaths.includes(skillDir), `${skillDir} 應受保護`);
  }
  assert.equal(read(dir, 'CLAUDE.md'), claude, '重複安裝不重複加入');
  assert.match(guardian(dir, 'install').out, /沒有需要補的項目/);
  assert.doesNotMatch(guardian(dir, 'status').out, /\[警告\] 保護內容/, 'guardian 自己寫入的內容不應被當成異常');
});

test('展示關卡：併回主線前需要使用者同意（--approved），決定寫進任務日誌', () => {
  const dir = installedRepo(undefined, { approval: true });
  guardian(dir, 'start', 'approval');
  fillDeclaration(dir, { modify: ['src/a.c'] });
  write(dir, 'src/a.c', 'int a(void) { return 2; }\n');
  guardian(dir, 'check');
  commitAll(dir);
  fillSummary(dir);

  // 第一次就直接帶 --approved：使用者還沒看過，不算數
  const premature = guardian(dir, 'finish', '--approved');
  assert.equal(premature.code, 1);
  assert.match(premature.all, /還沒有請你向使用者展示過這一版的結果/);
  assert.match(git(dir, 'symbolic-ref', '--short', 'HEAD').out, /^guardian\//, '還沒同意前不可合併');

  const blocked = guardian(dir, 'finish');
  assert.equal(blocked.code, 1);
  assert.match(blocked.all, /要先讓使用者看過結果/);
  assert.doesNotMatch(blocked.all, /這次不算數/);

  const done = guardian(dir, 'finish', '--approved');
  assert.equal(done.code, 0, done.all);
  assert.equal(git(dir, 'symbolic-ref', '--short', 'HEAD').out, 'main');
  const log = read(dir, `.guardian/logs/${fs.readdirSync(path.join(dir, '.guardian', 'logs'))[0]}`);
  assert.match(log, /使用者看過結果，同意併回 main/);
});

test('實驗任務：不用宣告與 check、可自由 commit、不能合併；丟掉後回到開始時的狀態', () => {
  const dir = installedRepo();
  write(dir, 'notes.txt', '實驗前就有、還沒提交的筆記\n');
  const start = guardian(dir, 'start', '--lab', 'try new irq path');
  assert.equal(start.code, 0, start.all);
  assert.match(git(dir, 'symbolic-ref', '--short', 'HEAD').out, /^lab\//);
  assert.ok(!exists(dir, '.guardian/current-task.md'), '實驗沒有宣告檔');

  write(dir, 'src/a.c', 'int a(void) { return 100; }\n');
  write(dir, 'demo/run.sh', 'echo demo\n');
  assert.equal(commitAll(dir, 'wip').code, 0, '實驗可以直接 commit');
  write(dir, 'demo/extra.sh', 'echo extra\n');
  assert.equal(guardian(dir, 'check').code, 0);

  const merge = guardian(dir, 'finish');
  assert.equal(merge.code, 1);
  assert.match(merge.all, /實驗任務不能直接收尾合併/);
  assert.match(guardian(dir, 'start', 'another').all, /有進行中的實驗/);

  const discard = guardian(dir, 'finish', '--discard');
  assert.equal(discard.code, 0, discard.all);
  assert.equal(git(dir, 'symbolic-ref', '--short', 'HEAD').out, 'main');
  assert.match(read(dir, 'src/a.c'), /return 1/);
  assert.ok(!exists(dir, 'demo/run.sh') && !exists(dir, 'demo/extra.sh'), '實驗新增的檔案應清掉');
  assert.match(read(dir, 'notes.txt'), /實驗前就有/, '實驗前就存在的未提交檔案要留著');
  assert.equal(git(dir, 'branch', '--list', 'lab/*').out, '');
  assert.equal(git(dir, 'log', '--oneline', 'main').out.split('\n').some(l => /wip/.test(l)), false, '實驗的 commit 不可進主線');
});

test('實驗轉正：只帶指定的檔案進一般任務，宣告範圍先填好，之後照完整關卡走', () => {
  const dir = installedRepo();
  guardian(dir, 'start', '--lab', 'spike');
  write(dir, 'src/a.c', 'int a(void) { return 100; }\n');
  write(dir, 'lab/probe.sh', 'echo probe\n');
  write(dir, 'scratch.txt', '不要留的草稿\n');
  commitAll(dir, 'spike wip');

  assert.equal(guardian(dir, 'start', 'keep probe', '--from-lab', 'nothing/here').code, 2, '路徑沒有對到任何變更要報錯');
  assert.match(git(dir, 'symbolic-ref', '--short', 'HEAD').out, /^lab\//, '報錯時實驗要原封不動');

  const promote = guardian(dir, 'start', 'keep probe', '--from-lab', 'lab/', 'src/a.c');
  assert.equal(promote.code, 0, promote.all);
  assert.match(git(dir, 'symbolic-ref', '--short', 'HEAD').out, /^guardian\//);
  assert.match(read(dir, 'src/a.c'), /return 100/);
  assert.ok(exists(dir, 'lab/probe.sh'));
  assert.ok(!exists(dir, 'scratch.txt'), '沒被選中的實驗內容不帶過來');
  const declaration = read(dir, '.guardian/current-task.md');
  assert.match(declaration, /### 要修改\n\n- src\/a\.c/);
  assert.match(declaration, /### 要新增\n\n- lab\/probe\.sh/);

  assert.equal(commitAll(dir).code !== 0, true, '轉正後回到一般任務，沒 check 不能 commit');
  const text = read(dir, '.guardian/current-task.md')
    .replace('## 2. 入口\n', '## 2. 入口\n\na()\n').replace('## 3. 驗證方式\n', '## 3. 驗證方式\n\nprobe.sh\n').replace('## 4. 不做什麼\n', '## 4. 不做什麼\n\n其他\n');
  write(dir, '.guardian/current-task.md', text);
  const check = guardian(dir, 'check');
  assert.equal(check.code, 0, check.all);
  assert.equal(commitAll(dir).code, 0);
  fillSummary(dir);
  assert.equal(guardian(dir, 'finish').code, 0);
  assert.ok(exists(dir, 'lab/probe.sh'));
  assert.equal(git(dir, 'branch', '--list', 'lab/*').out, '');
});

test('清理：空的閒置 worktree 與過期快照由巡檢自動清掉，有任務的只提醒', () => {
  const dir = installedRepo();
  setConfig(dir, c => { c.worktree.idleDays = 0; c.snapshot.keepDays = 0; });
  const locate = out => out.split('\n').find(l => l.includes('位置：')).split('位置：')[1].trim();
  const empty = locate(guardian(dir, 'worktree', 'add', 'empty').out);
  const busy = locate(guardian(dir, 'worktree', 'add', 'busy').out);
  guardian(busy, 'start', 'busy task');
  assert.ok(git(dir, 'for-each-ref', 'refs/guardian/snap/').out.length > 0);

  const patrol = guardian(dir, 'daemon', '--once');
  assert.equal(patrol.code, 0, patrol.all);
  assert.match(patrol.out, /空的 worktree 已移除/);
  assert.ok(!fs.existsSync(empty));
  assert.ok(fs.existsSync(busy), '有任務的 worktree 不可自動移除');
  assert.match(patrol.out, /還有工作內容，請使用者決定去留/);
  assert.match(patrol.out, /清掉 \d+ 份過期的快照/);
  const refs = git(dir, 'for-each-ref', '--format=%(refname)', 'refs/guardian/').out;
  assert.doesNotMatch(refs, /snap\/main\//, '沒有任務的工作目錄，過期快照應清掉');
  assert.match(refs, /snap\/busy\//, '進行中任務的快照不可清');
  assert.match(refs, /baseline\//, '進行中任務的 baseline 不可清');
  assert.match(guardian(dir, 'status').out, /worktree「busy」已閒置/);
});

test('實驗在 worktree：主目錄用 --from-lab=<名稱> 帶內容過來，實驗本身不受影響；丟掉時移除 worktree', () => {
  const dir = installedRepo();
  const wt = guardian(dir, 'worktree', 'add', 'spike').out.split('\n').find(l => l.includes('位置：')).split('位置：')[1].trim();
  assert.equal(guardian(wt, 'start', '--lab', 'spike in worktree').code, 0);
  const labBranch = git(wt, 'symbolic-ref', '--short', 'HEAD').out;
  write(wt, 'tools/bench.sh', 'echo bench\n');
  write(wt, 'src/a.c', 'int a(void) { return 55; }\n');

  assert.equal(guardian(dir, 'start', 'x', '--from-lab=no-such-lab').code, 2);
  const promote = guardian(dir, 'start', 'adopt bench', `--from-lab=${labBranch}`, 'tools/');
  assert.equal(promote.code, 0, promote.all);
  assert.ok(exists(dir, 'tools/bench.sh'), '未 commit 的實驗內容也帶得過來');
  assert.match(read(dir, 'src/a.c'), /return 1/, '沒被選中的不帶');
  assert.equal(git(wt, 'symbolic-ref', '--short', 'HEAD').out, labBranch, '別處的實驗維持進行中');
  assert.match(guardian(dir, 'worktree', 'list').out, /實驗：spike in worktree/);

  const discard = guardian(wt, 'finish', '--discard');
  assert.equal(discard.code, 0, discard.all);
  assert.ok(!fs.existsSync(wt), '丟掉實驗後 worktree 應移除');
  assert.equal(git(dir, 'branch', '--list', 'lab/*').out, '');
});

test('playbook：列出全部、印出內容、專案可以整份覆寫', () => {
  const dir = installedRepo();
  const list = guardian(dir, 'playbook');
  assert.equal(list.code, 0);
  for (const name of ['align', 'debug-system', 'arch-map', 'lab', 'project-doc', 'audit']) assert.match(list.out, new RegExp(name));

  assert.match(guardian(dir, 'playbook', 'align').out, /User Journey/);
  const unknown = guardian(dir, 'playbook', 'nope');
  assert.equal(unknown.code, 2);
  assert.match(unknown.all, /可用的名稱/);

  write(dir, '.guardian/playbooks/align.md', '# Playbook：我們團隊的對談方式\n\n先問預算。\n');
  assert.match(guardian(dir, 'playbook', 'align').out, /先問預算/);
  assert.match(guardian(dir, 'playbook').out, /專案覆寫/);
  // 覆寫檔是保護路徑：AI 自己放進去會被發現
  assert.ok(JSON.parse(guardian(dir, 'status', '--json').out).protectedIssues.some(i => i.file === '.guardian/playbooks/align.md'));
});

test('隔離審查：commit 後才能 audit；finish 要求結果對得上內容且六項填完；結果寫進任務日誌', () => {
  const dir = installedRepo(undefined, { audit: true });
  guardian(dir, 'start', 'audit flow');
  fillDeclaration(dir, { modify: ['src/a.c'] });
  write(dir, 'src/a.c', 'int a(void) { return 2; }\n');

  const early = guardian(dir, 'audit');
  assert.equal(early.code, 1);
  assert.match(early.all, /還不能開始隔離審查/);

  const checked = guardian(dir, 'check');
  assert.match(checked.out, /guardian\.js audit/, 'check 通過後要指出下一步');
  commitAll(dir);
  fillSummary(dir);

  const missing = guardian(dir, 'finish');
  assert.equal(missing.code, 1);
  assert.match(missing.all, /還沒有審查結果/);

  const audit = guardian(dir, 'audit');
  assert.equal(audit.code, 0, audit.all);
  assert.match(audit.out, /讀 \.guardian\/audit-brief\.md，照裡面的指示完成審查/);
  const brief = read(dir, '.guardian/audit-brief.md');
  assert.match(brief, /你是審查者/, '交接檔帶著 audit playbook');
  assert.match(brief, /src\/a\.c/);
  assert.match(brief, /git diff [0-9a-f]+\.\.HEAD/);
  assert.equal(git(dir, 'status', '--porcelain').out, '', '交接檔與結果檔不會弄髒工作區');

  const empty = guardian(dir, 'finish');
  assert.equal(empty.code, 1);
  assert.match(empty.all, /沒有填完/);

  fillAudit(dir, {}, { skip: ['handoff'] });
  const partial = guardian(dir, 'finish');
  assert.equal(partial.code, 1);
  assert.match(partial.all, /handoff/);
  assert.doesNotMatch(partial.all, /- smoke/);

  fillAudit(dir);
  const done = guardian(dir, 'finish');
  assert.equal(done.code, 0, done.all);
  const log = read(dir, `.guardian/logs/${fs.readdirSync(path.join(dir, '.guardian', 'logs'))[0]}`);
  assert.match(log, /### 隔離審查/);
  assert.match(log, /dual-source（雙來源）：通過/);
  assert.equal(exists(dir, AUDIT_RESULT), false, 'finish 後清掉審查檔');
});

test('隔離審查：審查後再改內容，結果失效；有問題的項目要使用者同意才能繼續', () => {
  const dir = installedRepo(undefined, { audit: true });
  guardian(dir, 'start', 'audit findings');
  fillDeclaration(dir, { modify: ['src/a.c'] });
  write(dir, 'src/a.c', 'int a(void) { return 2; }\n');
  guardian(dir, 'check');
  commitAll(dir);
  fillSummary(dir);
  guardian(dir, 'audit');
  fillAudit(dir);

  write(dir, 'src/a.c', 'int a(void) { return 3; }\n');
  guardian(dir, 'check');
  commitAll(dir, 'more');
  const stale = guardian(dir, 'finish');
  assert.equal(stale.code, 1);
  assert.match(stale.all, /原本的結果已經失效/);

  guardian(dir, 'audit');
  fillAudit(dir, { smoke: '有問題', handoff: '無法判斷' });
  const flagged = guardian(dir, 'finish');
  assert.equal(flagged.code, 1);
  assert.match(flagged.all, /需要使用者決定/);
  assert.match(flagged.all, /smoke/);
  assert.match(flagged.all, /handoff/);

  const done = guardian(dir, 'finish', '--approved');
  assert.equal(done.code, 0, done.all);
  const log = read(dir, `.guardian/logs/${fs.readdirSync(path.join(dir, '.guardian', 'logs'))[0]}`);
  assert.match(log, /隔離審查有 2 項需要注意（smoke、handoff），使用者看過後同意繼續/);
  assert.match(log, /smoke（Smoke Test 有沒有過時）：有問題/);
});

test('隔離審查：展示關卡會帶出審查結果；實驗任務與腳本模式不需要審查', () => {
  const dir = installedRepo(undefined, { audit: true, approval: true });
  guardian(dir, 'start', 'audit with approval');
  fillDeclaration(dir, { modify: ['src/a.c'] });
  write(dir, 'src/a.c', 'int a(void) { return 2; }\n');
  guardian(dir, 'check');
  commitAll(dir);
  fillSummary(dir);
  guardian(dir, 'audit');
  fillAudit(dir);
  const shown = guardian(dir, 'finish');
  assert.equal(shown.code, 1);
  assert.match(shown.all, /要先讓使用者看過結果/);
  assert.match(shown.all, /fallback（Fallback 有沒有確實關閉）：通過/);
  assert.equal(guardian(dir, 'finish', '--approved').code, 0);

  guardian(dir, 'start', '--lab', 'try');
  const lab = guardian(dir, 'audit');
  assert.equal(lab.code, 0);
  assert.match(lab.out, /不需要隔離審查/);
});

test('Fallback 開關：非正式階段開著就擋，關掉後放行', () => {
  const dir = installedRepo({ 'src/a.c': 'int a(void) { return 1; }\n', 'src/flags.h': '#define ENABLE_FALLBACK 0\n' });
  setConfig(dir, c => { c.fallback = { allowed: false, switches: [{ file: 'src/flags.h', on: 'ENABLE_FALLBACK\\s+1' }] }; });
  guardian(dir, 'start', 'fallback');
  fillDeclaration(dir, { modify: ['src/a.c', 'src/flags.h'] });
  write(dir, 'src/a.c', 'int a(void) { return 2; }\n');
  assert.equal(guardian(dir, 'check').code, 0, '開關是關的：通過');

  write(dir, 'src/flags.h', '#define ENABLE_FALLBACK 1\n');
  const on = guardian(dir, 'check');
  assert.equal(on.code, 1);
  assert.match(on.all, /src\/flags\.h:1 \[fallback-switch\]/);
  assert.match(on.all, /Fallback 開關請關掉/);

  write(dir, 'src/flags.h', '#define ENABLE_FALLBACK 0\n');
  assert.equal(guardian(dir, 'check').code, 0);
});

test('Fallback 開關：正式階段（allowed）不檢查；登記的開關檔不存在時要求更新設定', () => {
  const allowed = installedRepo({ 'src/a.c': 'int a(void) { return 1; }\n', 'src/flags.h': '#define ENABLE_FALLBACK 1\n' });
  setConfig(allowed, c => { c.fallback = { allowed: true, switches: [{ file: 'src/flags.h', on: 'ENABLE_FALLBACK\\s+1' }] }; });
  guardian(allowed, 'start', 'formal');
  fillDeclaration(allowed, { modify: ['src/a.c'] });
  write(allowed, 'src/a.c', 'int a(void) { return 2; }\n');
  assert.equal(guardian(allowed, 'check').code, 0);

  const stale = installedRepo();
  setConfig(stale, c => { c.fallback = { allowed: false, switches: [{ file: 'src/gone.h', on: 'X' }] }; });
  guardian(stale, 'start', 'stale');
  fillDeclaration(stale, { modify: ['src/a.c'] });
  write(stale, 'src/a.c', 'int a(void) { return 2; }\n');
  const res = guardian(stale, 'check');
  assert.equal(res.code, 1);
  assert.match(res.all, /開關檔不存在/);
});

test('引導：install、start、status 依專案起步的進度指出下一步', () => {
  const dir = tempDir('fresh');
  const install = guardian(dir, 'install', '--ides=kilo');
  assert.match(install.out, /動工前 AI 會先找你把它填起來/);
  assert.match(install.out, /你想要開發些什麼？請描述一下你心中的使用者旅程/);
  assert.doesNotMatch(install.out, /還是直接開工/, '不問「要不要對齊」，直接引導對齊');
  assert.match(install.out, /不必再安裝/);
  assert.match(install.out, /給 AI（這次安裝如果是你執行的）/);
  assert.match(install.out, /修改任何檔案之前，先執行 node \.guardian\/tool\/bin\/guardian\.js start/);

  const status = guardian(dir, 'status').out;
  assert.match(status, /guardian\.js playbook align/);
  assert.match(status, /guardian\.js playbook arch-map/);
  assert.match(status, /guardian\.js playbook debug-system/);
  const json = JSON.parse(guardian(dir, 'status', '--json').out);
  assert.equal(json.smokeMissing, true);
  assert.equal(json.archMapMissing, 'docs/architecture.html');

  // 脈絡文件空白：第一次開一般任務擋下來，要 AI 問使用者；回答過就不再問
  const asked = guardian(dir, 'start', 'first');
  assert.equal(asked.code, 1);
  assert.match(asked.all, /向使用者提問/);
  assert.match(asked.all, /你想要開發些什麼？/);
  assert.match(asked.all, /guardian\.js playbook align/);
  assert.match(asked.all, /guardian\.js start "first" --align=skip/);
  assert.equal(git(dir, 'branch', '--show-current').out, 'main', '擋下時不可建立任務分支');
  const skipped = guardian(dir, 'start', 'first', '--align=skip');
  assert.equal(skipped.code, 0, skipped.all);
  assert.match(skipped.out, /使用者表示不需要對齊/);
  assert.match(skipped.out, /還沒有任何 smoke test/);
  assert.match(skipped.out, /還沒有架構圖/);
  assert.ok(exists(dir, '.git/guardian/align.json'), '回答要記下來，同一份工作目錄只問一次');

  const filled = installedRepo({ 'src/a.c': 'int a(void) { return 1; }\n', 'PROJECT.md': '# 我的專案\n', 'docs/architecture.html': '<html></html>\n' });
  const start = guardian(filled, 'start', 'second').out;
  assert.match(start, /讀 PROJECT\.md 與 docs\/architecture\.html/);
  assert.match(guardian(filled, 'status').out, /^(?![\s\S]*arch-map)/);

  const lab = installedRepo();
  assert.match(guardian(lab, 'start', '--lab', 'try').out, /guardian\.js playbook lab/);
  const freshLab = installedRepo(undefined, { align: true });
  assert.equal(guardian(freshLab, 'start', '--lab', 'try').code, 0, '實驗屬於對齊階段，不必先問');
});

test('隔離審查：結果檔寫得不工整也讀得懂（結論寫在標題、粗體、清單、多行證據）', () => {
  const { parseResult } = require('../src/lib/audit');
  const parsed = parseResult([
    `tree: ${'a'.repeat(40)}`,
    '## smoke — 通過', '', '證據：test/smoke.js:9',
    '## fallback — Fallback 有沒有確實關閉', '', '- **結論**：有問題。', '- **證據**：', '  src/config.js:12 沒有被開關包住', '  第二行',
    '## duplicate-vars — 類似用途的多個變數', '', '結論：大概沒問題', '證據：無',
  ].join('\n'));
  const byId = Object.fromEntries(parsed.items.map(i => [i.id, i]));
  assert.equal(byId.smoke.verdict, '通過');
  assert.equal(byId.fallback.verdict, '有問題');
  assert.match(byId.fallback.evidence, /src\/config\.js:12[\s\S]*第二行/);
  assert.deepEqual(parsed.flagged.map(i => i.id), ['fallback']);
  // 不是三個詞之一、或整項沒寫，都算沒填完
  assert.deepEqual(parsed.incomplete.map(i => i.id), ['duplicate-vars', 'dual-source', 'project-doc', 'handoff']);
});

test('開始前還沒提交的變更：算進任務、預填範圍並提醒；保護檔案的變更先擋下', () => {
  const dir = installedRepo();
  write(dir, 'src/b.c', 'int b(void) { return 20; }\n');
  write(dir, 'src/new.c', 'int n(void) { return 0; }\n');
  const start = guardian(dir, 'start', 'tweak a');
  assert.equal(start.code, 0, start.all);
  assert.match(start.out, /還沒提交的變更，已算進這個任務/);
  assert.match(start.out, /修改 src\/b\.c/);
  assert.match(start.out, /新增 src\/new\.c/);
  assert.match(start.out, /停下來問使用者/);
  const declaration = read(dir, DECLARATION);
  assert.match(declaration, /- src\/b\.c/);
  assert.match(declaration, /- src\/new\.c/);

  // 比對基準是開始時的 commit：把預填的範圍拿掉，這些變更就會被範圍比對抓到
  write(dir, DECLARATION, declaration.replace('- src/b.c', '- src/a.c').replace('- src/new.c', '- 無'));
  fillDeclaration(dir);
  const check = guardian(dir, 'check');
  assert.equal(check.code, 1);
  assert.match(check.all, /src\/b\.c/);
  assert.match(check.all, /src\/new\.c/);

  // 復原用的 baseline 仍是開始當下的工作區
  write(dir, 'src/b.c', 'broken\n');
  assert.equal(guardian(dir, 'restore', 'baseline').code, 0);
  assert.match(read(dir, 'src/b.c'), /return 20/);

  const locked = installedRepo();
  const config = JSON.parse(read(locked, '.guardian/config.json'));
  config.audit = { enabled: true };
  write(locked, '.guardian/config.json', JSON.stringify(config, null, 2) + '\n');
  const blocked = guardian(locked, 'start', 'x');
  assert.equal(blocked.code, 1);
  assert.match(blocked.all, /保護檔案變更/);
  assert.match(blocked.all, /\.guardian\/config\.json/);
  assert.equal(git(locked, 'branch', '--show-current').out, 'main');
});

test('工具跟著版控走：clone 下來不必安裝，本機設定自動補上，指令用專案內的寫法', () => {
  const origin = installedRepo();
  assert.ok(exists(origin, '.guardian/tool/bin/guardian.js'));
  assert.equal(git(origin, 'status', '--porcelain').out, '', '工具複本要由 install 提交');
  const agents = read(origin, 'AGENTS.md');
  assert.match(agents, /`node \.guardian\/tool\/bin\/guardian\.js start "<任務描述>"`/);
  assert.doesNotMatch(agents, /`guardian (start|check|finish)/);
  assert.doesNotMatch(read(origin, '.git/hooks/pre-commit'), new RegExp(origin.replace(/[\\/]/g, '.')), 'hook 不可寫死絕對路徑');

  const clone = tempDir('clone');
  assert.equal(git(clone, 'clone', '--quiet', origin, '.').code, 0);
  git(clone, 'config', 'user.name', 'mate');
  git(clone, 'config', 'user.email', 'mate@example.com');
  assert.ok(!exists(clone, '.git/hooks/pre-commit'));

  // 同仁的 AI 照 AGENTS.md 執行專案內的那一份
  const projectBin = path.join(clone, '.guardian', 'tool', 'bin', 'guardian.js');
  const run = (...args) => spawnSync(process.execPath, [projectBin, ...args], { cwd: clone, encoding: 'utf8' });
  const start = run('start', 'mate task', '--align=skip');
  assert.equal(start.status, 0, start.stdout + start.stderr);
  assert.match(start.stderr, /已補上本機設定/);
  assert.match(start.stdout, /node \.guardian\/tool\/bin\/guardian\.js check/);
  assert.ok(exists(clone, '.git/hooks/pre-commit'));
  assert.match(read(clone, '.git/info/exclude'), /current-task\.md/);
  assert.doesNotMatch(run('status').stderr, /已補上本機設定/, '補過就不再提');

  // 沒過 check 的 commit 會被補上的 hook 擋下；走完流程就能提交
  write(clone, 'src/a.c', 'int a(void) { return 5; }\n');
  assert.notEqual(commitAll(clone).code, 0);
  fillDeclaration(clone, { modify: ['src/a.c'] });
  const check = run('check');
  assert.equal(check.status, 0, check.stdout + check.stderr);
  assert.equal(commitAll(clone).code, 0);
  assert.match(read(clone, '.guardian/report.md'), /^(?![\s\S]*(?<![\w./-])guardian check)/, '報告裡的指令也用專案內的寫法');

  // 動到工具複本：任務內改會被保護路徑擋下
  fs.appendFileSync(path.join(clone, '.guardian/tool/src/cli.js'), '\n// tampered\n');
  const tampered = run('check');
  assert.equal(tampered.status, 1);
  assert.match(tampered.stderr, /\.guardian\/tool\/src\/cli\.js/);
});

test('升級：重跑 install 把專案內的工具複本換成新的並提交', () => {
  const dir = installedRepo();
  fs.appendFileSync(path.join(dir, '.guardian/tool/src/cli.js'), '\n// old version\n');
  write(dir, '.guardian/tool/src/obsolete.js', '// removed in new version\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '--quiet', '--no-verify', '-m', 'pretend old tool');
  const upgraded = guardian(dir, 'install');
  assert.equal(upgraded.code, 0, upgraded.all);
  assert.match(upgraded.out, /更新專案內的工具複本/);
  assert.ok(!exists(dir, '.guardian/tool/src/obsolete.js'));
  assert.equal(read(dir, '.guardian/tool/src/cli.js'), fs.readFileSync(path.join(__dirname, '..', 'src', 'cli.js'), 'utf8'));
  assert.equal(git(dir, 'status', '--porcelain').out, '');
  assert.equal(JSON.parse(guardian(dir, 'status', '--json').out).protectedIssues.length, 0);
  assert.match(guardian(dir, 'install').out, /沒有需要補的項目/);
});

test('指令寫法的轉換涵蓋 CLI 的每一個指令', () => {
  const invoke = require('../src/lib/invoke');
  assert.deepEqual([...invoke.COMMANDS].sort(), [...require('../src/cli').COMMAND_NAMES].sort());
  assert.equal(invoke.toProjectForm('執行 guardian check，再 `guardian finish --approved`'), '執行 node .guardian/tool/bin/guardian.js check，再 `node .guardian/tool/bin/guardian.js finish --approved`');
  const once = invoke.toProjectForm('guardian start "x"');
  assert.equal(invoke.toProjectForm(once), once, '轉過的不可再轉');
});

test('SVN 專案：install 提示要加進 SVN 的檔案；同仁 checkout 後用專案內的工具各自安裝一次', () => {
  const first = tempDir('svn-first');
  fs.mkdirSync(path.join(first, '.svn'));
  write(first, 'main.c', 'int main(void) { return 0; }\n');
  const install = guardian(first, 'install', '--ides=claude');
  assert.equal(install.code, 0, install.all);
  assert.match(install.out, /svn add "AGENTS\.md"/);
  assert.match(install.out, /svn add "\.guardian"/);
  assert.match(install.out, /svn add "CLAUDE\.md"/);
  assert.match(install.out, /每位同仁 checkout 後要各自執行一次/);

  // 同仁 checkout：有規則與工具，沒有本機 git
  const mate = tempDir('svn-mate');
  fs.cpSync(first, mate, { recursive: true, filter: src => path.basename(src) !== '.git' });
  const projectBin = path.join(mate, '.guardian', 'tool', 'bin', 'guardian.js');
  const run = (...args) => spawnSync(process.execPath, [projectBin, ...args], { cwd: mate, encoding: 'utf8' });
  const blocked = run('start', 'x');
  assert.equal(blocked.status, 1);
  assert.match(blocked.stderr, /node \.guardian\/tool\/bin\/guardian\.js install/);
  assert.match(blocked.stderr, /每位同仁 checkout 之後都要各自執行一次/);

  const mateInstall = run('install');
  assert.equal(mateInstall.status, 0, mateInstall.stdout + mateInstall.stderr);
  assert.match(mateInstall.stdout, /IDE：Claude Code/, '沿用設定檔裡選好的 IDE');
  spawnSync('git', ['config', 'user.name', 'mate'], { cwd: mate });
  spawnSync('git', ['config', 'user.email', 'mate@example.com'], { cwd: mate });
  const start = run('start', 'x', '--align=skip');
  assert.equal(start.status, 0, start.stdout + start.stderr);
});

test('使用者自己 git merge 解衝突後的 commit：擋下並指出要先 bypass', () => {
  const dir = installedRepo();
  const commit = (...args) => git(dir, 'commit', '--quiet', '--no-verify', ...args);
  git(dir, 'checkout', '--quiet', '-b', 'other');
  write(dir, 'src/a.c', 'int a(void) { return 2; }\n');
  commit('-am', 'other');
  git(dir, 'checkout', '--quiet', 'main');
  write(dir, 'src/a.c', 'int a(void) { return 3; }\n');
  commit('-am', 'mine');
  assert.notEqual(git(dir, 'merge', 'other').code, 0, '應該衝突');
  write(dir, 'src/a.c', 'int a(void) { return 4; }\n');
  git(dir, 'add', '-A');
  const blocked = git(dir, 'commit', '--quiet', '-m', 'merge');
  assert.notEqual(blocked.code, 0);
  assert.match(blocked.err, /合併的 commit/);
  assert.match(blocked.err, /guardian\.js bypass --reason/);
});

test('打包成 skill：結構符合規範，從 skill 資料夾安裝後專案可用（含宣告 ESM 的專案）', () => {
  const { pack, SKILL_NAME } = require('../tools/pack-skill');
  const out = tempDir('skill');
  const packed = pack(out);
  assert.equal(SKILL_NAME, 'ai-guardian');
  assert.ok(packed.files.includes('SKILL.md'));
  assert.ok(packed.files.includes('scripts/bin/guardian.js'));
  assert.ok(packed.files.includes('references/lifecycle.html'));
  assert.ok(packed.files.every(f => /^(SKILL\.md$|scripts\/|references\/)/.test(f)), '只有規範列出的三樣');
  assert.ok(!packed.files.some(f => /\.(exe|bat|ps1|sh|dll|so|jar)$/.test(f)), '沒有會被標記的副檔名');
  assert.ok(fs.statSync(packed.zipFile).size < 100 * 1024 * 1024);

  const skill = fs.readFileSync(path.join(packed.dir, 'SKILL.md'), 'utf8');
  const version = require('../package.json').version;
  assert.match(skill, new RegExp(`^---\\nname: ai-guardian\\ndescription: .+\\nversion: ${version.replace(/\./g, '\\.')}\\n---\\n`));
  assert.ok(skill.length <= 4000, `SKILL.md 要在審查會讀的 4000 字以內（目前 ${skill.length}）`);

  // 專案的 package.json 宣告 ESM 時，工具複本仍要能執行
  const dir = tempDir('esm');
  write(dir, 'package.json', '{ "type": "module" }\n');
  write(dir, 'index.js', 'export const a = 1;\n');
  const skillBin = path.join(packed.dir, 'scripts', 'bin', 'guardian.js');
  const install = spawnSync(process.execPath, [skillBin, 'install', '--ides=kilo'], { cwd: dir, encoding: 'utf8' });
  assert.equal(install.status, 0, install.stdout + install.stderr);
  git(dir, 'config', 'user.name', 'tester');
  git(dir, 'config', 'user.email', 'tester@example.com');
  const projectBin = path.join(dir, '.guardian', 'tool', 'bin', 'guardian.js');
  const start = spawnSync(process.execPath, [projectBin, 'start', 'x', '--align=skip'], { cwd: dir, encoding: 'utf8' });
  assert.equal(start.status, 0, start.stdout + start.stderr);
  assert.equal(git(dir, 'status', '--porcelain').out, '', '安裝寫入的檔案都已提交');
});

test('現況引導：status 依專案實際狀態指出現在在哪一步、下一步做什麼', () => {
  const dir = installedRepo(undefined, { approval: true, audit: true });
  const stage = () => JSON.parse(guardian(dir, 'status', '--json').out).guide.stage;
  const text = () => guardian(dir, 'status').out;

  assert.equal(stage(), 'idle');
  assert.match(text(), /現在：沒有進行中的任務，工作區是乾淨的/);

  // 討論完直接改檔：沒有任務卻有變更，要它立刻補 start
  write(dir, 'src/a.c', 'int a(void) { return 10; }\n');
  assert.equal(stage(), 'pending-no-task');
  assert.match(text(), /卻有 1 項還沒提交的變更[\s\S]*修改 src\/a\.c[\s\S]*現在就執行 .*start/);

  guardian(dir, 'start', '改 a');
  assert.equal(stage(), 'declare');
  assert.match(text(), /任務宣告還沒填完[\s\S]*入口/);

  fillDeclaration(dir, { modify: ['src/a.c'] });
  assert.equal(stage(), 'check');
  const checked = guardian(dir, 'check');
  assert.equal(checked.code, 0, checked.all);
  assert.match(checked.out, /現在：目前的內容已通過 check，還沒有提交/);
  assert.equal(stage(), 'commit');

  // check 之後又改：回到 check，並說明原因
  write(dir, 'src/a.c', 'int a(void) { return 11; }\n');
  assert.equal(stage(), 'check');
  assert.match(text(), /上次 check 之後又改過/);
  guardian(dir, 'check');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'a');
  assert.equal(stage(), 'summary');

  fillSummary(dir);
  assert.equal(stage(), 'audit');
  guardian(dir, 'audit');
  assert.equal(stage(), 'audit-waiting');
  assert.match(text(), /審查結果還沒填完[\s\S]*不要自己填/);

  fillAudit(dir);
  assert.equal(stage(), 'finish');
  assert.match(text(), /第一次不要帶 --approved/);
  assert.notEqual(guardian(dir, 'finish').code, 0);
  assert.equal(stage(), 'await-approval');
  assert.match(text(), /在使用者回答之前不要執行/);

  assert.equal(guardian(dir, 'finish', '--approved').code, 0);
  assert.equal(stage(), 'idle');
});

test('現況引導：實驗中列出變更並要求交給使用者決定；轉正時列出沒帶過來的檔案', () => {
  const dir = installedRepo();
  guardian(dir, 'start', '--lab', '試做');
  write(dir, 'src/keep.c', 'int k;\n');
  write(dir, 'src/other.c', 'int o;\n');
  const inLab = guardian(dir, 'status').out;
  assert.match(inLab, /實驗中：試做[\s\S]*新增 src\/keep\.c[\s\S]*新增 src\/other\.c/);
  assert.match(inLab, /不要在實驗分支上繼續把正式功能做完/);
  assert.match(inLab, /由使用者決定，不要自己選/);

  const promoted = guardian(dir, 'start', '正式做', '--from-lab', 'src/keep.c');
  assert.equal(promoted.code, 0, promoted.all);
  assert.match(promoted.out, /已從實驗帶入 1 個檔案[\s\S]*- src\/keep\.c/);
  assert.match(promoted.out, /還有 1 個檔案的變更「沒有」帶過來[\s\S]*- src\/other\.c/);
  assert.equal(exists(dir, 'src/other.c'), false);

  // 之後任何時候問 status，都還看得到沒帶過來的檔案與取回的方法
  const later = guardian(dir, 'status').out;
  assert.match(later, /還有 1 個檔案的變更沒有帶過來（src\/other\.c）[\s\S]*git restore --source=/);
  const source = later.match(/git restore --source=(\w+)/)[1];
  git(dir, 'restore', `--source=${source}`, '--worktree', '--', 'src/other.c');
  assert.equal(read(dir, 'src/other.c'), 'int o;\n');

  // 整個轉正時沒有漏帶，不出現這段提醒
  const dir2 = installedRepo();
  guardian(dir2, 'start', '--lab', '試做');
  write(dir2, 'src/keep.c', 'int k;\n');
  const all = guardian(dir2, 'start', '正式做', '--from-lab');
  assert.doesNotMatch(all.out, /沒有」帶過來/);
});

test('編輯鎖（選用）：啟用後沒有任務時檔案唯讀，start 解鎖、finish 再鎖；AGENTS.md 的說明跟著開關進出', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const writable = (dir, file) => Boolean(fs.statSync(path.join(dir, file)).mode & 0o200);

  // 關閉時（測試輔助函式預設關掉）：不碰任何檔案權限，AGENTS.md 沒有這一段
  const dir = installedRepo();
  guardian(dir, 'status');
  assert.equal(writable(dir, 'src/a.c'), true);
  assert.doesNotMatch(read(dir, 'AGENTS.md'), /編輯鎖/);
  assert.doesNotMatch(read(dir, 'AGENTS.md'), /if:editLock|endif/);

  // 人改設定檔啟用；重跑 install（或 trust）後 AGENTS.md 出現說明
  setConfig(dir, c => { c.editLock = { enabled: true }; });
  const reinstall = guardian(dir, 'install', '--ides=kilo,claude');
  assert.equal(reinstall.code, 0, reinstall.all);
  assert.match(read(dir, 'AGENTS.md'), /### 編輯鎖（這個專案已啟用）[\s\S]*### 約定/);
  assert.doesNotMatch(read(dir, 'AGENTS.md'), /if:editLock|endif/);

  assert.match(reinstall.all, /進版控的檔案已設成唯讀/);
  assert.equal(writable(dir, 'src/a.c'), false);
  // 對齊階段沒有任務也要能寫的檔案、保護路徑與 AGENTS.md 不鎖
  for (const file of ['PROJECT.md', 'AGENTS.md', '.guardian/config.json']) assert.equal(writable(dir, file), true, file);

  // start 解鎖，照常走完；finish 之後再鎖上，包含這個任務新增的檔案
  const started = guardian(dir, 'start', '改 a 並新增 c');
  assert.match(started.all, /任務進行中，檔案已解鎖/);
  assert.equal(writable(dir, 'src/a.c'), true);
  fillDeclaration(dir, { modify: ['src/a.c'], add: ['src/c.c'] });
  write(dir, 'src/a.c', 'int a(void) { return 5; }\n');
  write(dir, 'src/c.c', 'int c(void) { return 3; }\n');
  assert.equal(guardian(dir, 'check').code, 0);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'a');
  fillSummary(dir);
  const finished = guardian(dir, 'finish');
  assert.equal(finished.code, 0, finished.all);
  assert.equal(writable(dir, 'src/a.c'), false);
  assert.equal(writable(dir, 'src/c.c'), false);

  // git 換掉檔案後由 hook 補鎖
  assert.match(read(dir, '.git/hooks/post-checkout'), /hook relock/);
  git(dir, 'checkout', '-q', 'HEAD~1', '--', 'src/a.c');
  guardian(dir, 'hook', 'relock');
  assert.equal(writable(dir, 'src/a.c'), false);
  git(dir, 'checkout', '-q', 'HEAD', '--', 'src/a.c');

  // 實驗任務也會解鎖
  guardian(dir, 'start', '--lab', '試做');
  assert.equal(writable(dir, 'src/a.c'), true);
  guardian(dir, 'finish', '--discard');
  assert.equal(writable(dir, 'src/a.c'), false);

  // 停用：解鎖，AGENTS.md 的說明拿掉
  setConfig(dir, c => { c.editLock = { enabled: false }; });
  guardian(dir, 'install', '--ides=kilo,claude');
  assert.equal(writable(dir, 'src/a.c'), true);
  assert.doesNotMatch(read(dir, 'AGENTS.md'), /編輯鎖/);
});

test('探索引導：專案檔案數達到門檻時，start 建議把探索交給 subagent，並依 IDE 寫明工具', () => {
  // 小專案不提
  const small = installedRepo();
  assert.doesNotMatch(guardian(small, 'start', '改 a').out, /subagent/);

  const files = {};
  for (let i = 0; i < 5; i += 1) files[`src/m${i}.c`] = `int m${i};\n`;
  const dir = installedRepo(files, { ides: 'kilo' });
  setConfig(dir, c => { c.explore = { minFiles: 5 }; });
  const started = guardian(dir, 'start', '改 m0');
  assert.match(started.out, /把探索交給 subagent[\s\S]*Kilo Code：用 task 工具、子代理類型選 explore；不要用 agent_manager/);
  assert.match(started.out, /交代它回報：相關檔案的路徑/);
  assert.match(guardian(dir, 'status').out, /把探索交給 subagent/);

  // 沒有對應寫法的 IDE 只給通用說法；設成 0 停用
  const other = installedRepo(files, { ides: 'claude' });
  setConfig(other, c => { c.explore = { minFiles: 5 }; });
  const generic = guardian(other, 'start', '--lab', '試做').out;
  assert.match(generic, /把探索交給 subagent/);
  assert.doesNotMatch(generic, /agent_manager/);
  setConfig(dir, c => { c.explore = { minFiles: 0 }; });
  assert.doesNotMatch(guardian(dir, 'status').out, /subagent/);
});

test('起步引導：既有專案走 onboard（先調查再提問），新專案走 align；拿錯 playbook 會被指出', () => {
  // 預設的測試專案只有 2 個檔案：新專案
  const fresh = installedRepo(undefined, { align: true });
  const freshStatus = guardian(fresh, 'status');
  assert.equal(JSON.parse(guardian(fresh, 'status', '--json').out).guide.stage, 'align');
  assert.match(freshStatus.out, /playbook align[\s\S]*你想要開發些什麼？/);
  assert.match(guardian(fresh, 'playbook', 'onboard').out, /^\[注意\] 這個專案還沒有多少自己的程式，適用的是 .*playbook align/);
  assert.doesNotMatch(guardian(fresh, 'playbook', 'align').out, /^\[注意\]/);

  // 5 個以上自己的檔案：既有專案
  const files = {};
  for (let i = 0; i < 6; i += 1) files[`src/m${i}.c`] = `int m${i};\n`;
  const dir = tempDir('existing');
  git(dir, 'init', '--quiet');
  git(dir, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  git(dir, 'config', 'user.name', 'tester');
  git(dir, 'config', 'user.email', 'tester@example.com');
  for (const [file, content] of Object.entries(files)) write(dir, file, content);
  git(dir, 'add', '-A');
  git(dir, 'commit', '--quiet', '-m', 'init');
  const install = guardian(dir, 'install', '--ides=kilo');
  assert.equal(install.code, 0, install.all);
  assert.match(install.out, /playbook onboard 照步驟做。這個專案已經有 6 個檔案，是既有專案/);
  assert.match(install.out, /由你現在就處理，不要把指令交給使用者去執行/);
  assert.doesNotMatch(install.out, /你想要開發些什麼？/);

  assert.equal(JSON.parse(guardian(dir, 'status', '--json').out).guide.stage, 'onboard');
  const blocked = guardian(dir, 'start', '加功能');
  assert.notEqual(blocked.code, 0);
  assert.match(blocked.all, /playbook onboard，照內容做。[\s\S]*分清楚哪些是專案本體、哪些是參考資料/);
  assert.doesNotMatch(blocked.all, /你想要開發些什麼？/);

  const onboard = guardian(dir, 'playbook', 'onboard').out;
  assert.doesNotMatch(onboard, /^\[注意\]/);
  assert.match(onboard, /分清楚本體與參考資料[\s\S]*向使用者報告你的理解[\s\S]*不要自己挑一個功能開始做/);
  assert.match(guardian(dir, 'playbook', 'align').out, /^\[注意\] 這個專案已經有自己的程式，適用的是 .*playbook onboard/);

  // 使用者表示不需要：一樣可以跳過；脈絡文件範本有「參考資料」一節
  assert.equal(guardian(dir, 'start', '加功能', '--align=skip').code, 0);
  assert.match(read(dir, 'PROJECT.md'), /## 參考資料[\s\S]*\| 位置 \| 是什麼 \| 怎麼用 \| 可以修改嗎 \|/);
});

test('安裝：專案裡帶著 .git 的資料夾（clone 進來的參考專案）會被排除並提醒，不會被記成連結', () => {
  const makeNested = (dir) => {
    const ref = `${dir}/docs/ref-proj`;
    write(dir, 'docs/ref-proj/lib/a.js', 'module.exports = 1;\n');
    git(ref, 'init', '--quiet');
    git(ref, 'config', 'user.name', 'x');
    git(ref, 'config', 'user.email', 'x@example.com');
    git(ref, 'add', '-A');
    git(ref, 'commit', '--quiet', '-m', 'ref');
  };

  // 全新資料夾：安裝時才建立 git
  const fresh = tempDir('nested');
  write(fresh, 'docs/spec.md', '# spec\n');
  makeNested(fresh);
  const install = guardian(fresh, 'install', '--ides=kilo');
  assert.equal(install.code, 0, install.all);
  assert.match(install.out, /\[注意\] 這些資料夾自己是另一個 git repo（多半是 clone 進來的參考專案）：docs\/ref-proj/);
  assert.match(read(fresh, '.git/info/exclude'), /^\/docs\/ref-proj\/$/m);
  const tracked = git(fresh, 'ls-files', '--stage').out;
  assert.doesNotMatch(tracked, /^160000/m, '不應該被記成連結');
  assert.match(tracked, /docs\/spec\.md/);
  assert.equal(git(fresh, 'status', '--porcelain').out, '');

  // 既有專案早就把它 git add 成連結：只提醒，不擅自處理
  const dir = tempDir('linked');
  git(dir, 'init', '--quiet');
  git(dir, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  git(dir, 'config', 'user.name', 'tester');
  git(dir, 'config', 'user.email', 'tester@example.com');
  write(dir, 'src/a.c', 'int a;\n');
  makeNested(dir);
  git(dir, 'add', '-A');
  git(dir, 'commit', '--quiet', '-m', 'init');
  const linked = guardian(dir, 'install', '--ides=kilo');
  assert.match(linked.out, /已經被這個專案記成「連結」而不是內容：docs\/ref-proj/);
  assert.match(git(dir, 'ls-files', '--stage').out, /^160000/m);
});

test('專案文件：沒有任務時，只動到脈絡文件與架構圖的 commit 可以提交；start 會先替它們提交', () => {
  const dir = installedRepo();
  // 填好脈絡文件、畫了架構圖
  write(dir, 'PROJECT.md', '# 專案\n\n## 目標\n\n記庫存。\n');
  write(dir, 'docs/architecture.html', '<html></html>\n');
  const status = guardian(dir, 'status');
  assert.equal(JSON.parse(guardian(dir, 'status', '--json').out).guide.stage, 'docs-pending');
  assert.match(status.out, /專案文件有還沒提交的修改[\s\S]*git add [\s\S]*git commit/);

  git(dir, 'add', 'PROJECT.md', 'docs/architecture.html');
  const committed = git(dir, 'commit', '-m', '更新專案文件');
  assert.equal(committed.code, 0, committed.err);
  assert.equal(JSON.parse(guardian(dir, 'status', '--json').out).guide.stage, 'idle');

  // 混了別的檔案就照舊擋下
  write(dir, 'PROJECT.md', '# 專案\n\n## 目標\n\n記庫存與匯出。\n');
  write(dir, 'src/a.c', 'int a(void) { return 9; }\n');
  git(dir, 'add', '-A');
  const mixed = git(dir, 'commit', '-m', 'mixed');
  assert.notEqual(mixed.code, 0);
  assert.match(mixed.err, /沒有進行中的任務/);
  git(dir, 'reset', '-q');
  git(dir, 'checkout', '-q', '--', 'src/a.c');

  // 只剩專案文件沒提交時 start：先替它提交，任務是乾淨的
  const before = git(dir, 'rev-parse', 'HEAD').out;
  const started = guardian(dir, 'start', '改 a');
  assert.equal(started.code, 0, started.all);
  assert.match(started.out, /已先把專案文件的修改提交成一筆 commit（PROJECT\.md）/);
  assert.doesNotMatch(started.out, /開始前工作區已有/);
  assert.notEqual(git(dir, 'rev-parse', 'HEAD').out, before);
  assert.equal(git(dir, 'status', '--porcelain').out, '');
});

test('控制台：安裝會建立啟動檔；讀取不用確認，寫入要先解鎖，效果等同人執行 trust', async () => {
  const dir = installedRepo();
  assert.match(read(dir, 'guardian-ui.bat'), /node \.guardian\\tool\\bin\\guardian\.js ui/);
  assert.match(read(dir, 'guardian-ui.sh'), /^#!\/bin\/sh\n[\s\S]*exec node \.guardian\/tool\/bin\/guardian\.js ui "\$@"/);
  assert.match(git(dir, 'ls-files', '--stage', 'guardian-ui.sh').out, /^100755 /, '.sh 以可執行的權限進版控');
  const protectedPaths = JSON.parse(read(dir, '.guardian/config.json')).protectedPaths;
  assert.ok(protectedPaths.includes('guardian-ui.bat') && protectedPaths.includes('guardian-ui.sh'));
  assert.equal(git(dir, 'status', '--porcelain').out, '');

  const { createServer } = require('../src/commands/ui');
  const { requireRepo } = require('../src/lib/repo');
  const start = async () => {
    const server = createServer(requireRepo(dir));
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    return server;
  };
  const call = (server, method, route, body, key = '') => fetch(`http://127.0.0.1:${server.address().port}/api/${route}`, {
    method, headers: { 'Content-Type': 'application/json', 'X-Guardian-Key': key }, body: body === undefined ? undefined : JSON.stringify(body),
  }).then(async r => ({ status: r.status, data: await r.json() }));

  // 還沒解鎖：只能看
  const readonly = await start();
  try {
    const state = (await call(readonly, 'GET', 'state')).data;
    assert.equal(state.step, 'brief');
    assert.deepEqual(state.unlockHistory, []);
    assert.deepEqual(state.loopSteps, ['brief', 'scope', 'work', 'check', 'audit', 'approve', 'finish']);
    assert.equal((await call(readonly, 'PUT', 'settings', { editLock: true })).status, 400);
    const page = await fetch(`http://127.0.0.1:${readonly.address().port}/`).then(r => r.text());
    assert.match(page, /AI Guardian 控制台/);
    assert.doesNotMatch(page, /https?:\/\//, '頁面不能連外');
    // 別的網站借瀏覽器打過來（Host 不是本機）
    const foreign = await new Promise(resolve => {
      http.get({ host: '127.0.0.1', port: readonly.address().port, path: '/api/state', headers: { Host: 'evil.example' } }, r => resolve(r.statusCode));
    });
    assert.equal(foreign, 403);
  } finally {
    readonly.close();
  }

  const server = await start();
  try {
    // 確認碼錯誤不給鑰匙
    // 確認碼顯示在網頁上（四位數），照著輸入就解鎖；每次解鎖都留紀錄
    const { code } = (await call(server, 'POST', 'unlock/request')).data;
    assert.match(code, /^\d{4}$/);
    assert.equal((await call(server, 'POST', 'unlock', { code: '000' })).status, 400);
    const key = (await call(server, 'POST', 'unlock', { code })).data.key;
    assert.ok(key);
    assert.equal((await call(server, 'GET', 'state')).data.unlockHistory.length, 1);
    // 每則訊息都有時機分組與觸發情境，控制台才能分組並說明什麼情況下會出現
    const { GROUPS } = require('../src/lib/messages');
    for (const m of (await call(server, 'GET', 'prompts')).data.messages) {
      assert.ok(GROUPS.includes(m.group), `${m.id} 沒有 group`);
      assert.ok(m.when && m.when.length > 8, `${m.id} 沒有 when`);
      assert.doesNotMatch(m.text, /^(group|when):/m, `${m.id}：只給人看的說明不該出現在可編輯的內容裡`);
    }
    assert.equal((await call(server, 'GET', 'state', undefined, key)).data.unlocked, true);

    // 設定：開編輯鎖、加 smoke、加保護路徑；guardian 自己的保護路徑拿不掉
    const saved = await call(server, 'PUT', 'settings', {
      editLock: true, exploreMinFiles: 12, smoke: [{ name: '基本', command: 'node -e 0' }], protectedPaths: ['config/prod.json'],
    }, key);
    assert.equal(saved.status, 200, JSON.stringify(saved.data));
    const config = JSON.parse(read(dir, '.guardian/config.json'));
    assert.equal(config.editLock.enabled, true);
    assert.equal(config.explore.minFiles, 12);
    assert.deepEqual(config.smoke.map(s => [s.command, s.level]), [['node -e 0', 'host']]);
    assert.ok(config.protectedPaths.includes('config/prod.json') && config.protectedPaths.includes('.guardian/config.json'));
    assert.match(read(dir, 'AGENTS.md'), /編輯鎖/, 'AGENTS.md 的選用段落跟著設定出現');
    assert.equal(git(dir, 'status', '--porcelain').out, '', '修改已提交');
    assert.equal(fs.statSync(path.join(dir, 'src/a.c')).mode & 0o222, 0, '編輯鎖立刻生效');
    assert.doesNotMatch(guardian(dir, 'status').out, /保護內容/, '保護紀錄與內容一致，不需要再 trust');
    assert.match((await call(server, 'PUT', 'settings', { exploreMinFiles: -1 }, key)).data.error, /整數/);
    assert.match((await call(server, 'PUT', 'settings', { protectedPaths: ['../outside'] }, key)).data.error, /相對路徑/);
    await call(server, 'PUT', 'settings', { editLock: false }, key);

    // playbook：覆寫、指令拿到新內容、還原
    const prompts = (await call(server, 'GET', 'prompts')).data;
    const align = prompts.playbooks.find(p => p.id === 'align');
    assert.equal(align.overridden, false);
    assert.equal((await call(server, 'PUT', 'prompts/playbook/align', { text: `${align.text}\n我們部門的專案都是內網工具。\n` }, key)).status, 200);
    assert.match(guardian(dir, 'playbook', 'align').out, /我們部門的專案都是內網工具/);
    assert.equal((await call(server, 'DELETE', 'prompts/playbook/align', undefined, key)).status, 200);
    assert.ok(!exists(dir, '.guardian/playbooks/align.md'));
    assert.equal((await call(server, 'PUT', 'prompts/playbook/nope', { text: 'x' }, key)).status, 400);

    // 擋下訊息：只存改過的那一則；少了段落不收
    const msg = (await call(server, 'GET', 'prompts')).data.messages.find(m => m.id === 'human-only');
    assert.match((await call(server, 'PUT', 'prompts/message/human-only', { text: 'title: 只有標題' }, key)).data.error, /少了這些段落/);
    assert.equal((await call(server, 'PUT', 'prompts/message/human-only', { text: msg.text.replace(/^next: /m, 'next: （本專案）') }, key)).status, 200);
    assert.match(read(dir, '.guardian/messages.md'), /^=== human-only ===[\s\S]*next: （本專案）/);
    assert.doesNotMatch(read(dir, '.guardian/messages.md'), /=== not-installed ===/);
    assert.match(guardian(dir, 'bypass', '--reason=測試用的理由').all, /本專案/, '被擋下時印出的是改過的訊息');
    assert.equal(git(dir, 'status', '--porcelain').out, '');

    // 任務進行中不能改保護檔案；目前位置跟著任務走
    assert.equal(guardian(dir, 'start', '改 a').code, 0);
    const during = (await call(server, 'GET', 'state', undefined, key)).data;
    assert.equal(during.step, 'scope');
    assert.equal(during.task.description, '改 a');
    assert.match(during.writeBlocker, /任務結束後才能修改/);
    assert.match((await call(server, 'PUT', 'settings', { editLock: true }, key)).data.error, /任務結束後才能修改/);
    assert.equal((await call(server, 'GET', 'state', undefined, 'wrong')).data.unlocked, false);
  } finally {
    server.close();
  }
});

test('編輯鎖預設開啟：全新安裝後沒有任務時檔案唯讀，AGENTS.md 帶著說明', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const dir = installedRepo(undefined, { editLock: true });
  assert.equal(JSON.parse(read(dir, '.guardian/config.json')).editLock.enabled, true);
  assert.equal(Boolean(fs.statSync(path.join(dir, 'src/a.c')).mode & 0o200), false);
  assert.match(read(dir, 'AGENTS.md'), /### 編輯鎖（這個專案已啟用）/);
  assert.match(guardian(dir, 'start', '改 a').all, /檔案已解鎖/);
  assert.equal(Boolean(fs.statSync(path.join(dir, 'src/a.c')).mode & 0o200), true);
});

test('smoke：AI 自己新增與移除，check 會執行；沒有時只提醒不擋', () => {
  const dir = installedRepo();
  // 清單是進版控的檔案，要在任務裡改
  assert.match(guardian(dir, 'smoke', 'add', '基本', 'node -e 0').all, /沒有進行中的任務|先.*guardian start/);

  guardian(dir, 'start', '改 a');
  fillDeclaration(dir, { modify: ['src/a.c'] });
  write(dir, 'src/a.c', 'int a(void) { return 7; }\n');

  // 一條都沒有：check 照樣通過，只多一句提醒
  const bare = guardian(dir, 'check');
  assert.equal(bare.code, 0, bare.all);
  assert.match(bare.all, /適不適合設計一條 smoke test/);
  assert.match(bare.all, /沒有真的執行程式/);

  // 現在就跑不過的指令不收
  const bad = guardian(dir, 'smoke', 'add', '壞的', 'node -e "process.exit(3)"');
  assert.notEqual(bad.code, 0);
  assert.match(bad.all, /現在就跑不過，沒有收進清單/);
  assert.equal(exists(dir, '.guardian/smoke.json'), false);

  const added = guardian(dir, 'smoke', 'add', '檔案還在', 'node -e "require(\'fs\').accessSync(\'src/a.c\')"');
  assert.equal(added.code, 0, added.all);
  assert.match(guardian(dir, 'smoke').all, /檔案還在.*由你維護/);
  assert.match(guardian(dir, 'smoke', 'add', '檔案還在', 'node -e 0').all, /已經有一條/);

  // 清單不用宣告範圍；check 會執行它，提醒改成問「驗得到嗎」
  const ok = guardian(dir, 'check');
  assert.equal(ok.code, 0, ok.err);
  assert.match(ok.all, /現有的 1 條 smoke test 驗得到嗎/);
  assert.match(read(dir, '.guardian/report.md'), /通過：檔案還在/);

  // 它驗的東西壞了，check 就擋下
  git(dir, 'mv', 'src/a.c', 'src/gone.c');
  const broken = guardian(dir, 'check');
  assert.notEqual(broken.code, 0);
  git(dir, 'mv', 'src/gone.c', 'src/a.c');

  // 設定檔裡的那幾條只有人能改
  setConfig(dir, c => { c.smoke = [{ name: '人定的', command: 'node -e 0', level: 'host' }]; });
  assert.match(guardian(dir, 'smoke', 'remove', '人定的').all, /只有使用者能改/);
  assert.equal(guardian(dir, 'smoke', 'remove', '檔案還在').code, 0);
  assert.deepEqual(JSON.parse(read(dir, '.guardian/smoke.json')), []);
});

test('全局檢視：收尾的正式任務累積到設定的數量，開下一個任務前先要 AI 帶著原因問使用者', () => {
  const dir = installedRepo();
  setConfig(dir, c => { c.overview = { everyTasks: 3 }; });
  const doTask = (name, value, ...extra) => {
    const started = guardian(dir, 'start', name, ...extra);
    assert.equal(started.code, 0, started.all);
    fillDeclaration(dir, { modify: ['src/a.c'] });
    write(dir, 'src/a.c', `int a(void) { return ${value}; }\n`);
    assert.equal(guardian(dir, 'check').code, 0);
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', name);
    fillSummary(dir);
    assert.equal(guardian(dir, 'finish').code, 0);
  };
  doTask('加上暫停', 11);
  doTask('加上最高分', 12);
  // 實驗不算一個功能
  assert.equal(guardian(dir, 'start', '--lab', '試試看').code, 0);
  assert.equal(guardian(dir, 'finish', '--discard').code, 0);
  doTask('加上音效', 13);

  // 第四個任務被擋下：帶著原因、這段期間做了什麼、被反覆修改的檔案、三種回答
  const asked = guardian(dir, 'start', '加上排行榜');
  assert.notEqual(asked.code, 0);
  assert.match(asked.all, /已經連續做了 3 個功能/);
  assert.match(asked.all, /加上暫停[\s\S]*加上最高分[\s\S]*加上音效/);
  assert.doesNotMatch(asked.all, /試試看/);
  assert.match(asked.all, /src\/a\.c（3 個任務都改到）/);
  assert.match(asked.all, /單看任何一個任務都看不出來/);
  assert.match(asked.all, /--overview=done[\s\S]*--overview=skip[\s\S]*--overview=later/);
  assert.equal(git(dir, 'branch', '--show-current').out, 'main', '擋下時不可建立任務分支');
  assert.match(guardian(dir, 'playbook', 'overview').all, /這一輪只看、不改/);
  // 實驗不受影響
  assert.equal(guardian(dir, 'start', '--lab', '再試').code, 0);
  assert.equal(guardian(dir, 'finish', '--discard').code, 0);
  assert.notEqual(guardian(dir, 'start', '加上排行榜', '--overview=maybe').code, 0);

  // later 只放行這一次，下一次還會問；skip 之後重新計數
  doTask('加上排行榜', 14, '--overview=later');
  assert.match(read(dir, '.guardian/logs/' + require('node:fs').readdirSync(require('node:path').join(dir, '.guardian/logs')).sort().pop()), /下一次開任務時再問全局檢視/);
  assert.match(guardian(dir, 'start', '加上設定頁').all, /已經連續做了 4 個功能/);
  doTask('加上設定頁', 15, '--overview=skip');
  doTask('加上說明', 16);

  // 設成 0 就不提醒
  setConfig(dir, c => { c.overview = { everyTasks: 0 }; });
  doTask('再一個', 17);
  doTask('又一個', 18);
});

test('工具複本不完整：退讓而不是卡死（不上鎖、不擋 commit、白話說明）', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const dir = installedRepo(undefined, { editLock: true });
  const writable = file => Boolean(fs.statSync(path.join(dir, file)).mode & 0o200);
  assert.equal(writable('src/a.c'), false, '安裝後沒有任務：已上鎖');
  assert.ok(JSON.parse(read(dir, '.guardian/tool/files.json')).includes('src/lib/guide.js'));

  fs.rmSync(path.join(dir, '.guardian/tool/src/lib/guide.js'));
  const res = guardian(dir, 'start', '改 a');
  assert.notEqual(res.code, 0);
  assert.match(res.all, /guardian 無法運作/);
  assert.match(res.all, /少了 1 個檔案：src\/lib\/guide\.js/);
  assert.match(res.all, /照一般方式繼續開發/);
  assert.equal(writable('src/a.c'), true, '已上的鎖要解開');
  assert.equal(git(dir, 'branch', '--show-current').out, 'main');

  // commit 不被擋
  write(dir, 'src/a.c', 'int a(void) { return 9; }\n');
  const commit = git(dir, 'commit', '-q', '-am', '照一般方式');
  assert.equal(commit.code, 0, commit.err);
});

test('help：送出、解除安裝、檢查安裝，依專案實際狀況回答', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const dir = installedRepo();
  assert.match(guardian(dir, 'help').all, /help push[\s\S]*help uninstall[\s\S]*help doctor/);

  const push = guardian(dir, 'help', 'push');
  assert.equal(push.code, 0, push.all);
  assert.match(push.all, /不用挑/);
  assert.match(push.all, /必要的檔案都在版控裡/);
  assert.match(push.all, /送出由使用者執行/);

  // 必要的檔案被 .gitignore 擋掉、又沒進版控：送出之前就抓到
  git(dir, 'rm', '-q', '--cached', 'guardian-ui.sh');
  fs.appendFileSync(path.join(dir, '.git/info/exclude'), '\nguardian-ui.sh\n');
  const leaky = guardian(dir, 'help', 'push');
  assert.match(leaky.all, /\[要處理\][\s\S]*guardian-ui\.sh（被 \.gitignore 排除）[\s\S]*help push --fix/);
  assert.match(guardian(dir, 'help', 'doctor').all, /\[要處理\] 有 1 個必要的檔案沒進版控/);
  assert.match(guardian(dir, 'status').all, /guardian-ui\.sh：檔案還在，但被移出版控/);

  // 真的送出時：pre-push hook 擋下並說明，--no-verify 可以照送
  const origin = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'guardian-origin-'));
  git(origin, 'init', '-q', '--bare');
  git(dir, 'remote', 'add', 'origin', origin);
  git(dir, 'commit', '-q', '--no-verify', '-m', '漏掉啟動檔');
  const pushed = git(dir, 'push', '-q', 'origin', 'main');
  assert.notEqual(pushed.code, 0);
  assert.match(pushed.err, /先不要送出[\s\S]*guardian-ui\.sh（被 \.gitignore 排除）[\s\S]*跟你的 AI 說/);
  assert.equal(git(dir, 'push', '-q', '--no-verify', 'origin', 'main').code, 0);
  // --fix 補回來之後正常送出：不用改忽略規則，也不碰別的修改
  write(dir, 'src/a.c', 'int a(void) { return 5; }\n');
  const fixed = guardian(dir, 'help', 'push', '--fix');
  assert.match(fixed.all, /\[已補回\] 1 個檔案[\s\S]*guardian-ui\.sh/);
  assert.match(git(dir, 'log', '-1', '--format=%s').out, /補回漏掉的檔案/);
  assert.equal(git(dir, 'show', '--name-only', '--format=', 'HEAD').out, 'guardian-ui.sh');
  assert.match(git(dir, 'status', '--porcelain').out, /src\/a\.c/);
  const ok = git(dir, 'push', '-q', 'origin', 'main');
  assert.equal(ok.code, 0, ok.err);

  // help 只看不動：不會替工作目錄補設定或上鎖
  assert.equal(git(dir, 'status', '--porcelain').out.includes('??'), false);
});

test('uninstall：先給使用者看清單，同意後才移除；保留使用者的文件，之後可以正常 commit', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const dir = installedRepo({ 'src/a.c': 'int a;\n', 'CLAUDE.md': '我的說明\n' }, { editLock: true });

  // 任務進行中不能解除安裝
  guardian(dir, 'start', '改 a');
  assert.match(guardian(dir, 'uninstall').all, /現在還不能解除安裝[\s\S]*進行中的任務/);
  git(dir, 'checkout', '-q', 'main');
  fs.rmSync(path.join(dir, '.git/guardian/task.json'), { force: true });
  for (const f of fs.readdirSync(path.join(dir, '.git/guardian'))) if (/task/.test(f)) fs.rmSync(path.join(dir, '.git/guardian', f), { recursive: true, force: true });
  fs.rmSync(path.join(dir, '.guardian/current-task.md'), { force: true });

  // 第一次就帶 --approved 不算數
  const first = guardian(dir, 'uninstall', '--approved');
  assert.notEqual(first.code, 0);
  assert.match(first.all, /使用者還沒看過會移除什麼/);
  assert.match(first.all, /\.guardian\/[\s\S]*會保留[\s\S]*PROJECT\.md/);
  assert.ok(exists(dir, '.guardian/config.json'));

  // 看過的是「保留文件」的清單，不能拿來執行「全部移除」
  const swapped = guardian(dir, 'uninstall', '--all', '--approved');
  assert.notEqual(swapped.code, 0);
  assert.match(swapped.all, /和這次要執行的不一樣/);
  assert.ok(exists(dir, 'PROJECT.md'));
  // help uninstall 列過清單也算看過
  assert.equal(guardian(dir, 'help', 'uninstall').code, 0);

  const done = guardian(dir, 'uninstall', '--approved');
  assert.equal(done.code, 0, done.all);
  assert.match(done.all, /已解除安裝[\s\S]*保留了：PROJECT\.md[\s\S]*git revert/);
  for (const gone of ['.guardian', 'AGENTS.md', 'guardian-ui.bat', 'guardian-ui.sh', '.git/guardian', '.git/hooks/pre-commit', '.git/hooks/pre-push', '.git/hooks/post-checkout']) {
    assert.equal(exists(dir, gone), false, gone);
  }
  assert.equal(read(dir, 'CLAUDE.md'), '我的說明\n', '使用者原本的內容留著，只拿掉 guardian 加的那一行');
  assert.ok(exists(dir, 'PROJECT.md'));
  assert.equal(git(dir, 'status', '--porcelain').out, '');
  assert.match(git(dir, 'log', '-1', '--format=%s').out, /解除安裝/);
  assert.equal(Boolean(fs.statSync(path.join(dir, 'src/a.c')).mode & 0o200), true, '檔案要解鎖');
  write(dir, 'src/a.c', 'int a = 1;\n');
  assert.equal(git(dir, 'commit', '-q', '-am', '之後照常開發').code, 0);
});

test('對齊：專案已經有收尾過的任務時，拉下專案的人不會再被問一次', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const dir = installedRepo(undefined, { align: true });
  assert.match(guardian(dir, 'start', '第一個').all, /專案脈絡文件還是空白的/);
  assert.equal(guardian(dir, 'start', '第一個', '--align=skip').code, 0);
  fillDeclaration(dir, { modify: ['src/a.c'] });
  write(dir, 'src/a.c', 'int a(void) { return 3; }\n');
  guardian(dir, 'check');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'a');
  fillSummary(dir);
  assert.equal(guardian(dir, 'finish').code, 0);
  // 模擬另一個人拉下專案：本機的回答紀錄不存在，但任務日誌在版控裡
  fs.rmSync(path.join(dir, '.git/guardian/align.json'));
  assert.equal(guardian(dir, 'start', '第二個').code, 0);
});

test('判斷新專案或既有專案：各 IDE 資料夾裡的 skill 不算專案的檔案', () => {
  const files = {};
  for (const dir of ['.claude/skills/x', '.agents/skills/x', '.cursor/skills/x']) {
    for (let i = 0; i < 30; i += 1) files[`${dir}/f${i}.js`] = '// skill\n';
  }
  const dir = installedRepo(files, { align: true });
  const blocked = guardian(dir, 'start', '第一個功能');
  assert.match(blocked.all, /playbook align/);
  assert.doesNotMatch(blocked.all, /playbook onboard|個檔案，是既有專案/);
});
