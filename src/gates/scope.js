'use strict';

/** 第 2 關：實際變更與宣告是否一致、有沒有未宣告的刪除、有沒有碰保護路徑。 */

const { SMOKE_FILE } = require('../lib/smoke');
const { matchesAny } = require('../lib/match');
const { verifyManifest, BLOCK_KEY } = require('../lib/protect');
const { AGENTS_FILE } = require('../lib/agents');
const { pass, fail } = require('./result');

function list(files) {
  return files.map(f => `- ${f}`).join('\n');
}

function run(ctx) {
  const { changes, task, config } = ctx;
  // 改名 = 舊路徑被刪除 + 新路徑被新增，兩邊都要宣告
  // upstreamPaths：finish 併入上游時無法重算 baseline 的退路，這些路徑是上游改的，不算在任務頭上
  const fromUpstream = new Set((task && task.upstreamPaths) || []);
  const own = files => files.filter(f => !fromUpstream.has(f));
  const deleted = own([...changes.deleted, ...changes.renamed.map(r => r.from)]);
  const added = own([...changes.added, ...changes.renamed.map(r => r.to)]);
  const modified = own(changes.modified);
  const touched = [...new Set([...deleted, ...added, ...modified])];

  const protectedHits = touched.filter(f => matchesAny(f, config.protectedPaths));
  // AGENTS.md 可以自由編輯，但 guardian 維護的那一段不行
  if (touched.includes(AGENTS_FILE) && verifyManifest(ctx.repo, config).some(i => i.file === BLOCK_KEY)) {
    protectedHits.push(BLOCK_KEY);
  }
  if (protectedHits.length) {
    return fail('scope-protected', 'scope-protected', { detail: list(protectedHits) });
  }

  if (!task) {
    const notes = [`變更檔案 ${touched.length} 個（無任務，不比對宣告）`];
    if (deleted.length) notes.push(`注意：有 ${deleted.length} 個檔案被刪除：${deleted.join('、')}`);
    return pass(notes);
  }

  const scope = task.scope;
  const undeclaredDeletes = deleted.filter(f => !matchesAny(f, scope.delete));
  if (undeclaredDeletes.length) {
    return fail('scope-undeclared-delete', 'scope-undeclared-delete', { detail: list(undeclaredDeletes) });
  }

  // 新增與修改互相通融：宣告「要修改」的檔案如果在 baseline 不存在，實際上就是新增
  // 專案脈絡文件由 AI 隨任務維護，更新它不需要宣告（刪除仍要）
  // smoke test 的清單也是 AI 隨任務維護的（guardian smoke）
  const editable = [...scope.modify, ...scope.add, SMOKE_FILE, ...(config.projectDoc ? [config.projectDoc] : [])];
  const outOfRange = [...added, ...modified].filter(f => !matchesAny(f, editable));
  if (outOfRange.length) {
    return fail('scope-out-of-range', 'scope-out-of-range', { detail: list([...new Set(outOfRange)]) });
  }

  const notes = [];
  if (config.projectDoc && touched.includes(config.projectDoc)) notes.push(`已更新 ${config.projectDoc}`);
  const untouched = [...scope.modify, ...scope.add, ...scope.delete].filter(p => !touched.some(f => matchesAny(f, [p])));
  if (untouched.length) notes.push(`宣告了但沒有變更：${untouched.join('、')}`);
  return pass(notes);
}

module.exports = { id: 'scope', title: '範圍比對', run };
