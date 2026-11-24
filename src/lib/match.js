'use strict';

const { toPosix } = require('./util');

function normalize(p) {
  return toPosix(String(p).trim()).replace(/^\.\//, '').replace(/^\/+/, '');
}

/**
 * 宣告與保護路徑用的簡易樣式：
 *   `dir/`  目錄底下全部；`*` 不跨目錄；`**` 跨目錄；`?` 單一字元。
 *   沒有萬用字元的路徑同時視為「這個檔案」或「這個目錄底下全部」。
 */
function toRegex(pattern) {
  let p = normalize(pattern);
  if (p.endsWith('/')) p += '**';
  let re = '';
  for (let i = 0; i < p.length; i++) {
    const ch = p[i];
    if (ch === '*') {
      if (p[i + 1] === '*') {
        re += '.*';
        i++;
      } else {
        re += '[^/]*';
      }
    } else if (ch === '?') {
      re += '[^/]';
    } else {
      re += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  // Windows 檔名不分大小寫，比對也跟著不分
  const flags = process.platform === 'win32' ? 'i' : '';
  return new RegExp(`^${re}(/.*)?$`, flags);
}

function matchesAny(file, patterns) {
  const target = normalize(file);
  return patterns.some(p => p && toRegex(p).test(target));
}

module.exports = { normalize, matchesAny };
