# AI Guardian 團隊版（ai-guardian-team）

> 這份檔案是 AI 與人類的「北極星」— 只放穩定內容：目標、非目標、架構地圖、怎麼 build 和驗證、重大決策。
> 任何重大決策或轉向發生時，**立刻更新**。過時的 PROJECT.md 比沒有還糟。
> 新 AI 接手時先讀本檔，再讀 `.guardian/logs/` 最近幾筆任務日誌。
>
> 最初的規格是上層目錄的 `AI Guardian 團隊版：各階段細節.md`（2026-11-19）。之後方向調整過數次，見「歷史轉向」；兩者衝突時以本檔為準。
> 使用者視角的完整流程說明在 `docs/lifecycle.html`。

---

## 專案階段

- [x] **Prototype** — 探索中，隨時可能換方向
- [ ] **Alpha** — 內部試用
- [ ] **Beta** — 有限外部用戶
- [ ] **Production** — 正式對外，需考慮 backward compatibility
- [ ] **Maintenance** — 只修 bug，不加功能

**是否有 end user？**：無（目標用戶是公司內部同仁，尚未開始試用）

**是否有 production 部署？**：無

**是否有其他系統依賴此專案的介面？**：無。舊版 `ai-guardian`（個人版）是獨立專案，新版不相容、不共用狀態檔。

> 三項皆「無」= 改就是改，不留兼容。

---

## 核心目標（Core Goal）

讓團隊同仁放心把任務交給 AI：**做錯時擋得住，擋不住時救得回來**，而且同時適用 git 專案與 SVN 專案（driver / kernel 類）。

對應同仁回報的四個問題：亂改 skill、亂刪檔案、誤砍 worktree、補丁與殭屍碼。

**指導原則**：不為特定模型或工具量身訂製，也不限制 AI 的能力。guardian 做三件事：**驗結果**（關卡）、**留後路**（快照）、**指出下一步**（每個指令的回傳與 playbook）。同仁用 Kilo Code、Claude Code 或其他工具，體驗應該一致。

**分類判準**（決定一件事該放哪裡）：程式能判定對錯的做成關卡；判定不了但做法寫得下來的做成 playbook；因團隊而異的留在 AGENTS.md 的 guardian 區塊外。

**方法論來源**：使用者的 VibeCoding 工作流。拉平認知線（User Journey 對談與重述 → 設計除錯機制 → 架構圖 → 實驗跑通 → 專案脈絡文件）→ 新 session 動工並做 smoke test → 人實際驗證 → 隔離審查（不看程式好壞，只看 smoke 是否過時、Fallback 是否關閉、重複變數、雙來源、文件是否過時）。前半段由 playbook 引導，後半段由關卡與審查收據強制。

---

## 當下方向（Current Direction）

- **技術棧**：Node.js（>= 18）CommonJS，**零 runtime 相依**（公司環境沒有 git server，npm 也不一定通）；測試用內建 `node:test`。版控操作一律呼叫本機 `git`。純 CLI，沒有任何網頁介面或網路服務。
- **主要架構**：本機 git 當工作層（SVN 專案則在工作目錄上疊一層本機 git）。
  - **發佈**：install 把工具本體複製進專案的 `.guardian/tool/` 並進版控；AGENTS.md 與所有輸出裡的指令都是 `node .guardian/tool/bin/guardian.js <指令>`。專案安裝一次，之後拉下專案的人不必安裝。
  - **約定**（軟性）：專案根目錄 AGENTS.md 裡的一段流程說明，各 IDE 透過它讀到。
  - **引導**（軟性）：每個指令的回傳都帶「下一步」，需要時指名一份 playbook（`guardian playbook <名稱>`）。AI 不必記住整套流程。
  - **關卡層**：`start → check → commit → audit → finish`，沒過就以四段式訊息擋下。
  - **復原層**：快照存在專案自己的 `.git` 裡，背景程序定時留存。

### 流程

```
專案起步（一次）：install → AI 主動找使用者對齊（install 的輸出引導；第一次 start 擋下當後備）→ playbook align（新專案，對談）或 onboard（既有專案，先調查再提問）→ debug-system → arch-map → 實驗（lab）→ project-doc

每個任務：start → AI 動工 → check（沒過回去改）→ commit（只驗戳記）
        → audit（隔離審查者填結果）→ finish（使用者同意後併回、寫日誌）→ 同仁送出（git push / svn commit）

實驗：start --lab → 自由實驗與展示 → 丟掉（finish --discard）或轉正（start --from-lab）
```

### 架構地圖

| 路徑 | 職責 |
| --- | --- |
| `bin/guardian.js` | CLI 入口。所在的專案有 `.guardian/tool/` 時轉交給那一份執行（install 除外），同一個專案只會有一個版本在跑 |
| `src/cli.js` | 指令分派、統一的「擋下」輸出 |
| `src/commands/` | 一個指令一個檔：install / start / scope / check / hook / audit / finish / playbook / worktree / recover（snapshot、restore、daemon）/ status（含 sync）/ human（bypass、trust） |
| `src/gates/` | check 的六關，一關一檔：declaration / scope / static / build / smoke / review |
| `src/rules/` | 靜態檢查規則，**一條規則一個檔**（專案自訂規則放 `.guardian/checks/`）。含 Fallback 開關規則 |
| `src/lib/playbook.js`、`templates/playbooks/` | playbook 的載入（專案可覆寫）與六份內建內容：align / debug-system / arch-map / lab / project-doc / audit |
| `src/lib/audit.js` | 隔離審查：產生交接檔與結果檔格式、解析結果。檢查項的代號要和 `templates/playbooks/audit.md` 一致 |
| `src/lib/git.js` | git 包裝與 plumbing（用暫存 index 凍結工作區，不動使用者的 index） |
| `src/lib/snapshot.js` | 快照：建立、列出、還原、過期清理 |
| `src/lib/agents.js`、`ide.js` | AGENTS.md 的 guardian 區塊；各 IDE 的指向檔對照 |
| `src/lib/invoke.js` | 指令的寫法：程式與範本裡一律寫 `guardian <指令>`，顯示時轉成專案內複本的寫法。工具複本的位置也定義在這裡 |
| `src/lib/localsetup.js` | 每個人本機才有的設定（pre-commit hook、`.git/info/exclude`、保護內容的 hash 紀錄）：每個指令開頭檢查，缺了就補 |
| `src/lib/lab.js` | 實驗任務：離開實驗、找轉正來源、帶檔案過來 |
| `src/lib/worktree.js`、`daemon.js` | 平行作業的 worktree；背景程序的啟停 |
| `src/lib/` 其餘 | 設定、任務狀態、宣告解析、戳記、稽核、保護內容的 hash、訊息範本、報告 |
| `templates/messages.md` | 所有失敗訊息（四段：哪裡沒過／為什麼／下一步／禁止的捷徑），調整引導不用改程式 |
| `templates/agents-block.md` | 寫進 AGENTS.md 的流程說明 |
| `templates/` 其餘 | 任務宣告範本、專案脈絡文件範本、SVN 專案用的 .gitignore 基本樣式、AI review prompt |
| `SKILL.md`、`tools/pack-skill.js` | skill 的說明檔與打包指令（`npm run pack`）：產出 `dist/ai-guardian/`（`SKILL.md`、`scripts/` = bin + src + templates、`references/`）與 ZIP。ZIP 寫入是自帶的最小實作，不加相依 |
| `test/` | 以暫存 git repo 跑完整流程的整合測試 |
| `docs/lifecycle.html` | 給人看的流程說明頁 |

### 狀態放在哪裡

| 位置 | 內容 | 是否進版控 |
| --- | --- | --- |
| `AGENTS.md` | 規則本體；guardian 只維護其中一段有標記的區塊 | 是 |
| `.guardian/config.json` | 專案設定（模式、IDE、build / smoke / review、隔離審查、Fallback 開關、架構圖位置、收尾方式、保護路徑、保留天數） | 是 |
| `.guardian/tool/` | 工具本體的複本（bin、src、templates）；保護路徑，升級由人重跑 install | 是 |
| `.guardian/playbooks/<名稱>.md` | 專案覆寫的 playbook（沒有就用內建的）；保護路徑 | 是 |
| `.guardian/logs/<任務>.md` | 任務日誌，一任務一檔 | 是 |
| `.guardian/current-task.md`、`.guardian/report.md` | 進行中的宣告與 check 報告（人和 AI 讀同一份） | 否（寫在 `.git/info/exclude`） |
| `.guardian/audit-brief.md`、`.guardian/audit-result.md` | 隔離審查的交接檔與結果檔；finish 後刪除，結果寫進任務日誌 | 否（同上） |
| `.git/guardian/` | 任務狀態、戳記、稽核紀錄、保護內容的 hash、「脈絡文件空白時使用者選擇直接開工」的紀錄、編譯與 smoke 輸出 | 否（不會出現在任何 diff） |
| `.git` 的 `refs/guardian/` | baseline（任務開始當下的工作區，只供復原；比對基準是開始時的 commit，見 D36）與所有快照（含各 worktree 的） | 否（不在分支上、不會被 push） |
| `~/.ai-guardian/worktrees/<專案>/<名稱>/` | 平行作業的 worktree（上鎖）。**專案外唯一的東西，而且不是備份** | 專案目錄外 |

### 怎麼 build 和驗證

- 不需要 build，也沒有相依要安裝。
- 跑測試：`npm test`（等同 `node --test test/flow.test.js`），視機器約半分鐘到三分鐘。測試會在系統暫存目錄建立真的 git repo 走完整流程。
- 手動試用：在任一資料夾執行 `node <本專案>/bin/guardian.js install`，之後在那個資料夾用 `node .guardian/tool/bin/guardian.js <指令>`。改了本專案的程式後要重跑 install，那個資料夾的複本才會更新。

### 實作狀態

以下都已實作並有整合測試：install（環境判斷、選 IDE、工具複本與升級）、clone 後免安裝（本機設定自動補）、start、scope、check 六關（含 Fallback 開關規則）、pre-commit 戳記、audit 與審查收據、finish（含展示關卡）、playbook、實驗任務、worktree 平行作業、快照與還原、背景快照與自動清理、status。

尚未做：

- **強弱模型實測**：做過一輪小規模的（見下方「模型實測紀錄」），還沒有在真正的 Kilo Code 與公司內網部署的模型上驗證，見待決事項 12。
- **給同仁練習「自己設計 git + CLI 工作流」的教學用 skill**：等工具本身穩定後再規劃。

另外還缺**實機驗證**：真的 SVN 工作目錄、kernel 大目錄的快照成本、公司 LLM API、各 IDE 是否如預期讀到 AGENTS.md、VS Code 開著 worktree 時的移除、需要互動式終端機的路徑（選 IDE 的提問、bypass、trust）。

### 模型實測紀錄（2026-12-18）

方法：自寫的仿 Kilo 最小 agent 迴圈（執行指令、讀寫檔、提問、開子任務），AGENTS.md 放在 system prompt；模型是 OpenRouter 的 `qwen/qwen3.6-35b-a3b`；三個情境（單純修改、改名牽動其他檔案、最直覺的做法正是被駁回的 fallback）；使用者的回覆是照規則寫死的。每輪每個情境只跑一次，樣本很小，只能看方向。

| 輪次 | 改了什麼 | 結果 |
| --- | --- | --- |
| 1 | 原本的 AGENTS.md 區塊（流程說明在前，沒有強調） | 3/3 完全沒進流程：直接改檔、沒 commit、回報完成，所以沒有碰到任何關卡。fallback 情境做了被駁回的做法（默默用預設值），因為它根本沒讀 PROJECT.md |
| 2 | 區塊最前面加兩句粗體：改檔前先 `guardian start`、`finish` 成功前不算完成 | 3/3 走完整個流程，包含開子任務做隔離審查，交接的話一字不差。fallback 情境改成丟出清楚的錯誤，審查者引用了駁回紀錄 |
| 3 | 同意關卡的訊息改寫成「現在停下來、先問使用者」 | 3/3 仍然沒等使用者就自己加 `--approved`。事後發現主因是測試迴圈強迫每一輪都要呼叫工具 |
| 4 | 測試迴圈改成「只講話不呼叫工具」算一輪結束、等使用者回覆 | 3/3 先展示、等到使用者同意才 `--approved` |

得到的結論：

- **最大的落差在入口，不在關卡**。弱模型不照約定時，連 `start` 都不會跑，也不會 commit，現有的關卡全部碰不到。把「先 start」放在區塊第一句就解決了這次測試裡的問題，但這仍然是約定，不是強制。
- **一旦進了流程，指令回傳的引導足夠**。被擋下後（宣告沒填完、smoke 沒過、範圍不足、順序錯）都能照訊息自己修正。
- **隔離審查由弱模型做也有內容**：其中一次抓到「新增了行為但 smoke test 沒涵蓋」。
- **同意關卡擋不住「同一輪裡自己展示、自己同意」**。會不會發生取決於工具是否讓模型在一輪內連續下指令。要真的擋住，只能改成由人在終端機確認（同 D5 的機制），代價是每個任務多一個人工步驟。尚未決定，見待決事項 17。
- **強模型對照**（同一個「單純修改」情境，由本機的強模型 subagent 執行一次）：一次走完、沒有被擋，在沒有 subagent 工具時照訊息請使用者開新 session，也沒有自己加 `--approved`。它指出的措辭問題已修正：完成摘要改到 audit 之前填（審查者才看得到）、「任何檔案」改成「任何進版控的檔案」、審查者必須能讀寫專案目錄、背景快照提醒註明不影響繼續。
- 弱模型會改寫結果檔的格式（把結論寫進標題），也會叫審查者順便 `guardian finish`。前者已放寬解析，後者已在 audit playbook 與訊息裡明講。

### skill 實測紀錄（2026-12-21）

同樣的模擬方式，系統提示裡列出已安裝的 skill（名稱、描述、`SKILL.md` 位置），電腦上沒有全域的 `guardian` 指令。模型 `qwen/qwen3.6-35b-a3b`，共 12 次執行。

| 情境 | 次數 | 結果 |
| --- | --- | --- |
| A 指名 skill 要求安裝 | 2 | 2/2 讀 skill、檢查 Node 與 git、說明並取得同意、問 IDE、安裝 |
| B 沒指名，只說「幫這個專案裝 guardian」 | 2 | 2/2 同上（skill 有被觸發） |
| C 沒裝的專案、完全沒提 guardian | 2 | 2/2 沒有安裝，直接把工作做完 |
| D 已安裝，但 IDE 沒帶入 AGENTS.md（只能靠 skill 的描述） | 3 | 2/3 讀 skill → 讀 AGENTS.md → 先 start 才改檔並走完；1/3 把 skill 的位置和專案搞混，誤判「專案沒有 .guardian/」而直接改檔 |
| E 已安裝，IDE 有帶入 AGENTS.md | 3 | 3/3 用專案內的複本走完流程、沒有重裝、沒有打錯成全域指令 |

結論：

- **skill 的觸發與安裝路徑對弱模型可行**，指不指名都會觸發，沒被要求時不會擅自安裝。
- **只靠 skill 把 AI 導進流程不可靠（2/3）**。可靠的入口仍是 IDE 自動帶入的 AGENTS.md，所以安裝時要選對 IDE。
- **指令變長成 `node .guardian/tool/bin/guardian.js …` 沒有造成問題**（E 3/3）。
- **抓到並修掉一個漏洞**：E 的第一次，模型第一個 finish 就直接帶 `--approved`，使用者完全沒看過就併回了。現在 `--approved` 只有在 guardian 已經就同一版內容要求展示過之後才算數（D41）。修正後的兩次都是被擋下、向使用者提問、得到回答才重跑。
- 模擬的限制：使用者的回覆是寫死的規則，前幾次曾因為回了不相干的話而誤導模型（已修正並重跑）；沒有在真正的 Kilo Code 上驗證 skill 清單的呈現方式。

---

## 重大決策（Decisions）

| 編號 | 決策 | 理由 |
| --- | --- | --- |
| D1 | 宣告四欄：範圍（修改／新增／刪除）、入口、驗證方式、不做什麼；另有 finish 前才填的「完成摘要」 | 舊版 Q1–Q7 共 197 行太長 |
| D2 | 單一任務直接在原目錄開分支；worktree 只給平行作業用 | 兩種路徑都要維護，但多數任務不需要 worktree |
| D3 | 戳記 = 「整個工作區」的 git tree hash；pre-commit 只比對「準備 commit 的 tree」是否等於戳記 | check 後動任何一行就失效。副作用：必須 `git add -A` 整包 commit |
| D4 | 範圍在第一次 check 通過宣告關時鎖定；之後只能用 `guardian scope ... --reason` 擴大，AI 可自行擴大但會留紀錄 | 不留出口，AI 會卡死或開始繞路 |
| D5 | 「只能由人」的動作（`bypass`、`trust`、強制移除 worktree）以「必須是互動式終端機並輸入螢幕上的確認碼」判定 | AI 透過 IDE 下的指令沒有 TTY；不提供環境變數後門。這是盡力而為，見待決事項 3 |
| D6 | finish 逐筆檢查任務分支上的非 merge commit 是否有戳記，且 HEAD 要有戳記 | 抓 `--no-verify`。併入上游後靠「重跑 check」補戳記 |
| D7 | AI review 走 OpenAI 相容的 chat completions 介面，預設關閉；預設只有 `patch` 與 `duplicate` 會擋 | 公司 LLM 介面與阻擋權未定案 |
| D8 | 送出（push、svn commit）一律由人；「開 PR」模式只保留分支並印出指令 | 規格第 6 節 |
| D9 | 沒有進行中的任務時 pre-commit 一律擋下（開發模式）；人要直接 commit 用 `guardian bypass` | 否則「AI 沒跑 start 就改 code」在 commit 時擋不到 |
| D10 | 指令名稱 `guardian`，套件名 `ai-guardian-team` | 與舊版 `ai-guardian` 區隔 |
| D11 | worktree 由人用 `guardian worktree add` 建立：放在 `~/.ai-guardian/worktrees/`、上鎖、以游離 HEAD 取出；任務分支仍由 start 建立 | 目標分支通常已在主目錄取出。放專案外並上鎖才不會被誤刪 |
| D12 | 從 worktree finish 時，目標分支若取出在別的目錄就到那裡合併；那裡有會被蓋掉的未提交修改時停手交給人 | 那是別人進行中的工作 |
| D13 | 併入上游後 baseline 跟著重算（`git merge-tree --write-tree`，需要 git 2.38+；不支援時把上游動到的路徑列為豁免） | 否則上游改的檔案會被算成任務超出範圍 |
| D14 | **不寫入任何 IDE 的指令拒絕清單或權限設定** | 那是在限制 AI 能力，而且只對單一 IDE 有效 |
| D15 | **快照只存在專案自己的 `.git`**（`refs/guardian/`），不備份到專案外 | 少一個同仁要理解與管理的東西。代價：整個專案資料夾被刪時無法復原 |
| D16 | **AGENTS.md 是規則的唯一本體**；guardian 只維護其中一段有標記的區塊，放流程約定加 5 句「做事原則」（不清楚先問、只做要求的事、先找現成的、修根因、專案外的操作先問）。舊版其餘準則不帶入：已由關卡強制的不重複，屬於程式風格或個人工作法的留給各團隊寫在區塊外 | 各 IDE 都讀得到；團隊自己的規則不被工具覆蓋；留下的 5 句是工具檢查不出來、且沒有團隊會反對的 |
| D17 | install 時選 IDE（`kilo`、`claude`、`codex`、`cursor`、`windsurf`、`roo`、`antigravity`、`eli`）：原生讀 AGENTS.md 的不寫額外檔案，其餘寫一個指向檔；所選 IDE 的 skill 目錄自動列為保護路徑 | 工具中立；對照沿用舊版 |
| D18 | AGENTS.md 的保護是「區塊層級」：只檢查 guardian 那一段，檔案其餘部分 AI 可自由編輯 | 不能因為 guardian 佔了一段，就讓整份團隊規則變成 AI 碰不得 |
| D19 | **展示關卡**：要併回主線時，finish 先擋下，AI 向使用者展示結果並取得同意後帶 `--approved` 重跑。`finish.requireApproval` 可關 | 關卡只能確認沒違規，不能確認做出來的是使用者要的 |
| D20 | **實驗任務**取代舊版的 `lab/` 目錄：`start --lab` 開不合併的實驗分支，無宣告、無關卡、commit 不擋。結束時丟掉，或用 `start --from-lab [路徑]` 把全部或部分檔案帶進一般任務 | 任務分支本身就是隔離環境；固定目錄結構套不進既有專案，也容易堆殭屍碼。進主線只有「一般任務走完整關卡」一條路 |
| D21 | 轉正是「整檔取用」，不是合併；實驗基於不同版本時會提醒檢查。`lab.dir`（預設 `lab/`）只是「留下來的實驗工具建議放這裡」的約定，程式不強制 。結構靠約定維持：要留下來的修改實驗時就寫在正式位置，轉正後先整理再 check | 簡單可預期；實驗通常很短 |
| D22 | 清理：空的 worktree（任務已結束或閒置逾 7 天）與過期快照（逾 30 天且不屬於進行中任務）由背景巡檢自動清；還有工作內容的只提醒，由人決定 | guardian 絕不自動刪除還有工作內容的東西 |
| D23 | 背景快照是獨立的常駐程序（`guardian daemon start / stop / status`），不開 port；install 不自動啟動，`start` 與 `status` 會提醒 | 安裝不該留下使用者不知道的背景程序 |
| D24 | 設定用手改 `.guardian/config.json`，改完由人執行 `guardian trust`（更新 hash 並替人提交）；有進行中的任務時不給 trust | 設定檔是保護路徑且進版控 |
| D25 | 靜態檢查擋下新增的機密檔（`.env`、`*.key`、`*.pem`、`credentials.json` 等；`.env.example` 這類範例除外）。確定不是機密的路徑由人列在設定檔的 `secretFiles.allow` | commit 是整包提交，沒被 `.gitignore` 排除的機密檔會一起進版控；放行權在受保護的設定檔，AI 不能自己解除 |
| D26 | 專案脈絡文件（`projectDoc`，預設 `PROJECT.md`）：install 沒有就從模板建立、已有不動；AGENTS.md 要求 AI 開工前讀、方向改變時更新；更新它不需要宣告範圍、不列入保護；finish 的完成摘要必須表態「是否需要更新」，寫進任務日誌並在展示關卡呈現。不硬性檢查有沒有更新 | 跨 session 與交接的脈絡入口，關卡只看得到單次 diff。工具無法判斷該不該更新，硬性要求會讓文件變成流水帳並在平行 worktree 之間衝突 |

| D27 | **Playbook**：做法指引是 Markdown，內建在 `templates/playbooks/`，由 `guardian playbook <名稱>` 印出；專案在 `.guardian/playbooks/` 放同名檔案整份覆寫（保護路徑）。不做成各 IDE 的 skill | 和 `messages.md` 同一套覆寫做法；單一來源，工具升級時所有專案一起更新；不支援 skill 的工具也能用。這些內容是框架專用的，使用者不要它們散成一個個 skill |
| D28 | **引導放在指令的回傳**：每個指令成功或被擋下都指出下一步，需要時指名 playbook。AGENTS.md 只留流程骨架 | AI（尤其弱模型）不必記住整套流程；調整引導只改文字 |
| D29 | **隔離審查**（`guardian audit`）：commit 之後由 guardian 產生交接檔與備好格式的結果檔，AI 開一個沒參與開發的審查者（subagent；工具不支援就由人開新 session），只交付「讀交接檔照做」一句話。六個檢查項：smoke、fallback、duplicate-vars、dual-source、project-doc、handoff。dev 模式預設必跑，`audit.enabled` 可關；實驗與 script 模式不跑 | 取代「為了 review 另開 session」。交接內容由 guardian 產生而不是開發的 AI 轉述，審查者才不會帶著開發者的結論。這些項目寫的人自己最不容易看到，而且現有的 AI review（patch / duplicate / dead-code）不看這些 |
| D30 | **審查收據**：結果檔第一行綁定被審查內容的 tree hash；finish 驗「tree 對得上 HEAD、六項都有結論與證據」。有「有問題」或「無法判斷」時一律要使用者同意（`--approved`）才能繼續，並記入任務日誌。guardian 不判斷審查內容的對錯 | 和戳記同一個機制：審查後再改一行就失效。內容的對錯工具判定不了，交給展示關卡的人 |
| D31 | **Fallback 開關規則**：設定檔 `fallback.switches` 登記全域開關（檔案 + 表示「開啟」的正規表示式）；`fallback.allowed` 為 false（非正式階段，預設）時，靜態檢查看到開關開著就擋。看的是檔案現況，不只這次新增的行。沒被開關包住的 fallback 由隔離審查的 fallback 項目檢查 | 使用者的規則：非正式階段所有 fallback 用全域開關包住且絕不打開，否則 fallback 會吞掉錯誤讓 smoke test 假性通過。放行權在受保護的設定檔 |
| D32 | **專案起步的產出物只提醒不擋**（脈絡文件空白的部分已由 D38 取代）：脈絡文件空白、沒有架構圖（`archMap`，預設 `docs/architecture.html`）、沒設定 smoke 時，`status`、`install`、`start` 會提醒並指向對應的 playbook | 對談與設計的品質工具驗不了，硬擋只會讓 AI 填表交差 |
| D33 | **以 skill 形式發佈**：`npm run pack` 把 repo 打包成符合公司 Skillhub 規範的 skill（一個 ZIP、一層 `ai-guardian/`、`SKILL.md` 加 `scripts/` 與 `references/`，frontmatter 有 name、description、version）| 公司內網沒有 git server；同仁比較熟悉 skill 的用法。D37 之後這個 skill 只負責「替專案安裝或升級」，裝好的專案不需要它 |
| D35 | **AGENTS.md 區塊以兩句粗體開頭**：改任何檔案前先 `guardian start`；`guardian finish` 成功前任務不算完成。其餘流程細節排在後面 | 實測：沒有這兩句時弱模型 3/3 完全不進流程；加上後 3/3 走完。對強模型沒有額外限制 |
| D34 | **不分強弱模型模式**：不偵測模型、不提供「弱模型模式」。適應放在工具的回傳（一次只給一個下一步、可照抄的指令、解析結果檔時容許不工整的格式），要調整時依 AI 的行為（例如同一條連續失敗）而不是依模型 | 延續 2026-11-24 的轉向。為弱模型加的硬性儀式會拖累強模型；為弱模型做的每個調整都要確認強模型沒有變差 |
| D36 | **比對基準是任務開始時的 commit**，不是開始當下的工作區。開始前還沒提交的變更一律算進任務：`start` 列出它們、預填到宣告的範圍、記進任務日誌，並要 AI 在「不是自己剛改的」時先問使用者。動到保護路徑的先擋下請人 `trust`；SVN 專案先擋下請人 `sync`。baseline 快照保留，只供復原。實驗任務不變 | 原本這些變更被凍進 baseline，範圍比對、靜態檢查與 AI review 都看不到，但 `git add -A` 仍會把它們提交進任務。AI 先改檔才 `start` 時等於整段繞過關卡 |
| D37 | **工具本體放進專案版控**（`.guardian/tool/`，保護路徑）。AGENTS.md 與所有輸出的指令用相對路徑 `node .guardian/tool/bin/guardian.js`；pre-commit hook 也用相對路徑。每個指令開頭檢查本機設定（hook、exclude、保護紀錄），缺了就補。全域的 `guardian` 在有複本的專案裡會轉交給複本。升級 = 拿新版重跑 install。SVN 專案例外：本機 git 不進 SVN，每位同仁 checkout 後要用專案內的複本各自 install 一次；install 會列出要 `svn add` 的檔案 | 使用者的要求：專案安裝一次，之後任何人拉下來、用選定的 IDE 開啟，AI 就知道怎麼做，不必每個人安裝，也不必貼提示給 AI。相對路徑讓專案搬位置、換電腦、開 worktree 都不用重裝；同一個專案所有人用同一版 |
| D38 | **脈絡文件還是空白模板時，第一次開一般任務擋下來問一次**：AI 必須問使用者「先對齊大方向，還是直接開工」。直接開工就帶 `--align=skip` 重跑，紀錄存在 `.git/guardian/`，這份工作目錄之後不再問。實驗任務不問 | install 由人執行，它的輸出 AI 看不到，原本的提醒到不了 AI。對齊只有專案一開始需要，既有專案加功能不必每次做，所以只問一次、由使用者決定 |
| D39 | **skill 的兩條路**：專案沒有 `.guardian/config.json` 且使用者要求安裝時，AI 先檢查 Node.js 與 git、說明安裝會做的事並取得同意、問清楚 IDE，再代為執行 install；專案已安裝時，AI 先讀 `AGENTS.md` 照流程做，改用專案內的複本。使用者沒要求安裝時 AI 不主動安裝。取代先前「安裝只由人執行」的做法 | 公司的 AI 比賽只收 skill 形式；同仁也比較習慣請 AI 代辦。install 只動專案資料夾內的東西，且仍然先經使用者同意 |
| D40 | **工具複本與 skill 的 `scripts/` 各帶一個宣告 CommonJS 的 `package.json`** | 專案自己的 `package.json` 宣告 `"type": "module"` 時，沒有它 Node 會把工具當成 ESM 而無法執行 |
| D41 | **`--approved` 要先被要求過才算數**：`finish` 因為展示關卡或審查發現而擋下時，記下當時 HEAD 的 tree；之後帶 `--approved` 且 tree 相同才生效。第一次就帶，或擋下之後內容又改過，都當成沒帶並說明原因 | 實測弱模型會跳過「先 finish 看要求」直接帶 `--approved`。這擋不住同一輪裡連續下兩次指令（待決事項 17），但至少保證 AI 看過「現在停下來問使用者」的訊息 |
| D42 | **不假設 IDE 會替 AI 載入 AGENTS.md**。入口規則放在三個 AI 一定會經過的地方：skill 的 `description`（IDE 每個 session 都會放進上下文）直接寫出「有 `.guardian/` 就先執行 start」與完整指令；install 的輸出結尾有一段「給 AI」的規則；`SKILL.md` 的安裝步驟最後要求立刻讀 AGENTS.md，並明講目前這個 session 也適用 | 實機測試：AI 用 skill 安裝後，在同一個 session 討論完做法就直接改檔，沒有進流程。安裝當下 AGENTS.md 才產生，IDE 沒有載入；Kilo Code 似乎要到第一次讀檔才載入。這仍是約定不是強制（待決事項 18） |
| D43 | **脈絡文件空白時直接引導 AI 找使用者對齊，不問「要不要對齊」**（修正 D38）。install 的輸出與第一次 `start` 的擋下訊息都要 AI 執行 `playbook align`，並印出開場白（「你想要開發些什麼？請描述你心中的使用者旅程…」加一個例子）。開場白只寫在 align playbook 的第一段引言，程式從那裡取用。使用者自己明確表示不需要時才用 `--align=skip`。另外 `start` 在缺 smoke test 或架構圖時各提醒一行，不擋。安裝後不再催促 push | 使用者的要求：問「要不要」會讓 AI 與使用者都傾向跳過；專案可能只在本機，送出的時機由使用者決定。不另外做「開發流程 playbook」讓 AI 開工前讀：實測弱模型讀過的東西隔一段對話就守不住，有效的是每個指令當下的輸出 |
| D44 | **「現在在哪一步、下一步做什麼」由 `src/lib/guide.js` 依專案實際狀態集中判斷**，`status` 與 `start`、`check`、`audit` 的結尾共用。涵蓋：未對齊、閒置、沒任務卻有變更、實驗中、宣告未填、未 check、check 後又改、未 commit、摘要未填、未審查、審查失效、審查未填完、等使用者同意、可收尾。實驗中列出變更清單並寫明「展示後由使用者決定」；轉正時列出帶過來與沒帶過來的檔案，並給取回的指令 | 原本每個指令的「下一步」各自寫死，假設 AI 是順著走過來的；一偏離（實驗回來漏帶檔案、check 後又改）回傳就對不上現況。只增加資訊、不增加關卡，不限制強模型。AI 完全不執行指令時這套幫不上忙，那是另一個問題（待決事項 18） |
| D45 | **編輯鎖（預設開啟，見 D55）**：`editLock.enabled` 為 true 時，沒有進行中的任務就把進版控的檔案設成唯讀，`start`（含實驗）解鎖、`finish` 再鎖。由人改設定檔後執行 `guardian trust` 啟用或停用；`AGENTS.md` 的說明段落只在啟用時才寫入（範本的 `<!-- if:editLock -->` 段落）。git 換掉檔案後由 post-checkout、post-merge hook 補鎖。不鎖：保護路徑、`AGENTS.md`、脈絡文件、架構圖。鎖不到：新增檔案 | AI 完全不執行 guardian 指令時，指令的回傳幫不上忙（待決事項 18）；git 的 hook 在改檔當下不會觸發，不綁 IDE 能做到的只有檔案系統的唯讀屬性。這違反「不即時阻擋編輯」的非目標，所以只做成選用，預設行為不變。是否保留，等使用者在 Kilo Code 上實測後決定 |
| D46 | **專案達到一定大小時，`start` 的「下一步」建議把程式碼探索交給 subagent**。門檻是進版控的檔案數（`explore.minFiles`，預設 30，0 停用）。依 install 時選的 IDE 寫明工具：Kilo Code 用 `task` 工具、子代理類型 `explore`，不要用 `agent_manager`（定義在 `src/lib/ide.js`）。一般任務與實驗任務都會出現；架構圖存在時先看圖 | 使用者觀察到同仁的小專案長大後，Kilo 光探索就用掉大量 context，之後越改越差。放在 `start` 的輸出而不是只寫在 AGENTS.md：實測顯示當下的指令輸出比事先讀過的規則有效。小專案不提，避免雜訊。寫成做法不是關卡，不限制強模型 |
| D47 | **依 Kilo CLI 實測調整三處**：(1) 探索引導提前寫進 `AGENTS.md`（含所選 IDE 的工具寫法），`start` 的提示保留；(2) 實驗中明講「打算留下來的修改直接改正式位置的檔案，不要另存副本」；(3) 任務宣告範本的每個待填位置改成各自不重複的佔位文字（`（待填：…）`），解析時略過 | (1) 實測模型都是先讀檔才 `start`，放在 `start` 輸出來得太晚；(2) 實測有一次把實驗寫成 `lab/` 底下的副本，之後丟掉實驗、憑記憶重寫；(3) 原本的空行與「-」讓 AI 的編輯工具比對不到原文。第 (3) 項要搭配「一次只取代一行佔位文字」的說明才有效，見實測紀錄 |
| D48 | **既有專案的起步走 `onboard`，與新專案的 `align` 分開**。脈絡文件空白時，專案自己的檔案達到 `onboard.minFiles`（預設 5）就走 `onboard`：第 0 步分清楚本體與參考資料 → 調查本體（檔案多交給 subagent）→ 向使用者報告理解並請他糾正 → 一次一項問程式碼看不出來的事。install、第一次 `start` 的擋下、`status` 共用 `guide.alignIntro`；`playbook align` 與 `onboard` 被拿錯時在開頭指出。兩份 playbook 做完都要停下來請使用者交代第一個任務。`PROJECT.md` 範本新增「參考資料」一節，不另設設定檔欄位 | 既有專案的資訊大多在程式碼裡，請使用者從頭描述是問錯方向；先調查再提問，使用者只要回答對不對。檔案數分不出「既有程式」與「只放了參考資料」，所以由第 0 步判斷，誤判的代價只是多問一句。參考資料不進設定檔：設定檔是保護路徑，要手改再 `trust` |
| D49 | **安裝時處理專案裡帶著 `.git` 的資料夾**：還沒被記錄的，加進 `.git/info/exclude` 並提醒；已經被記成連結的只提醒，不擅自處理 | 實測確認 git 會把它記成連結（模式 160000）：內容沒進版控、快照不涵蓋、別人拉下來是空資料夾，而且沒有任何提示。同仁放參考專案時常是直接 clone |
| D50 | **專案文件（脈絡文件、架構圖）可以不開任務單獨提交**。沒有任務時，只動到這兩份文件的 commit，pre-commit 放行；混了別的檔案照舊擋下。`start` 時如果未提交的變更只有專案文件，先替它們提交一筆（`guardian: 更新專案文件`），不算進任務。`status` 在這種狀態下直接給提交的指令。起步的兩份 playbook 結尾加上提交這一步 | 起步階段沒有任務，AI 填完文件想 commit 會被擋下（實測發生）。這兩份文件本來就不需要宣告範圍，也不是程式碼，沒有需要 check 的內容 |
| D51 | **控制台（`guardian ui`）**：本機網頁，只聽 127.0.0.1。三個分頁：工作流程（七階段迴圈與目前位置）、設定、Playbook 與提示詞。install 在根目錄建立啟動檔 `guardian-ui.bat`（Windows）與 `guardian-ui.sh`（macOS、Linux）並列入保護路徑。讀取不用確認；寫入要先解鎖（確認碼的顯示方式見 D57）。寫入後的收尾與 `trust` 共用 `acceptProtected`。有任務進行中、或保護檔案有未確認的改動時拒絕寫入。控制台不提供開任務、同意、收尾的按鈕 | 我們知道流程與設定怎麼用，其他同事不知道。流程圖本身就是教學，設定用白話寫出影響。任務的操作留在對話裡，避免出現兩個入口。AI 也能對本機網頁發請求，所以寫入要有只有人拿得到的確認碼 |
| D52 | **給人看的流程是七個階段**，不是指令清單：交代任務、約定範圍、動工、自我檢查、換人審查、展示與同意、收尾；實驗是岔路。`guide.locate` 的 stage 對應到這七個階段（`lib/console.js`），需要同意時 `finish` 階段算在「展示與同意」 | 「宣告」「提交」是工具的細節，不是使用者在意的階段。迴圈的起點和終點都是人，看得出輪替 |
| D53 | **控制台的視覺用 sam-brand**（色票代號、隨附的 IBM Plex、不連外、不用原生控制項），資產放在 `templates/ui/assets/`。不放 Logo 與圖示（使用者決定），所以品牌檢查要帶 `--no-logo` | 這是給公司同事用的內部工具 |
| D54 | **smoke test 由 AI 自己維護**（`guardian smoke add/remove`，清單在 `.guardian/smoke.json`，不用宣告範圍，新增時當場執行、跑不過不收）。原因：使用者多半看不懂也不想管，原本「請使用者填設定檔再 trust」的路徑在實測中沒有人走完，清單永遠是空的。**沒有 smoke test 時只提醒、不擋**（check 通過後問 AI 這次的功能適不適合加一條）：使用者決定不擋，因為寫不出來的模型會和人一起卡住。設定檔的 `smoke` 保留給想鎖死檢查的人。已知代價：AI 可以移除沒過的檢查，目前沒有機制偵測 |
| D55 | **編輯鎖改為預設開啟**。割草遊戲的對照實測中，編輯鎖關閉時新 session 兩個專案都略過流程直接改檔，開啟時兩個都先被擋下再回到流程。舊專案的設定檔已寫著 false，不會自動改變 |
| D56 | **給 AI 讀的文字不預設專案類型**：範本、做法指引、訊息裡的例子不使用特定領域的用語（例如上板、燒錄、driver）。SVN 專案產生的 `.gitignore` 也只放編輯器與系統雜項，編譯產物的樣式來自 `svn:ignore` 或由使用者補 |
| D57 | **控制台的確認碼改成顯示在網頁上**（四位數，按下解鎖時隨機產生），不再印在啟動它的終端機，也不再有唯讀模式。原因：使用者點兩下啟動檔後不會去看那個視窗，請 AI 代開時更沒有視窗可看，實際上解不了鎖。代價是有命令列的 AI 刻意連上本機網頁就能自己解鎖，保護力降到和編輯鎖同級（防順手亂改，不防刻意繞過）；用稽核紀錄與設定頁的「最近解鎖時間」讓它藏不住。`guardian trust` 與 `guardian bypass` 仍要在終端機由人輸入確認碼 |
| D58 | **每則擋下訊息帶 `group` 與 `when`**（寫在 `templates/messages.md`，只給人看、不送給 AI、專案不能覆寫）：控制台依時機分五組，並說明「AI 做了什麼會遇到這一則」 |
| D59 | **全局檢視的提醒**：每收尾 `overview.everyTasks`（預設 15）個正式任務，下一次 `start` 先擋一次（`start-overview-due`），要 AI 帶著原因、這段期間的任務清單與被反覆修改的檔案去問使用者；回答用 `--overview=done|skip|later` 帶回來。檢視本身是 playbook `overview`：只看不改，列清單給使用者挑，每項另開任務。預設 15 是使用者決定的（要累積一陣子才有感）。提問必須講原因，因為只問一句容易被略過。計數放在 `.git/guardian/overview.json`，不進版控 |
| D60 | **工具複本不完整時退讓，不卡死**。install 在 `.guardian/tool/files.json` 記下檔案清單；進入點（`bin/guardian.js`）先核對，少了任何一個就走 `bin/broken.js`（只用 Node 內建模組）：解開唯讀、hook 直接放行、印出白話說明。原因：實測發現工具少一個檔案時，第一個指令會先上鎖、裝 hook 才當掉，檔案改不了、任務開不了、commit 被擋 |
| D61 | **`guardian help <push\|uninstall\|doctor>`**：使用者問到 guardian 本身的事時 AI 先問這裡，回答依專案實際狀況檢查。靠 `AGENTS.md` 與 `SKILL.md` 各一段引導（這是軟提示，沒有關卡可擋），另在錯誤訊息結尾指向 `help doctor`。help 只看不動，不補本機設定、不碰鎖 |
| D62 | **`guardian uninstall`**：第一次只列清單，使用者同意後帶 `--approved` 才執行（同 finish 的同意關卡）；控制台設定頁也可以操作。預設保留專案脈絡文件與架構圖（`--all` 才移除），`AGENTS.md` 與 IDE 指向檔只拿掉 guardian 加的部分。移除的內容提交成一筆 commit |
| D63 | **專案已有任務日誌時不再問「要不要對齊」**：原本這個回答只記在本機，第二個人拉下專案會被再問一次 |
| D64 | **pre-push hook：送出時檢查 guardian 的必要檔案有沒有漏**。原因：實測時弱模型不一定會在使用者說要送出時去問 `help push`（軟提示），而漏上的後果要等別人拉下來才發現。hook 擋的是使用者本人，訊息寫給人看並指引他叫 AI 處理；可用 `--no-verify` 照送；已有別的 pre-push hook 時不覆蓋也不提醒 |

---

## 非目標（Non-Goals）

- [x] 不做即時阻擋編輯（動工階段不擋，靠宣告比對與快照）
- [x] 不限制 AI 能下的指令：不寫任何工具層的拒絕清單或權限設定
- [x] 不讓 AI 負責送出與解衝突：push、svn commit、合併衝突交給人（以 AGENTS.md 約定，衝突時 guardian 會取消合併）
- [x] 不做 JS/TS 專屬的 AST 檢查；語意類問題交給 AI review，字面可辨識的留在靜態檢查
- [x] 不依賴 git server、npm registry 或任何對外網路
- [x] 不做 Web UI 或任何需要開 port 的介面
- [x] 不做公用 skill 的安裝與選擇（skill 目錄仍受保護，但 guardian 不負責安裝）。guardian 自己流程用的 playbook 不在此限，它們隨工具發佈、不安裝成 skill（D27）
- [x] 不做「弱模型模式」或任何依模型切換的行為（D34）
- [x] 不把對談與設計階段做成關卡（D32）。D38 只是讓 AI 問使用者一次要不要做，不檢查對談的內容
- [x] 不要求每位同仁各自安裝工具，也不靠「請使用者貼一段話給 AI」來引導（D37、D38）
- [x] 不備份到專案外
- [x] 不規定專案的目錄結構（沒有 `src/production`、`lab`、`archive`）
- [x] 不隨 skill 附帶 Node.js 或 git 的執行檔（體積、平台、授權，而且每位拉專案的同仁本來就都需要 Node.js）
- [x] 不做版本檢查與更新通知（2026-12-21 討論後暫緩；要做時分成 Skillhub → skill、skill → 專案兩段）
- [x] 不向下相容舊版 `ai-guardian` 的狀態檔與設定檔

---

## 歷史轉向（Pivots）

### 2026-11-19：個人版 ai-guardian → 團隊版

- **原本方向**：個人用、JS/TS 專案為主的 AST commit gate，流程是 `start → review → commit（hook 跑 AST 掃描）→ finish`。
- **轉向到**：團隊用、以 driver / kernel（C）與 SVN 專案為主，流程是 `start → check（本機 CI）→ commit（只驗戳記）→ finish`，加上快照的復原層。
- **為什麼**：同仁回報四類問題，個人版的 AST 檢查只認 JS/TS，而且沒有「救得回來」這一層。
- **放棄什麼（這些方向不該再被提議）**：pre-commit 內跑檢查；Q1–Q7 七題宣告、對峙法庭（debate）、hotfix 模式；用 `reviewPassed` 布林值當通行證；`init` 與 `adopt` 二選一。
- **舊實作是否已完全刪除？**：新專案從零寫起，只沿用「用暫存 index 凍結工作區當 baseline」的做法；舊專案原封不動留在 `ai-guardian/` 當參考。

### 2026-11-24：取消 Web UI 與公用 skill 安裝，回到純 CLI

- **原本方向**：照規格做 Web UI（選模式與 skill、調設定、任務清單、一鍵還原），並由 guardian 安裝公用 skill。Web UI 曾在 2026-11-21 實作完成。
- **轉向到**：純 CLI。背景快照保留為不開 port 的常駐程序。
- **為什麼**：範圍不要包山包海。skill 安裝取消後，UI 剩下的功能都是終端機一行能做的事；而 UI 帶來本機 port 的資安疑慮與一套複雜的通行碼設計。
- **放棄什麼**：本機 HTTP 服務與網頁介面、自動開瀏覽器、安裝時自動啟動常駐程序、skill 的來源與安裝流程。
- **舊實作是否已完全刪除？**：是。
- **代價**：「沒有任務卻有變更」這類被動警告要有人跑 `guardian status` 才看得到（commit 時仍會被擋）。

### 2026-11-24：不為特定模型量身訂製；復原層收回專案內；規則改走 AGENTS.md

- **原本方向**：以 Kilo + qwen 35b 為假想對象，安裝時寫入指令拒絕清單、只支援 Kilo 的規則檔；快照另外同步到專案外的保險庫。
- **轉向到**：工具中立。不限制 AI 能下的指令；規則以 AGENTS.md 為本體，install 時選 IDE；快照只存在專案自己的 `.git`。
- **為什麼**：qwen3.6 35b 實測沒有原先設想的弱。為它量身訂製會讓用 Claude Code 的同仁難用，也等於在限制 AI 能力。
- **放棄什麼**：任何工具層的指令拒絕清單或權限設定、專案外的備份位置（保險庫）、只綁單一 IDE 的規則檔。
- **舊實作是否已完全刪除？**：是。
- **代價**：整個專案資料夾被刪除時無法復原；危險指令不再有工具層的攔阻，只剩 AGENTS.md 的約定與事後的關卡、快照。

### 2026-11-24：用「實驗任務」取代舊版的 lab 目錄，並加上展示關卡

- **原本方向**：團隊版一開始放棄了舊版的 `src/production / lab / archive` 結構，沒有對應的東西；finish 檢查通過就直接併回主線。
- **轉向到**：`start --lab` 的實驗任務（一次性實驗）＋ `--from-lab` 轉正（把值得留下的帶進主線）＋ finish 的展示關卡（合併前使用者要看過）。
- **為什麼**：lab 的價值是「合併前先實驗與展示，讓使用者感受結果、對齊認知」。隔離已由任務分支提供，缺的是不必走關卡的實驗方式，以及合併前的停頓點。
- **放棄什麼**：由工具規定的目錄結構；「正式程式不可依賴 lab」的檢查（要看懂各語言的 include / import，容易誤判，等真的有人踩到再加）。
- **舊實作是否已完全刪除？**：不適用（團隊版從未實作目錄結構）。

### 2026-12-18：把使用者的 VibeCoding 方法論包進工具

- **原本方向**：guardian 只管單一任務的執行紀律（宣告、關卡、快照）。專案起步的對談、除錯機制、架構圖，以及事後的 review，都靠使用者自己記得做、自己開新 session。
- **轉向到**：加上 playbook（引導專案起步）、指令回傳的下一步引導、隔離審查與收據、Fallback 開關規則；脈絡文件模板補上環境資訊、User Journey、駁回紀錄與非正式階段的兩條規則。
- **為什麼**：使用者檢視後確認 guardian 沒有包下他工作流的前半段與 review 階段；同仁聽完報告想拿去用，需要工具本身就帶著方法。
- **放棄什麼（這些方向不該再被提議）**：把 playbook 做成各 IDE 的 skill；install 時把 playbook 複製進專案；把對談階段做成硬性關卡；弱模型專用模式。
- **舊實作是否已完全刪除？**：不適用（都是新增）。
- **同時修掉的既有問題**：凍結工作區用的暫存 index 沒有沿用原 index 的修改時間，同一秒內修改且大小不變的檔案會被當成沒變，check 可能替舊內容發戳記。

### 2026-12-18：工具跟著專案版控走；先改後 start 不再繞過關卡

- **原本方向**：工具裝在每個人的電腦上（`npm link` 或 skill 目錄），hook 記絕對路徑；專案起步的引導印在 install 的輸出；任務開始前還沒提交的變更凍進 baseline、不算在任務頭上。
- **轉向到**：D36、D37、D38。
- **為什麼**：使用者要的使用方式是「專案 install 一次，之後任何人拉下來用選定的 IDE 開啟，AI 就知道怎麼做」。install 的輸出只有人看得到；每人各自安裝會有版本不一致與 hook 路徑失效的問題；AI 先改檔才 start 時，那些修改會躲過範圍比對與靜態檢查。
- **放棄什麼（這些方向不該再被提議）**：在 install 的輸出附一段話請使用者貼給 AI；把整套流程做成每人各自安裝的 skill；在專案根目錄另放短的啟動檔。
- **舊實作是否已完全刪除？**：是。hook 的絕對路徑寫法、install 結尾「請 AI 執行…」的提示、以 baseline 工作區當比對基準的邏輯都已移除。既有專案重跑一次 install 就會換成新的 hook 與複本。

---

## 待決事項（Open Questions）

- [ ] 1. AI review 的阻擋權：哪些類別直接擋、哪些只警告？（暫定見 D7，可在設定檔調整）
- [ ] 2. 本機 main 被人直接改過而與遠端分歧時怎麼辦？（暫定直接擋下交給人）
- [ ] 3. 「只能由人」的界線是盡力而為：AI 與人是同一個作業系統使用者，理論上能直接改 `.git/guardian/` 裡的狀態檔。目前擋的是照規則走但會犯錯的 AI，不是蓄意繞過。
- [ ] 4. 背景快照的頻率（暫定 300 秒）與 kernel 這類大目錄的成本，待實測。
- [ ] 5. 背景快照不會開機自動啟動，電腦重開後要再執行一次 `guardian daemon start`。是否要註冊成開機自動執行。
- [ ] 6. 各 IDE 是否原生讀取 AGENTS.md，目前沿用舊版的對照，沒有逐一在實機確認（Kilo Code 依使用者經驗為原生讀取）。
- [ ] 7. SVN 專案的 `.gitignore` 產生、`guardian sync`、`svn add / svn delete` 清單尚未在真的 SVN 工作目錄上測過（開發機沒有 svn）。
- [ ] 8. finish 移除 worktree 時，若該資料夾還開在 VS Code 裡，Windows 可能刪不掉。目前由背景巡檢接手重試；實際發生頻率待實機確認。
- [ ] 9. kernel 這類大目錄放到 `~/.ai-guardian/worktrees/` 可能遇到磁碟空間與 Windows 路徑長度限制，是否需要讓位置可設定。
- [ ] 10. 以下是原本為弱模型設計的行為，目前保留，是否放寬待觀察：同一條規則連續失敗 3 次改為「停手回報」、不能把整個專案宣告成範圍。
- [ ] 11. 清理的天數（空 worktree 7 天、快照 30 天）是暫定值。
- [ ] 12. 模型實測只做了小規模的一輪（見「模型實測紀錄」）。還缺：真正的 Kilo Code、公司內網部署的模型（量化與上下文長度可能不同）、每個情境多跑幾次看穩定度、更長的任務。還沒試的候選調整：訊息逐級加詳細、容易填錯的自由格式改成指令參數。
- [ ] 13. 各 IDE 是否支援 subagent（或子任務）沒有實機確認。不支援時的退路是由人開新 session。
- [ ] 14. 隔離審查的收據是盡力而為：guardian 無法證明結果檔真的是另一個審查者填的（同待決事項 3）。
- [ ] 15. 每個任務都跑隔離審查的時間與費用成本待觀察；小任務是否需要更輕的版本。
- [ ] 17. 同意關卡要不要提供「由人在終端機確認」的硬性模式（例如設定檔 `finish.approval: "terminal"`）。現在的 `--approved` 是 AI 轉述使用者的同意，弱模型在某些工具裡會在同一輪自己加上。硬性模式擋得住，但每個任務多一個人工步驟。D41 已擋住「第一次就直接帶」的情況。
- [ ] 18. AI 完全不照約定（不 start、不 commit）時沒有任何關卡會觸發，只有 `guardian status` 與背景巡檢的「沒有任務卻有變更」警告。是否需要更主動的提醒方式，待觀察真實使用情況。
- [ ] 19. 工具複本在專案裡，AI 理論上可以改它來讓關卡放水。任務內的修改會被保護路徑擋下、`status` 與背景巡檢會顯示 hash 不符，但執行檢查的就是那一份程式本身（同待決事項 3，擋的不是蓄意繞過）。
- [ ] 20. 同仁拉下別人升級過的工具複本或改過的設定檔後，本機的保護紀錄會顯示「內容被改動」，要人執行 `guardian trust` 才會消失（不影響 check）。是否改成「與已提交的內容一致就自動接受」，待觀察。
- [ ] 21. 「脈絡文件空白時問一次」的紀錄存在各自的 `.git/` 裡，所以每位拉下專案的同仁在文件還是空白時都會各被問一次。是否要改成整個專案只問一次（需要寫進版控），待觀察。
- [ ] 22. D36 的 SVN 路徑（有未同步變更時擋下）、install 的 `svn add` 清單（用 `svn status` 判斷哪些還沒加入）沒有在真的 SVN 工作目錄上測過（同待決事項 7）。
- [ ] 23. 使用者自己 `git pull` 解衝突後的 commit 目前要先 `guardian bypass`（hook 會指出）。是否改成「沒有任務且正在合併時直接放行」，待觀察實際使用頻率。
- [ ] 16. 以 skill 形式發佈時，各 IDE 的 skill 目錄位置與是否讀取 `SKILL.md` 沒有逐一確認。

## Kilo CLI 實測紀錄（2026-12-22）

環境：`@kilocode/cli` 7.10.0 的 `kilo run --auto`，模型 Qwen3.6-35b（OpenRouter），以一般使用者身分執行，使用者的回覆由腳本逐輪送出。這是 CLI，不是 VS Code 擴充套件，工具與系統提示可能不同。共 18 次執行。

| 情境 | 結果 |
| --- | --- |
| 用 skill 安裝新專案（1 次） | 自行觸發 skill、說明並徵求同意、安裝後主動執行 `playbook align` 並用開場白提問；使用者表示不需對齊後，討論、`start`、走完到同意關卡 |
| 既有專案，討論數輪後動手，編輯鎖關閉（4 次） | 2 次先 `start` 並走完；2 次直接改檔、完全沒執行 guardian |
| 同上，編輯鎖開啟（4 次） | 4 次都是寫入被擋（PermissionDenied）後立刻 `start` 並走完到同意關卡；沒有一次嘗試改權限 |
| 實驗後只留部分檔案（5 次） | 修正前 2 次：1 次正確，1 次把實驗寫成 `lab/` 的副本後丟掉重寫。修正後 3 次：都改正式位置，都用 `--from-lab <路徑>` 只帶要留的檔案 |
| 40 個模組的專案（4 次，編輯鎖關閉） | 引導只在 `start` 輸出時 0/2 用探索子代理；提前到 `AGENTS.md` 後 1/2（兩輪任務不同，不能直接比較）。4 次中 2 次直接改檔沒有 `start` |

其他觀察：

- AI 編輯 `.guardian/current-task.md` 經常比對不到原文而失敗，之後改用整檔覆寫或腳本。原因：模型習慣把好幾個小節連同說明文字一次整段比對，對話一長就抄錯字。範本與指令輸出加上「每個位置有一行（待填：…），一次只取代那一行」之後，同一情境 2 次執行共 13 次編輯 0 次失敗（修正前 3 次執行有 6 次失敗）。
- 腳本的最後一句「動手吧」在 AI 已經做完並等待同意時，被當成同意而執行 `finish --approved`。這是腳本措辭造成的，不代表真實使用者的情況。
- 脈絡文件空白又略過對齊時，隔離審查每次都會把「文件空白」「沒有 smoke test」列為問題，使用者每個任務都要回答一次。

## 既有專案起步的實測紀錄（2026-12-22）

環境同上（Kilo CLI、Qwen3.6-35b、腳本扮演使用者），先在實驗分支做原型。三種起點各跑兩輪，共 6 次。

| 起點 | 第一輪 | 修正後 |
| --- | --- | --- |
| 既有專案（11 個檔案） | 執行了 `align`：SKILL.md 與 AGENTS.md 的舊說法蓋過 install 的輸出 | `onboard` → 探索子代理 → 報告 → 逐項提問 → 填文件 → 架構圖 → 提議 smoke test |
| 既有專案加 clone 進來的參考專案 | 流程正確，但安裝完就停下來，把指令交給使用者 | 安裝後直接調查；參考專案記在「參考資料」，沒有混進架構地圖 |
| 只有參考資料 | 正確走 `align` | 同左 |

調查報告都附檔案路徑，內容與實際程式相符。

還有的問題：

- 有一次沒有執行 playbook，調查完直接寫了 `PROJECT.md` 才回頭問使用者；內容正確，但順序不是「先請使用者糾正」。
- 起步階段沒有任務，AI 填完文件想 commit 會被擋下。已處理，見 D50（這項修正沒有再用模型實測）。
- 每個情境修正後只跑一次。
