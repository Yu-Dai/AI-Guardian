'use strict';

/** finish：驗證、收尾與交接，最後一道關卡。 */

const fs = require('fs');
const path = require('path');
const git = require('../lib/git');
const { requireRepo, locate } = require('../lib/repo');
const worktrees = require('../lib/worktree');
const { loadConfig, MODE_DEV } = require('../lib/config');
const { Blocked } = require('../lib/messages');
const { readTask, writeTask, archiveTask, readStamps, readAudit, audit } = require('../lib/state');
const { parseDeclaration, SCOPE_KINDS, SCOPE_LABELS } = require('../lib/declaration');
const { writeConflictReport, changeLines } = require('../lib/report');
const { takeSnapshot } = require('../lib/snapshot');
const lab = require('../lib/lab');
const overview = require('../lib/overview');
const review = require('../lib/audit');
const { writeText, nowIso, toPosix, removeIfExists } = require('../lib/util');

const FINISH_MERGE = 'merge';
const FINISH_PR = 'pr';
const UPSTREAM_MERGE = 'merge';
const UPSTREAM_SKIP = 'skip';
const UPSTREAM_CHOICES = [UPSTREAM_MERGE, UPSTREAM_SKIP];
const FETCH_TIMEOUT_MS = 30000;
const SHORT_SHA_LENGTH = 10;
const EXIT_NEEDS_RECHECK = 3;

function bullet(items, empty = '（無）') {
  return items.length ? items.map(i => `- ${i}`).join('\n') : empty;
}

function assertClean(repo) {
  const dirty = git.statusLines(repo);
  if (dirty.length) throw new Blocked('finish-dirty', { detail: dirty.join('\n') });
}

/** 逐筆檢查任務分支上的 commit：用 --no-verify 繞過 hook 的，在這裡現形。 */
function assertAllStamped(repo, task) {
  const stamped = new Set(readStamps(repo).map(s => s.tree));
  const describe = sha => git.out(['log', '-1', '--format=%h %s', sha], { cwd: repo.root });
  // merge commit 不經過 pre-commit（併入上游時產生），靠「併入後重跑 check」讓 HEAD 的內容有戳記
  // 併入上游帶進來的 commit 不是這個任務做的，排除在外
  const exclude = [task.baseCommit];
  const upstream = task.returnTo ? git.upstreamOf(repo, task.returnTo) : null;
  if (upstream) exclude.push(upstream);
  const commits = git.out(['rev-list', '--no-merges', 'HEAD', '--not', ...exclude], { cwd: repo.root })
    .split('\n').filter(Boolean);
  const unstamped = commits.filter(sha => !stamped.has(git.treeOf(repo, sha)));
  const head = git.out(['rev-parse', 'HEAD'], { cwd: repo.root });
  const headStamped = head === task.baseCommit || stamped.has(git.treeOf(repo, 'HEAD'));
  if (!unstamped.length && !headStamped) {
    // 每筆任務 commit 都有戳記、只有 HEAD 沒有：是併入上游後還沒重跑 check
    throw new Blocked('finish-needs-recheck');
  }
  if (unstamped.length) {
    throw new Blocked('finish-unstamped', { detail: unstamped.map(sha => `- ${describe(sha)}`).join('\n') });
  }
}

function readSummary(repo, config) {
  if (!fs.existsSync(repo.declarationPath)) throw new Blocked('declaration-missing');
  const parsed = parseDeclaration(fs.readFileSync(repo.declarationPath, 'utf8'));
  // 停用專案脈絡文件的專案不要求表態
  const missing = parsed.summaryMissing.filter(m => config.projectDoc || m.key !== 'projectDoc');
  if (missing.length) {
    throw new Blocked('finish-summary-missing', { detail: missing.map(m => `- ${m.label}`).join('\n') });
  }
  return parsed;
}

/**
 * 隔離審查的收據：結果檔要存在、對得上現在的內容、六項都有結論與證據。
 * guardian 不判斷審查內容的對錯；有「有問題」或「無法判斷」時交給使用者決定。
 * 「有問題」的項目要不要放行由呼叫端處理（需要使用者同意）。
 * @returns {ReturnType<typeof review.readResult> | null} 這個任務不需要審查時回傳 null
 */
function assertAudited(repo, config) {
  if (config.mode !== MODE_DEV || !config.audit.enabled) return null;
  const result = review.readResult(repo);
  const tree = git.treeOf(repo, 'HEAD');
  if (!result || result.tree !== tree) {
    throw new Blocked('finish-audit-missing', {
      detail: result ? '審查之後內容又改過，原本的結果已經失效。' : '還沒有審查結果。',
    });
  }
  if (result.incomplete.length) {
    throw new Blocked('finish-audit-incomplete', { detail: review.describeItems(result.incomplete) });
  }
  return result;
}

function conflictAndAbort(repo, action) {
  const files = git.out(['diff', '--name-only', '--diff-filter=U'], { cwd: repo.root }).split('\n').filter(Boolean);
  const diff = git.run(['diff'], { cwd: repo.root }).stdout;
  git.run(['merge', '--abort'], { cwd: repo.root });
  return { action, files, diff };
}

/**
 * 是否併入上游最新變更要由人回答。基於 tag 或舊 commit 的任務沒有目標分支，不問。
 * @returns {boolean} true 表示剛做了合併，戳記已失效，需要重跑 check
 */
function handleUpstream(repo, task, upstreamFlag) {
  const target = task.returnTo;
  if (!target) return false;
  const upstream = git.upstreamOf(repo, target);
  if (!upstream) return false;

  const remote = upstream.split('/')[0];
  if (git.run(['fetch', '--quiet', remote], { cwd: repo.root, timeoutMs: FETCH_TIMEOUT_MS }).status !== 0) {
    task.decisions.push({ at: nowIso(), topic: 'upstream', note: `finish 時無法 fetch ${upstream}，以本機已知狀態為準` });
  }
  const behind = git.countCommits(repo, `${target}..${upstream}`);
  const ahead = git.countCommits(repo, `${upstream}..${target}`);
  if (behind === 0) return false;
  if (ahead > 0) {
    throw new Blocked('finish-diverged', { target, upstream, ahead, behind, branch: task.branch });
  }
  // 之前已經併過（重跑 check 後再次 finish）就不再問
  if (git.run(['merge-base', '--is-ancestor', upstream, 'HEAD'], { cwd: repo.root }).status === 0) return false;
  if (task.decisions.some(d => d.topic === 'finish-upstream' && d.choice === UPSTREAM_SKIP)) return false;

  if (!upstreamFlag) throw new Blocked('finish-upstream-ask', { target, upstream, behind });

  if (upstreamFlag === UPSTREAM_SKIP) {
    task.decisions.push({ at: nowIso(), topic: 'finish-upstream', choice: UPSTREAM_SKIP, note: `${upstream} 多 ${behind} 筆，使用者決定不併入` });
    writeTask(repo, task);
    return false;
  }

  // 用 merge 不用 rebase：rebase 會改寫已有戳記的 commit
  const preMergeHead = git.out(['rev-parse', 'HEAD'], { cwd: repo.root });
  const r = git.run(['merge', '--no-edit', '--quiet', upstream], { cwd: repo.root, env: git.identityEnv(repo) });
  if (r.status !== 0) {
    const conflict = conflictAndAbort(repo, `把 ${upstream} 併入任務分支 ${task.branch}`);
    writeConflictReport(repo, conflict);
    audit(repo, 'conflict', { task: task.id, action: conflict.action, files: conflict.files });
    throw new Blocked('finish-conflict', { action: conflict.action, detail: bullet(conflict.files) });
  }
  task.decisions.push({ at: nowIso(), topic: 'finish-upstream', choice: UPSTREAM_MERGE, note: `${upstream} 多 ${behind} 筆，使用者決定併入` });
  rebaseBaseline(repo, task, upstream, preMergeHead);
  writeTask(repo, task);
  return true;
}

/**
 * 併入上游後，baseline 也要跟著帶上上游的變更，否則上游改的檔案會被算成這個任務「超出範圍」。
 * 做法：把上游併進原本的 baseline（只算 tree，不動工作區）。
 * git 太舊（< 2.38 沒有 merge-tree --write-tree）或 baseline 與上游衝突時，退而把上游動到的路徑列為豁免。
 */
function rebaseBaseline(repo, task, upstream, preMergeHead) {
  const r = git.run(['merge-tree', '--write-tree', '--no-messages', task.baseCommit, upstream], { cwd: repo.root });
  const tree = r.stdout.trim().split(/\s/)[0];
  if (r.status === 0 && tree) {
    task.compareTree = tree;
    return;
  }
  const changes = git.diffTrees(repo, preMergeHead, 'HEAD');
  task.upstreamPaths = [...new Set([
    ...(task.upstreamPaths || []),
    ...changes.added, ...changes.modified, ...changes.deleted,
    ...changes.renamed.flatMap(x => [x.from, x.to]),
  ])];
}

/**
 * 併回目標分支。目標分支若已在別的工作目錄取出（平行作業時，主目錄通常就停在目標分支上），
 * git 不允許在這裡再取出一次，所以改到那個目錄去合併。
 * @returns {object} 完成合併的那個工作目錄（任務日誌要提交在那裡）
 */
function mergeBack(repo, task) {
  const hasCommits = git.out(['rev-parse', 'HEAD'], { cwd: repo.root }) !== task.baseCommit;
  const holder = worktrees.findByBranch(repo, task.returnTo);
  const elsewhere = holder && !worktrees.samePath(holder.path, repo.root);
  const target = elsewhere ? locate(holder.path) : repo;
  if (!elsewhere) git.git(['checkout', '--quiet', task.returnTo], { cwd: repo.root });
  if (!hasCommits) return target;

  const r = git.run(
    ['merge', '--no-ff', '--no-edit', '--quiet', '-m', `guardian: 合併任務 ${task.description}`, task.branch],
    { cwd: target.root, env: git.identityEnv(target) }
  );
  if (r.status === 0) return target;

  const action = `把任務分支 ${task.branch} 併回 ${task.returnTo}`;
  const unmerged = git.out(['diff', '--name-only', '--diff-filter=U'], { cwd: target.root });
  if (!unmerged) {
    // 沒有衝突檔案卻失敗：git 拒絕開始合併，通常是目標目錄有未提交的修改會被蓋掉
    if (!elsewhere) git.git(['checkout', '--quiet', task.branch], { cwd: repo.root });
    throw new Blocked('finish-target-busy', {
      target: task.returnTo, path: target.root, detail: (r.stderr || r.stdout).trim(),
    });
  }
  const conflict = conflictAndAbort(target, action);
  if (!elsewhere) git.git(['checkout', '--quiet', task.branch], { cwd: repo.root });
  writeConflictReport(repo, conflict);
  audit(repo, 'conflict', { task: task.id, action: conflict.action, files: conflict.files });
  throw new Blocked('finish-conflict', { action: conflict.action, detail: bullet(conflict.files) });
}

/**
 * 任務結束後移除 guardian 建立的 worktree。先把 HEAD 游離，分支才不會被這個 worktree 佔住。
 * Windows 上資料夾若還被 VS Code 或終端機開著會刪不掉，這時保留並請人稍後移除。
 */
function removeOwnWorktree(repo) {
  const info = worktrees.readInfo(repo);
  if (!worktrees.isLinked(repo) || !info) return null;
  const mainDir = worktrees.mainRoot(repo);
  git.run(['checkout', '--detach', '--quiet'], { cwd: repo.root });
  // 先標記：這次若刪不掉（資料夾還被編輯器佔用），背景巡檢會接手重試
  worktrees.writeInfo(repo, { ...info, pendingRemoval: true });
  process.chdir(mainDir);
  const result = worktrees.remove(mainDir, repo.root);
  audit(repo, 'worktree-remove', { name: info.name, path: repo.root, ok: result.ok, error: result.error });
  return { name: info.name, mainDir, ...result };
}

function buildLog(repo, config, task, parsed, outcome, audited) {
  const finishedAt = nowIso();
  const changes = git.diffTrees(repo, task.baseCommit, 'HEAD');
  const lastCheck = (task.checks || []).slice(-1)[0];
  const failedChecks = (task.checks || []).filter(c => !c.passed).length;
  const audits = readAudit(repo).filter(a => a.at >= task.startedAt);
  const bypasses = audits.filter(a => a.type === 'bypass');
  const degraded = audits.filter(a => a.type === 'review-degraded');
  const manual = lastCheck
    ? lastCheck.gates.flatMap(g => g.notes).filter(n => n.startsWith('待人工確認'))
    : [];

  const lines = [
    `# 任務日誌：${task.description}`,
    '',
    '> 「事實」由 guardian 填寫；「AI 填寫」是執行任務的 AI 的說明。',
    '',
    '## 事實',
    '',
    `- 任務 ID：${task.id}`,
    `- 分支：${task.branch}`,
    `- 基於：${task.baseLabel}`,
    `- 收尾：${outcome}`,
    `- 開始：${task.startedAt}`,
    `- 結束：${finishedAt}`,
    `- 模式：${config.mode}`,
    '',
    '### 變更檔案',
    '',
    bullet(changeLines(changes), '（沒有變更）'),
    '',
    '### check 結果',
    '',
    `- 共執行 ${(task.checks || []).length} 次，其中 ${failedChecks} 次沒過`,
    lastCheck
      ? `- 最後一次（${lastCheck.at}）：${lastCheck.gates.map(g => `${g.id}=${g.status}`).join('、')}`
      : '- 沒有 check 紀錄',
    ...manual.map(m => `- ${m}`),
    '',
    '### 宣告的範圍',
    '',
  ];
  for (const kind of SCOPE_KINDS) {
    const items = (task.scope || parsed.scope)[kind];
    lines.push(`- ${SCOPE_LABELS[kind]}：${items.length ? items.join('、') : '無'}`);
  }
  lines.push(
    '',
    '### 範圍修改紀錄',
    '',
    bullet(task.scopeLog.map(e => `${e.at}　${SCOPE_LABELS[e.kind]} +${e.paths.join('、')}　理由：${e.reason}`)),
    '',
    '### 需要使用者回答的決定',
    '',
    bullet(task.decisions.map(d => `${d.at}　${d.note}`)),
    '',
    '### 繞過與降級紀錄',
    '',
    bullet([
      ...bypasses.map(b => `${b.at}　繞過（由人執行）：${b.reason}`),
      ...degraded.map(d => `${d.at}　AI review 降級：${d.error}`),
    ]),
    '',
    '### 隔離審查',
    '',
    audited ? review.describeItems(audited.items) : '（這個任務沒有做隔離審查）',
    '',
    '## AI 填寫',
    '',
    '### 入口',
    '',
    parsed.texts.entry || '（未填）',
    '',
    '### 驗證方式',
    '',
    parsed.texts.verify || '（未填）',
    '',
    '### 不做什麼',
    '',
    parsed.texts.nonGoals || '（未填）',
    '',
    '### 做了什麼',
    '',
    parsed.summary.did,
    '',
    '### 為什麼',
    '',
    parsed.summary.why,
    '',
    '### 遺留問題',
    '',
    parsed.summary.leftover,
    '',
    ...(config.projectDoc ? [`### ${config.projectDoc} 是否需要更新`, '', parsed.summary.projectDoc, ''] : []),
  );
  return lines.join('\n');
}

/** 日誌是 guardian 自己產生的檔案，由 guardian 直接提交（不經關卡，並記入稽核）。 */
function commitLog(repo, config, task, parsed, outcome, audited) {
  const relative = toPosix(path.join('.guardian', 'logs', `${task.id}.md`));
  writeText(path.join(repo.root, relative), buildLog(repo, config, task, parsed, outcome, audited));
  git.git(['add', '-f', '--', relative], { cwd: repo.root });
  git.git(['commit', '--no-verify', '--quiet', '-m', `guardian: 任務日誌 ${task.id}`, '--', relative], {
    cwd: repo.root,
    env: git.identityEnv(repo),
  });
  audit(repo, 'log-commit', { task: task.id, file: relative });
  return relative;
}

/** git 併回來的新增與刪除 SVN 並不知道，列出來讓人照著下指令，否則新檔不會進版。 */
function svnTodo(repo, task) {
  const changes = git.diffTrees(repo, task.baseCommit, 'HEAD');
  return {
    add: [...changes.added, ...changes.renamed.map(r => r.to)],
    del: [...changes.deleted, ...changes.renamed.map(r => r.from)],
  };
}

/** 實驗任務的收尾只有「丟掉」；要留下內容得用 start --from-lab 轉正。 */
function finishLab(repo, task, flags) {
  if (!flags.discard) throw new Blocked('lab-finish', { description: task.description });
  const archived = lab.leaveLab(repo, task, 'discarded');
  audit(repo, 'lab-discard', { task: task.id, snapshot: archived.finalSnapshot });
  const removed = removeOwnWorktree(repo);
  console.log(`[guardian] 實驗已丟棄：${task.description}`);
  console.log('  工作區已回到實驗開始時的狀態。實驗的內容留在快照裡，保留期滿才會清掉；');
  console.log(`  反悔的話：guardian start "<任務描述>" --from-lab=${task.branch}`);
  if (removed && removed.ok) console.log(`  worktree「${removed.name}」已移除。請關閉這個視窗，回到 ${removed.mainDir}。`);
  else if (removed) console.log(`  [注意] worktree「${removed.name}」暫時無法移除，背景巡檢會再試；也可以關閉視窗後執行 guardian worktree remove ${removed.name}`);
  return 0;
}

function runFinish(cwd, { flags }) {
  if (flags.upstream !== undefined && !UPSTREAM_CHOICES.includes(flags.upstream)) {
    throw new Error(`--upstream 必須是 ${UPSTREAM_CHOICES.join(' 或 ')}`);
  }
  const repo = requireRepo(cwd);
  const config = loadConfig(repo);
  const task = readTask(repo);
  if (!task) throw new Blocked('no-task', { command: 'guardian finish' });
  if (lab.isLab(task)) return finishLab(repo, task, flags);

  assertClean(repo);
  if (config.mode === MODE_DEV) assertAllStamped(repo, task);
  const parsed = readSummary(repo, config);

  if (handleUpstream(repo, task, flags.upstream)) {
    console.log('[guardian] 已併入上游最新變更，戳記已失效。');
    console.log('  下一步：guardian check，通過後再執行 guardian finish（如有修改，先 git add -A && git commit）。');
    return EXIT_NEEDS_RECHECK;
  }

  // --approved 只有在 guardian 已經就「這一版內容」請 AI 向使用者展示過之後才算數：
  // 第一次就直接帶 --approved，代表使用者根本還沒看過
  const headTree = git.treeOf(repo, 'HEAD');
  const approved = Boolean(flags.approved) && task.approvalAskedTree === headTree;
  const premature = flags.approved && !approved
    ? '你帶了 --approved，但 guardian 還沒有請你向使用者展示過這一版的結果，所以這次不算數。\n'
    : '';
  const askUser = (messageId, vars) => {
    task.approvalAskedTree = headTree;
    writeTask(repo, task);
    throw new Blocked(messageId, { ...vars, premature });
  };

  const audited = assertAudited(repo, config);
  if (audited && audited.flagged.length && !approved) {
    askUser('finish-audit-findings', { detail: review.describeItems(audited.flagged) });
  }
  if (audited && audited.flagged.length && !task.decisions.some(d => d.topic === 'audit-findings')) {
    task.decisions.push({
      at: nowIso(), topic: 'audit-findings',
      note: `隔離審查有 ${audited.flagged.length} 項需要注意（${audited.flagged.map(i => i.id).join('、')}），使用者看過後同意繼續`,
    });
    writeTask(repo, task);
  }

  // 展示關卡：併回主線前，使用者要先看過結果。只有「會合併」的收尾方式需要，保留分支的本來就是交給人看
  if (task.returnTo && config.finish.mode === FINISH_MERGE && config.finish.requireApproval) {
    if (!approved) {
      askUser('finish-approval', {
        target: task.returnTo,
        audit: audited ? review.describeItems(audited.items) : '（這個任務沒有做隔離審查）',
      });
    }
    if (!task.decisions.some(d => d.topic === 'approval')) {
      task.decisions.push({ at: nowIso(), topic: 'approval', note: `使用者看過結果，同意併回 ${task.returnTo}` });
      writeTask(repo, task);
    }
  }

  const taskHead = git.out(['rev-parse', 'HEAD'], { cwd: repo.root });
  let outcome;
  // 任務內容最後落在哪個工作目錄：預設是這裡，從 worktree 併回時是取出目標分支的那個目錄
  let landed = repo;
  if (!task.returnTo) {
    outcome = `基於 ${task.baseLabel}，不合併，保留任務分支 ${task.branch} 交給人`;
  } else if (config.finish.mode === FINISH_MERGE) {
    landed = mergeBack(repo, task);
    outcome = `併回 ${task.returnTo}`;
  } else if (config.finish.mode === FINISH_PR) {
    outcome = `保留任務分支 ${task.branch}，由人 push 並開 PR`;
  } else {
    outcome = `保留任務分支 ${task.branch} 交給人`;
  }

  const logFile = commitLog(landed, config, task, parsed, outcome, audited);
  const done = git.diffTrees(repo, task.baseCommit, taskHead);
  overview.record(repo, config, {
    id: task.id, description: task.description,
    files: [...done.added, ...done.modified, ...done.deleted, ...done.renamed.flatMap(r => [r.from, r.to])],
  });
  const merged = Boolean(task.returnTo) && config.finish.mode === FINISH_MERGE;
  const todo = config.vcs === 'svn' ? svnTodo(landed, task) : null;
  const snap = takeSnapshot(repo, { label: `finish ${task.id}`, force: true });
  audit(repo, 'finish', { task: task.id, outcome, head: taskHead.slice(0, SHORT_SHA_LENGTH) });
  archiveTask(repo, { ...task, finishedAt: nowIso(), outcome });
  removeIfExists(repo.declarationPath);
  removeIfExists(repo.reportPath);
  removeIfExists(repo.auditBriefPath);
  removeIfExists(repo.auditResultPath);

  const removed = removeOwnWorktree(repo);
  if (merged) {
    // git branch -d 是對照「當下的 HEAD」判斷是否已合併，主目錄若停在別的分支會誤判，
    // 所以自己確認任務分支已完整併入目標分支，確認了才刪
    const cwd = removed ? removed.mainDir : repo.root;
    if (git.run(['merge-base', '--is-ancestor', task.branch, task.returnTo], { cwd }).status === 0) {
      git.run(['branch', '-D', task.branch], { cwd });
    }
  }

  console.log(`[guardian] 任務完成：${task.description}`);
  console.log(`  收尾：${outcome}`);
  console.log(`  任務日誌：${logFile}${landed !== repo ? `（在 ${landed.root}）` : ''}`);
  if (removed && removed.ok) {
    console.log(`  worktree「${removed.name}」已移除，最後一份快照留在專案的 .git 裡。請關閉這個視窗，回到 ${removed.mainDir}。`);
  } else if (removed) {
    console.log(`  [注意] worktree「${removed.name}」無法移除（資料夾可能還被編輯器或終端機佔用）。`);
    console.log(`         背景巡檢會再試；也可以關閉這個視窗後，在 ${removed.mainDir} 執行：guardian worktree remove ${removed.name}`);
  }
  console.log('  接下來由使用者送出（AI 不要執行）：');
  if (todo) {
    for (const f of todo.add) console.log(`    svn add "${f}"`);
    for (const f of todo.del) console.log(`    svn delete "${f}"`);
    console.log('    svn commit');
  } else if (merged) {
    console.log(`    git push（分支 ${task.returnTo}）`);
    console.log('    push 被拒絕（遠端有新變更）時：由使用者 git pull 再 push。需要手動解衝突的話，commit 前先執行 guardian bypass --reason="<理由>"。');
  } else {
    console.log(`    git push -u origin ${task.branch}${config.finish.mode === FINISH_PR ? '，然後開 PR' : ''}`);
  }
  console.log('  下一步：guardian start "<下一個任務>"，或 guardian status 查看專案狀態。');
  return 0;
}

module.exports = { runFinish };
