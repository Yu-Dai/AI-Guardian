'use strict';

/**
 * 第 3 關：靜態檢查。一條規則一個檔案，放進 src/rules/（內建）或專案的 .guardian/checks/（自訂）就會被載入。
 *
 * 規則模組介面：
 *   module.exports = {
 *     id: 'rule-id',
 *     description: '這條規則在抓什麼',
 *     check({ addedFiles, addedLines, config, root }) → [{ file, line?, message }]
 *   }
 * addedLines 是 Map<檔案, [{line, text}]>，只含這次任務新增的行，既有的問題不會被連坐。
 * config 是 .guardian/config.json 的內容（已補上預設值）；root 是專案最上層的絕對路徑。
 */

const fs = require('fs');
const path = require('path');
const git = require('../lib/git');
const { pass, fail } = require('./result');

const BUILTIN_RULES_DIR = path.join(__dirname, '..', 'rules');
const PROJECT_RULES_RELATIVE = path.join('.guardian', 'checks');

function loadRulesFrom(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter(name => name.endsWith('.js'))
    .sort()
    .map(name => require(path.join(dir, name)));
}

function run(ctx) {
  const { repo, config, changes, baseTree, tree } = ctx;
  const rules = [
    ...loadRulesFrom(BUILTIN_RULES_DIR),
    ...loadRulesFrom(path.join(repo.root, PROJECT_RULES_RELATIVE)),
  ];
  const input = {
    addedFiles: [...changes.added, ...changes.renamed.map(r => r.to)],
    addedLines: git.addedLines(repo, baseTree, tree),
    config,
    root: repo.root,
  };

  const violations = [];
  for (const rule of rules) {
    for (const v of rule.check(input) || []) {
      violations.push({ ...v, rule: rule.id });
    }
  }
  if (!violations.length) return pass([`已執行 ${rules.length} 條規則`]);

  const detail = violations
    .map(v => `- ${v.file}${v.line ? `:${v.line}` : ''} [${v.rule}] ${v.message}`)
    .join('\n');
  return fail(`static:${violations[0].rule}`, 'static-violation', { detail });
}

module.exports = { id: 'static', title: '靜態檢查', run };
