---
name: guardian
description: 用 guardian 管理會修改檔案的 AI 任務：開始任務、宣告範圍、本機檢查、隔離審查、收尾，以及誤刪或改壞時從快照復原。專案裡有 .guardian/ 資料夾、使用者提到 guardian，或要在專案安裝這套工作流程時使用。
---

# guardian

這個資料夾本身就是完整的工具，不需要另外安裝套件。需要 Node.js 18 以上與 git。

## 怎麼執行

所有指令都用這個資料夾裡的進入點執行（以下簡寫成 `guardian`）：

```
node "<這個 skill 資料夾的絕對路徑>/bin/guardian.js" <指令>
```

使用者已經執行過 `npm link` 時，可以直接用 `guardian <指令>`。

## 專案還沒安裝時

專案根目錄沒有 `.guardian/config.json`，就請使用者同意後執行：

```
guardian install --ides=<使用者用的 IDE，逗號分隔>
```

可用的名稱：kilo、claude、codex、cursor、windsurf、roo、antigravity、eli。

## 專案已經安裝時

流程寫在專案根目錄的 `AGENTS.md`，照它做。你不必記住整套流程：

- 每個指令的輸出都會告訴你下一步。
- 輸出提到 `guardian playbook <名稱>` 時，執行它並照內容做。
- 被擋下時訊息固定四段（哪裡沒過、為什麼、下一步、禁止的捷徑），照「下一步」做。
- 不確定現在在哪一步：`guardian status`。

## 這個資料夾不要動

不要修改這個 skill 資料夾裡的任何檔案。專案要調整做法時，改專案自己的 `.guardian/`（由使用者執行 `guardian trust` 確認）。
