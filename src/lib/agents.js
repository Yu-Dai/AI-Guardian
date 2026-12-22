'use strict';

/**
 * AGENTS.md 是規則的唯一本體。guardian 只維護其中一段有標記的區塊（流程約定），
 * 檔案裡其他內容屬於團隊：不覆蓋、不搬移，AI 也可以照常編輯。
 */

const fs = require('fs');
const path = require('path');
const { writeText } = require('./util');
const { toProjectForm } = require('./invoke');
const { IDES } = require('./ide');

const AGENTS_FILE = 'AGENTS.md';
const BLOCK_BEGIN = '<!-- guardian:begin（這一段由 guardian install 維護，請勿手改） -->';
const BLOCK_END = '<!-- guardian:end -->';
const BEGIN_RE = /<!-- guardian:begin[^>]*-->/;
const TEMPLATE_PATH = path.join(__dirname, '..', '..', 'templates', 'agents-block.md');

// 範本裡 <!-- if:名稱 --> … <!-- endif --> 之間的段落，只在對應的選用功能啟用時才寫進區塊
const OPTIONAL_RE = /\n?<!-- if:(\w+) -->\n([\s\S]*?)<!-- endif -->\n?/g;

function enabledFeatures(config) {
  return { editLock: Boolean(config && config.editLock && config.editLock.enabled) };
}

/** 所選 IDE 裡該用哪個 subagent 工具探索（定義在 ide.js）；沒有對應寫法就不寫。 */
function exploreTools(config) {
  const tools = ((config && config.ides) || []).filter(k => IDES[k] && IDES[k].explore).map(k => `${IDES[k].label}：${IDES[k].explore}`);
  return tools.length ? `（${tools.join('；')}）` : '';
}

function renderBlock(config) {
  const features = enabledFeatures(config);
  const template = fs.readFileSync(TEMPLATE_PATH, 'utf8').replace(/\r\n/g, '\n')
    .replace(OPTIONAL_RE, (_, name, text) => (features[name] ? `\n${text}` : '\n'))
    .replace('{{exploreTools}}', exploreTools(config));
  // 區塊是寫給「把專案拉下來的人的 AI」看的：指令一律用專案內那一份工具的寫法
  const body = toProjectForm(template.trim());
  return `${BLOCK_BEGIN}\n${body}\n${BLOCK_END}`;
}

/** @returns {{start: number, end: number, text: string}|null} */
function findBlock(content) {
  const begin = content.match(BEGIN_RE);
  if (!begin) return null;
  const endIndex = content.indexOf(BLOCK_END, begin.index);
  if (endIndex === -1) return null;
  const end = endIndex + BLOCK_END.length;
  return { start: begin.index, end, text: content.slice(begin.index, end) };
}

function readBlock(root) {
  const file = path.join(root, AGENTS_FILE);
  if (!fs.existsSync(file)) return null;
  const block = findBlock(fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n'));
  return block ? block.text : null;
}

/**
 * 確保 AGENTS.md 裡有最新的 guardian 區塊：沒有檔案就建立、沒有區塊就附加、區塊不同就換掉。
 * @param {object} [config] 專案設定：決定選用功能的段落要不要寫進去
 * @returns {'created'|'appended'|'updated'|'unchanged'}
 */
function ensureBlock(root, config) {
  const file = path.join(root, AGENTS_FILE);
  const block = renderBlock(config);
  if (!fs.existsSync(file)) {
    writeText(file, `# AGENTS.md\n\n${block}\n`);
    return 'created';
  }
  const content = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const existing = findBlock(content);
  if (!existing) {
    writeText(file, `${content.replace(/\s*$/, '')}\n\n${block}\n`);
    return 'appended';
  }
  if (existing.text === block) return 'unchanged';
  writeText(file, content.slice(0, existing.start) + block + content.slice(existing.end));
  return 'updated';
}

module.exports = { AGENTS_FILE, readBlock, ensureBlock };
