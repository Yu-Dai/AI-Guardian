'use strict';

/** check 報告（.guardian/report.md）：人和 AI 讀同一份。 */

const { SCOPE_KINDS, SCOPE_LABELS } = require('./declaration');
const { writeText, nowIso } = require('./util');
const { display } = require('./invoke');

const STATUS_LABELS = { pass: '通過', fail: '沒過', skip: '略過', pending: '未執行' };

function bullet(items, empty = '（無）') {
  return items.length ? items.map(i => `- ${i}`).join('\n') : empty;
}

function changeLines(changes) {
  return [
    ...changes.added.map(f => `新增 ${f}`),
    ...changes.modified.map(f => `修改 ${f}`),
    ...changes.deleted.map(f => `刪除 ${f}`),
    ...changes.renamed.map(r => `改名 ${r.from} → ${r.to}`),
  ];
}

/**
 * @param {object} data
 *   task, mode, tree, changes, results: [{id, title, status, notes, failure?}], passed, failureText?, stamp?
 */
function writeCheckReport(repo, data) {
  const { task, results } = data;
  const lines = [
    '# guardian check 報告',
    '',
    `- 時間：${nowIso()}`,
    `- 任務：${task ? `${task.description}（${task.branch}）` : '（無任務，以目前的 diff 為範圍）'}`,
    `- 模式：${data.mode}`,
    `- 結果：**${data.passed ? '全部通過' : '沒過'}**`,
    `- 內容 hash：\`${data.tree}\`${data.passed ? '（已發戳記）' : ''}`,
    '',
    '## 各關結果',
    '',
    '| 關卡 | 結果 |',
    '| --- | --- |',
    ...results.map((r, i) => `| ${i + 1}. ${r.title} | ${STATUS_LABELS[r.status]} |`),
    '',
  ];

  for (const r of results) {
    if (!r.notes || !r.notes.length) continue;
    lines.push(`### ${r.title}`, '', bullet(r.notes), '');
  }

  if (data.failureText) {
    lines.push('## 沒過的原因', '', '```', data.failureText, '```', '');
  }

  lines.push('## 實際變更', '', bullet(changeLines(data.changes), '（沒有變更）'), '');

  if (task && task.scope) {
    lines.push('## 宣告的範圍', '');
    for (const kind of SCOPE_KINDS) {
      lines.push(`**${SCOPE_LABELS[kind]}**`, '', bullet(task.scope[kind]), '');
    }
    lines.push('## 範圍修改紀錄', '');
    lines.push(bullet(task.scopeLog.map(e => `${e.at}　${SCOPE_LABELS[e.kind]} +${e.paths.join('、')}　理由：${e.reason}`)), '');
  }

  if (data.passed) {
    lines.push('## 下一步', '', '```', 'git add -A', 'git commit -m "<訊息>"', '```', '');
    lines.push('check 之後只要再動過任何檔案，戳記就會失效，必須重跑 guardian check。', '');
  }

  writeText(repo.reportPath, display(lines.join('\n')));
}

function writeConflictReport(repo, { action, files, diff }) {
  const lines = [
    '# guardian 合併衝突報告',
    '',
    `- 時間：${nowIso()}`,
    `- 動作：${action}`,
    '- 合併已取消，工作目錄已回到合併前的狀態。請由人處理，不要讓 AI 解衝突。',
    '',
    '## 衝突檔案',
    '',
    bullet(files),
    '',
    '## 雙方改動',
    '',
    '```diff',
    diff.trimEnd(),
    '```',
    '',
  ];
  writeText(repo.reportPath, display(lines.join('\n')));
}

module.exports = { writeCheckReport, writeConflictReport, changeLines };
