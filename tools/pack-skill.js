#!/usr/bin/env node
'use strict';

/**
 * 把這個 repo 打包成一個 skill：
 *   <輸出目錄>/ai-guardian/      skill 資料夾（SKILL.md、scripts/、references/）
 *   <輸出目錄>/ai-guardian.zip   同一份內容的 ZIP，可直接上傳
 * 用法：node tools/pack-skill.js [輸出目錄，預設 dist]
 * 只用 Node 內建模組；ZIP 是自己寫的最小實作（deflate，不支援超過 4 GB）。
 */

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const invoke = require('../src/lib/invoke');

const ROOT = path.join(__dirname, '..');
const SKILL_NAME = 'ai-guardian';
const SCRIPTS_DIR = 'scripts';
const REFERENCES = [['docs/lifecycle.html', 'references/lifecycle.html']];
const VERSION_RE = /^version:.*$/m;

function listFiles(dir, base = dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? listFiles(full, base) : [path.relative(base, full).split(path.sep).join('/')];
  }).sort();
}

/** @returns {Array<{name: string, data: Buffer}>} skill 資料夾裡的每個檔案（name 是相對於 skill 資料夾的路徑） */
function collect() {
  const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
  const skill = fs.readFileSync(path.join(ROOT, 'SKILL.md'), 'utf8');
  if (!VERSION_RE.test(skill)) throw new Error('SKILL.md 的 frontmatter 缺少 version');
  const entries = [{ name: 'SKILL.md', data: Buffer.from(skill.replace(VERSION_RE, `version: ${version}`)) }];
  for (const part of invoke.TOOL_PARTS) {
    for (const file of listFiles(path.join(ROOT, part))) {
      entries.push({ name: `${SCRIPTS_DIR}/${part}/${file}`, data: fs.readFileSync(path.join(ROOT, part, file)) });
    }
  }
  // skill 資料夾可能被放進宣告 "type": "module" 的專案裡
  entries.push({ name: `${SCRIPTS_DIR}/${invoke.TOOL_PACKAGE_FILE}`, data: Buffer.from(invoke.TOOL_PACKAGE_TEXT) });
  for (const [from, to] of REFERENCES) entries.push({ name: to, data: fs.readFileSync(path.join(ROOT, from)) });
  return entries;
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function zip(entries) {
  const UTF8_FLAG = 0x0800;
  const DEFLATE = 8;
  // 固定的時間戳（1980-01-01）：同樣的內容打包出來的 ZIP 完全相同
  const DOS_TIME = 0;
  const DOS_DATE = 0x21;
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBytes = Buffer.from(name);
    const packed = zlib.deflateRawSync(data, { level: 9 });
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(UTF8_FLAG, 6);
    local.writeUInt16LE(DEFLATE, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    locals.push(local, nameBytes, packed);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(UTF8_FLAG, 8);
    central.writeUInt16LE(DEFLATE, 10);
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBytes);
    offset += local.length + nameBytes.length + packed.length;
  }
  const centralSize = centrals.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, end]);
}

/** @returns {{dir: string, zipFile: string, files: string[]}} */
function pack(outDir) {
  const entries = collect();
  const dir = path.join(outDir, SKILL_NAME);
  fs.rmSync(dir, { recursive: true, force: true });
  for (const { name, data } of entries) {
    const target = path.join(dir, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, data);
  }
  const zipFile = path.join(outDir, `${SKILL_NAME}.zip`);
  fs.writeFileSync(zipFile, zip(entries.map(e => ({ name: `${SKILL_NAME}/${e.name}`, data: e.data }))));
  return { dir, zipFile, files: entries.map(e => e.name) };
}

if (require.main === module) {
  const result = pack(path.resolve(process.argv[2] || path.join(ROOT, 'dist')));
  console.log(`skill 資料夾：${result.dir}`);
  console.log(`ZIP：${result.zipFile}（${result.files.length} 個檔案，${Math.round(fs.statSync(result.zipFile).size / 1024)} KB）`);
}

module.exports = { SKILL_NAME, collect, pack };
