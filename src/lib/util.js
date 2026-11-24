'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const JSON_INDENT = 2;

function readJson(file, fallback = null) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return fallback;
    throw e;
  }
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new Error(`無法解析 JSON 檔 ${file}：${e.message}`);
  }
}

function writeText(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, 'utf8');
}

function writeJson(file, data) {
  writeText(file, JSON.stringify(data, null, JSON_INDENT) + '\n');
}

function appendJsonl(file, record) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, JSON.stringify(record) + '\n', 'utf8');
}

function readJsonl(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
  const records = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      records.push(JSON.parse(line));
    } catch {
      // 寫到一半被中斷的殘行：略過，不讓整份紀錄失效
    }
  }
  return records;
}

function sha256(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

function toPosix(p) {
  return p.replace(/\\/g, '/');
}

function nowIso() {
  return new Date().toISOString();
}

function removeIfExists(file) {
  try {
    fs.unlinkSync(file);
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
}

module.exports = {
  readJson,
  writeJson,
  writeText,
  appendJsonl,
  readJsonl,
  sha256,
  toPosix,
  nowIso,
  removeIfExists,
};
