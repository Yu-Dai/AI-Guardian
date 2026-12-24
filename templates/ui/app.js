'use strict';
/* AI Guardian 控制台的前端。資料全部來自本機的 guardian ui（/api/*），不連外。 */

const POLL_MS = 3000;
const TOAST_MS = 4500;
const KEY_STORE = 'guardian-ui-key';

const WHO = { you: '你做', ai: 'AI 做', tool: 'guardian 自動', other: '另一個 AI 做', both: '你和 AI 對談' };

/** 迴圈上的七個階段。順序與伺服器回傳的 loopSteps 一致。 */
const STEPS = {
  brief: { name: '交代任務', who: 'you', cmd: '在對話裡說',
    what: '你告訴 AI 這次要做什麼。說目的和你期待看到的結果，不用指定怎麼做。',
    guard: '還沒開始把關。AI 這時不應該動任何檔案。',
    you: 'AI 可能會先問你幾個問題，把需求問清楚。' },
  scope: { name: '約定範圍', who: 'ai', cmd: 'guardian start',
    what: 'AI 開一個任務，寫下要改哪些檔案、怎麼驗證、這次不做什麼。',
    guard: '同時只能有一個任務。任務單沒填完，後面的檢查不會過。',
    you: '一份簡短的任務單（.guardian/current-task.md），你可以隨時打開看。' },
  work: { name: '動工', who: 'ai', cmd: 'AI 自由使用任何工具',
    what: 'AI 照約定的範圍修改。範圍不夠時要說明理由才能擴大。',
    guard: '不限制 AI 用什麼指令，只看最後改了什麼。',
    you: 'AI 在改檔案。' },
  check: { name: '自我檢查', who: 'tool', cmd: 'guardian check，然後提交',
    what: '比對實際改動和約定的範圍，執行 smoke test，通過才能提交。',
    guard: '改到範圍外、動到保護路徑、測試沒過，都會擋下並說明下一步。',
    you: '報告寫在 .guardian/report.md，你和 AI 讀同一份。',
    back: '沒過：回到第 3 步修正，再檢查一次。' },
  audit: { name: '換人審查', who: 'other', cmd: 'guardian audit',
    what: '由一個沒看過這段對話的 AI 重新審查這次修改。',
    guard: '審查沒過不能收尾。',
    you: '審查結論附在報告裡。',
    back: '沒過：回到第 3 步修正。' },
  approve: { name: '展示與同意', who: 'you', cmd: '在對話裡回覆',
    what: 'AI 實際執行一次給你看，等你同意。',
    guard: 'AI 不能自己宣稱你同意了，一定要先展示過。',
    you: 'AI 停下來問你。這是你感受結果、確認方向的時刻。',
    back: '你不滿意：直接說哪裡要改，回到第 3 步。' },
  finish: { name: '收尾', who: 'tool', cmd: 'guardian finish',
    what: '把修改併回主線、留下任務紀錄。方向或架構有變時，AI 會更新專案脈絡文件。',
    guard: '逐筆確認每個 commit 都通過檢查。',
    you: '修改回到主線。迴圈回到第 1 步，等你交代下一個任務。' },
};

const LAB = { name: '先試做再決定', who: 'ai', cmd: 'guardian start --lab',
  what: '不確定做法時，AI 先開一個實驗試做給你看。實驗不用約定範圍、不用檢查，也不會被併回主線。',
  guard: '實驗的修改留在實驗分支，不會混進正式的程式。',
  you: '看完之後你決定：丟掉、整個轉成正式任務、或只留下幾個檔案。轉正後從第 2 步接著走。' };

const SETUP = {
  align: { name: '對齊認知', who: 'both', cmd: 'guardian playbook align 或 onboard',
    what: '新專案：AI 問你想開發什麼、使用者怎麼用。既有專案：AI 先讀程式，向你報告它的理解，請你糾正。',
    guard: '專案脈絡文件還是空白時，AI 不能開始第一個任務。',
    you: 'AI 一次問你一個問題。你只要回答對不對、補上它看不出來的事。' },
  verify: { name: '約定怎麼驗證', who: 'ai', cmd: 'guardian playbook debug-system',
    what: '定下 AI 怎麼自己確認「做對了」：一條可以重複執行的 smoke test 指令。',
    guard: '之後每次自我檢查都會執行這條指令。',
    you: 'AI 提議一條指令，請你確認。也可以到「設定」自己填。' },
  arch: { name: '確認架構', who: 'ai', cmd: 'guardian playbook arch-map',
    what: '把專案架構畫成一張 HTML 圖，讓你確認 AI 的理解和你一樣。',
    guard: '沒有。這一步是給人看的。',
    you: '一張架構圖，用瀏覽器打開。' },
  doc: { name: '寫下脈絡', who: 'ai', cmd: 'guardian playbook project-doc',
    what: '把前面的結論寫進專案脈絡文件：目標、階段、環境、決策、不做的事。',
    guard: '換一個 AI 或換一天，新的對話會先讀這份文件。',
    you: '專案脈絡文件被填好並提交。' },
};

/** 目前位置的白話說明：誰的回合、你可以做什麼。 */
const NOW = {
  setup: { title: '先和 AI 對齊認知', body: '專案脈絡文件還沒填。第一個任務開始之前，AI 會先找你把專案的目標、環境和現況對齊。',
    todo: ['在對話裡回答 AI 的問題，一次一題', 'AI 講錯的地方直接糾正', '對齊完，AI 會停下來請你交代第一個任務'] },
  brief: { title: '輪到你：交代下一個任務', body: '現在沒有進行中的任務。告訴 AI 你要做什麼，它會開一個任務開始做。',
    todo: ['在對話裡說這次要做什麼、你期待看到什麼結果', '不確定做法時，請 AI「先試做看看」，它會開實驗'] },
  scope: { title: 'AI 正在約定這次的範圍', body: 'AI 開了任務，正在寫下要改哪些檔案、怎麼驗證。寫完才會動工。',
    todo: ['不用做什麼。想看的話，打開任務單 .guardian/current-task.md'] },
  work: { title: 'AI 正在動工', body: 'AI 照約定的範圍修改檔案。改完會自己執行檢查。',
    todo: ['不用做什麼。方向不對可以隨時在對話裡叫停'] },
  check: { title: 'AI 改完了，正在自我檢查', body: 'guardian 會比對改動有沒有超出約定的範圍、執行 smoke test。通過才能提交。',
    todo: ['不用做什麼。沒過的話 AI 會照報告修正'] },
  audit: { title: '正在換人審查', body: '修改已經提交。接著由一個沒看過這段對話的 AI 重新審查一次。',
    todo: ['不用做什麼。審查完 AI 會把結果展示給你'] },
  approve: { title: 'AI 做完了，輪到你看結果', body: '這次修改已經通過自我檢查與審查。你同意之前，AI 不能收尾，修改也不會併回主線。',
    todo: ['請 AI 實際執行一次，讓你親眼看到結果', '滿意：在對話裡回覆「同意」，AI 會收尾', '不滿意：直接說哪裡要改，流程回到第 3 步'] },
  finish: { title: '正在收尾', body: 'AI 正在把修改併回主線。完成後迴圈回到第 1 步。', todo: ['不用做什麼'] },
  stray: { title: '有修改不在任何任務裡', body: '專案裡有還沒提交的修改，但沒有進行中的任務。通常是 AI 沒有先開任務就直接改了檔案，這些修改沒有經過檢查。',
    todo: ['請 AI 執行 guardian status，照指示把這些修改納入一個任務', '不要的修改可以請 AI 還原', '常常發生的話，到「設定」打開編輯鎖'] },
  lab: { title: '實驗中，看完由你決定', body: 'AI 正在實驗分支上試做。實驗不會被併回主線。',
    todo: ['請 AI 把試做的結果展示給你', '看完告訴 AI：丟掉、整個轉成正式任務、或只留下哪幾個檔案'] },
};

const PLAYBOOK_INFO = {
  align: ['對齊方向（新專案）', '專案脈絡文件空白、專案還沒有程式時。', '決定 AI 第一句話怎麼問你、問哪些事。'],
  onboard: ['了解既有專案', '專案脈絡文件空白、專案已經有程式時。', '決定 AI 怎麼調查、報告要附什麼、之後問你哪些事。'],
  'debug-system': ['約定怎麼驗證', '專案起步時，或還沒有 smoke test 時。', '決定 AI 怎麼提議驗證方式。'],
  'arch-map': ['架構圖', '專案起步時，或架構有變動時。', '決定架構圖畫什麼、多詳細。'],
  lab: ['實驗', 'AI 開實驗試做時。', '決定實驗時哪些東西寫在正式位置、哪些放實驗資料夾。'],
  'project-doc': ['專案脈絡文件', '要填寫或更新專案脈絡文件時。', '決定文件記什麼、不記什麼。'],
  overview: ['全局檢視', '累積做完一定數量的功能、你同意整體看一次時。', '決定 AI 回頭檢視時看哪些方向、清單怎麼寫。'],
  audit: ['隔離審查', '換人審查時，交給審查者讀。', '決定審查者要檢查哪些事。'],
};

/** 被擋下的訊息依出現的時機分組；代號與 templates/messages.md 的 group 一致 */
const MESSAGE_GROUPS = [['start', '開任務時'], ['check', '自我檢查時'], ['commit', '提交時'], ['finish', '審查與收尾時'], ['any', '任何時候']];

const ui = { tab: 'flow', state: null, stateJson: '', selected: null, showGuide: false,
  draft: null, prompts: null, promptId: null, promptText: null, showDefault: false, filter: '',
  uninstall: null, removed: null,
  unlocking: false, code: '', dirty: false, key: sessionStorage.getItem(KEY_STORE) || '' };

/* ---------- 小工具 ---------- */

function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v === null || v === undefined) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c === false || c === null || c === undefined) continue;
    el.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return el;
}

let toastTimer = null;
function toast(text, bad) {
  const el = document.getElementById('toast');
  el.textContent = text;
  el.className = bad ? 'flash bad' : 'flash';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.textContent = ''; }, TOAST_MS);
}

async function api(method, route, body) {
  const res = await fetch(`/api/${route}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Guardian-Key': ui.key },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const type = res.headers.get('Content-Type') || '';
  const data = type.includes('json') ? await res.json() : await res.text();
  if (!res.ok) throw new Error((data && data.error) || '操作沒有成功。');
  return data;
}

function time(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const sameDay = d.toDateString() === new Date().toDateString();
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return sameDay ? `今天 ${hm}` : `${d.getMonth() + 1}/${d.getDate()} ${hm}`;
}

/* ---------- 工作流程 ---------- */

function currentKey(s) {
  if (s.inSetup) return 'setup';
  if (s.inLab) return 'lab';
  return s.step || 'brief';
}

function describe(id, s) {
  const loop = s.loopSteps;
  const cur = loop.indexOf(s.step);
  if (STEPS[id]) {
    const i = loop.indexOf(id);
    const state = s.inSetup || s.inLab || cur < 0 ? 'later' : i === cur ? 'here' : i < cur ? 'done' : 'later';
    return { ...STEPS[id], title: `第 ${i + 1} 步：${STEPS[id].name}`, state };
  }
  if (id === 'lab') return { ...LAB, title: `岔路：${LAB.name}`, state: s.inLab ? 'here' : 'optional' };
  const item = s.setup.find(x => x.id === id);
  const here = s.inSetup && id === 'align';
  return { ...SETUP[id], title: `專案起步：${SETUP[id].name}`, state: here ? 'here' : item && item.done ? 'done' : 'todo' };
}

const STATE_TAG = { here: ['現在在這裡', 'tag here'], done: ['已完成', 'tag ok'], later: ['接下來', 'tag'], optional: ['需要時才走', 'tag'], todo: ['還沒做', 'tag warn'] };

function ring(s, select) {
  const loop = s.loopSteps;
  const cur = s.inSetup || s.inLab ? -1 : loop.indexOf(s.step);
  const nodes = loop.map((id, i) => {
    const a = (i * 360 / loop.length - 90) * Math.PI / 180;
    const cls = i === cur ? 'node here' : cur >= 0 && i < cur ? 'node done' : 'node';
    return h('button', { type: 'button', class: cls, 'aria-pressed': String(ui.selected === id), onclick: () => select(id),
      style: `left:${(50 + 38 * Math.cos(a)).toFixed(2)}%;top:${(50 + 38 * Math.sin(a)).toFixed(2)}%` },
      h('b', null, `${i + 1} ${STEPS[id].name}`), h('span', null, i === cur ? '現在在這裡' : WHO[STEPS[id].who]));
  });
  const center = s.task
    ? [s.inLab ? '進行中的實驗' : '進行中的任務', h('strong', null, s.task.description),
      cur >= 0 ? `第 ${cur + 1} 步，共 ${loop.length} 步` : '在岔路上']
    : [s.inSetup ? '專案起步中' : '沒有進行中的任務', h('strong', null, s.inSetup ? '還沒進入迴圈' : '等你交代'), '收尾後回到第 1 步'];
  return h('div', { class: cur >= 0 ? 'ring' : 'ring idle', style: `--arc:${cur >= 0 ? (cur * 360 / loop.length).toFixed(1) : 0}deg` },
    h('div', { class: 'ring-track', 'aria-hidden': 'true' }), h('div', { class: 'ring-hole', 'aria-hidden': 'true' }),
    h('div', { class: 'ring-center' }, center),
    h('div', { class: 'branch-line', 'aria-hidden': 'true' }),
    h('button', { type: 'button', class: s.inLab ? 'node branch here' : 'node branch', style: 'left:87%;top:6%',
      'aria-pressed': String(ui.selected === 'lab'), onclick: () => select('lab') },
      h('b', null, LAB.name), h('span', null, s.inLab ? '現在在這裡' : '岔路，需要時才走')),
    nodes);
}

function renderFlow(s) {
  const key = currentKey(s);
  if (!ui.selected) ui.selected = key === 'setup' ? 'align' : key;
  const select = id => { ui.selected = id; render(); };
  const stray = s.stage === 'pending-no-task';
  const now = NOW[stray ? 'stray' : key];
  const failed = key === 'check' && s.task && s.task.lastCheck && !s.task.lastCheck.passed;
  const loop = s.loopSteps;
  const cur = loop.indexOf(s.step);
  const where = key === 'setup' ? '專案起步' : key === 'lab' ? '岔路：先試做再決定' : `第 ${cur + 1} 步，${STEPS[key].name}`;
  const d = describe(ui.selected, s);
  const at = loop.indexOf(ui.selected);
  const move = n => select(loop[((at < 0 ? Math.max(cur, 0) : at) + n + loop.length) % loop.length]);
  const guideText = [s.guide.now, ...s.guide.details.map(x => `  ${x}`), '', '下一步：', ...s.guide.next.map(x => (/^\s/.test(x) ? x : `・${x}`)), ...s.guide.notes.map(x => `注意：${x}`)].join('\n');
  const t = s.task;

  return h('div', null,
    h('section', { class: 'hero' }, h('div', { class: 'wrap' },
      h('div', { class: 'ring-box' }, ring(s, select)),
      h('div', { class: 'now' },
        h('div', { class: 'now-where' }, h('span', { class: 'dot', 'aria-hidden': 'true' }), stray ? '需要你注意：沒有任務卻有修改' : `現在在這裡：${where}`),
        h('h1', null, failed ? '檢查沒過，AI 正在修正' : now.title),
        h('p', null, failed ? `上次檢查沒過（${s.task.lastCheck.failedRule || '詳見報告'}）。AI 會照報告的「下一步」修正後再檢查一次。` : now.body),
        h('ol', null, now.todo.map(x => h('li', null, x))),
        h('button', { type: 'button', class: 'btn link', 'aria-expanded': String(ui.showGuide), onclick: () => { ui.showGuide = !ui.showGuide; render(); } },
          ui.showGuide ? '收起 AI 現在收到的指示' : '看 AI 現在收到的指示'),
        ui.showGuide && h('pre', null, guideText)))),
    h('div', { class: 'flow-body' },
      h('section', { class: 'card detail' },
        h('div', { class: 'detail-head' }, h('h2', null, d.title), h('span', { class: STATE_TAG[d.state][1] }, STATE_TAG[d.state][0]),
          h('span', { class: 'muted small' }, WHO[d.who]), h('code', null, d.cmd)),
        h('div', { class: 'three' },
          h('div', null, h('h3', null, '這一步做什麼'), h('p', null, d.what)),
          h('div', null, h('h3', null, 'guardian 把關什麼'), h('p', null, d.guard)),
          h('div', null, h('h3', null, '你會看到什麼'), h('p', null, d.you))),
        d.back && h('p', { class: 'notice' }, h('strong', null, '岔路　'), d.back),
        h('div', { class: 'row' },
          h('button', { type: 'button', class: 'btn', onclick: () => move(-1) }, '上一步'),
          h('button', { type: 'button', class: 'btn', onclick: () => move(1) }, '下一步'),
          h('button', { type: 'button', class: 'btn primary', onclick: () => select(key === 'setup' ? 'align' : key) }, '回到現在的位置'))),
      h('div', { class: 'cols' },
        h('section', { class: 'card' }, h('h2', null, t ? (t.kind === 'lab' ? '這個實驗的紀錄' : '這個任務的紀錄') : '任務紀錄'),
          t ? h('dl', { class: 'facts' },
            h('dt', null, '內容'), h('dd', null, t.description),
            h('dt', null, '開始'), h('dd', null, time(t.startedAt)),
            h('dt', null, '分支'), h('dd', { class: 'mono' }, t.branch || ''),
            t.kind !== 'lab' && [h('dt', null, '約定範圍'), h('dd', null, t.scope ? `修改 ${t.scope.modify} 個、新增 ${t.scope.add} 個、刪除 ${t.scope.delete} 個檔案` : '還沒填完')],
            t.kind !== 'lab' && [h('dt', null, '檢查'), h('dd', { class: t.lastCheck ? (t.lastCheck.passed ? 'good' : 'bad') : '' },
              t.lastCheck ? `${t.lastCheck.passed ? '通過' : '沒過'}，${time(t.lastCheck.at)}（共 ${t.checks} 次）` : '還沒檢查過')])
            : h('p', { class: 'muted' }, '現在沒有進行中的任務。'),
          s.hasReport && h('a', { href: '/api/report', target: '_blank', rel: 'noopener' }, '打開最近一次的檢查報告')),
        h('section', { class: 'card' }, h('h2', null, '進入迴圈之前，只做一次'),
          h('p', { class: 'muted small' }, '專案起步的四件事。點一項可以看它在做什麼。'),
          h('div', { class: 'stack' }, s.setup.map(item => {
            const st = describe(item.id, s).state;
            return h('button', { type: 'button', class: 'setup-item', 'aria-pressed': String(ui.selected === item.id), onclick: () => select(item.id) },
              h('span', null, SETUP[item.id].name), h('span', { class: STATE_TAG[st][1] }, STATE_TAG[st][0]));
          }))),
        h('section', { class: 'card' }, h('h2', null, '建議你補上'),
          suggestions(s).map(x => h('p', { class: 'tip' }, h('strong', null, x[0]), x[1])),
          !s.settings.editLock && h('div', { class: 'tip' }, h('p', null, h('strong', null, '編輯鎖是關閉的。'), '你的 AI 如果常常沒開任務就直接改檔，可以打開它。'),
            h('a', { href: '#settings' }, '到設定打開'))))));
}

/** 起步時該有、但還沒有的東西，用人看得懂的話說。 */
function suggestions(s) {
  const missing = id => !s.setup.find(x => x.id === id).done;
  const list = [];
  if (!s.inSetup && missing('doc')) list.push(['專案脈絡文件還是空白。', '換一個對話，AI 就不知道這個專案在做什麼。請 AI 找你對齊後把它填起來。']);
  if (missing('verify')) list.push(['還沒有 smoke test。', '自我檢查只會比對改動範圍，不會真的執行程式。跟 AI 說「幫這個專案加一條 smoke test」，它會自己設定。']);
  if (missing('arch')) list.push(['還沒有架構圖。', '請 AI 畫一張給你確認，它對架構的理解和你一樣。']);
  return list;
}

/* ---------- 解鎖與儲存列 ---------- */

async function requestUnlock() {
  try {
    ui.code = (await api('POST', 'unlock/request')).code;
    ui.unlocking = true;
    render();
    const input = document.getElementById('code');
    if (input) input.focus();
  } catch (e) { toast(e.message, true); }
}

async function submitCode(code) {
  try {
    const { key } = await api('POST', 'unlock', { code });
    ui.key = key;
    sessionStorage.setItem(KEY_STORE, key);
    ui.unlocking = false;
    await refresh(true);
    toast('已解鎖。現在可以儲存修改。');
  } catch (e) { toast(e.message, true); }
}

/** 頁面底部的儲存列：被擋、輸入確認碼、未解鎖、可儲存四種狀態。 */
function saveBar(s, { dirtyText, cleanText, saveLabel, onSave, onDiscard, dirty }) {
  ui.dirty = Boolean(dirty);
  const cls = dirty ? 'bar dirty' : 'bar';
  if (s.writeBlocker) return h('div', { class: 'bar' }, h('div', { class: 'bar-text' }, h('strong', null, '現在不能修改'), h('span', null, s.writeBlocker)));
  if (ui.unlocking) {
    const input = h('input', { id: 'code', class: 'field mono', inputmode: 'numeric', autocomplete: 'off', 'aria-label': '確認碼',
      onkeydown: e => { if (e.key === 'Enter') submitCode(input.value); } });
    return h('div', { class: cls }, h('div', { class: 'bar-text' }, h('strong', null, '照著輸入這組確認碼：', h('span', { class: 'code-show mono' }, ui.code)),
      h('span', null, '這是為了確認你真的要修改保護檔案，不是誤觸。')),
      input, h('button', { type: 'button', class: 'btn', onclick: () => { ui.unlocking = false; render(); } }, '取消'),
      h('button', { type: 'button', class: 'btn primary', onclick: () => submitCode(input.value) }, '解鎖'));
  }
  if (!s.unlocked) {
    return h('div', { class: cls }, h('div', { class: 'bar-text' }, h('strong', null, dirty ? '有修改還沒儲存。儲存之前要先解鎖' : '修改之前要先解鎖'),
      h('span', null, '設定與 playbook 是保護檔案。按下後畫面會顯示一組確認碼，照著輸入就能修改。')),
      h('button', { type: 'button', class: 'btn primary', onclick: requestUnlock }, '解鎖修改'));
  }
  return h('div', { class: cls }, h('div', { class: 'bar-text' }, h('strong', null, dirty ? dirtyText : cleanText),
    h('span', null, dirty ? '儲存後會提交成一筆 commit，並記在稽核紀錄裡。' : '改了任何一項之後，這裡會出現儲存按鈕。')),
    dirty && onDiscard && h('button', { type: 'button', class: 'btn', onclick: onDiscard }, '放棄修改'),
    dirty && h('button', { type: 'button', class: 'btn primary', onclick: onSave }, saveLabel));
}

async function doUninstall(all) {
  if (!window.confirm(all ? '確定要解除安裝，並且連專案脈絡文件與架構圖也移除嗎？' : '確定要解除安裝 guardian 嗎？')) return;
  try {
    ui.removed = await api('POST', 'uninstall', { all });
    render();
  } catch (e) { toast(e.message, true); }
}

/* ---------- 設定 ---------- */

function draftFrom(settings) {
  return { editLock: settings.editLock, exploreMinFiles: String(settings.exploreMinFiles), onboardMinFiles: String(settings.onboardMinFiles), overviewEvery: String(settings.overviewEvery),
    smoke: settings.smoke.map(x => ({ ...x })), extraPaths: settings.protectedPaths.filter(p => !p.locked).map(p => p.path), newPath: '' };
}

function settingsPatch(d) {
  return { editLock: d.editLock, exploreMinFiles: Number(d.exploreMinFiles), onboardMinFiles: Number(d.onboardMinFiles), overviewEvery: Number(d.overviewEvery),
    smoke: d.smoke.map(x => ({ name: x.name.trim(), command: x.command.trim() })), protectedPaths: d.extraPaths };
}

async function saveSettings() {
  const d = ui.draft;
  if (![d.exploreMinFiles, d.onboardMinFiles, d.overviewEvery].every(v => /^\d+$/.test(v.trim()))) return toast('數字欄位要填 0 以上的整數。', true);
  try {
    await api('PUT', 'settings', settingsPatch(d));
    ui.draft = null;
    await refresh(true);
    toast('設定已儲存並套用。');
  } catch (e) { toast(e.message, true); }
}

function renderSettings(s) {
  if (!ui.draft) ui.draft = draftFrom(s.settings);
  const d = ui.draft;
  const dirty = JSON.stringify(settingsPatch(d)) !== JSON.stringify(settingsPatch(draftFrom(s.settings)));
  const set = fn => e => { fn(e.target.value); renderBarOnly(); };
  const addPath = () => {
    const p = d.newPath.trim();
    if (!p) return;
    if (!d.extraPaths.includes(p)) d.extraPaths.push(p);
    d.newPath = '';
    render();
  };
  const bar = () => saveBar(s, { dirty, dirtyText: '有修改還沒儲存', cleanText: '沒有還沒儲存的修改', saveLabel: '儲存並套用',
    onSave: saveSettings, onDiscard: () => { ui.draft = null; render(); } });
  function renderBarOnly() {
    const next = JSON.stringify(settingsPatch(d)) !== JSON.stringify(settingsPatch(draftFrom(s.settings)));
    if (next !== dirty) render();
  }

  return h('main', { class: 'page narrow' },
    h('h1', null, '設定'),
    h('p', { class: 'lead' }, '每一項都寫了它會改變什麼。不確定就維持預設，預設值適合大多數專案。這些設定存在 ', h('code', null, '.guardian/config.json'), '，是保護檔案，要解鎖才能修改。',
      s.unlockHistory.length ? ` 最近在這裡解鎖的時間：${s.unlockHistory.map(time).join('、')}。不是你按的話，代表有別人或 AI 動過設定。` : ''),
    h('section', { class: 'card' }, h('h2', null, 'AI 的行為'),
      h('div', { class: 'setting' },
        h('div', { class: 'setting-text' }, h('strong', null, '編輯鎖'),
          h('span', { class: 'muted' }, '沒有任務時，把專案檔案設成唯讀。AI 一改就會被擋下，只能先開任務。適合常常「討論完就直接動手」的模型。'),
          h('span', { class: 'muted small' }, '影響：你自己手動改檔也會被擋，要先開任務或暫時關閉。擋不住新增檔案。')),
        h('button', { type: 'button', class: 'switch', role: 'switch', 'aria-checked': String(d.editLock), 'aria-label': '編輯鎖',
          onclick: () => { d.editLock = !d.editLock; render(); } }, h('i', { 'aria-hidden': 'true' }), h('span', null, d.editLock ? '已開啟' : '已關閉'))),
      h('div', { class: 'setting' },
        h('label', { class: 'setting-text', for: 'explore' }, h('strong', null, '多少檔案以上，請 AI 派子代理去探索'),
          h('span', { class: 'muted' }, '專案長大後，AI 自己一個一個讀檔會把記憶用光、越改越差。超過這個數量，流程會提醒它把「找程式碼」交給子代理。填 0 停用。'),
          h('span', { class: 'muted small' }, `這個專案目前有 ${s.ownFiles} 個自己的檔案。`)),
        h('div', { class: 'row' }, h('input', { id: 'explore', class: 'field num', inputmode: 'numeric', value: d.exploreMinFiles, oninput: set(v => { d.exploreMinFiles = v; }) }), h('span', { class: 'muted' }, '個檔案'))),
      h('div', { class: 'setting' },
        h('label', { class: 'setting-text', for: 'onboard' }, h('strong', null, '多少檔案以上，算是既有專案'),
          h('span', { class: 'muted' }, '只在專案脈絡文件還是空白時有用。既有專案由 AI 先讀程式再請你糾正；新專案由 AI 先問你想做什麼。填 0 一律當新專案。')),
        h('div', { class: 'row' }, h('input', { id: 'onboard', class: 'field num', inputmode: 'numeric', value: d.onboardMinFiles, oninput: set(v => { d.onboardMinFiles = v; }) }), h('span', { class: 'muted' }, '個檔案'))),
      h('div', { class: 'setting' },
        h('label', { class: 'setting-text', for: 'overview' }, h('strong', null, '每做完幾個功能，提醒整體看一次'),
          h('span', { class: 'muted' }, '功能是一個一個加上去的，每次只看當下那一塊。做到這個數量後，下一次開任務前 AI 會先問你：要不要整體看一次有沒有該整合、該清掉的地方。它只會列清單給你挑，不會直接改。填 0 停用。'),
          h('span', { class: 'muted small' }, `上次檢視之後已經做完 ${s.settings.overviewCount} 個。`)),
        h('div', { class: 'row' }, h('input', { id: 'overview', class: 'field num', inputmode: 'numeric', value: d.overviewEvery, oninput: set(v => { d.overviewEvery = v; }) }), h('span', { class: 'muted' }, '個功能'))),
      h('div', { class: 'setting' },
        h('div', { class: 'setting-text' }, h('strong', null, '你用的 AI 工具'),
          h('span', { class: 'muted' }, '流程說明會寫進每個工具各自會讀的位置。要加選，在終端機重新執行 guardian install。')),
        h('div', { class: 'chips' }, s.settings.ides.length ? s.settings.ides.map(x => h('span', { class: 'chip' }, x)) : h('span', { class: 'muted' }, '沒有指定')))),
    h('section', { class: 'card' }, h('h2', null, '檢查'),
      h('div', { class: 'setting' }, h('div', { class: 'setting-text' }, h('strong', null, 'Smoke test 指令'),
        h('span', { class: 'muted' }, '每次自我檢查都會執行。指令成功代表「至少沒壞」。沒設定的話，檢查只比對改動範圍，不會真的跑程式。'),
        h('div', { class: 'stack' }, d.smoke.map((row, i) => h('div', { class: 'smoke-row' },
          h('input', { class: 'field name', 'aria-label': `第 ${i + 1} 條的名稱`, placeholder: '名稱', value: row.name, oninput: set(v => { row.name = v; }) }),
          h('input', { class: 'field mono cmd', 'aria-label': `第 ${i + 1} 條的指令`, placeholder: '指令', value: row.command, oninput: set(v => { row.command = v; }) }),
          h('button', { type: 'button', class: 'btn', onclick: () => { d.smoke.splice(i, 1); render(); } }, '移除')))),
        h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn', onclick: () => { d.smoke.push({ name: '', command: '' }); render(); } }, '加一條指令')),
        s.settings.smokeManual.length ? h('span', { class: 'muted small' }, `另有 ${s.settings.smokeManual.length} 項只能由人確認的項目（${s.settings.smokeManual.join('、')}），這裡不會動到。`) : null)),
      h('div', { class: 'setting' }, h('div', { class: 'setting-text' }, h('strong', null, '不准 AI 修改的路徑'),
        h('span', { class: 'muted' }, 'AI 改到這些檔案，檢查一定不過。放你不想被動到的東西：正式環境的參數、授權檔。灰色的是 guardian 自己需要的，不能移除。資料夾以 / 結尾。'),
        h('div', { class: 'chips' },
          s.settings.protectedPaths.filter(p => p.locked).map(p => h('span', { class: 'chip' }, p.path)),
          d.extraPaths.map((p, i) => h('span', { class: 'chip own' }, p, h('button', { type: 'button', onclick: () => { d.extraPaths.splice(i, 1); render(); } }, '移除')))),
        h('div', { class: 'row' },
          h('input', { class: 'field mono', 'aria-label': '要保護的路徑', placeholder: '例如 config/prod.json', value: d.newPath,
            oninput: e => { d.newPath = e.target.value; }, onkeydown: e => { if (e.key === 'Enter') addPath(); } }),
          h('button', { type: 'button', class: 'btn', onclick: addPath }, '加入'))))),
    h('section', { class: 'card' }, h('h2', null, '解除安裝'),
      h('p', { class: 'muted' }, '把 guardian 從這個專案拿掉。只是不想被擋的話不用解除安裝，把上面的編輯鎖關掉就好。'),
      !ui.uninstall
        ? h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn', onclick: () => api('GET', 'uninstall').then(p => { ui.uninstall = p; render(); }).catch(e => toast(e.message, true)) }, '看看會移除什麼'))
        : [h('pre', { class: 'plan' }, ui.uninstall.text),
          ui.uninstall.blocker ? h('p', { class: 'notice warn' }, `現在還不能解除安裝：${ui.uninstall.blocker}`)
            : !s.unlocked ? h('p', { class: 'notice' }, '要解除安裝，先按頁面底部的「解鎖修改」。')
              : h('div', { class: 'row' },
                h('button', { type: 'button', class: 'btn danger', onclick: () => doUninstall(false) }, '解除安裝，保留我的文件'),
                h('button', { type: 'button', class: 'btn', onclick: () => doUninstall(true) }, '連專案脈絡文件與架構圖也移除'))]),
    bar());
}

/* ---------- Playbook 與提示詞 ---------- */

/** playbook 照使用的先後排，不照檔名。 */
function ordered(playbooks) {
  const order = Object.keys(PLAYBOOK_INFO);
  const rank = x => (order.includes(x.id) ? order.indexOf(x.id) : order.length);
  return [...playbooks].sort((a, b) => rank(a) - rank(b));
}

function allPrompts() {
  const p = ui.prompts;
  return [...ordered(p.playbooks), ...p.fixed, ...p.messages];
}

function pickPrompt(item) {
  ui.promptId = `${item.kind}:${item.id}`;
  ui.promptText = item.text;
  ui.showDefault = false;
  render();
}

async function savePrompt(item, text) {
  try {
    await api(text === null ? 'DELETE' : 'PUT', `prompts/${item.kind}/${item.id}`, text === null ? undefined : { text });
    ui.prompts = await api('GET', 'prompts');
    ui.promptText = allPrompts().find(x => `${x.kind}:${x.id}` === ui.promptId).text;
    await refresh(true);
    toast(text === null ? '已還原成預設內容。' : '已儲存。下一次 AI 取用時生效。');
  } catch (e) { toast(e.message, true); }
}

function renderPrompts(s) {
  if (!ui.prompts) {
    api('GET', 'prompts').then(p => { ui.prompts = p; render(); }).catch(e => toast(e.message, true));
    return h('main', { class: 'page' }, h('p', { class: 'muted' }, '讀取中'));
  }
  const all = allPrompts();
  if (!ui.promptId) { ui.promptId = `${all[0].kind}:${all[0].id}`; ui.promptText = all[0].text; }
  const item = all.find(x => `${x.kind}:${x.id}` === ui.promptId);
  const info = item.kind === 'playbook' ? (PLAYBOOK_INFO[item.id] || [item.title, 'AI 執行這份 playbook 時。', '決定 AI 這件事怎麼做。'])
    : item.kind === 'agents' ? [item.title, '每次開新對話，AI 工具會自動載入。', '這一段由 guardian 依設定產生，不能在這裡改。開關選用功能（例如編輯鎖）時它會跟著變。']
      : [item.title, item.when || 'AI 的操作被 guardian 擋下的當下。', '決定 AI 被擋下後怎麼修正。固定四段：哪裡沒過（what）、為什麼（why）、下一步（next）、禁止的捷徑（forbidden）。'];
  const dirty = item.editable && ui.promptText !== item.text;
  const entry = x => h('button', { type: 'button', class: 'item', 'aria-pressed': String(x === item), onclick: () => pickPrompt(x) },
    h('span', { class: 'item-text' }, h('b', null, x.kind === 'playbook' ? (PLAYBOOK_INFO[x.id] || [x.title])[0] : x.title), h('span', null, x.kind === 'message' ? x.id : x.path)),
    x.overridden && h('span', { class: 'tag warn' }, '已調整'));
  const q = ui.filter.trim().toLowerCase();
  const shown = ui.prompts.messages.filter(x => !q || x.id.toLowerCase().includes(q) || x.title.toLowerCase().includes(q));

  return h('main', { class: 'page' },
    h('h1', null, 'Playbook 與提示詞'),
    h('p', { class: 'lead' }, '這些是 guardian 在各個時機交給 AI 讀的文字。預設內容已經實測過；你的團隊有自己的做法時，在這裡改成你們的版本。改過的會另存一份，隨時可以還原。'),
    h('div', { class: 'split' },
      h('nav', { class: 'card list', 'aria-label': '提示詞清單' },
        h('h2', null, '做法（playbook）'), ordered(ui.prompts.playbooks).map(entry),
        ui.prompts.fixed.length ? [h('h2', null, '每次對話都會讀'), ui.prompts.fixed.map(entry)] : null,
        h('h2', null, `被擋下時的訊息（${ui.prompts.messages.length} 則）`),
        h('input', { class: 'field', 'aria-label': '搜尋訊息', placeholder: '搜尋訊息', value: ui.filter,
          oninput: e => { ui.filter = e.target.value; const pos = e.target.selectionStart; render(); const f = document.querySelector('.list input'); f.focus(); f.setSelectionRange(pos, pos); } }),
        MESSAGE_GROUPS.map(([id, label]) => {
          const inGroup = shown.filter(x => (x.group || 'any') === id);
          return inGroup.length ? [h('h3', null, `${label}（${inGroup.length}）`), inGroup.map(entry)] : null;
        })),
      h('section', { class: 'card editor' },
        h('div', { class: 'row' }, h('h2', null, info[0]),
          h('span', { class: item.overridden ? 'tag warn' : 'tag' }, !item.editable ? '不能在這裡修改' : item.overridden ? '已調整，和預設不同' : '使用預設')),
        h('div', { class: 'about' },
          h('div', null, h('h3', null, 'AI 什麼時候會讀到'), h('p', null, info[1])),
          h('div', null, h('h3', null, item.editable ? '改它會影響什麼' : '說明'), h('p', null, info[2]))),
        h('label', { for: 'editor', class: 'small muted' }, item.kind === 'message' ? '內容（每一段以「段落名稱: 」開頭）' : '內容（Markdown）'),
        h('textarea', { id: 'editor', class: 'field', spellcheck: 'false', readonly: !item.editable, value: ui.promptText,
          oninput: e => { const was = dirty; ui.promptText = e.target.value; if ((ui.promptText !== item.text) !== was) { const pos = e.target.selectionStart; render(); const t = document.getElementById('editor'); t.focus(); t.setSelectionRange(pos, pos); } } }),
        item.editable && h('div', { class: 'row' },
          h('span', { class: 'muted small' }, '儲存到 ', h('code', null, item.path)),
          h('button', { type: 'button', class: 'btn', onclick: () => { ui.showDefault = !ui.showDefault; render(); } }, ui.showDefault ? '收起預設內容' : '看預設內容'),
          h('button', { type: 'button', class: 'btn', disabled: !dirty, onclick: () => { ui.promptText = item.text; render(); } }, '放棄修改')),
        ui.showDefault && h('textarea', { class: 'field', readonly: true, 'aria-label': '預設內容', value: item.defaultText }))),
    item.editable ? saveBar(s, { dirty: dirty || item.overridden, dirtyText: dirty ? '有修改還沒儲存' : '這一份和預設不同', cleanText: '這一份使用預設內容',
      saveLabel: dirty ? '儲存' : '還原成預設', onSave: () => savePrompt(item, dirty ? ui.promptText : null) }) : null);
}

/* ---------- 主流程 ---------- */

function render() {
  const s = ui.state;
  const view = document.getElementById('view');
  if (ui.removed) {
    view.replaceChildren(h('main', { class: 'page narrow' }, h('h1', null, '已解除安裝'),
      h('p', { class: 'lead' }, ui.removed.commit ? `移除的內容提交在 ${ui.removed.commit}（只在這台電腦，還沒送出）。反悔的話，請 AI 幫你還原這一筆 commit。` : '沒有需要提交的變更。'),
      ui.removed.kept.length ? h('p', null, `保留了：${ui.removed.kept.join('、')}`) : null,
      h('p', { class: 'muted' }, '控制台已經關閉，可以把這個分頁關掉。')));
    return;
  }
  if (!s) { view.replaceChildren(h('main', { class: 'page' }, h('p', { class: 'muted' }, '讀取中'))); return; }
  document.getElementById('project').textContent = s.branch ? `${s.project}，分支 ${s.branch}` : s.project;
  for (const a of document.querySelectorAll('.sections a')) {
    if (a.dataset.tab === ui.tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  const scroll = window.scrollY;
  // 整頁重畫時保留左側清單捲到哪裡，否則每點一則都會跳回最上面
  const oldList = view.querySelector('.list');
  const listScroll = oldList ? oldList.scrollTop : 0;
  ui.dirty = false;
  view.replaceChildren(ui.tab === 'settings' ? renderSettings(s) : ui.tab === 'prompts' ? renderPrompts(s) : renderFlow(s));
  window.scrollTo(0, scroll);
  const newList = view.querySelector('.list');
  if (newList) newList.scrollTop = listScroll;
}

async function refresh(force) {
  if (ui.removed) return;
  try {
    const s = await api('GET', 'state');
    const json = JSON.stringify(s);
    if (!force && json === ui.stateJson) return;
    const moved = ui.state && currentKey(ui.state) !== currentKey(s);
    ui.state = s;
    ui.stateJson = json;
    if (!s.unlocked && ui.key) { ui.key = ''; sessionStorage.removeItem(KEY_STORE); }
    if (moved) ui.selected = null;
    // 正在打字時不重畫表單，免得游標跳掉；工作流程分頁隨時更新
    const typing = document.activeElement && ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName);
    if (force || ui.tab === 'flow' || !typing) render();
  } catch (e) {
    if (!ui.state) document.getElementById('view').replaceChildren(h('main', { class: 'page' }, h('p', { class: 'notice warn' }, `讀不到專案狀態：${e.message}`)));
  }
}

function route() {
  const tab = location.hash.slice(1);
  ui.tab = ['flow', 'settings', 'prompts'].includes(tab) ? tab : 'flow';
  ui.unlocking = false;
  render();
  window.scrollTo(0, 0);
}

// 有修改還沒儲存就要離開或重新整理時，瀏覽器會先問一次
window.addEventListener('beforeunload', e => { if (ui.dirty) { e.preventDefault(); e.returnValue = ''; } });
window.addEventListener('hashchange', route);
route();
refresh(true);
setInterval(() => { if (!document.hidden) refresh(false); }, POLL_MS);
