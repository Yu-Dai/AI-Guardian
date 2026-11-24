'use strict';

/**
 * 第 6 關：AI review。打公司 LLM API（OpenAI 相容的 chat completions）審這次的 diff。
 *
 * 約束：
 *   - 只給 diff、宣告和規則；每條指控必須引用新增行的行號，對不上的直接丟掉。
 *   - 同一份 diff 的判決有快取，改了 code 才會重審，重跑碰運氣沒有用。
 *   - API 掛掉時降級成略過這一關並留下紀錄，不讓整個流程卡死。
 */

const fs = require('fs');
const path = require('path');
const git = require('../lib/git');
const { audit } = require('../lib/state');
const { readJson, writeJson, sha256 } = require('../lib/util');
const { pass, fail, skip } = require('./result');

const PROMPT_PATH = path.join(__dirname, '..', '..', 'templates', 'review-prompt.md');
const MS_PER_SEC = 1000;

function buildPrompt(ctx, diff) {
  const declaration = fs.existsSync(ctx.repo.declarationPath)
    ? fs.readFileSync(ctx.repo.declarationPath, 'utf8')
    : '（無任務宣告）';
  return fs.readFileSync(PROMPT_PATH, 'utf8')
    .replace('{{DECLARATION}}', () => declaration)
    .replace('{{DIFF}}', () => diff);
}

async function callLlm(cfg, prompt) {
  const headers = { 'Content-Type': 'application/json' };
  const apiKey = process.env[cfg.apiKeyEnv];
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  const res = await fetch(cfg.endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({ model: cfg.model, temperature: 0, messages: [{ role: 'user', content: prompt }] }),
    signal: AbortSignal.timeout(cfg.timeoutSec * MS_PER_SEC),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body = await res.json();
  const content = body && body.choices && body.choices[0] && body.choices[0].message && body.choices[0].message.content;
  if (typeof content !== 'string') throw new Error('回應格式不符（沒有 choices[0].message.content）');
  return content;
}

/** 模型常會在 JSON 外面包 ``` 或前後加說明，取出第一個完整的 JSON 物件。 */
function extractFindings(content) {
  const start = content.indexOf('{');
  const end = content.lastIndexOf('}');
  if (start === -1 || end <= start) throw new Error('回應中找不到 JSON');
  const parsed = JSON.parse(content.slice(start, end + 1));
  if (!Array.isArray(parsed.findings)) throw new Error('回應缺少 findings 陣列');
  return parsed.findings;
}

/** 引不出「這次新增的行」的指控不算數。 */
function keepCitable(findings, addedLines) {
  const valid = [];
  for (const f of findings) {
    if (!f || typeof f.file !== 'string' || typeof f.message !== 'string') continue;
    const file = f.file.replace(/^[ab]\//, '');
    const lines = addedLines.get(file);
    const line = Number(f.line);
    if (lines && lines.some(l => l.line === line)) {
      valid.push({ file, line, category: String(f.category || 'other'), message: f.message });
    }
  }
  return valid;
}

function describe(f) {
  return `- ${f.file}:${f.line} [${f.category}] ${f.message}`;
}

async function run(ctx) {
  const cfg = ctx.config.review;
  if (!cfg.enabled) return skip('AI review 未啟用（.guardian/config.json 的 review.enabled）');
  if (!cfg.endpoint || !cfg.model) return skip('AI review 缺少 endpoint 或 model 設定');

  let diff = git.diffText(ctx.repo, ctx.baseTree, ctx.tree);
  if (!diff.trim()) return skip('沒有變更可審');
  const notes = [];
  if (diff.length > cfg.maxDiffChars) {
    diff = diff.slice(0, cfg.maxDiffChars);
    notes.push(`diff 超過 ${cfg.maxDiffChars} 字元，只審查前段`);
  }

  const prompt = buildPrompt(ctx, diff);
  // 快取只認 diff：宣告檔不進版控，若算進去，改一個字就能換到重審的機會
  const cachePath = path.join(ctx.repo.sharedDir, 'review-cache', `${sha256(`${cfg.model}\n${diff}`)}.json`);
  let verdict = readJson(cachePath);
  if (verdict) {
    notes.push('使用快取的審查結果（diff 沒有變）');
  } else {
    let raw;
    try {
      raw = extractFindings(await callLlm(cfg, prompt));
    } catch (e) {
      audit(ctx.repo, 'review-degraded', { task: ctx.task && ctx.task.id, error: e.message });
      return skip(`AI review 無法使用（${e.message}），已降級為只跑前五關並留下紀錄`, notes);
    }
    const findings = keepCitable(raw, git.addedLines(ctx.repo, ctx.baseTree, ctx.tree));
    verdict = { findings, dropped: raw.length - findings.length };
    writeJson(cachePath, verdict);
  }

  if (verdict.dropped) notes.push(`有 ${verdict.dropped} 條指控引不出行號，已忽略`);
  const blocking = verdict.findings.filter(f => cfg.blockCategories.includes(f.category));
  const warnings = verdict.findings.filter(f => !cfg.blockCategories.includes(f.category));
  for (const w of warnings) notes.push(`警告 ${describe(w).slice(2)}`);
  if (blocking.length) {
    return fail(`review:${blocking[0].category}`, 'review-blocked', { detail: blocking.map(describe).join('\n') }, notes);
  }
  return pass(notes);
}

module.exports = { id: 'review', title: 'AI review', run };
