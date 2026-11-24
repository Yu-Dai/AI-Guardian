'use strict';

const MARKER_RE = /\b(TODO|FIXME|HACK|XXX)\b/;
// 文件本來就會討論這些字眼，只查程式碼
const DOC_FILE_RE = /\.(md|txt|rst)$/i;

module.exports = {
  id: 'todo-marker',
  description: '新增的行不可留下 TODO / FIXME / HACK / XXX 這類「以後再改」的標記',
  check({ addedLines }) {
    const violations = [];
    for (const [file, lines] of addedLines) {
      if (DOC_FILE_RE.test(file)) continue;
      for (const { line, text } of lines) {
        const m = text.match(MARKER_RE);
        if (m) violations.push({ file, line, message: `新增了 ${m[1]} 標記：把事情做完，或移除這段暫時解` });
      }
    }
    return violations;
  },
};
