'use strict';

/** 第 1 關：宣告是否填完；第一次通過時鎖定範圍。 */

const fs = require('fs');
const { parseDeclaration, sameScope, describeScopeDiff } = require('../lib/declaration');
const { writeTask, audit } = require('../lib/state');
const { pass, fail, skip } = require('./result');

function run(ctx) {
  const { repo, task } = ctx;
  if (!task) return skip('沒有進行中的任務，直接以目前的 diff 當變更範圍');

  if (!fs.existsSync(repo.declarationPath)) {
    return fail('declaration-missing', 'declaration-missing', {});
  }
  const parsed = parseDeclaration(fs.readFileSync(repo.declarationPath, 'utf8'));
  ctx.declaration = parsed;
  if (parsed.missing.length) {
    return fail('declaration-incomplete', 'declaration-incomplete', {
      detail: parsed.missing.map(m => `- ${m}`).join('\n'),
    });
  }

  if (!task.scope) {
    task.scope = parsed.scope;
    writeTask(repo, task);
    audit(repo, 'scope-locked', { task: task.id, scope: parsed.scope });
    return pass(['範圍已鎖定，之後要擴大請用 guardian scope']);
  }
  if (!sameScope(task.scope, parsed.scope)) {
    return fail('scope-changed-directly', 'scope-changed-directly', {
      detail: describeScopeDiff(task.scope, parsed.scope).map(l => `- ${l}`).join('\n'),
    });
  }
  return pass();
}

module.exports = { id: 'declaration', title: '宣告是否填完', run };
