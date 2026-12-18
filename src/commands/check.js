'use strict';

/**
 * check：本機 CI。由便宜到貴依序跑，前一關沒過就停；全過才發戳記。
 * 不依賴 start：沒有任務時直接拿「HEAD 與工作區的差異」當變更範圍。
 */

const git = require('../lib/git');
const { requireRepo } = require('../lib/repo');
const { loadConfig, MODE_SCRIPT } = require('../lib/config');
const { render } = require('../lib/messages');
const { readTask, writeTask, addStamp, audit, recordFailure, clearFailures } = require('../lib/state');
const { writeCheckReport, changeLines } = require('../lib/report');
const { takeSnapshot } = require('../lib/snapshot');
const { nowIso, toPosix } = require('../lib/util');
const { STATUS_FAIL, fail } = require('../gates/result');

const ALL_GATES = [
  require('../gates/declaration'),
  require('../gates/scope'),
  require('../gates/static'),
  require('../gates/build'),
  require('../gates/smoke'),
  require('../gates/review'),
];
// 腳本與分析模式只跑前三關
const SCRIPT_MODE_GATE_COUNT = 3;
const MAX_CHECK_HISTORY = 50;
const TREE_CHANGED_GATE = { id: 'tree-stable', title: '檢查期間內容未變' };

async function runGates(ctx, gates) {
  const results = [];
  for (const gate of gates) {
    const outcome = await gate.run(ctx);
    results.push({ id: gate.id, title: gate.title, ...outcome });
    if (outcome.status === STATUS_FAIL) break;
  }
  return results;
}

async function runCheck(cwd) {
  const repo = requireRepo(cwd);
  const config = loadConfig(repo);
  const task = readTask(repo);

  if (task && task.kind === 'lab') {
    console.log('[guardian] 這是實驗任務，不需要 check，可以直接 commit。要讓內容進主線請用 guardian start "<任務描述>" --from-lab 轉正。');
    return 0;
  }

  // 先留一份快照：就算接下來的編譯或測試把檔案弄壞，也回得來
  takeSnapshot(repo, { label: 'before-check' });

  const tree = git.worktreeTree(repo);
  let baseTree;
  if (task) baseTree = task.baselineTree;
  else baseTree = git.hasHead(repo) ? git.treeOf(repo, 'HEAD') : git.emptyTree(repo);
  const changes = git.diffTrees(repo, baseTree, tree);
  const ctx = { repo, config, task, tree, baseTree, changes };

  const gates = config.mode === MODE_SCRIPT ? ALL_GATES.slice(0, SCRIPT_MODE_GATE_COUNT) : ALL_GATES;
  const results = await runGates(ctx, gates);

  let failed = results.find(r => r.status === STATUS_FAIL) || null;
  if (!failed) {
    // 戳記代表「通過檢查的那一份內容」；編譯產物沒被忽略或途中有人改檔，戳記就不成立
    const treeAfter = git.worktreeTree(repo);
    if (treeAfter !== tree) {
      const drift = changeLines(git.diffTrees(repo, tree, treeAfter)).map(l => `- ${l}`).join('\n');
      failed = { ...TREE_CHANGED_GATE, ...fail('tree-changed', 'tree-changed', { detail: drift }) };
      results.push(failed);
    }
  }

  let failureText = null;
  if (failed) {
    const count = recordFailure(repo, failed.ruleId);
    const stop = count >= config.maxConsecutiveFailures;
    failureText = render(failed.messageId, { ...failed.vars, count }, { root: repo.root, stop });
    if (stop) audit(repo, 'stop-and-report', { task: task && task.id, rule: failed.ruleId, count });
  } else {
    clearFailures(repo);
    addStamp(repo, { tree, task: task ? task.id : null, mode: config.mode, gates: results.map(r => `${r.id}:${r.status}`) });
  }

  if (task) {
    const latest = readTask(repo) || task;
    latest.checks = [...(latest.checks || []), {
      at: nowIso(),
      passed: !failed,
      tree,
      failedRule: failed ? failed.ruleId : null,
      gates: results.map(r => ({ id: r.id, status: r.status, notes: r.notes || [] })),
    }].slice(-MAX_CHECK_HISTORY);
    writeTask(repo, latest);
  }

  writeCheckReport(repo, {
    task: readTask(repo), mode: config.mode, tree, changes, results, passed: !failed, failureText,
  });

  const reportHint = `報告：${toPosix(repo.reportPath)}`;
  if (failed) {
    console.error(failureText);
    console.error(`\n${reportHint}`);
    return 1;
  }

  console.log('[guardian] check 全部通過，已發戳記。');
  results.forEach((r, i) => {
    const label = { pass: '通過', skip: '略過' }[r.status];
    console.log(`  ${i + 1}. ${r.title}：${label}${r.status === 'skip' && r.notes[0] ? `（${r.notes[0]}）` : ''}`);
  });
  console.log(`  ${reportHint}`);
  if (config.mode === MODE_SCRIPT) {
    console.log('  下一步：需要保存結果就 git add -A && git commit，完成後 guardian finish。');
  } else if (task) {
    console.log('  下一步：git add -A && git commit -m "<訊息>"（之後再動任何檔案都要重跑 check）');
    console.log(config.audit.enabled
      ? '  commit 之後：在 .guardian/current-task.md 填「完成摘要」，再執行 guardian audit（產生交接檔，交給隔離的審查者）'
      : '  commit 之後：填完成摘要，執行 guardian finish');
  } else {
    console.log('  提醒：目前沒有任務，commit 仍會被擋。要讓 AI 提交請先 guardian start。');
  }
  return 0;
}

module.exports = { runCheck };
