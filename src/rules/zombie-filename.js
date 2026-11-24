'use strict';

// 檔名中以分隔符號隔開的 old / bak / backup / copy / orig，或結尾的 _v2 這類版本尾碼
const ZOMBIE_WORD_RE = /(^|[._\- ])(old|bak|backup|copy|orig)([._\- ]|$)/i;
const VERSION_SUFFIX_RE = /[._\-]v\d+$/i;

function stem(file) {
  const base = file.split('/').pop();
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(0, dot) : base;
}

module.exports = {
  id: 'zombie-filename',
  description: '新增的檔案不可用 old / bak / copy / _v2 這類名稱保留舊版或平行版本',
  check({ addedFiles }) {
    const violations = [];
    for (const file of addedFiles) {
      const base = file.split('/').pop();
      if (ZOMBIE_WORD_RE.test(base) || VERSION_SUFFIX_RE.test(stem(file))) {
        violations.push({ file, message: '檔名像是舊版備份或平行版本：版控已經保存歷史，直接改原檔並刪掉這份' });
      }
    }
    return violations;
  },
};
