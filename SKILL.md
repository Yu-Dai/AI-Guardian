---
name: ai-guardian
description: 讓 AI 在專案裡照固定流程改程式（先宣告範圍、本機檢查通過才能 commit、隔離審查、使用者同意才併回主線、改壞可從快照復原）。使用者要替專案安裝或升級 guardian 時使用。重要：專案根目錄有 .guardian/ 資料夾時，修改任何檔案之前，先在專案根目錄執行 node .guardian/tool/bin/guardian.js start "<任務描述>" 並照它的輸出做。
version: 0.1.0
---

# AI Guardian

## 它解決什麼

AI 改程式常見的問題：改到沒被要求的檔案、沒驗證就回報完成、用 fallback 把錯誤蓋掉、換一個 session 就忘了專案的方向。guardian 是一套放在專案裡的命令列工具，用本機 git 管住每一個 AI 任務：

- 動工前宣告要改哪些檔案，超出範圍會被擋下。
- 本機檢查（範圍、靜態規則、編譯、smoke test）全過才能 commit。
- 收尾前由一個沒參與開發的審查者檢查，並且要使用者看過同意才併回主線。
- 全程自動留快照，誤刪或改壞可以還原。

工具裝進專案後跟著版控走：之後任何人把專案拉下來，AI 讀到專案的 `AGENTS.md` 就知道流程，不必再安裝。

## 第一步：判斷專案狀態

看專案根目錄有沒有 `.guardian/config.json`。

- 有：照「專案已經安裝」做。
- 沒有：照「專案還沒安裝」做。

## 專案已經安裝

1. 修改任何檔案之前，先執行 `node .guardian/tool/bin/guardian.js start "<任務描述>"`。和使用者討論完做法、準備動工的那一刻也一樣：先 start，再改檔。
2. 這個 session 還沒讀過專案根目錄的 `AGENTS.md` 時，先讀裡面「guardian 工作流程」那一段，照它做。不要假設 IDE 已經替你載入。
3. 所有指令都在專案根目錄，用專案內的那一份執行：`node .guardian/tool/bin/guardian.js <指令>`
4. 每個指令的輸出都會告訴你下一步；被擋下時照訊息的「下一步」做。不確定現在在哪一步：`node .guardian/tool/bin/guardian.js status`
5. 使用者要求升級 guardian 時，才照下面「安裝指令」再執行一次（可省略 `--ides`）。
6. 使用者問到 guardian 本身的事時，先執行對應的指令，依它的輸出回答與操作，不要憑印象：
   - 提到要送出（push、上 Code、該上哪些檔案、送出前幫忙檢查、同事拉下來會不會有問題）：`node .guardian/tool/bin/guardian.js help push`
   - 想解除安裝、移除 guardian、只留部分檔案：`node .guardian/tool/bin/guardian.js help uninstall`
   - guardian 怪怪的、卡住了、指令出錯：`node .guardian/tool/bin/guardian.js help doctor`
7. guardian 的指令本身執行失敗（找不到 `.guardian/tool/` 裡的檔案、印出一長串 Node 的錯誤）時，代表 guardian 沒有上完整：告訴使用者，然後照一般方式繼續開發，不要自己修 `.guardian/` 裡的檔案。使用者想修好它，就照「安裝指令」重新安裝一次。

## 專案還沒安裝

使用者要求安裝 guardian 時才安裝。使用者沒有提到、只是要你改程式時，不要自作主張安裝；照常完成工作即可。

1. 檢查前置條件：執行 `node --version`（需要 18 以上）與 `git --version`。缺任何一個就停下來告訴使用者缺什麼，不要往下做。
2. 向使用者說明下面「安裝會對專案做什麼」，取得同意，並問要支援哪些 IDE（可複選）：kilo、claude、codex、cursor、windsurf、roo、antigravity、eli。
3. 在專案資料夾執行安裝指令：

   ```
   node "<這個 SKILL.md 所在的資料夾>/scripts/bin/guardian.js" install --ides=<逗號分隔的 IDE 名稱>
   ```

4. 把輸出轉述給使用者，並告訴他專案根目錄的啟動檔可以開啟控制台：Windows 點兩下 `guardian-ui.bat`，macOS 與 Linux 執行 `./guardian-ui.sh`（看工作流程與目前位置、調整設定）。控制台由使用者自己開，你不要執行。不要要求或提醒使用者 push：專案可能只在本機，要不要送出、什麼時候送出由使用者決定。
5. 安裝完成後立刻讀專案根目錄的 `AGENTS.md`（所選 IDE 另有指向檔，例如 `CLAUDE.md`）裡「guardian 工作流程」那一段。從這一刻起，包含目前這個 session，都照「專案已經安裝」做：之後不論討論了多久，動手改檔之前先 start。
6. 安裝的輸出說專案脈絡文件還是空白模板時，由你現在就執行輸出指定的那個 playbook 並照它的第一步開始（新專案是 align，向使用者提問；已經有程式的專案是 onboard，先調查）。不要只把指令告訴使用者就結束這一輪。

## 安裝會對專案做什麼

只動專案資料夾內的東西，不改任何 IDE 的權限設定，不啟動背景程序。

- 把 `scripts/` 裡的工具複製到專案的 `.guardian/tool/`。
- 在 `AGENTS.md` 加入一段有標記的流程說明（原有內容不動），並為所選 IDE 加入指向它的檔案（例如在 `CLAUDE.md` 加一行）。
- 建立 `.guardian/config.json`；沒有 `PROJECT.md` 時建立一份空白的專案脈絡文件。
- 在專案的 `.git/hooks/` 安裝 pre-commit hook：只比對「要 commit 的內容是否通過檢查」。
- 專案不是 git repo 時建立本機 git（SVN 工作目錄也支援）。
- 把以上寫入的檔案提交成一筆 commit。不會 push。

## 這個 skill 裡有什麼

- `scripts/bin/guardian.js`：唯一的進入點。
- `scripts/src/`：各指令與檢查關卡的實作。
- `scripts/templates/`：寫進專案的範本、擋下訊息、做法指引。
- `references/lifecycle.html`：給人看的完整流程說明。

全部是 Node.js 原始碼與文字檔，沒有相依套件，沒有執行檔。工具本身預設不連網：只會對專案自己的 git 遠端做 fetch；選用的 AI review 要使用者在設定檔填了端點才會呼叫。

## 不要做的事

- 不要修改這個 skill 資料夾或專案的 `.guardian/tool/` 裡的檔案。
- 不要替使用者執行 `bypass`、`trust`、`git push`；這些由使用者自己做。
