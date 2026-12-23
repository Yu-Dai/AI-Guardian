'use strict';

/**
 * 失敗訊息固定四段：哪裡沒過、為什麼有這條、下一步、禁止的捷徑。
 * 內容全部放在 templates/messages.md，專案可用 .guardian/messages.md 逐則覆寫，調整引導不用改程式。
 */

const fs = require('fs');
const path = require('path');

const BUILTIN_PATH = path.join(__dirname, '..', '..', 'templates', 'messages.md');
const OVERRIDE_RELATIVE = path.join('.guardian', 'messages.md');
const FIELDS = ['title', 'what', 'why', 'next', 'forbidden'];
// 只給人看的說明（控制台用）：這一則屬於哪個時機、什麼情況下出現。不會送給 AI
const META_FIELDS = ['group', 'when'];
const GROUPS = ['start', 'check', 'commit', 'finish', 'any'];
const PARSED_FIELDS = [...FIELDS, ...META_FIELDS];
const STOP_ID = 'stop';

class Blocked extends Error {
  constructor(messageId, vars = {}) {
    super(messageId);
    this.name = 'Blocked';
    this.messageId = messageId;
    this.vars = vars;
  }
}

function parse(text) {
  const messages = {};
  let current = null;
  let field = null;
  for (const line of text.split(/\r?\n/)) {
    const header = line.match(/^===\s*([\w-]+)\s*===\s*$/);
    if (header) {
      current = {};
      messages[header[1]] = current;
      field = null;
      continue;
    }
    if (!current) continue;
    const kv = line.match(/^(\w+):\s?(.*)$/);
    if (kv && PARSED_FIELDS.includes(kv[1])) {
      field = kv[1];
      current[field] = kv[2];
    } else if (field) {
      current[field] += '\n' + line;
    }
  }
  for (const msg of Object.values(messages)) {
    for (const key of Object.keys(msg)) msg[key] = msg[key].trim();
  }
  return messages;
}

function load(root) {
  const messages = parse(fs.readFileSync(BUILTIN_PATH, 'utf8'));
  if (root) {
    const overridePath = path.join(root, OVERRIDE_RELATIVE);
    if (fs.existsSync(overridePath)) {
      Object.assign(messages, parse(fs.readFileSync(overridePath, 'utf8')));
    }
  }
  return messages;
}

function fill(text, vars) {
  return (text || '').replace(/\{\{(\w+)\}\}/g, (_, key) => (vars[key] === undefined ? '' : String(vars[key])));
}

function indent(text) {
  return text.split('\n').map(l => '  ' + l).join('\n');
}

/**
 * @param {string} id 訊息代號
 * @param {object} vars 範本變數
 * @param {{root?: string, stop?: boolean}} opts stop=true 表示同一條規則已連續失敗到上限，下一步改成「停手回報」
 */
function render(id, vars = {}, opts = {}) {
  const messages = load(opts.root);
  const msg = messages[id];
  if (!msg) return `[guardian 擋下] ${id}\n${JSON.stringify(vars)}`;
  const next = opts.stop && messages[STOP_ID] ? messages[STOP_ID].next : msg.next;
  const sections = [
    `[guardian 擋下] ${fill(msg.title, vars)}`,
    `■ 哪裡沒過\n${indent(fill(msg.what, vars))}`,
    `■ 為什麼有這條\n${indent(fill(msg.why, vars))}`,
    `■ 下一步\n${indent(fill(next, vars))}`,
    `■ 禁止的捷徑\n${indent(fill(msg.forbidden, vars))}`,
  ];
  return sections.join('\n');
}

module.exports = { Blocked, render, parse, load, FIELDS, GROUPS, BUILTIN_PATH, OVERRIDE_RELATIVE };
