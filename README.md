# AI Guardian 團隊版

讓同仁放心把任務交給 AI 的本機工具：做錯時擋得住，擋不住時救得回來。支援 git 專案與 SVN 專案，不綁定特定 IDE 或模型。
方向、架構地圖與決策紀錄見 [PROJECT.md](PROJECT.md)；完整流程的圖解見 [docs/lifecycle.html](docs/lifecycle.html)。

> 狀態：Prototype。純 CLI，功能都已實作並有整合測試；尚未在 SVN 專案與公司環境實機驗證。

## 安裝

需要 Node.js 18 以上與 git，沒有其他相依。

```
git clone https://github.com/Yu-Dai/AI-Guardian.git
cd AI-Guardian
npm link          # 註冊 guardian 指令；不想 link 就用 node <路徑>/bin/guardian.js
```

上面這一步只有「替專案安裝或升級的那個人」需要做。install 會把工具本體複製進專案的 `.guardian/tool/` 並提交；之後任何人把專案拉下來、用安裝時選的 IDE 開啟，AI 讀到 `AGENTS.md` 就會直接執行 `node .guardian/tool/bin/guardian.js <指令>`，不必安裝任何東西。每個人本機才有的 pre-commit hook 與紀錄，會在第一次執行指令時自動補上。

SVN 專案例外：本機 git 不進 SVN，所以每位同仁 checkout 之後要各自執行一次 `node .guardian/tool/bin/guardian.js install`（工具已在專案裡，不必另外取得）。第一個安裝的人要照 install 印出的清單把 `AGENTS.md`、`.guardian` 等加進 SVN。

本文件以下把指令簡寫成 `guardian <指令>`；沒有 `npm link` 的人在專案根目錄用 `node .guardian/tool/bin/guardian.js <指令>`，兩者執行的都是專案內的那一份。

也可以當成 skill 使用：`npm run pack` 會在 `dist/` 產生 skill 資料夾 `ai-guardian/`（`SKILL.md`、`scripts/`、`references/`）與同內容的 `ai-guardian.zip`。把資料夾放進你 IDE 的 skill 目錄後，請 AI「替這個專案安裝 guardian」，它會先檢查 Node.js 與 git、向你確認要支援的 IDE，再執行安裝。

在要管理的專案資料夾執行（任何子目錄皆可）：

```
guardian install                      # 互動式詢問要支援哪些 IDE
guardian install --ides=kilo,claude   # 不互動，直接指定
guardian install --mode=script        # 腳本與分析模式：check 只跑前三關，commit 不擋
```

install 會做的事：

1. 判斷環境：既有 git 直接用；SVN 工作目錄就在最上層疊一層本機 git 並產生 `.gitignore`；都不是就建新的。
2. 把工具本體複製到 `.guardian/tool/`（受保護，AI 不能改）。
3. 在 AGENTS.md 寫入一段有標記的 guardian 流程說明（檔案其他內容不動），並為所選 IDE 寫入指向檔。
4. 寫入 `.guardian/config.json` 與 pre-commit hook。
5. 專案沒有 `PROJECT.md` 時建立一份空白模板（已有就不動）。
6. 記錄保護內容的 hash，留第一份快照，並把以上寫入的檔案提交成一筆 commit（只在本機，不會 push）。日後你送出專案時它會一起帶出去，同仁拉下來就能用。

`PROJECT.md` 是換 session 或交接時讓 AI 與同仁掌握專案脈絡的入口。它還是空白模板時，AI 會主動找你對齊專案大方向：照 `guardian playbook align` 問你想開發什麼、心中的使用者旅程與環境，和你對談後把它填起來。你明確表示不需要（例如既有專案只是要加功能）時才會跳過。之後 AI 會在開工前讀它、方向改變時更新它，finish 時也必須表態這次需不需要更新。檔名可用設定檔的 `projectDoc` 更改。

可重複執行，只補缺少的部分，也可以用來加選 IDE。升級工具：拿新版在專案重跑一次 install，它會換掉 `.guardian/tool/` 並提交。不改任何 IDE 的權限設定，不啟動背景程序。

支援的 IDE：`kilo`、`claude`、`codex`、`cursor`、`windsurf`、`roo`、`antigravity`、`eli`。原生讀取 AGENTS.md 的（Kilo Code、Codex）不寫額外檔案；Claude Code 是在 `CLAUDE.md` 加一行 `@AGENTS.md`。

## 控制台

安裝後專案根目錄會多兩個啟動檔：Windows 點兩下 `guardian-ui.bat`，macOS 與 Linux 在終端機執行 `./guardian-ui.sh`（也可以直接執行 `guardian ui`）。它會在這台電腦開一個本機網頁，不對外、不連外。

| 分頁 | 內容 |
| --- | --- |
| 工作流程 | 七個階段的迴圈，標出現在在哪一步、輪到誰、你可以做什麼。點任何一步可以看它在做什麼、guardian 把關什麼。畫面每幾秒自動更新 |
| 設定 | 編輯鎖、子代理探索的門檻、smoke test 指令、不准 AI 修改的路徑。每一項都寫了它會改變什麼 |
| Playbook 與提示詞 | 調整 guardian 交給 AI 讀的文字：各份 playbook、被擋下時的訊息。改過的會另存一份，可以還原成預設 |

迴圈的七個階段：交代任務（你）→ 約定範圍（AI）→ 動工（AI）→ 自我檢查（guardian）→ 換人審查（另一個 AI）→ 展示與同意（你）→ 收尾（guardian），再回到第一步。「先試做再決定」是一條需要時才走的岔路。

看不需要確認。修改之前要先解鎖：按下「解鎖修改」後，畫面會顯示一組四位數確認碼，照著輸入。這是防誤觸，不是防線：有命令列的 AI 刻意連上本機網頁也拿得到確認碼，所以每次解鎖都會記進稽核紀錄，設定頁會顯示最近幾次解鎖的時間。儲存的效果等同你改完檔案再執行 `guardian trust`：提交成一筆 commit 並寫入稽核紀錄。有任務進行中時不能修改，要等任務結束。

`--port=<埠號>` 指定埠號，`--no-open` 不自動開瀏覽器。

## 專案起步

新專案開工前，先把你腦中的想法變成 AI 也確認過的脈絡。每一步都是一份 playbook，AI 執行 `guardian playbook <名稱>` 取得做法：

| 順序 | playbook | 做什麼 |
| --- | --- | --- |
| 1 | `align` | 你描述 User Journey 與環境，AI 重述到你同意，並列出它能獨立完成與需要你協助的事 |
| 2 | `debug-system` | 設計讓 AI 自己看得到執行結果的機制，定下 smoke test |
| 3 | `arch-map` | 把架構畫成 HTML（預設 `docs/architecture.html`）給你確認 |
| 4 | `lab` | 在實驗任務裡把有風險的功能模組逐一跑通 |
| 5 | `project-doc` | 把結論寫進 `PROJECT.md`：目標、階段、環境、決策、駁回紀錄 |

### 中途才裝進既有專案

專案已經有程式時（自己的檔案 5 個以上，門檻是設定檔的 `onboard.minFiles`），第 1 步換成 `onboard`，順序反過來：AI 先讀，你只要糾正與補充。

1. AI 先分清楚哪些是專案本體、哪些是參考資料（別人的專案、規格文件、範例），分不出來會問你一句。
2. AI 調查專案本體（檔案多時交給 subagent），向你報告它的理解並附檔案路徑，請你指出哪裡不對。
3. AI 一次一項問程式碼看不出來的事：目標、專案階段、環境、只有人能做的步驟、不做的事、不能動的地方。
4. 接著一樣是 `project-doc`、`arch-map`、`debug-system`，做完後 AI 會把文件提交，然後停下來請你交代第一個任務。

`PROJECT.md` 與架構圖不需要開任務就能提交：只包含這兩份文件的 commit 會直接放行，混了別的檔案才會被擋下。

參考資料記在 `PROJECT.md` 的「參考資料」一節（位置、是什麼、怎麼用、可不可以修改），之後的任務不會把它當成專案的架構。

專案裡如果放著 clone 下來的專案（資料夾裡有自己的 `.git`），git 只會把它記成一個連結，內容不會進版控，別人拉下來是空資料夾。安裝時會提醒並先在本機排除；要把內容納入，刪掉裡面的 `.git`，再從 `.git/info/exclude` 拿掉對應那一行。

這些不是關卡，guardian 不會擋；`guardian status` 會提醒還缺哪些。專案要調整做法時，在 `.guardian/playbooks/` 放同名的 `.md` 整份覆寫，再執行 `guardian trust`。

## 一般任務

```
guardian start "<任務描述>"     建立任務分支、宣告檔（.guardian/current-task.md）與 baseline；開始前還沒提交的變更會算進這個任務並預填到範圍
（AI 填宣告、動工）
guardian check                  本機 CI 六關，全過才發戳記；沒過照訊息修正後重跑
git add -A && git commit        pre-commit 只比對戳記
guardian audit                  產生交接檔；AI 開一個隔離的審查者（subagent 或新 session）填審查結果
guardian finish                 先擋下，請 AI 向你展示結果與審查發現
guardian finish --approved      你同意後：併回、寫任務日誌（.guardian/logs/）
（由人）git push 或 svn commit
```

check 的六關：宣告是否填完 → 範圍比對 → 靜態檢查 → 編譯 → smoke test → AI review。
編譯、AI review 在 `.guardian/config.json` 設定，沒設定就略過。

smoke test 由 AI 隨任務維護：`guardian smoke add "<名稱>" "<指令>"` 新增（guardian 會當場跑一次，跑不過不收）、`guardian smoke remove "<名稱>"` 移除，清單存在 `.guardian/smoke.json`，不用宣告範圍。check 通過後會提醒 AI 想一下這次的功能適不適合加一條；只提醒，不擋。想鎖死不讓 AI 動的檢查，由人寫在 `.guardian/config.json` 的 `smoke`。一條都沒有時，check 不會真的執行程式。
靜態檢查內建五條規則：TODO 類標記、舊版備份檔名、衝突標記、機密檔（`.env`、金鑰、憑證）、Fallback 開關。機密檔請加進 `.gitignore`；確定不是機密的路徑由人列在設定檔的 `secretFiles.allow`。

### Fallback 開關

專案還不是正式階段時，所有 fallback 應該用全域開關包住並保持關閉，錯誤才會直接浮現。把開關登記在設定檔，check 看到開著就擋：

```json
"fallback": {
  "allowed": false,
  "switches": [{ "file": "src/config.h", "on": "ENABLE_FALLBACK\\s+1" }]
}
```

`on` 是正規表示式，檔案裡有任何一行符合就視為開啟。進入正式階段後由人把 `allowed` 改成 `true`。

### 隔離審查

commit 之後、finish 之前，由一個沒有參與開發的審查者檢查六件事：smoke test 是否過時、Fallback 是否確實關閉、類似用途的多個變數、雙來源、專案脈絡文件是否過時、只憑文件能不能接手。它不看程式寫得好不好。

`guardian audit` 會寫出交接檔 `.guardian/audit-brief.md` 與備好格式的結果檔 `.guardian/audit-result.md`。AI 開一個 subagent（工具不支援時請你開新 session），只交給它一句話：「讀 `.guardian/audit-brief.md`，照裡面的指示完成審查。」

- 結果綁定被審查內容的 tree hash，審查後再改任何檔案就要重審。
- 有「有問題」或「無法判斷」時，finish 會擋下，AI 必須原樣給你看；你決定修，或接受並帶 `--approved` 繼續（會記入任務日誌）。
- guardian 只驗格式與 hash，無法證明結果真的是另一個審查者填的。
- 設定檔的 `audit.enabled` 可關閉；實驗任務與腳本模式不跑。

## 實驗任務

想先試做、看到結果再決定要不要正式做：

```
guardian start --lab "<描述>"                       開實驗分支：不用宣告、不跑關卡、可自由 commit，不會被合併
guardian finish --discard                           丟掉，工作區回到實驗開始時的狀態
guardian start "<任務描述>" --from-lab              整個轉成一般任務
guardian start "<任務描述>" --from-lab lab/ tools/x.sh   只帶指定的檔案
guardian start "<任務描述>" --from-lab=<實驗名稱>    從別的工作目錄的實驗帶過來
```

轉正後照一般任務走完整關卡。留下來重複使用的實驗工具建議放在 `lab/`（設定檔的 `lab.dir`）。

## 平行作業

一個目錄同時只能有一個任務。要同時進行第二件事時，由人建立 worktree 並用新的編輯器視窗開啟：

```
guardian worktree add fix-irq            # 建在 ~/.ai-guardian/worktrees/，已上鎖
code "<上一行印出的位置>"                 # 在新視窗裡請 AI 照一般流程 start → finish
guardian worktree list                   # 各工作目錄、任務與閒置天數
```

在 worktree 裡 finish（或丟掉實驗）會自動移除該 worktree。主目錄若有會被合併蓋掉的未提交修改，finish 會停手交給人。

## 快照與復原

快照存在專案自己的 `.git` 裡（`refs/guardian/`），不在任何分支上，也不會被 push。

```
guardian daemon start       # 背景定時快照、巡檢與清理；電腦重開後要再啟動一次
guardian restore            # 列出可還原的時間點
guardian restore baseline   # 回到任務開始時
guardian restore <名稱>     # 回到某一份快照
guardian restore protected  # 還原被改動的 guardian 規則區塊、設定檔與 skill
```

自動清理：空的 worktree（任務已結束，或閒置超過 7 天）與超過 30 天的快照會被清掉。還有任務或未提交修改的東西只會提醒，不會自動刪。

## 其他指令

| 指令 | 用途 |
| --- | --- |
| `guardian scope <modify\|add\|delete> <路徑...> --reason="..."` | 範圍鎖定後擴大範圍（必須附理由） |
| `guardian status [--json]` | 專案現況、警告、閒置提醒、專案起步還缺什麼，最後依實際狀態指出「現在在哪一步、下一步做什麼」 |
| `guardian playbook [<名稱>]` | 列出或印出做法指引 |
| `guardian snapshot` | 立刻建立一份快照 |
| `guardian worktree remove <名稱> [--force]` | 補救用：手動移除 worktree |
| `guardian sync` | SVN 專案：`svn update` 後記成一筆同步 commit |
| `guardian bypass --reason="..."` | 只能由人在終端機執行：繞過關卡，寫入稽核紀錄 |
| `guardian trust` | 只能由人在終端機執行：手改設定、規則或 skill 後，確認並提交 |

## 自訂

- 設定：手改 `.guardian/config.json`，再執行 `guardian trust`。
- 失敗訊息：複製 `templates/messages.md` 中要改的段落到專案的 `.guardian/messages.md`。
- 做法指引：複製 `templates/playbooks/` 裡要改的那份到專案的 `.guardian/playbooks/`。隔離審查的六個檢查項代號（`smoke`、`fallback` 等）請保留。
- 靜態規則：在專案的 `.guardian/checks/` 放 `*.js`，介面見 `src/gates/static.js` 開頭的說明。

## 送出、解除安裝、出問題時

這些事使用者通常會直接問 AI。`AGENTS.md` 與 skill 都會要 AI 先執行對應的指令，再依輸出回答：

| 使用者問 | AI 執行 | 內容 |
| --- | --- | --- |
| 我想上 Code，該上哪些 | `guardian help push` | 不用挑，整個送出即可。會檢查必要的檔案有沒有漏、有沒有被 `.gitignore` 擋掉、還有幾筆沒送出；有漏的話 `guardian help push --fix` 會把它們加回版控並提交 |
| 怎麼解除安裝 | `guardian help uninstall` | 列出會移除、會保留什麼，以及怎麼執行 |
| guardian 是不是壞了 | `guardian help doctor` | 逐項檢查安裝與目前狀態，每一項給處理方式 |

解除安裝：`guardian uninstall` 第一次只列清單，使用者同意後帶 `--approved` 才執行；也可以由使用者在控制台「設定」頁最下面操作。預設保留專案脈絡文件與架構圖，加 `--all` 才一起移除。移除的內容會提交成一筆 commit，反悔可以 `git revert`。

真的送出時還有一層檢查：`git push` 前的 hook 會確認 guardian 的檔案都在要送出的內容裡，漏了就擋下並說明少了什麼（確定要照送：`git push --no-verify`）。電腦上已有別的 pre-push hook（例如 Git LFS）時不會覆蓋。

工具沒上完整時（`.guardian/tool/` 少了檔案）：guardian 會退讓，不上鎖、不擋 commit，並說明少了什麼，讓拉下專案的人可以照一般方式繼續開發。

## 全局檢視的提醒

功能是一個一個加上去的，每次只看當下那一塊，很少有人回頭整體看過該不該整合。每收尾 15 個正式任務（實驗不算），下一次開任務前 guardian 會先擋一次，要 AI 問你要不要整體看一次。提問會帶著原因、這段期間做了哪些功能，以及被反覆修改的檔案。

你有三種回答：

- 現在看：AI 照 `guardian playbook overview` 檢視五個方向（功能重疊、新舊不一致、殘留、架構跟不上、文件過時），只列清單給你挑，不會直接改。你挑的每一項各開一個任務。
- 這次先跳過：重新開始計數。
- 先做完手上這個：下一次開任務時再問。

間隔在控制台的「設定」調整，或改 `.guardian/config.json` 的 `overview.everyTasks`；填 0 停用。計數存在這份工作目錄裡，換一台電腦會從零算起。

## 編輯鎖（預設開啟）

沒有進行中的任務時，進版控的檔案會被設成唯讀，AI 的寫入會直接失敗；`guardian start` 解鎖，`guardian finish` 之後再鎖上。

- 啟用時 `AGENTS.md` 會有一段說明，告訴 AI 寫入失敗代表還沒開任務。
- 停用：把 `.guardian/config.json` 的 `editLock.enabled` 改成 `false`，執行 `guardian trust`（或在控制台的「設定」關掉）。檔案解鎖，`AGENTS.md` 的那一段也會拿掉。
- 舊版本安裝的專案不會自動打開：設定檔裡已經寫著 `false`，要開請改成 `true` 再執行 `guardian trust`。
- 你自己要手動改檔時，同樣要先開任務，或先停用。
- 限制：擋不住新增檔案；會改檔案權限的人或工具繞得過；用「寫暫存檔再改名」方式存檔的工具不受唯讀屬性限制。它是提醒，不是防線。

## 測試

```
npm test
```
