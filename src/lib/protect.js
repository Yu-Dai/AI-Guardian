'use strict';

/**
 * 保護內容的 hash 清單：安裝時記錄，之後用來發現「規則或 skill 被改動」。
 * 保護的對象有兩種：
 *   - 保護路徑底下的檔案（設定檔、所選 IDE 的 skill 目錄…），整個檔案算一筆。
 *   - AGENTS.md 裡 guardian 維護的那一段，只算那一段；檔案其餘部分可以自由編輯。
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const git = require('./git');
const agents = require('./agents');
const { matchesAny } = require('./match');
const { readJson, writeJson, sha256 } = require('./util');

const BLOCK_KEY = `${agents.AGENTS_FILE}（guardian 區塊）`;

const manifestPath = repo => path.join(repo.sharedDir, 'protected.json');

function hashFile(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

/** 目前存在於工作區、且屬於保護路徑的檔案（含未追蹤，扣除被忽略的）。 */
function listProtectedFiles(repo, config) {
  const output = git.git(['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: repo.root });
  const files = output.split('\0').filter(Boolean);
  return files.filter(f => matchesAny(f, config.protectedPaths) && fs.existsSync(path.join(repo.root, f)));
}

function currentHashes(repo, config) {
  const hashes = {};
  for (const file of listProtectedFiles(repo, config)) {
    hashes[file] = hashFile(path.join(repo.root, file));
  }
  const block = agents.readBlock(repo.root);
  if (block !== null) hashes[BLOCK_KEY] = sha256(block);
  return hashes;
}

function hasManifest(repo) {
  return fs.existsSync(manifestPath(repo));
}

/**
 * @param {{overwrite?: boolean, refresh?: string[]}} opts
 *   overwrite=false 只補上清單裡還沒有的項目（重複安裝不覆蓋既有紀錄）；
 *   refresh 列出的項目一律以目前內容為準（guardian 自己剛改過的東西）；以 / 結尾的是整個目錄。
 */
function recordManifest(repo, config, { overwrite = false, refresh = [] } = {}) {
  const existing = readJson(manifestPath(repo), {});
  const current = currentHashes(repo, config);
  const next = overwrite ? current : { ...current, ...existing };
  for (const key of refresh) {
    if (key.endsWith('/')) {
      // 整個目錄以目前內容為準：升級後不存在的檔案也從紀錄拿掉
      for (const k of Object.keys(next)) if (k.startsWith(key)) delete next[k];
      for (const [k, hash] of Object.entries(current)) if (k.startsWith(key)) next[k] = hash;
    } else if (current[key] !== undefined) {
      next[key] = current[key];
    }
  }
  writeJson(manifestPath(repo), next);
  return next;
}

/** @returns {Array<{file: string, problem: 'modified'|'missing'|'untrusted'}>} */
function verifyManifest(repo, config) {
  const recorded = readJson(manifestPath(repo), {});
  const current = currentHashes(repo, config);
  const issues = [];
  for (const [file, hash] of Object.entries(recorded)) {
    // 檔案還在、只是被移出版控或被 .gitignore 排除：和「檔案不見了」是兩回事，處理方式也不同
    if (current[file] === undefined) issues.push({ file, problem: file !== BLOCK_KEY && fs.existsSync(path.join(repo.root, file)) ? 'hidden' : 'missing' });
    else if (current[file] !== hash) issues.push({ file, problem: 'modified' });
  }
  for (const file of Object.keys(current)) {
    if (recorded[file] === undefined) issues.push({ file, problem: 'untrusted' });
  }
  return issues;
}

/** 紀錄裡的項目對應到實際要提交的檔案路徑。 */
function fileOf(key) {
  return key === BLOCK_KEY ? agents.AGENTS_FILE : key;
}

module.exports = { BLOCK_KEY, hasManifest, recordManifest, verifyManifest, fileOf };
