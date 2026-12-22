'use strict';

/**
 * 隔離審查：由沒有參與開發的審查者（subagent 或新 session）檢查六個項目。
 * 交接檔由 guardian 產生，不由開發的 AI 轉述，審查者才不會帶著開發者的結論進場。
 * 結果檔綁定「被審查的那一份內容」的 tree hash：審查後再改任何一行，結果就失效。
 * 這裡的「審查」不是 state.js 的稽核紀錄（audit.jsonl），兩者無關。
 */

const smokeList = require('./smoke');
const fs = require('fs');
const path = require('path');
const playbook = require('./playbook');
const { toPosix } = require('./util');

const PLAYBOOK_NAME = 'audit';
const VERDICT_PASS = '通過';
const VERDICT_PROBLEM = '有問題';
const VERDICT_UNKNOWN = '無法判斷';
const VERDICTS = [VERDICT_PASS, VERDICT_PROBLEM, VERDICT_UNKNOWN];
// 代號要和 templates/playbooks/audit.md 的六個檢查項一致
const ITEMS = [
  { id: 'smoke', title: 'Smoke Test 有沒有過時' },
  { id: 'fallback', title: 'Fallback 有沒有確實關閉' },
  { id: 'duplicate-vars', title: '類似用途的多個變數' },
  { id: 'dual-source', title: '雙來源' },
  { id: 'project-doc', title: '專案脈絡文件有沒有過時' },
  { id: 'handoff', title: '只憑文件能不能接手' },
];
const SECTION_RE = /^##\s+([\w-]+)(.*)$/;
// 有的審查者會把結論直接寫在標題後面（「## smoke — 通過」）而不是「結論：」那一行
const HEADING_VERDICT_RE = new RegExp(`[—\\-:：]\\s*(${VERDICTS.join('|')})\\s*$`);
const TREE_RE = /^tree[:：]\s*([0-9a-f]{40,64})\s*$/m;
const VERDICT_RE = /^結論[:：]\s*(.*)$/;
const EVIDENCE_RE = /^證據[:：]\s*(.*)$/;

const relative = (repo, file) => toPosix(path.relative(repo.root, file));

function renderResultSkeleton(tree) {
  const lines = [
    '# 審查結果',
    '',
    `tree: ${tree}`,
    '',
    `> 由審查者填寫。每一項只填「結論」與「證據」，結論只能是：${VERDICTS.join('、')}。不要改標題與上面那一行。`,
    '',
  ];
  for (const item of ITEMS) {
    lines.push(`## ${item.id} — ${item.title}`, '', '結論：', '證據：', '');
  }
  return lines.join('\n');
}

function renderBrief({ repo, config, task, tree, declaration, changeList, base }) {
  const guide = playbook.load(repo.root, PLAYBOOK_NAME).text.trimEnd();
  const smoke = smokeList.all(repo, config).map(s => `- ${s.name || s.command}：\`${s.command || '（人工確認）'}\`${s.level === 'manual' ? '（人工確認，不會自動執行）' : ''}`);
  const switches = ((config.fallback && config.fallback.switches) || []).map(s => `- ${s.file}：符合 \`${s.on}\` 表示開啟`);
  return [
    '# 審查交接檔',
    '',
    '> 由 guardian 產生。你需要的資料都在這份檔案與它指到的檔案裡；除此之外沒有人會給你其他說明。',
    '',
    guide,
    '',
    '---',
    '',
    '## 這次要審查的內容',
    '',
    `- 任務：${task.description}`,
    `- 被審查內容的 tree：${tree}`,
    `- 看變更：\`git diff ${base}..HEAD\``,
    `- 結果寫到：\`${relative(repo, repo.auditResultPath)}\`（格式已經備好）`,
    `- 專案脈絡文件：${config.projectDoc ? `\`${config.projectDoc}\`` : '（這個專案沒有啟用）'}`,
    `- 架構圖：${config.archMap ? `\`${config.archMap}\`` : '（這個專案沒有啟用）'}`,
    `- 設定檔：\`${relative(repo, repo.configPath)}\``,
    '',
    '### 變更的檔案',
    '',
    changeList.length ? changeList.map(l => `- ${l}`).join('\n') : '（沒有變更）',
    '',
    '### 登記的 smoke test（check 會執行）',
    '',
    smoke.length ? smoke.join('\n') : '（空的）',
    '',
    '### 設定檔登記的 Fallback 開關',
    '',
    `- 目前階段是否允許開啟（fallback.allowed）：${config.fallback && config.fallback.allowed ? '是' : '否'}`,
    switches.length ? switches.join('\n') : '- （沒有登記任何開關）',
    '',
    '### 任務宣告（開發的 AI 填寫，只當線索，不當事實）',
    '',
    declaration.trim(),
    '',
  ].join('\n');
}

/** 寬鬆解析：容許粗體、清單符號與多行證據，弱模型寫得不夠工整也讀得懂。 */
function parseResult(text) {
  const treeMatch = text.match(TREE_RE);
  const found = {};
  let current = null;
  let field = null;
  for (const raw of text.split(/\r?\n/)) {
    const section = raw.match(SECTION_RE);
    if (section) {
      const inHeading = section[2].replace(/\*\*/g, '').match(HEADING_VERDICT_RE);
      current = { verdict: inHeading ? inHeading[1] : '', evidence: '' };
      found[section[1]] = current;
      field = null;
      continue;
    }
    if (!current) continue;
    const line = raw.replace(/\*\*/g, '').replace(/^\s*[-*]\s+/, '').trim();
    if (line.startsWith('>')) continue;
    const verdict = line.match(VERDICT_RE);
    const evidence = line.match(EVIDENCE_RE);
    if (verdict) {
      current.verdict = verdict[1].trim().replace(/[。.]$/, '');
      field = null;
    } else if (evidence) {
      current.evidence = evidence[1].trim();
      field = 'evidence';
    } else if (field === 'evidence' && line) {
      current.evidence += (current.evidence ? '\n' : '') + line;
    }
  }
  const items = ITEMS.map(item => ({ ...item, ...(found[item.id] || { verdict: '', evidence: '' }) }));
  const incomplete = items.filter(i => !VERDICTS.includes(i.verdict) || !i.evidence);
  return {
    tree: treeMatch ? treeMatch[1] : null,
    items,
    incomplete,
    // 「無法判斷」也要人看：那代表有一項沒被確認
    flagged: items.filter(i => i.verdict === VERDICT_PROBLEM || i.verdict === VERDICT_UNKNOWN),
  };
}

/** @returns {ReturnType<typeof parseResult> | null} 沒有結果檔時回傳 null */
function readResult(repo) {
  if (!fs.existsSync(repo.auditResultPath)) return null;
  return parseResult(fs.readFileSync(repo.auditResultPath, 'utf8'));
}

function describeItems(items) {
  return items.map(i => `- ${i.id}（${i.title}）：${i.verdict || '未填結論'}${i.evidence ? `\n  證據：${i.evidence.replace(/\n/g, '\n  ')}` : '\n  證據：未填'}`).join('\n');
}

module.exports = { ITEMS, VERDICTS, renderResultSkeleton, renderBrief, parseResult, readResult, describeItems };
