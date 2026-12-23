'use strict';

/**
 * 控制台（guardian ui）背後的資料與寫入：專案現況、設定、playbook 與擋下訊息。
 * 寫入的都是保護檔案，效果等同人改完檔案再執行 guardian trust；是不是人在操作由 ui 指令把關，這裡不判斷。
 */

const smokeList = require('./smoke');
const overview = require('./overview');
const fs = require('fs');
const path = require('path');
const git = require('./git');
const guide = require('./guide');
const playbook = require('./playbook');
const messages = require('./messages');
const agents = require('./agents');
const editlock = require('./editlock');
const invoke = require('./invoke');
const { DEFAULTS, loadConfig } = require('./config');
const { IDES } = require('./ide');
const { readTask, audit, readAudit } = require('./state');
const { verifyManifest } = require('./protect');
const { projectDocState, STATE_OK } = require('./projectdoc');
const { readJson, writeJson, writeText } = require('./util');
const { acceptProtected } = require('../commands/human');

const LAUNCHER_FILE = 'guardian-ui.bat';
const LAUNCHER_TEXT = [
  '@echo off',
  'rem AI Guardian 控制台：顯示工作流程與目前位置，調整設定與 playbook。只在這台電腦上開啟。',
  'cd /d "%~dp0"',
  `node ${invoke.TOOL_DIR.replace(/\//g, '\\')}\\bin\\guardian.js ui`,
  'if errorlevel 1 pause',
  '',
].join('\r\n');

const SHELL_LAUNCHER_FILE = 'guardian-ui.sh';
const SHELL_LAUNCHER_TEXT = [
  '#!/bin/sh',
  '# AI Guardian 控制台：顯示工作流程與目前位置，調整設定與 playbook。只在這台電腦上開啟。',
  'cd "$(dirname "$0")" || exit 1',
  `exec node ${invoke.TOOL_DIR}/bin/guardian.js ui "$@"`,
  '',
].join('\n');
/** 根目錄的啟動檔：Windows 點兩下 .bat，macOS 與 Linux 執行 .sh。 */
const LAUNCHERS = [
  { file: LAUNCHER_FILE, text: LAUNCHER_TEXT, executable: false },
  { file: SHELL_LAUNCHER_FILE, text: SHELL_LAUNCHER_TEXT, executable: true },
];
const LAUNCHER_FILES = LAUNCHERS.map(l => l.file);
const EXECUTABLE_MODE = 0o755;

/** 迴圈上的七個階段，與 guide.locate 回傳的 stage 對應。 */
const LOOP_STEPS = ['brief', 'scope', 'work', 'check', 'audit', 'approve', 'finish'];
const STEP_OF_STAGE = {
  idle: 'brief', 'pending-no-task': 'brief', 'docs-pending': 'brief',
  declare: 'scope',
  work: 'work',
  check: 'check', commit: 'check',
  summary: 'audit', audit: 'audit', 'audit-waiting': 'audit',
  'await-approval': 'approve',
  finish: 'finish',
};
const STAGE_LAB = 'lab';
const SETUP_STAGES = ['align', 'onboard'];

const MAX_FILES_SETTING = 100000;
const MAX_TEXT_CHARS = 200000;
const SMOKE_TIMEOUT_SEC = 120;
const PLAYBOOK_RE = /^[a-z][a-z0-9-]*$/;

class Refused extends Error {}

/** @returns {string[]} 這次有寫入的啟動檔 */
function ensureLaunchers(root) {
  return LAUNCHERS.filter(({ file, text, executable }) => {
    const full = path.join(root, file);
    if (fs.existsSync(full) && fs.readFileSync(full, 'utf8') === text) return false;
    writeText(full, text);
    if (executable) fs.chmodSync(full, EXECUTABLE_MODE);
    return true;
  }).map(l => l.file);
}

/** 使用者不能從控制台拿掉的保護路徑：預設值、工具複本、所選 IDE 的 skill 目錄、啟動檔。 */
function lockedPaths(config) {
  return [...new Set([
    ...DEFAULTS.protectedPaths,
    `${invoke.TOOL_DIR}/`,
    ...LAUNCHER_FILES,
    ...(config.ides || []).filter(k => IDES[k]).map(k => IDES[k].skillDir),
  ])];
}

/** guide 的 finish 階段在需要同意時，下一件事是向使用者展示，所以算在「展示與同意」。 */
function stepOf(stage, config) {
  if (stage === 'finish' && config.finish && config.finish.requireApproval) return 'approve';
  return STEP_OF_STAGE[stage] || null;
}

function setupItems(repo, config) {
  const docFilled = Boolean(config.projectDoc) && projectDocState(repo.root, config.projectDoc) === STATE_OK;
  return [
    { id: 'align', done: docFilled },
    { id: 'verify', done: smokeList.hasAny(repo, config) },
    { id: 'arch', done: Boolean(config.archMap) && fs.existsSync(path.join(repo.root, config.archMap)) },
    { id: 'doc', done: docFilled },
  ];
}

function taskSummary(task) {
  if (!task) return null;
  const checks = task.checks || [];
  const last = checks[checks.length - 1] || null;
  const scope = task.scope || null;
  return {
    kind: task.kind || 'task',
    description: task.description,
    branch: task.branch,
    startedAt: task.startedAt,
    scope: scope ? { modify: (scope.modify || []).length, add: (scope.add || []).length, delete: (scope.delete || []).length } : null,
    checks: checks.length,
    lastCheck: last ? { passed: Boolean(last.passed), at: last.at || null, failedRule: last.failedRule || null } : null,
  };
}

/** 寫入類操作現在能不能做；不能時回傳原因（給人看的一句話）。 */
function writeBlocker(repo, config) {
  if (readTask(repo)) return '有進行中的任務或實驗。設定與 playbook 屬於保護檔案，任務結束後才能修改，否則會被算成這個任務的改動。';
  const issues = verifyManifest(repo, config);
  if (issues.length) {
    return `保護檔案有還沒確認的改動（${issues.map(i => i.file).join('、')}）。先在終端機處理：確認是你改的就執行 guardian trust，不是就執行 guardian restore protected。`;
  }
  return null;
}

function settingsOf(repo, config) {
  const locked = lockedPaths(config);
  return {
    editLock: Boolean(config.editLock && config.editLock.enabled),
    exploreMinFiles: config.explore.minFiles,
    onboardMinFiles: config.onboard.minFiles,
    overviewEvery: overview.every(config),
    overviewCount: overview.read(repo).tasks.length,
    smoke: (config.smoke || []).filter(s => s.level !== 'manual').map(s => ({ name: s.name || '', command: s.command || '' })),
    smokeManual: (config.smoke || []).filter(s => s.level === 'manual').map(s => s.name || s.command || ''),
    protectedPaths: config.protectedPaths.map(p => ({ path: p, locked: locked.includes(p) })),
    ides: (config.ides || []).map(k => (IDES[k] ? IDES[k].label : k)),
    projectDoc: config.projectDoc,
    archMap: config.archMap,
  };
}

function readState(repo) {
  const config = loadConfig(repo);
  const task = readTask(repo);
  const located = guide.locate(repo, config);
  const setup = setupItems(repo, config);
  return {
    project: path.basename(repo.root),
    branch: git.currentBranch(repo) || null,
    stage: located.stage,
    step: stepOf(located.stage, config),
    inLab: located.stage === STAGE_LAB,
    inSetup: SETUP_STAGES.includes(located.stage),
    loopSteps: LOOP_STEPS,
    guide: { now: located.now, details: located.details || [], next: located.next, notes: located.notes },
    task: taskSummary(task),
    setup,
    tips: guide.setupTips(repo, config),
    ownFiles: guide.ownFileCount(repo, config),
    hasReport: fs.existsSync(repo.reportPath),
    settings: settingsOf(repo, config),
    writeBlocker: writeBlocker(repo, config),
  };
}

function serializeMessage(msg) {
  return messages.FIELDS.filter(f => msg[f] !== undefined).map(f => `${f}: ${msg[f]}`).join('\n');
}

function readPrompts(repo) {
  const playbooks = playbook.names().map(name => {
    const current = playbook.load(repo.root, name);
    const builtin = playbook.load(null, name);
    return {
      kind: 'playbook', id: name, title: playbook.titleOf(builtin.text) || name,
      text: current.text, defaultText: builtin.text, overridden: current.overridden,
      path: `.guardian/playbooks/${name}.md`, editable: true,
    };
  });
  const builtin = messages.parse(fs.readFileSync(messages.BUILTIN_PATH, 'utf8'));
  const overridePath = path.join(repo.root, messages.OVERRIDE_RELATIVE);
  const overrides = fs.existsSync(overridePath) ? messages.parse(fs.readFileSync(overridePath, 'utf8')) : {};
  const blocked = Object.keys(builtin).map(id => ({
    kind: 'message', id, title: builtin[id].title || id, group: builtin[id].group, when: builtin[id].when,
    text: serializeMessage(overrides[id] || builtin[id]), defaultText: serializeMessage(builtin[id]),
    overridden: Boolean(overrides[id]), path: '.guardian/messages.md', editable: true,
  }));
  const block = agents.readBlock(repo.root);
  const fixed = block === null ? [] : [{
    kind: 'agents', id: 'agents', title: 'AGENTS.md 的流程說明',
    text: block, defaultText: block, overridden: false, path: agents.AGENTS_FILE, editable: false,
  }];
  return { playbooks, messages: blocked, fixed };
}

/** 寫入之後的共同收尾：以現在的內容為準、提交、記稽核。 */
function accept(repo, what) {
  const config = loadConfig(repo);
  const issues = verifyManifest(repo, config);
  const committed = acceptProtected(repo, config, issues, { via: 'ui', what });
  editlock.reconcile(repo, config, { force: true });
  return { committed };
}

function guardWrite(repo) {
  const blocker = writeBlocker(repo, loadConfig(repo));
  if (blocker) throw new Refused(blocker);
}

function requireText(text) {
  if (typeof text !== 'string' || !text.trim()) throw new Refused('內容不能是空的。要回到預設內容請用「還原成預設」。');
  if (text.length > MAX_TEXT_CHARS) throw new Refused('內容太長。');
  return text.replace(/\r\n/g, '\n');
}

function savePlaybook(repo, name, text) {
  if (!PLAYBOOK_RE.test(String(name)) || !playbook.names().includes(name)) throw new Refused(`沒有名為「${name}」的 playbook。`);
  guardWrite(repo);
  const file = path.join(repo.root, '.guardian', 'playbooks', `${name}.md`);
  if (text === null) {
    fs.rmSync(file, { force: true });
  } else {
    const body = requireText(text);
    // 和預設一樣就不留覆寫檔，之後工具升級才會跟著拿到新的預設內容
    if (body.trimEnd() === playbook.load(null, name).text.replace(/\r\n/g, '\n').trimEnd()) fs.rmSync(file, { force: true });
    else writeText(file, body.endsWith('\n') ? body : `${body}\n`);
  }
  return accept(repo, `playbook ${name}`);
}

function saveMessage(repo, id, text) {
  const builtin = messages.parse(fs.readFileSync(messages.BUILTIN_PATH, 'utf8'));
  if (!builtin[id]) throw new Refused(`沒有代號為「${id}」的訊息。`);
  guardWrite(repo);
  const file = path.join(repo.root, messages.OVERRIDE_RELATIVE);
  const overrides = fs.existsSync(file) ? messages.parse(fs.readFileSync(file, 'utf8')) : {};
  if (text === null) {
    delete overrides[id];
  } else {
    const parsed = messages.parse(`=== ${id} ===\n${requireText(text)}`)[id];
    const missing = messages.FIELDS.filter(f => builtin[id][f] !== undefined && !parsed[f]);
    if (missing.length) throw new Refused(`少了這些段落：${missing.join('、')}。每一段要以「段落名稱: 」開頭，獨立一行。`);
    if (serializeMessage(parsed) === serializeMessage(builtin[id])) delete overrides[id];
    else overrides[id] = parsed;
  }
  const ids = Object.keys(overrides);
  if (!ids.length) fs.rmSync(file, { force: true });
  else writeText(file, `${ids.map(k => `=== ${k} ===\n${serializeMessage(overrides[k])}`).join('\n\n')}\n`);
  return accept(repo, `message ${id}`);
}

function wholeNumber(value, label) {
  if (!Number.isInteger(value) || value < 0 || value > MAX_FILES_SETTING) throw new Refused(`「${label}」要填 0 以上的整數。`);
  return value;
}

function cleanPath(value) {
  const p = String(value || '').trim().replace(/\\/g, '/').replace(/^\.\//, '');
  if (!p || p.startsWith('/') || /^[A-Za-z]:/.test(p) || p.split('/').includes('..')) {
    throw new Refused(`「${value}」不是專案內的相對路徑。`);
  }
  return p;
}

/** @param {object} patch 只處理控制台開放的欄位，其餘設定原封不動 */
function saveSettings(repo, patch) {
  guardWrite(repo);
  if (!patch || typeof patch !== 'object') throw new Refused('沒有收到設定內容。');
  const raw = readJson(repo.configPath);
  const config = loadConfig(repo);
  if (patch.editLock !== undefined) {
    if (typeof patch.editLock !== 'boolean') throw new Refused('編輯鎖只能是開或關。');
    raw.editLock = { ...(raw.editLock || {}), enabled: patch.editLock };
  }
  if (patch.exploreMinFiles !== undefined) raw.explore = { ...(raw.explore || {}), minFiles: wholeNumber(patch.exploreMinFiles, '子代理探索的門檻') };
  if (patch.overviewEvery !== undefined) raw.overview = { ...(raw.overview || {}), everyTasks: wholeNumber(patch.overviewEvery, '全局檢視的間隔') };
  if (patch.onboardMinFiles !== undefined) raw.onboard = { ...(raw.onboard || {}), minFiles: wholeNumber(patch.onboardMinFiles, '既有專案的門檻') };
  if (patch.smoke !== undefined) {
    if (!Array.isArray(patch.smoke)) throw new Refused('smoke test 的格式不對。');
    const previous = config.smoke || [];
    const host = patch.smoke.map((item, i) => {
      const command = String((item && item.command) || '').trim();
      if (!command) throw new Refused(`第 ${i + 1} 條 smoke test 沒有填指令。`);
      const old = previous.find(s => s.level !== 'manual' && s.command === command);
      return { name: String((item && item.name) || '').trim() || `smoke ${i + 1}`, command, level: 'host', timeoutSec: old ? old.timeoutSec : SMOKE_TIMEOUT_SEC };
    });
    raw.smoke = [...host, ...previous.filter(s => s.level === 'manual')];
  }
  if (patch.protectedPaths !== undefined) {
    if (!Array.isArray(patch.protectedPaths)) throw new Refused('保護路徑的格式不對。');
    // 已經在設定裡、由 guardian 管理的路徑一律保留；控制台只能增減使用者自己加的
    const keep = config.protectedPaths.filter(p => lockedPaths(config).includes(p));
    raw.protectedPaths = [...new Set([...keep, ...patch.protectedPaths.map(cleanPath)])];
  }
  writeJson(repo.configPath, raw);
  return accept(repo, 'settings');
}

const UNLOCK_AUDIT = 'ui-unlock';

function recordUnlock(repo) {
  audit(repo, UNLOCK_AUDIT);
}

const UNLOCK_HISTORY = 3;

/** @returns {string[]} 最近幾次在控制台解鎖修改的時間，新的在前。不是使用者自己按的，從這裡看得出來 */
function unlockHistory(repo) {
  return readAudit(repo).filter(e => e.type === UNLOCK_AUDIT).slice(-UNLOCK_HISTORY).reverse().map(e => e.at);
}

module.exports = {
  recordUnlock, unlockHistory,
  LAUNCHER_FILES, LOOP_STEPS, Refused,
  ensureLaunchers, lockedPaths, readState, readPrompts, savePlaybook, saveMessage, saveSettings,
};
