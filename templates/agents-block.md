## guardian 工作流程

**修改任何檔案之前，先執行 `guardian start "<任務描述>"`。沒有例外，再小的修改也一樣。**
**`guardian finish` 成功之前，任務不算完成，不要向使用者回報完成。**

這個專案用 guardian 管理 AI 任務。它不限制你能用的指令，只檢查結果並留快照。
工具就在專案的 `.guardian/tool/` 裡，不必安裝；所有 guardian 指令都在專案根目錄執行。
你不必背流程：每個 guardian 指令的輸出都會告訴你下一步，照做即可。輸出提到 `guardian playbook <名稱>` 時，執行它並照內容做。中途被打斷、換了 session 或不確定現在在哪一步時執行 `guardian status`。

### 一般任務

1. `guardian start "<任務描述>"`：建立任務分支與 baseline。開始前還沒提交的變更會算進這個任務。
2. 讀專案脈絡文件，再打開 `.guardian/current-task.md`，填完「範圍、入口、驗證方式、不做什麼」，然後才動工。
3. 只改宣告範圍內的檔案。範圍不夠時：`guardian scope <modify|add|delete> <路徑...> --reason="<理由>"`。
4. `guardian check`：沒過就照訊息修正後重跑，直到通過。
   check 通過後會提醒你想一下：這次做的功能適不適合加一條 smoke test（`guardian smoke add "<名稱>" "<指令>"`）。這份清單由你維護，不用問使用者。
5. `git add -A` 後 `git commit`。check 之後只要再動過檔案，就要重跑 check。
6. 在 `.guardian/current-task.md` 填「完成摘要」（這個檔案不進版控，填它不用重跑 check）。
7. `guardian audit`：照它印出的步驟，開一個隔離的審查者（subagent；工具不支援就請使用者開新 session）。不要自己填審查結果。
8. `guardian finish`（第一次不要帶 `--approved`）。它會要求你先向使用者展示結果並取得同意；使用者同意後才帶 `--approved` 重跑。

### 實驗任務

想先試做、展示給使用者看，再決定要不要正式做時：

- `guardian start --lab "<描述>"`：開實驗分支。不用宣告、不用 check，可以自由 commit。這條分支不會被合併。
- 預期會留下來的修改，直接寫在正式位置；只有一次性的腳本與展示用的東西放 `lab.dir` 指定的目錄。
- 展示給使用者看之後，由使用者決定：
  - 丟掉：`guardian finish --discard`
  - 整個轉成正式任務：`guardian start "<任務描述>" --from-lab`
  - 只留下幾個檔案：`guardian start "<任務描述>" --from-lab <路徑...>`
- 轉正之後照一般任務走完整流程。先整理再 check：放錯位置的檔案搬到正式位置，實驗用的臨時寫法清掉。
- 留下來重複使用的實驗工具，放在 `.guardian/config.json` 的 `lab.dir` 指定的目錄。

### 專案脈絡文件

專案根目錄的 `PROJECT.md`（檔名以 `.guardian/config.json` 的 `projectDoc` 為準）記錄目標、當下方向、架構、決策與已放棄的方向，是換 session 或交接時的入口。

- 開始任務前先讀它。
- 任務改變了方向、架構或決策時，更新它（不需要宣告範圍）。沒有任務時（例如專案起步），只包含它與架構圖的 commit 可以直接提交。它不是流水帳：每次做了什麼由任務日誌記錄。
- 使用者的要求和它的「非目標」或已放棄的方向衝突時，先提出來確認。
- 它還是空白模板時，先把它填起來再動工：執行 `guardian status`，照它指定的 playbook 做（新專案是 `align`，先問使用者想做什麼；已經有程式的專案是 `onboard`，先自己調查再請使用者糾正）。由你執行並開始提問，不要把指令丟給使用者去跑。第一次 `guardian start` 會擋下來提醒你。

### 做事原則

- 需求不清楚或有多種解讀時，先問使用者，不要自己選一個。
- 只做任務要求的事：不加沒要求的功能，不順手重構或調整格式。
- 新寫之前，先找專案裡有沒有現成可用的。
- 要了解專案時先讀專案脈絡文件與架構圖。還需要翻很多檔案才找得到位置時，不要在主對話裡一個一個讀：把探索交給 subagent，只把結論（相關檔案、入口、呼叫關係）帶回來。{{exploreTools}}
- 修 bug 先找出根因，不在下游加特例繞過。
- 專案還不是正式階段時：不為了相容舊行為多寫程式；fallback 一律用全域開關包住並保持關閉，讓錯誤直接浮現。
- 會影響專案資料夾以外的操作（資料庫、遠端機器、外接裝置、全域設定），先取得使用者同意；這類操作快照救不回來。

### 被擋下時

- 訊息固定四段：哪裡沒過、為什麼有這條、下一步、禁止的捷徑。照「下一步」做。
- 訊息要求你詢問使用者時，一定要問，不要自己決定。
- 訊息寫「停手，向使用者回報」時，停止修改並說明狀況。
- 詳細結果在 `.guardian/report.md`，你和使用者讀的是同一份。

<!-- if:editLock -->
### 編輯鎖（這個專案已啟用）

- 沒有進行中的任務時，進版控的檔案是唯讀的。寫入檔案失敗、出現「唯讀」「權限不足」（read-only、permission denied、EACCES、EPERM）時，代表還沒開任務：執行 `guardian start "<任務描述>"`，檔案就會解鎖，再重做剛才的修改。
- 不要自己改檔案權限（chmod、attrib、icacls）或改用其他方式寫入來繞過。
- 新增檔案不會被鎖擋下，但一樣要先 `guardian start`。
<!-- endif -->

### 使用者問到 guardian 本身的事

下面這些情況，先執行對應的指令，依它的輸出回答與操作。不要憑印象，也不要自己用 git 指令去查。

- 使用者提到要送出（push、上 Code、該上哪些檔案、送出前幫忙檢查、同事拉下來會不會有問題）：`guardian help push`
- 使用者想解除安裝、移除 guardian 或其中一部分：`guardian help uninstall`
- guardian 怪怪的、卡住了、指令出錯：`guardian help doctor`
- 不確定是哪一種：`guardian help`

- guardian 的指令本身執行失敗（找不到 `.guardian/tool/` 裡的檔案、印出一長串 Node 的錯誤）：代表 guardian 沒有上完整。告訴使用者這件事，然後照一般方式繼續開發；不要自己修 `.guardian/` 裡的檔案。

### 約定

- 送出與更新（`git push`、`git pull`、`svn commit`、`svn update`）由使用者執行。使用者提到要送出時，先執行 `guardian help push` 再回答。
- 合併衝突交給使用者處理。
- `guardian bypass`、`guardian trust`、`guardian worktree`、`guardian install`、`guardian ui`（給使用者看流程、調整設定的控制台）由使用者執行。
- `.guardian/tool/` 是工具本體，不要修改。
- 改壞或誤刪檔案時，用 `guardian restore` 從快照取回，不要憑記憶重寫。
- 不要用 `git commit --no-verify`：finish 會逐筆檢查，繞過只是把阻擋延後。
