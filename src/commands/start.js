'use strict';

/**
 * start：建立任務分支與 baseline。一般任務另有宣告檔；實驗任務（--lab）沒有。
 * 一般任務的比對基準是開始時的 commit：開始前就在工作區、還沒提交的變更一律算進這個任務，
 * 因為它們終究會跟著這個任務的 commit 進版控。baseline 快照只用來復原。
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const git = require('../lib/git');
const { requireRepo } = require('../lib/repo');
const { loadConfig } = require('../lib/config');
const { Blocked } = require('../lib/messages');
const { readTask, writeTask, audit } = require('../lib/state');
const { renderDeclaration, rewriteScope } = require('../lib/declaration');
const { saveBaseline } = require('../lib/snapshot');
const worktrees = require('../lib/worktree');
const daemon = require('../lib/daemon');
const lab = require('../lib/lab');
const { writeText, writeJson, readJson, nowIso } = require('../lib/util');
const { matchesAny } = require('../lib/match');
const { display } = require('../lib/invoke');
const overview = require('../lib/overview');
const { projectDocState, alignSkipped, recordAlignSkipped, STATE_UNFILLED } = require('../lib/projectdoc');
const guide = require('../lib/guide');
const docs = require('../lib/docs');

const BASE_LATEST = 'latest';
const BASE_CURRENT = 'current';
const BASE_CHOICES = [BASE_LATEST, BASE_CURRENT];
const FETCH_TIMEOUT_MS = 30000;
const SVN_TIMEOUT_MS = 15000;
const MAX_SLUG_LENGTH = 40;
const SLUG_HASH_LENGTH = 8;
const SHORT_SHA_LENGTH = 10;
const ALIGN_SKIP = 'skip';
const USAGE = [
  '用法：',
  '  guardian start "<任務描述>" [--base=latest|current] [--align=skip] [--overview=done|skip|later]',
  '  guardian start --lab "<實驗描述>"',
  '  guardian start "<任務描述>" --from-lab[=<實驗名稱>] [要帶過來的路徑...]',
].join('\n');

/** 分支名稱只用 ASCII：中文描述在各種 git 工具與 SVN 橋接上都容易變亂碼。 */
function makeSlug(description) {
  const ascii = description.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (!/[^\x00-\x7f]/.test(description)) return ascii.slice(0, MAX_SLUG_LENGTH) || 'task';
  const hash = crypto.createHash('sha1').update(description).digest('hex').slice(0, SLUG_HASH_LENGTH);
  const head = ascii.slice(0, MAX_SLUG_LENGTH - SLUG_HASH_LENGTH - 1).replace(/-+$/, '');
  return head ? `${head}-${hash}` : `t-${hash}`;
}

/** 分支名稱裡的日期用本機時間，同仁看到的才是自己認知的那一天。 */
function localStamp(date) {
  const pad = n => String(n).padStart(2, '0');
  return {
    date: `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`,
    time: `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`,
  };
}

function ensureHead(repo) {
  if (git.hasHead(repo)) return;
  git.git(['commit', '--no-verify', '--allow-empty', '--quiet', '-m', 'guardian: 初始 commit'], {
    cwd: repo.root,
    env: git.identityEnv(repo),
  });
}

/** fetch 失敗（沒網路、沒權限）不擋任務，只是無法判斷是否落後。 */
function fetchUpstream(repo, upstream) {
  const remote = upstream.split('/')[0];
  return git.run(['fetch', '--quiet', remote], { cwd: repo.root, timeoutMs: FETCH_TIMEOUT_MS }).status === 0;
}

function svnRevision(repo) {
  const res = spawnSync('svn', ['info', '--show-item', 'revision'], {
    cwd: repo.root, encoding: 'utf8', timeout: SVN_TIMEOUT_MS, windowsHide: true,
  });
  return res.status === 0 ? res.stdout.trim() : null;
}

function resolveUpstream(repo, config, branch, description, baseFlag) {
  const decisions = [];
  const upstream = git.upstreamOf(repo, branch);
  if (!upstream) return { upstream: null, decisions };

  if (!fetchUpstream(repo, upstream)) {
    decisions.push({ at: nowIso(), topic: 'upstream', note: `無法 fetch ${upstream}，以本機已知狀態為準` });
  }
  const behind = git.countCommits(repo, `HEAD..${upstream}`);
  if (behind === 0) return { upstream, decisions };

  const strategy = baseFlag || (config.upstreamStrategy === 'ask' ? null : config.upstreamStrategy);
  if (!strategy) throw new Blocked('start-behind', { branch, upstream, behind, description });
  if (strategy === BASE_LATEST) {
    const r = git.run(['merge', '--ff-only', '--quiet', upstream], { cwd: repo.root });
    if (r.status !== 0) {
      throw new Blocked('start-diverged', { branch, upstream, detail: (r.stderr || r.stdout).trim() });
    }
  }
  decisions.push({
    at: nowIso(),
    topic: 'upstream',
    note: `本機落後 ${upstream} ${behind} 筆，採用「${strategy === BASE_LATEST ? '最新版' : '目前版本'}」`
      + (baseFlag ? '（使用者指定）' : '（專案設定）'),
  });
  return { upstream, decisions };
}

function createBranch(repo, prefix, slug, stamp) {
  let branch = `${prefix}/${slug}-${stamp.date}`;
  if (git.tryOut(['rev-parse', '-q', '--verify', `refs/heads/${branch}`], { cwd: repo.root }) !== null) {
    branch = `${branch}-${stamp.time}`;
  }
  git.git(['checkout', '--quiet', '-b', branch], { cwd: repo.root });
  return branch;
}

/**
 * 專案脈絡文件還是空白模板時，第一次開一般任務先擋下來，引導 AI 找使用者對齊大方向。
 * 使用者明確表示不需要（--align=skip）就記下來，這份工作目錄之後不再擋。
 * @returns {object|null} 這次記下的決定
 */
function resolveAlign(repo, config, request) {
  if (request.isLab || !config.projectDoc) return null;
  if (projectDocState(repo.root, config.projectDoc) !== STATE_UNFILLED) return null;
  if (alignSkipped(repo)) return null;
  if (request.align !== ALIGN_SKIP) {
    const intro = guide.alignIntro(repo, config);
    throw new Blocked('start-doc-unfilled', {
      doc: config.projectDoc, description: request.description,
      playbook: intro.playbook, lead: intro.lead, opening: intro.opening.map(l => `  ${l}`).join('\n'),
    });
  }
  recordAlignSkipped(repo);
  return { at: nowIso(), topic: 'align', note: `${config.projectDoc} 還是空白模板，使用者表示不需要對齊、直接開工` };
}

const OVERVIEW_NOTES = {
  done: '已做過全局檢視（guardian playbook overview），重新開始計數',
  skip: '使用者表示這次不做全局檢視，重新開始計數',
  later: '使用者表示先做完這個任務，下一次開任務時再問全局檢視',
};

/**
 * 收尾的正式任務累積到設定的數量時，開下一個任務前先擋一次，要 AI 帶著原因去問使用者要不要做全局檢視。
 * 三種回答都走得下去：done 與 skip 重新計數，later 只放行這一次。
 * @returns {object|null} 這次記下的決定
 */
function resolveOverview(repo, config, request) {
  if (request.isLab) return null;
  const pending = overview.due(repo, config);
  if (!pending) return null;
  if (!request.overview) {
    throw new Blocked('start-overview-due', {
      count: pending.count, description: request.description,
      tasks: pending.tasks.map(t => `  - ${t}`).join('\n'),
      hot: pending.hot.length ? `其中被反覆修改的檔案：\n${pending.hot.map(h => `  - ${h}`).join('\n')}` : '',
    });
  }
  if (request.overview !== 'later') overview.reset(repo);
  return { at: nowIso(), topic: 'overview', note: OVERVIEW_NOTES[request.overview] };
}

function changeList(changes) {
  return [
    ...changes.modified.map(f => `修改 ${f}`),
    ...changes.added.map(f => `新增 ${f}`),
    ...changes.deleted.map(f => `刪除 ${f}`),
    ...changes.renamed.map(r => `改名 ${r.from} → ${r.to}`),
  ];
}

/**
 * 開始前就在工作區、還沒提交的變更。
 * 動到保護路徑的、SVN 專案的（多半是 svn update 帶進來的別人的修改）不能算進任務，先請使用者處理。
 * @returns {{lines: string[], scope: {modify: string[], add: string[], delete: string[]}}|null}
 */
function pendingChanges(repo, config, isLab) {
  const changes = git.diffTrees(repo, git.treeOf(repo, 'HEAD'), git.worktreeTree(repo));
  const lines = changeList(changes);
  if (!lines.length || isLab) return null;
  const scope = {
    modify: changes.modified,
    add: [...changes.added, ...changes.renamed.map(r => r.to)],
    delete: [...changes.deleted, ...changes.renamed.map(r => r.from)],
  };
  const bullet = items => items.map(l => `- ${l}`).join('\n');
  const protectedHits = [...scope.modify, ...scope.add, ...scope.delete].filter(f => matchesAny(f, config.protectedPaths));
  if (protectedHits.length) throw new Blocked('start-protected-pending', { detail: bullet(protectedHits) });
  if (config.vcs === 'svn') throw new Blocked('start-svn-pending', { detail: bullet(lines) });
  return { lines, scope };
}

function mergeScopes(a, b) {
  const merged = {};
  for (const kind of ['modify', 'add', 'delete']) merged[kind] = [...new Set([...(a[kind] || []), ...(b[kind] || [])])];
  // 同一個檔案只留一種：先前不存在的算新增
  merged.modify = merged.modify.filter(f => !merged.add.includes(f));
  return merged;
}

function parseRequest(flags, positional) {
  if (flags.align !== undefined && flags.align !== ALIGN_SKIP) throw new Error(`--align 只接受 ${ALIGN_SKIP}。\n${USAGE}`);
  if (flags.base !== undefined && !BASE_CHOICES.includes(flags.base)) {
    throw new Error(`--base 必須是 ${BASE_CHOICES.join(' 或 ')}`);
  }
  if (flags.overview !== undefined && !Object.keys(OVERVIEW_NOTES).includes(flags.overview)) {
    throw new Error(`--overview 只接受 ${Object.keys(OVERVIEW_NOTES).join('、')}。\n${USAGE}`);
  }
  const fromLab = flags['from-lab'];
  if (flags.lab && fromLab !== undefined) throw new Error(`--lab 與 --from-lab 不能同時使用。\n${USAGE}`);
  // 轉正時第一個參數是描述，其餘是要帶過來的路徑；其他情況所有參數合起來都是描述
  const description = (fromLab !== undefined ? positional[0] || '' : positional.join(' ')).trim();
  if (!description) throw new Error(`缺少任務描述。\n${USAGE}`);
  return {
    description,
    isLab: Boolean(flags.lab),
    fromLab,
    paths: fromLab !== undefined ? positional.slice(1) : [],
    base: flags.base,
    align: flags.align,
    overview: flags.overview,
  };
}

function printNext(lines) {
  console.log('  下一步：');
  lines.forEach((line, i) => console.log(`    ${i + 1}. ${line}`));
}

function runStart(cwd, { flags, positional }) {
  const request = parseRequest(flags, positional);
  const repo = requireRepo(cwd);
  const config = loadConfig(repo);
  const alignDecision = resolveAlign(repo, config, request);
  const overviewDecision = resolveOverview(repo, config, request);

  // 轉正：先決定來源與要帶的檔案（還沒動任何東西，出錯可以直接停）
  let seed = null;
  if (request.fromLab !== undefined) {
    const source = lab.resolveSource(repo, request.fromLab);
    const files = lab.selectFiles(repo, source, request.paths);
    if (!files.take.length && !files.remove.length) {
      throw new Error(request.paths.length ? '指定的路徑在這個實驗裡沒有任何變更。' : '這個實驗沒有任何變更可以帶過來。');
    }
    const all = lab.selectFiles(repo, source, []);
    const taken = new Set([...files.take, ...files.remove]);
    seed = { source, files, left: [...all.take, ...all.remove].filter(f => !taken.has(f)) };
    // 實驗就在這個目錄：先把它收掉，工作區回到實驗開始時的狀態，再開正式任務
    if (source.here) lab.leaveLab(repo, source.task, 'promoted');
  }

  const existing = readTask(repo);
  if (existing) {
    throw new Blocked(lab.isLab(existing) ? 'start-lab-exists' : 'start-task-exists', {
      description: existing.description, branch: existing.branch, startedAt: existing.startedAt,
    });
  }

  ensureHead(repo);
  // 起步階段填好的專案文件還沒提交：先替它們提交一筆，不要混進這個任務
  const docFiles = docs.pendingFiles(repo);
  const docsCommitted = docs.onlyDocs(docFiles, config);
  if (docsCommitted) docs.commitDocs(repo, docFiles);
  const pending = pendingChanges(repo, config, request.isLab);
  // guardian 建立的 worktree 是游離 HEAD（目標分支通常已在主目錄取出），要回到哪個分支記在 worktree 紀錄裡
  const worktreeInfo = worktrees.isLinked(repo) ? worktrees.readInfo(repo) : null;
  const startBranch = git.currentBranch(repo);
  const baseBranch = startBranch || (worktreeInfo && worktreeInfo.baseBranch) || null;
  let decisions = [];
  let upstream = null;
  // 實驗不合併，基於哪一版都無妨，不必為了上游打斷它
  if (baseBranch && !request.isLab) {
    ({ upstream, decisions } = resolveUpstream(repo, config, baseBranch, request.description, request.base));
  }

  const baseCommit = git.out(['rev-parse', 'HEAD'], { cwd: repo.root });
  const tag = baseBranch ? null : git.tryOut(['describe', '--tags', '--exact-match', 'HEAD'], { cwd: repo.root });
  const baseLabel = baseBranch
    ? `分支 ${baseBranch}（${baseCommit.slice(0, SHORT_SHA_LENGTH)}）`
    : `${tag ? `tag ${tag}` : 'commit'}（${baseCommit.slice(0, SHORT_SHA_LENGTH)}）`;
  // 基於分支就併回該分支；基於 tag 或舊 commit 沒有「回去的地方」；實驗永遠不合併
  const returnTo = request.isLab ? null : baseBranch;

  const now = new Date();
  const startedAt = now.toISOString();
  const stamp = localStamp(now);
  const slug = makeSlug(request.description);
  const id = `${stamp.date}-${stamp.time}-${slug}`;
  const branch = createBranch(repo, request.isLab ? 'lab' : 'guardian', slug, stamp);

  // baseline 快照凍結當下的工作區（含未提交的改動），用來復原（restore baseline、離開實驗時還原）
  const baseline = git.snapshotCommit(repo, `guardian baseline ${id}`);
  saveBaseline(repo, id, baseline.commit);

  const task = {
    id,
    kind: request.isLab ? lab.KIND_LAB : 'task',
    description: request.description,
    branch,
    startBranch,
    baseBranch,
    baseCommit,
    baseLabel,
    returnTo,
    upstream,
    baselineCommit: baseline.commit,
    baselineTree: baseline.tree,
    // 一般任務拿來比對範圍與差異的基準：開始時的 commit
    compareTree: git.treeOf(repo, baseCommit),
    svnRevision: config.vcs === 'svn' ? svnRevision(repo) : null,
    startedAt,
    scope: null,
    scopeLog: [],
    decisions,
    checks: [],
  };
  if (alignDecision) task.decisions.push(alignDecision);
  if (overviewDecision) task.decisions.push(overviewDecision);
  worktrees.touch(repo);

  if (request.isLab) {
    writeTask(repo, task);
    audit(repo, 'lab-start', { task: id, branch, base: baseLabel });
    console.log(`[guardian] 實驗開始：${request.description}`);
    console.log(`  分支：${branch}（不會被合併）　基於：${baseLabel}`);
    if (!daemon.running(repo)) console.log('  [提醒] 背景快照沒有在執行（不影響你繼續）。完成後請轉告使用者：可執行 guardian daemon start。');
    guide.print(guide.locate(repo, config), { showNow: false });
    return 0;
  }

  let declaration = renderDeclaration({
    TASK: request.description,
    BRANCH: branch,
    BASE: baseLabel,
    RETURN_TO: returnTo ? `併回 ${returnTo}` : '不合併，保留任務分支交給人',
    STARTED: startedAt,
  });
  let seeded = null;
  if (seed) {
    seeded = lab.applyFiles(repo, seed.source, seed.files, task.compareTree);
    declaration = rewriteScope(declaration, pending ? mergeScopes(pending.scope, seeded) : seeded, null);
    task.seededFrom = seed.source.task.id;
    task.seed = { commit: seed.source.commit, taken: [...seed.files.take, ...seed.files.remove], left: seed.left };
    task.decisions.push({
      at: nowIso(), topic: 'from-lab',
      note: `從實驗「${seed.source.task.description}」帶入 ${seed.files.take.length + seed.files.remove.length} 個檔案的變更`,
    });
  }
  if (pending) {
    if (!seed) declaration = rewriteScope(declaration, pending.scope, null);
    task.decisions.push({
      at: nowIso(), topic: 'pending-changes',
      note: `開始前工作區已有 ${pending.lines.length} 項未提交的變更，算進這個任務：${pending.lines.join('、')}`,
    });
  }
  writeTask(repo, task);
  writeText(repo.declarationPath, display(declaration));
  audit(repo, 'start', { task: id, branch, base: baseLabel, fromLab: task.seededFrom || null });

  console.log(`[guardian] 任務開始：${request.description}`);
  console.log(`  分支：${branch}`);
  console.log(`  基於：${baseLabel}　完成後：${returnTo ? `併回 ${returnTo}` : '保留任務分支交給人'}`);
  // 未提交的變更下面會完整列出，這裡不重複
  for (const d of decisions.filter(x => x.topic !== 'pending-changes')) console.log(`  紀錄：${d.note}`);
  if (!daemon.running(repo)) console.log('  [提醒] 背景快照沒有在執行（不影響你繼續）。完成後請轉告使用者：可執行 guardian daemon start。');
  if (docsCommitted) console.log(`  已先把專案文件的修改提交成一筆 commit（${docFiles.join('、')}），不算進這個任務。`);
  if (pending) {
    console.log(`  [注意] 開始前工作區已有 ${pending.lines.length} 項還沒提交的變更，已算進這個任務，並預填到宣告的範圍：`);
    for (const line of pending.lines) console.log(`    - ${line}`);
    console.log('  這些如果不是你剛才改的：現在停下來問使用者，要把它們算進這個任務，還是由使用者先自行處理。');
  }
  if (seeded) {
    const count = seeded.modify.length + seeded.add.length + seeded.delete.length;
    console.log(`  已從實驗帶入 ${count} 個檔案的變更，宣告的範圍已先填好：`);
    for (const file of task.seed.taken) console.log(`    - ${file}`);
    if (seed.left.length) {
      console.log(`  [注意] 實驗裡還有 ${seed.left.length} 個檔案的變更「沒有」帶過來：`);
      for (const file of seed.left) console.log(`    - ${file}`);
      console.log('  現在就對照使用者要留下的東西確認一次。少帶了不要憑記憶重寫，從實驗取回：');
      console.log(`    git restore --source=${seed.source.commit.slice(0, 12)} --worktree -- <路徑>，再把路徑補進 .guardian/current-task.md 的範圍`);
    }
    if (seed.source.task.baseCommit !== baseCommit) {
      console.log('  [注意] 實驗基於不同的版本；帶過來的檔案是整檔取用，請檢查有沒有蓋掉較新的修改。');
    }
    printNext([
      '打開 .guardian/current-task.md，確認範圍，補完「入口、驗證方式、不做什麼」',
      '把實驗時的寫法整理到可以進主線的程度',
      '執行 guardian check',
    ]);
    return 0;
  }
  for (const tip of guide.setupTips(repo, config)) console.log(`  [提醒] ${tip}`);
  guide.print(guide.locate(repo, config), { showNow: false });
  return 0;
}

module.exports = { runStart };
