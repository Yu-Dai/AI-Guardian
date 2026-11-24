'use strict';

/**
 * 「只能由人執行」的判定：必須是互動式終端機，並輸入螢幕上隨機產生的確認碼。
 * AI 透過 IDE 下的指令沒有 TTY。刻意不提供環境變數或旗標後門，否則 AI 也會用。
 */

const readline = require('readline');
const crypto = require('crypto');
const { Blocked } = require('./messages');

const CODE_MIN = 1000;
const CODE_MAX = 10000;

async function requireHuman(command, explanation) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Blocked('human-only', { command });
  }
  const code = String(crypto.randomInt(CODE_MIN, CODE_MAX));
  console.log(explanation);
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = await new Promise(resolve => rl.question(`確認請輸入 ${code}（其他輸入視為取消）：`, resolve));
  rl.close();
  if (answer.trim() !== code) throw new Error('已取消。');
}

module.exports = { requireHuman };
