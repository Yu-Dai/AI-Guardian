'use strict';

/**
 * 極簡參數解析：`--key=value`、`--key value`（僅限 valueFlags 內的鍵）、`--flag`，其餘為位置參數。
 */
function parseArgs(argv, valueFlags = []) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) {
      positional.push(arg);
      continue;
    }
    const eq = arg.indexOf('=');
    if (eq !== -1) {
      flags[arg.slice(2, eq)] = arg.slice(eq + 1);
      continue;
    }
    const key = arg.slice(2);
    if (valueFlags.includes(key) && i + 1 < argv.length) {
      flags[key] = argv[++i];
    } else {
      flags[key] = true;
    }
  }
  return { flags, positional };
}

module.exports = { parseArgs };
