'use strict';

/**
 * 各 IDE／工具怎麼讀到 AGENTS.md。
 * 原生讀專案根目錄 AGENTS.md 的不需要任何額外檔案；不讀的寫一個「指向檔」把它引進來。
 * 指向檔的對照沿用舊版 ai-guardian。
 *
 *   pointer.kind = 'file'：guardian 專用的小檔，不存在才建立
 *   pointer.kind = 'line'：使用者可能已有內容的檔案，只確保裡面有那一行
 */

const fs = require('fs');
const path = require('path');
const { writeText } = require('./util');

const REFERENCE_NOTE = '完整的專案規則與 guardian 流程見 [AGENTS.md](AGENTS.md)，請視同寫在這裡一樣遵守。';
const IMPORT_LINE = '@AGENTS.md';

const IDES = {
  kilo: {
    label: 'Kilo Code', skillDir: '.kilocode/skills/', pointer: null,
    // 探索程式碼時該用哪個 subagent 工具。Kilo 另有 agent_manager，那是開獨立 worktree 的較重任務用的，拿來探索會失敗
    explore: '用 task 工具、子代理類型選 explore；不要用 agent_manager',
  },
  claude: {
    label: 'Claude Code', skillDir: '.claude/skills/',
    // Claude Code 讀 CLAUDE.md，不讀 AGENTS.md；@ 開頭是它的匯入語法
    pointer: { kind: 'line', file: 'CLAUDE.md', line: IMPORT_LINE, position: 'top' },
  },
  codex: { label: 'Codex', skillDir: '.agents/skills/', pointer: null },
  cursor: {
    label: 'Cursor', skillDir: '.cursor/skills/',
    pointer: {
      kind: 'file', file: '.cursor/rules/guardian.mdc',
      content: ['---', 'description: "專案規則與 guardian 流程，見 AGENTS.md"', 'alwaysApply: true', '---', '', IMPORT_LINE, ''].join('\n'),
    },
  },
  windsurf: {
    label: 'Windsurf', skillDir: '.windsurf/skills/',
    pointer: { kind: 'line', file: '.windsurfrules', line: REFERENCE_NOTE, position: 'bottom' },
  },
  roo: {
    label: 'Roo Code', skillDir: '.roo/skills/',
    pointer: { kind: 'file', file: '.roo/rules/guardian.md', content: `${REFERENCE_NOTE}\n` },
  },
  antigravity: {
    label: 'Antigravity', skillDir: '.agents/skills/',
    pointer: { kind: 'file', file: '.agents/rules/guardian.md', content: `${REFERENCE_NOTE}\n` },
  },
  eli: {
    label: 'ELI', skillDir: '.ili/skills/',
    pointer: { kind: 'file', file: '.ili/rules/guardian.md', content: `${REFERENCE_NOTE}\n` },
  },
};

const IDE_KEYS = Object.keys(IDES);

/** 接受名稱或編號（1 起算），逗號或空白分隔。回傳 {keys, unknown}。 */
function parseSelection(input) {
  const keys = [];
  const unknown = [];
  for (const raw of String(input || '').split(/[\s,]+/).filter(Boolean)) {
    const token = raw.toLowerCase();
    const byNumber = /^\d+$/.test(token) ? IDE_KEYS[Number(token) - 1] : null;
    const key = byNumber || (IDES[token] ? token : null);
    if (key) keys.push(key);
    else unknown.push(raw);
  }
  return { keys: [...new Set(keys)], unknown };
}

/**
 * @returns {{file: string, action: 'created'|'updated'|'unchanged'}|null} 不需要指向檔時回傳 null
 */
function ensurePointer(root, key) {
  const { pointer } = IDES[key];
  if (!pointer) return null;
  const target = path.join(root, pointer.file);
  if (pointer.kind === 'file') {
    if (fs.existsSync(target)) return { file: pointer.file, action: 'unchanged' };
    writeText(target, pointer.content);
    return { file: pointer.file, action: 'created' };
  }
  if (!fs.existsSync(target)) {
    writeText(target, `${pointer.line}\n`);
    return { file: pointer.file, action: 'created' };
  }
  const content = fs.readFileSync(target, 'utf8');
  if (content.split(/\r?\n/).some(l => l.trim() === pointer.line)) return { file: pointer.file, action: 'unchanged' };
  const next = pointer.position === 'top'
    ? `${pointer.line}\n\n${content}`
    : `${content.replace(/\s*$/, '')}\n\n${pointer.line}\n`;
  writeText(target, next);
  return { file: pointer.file, action: 'updated' };
}

module.exports = { IDES, IDE_KEYS, parseSelection, ensurePointer };
