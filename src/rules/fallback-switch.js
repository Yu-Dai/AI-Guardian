'use strict';

const fs = require('fs');
const path = require('path');

const CONFIG_HINT = '請使用者修正 .guardian/config.json 的 fallback.switches 後執行 guardian trust';

/**
 * 非正式階段（fallback.allowed = false）時，設定檔登記的每個 Fallback 全域開關都必須是關的。
 * 這條看的是檔案現在的狀態，不只是這次新增的行：開關是誰打開的不重要，開著就是不行。
 */
module.exports = {
  id: 'fallback-switch',
  description: '非正式階段，Fallback 的全域開關必須保持關閉',
  check({ config, root }) {
    const fallback = config.fallback;
    if (!fallback || fallback.allowed) return [];
    const violations = [];
    for (const sw of fallback.switches || []) {
      const file = path.join(root, sw.file);
      if (!fs.existsSync(file)) {
        violations.push({ file: sw.file, message: `設定檔登記的 Fallback 開關檔不存在。${CONFIG_HINT}` });
        continue;
      }
      let pattern;
      try {
        pattern = new RegExp(sw.on);
      } catch (e) {
        violations.push({ file: sw.file, message: `Fallback 開關的樣式「${sw.on}」不是合法的正規表示式。${CONFIG_HINT}` });
        continue;
      }
      const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
      const index = lines.findIndex(l => pattern.test(l));
      if (index !== -1) {
        violations.push({ file: sw.file, line: index + 1, message: 'Fallback 開關是開的：專案還不是正式階段，把它關掉，讓錯誤直接浮現' });
      }
    }
    return violations;
  },
};
