'use strict';

const fs = require('fs');
const { readJson, writeJson } = require('./util');
const { Blocked } = require('./messages');

const MODE_DEV = 'dev';
const MODE_SCRIPT = 'script';
const MODES = [MODE_DEV, MODE_SCRIPT];

const DEFAULTS = {
  version: 1,
  // dev：完整六關；script（腳本與分析）：只留快照、刪除保護、範圍比對，check 只跑前三關
  mode: MODE_DEV,
  vcs: 'git',
  // 本機落後上游時：ask（擋下請使用者決定）、latest、current
  upstreamStrategy: 'ask',
  // 收尾方式：merge（併回目標分支）、pr（保留分支，請人 push 開 PR）、keep（保留分支交給人）
  // requireApproval：併回主線前，AI 必須先向使用者展示結果並取得同意
  finish: { mode: 'merge', requireApproval: true },
  // install 時選的 IDE；它們的 skill 目錄會自動加入保護路徑
  ides: [],
  protectedPaths: [
    '.guardian/config.json',
    '.guardian/messages.md',
    '.guardian/checks/',
    '.guardian/playbooks/',
    '.guardian/tool/',
  ],
  build: { command: '', timeoutSec: 600 },
  // 每項：{ name, command, level: 'host' | 'manual', timeoutSec }
  // level=manual 是只能由人確認的項目：不執行、不擋，但會列在報告與日誌裡
  smoke: [],
  review: {
    enabled: false,
    // OpenAI 相容的 chat completions 完整網址
    endpoint: '',
    model: '',
    apiKeyEnv: 'GUARDIAN_LLM_API_KEY',
    timeoutSec: 120,
    maxDiffChars: 60000,
    // 這些類別會擋，其餘只警告
    blockCategories: ['patch', 'duplicate'],
  },
  // keepDays：超過這個天數、且不屬於進行中任務的快照會被清掉
  snapshot: { intervalSec: 300, keepDays: 30 },
  // 沒有任務也沒有未提交修改的 worktree，閒置超過 idleDays 天自動移除
  worktree: { idleDays: 7 },
  // 從實驗留下來重複使用的工具建議放這裡；進了主線就是一般檔案，沒有豁免
  lab: { dir: 'lab/' },
  // 專案脈絡文件：install 沒有就建立；AI 更新它不需要宣告範圍；finish 要求 AI 表態是否需要更新。設成空字串停用
  projectDoc: 'PROJECT.md',
  // 架構圖：給人看的 HTML，由 AI 照 arch-map playbook 產生與維護。status 會提醒缺少；設成空字串停用
  archMap: 'docs/architecture.html',
  // 隔離審查：finish 前由沒有參與開發的審查者（subagent 或新 session）檢查 smoke、Fallback、重複變數、雙來源與文件
  audit: { enabled: true },
  // Fallback 的全域開關。allowed=false（非正式階段）時，switches 列出的開關都必須是關的
  // 每項：{ file: '開關所在的檔案', on: '符合這個正規表示式的那一行表示開啟' }
  fallback: { allowed: false, switches: [] },
  // 靜態檢查會擋下新增的 .env、金鑰、憑證檔；確定不是機密的路徑由人列在 allow（樣式同宣告的範圍）
  secretFiles: { allow: [] },
  // 編輯鎖（預設開啟）：沒有進行中的任務時，把進版控的檔案設成唯讀，AI 沒先 start 就改檔會寫入失敗。
  // 要關掉：由人把 enabled 改成 false 後執行 guardian trust；AGENTS.md 裡的說明只在啟用時才有
  editLock: { enabled: true },
  // 進版控的檔案達到 minFiles 個時，start 會建議 AI 把程式碼探索交給 subagent，省下主對話的 context。設成 0 停用
  explore: { minFiles: 30 },
  // 專案脈絡文件空白時怎麼起步：專案自己的檔案達到 minFiles 個就當成既有專案（playbook onboard：先調查再提問），
  // 否則當成新專案（playbook align：先問使用者想做什麼）
  onboard: { minFiles: 5 },
  // 每收尾這麼多個正式任務，下一次開任務時先要 AI 問使用者：要不要整體看一次有沒有該整合的地方。設成 0 停用
  overview: { everyTasks: 15 },
  maxConsecutiveFailures: 3,
};

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/** 只補缺少的鍵，使用者改過的值一律保留。 */
function fillMissing(target, defaults) {
  const result = { ...target };
  for (const [key, value] of Object.entries(defaults)) {
    if (result[key] === undefined) {
      result[key] = JSON.parse(JSON.stringify(value));
    } else if (isPlainObject(value) && isPlainObject(result[key])) {
      result[key] = fillMissing(result[key], value);
    }
  }
  return result;
}

function loadConfig(repo, { optional = false } = {}) {
  const raw = readJson(repo.configPath);
  if (!raw) {
    if (optional) return null;
    throw new Blocked('not-installed');
  }
  return fillMissing(raw, DEFAULTS);
}

/** @returns {boolean} 是否有寫入（新建或補了缺少的鍵） */
function ensureConfig(repo, overrides = {}) {
  const existing = fs.existsSync(repo.configPath) ? readJson(repo.configPath) : null;
  const next = fillMissing(existing || overrides, DEFAULTS);
  if (existing && JSON.stringify(existing) === JSON.stringify(next)) return false;
  writeJson(repo.configPath, next);
  return true;
}

module.exports = { DEFAULTS, MODES, MODE_DEV, MODE_SCRIPT, loadConfig, ensureConfig };
