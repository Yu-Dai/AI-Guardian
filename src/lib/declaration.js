'use strict';

/** 任務宣告檔（.guardian/current-task.md）的產生、解析與範圍清單更新。 */

const fs = require('fs');
const path = require('path');
const { normalize } = require('./match');

const TEMPLATE_PATH = path.join(__dirname, '..', '..', 'templates', 'declaration.md');
const SCOPE_KINDS = ['modify', 'add', 'delete'];
const SCOPE_LABELS = { modify: '要修改', add: '要新增', delete: '要刪除' };
const TEXT_FIELDS = { entry: '入口', verify: '驗證方式', nonGoals: '不做什麼' };
const SUMMARY_FIELDS = { did: '做了什麼', why: '為什麼', leftover: '遺留問題', projectDoc: '專案文件是否需要更新' };

// 標題關鍵字 → 欄位。順序有意義：「範圍變更紀錄」要先於其他欄位判斷。
const HEADING_KEYS = [
  ['scopeLog', /範圍變更/],
  ['modify', /要修改/],
  ['add', /要新增/],
  ['delete', /要刪除/],
  ['entry', /入口/],
  ['verify', /驗證/],
  ['nonGoals', /不做/],
  ['did', /做了什麼/],
  ['why', /為什麼/],
  ['leftover', /遺留/],
  ['projectDoc', /專案文件/],
];
const HEADING_RE = /^#{2,3}\s+(.*)$/;
const NONE_RE = /^(無|沒有|none|n\/a|na)[。.]?$/i;
// 範本裡每個待填的位置各有一行不重複的佔位文字：AI 的編輯工具靠比對原文取代，空行或只有「-」會對不準
const PLACEHOLDER_RE = /^(?:[-*]\s*)?（待填[:：][^）]*）$/;
const LIST_ITEM_RE = /^[-*]\s*(?:\[[ xX]\]\s*)?(.*)$/;

function renderDeclaration(vars) {
  const template = fs.readFileSync(TEMPLATE_PATH, 'utf8');
  return template.replace(/\{\{(\w+)\}\}/g, (_, key) => (vars[key] === undefined ? '' : String(vars[key])));
}

function headingKey(title) {
  const hit = HEADING_KEYS.find(([, re]) => re.test(title));
  return hit ? hit[0] : null;
}

function splitSections(text) {
  const sections = {};
  let key = null;
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(HEADING_RE);
    if (m) {
      key = headingKey(m[1]);
      if (key) sections[key] = [];
    } else if (key) {
      sections[key].push(line);
    }
  }
  return sections;
}

/** 去掉說明用的引言（> 開頭）與空的清單符號，留下使用者真正寫的內容。 */
function meaningfulLines(lines) {
  return (lines || [])
    .map(l => l.trim())
    .filter(l => l && !l.startsWith('>') && !/^<!--.*-->$/.test(l) && !/^[-*_]$/.test(l) && !PLACEHOLDER_RE.test(l));
}

function parseList(lines) {
  const items = [];
  let explicitNone = false;
  for (const line of meaningfulLines(lines)) {
    const m = line.match(LIST_ITEM_RE);
    const raw = (m ? m[1] : line).replace(/`/g, '').trim();
    if (!raw || raw === '_') continue;
    if (NONE_RE.test(raw)) {
      explicitNone = true;
      continue;
    }
    // 允許在路徑後面加說明（「path — 原因」「path (原因)」），只取路徑
    const pathPart = raw.split(/\s+(?=[-—#(（:：])/)[0].trim();
    if (pathPart) items.push(normalize(pathPart));
  }
  return { items: [...new Set(items)], answered: items.length > 0 || explicitNone };
}

function parseDeclaration(text) {
  const sections = splitSections(text);
  const scope = {};
  const missing = [];
  for (const kind of SCOPE_KINDS) {
    const list = parseList(sections[kind]);
    scope[kind] = list.items;
    if (!list.answered) missing.push(`1. 範圍 → ${SCOPE_LABELS[kind]}`);
  }
  const texts = {};
  for (const [key, label] of Object.entries(TEXT_FIELDS)) {
    texts[key] = meaningfulLines(sections[key]).join('\n');
    if (!texts[key]) missing.push(label);
  }
  const summary = {};
  const summaryMissing = [];
  for (const [key, label] of Object.entries(SUMMARY_FIELDS)) {
    summary[key] = meaningfulLines(sections[key]).join('\n');
    if (!summary[key]) summaryMissing.push({ key, label });
  }
  return { scope, texts, missing, summary, summaryMissing };
}

function sameScope(a, b) {
  return SCOPE_KINDS.every(kind => {
    const x = [...(a[kind] || [])].sort();
    const y = [...(b[kind] || [])].sort();
    return x.length === y.length && x.every((v, i) => v === y[i]);
  });
}

function describeScopeDiff(locked, current) {
  const lines = [];
  for (const kind of SCOPE_KINDS) {
    const before = new Set(locked[kind] || []);
    const after = new Set(current[kind] || []);
    for (const p of after) if (!before.has(p)) lines.push(`${SCOPE_LABELS[kind]}：多了 ${p}`);
    for (const p of before) if (!after.has(p)) lines.push(`${SCOPE_LABELS[kind]}：少了 ${p}`);
  }
  return lines;
}

/** 找出某個標題底下內容的行號範圍 [start, end)。 */
function sectionRange(lines, key) {
  let start = -1;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(HEADING_RE);
    if (!m) continue;
    if (start !== -1) return [start, i];
    if (headingKey(m[1]) === key) start = i + 1;
  }
  return start === -1 ? null : [start, lines.length];
}

function replaceSection(lines, key, bodyLines) {
  const range = sectionRange(lines, key);
  if (!range) return lines;
  return [...lines.slice(0, range[0]), '', ...bodyLines, '', ...lines.slice(range[1])];
}

/** 依鎖定的範圍重寫宣告檔的三個清單，並在「範圍變更紀錄」附加一行。 */
function rewriteScope(text, scope, logLine) {
  let lines = text.split(/\r?\n/);
  for (const kind of SCOPE_KINDS) {
    const items = scope[kind] || [];
    lines = replaceSection(lines, kind, items.length ? items.map(p => `- ${p}`) : ['- 無']);
  }
  if (logLine) {
    const range = sectionRange(lines, 'scopeLog');
    if (range) {
      const body = lines.slice(range[0], range[1]).filter(l => l.trim());
      lines = replaceSection(lines, 'scopeLog', [...body, `- ${logLine}`]);
    }
  }
  return lines.join('\n');
}

module.exports = {
  SCOPE_KINDS,
  SCOPE_LABELS,
  renderDeclaration,
  parseDeclaration,
  sameScope,
  describeScopeDiff,
  rewriteScope,
};
