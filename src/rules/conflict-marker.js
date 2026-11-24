'use strict';

const CONFLICT_RE = /^(<{7}|>{7})( |$)/;

module.exports = {
  id: 'conflict-marker',
  description: '新增的行不可含有未解完的合併衝突標記',
  check({ addedLines }) {
    const violations = [];
    for (const [file, lines] of addedLines) {
      for (const { line, text } of lines) {
        if (CONFLICT_RE.test(text)) {
          violations.push({ file, line, message: '殘留合併衝突標記：衝突要由使用者處理' });
        }
      }
    }
    return violations;
  },
};
