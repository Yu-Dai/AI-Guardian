---
name: guardian
description: 替專案安裝或升級 guardian（管理 AI 任務的工作流程：開始任務、宣告範圍、本機檢查、隔離審查、收尾、快照復原）。使用者要在專案安裝、升級 guardian 時使用。專案裝好之後不需要這個 skill：工具在專案的 .guardian/tool/ 裡，流程寫在專案的 AGENTS.md。
---

# guardian

這個資料夾本身就是完整的工具，不需要另外安裝套件。需要 Node.js 18 以上與 git。

## 替專案安裝或升級

安裝會改動專案並提交一筆 commit，先取得使用者同意，再在專案資料夾執行：

```
node "<這個 skill 資料夾的絕對路徑>/bin/guardian.js" install --ides=<使用者用的 IDE，逗號分隔>
```

可用的名稱：kilo、claude、codex、cursor、windsurf、roo、antigravity、eli。

install 會把工具本體複製到專案的 `.guardian/tool/` 並提交。專案只要做一次；之後任何人把專案拉下來都不必再安裝。專案已經裝過時，同一個指令就是升級（可省略 `--ides`）。

## 專案已經安裝時

不需要這個 skill。流程寫在專案根目錄的 `AGENTS.md`，指令都在專案根目錄用專案內的那一份執行：

```
node .guardian/tool/bin/guardian.js <指令>
```

- 每個指令的輸出都會告訴你下一步。
- 被擋下時訊息固定四段（哪裡沒過、為什麼、下一步、禁止的捷徑），照「下一步」做。
- 不確定現在在哪一步：`node .guardian/tool/bin/guardian.js status`。

## 這個資料夾不要動

不要修改這個 skill 資料夾裡的任何檔案，也不要修改專案的 `.guardian/tool/`。專案要調整做法時，改專案自己的 `.guardian/` 設定（由使用者執行 `guardian trust` 確認）。
