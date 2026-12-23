'use strict';

/**
 * 全局檢視的提醒：功能一個一個加上去，沒有人回頭整體看過該不該整合。
 * 每收尾 everyTasks 個正式任務，下一次開任務時先擋一次，要 AI 帶著原因與這段期間做了什麼去問使用者。
 * 紀錄放在這份工作目錄的狀態裡（.git 內，不進版控）：換一台電腦會從零算起，只會晚一點提醒，不會出錯。
 */

const path = require('path');
const { readJson, writeJson, nowIso } = require('./util');
const { matchesAny } = require('./match');

// 同一個檔案被這麼多個任務改過，就在提問裡點名：它最可能需要整理
const HOT_MIN_TASKS = 3;
const HOT_MAX_LISTED = 5;
const MAX_TASKS_LISTED = 20;

const recordPath = repo => path.join(repo.stateDir, 'overview.json');

/** @returns {{tasks: Array<{id, description, at, files: string[]}>}} 上次檢視（或跳過）之後收尾的正式任務 */
function read(repo) {
  const data = readJson(recordPath(repo), null);
  return { tasks: data && Array.isArray(data.tasks) ? data.tasks : [] };
}

/** 收尾時記一筆。專案文件與 guardian 自己的檔案不算：它們每個任務都會動。 */
function record(repo, config, { id, description, files }) {
  const skip = ['.guardian/', config.projectDoc, config.archMap].filter(Boolean);
  const state = read(repo);
  state.tasks.push({ id, description, at: nowIso(), files: [...new Set(files)].filter(f => !matchesAny(f, skip)) });
  writeJson(recordPath(repo), state);
}

function reset(repo) {
  writeJson(recordPath(repo), { tasks: [], resetAt: nowIso() });
}

function every(config) {
  return (config.overview && config.overview.everyTasks) || 0;
}

/** @returns {null|{count, tasks: string[], hot: string[]}} 該提醒了就回傳提問要帶的資料 */
function due(repo, config) {
  const threshold = every(config);
  if (!threshold) return null;
  const { tasks } = read(repo);
  if (tasks.length < threshold) return null;
  const touched = new Map();
  for (const t of tasks) for (const f of t.files || []) touched.set(f, (touched.get(f) || 0) + 1);
  const hot = [...touched].filter(([, n]) => n >= HOT_MIN_TASKS).sort((a, b) => b[1] - a[1]).slice(0, HOT_MAX_LISTED)
    .map(([file, n]) => `${file}（${n} 個任務都改到）`);
  const listed = tasks.slice(-MAX_TASKS_LISTED).map(t => t.description);
  if (tasks.length > MAX_TASKS_LISTED) listed.unshift(`（更早的 ${tasks.length - MAX_TASKS_LISTED} 個略）`);
  return { count: tasks.length, tasks: listed, hot };
}

module.exports = { read, record, reset, due, every };
