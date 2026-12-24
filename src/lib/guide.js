'use strict';

/**
 * 依專案「現在的實際狀態」算出：現在在哪一步、下一步做什麼。
 * status 與各指令的結尾共用這一份判斷，AI 不論從哪裡回來、中間有沒有照順序，看到的下一步都對得上現況。
 * 這裡只讀取狀態，不改任何東西。
 */

const { hasAny: hasAnySmoke } = require('./smoke');
const fs = require('fs');
const path = require('path');
const git = require('./git');
const lab = require('./lab');
const review = require('./audit');
const { MODE_DEV } = require('./config');
const { readTask, findStamp } = require('./state');
const { parseDeclaration } = require('./declaration');
const { changeLines } = require('./report');
const { projectDocState, alignSkipped, STATE_UNFILLED } = require('./projectdoc');
const { alignOpening } = require('./playbook');
const { toPosix } = require('./util');
const { IDES } = require('./ide');
const docs = require('./docs');
const { matchesAny } = require('./match');

const MAX_LISTED = 12;

function listed(lines) {
  if (lines.length <= MAX_LISTED) return lines;
  return [...lines.slice(0, MAX_LISTED), `…另外還有 ${lines.length - MAX_LISTED} 項`];
}

/** 專案起步時該有、但工具無法強制的東西：缺了只提醒。 */
function setupTips(repo, config) {
  const tips = [];
  if (config.projectDoc && projectDocState(repo.root, config.projectDoc) === STATE_UNFILLED && alignSkipped(repo)) {
    tips.push(`${config.projectDoc} 還是空白模板（使用者表示先不填）。之後要補：guardian playbook align`);
  }
  if (config.mode === MODE_DEV && !hasAnySmoke(repo, config)) {
    tips.push('還沒有任何 smoke test（check 不會真的執行程式）。做任務時想一下適不適合加一條：guardian smoke add "<名稱>" "<指令>"；不知道怎麼驗就看 guardian playbook debug-system');
  }
  if (config.archMap && !fs.existsSync(path.join(repo.root, config.archMap))) {
    tips.push(`還沒有架構圖（${config.archMap}）。手上的任務做完後向使用者提議補上：guardian playbook arch-map`);
  }
  return tips;
}

/**
 * 專案長大之後，探索程式碼會吃掉主對話大量的 context。達到門檻時建議交給 subagent，只把結論帶回來。
 * @returns {string[]} 不需要時回傳空陣列
 */
/**
 * 專案自己的檔案：不算工具複本、設定，也不算 guardian 建立的文件。
 * 根目錄下以「.」開頭的資料夾（.claude/、.kilocode/、.agents/ 等）是各種工具放設定與 skill 的地方，一律不算：
 * 不然只是把 skill 裝進幾個 IDE 的資料夾，空專案就會被當成有幾百個檔案的既有專案。
 */
function ownFiles(repo, config) {
  const skip = [...config.protectedPaths, 'AGENTS.md', 'CLAUDE.md', '.gitignore', config.projectDoc, config.archMap].filter(Boolean);
  return git.git(['ls-files', '-z'], { cwd: repo.root }).split('\0')
    .filter(f => f && !(f.startsWith('.') && f.includes('/')) && !matchesAny(f, skip));
}

/**
 * 專案脈絡文件還是空白時該怎麼起步。install、第一次 start 的擋下訊息與 status 共用。
 * @returns {{playbook: string, lead: string, opening: string[]}}
 */
function alignIntro(repo, config) {
  const count = ownFiles(repo, config).length;
  const min = config.onboard ? config.onboard.minFiles : 0;
  if (min && count >= min) {
    return {
      playbook: 'onboard',
      lead: `這個專案已經有 ${count} 個檔案，是既有專案：不要先請使用者描述想開發什麼，先自己弄清楚現況。開頭這樣做：`,
      opening: [
        '只看頂層目錄與說明文件，分清楚哪些是專案本體、哪些是參考資料（別人的專案、規格文件、範例）。分不出來就問使用者一句。',
        '調查專案本體（檔案多就交給 subagent），再向使用者報告你的理解，請他糾正。',
        '之後才問程式碼看不出來的事：目標、專案階段、環境、不能動的地方。',
      ],
    };
  }
  return { playbook: 'align', lead: '第一步是向使用者提問：', opening: alignOpening(repo.root) };
}

function exploreSteps(repo, config) {
  const min = config.explore ? config.explore.minFiles : 0;
  if (!min) return [];
  // 只算專案自己的檔案：工具複本、設定與 IDE 的 skill 目錄不算
  const count = ownFiles(repo, config).length;
  if (count < min) return [];
  const hasMap = config.archMap && fs.existsSync(path.join(repo.root, config.archMap));
  const tools = (config.ides || []).filter(k => IDES[k] && IDES[k].explore).map(k => `${IDES[k].label}：${IDES[k].explore}`);
  return [
    `這個專案有 ${count} 個檔案。${hasMap ? '架構圖上找不到的部分，' : ''}不要在這個對話裡大量讀檔，把探索交給 subagent，只把結論帶回來${tools.length ? `（${tools.join('；')}）` : ''}。`,
    '     交代它回報：相關檔案的路徑、入口函式、誰呼叫誰、要注意的既有做法。不要它貼整段程式碼。',
    '     你的工具沒有 subagent 時：用搜尋找到位置後只讀需要的片段，不要整檔讀。',
  ];
}

function docsToRead(repo, config) {
  if (!config.projectDoc || projectDocState(repo.root, config.projectDoc) === STATE_UNFILLED) return null;
  const hasMap = config.archMap && fs.existsSync(path.join(repo.root, config.archMap));
  return `讀 ${config.projectDoc}${hasMap ? ` 與 ${config.archMap}` : ''}`;
}

/** 交給隔離審查者的做法；audit 指令與 status 都用這一段。 */
function auditHandoff(repo) {
  const briefFile = toPosix(path.relative(repo.root, repo.auditBriefPath));
  const resultFile = toPosix(path.relative(repo.root, repo.auditResultPath));
  return {
    next: [
      '開一個隔離的審查者（subagent、子任務；它必須能讀寫這個專案目錄）。交給它的指示只有下面這一句，不要加任何說明或你的看法：',
      `     讀 ${briefFile}，照裡面的指示完成審查。`,
      '你的工具沒有 subagent 時：請使用者開一個新的 session，貼上同一句話。',
      '審查者回報完成後，執行 guardian finish。',
    ],
    notes: [
      `不要自己填 ${resultFile}：審查的價值在於審查者沒看過你的推理過程。`,
      '審查之後只要再改任何進版控的檔案，這份結果就失效，要重跑 guardian audit。',
    ],
  };
}

function noTask(repo, config) {
  // 沒有任務卻已經改了檔案，比什麼都急：先講這件事。接著的 start 仍會引導去對齊
  const pending = git.hasHead(repo) ? changeLines(git.diffTrees(repo, git.treeOf(repo, 'HEAD'), git.worktreeTree(repo))) : [];
  const docFiles = docs.pendingFiles(repo);
  const docsOnly = docs.onlyDocs(docFiles, config);
  const unfilled = config.projectDoc && projectDocState(repo.root, config.projectDoc) === STATE_UNFILLED && !alignSkipped(repo);
  // 只動到專案文件：文件填完了就提交（不需要開任務）；還沒填完就繼續起步的流程
  if (docsOnly && !unfilled) {
    return {
      stage: 'docs-pending',
      now: '專案文件有還沒提交的修改（專案文件不需要開任務就能提交）：',
      details: listed(pending),
      next: [
        `和使用者確認內容沒問題後提交：git add ${docFiles.join(' ')} && git commit -m "更新專案文件"`,
        '提交後等使用者交代要做的事。修改其他檔案之前，先執行 guardian start "<任務描述>"。',
      ],
      notes: [],
    };
  }
  if (pending.length && !docsOnly) {
    return {
      stage: 'pending-no-task',
      now: `沒有進行中的任務，卻有 ${pending.length} 項還沒提交的變更：`,
      details: listed(pending),
      next: [
        '現在就執行 guardian start "<用一句話描述這些變更要完成的事>"。這些變更會算進任務、預填到宣告的範圍，不會遺失。',
        '這些如果不是你改的：先停下來問使用者要怎麼處理。',
      ],
      notes: ['沒有任務的內容無法 commit，也沒有經過任何檢查。'],
    };
  }
  if (config.projectDoc && projectDocState(repo.root, config.projectDoc) === STATE_UNFILLED && !alignSkipped(repo)) {
    const intro = alignIntro(repo, config);
    return {
      stage: intro.playbook,
      now: `${config.projectDoc} 還是空白模板：專案的大方向還沒有和使用者對齊。`,
      next: [
        `執行 guardian playbook ${intro.playbook}，照內容做。${intro.lead}`,
        ...intro.opening.map(l => `     ${l}`),
        `對談完、填好 ${config.projectDoc} 之後，再用 guardian start "<任務描述>" 開始動工。`,
      ],
      notes: ['使用者自己明確表示不需要對齊時（例如這是既有專案，只是要加功能），才用 guardian start "<任務描述>" --align=skip。'],
    };
  }
  return {
    stage: 'idle',
    now: '沒有進行中的任務，工作區是乾淨的。',
    next: ['等使用者交代要做的事。修改任何檔案之前，先執行 guardian start "<任務描述>"；想先試做再決定，用 guardian start --lab "<描述>"。'],
    notes: [],
  };
}

function labTask(repo, config, task) {
  const changes = listed(changeLines(git.diffTrees(repo, task.baselineTree, git.worktreeTree(repo))));
  return {
    stage: 'lab',
    now: `實驗中：${task.description}（分支 ${task.branch}，不會被合併）。和實驗開始時相比的變更：`,
    details: changes.length ? changes : ['（還沒有任何變更）'],
    next: [
      '照 guardian playbook lab 的步驟做實驗（不用宣告、不用 check，可以隨時 commit）。',
      ...exploreSteps(repo, config),
      '打算留下來的修改直接改在正式位置的檔案上（例如 src/ 裡原本的檔案），不要另存一份副本到實驗目錄：轉正時是照檔案路徑帶過來的，副本帶不回正式位置。',
      '做到可以展示就停下來，把結果與變更清單（guardian status 會列出）給使用者看。不要在實驗分支上繼續把正式功能做完。',
      '由使用者決定，不要自己選：',
      '     丟掉：guardian finish --discard',
      '     整個轉成正式任務：guardian start "<任務描述>" --from-lab',
      '     只留幾個檔案：guardian start "<任務描述>" --from-lab <路徑...>（沒列出的路徑不會帶過來）',
    ],
    notes: [],
  };
}

function readDeclaration(repo) {
  if (!fs.existsSync(repo.declarationPath)) return null;
  return parseDeclaration(fs.readFileSync(repo.declarationPath, 'utf8'));
}

function afterCommit(repo, config, task, parsed, headTree) {
  const summaryMissing = parsed.summaryMissing.filter(m => config.projectDoc || m.key !== 'projectDoc');
  if (summaryMissing.length) {
    return {
      stage: 'summary',
      now: '修改已通過 check 並提交。完成摘要還沒填：',
      details: summaryMissing.map(m => m.label),
      next: [
        '在 .guardian/current-task.md 填「完成摘要」（這個檔案不進版控，填它不用重跑 check）。每個小節有一行「（待填：…）」，一次只取代那一行。',
        config.mode === MODE_DEV && config.audit.enabled ? '填完執行 guardian audit。' : '填完執行 guardian finish。',
      ],
      notes: [],
    };
  }
  if (config.mode === MODE_DEV && config.audit.enabled) {
    const result = review.readResult(repo);
    if (!result || result.tree !== headTree) {
      return {
        stage: 'audit',
        now: result ? '隔離審查之後內容又改過，原本的審查結果已經失效。' : '修改已提交、完成摘要已填，還沒有做隔離審查。',
        next: ['執行 guardian audit，照它印出的步驟把審查交給隔離的審查者。'],
        notes: [],
      };
    }
    if (result.incomplete.length) {
      const handoff = auditHandoff(repo);
      return {
        stage: 'audit-waiting',
        now: '審查交接檔已經產生，審查結果還沒填完：',
        details: result.incomplete.map(i => `${i.id}（${i.title}）`),
        next: handoff.next,
        notes: handoff.notes,
      };
    }
  }
  if (task.approvalAskedTree === headTree) {
    return {
      stage: 'await-approval',
      now: 'guardian 已經要求你向使用者展示結果，正在等使用者回答。',
      next: [
        '還沒問就現在問：把改了什麼、怎麼試、審查結果給使用者看，問他是否同意。',
        '使用者回答同意之後才執行 guardian finish --approved；要求修改就照改，重跑 check、commit、audit。',
      ],
      notes: ['在使用者回答之前不要執行 guardian finish --approved。'],
    };
  }
  return {
    stage: 'finish',
    now: '修改已提交，收尾前的準備都完成了。',
    next: [config.finish.requireApproval
      ? '執行 guardian finish（第一次不要帶 --approved）。它會告訴你要向使用者展示什麼。'
      : '執行 guardian finish。'],
    notes: [],
  };
}

/** 轉正時沒帶過來的實驗檔案：提醒一次範圍，避免漏拿之後才發現。 */
function leftBehindNotes(task) {
  const left = (task.seed && task.seed.left) || [];
  if (!left.length) return [];
  return [`實驗裡還有 ${left.length} 個檔案的變更沒有帶過來（${listed(left).join('、')}）。需要的話不要憑記憶重寫，從實驗取回：git restore --source=${task.seed.commit.slice(0, 12)} --worktree -- <路徑>，再把路徑補進宣告的範圍（範圍鎖定後用 guardian scope）。`];
}

function regularTask(repo, config, task) {
  const parsed = readDeclaration(repo);
  if (!parsed || parsed.missing.length) {
    const read = docsToRead(repo, config);
    return {
      stage: 'declare',
      now: `任務進行中：${task.description}。任務宣告還沒填完${parsed ? '：' : '（找不到 .guardian/current-task.md）。'}`,
      details: parsed ? parsed.missing : [],
      next: [
        ...(read ? [read] : []),
        ...exploreSteps(repo, config),
        '打開 .guardian/current-task.md，填完「範圍、入口、驗證方式、不做什麼」。每個要填的位置有一行「（待填：…）」，一次只取代那一行',
        '只改宣告範圍內的檔案',
        '改完執行 guardian check',
      ],
      notes: leftBehindNotes(task),
    };
  }

  const tree = git.worktreeTree(repo);
  const headTree = git.treeOf(repo, 'HEAD');
  const dirty = git.statusLines(repo).length > 0;
  const stamped = Boolean(findStamp(repo, tree));
  const lastCheck = (task.checks || []).slice(-1)[0];

  if (tree === task.compareTree) {
    return {
      stage: 'work',
      now: `任務進行中：${task.description}。宣告已填，還沒有任何修改。`,
      next: ['開始修改，只改宣告範圍內的檔案。範圍不夠時：guardian scope <modify|add|delete> <路徑...> --reason="<理由>"', '改完執行 guardian check'],
      notes: [],
    };
  }
  if (!stamped) {
    const failed = lastCheck && !lastCheck.passed && lastCheck.tree === tree;
    return {
      stage: 'check',
      now: failed
        ? `任務進行中：${task.description}。目前的內容上次 check 沒過（${lastCheck.failedRule}），詳見 .guardian/report.md。`
        : `任務進行中：${task.description}。目前的內容還沒有通過 check${lastCheck ? '（上次 check 之後又改過）' : ''}。`,
      next: [failed ? '照 .guardian/report.md 的「下一步」修正，再執行 guardian check' : '改完就執行 guardian check'],
      notes: [],
    };
  }
  if (dirty) {
    const audited = config.mode === MODE_DEV && config.audit.enabled;
    return {
      stage: 'commit',
      now: '目前的內容已通過 check，還沒有提交。',
      next: [
        'git add -A && git commit -m "<訊息>"（之後再動任何檔案都要重跑 check）',
        audited
          ? 'commit 之後：在 .guardian/current-task.md 填「完成摘要」，再執行 guardian audit（產生交接檔，交給隔離的審查者）'
          : 'commit 之後：填完成摘要，執行 guardian finish',
      ],
      notes: [],
    };
  }
  return afterCommit(repo, config, task, parsed, headTree);
}

/**
 * @returns {{stage: string, now: string, details?: string[], next: string[], notes: string[]}}
 */
function locate(repo, config) {
  const task = readTask(repo);
  if (!task) return noTask(repo, config);
  if (lab.isLab(task)) return labTask(repo, config, task);
  return regularTask(repo, config, task);
}

/** 印成各指令共用的樣子。 */
function print(guide, { showNow = true } = {}) {
  if (showNow) {
    console.log(`  現在：${guide.now}`);
    for (const line of guide.details || []) console.log(`    - ${line}`);
  }
  console.log('  下一步：');
  let n = 0;
  for (const line of guide.next) {
    // 以空白開頭的是上一步的補充（要照抄的句子、選項），不另外編號
    if (line.startsWith(' ')) console.log(`    ${line}`);
    else console.log(`    ${++n}. ${line}`);
  }
  for (const note of guide.notes) console.log(`  [提醒] ${note}`);
}

/** 專案自己的檔案數（控制台用來顯示離各個門檻還有多遠）。 */
function ownFileCount(repo, config) {
  return ownFiles(repo, config).length;
}

module.exports = { locate, print, auditHandoff, setupTips, alignIntro, ownFileCount };
