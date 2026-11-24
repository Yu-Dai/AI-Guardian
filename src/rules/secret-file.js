'use strict';

const { matchesAny } = require('../lib/match');

// commit 是整包提交，沒被 .gitignore 排除的機密檔會一起進版控，所以在這裡擋
const ENV_FILE_RE = /^\.env(\..+)?$/i;
const ENV_SAMPLE_RE = /\.(example|sample|template|dist)$/i;
const SECRET_EXT_RE = /\.(key|pem|p12|pfx|jks|keystore)$/i;
const SECRET_NAMES = new Set([
  'credentials.json', '.netrc', 'id_rsa', 'id_dsa', 'id_ecdsa', 'id_ed25519',
]);

function looksSecret(file) {
  const base = file.split('/').pop();
  if (ENV_FILE_RE.test(base)) return !ENV_SAMPLE_RE.test(base);
  return SECRET_EXT_RE.test(base) || SECRET_NAMES.has(base.toLowerCase());
}

module.exports = {
  id: 'secret-file',
  description: '新增的檔案不可是 .env、金鑰、憑證這類機密檔',
  check({ addedFiles, config }) {
    const allowed = (config && config.secretFiles && config.secretFiles.allow) || [];
    return addedFiles
      .filter(file => looksSecret(file) && !matchesAny(file, allowed))
      .map(file => ({
        file,
        message: '檔名像是機密檔（環境變數、金鑰、憑證）：把它加進 .gitignore（用 guardian scope modify .gitignore 宣告）。'
          + '如果它不是機密，請使用者把路徑加進 .guardian/config.json 的 secretFiles.allow',
      }));
  },
};
