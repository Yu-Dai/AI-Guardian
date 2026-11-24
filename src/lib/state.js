'use strict';

/** 任務狀態、戳記、稽核紀錄、失敗計數。全部放在 .git 內，不會出現在任何 diff 裡。 */

const path = require('path');
const { readJson, writeJson, appendJsonl, readJsonl, nowIso, removeIfExists } = require('./util');

const taskPath = repo => path.join(repo.stateDir, 'task.json');
const failuresPath = repo => path.join(repo.stateDir, 'failures.json');
const stampsPath = repo => path.join(repo.sharedDir, 'stamps.jsonl');
const auditPath = repo => path.join(repo.sharedDir, 'audit.jsonl');
const archiveDir = repo => path.join(repo.sharedDir, 'archive');

function readTask(repo) {
  return readJson(taskPath(repo));
}

function writeTask(repo, task) {
  writeJson(taskPath(repo), task);
}

function archiveTask(repo, task) {
  writeJson(path.join(archiveDir(repo), `${task.id}.json`), task);
  removeIfExists(taskPath(repo));
  removeIfExists(failuresPath(repo));
}

function addStamp(repo, stamp) {
  appendJsonl(stampsPath(repo), { at: nowIso(), ...stamp });
}

function readStamps(repo) {
  return readJsonl(stampsPath(repo));
}

function findStamp(repo, tree) {
  return readStamps(repo).reverse().find(s => s.tree === tree) || null;
}

function audit(repo, type, data = {}) {
  appendJsonl(auditPath(repo), { at: nowIso(), type, ...data });
}

function readAudit(repo) {
  return readJsonl(auditPath(repo));
}

/** 回傳「同一條規則連續失敗」的次數（含這一次）。換了一條規則就重新計數。 */
function recordFailure(repo, ruleId) {
  const prev = readJson(failuresPath(repo), { ruleId: null, count: 0 });
  const count = prev.ruleId === ruleId ? prev.count + 1 : 1;
  writeJson(failuresPath(repo), { ruleId, count });
  return count;
}

function clearFailures(repo) {
  removeIfExists(failuresPath(repo));
}

module.exports = {
  readTask,
  writeTask,
  archiveTask,
  addStamp,
  readStamps,
  findStamp,
  audit,
  readAudit,
  recordFailure,
  clearFailures,
};
