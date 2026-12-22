'use strict';

/**
 * smoke test 的清單有兩個來源：
 * - AI 隨任務維護的 .guardian/smoke.json（用 guardian smoke 新增、移除）。使用者多半看不懂也不想管，所以交給 AI。
 * - 人寫在 .guardian/config.json 的 smoke（受保護，只有人能改）。想鎖死某一條檢查的人放這裡。
 * check 的第 5 關兩邊都會執行。
 */

const path = require('path');
const { readJson, writeJson, toPosix } = require('./util');

const SMOKE_FILE = '.guardian/smoke.json';
const LEVEL_HOST = 'host';
const LEVEL_MANUAL = 'manual';

const filePath = repo => path.join(repo.root, SMOKE_FILE);

function normalize(item) {
  if (!item || typeof item !== 'object') return null;
  const command = String(item.command || '').trim();
  const name = String(item.name || '').trim() || command;
  if (!name) return null;
  if (item.level !== LEVEL_MANUAL && !command) return null;
  const out = { name, command, level: item.level === LEVEL_MANUAL ? LEVEL_MANUAL : LEVEL_HOST };
  if (item.timeoutSec) out.timeoutSec = item.timeoutSec;
  return out;
}

/** AI 維護的那一份。檔案壞掉時當成空的，不讓整個 check 因為它中斷。 */
function readOwn(repo) {
  const data = readJson(filePath(repo), []);
  return (Array.isArray(data) ? data : []).map(normalize).filter(Boolean);
}

function writeOwn(repo, items) {
  writeJson(filePath(repo), items);
}

/** @returns {Array<{name, command, level, timeoutSec?, source: 'config'|'own'}>} */
function all(repo, config) {
  const locked = ((config && config.smoke) || []).map(normalize).filter(Boolean).map(s => ({ ...s, source: 'config' }));
  return [...locked, ...readOwn(repo).map(s => ({ ...s, source: 'own' }))];
}

const hasAny = (repo, config) => all(repo, config).length > 0;

module.exports = { SMOKE_FILE: toPosix(SMOKE_FILE), LEVEL_MANUAL, readOwn, writeOwn, all, hasAny };
