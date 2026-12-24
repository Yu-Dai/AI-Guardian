guardian 的所有「擋下」訊息。每則固定四段：what（哪裡沒過）、why（為什麼有這條）、next（下一步）、forbidden（禁止的捷徑）。
要調整引導文字改這份檔案即可，不用改程式。專案可以在 .guardian/messages.md 用同樣格式逐則覆寫。
{{名稱}} 會被程式帶入的內容取代。
group 與 when 只給人看（控制台用來分組、說明這一則在什麼情況下出現），不會送給 AI，專案也不能覆寫。

=== stop ===
title: 停手
group: any
when: 任何一關連續失敗到上限時，取代那一則原本的「下一步」。
next: 同一條規則已連續失敗 {{count}} 次。停手，不要再改、不要再重跑。
向使用者回報：卡在哪一關、你試過什麼、報告檔 .guardian/report.md 的內容，等使用者決定下一步。

=== not-installed ===
title: 這個資料夾還沒有安裝 guardian
group: any
when: AI 在還沒安裝 guardian 的資料夾執行 guardian 指令時。
what: 找不到 git repo 或 .guardian/config.json。
why: 所有關卡都靠安裝時建立的本機 git 與設定檔運作。
next: 請使用者在專案資料夾執行 guardian install，完成後再重跑剛才的指令。
SVN 專案的本機 git 不進 SVN，所以每位同仁 checkout 之後都要各自執行一次。
forbidden: 不要自己 git init，也不要手動建立 .guardian 內的檔案。

=== human-only ===
title: 這個指令只能由人執行
group: any
when: AI 自己執行了 guardian trust、guardian bypass 這類只能由你執行的指令時。
what: {{command}} 需要在互動式終端機由人輸入確認碼，目前不是互動式終端機。
why: 繞過關卡與重新信任保護檔案會寫入稽核紀錄，必須由人負責。
next: 向使用者說明你被哪一關擋下、為什麼想繞過，由使用者自己決定要不要在終端機執行。
forbidden: 不要嘗試用其他方式模擬輸入，也不要改用 git commit --no-verify。

=== start-task-exists ===
title: 這個目錄已有進行中的任務
group: start
when: 上一個任務還沒收尾，AI 又執行 guardian start 想開新任務時。
what: 進行中的任務：{{description}}（分支 {{branch}}，開始於 {{startedAt}}）。
why: 一個目錄同時只能有一個任務，否則範圍比對與戳記會混在一起。
next: 先把目前任務做完：guardian check → git add -A && git commit → guardian finish。
如果使用者要平行處理另一件事，請使用者自己執行 guardian worktree add <名稱>，並用新的編輯器視窗開啟它。
你的工作階段綁在目前開啟的資料夾上，無法中途換到另一個 worktree。
forbidden: 不要刪除 .git 內的任務狀態，不要自己建立 worktree 或切換分支。

=== start-doc-unfilled ===
title: 專案脈絡文件還是空白的，先和使用者對齊大方向
group: start
when: 專案脈絡文件還是空白模板，AI 第一次開正式任務時。同一份工作目錄只會問一次。
what: {{doc}} 還是空白模板：這個專案還沒有記下目標、非目標、環境與階段。
why: 專案剛開始時先把大方向對齊，之後每個任務、每個新 session 才有共同的依據。只有專案一開始需要做這一次。
next: 先不要動工。執行 guardian playbook {{playbook}}，照內容做。{{lead}}
{{opening}}
對談完、填好 {{doc}} 之後，再重新執行 guardian start。
使用者自己明確表示不需要對齊時（例如這是既有專案，只是要加功能），才改用：guardian start "{{description}}" --align=skip
forbidden: 不要主動提議跳過，不要沒有使用者的明確表示就加上 --align=skip，也不要自己隨手填 {{doc}} 來通過這一關。

=== start-overview-due ===
title: 已經連續做了 {{count}} 個功能，先問使用者要不要整體看一次
group: start
when: 上次全局檢視之後收尾的正式任務累積到設定的數量，AI 再開下一個任務時。使用者回答之後才繼續。
what: 上次全局檢視之後，這個專案已經收尾了 {{count}} 個正式任務，還沒有人回頭整體看過：
{{tasks}}
{{hot}}
why: 功能是一個一個加上去的，每次只看當下那一塊。時間久了常會出現：兩個功能做類似的事、新的做法和舊的不一致、被取代的東西沒清掉。這些問題單看任何一個任務都看不出來，而且越晚處理越難改。要不要現在處理，由使用者決定。
next: 現在停下來，先不要開任務。向使用者提問（用你的提問工具，或結束這一輪等他回覆）。提問要包含這四件事，用使用者聽得懂的話講，不要只丟一句「要不要做全局檢視」：
  1. 已經連續做了 {{count}} 個功能，還沒有回頭整體看過。
  2. 為什麼現在問：上面「為什麼有這條」的原因，用一兩句白話說。
  3. 這段期間做了哪些功能（把上面的清單列給他看；有「被反覆修改的檔案」也一起列）。
  4. 他可以怎麼選：現在整體看一次（你只會列出建議整理的地方給他挑，不會直接改）、這次先跳過、或先做完手上這個下次再說。
收到回答之後：
  要整體看一次：執行 guardian playbook overview，照內容做。清單給使用者挑完之後，開第一個要做的任務時加上 --overview=done。
  這次先跳過：guardian start "{{description}}" --overview=skip
  先做完手上這個：guardian start "{{description}}" --overview=later（下一次開任務時會再問）
forbidden: 不要替使用者決定，不要沒問就加上 --overview。不要只問一句而不講原因與這段期間做了什麼。

=== start-protected-pending ===
title: 工作區有還沒提交的保護檔案變更
group: start
when: AI 開任務時，設定檔、規則或 guardian 工具本身有還沒由你確認的修改。
what: 開始任務前，以下受保護的檔案（guardian 的設定、規則或工具本體）有還沒提交的變更：
{{detail}}
why: 任務開始前還沒提交的變更會算進這個任務，而保護檔案不能由任務修改；它們要由人確認。
next: 停下來向使用者回報這些檔案。請使用者擇一：執行 guardian trust 確認並提交它們，或自行還原。處理完再重新執行 guardian start。
forbidden: 不要自己提交、還原或修改這些檔案。

=== start-svn-pending ===
title: SVN 專案有還沒同步的變更
group: start
when: SVN 專案：AI 開任務時，工作區有還沒記成 commit 的變更（通常是你剛做完 svn update）。
what: 開始任務前，工作區有以下還沒記成 commit 的變更：
{{detail}}
why: 在 SVN 專案裡，這些多半是 svn update 帶進來的別人的修改；任務開始前還沒提交的變更會算進這個任務，別人的修改不該算在裡面。
next: 停下來請使用者執行 guardian sync（把它們記成一筆同步 commit），再重新執行 guardian start。
forbidden: 不要自己執行 guardian sync 或 git commit 來清掉這些變更。

=== start-lab-exists ===
title: 這個目錄有進行中的實驗
group: start
when: 實驗還沒結束，AI 又想開新任務或新實驗時。
what: 進行中的實驗：{{description}}（分支 {{branch}}，開始於 {{startedAt}}）。
why: 一個目錄同時只能有一個任務或實驗。
next: 問使用者這個實驗要怎麼處理：
  丟掉：guardian finish --discard
  整個轉成正式任務：guardian start "<任務描述>" --from-lab
  只留幾個檔案：guardian start "<任務描述>" --from-lab <路徑...>
forbidden: 不要自己決定丟掉使用者還沒看過的實驗。

=== start-behind ===
title: 本機落後上游
group: start
when: AI 開任務時，本機分支比遠端舊。
what: 目前分支 {{branch}} 落後 {{upstream}} 共 {{behind}} 筆 commit。
why: 要基於最新版還是目前這一版動工，只有使用者知道；有人就是要基於舊版改。
next: 問使用者「要用最新版還是目前版本？」，再依回答重跑：
  用最新版：guardian start "{{description}}" --base=latest
  用目前版本：guardian start "{{description}}" --base=current
forbidden: 不要自己決定，不要自己執行 git pull、git merge 或 git rebase。

=== start-diverged ===
title: 本機與上游已分歧，無法直接更新到最新版
group: start
when: AI 開任務時，本機和遠端各有對方沒有的 commit。
what: 分支 {{branch}} 無法快轉到 {{upstream}}：
{{detail}}
why: 本機有上游沒有的變更，硬合併可能產生衝突，這要由人處理。
next: 停手，向使用者回報上面的訊息，並轉告建議的做法：
  1. 使用者在 {{branch}} 執行 git pull，把遠端的變更併進來（需要手動解衝突時，commit 前先執行 guardian bypass --reason="<理由>"）
  2. 使用者 git push
  3. 再請 AI 重跑 guardian start
forbidden: 不要自己執行 git pull、git merge、git rebase、git reset。

=== no-task ===
title: 目前沒有進行中的任務
group: any
when: AI 沒有先開任務，就執行 check、scope、audit、finish、smoke 這類需要任務的指令時。
what: 這個目錄沒有任務狀態，{{command}} 需要先有任務。
why: 範圍比對、戳記與任務日誌都掛在任務上。
next: 執行 guardian start "<任務描述>" 開始任務。
forbidden: 不要手動建立任務狀態檔。

=== scope-usage ===
title: guardian scope 用法不正確
group: check
when: AI 用 guardian scope 擴大範圍，但沒附理由、路徑寫錯，或想把整個專案宣告成範圍時。
what: {{detail}}
why: 範圍的每一次修改都要留下理由，會寫進報告與任務日誌。
next: guardian scope <modify|add|delete> <路徑...> --reason="<為什麼需要擴大範圍>"
範圍還沒鎖定（還沒有通過過宣告關）時，直接編輯 .guardian/current-task.md 即可。
forbidden: 不要為了過關而宣告整個專案（例如 `**` 或 `/`）。

=== declaration-missing ===
title: 找不到任務宣告檔
group: check
when: AI 執行 check 時，任務單（.guardian/current-task.md）不見了。
what: .guardian/current-task.md 不存在。
why: check 要拿宣告的範圍和實際變更比對。
next: 向使用者回報宣告檔遺失。不要自己重建。
forbidden: 不要手動建立宣告檔，不要改 .git 內的任務狀態。

=== declaration-incomplete ===
title: 任務宣告還沒填完
group: check
when: AI 還沒把任務單的範圍、入口、驗證方式、不做什麼填完，就執行 check 時。
what: .guardian/current-task.md 以下欄位是空的：
{{detail}}
why: 宣告是之後比對「你實際改了什麼」的依據，沒有宣告就無法判斷改動有沒有超出範圍。
next: 打開 .guardian/current-task.md 把上面的欄位填完（清單沒有項目就寫「無」），再重跑 guardian check。
forbidden: 不要填「視情況」「相關檔案」這類模糊內容，不要用 `**` 涵蓋整個專案。

=== scope-changed-directly ===
title: 範圍清單被直接修改
group: check
when: 範圍在第一次 check 鎖定之後，AI 直接改了任務單裡的範圍清單。
what: 宣告檔的範圍和已鎖定的範圍不一致：
{{detail}}
why: 範圍在第一次 check 時就鎖定了，之後的修改必須附理由並留下紀錄。
next: 把宣告檔的範圍清單改回原樣，需要擴大範圍時改用：
  guardian scope <modify|add|delete> <路徑...> --reason="<理由>"
forbidden: 不要直接編輯宣告檔的範圍清單，不要改 .git 內的任務狀態。

=== scope-undeclared-delete ===
title: 有未宣告的刪除
group: check
when: AI 刪除或搬走了沒有事先宣告要刪除的檔案。
what: 以下檔案被刪除（或改名搬走），但不在宣告的「要刪除」清單：
{{detail}}
why: 誤刪檔案是最難發現、損失最大的錯誤，所以每一個刪除都必須事先宣告。
next: 如果是誤刪：guardian restore 可以從快照救回。
如果確實要刪：guardian scope delete <路徑...> --reason="<為什麼要刪>"，再重跑 guardian check。
forbidden: 不要為了過關把檔案內容清空來取代刪除，不要用 `**` 宣告。

=== scope-out-of-range ===
title: 改動超出宣告範圍
group: check
when: AI 修改或新增了任務單範圍以外的檔案。
what: 以下檔案有變更，但不在宣告的範圍內：
{{detail}}
why: 只動宣告過的檔案，才能確定這次任務沒有順手改到不相干的東西。
next: 如果是不小心改到：把那些檔案還原（guardian restore 可以查看快照）。
如果確實需要：guardian scope <modify|add> <路徑...> --reason="<為什麼需要>"，再重跑 guardian check。
forbidden: 不要用 `**` 之類的寫法涵蓋整個專案，不要把變更藏到被 .gitignore 忽略的路徑。

=== scope-protected ===
title: 碰到了保護路徑
group: check
when: AI 在任務中動到 guardian 的設定、規則、工具，或 AGENTS.md 裡的流程說明。
what: 以下內容受保護（skill、guardian 的設定與規則區塊），不允許在任務中修改：
{{detail}}
why: 這些檔案決定了 AI 的行為規則與關卡本身，被改掉等於關卡失效。
next: 執行 guardian restore protected 把它們還原，再重跑 guardian check。
如果使用者真的要改這些內容，由使用者在任務結束後自己改，並執行 guardian trust。
forbidden: 不要修改 .guardian/config.json 的 protectedPaths 來解除保護。

=== static-violation ===
title: 靜態檢查沒過
group: check
when: AI 新增的內容留下 TODO 類標記、備份檔名、衝突標記、機密檔，或打開了不該開的 Fallback 開關。
what: 以下位置違反靜態規則：
{{detail}}
why: 這些是補丁、殭屍碼、技術債或機密外洩的常見痕跡，進了版控就很難清乾淨。
next: 逐條修正後重跑 guardian check。暫時解請確實完成或移除，舊版檔案請直接刪除（並用 guardian scope delete 宣告）而不是改名留著，機密檔請加進 .gitignore，Fallback 開關請關掉。
forbidden: 不要用改寫字樣（例如把 TODO 拆開寫）來躲規則，不要修改或刪除規則檔，不要為了讓測試通過而打開 Fallback 開關。

=== build-failed ===
title: 編譯沒過
group: check
when: 有設定編譯指令，而 check 執行它失敗時。
what: 編譯指令失敗（{{command}}），輸出最後幾行：
{{detail}}
完整輸出：{{evidence}}
why: 編不過的程式碼不能進版控。
next: 依錯誤訊息修正後重跑 guardian check。
forbidden: 不要修改 .guardian/config.json 的編譯指令，不要註解掉編不過的程式碼來過關。

=== smoke-failed ===
title: smoke test 沒過
group: check
when: check 執行 smoke test，其中一條失敗時。
what: 「{{name}}」失敗（{{command}}），輸出最後幾行：
{{detail}}
完整輸出：{{evidence}}
why: smoke test 由 guardian 親自執行並保存輸出，是「真的能動」的證據。
next: 依輸出找出根因、修正後重跑 guardian check。
forbidden: 不要修改測試腳本或設定讓它直接回報成功，不要在回報中自述「已驗證」。

=== review-blocked ===
title: AI review 沒過
group: check
when: 有設定 AI review，而它指出這次的變更有問題時。
what: 審查指出以下問題（皆有對應行號）：
{{detail}}
why: 補丁式修改與重複邏輯是 regex 抓不到的技術債，由 LLM 針對這次的 diff 審查。
next: 逐條修正後重跑 guardian check。同一份 diff 的審查結果有快取，不改程式碼重跑不會有不同結果。
如果你認為審查有誤，向使用者說明理由，由使用者決定是否繞過。
forbidden: 不要靠反覆重跑碰運氣，不要為了改變 diff 而加入無意義的修改。

=== tree-changed ===
title: 檢查過程中檔案被改動
group: check
when: check 執行期間檔案被改動（多半是編譯或測試產生了沒被忽略的檔案）。
what: check 開始和結束時的工作區內容不同：
{{detail}}
why: 戳記代表「通過檢查的那一份內容」；編譯或測試產生了沒被忽略的檔案，或有人在檢查途中改檔，戳記就不成立。
next: 如果是編譯／測試產物：請使用者把它們加進 .gitignore。否則等檔案穩定後重跑 guardian check。
forbidden: 不要把產物加入版控來過關。

=== commit-no-task ===
title: 沒有進行中的任務，不能 commit
group: commit
when: AI 沒有開任務就執行 git commit。
what: 這個目錄沒有跑過 guardian start。
why: 沒有任務就沒有宣告與 baseline，無法知道這次 commit 改了什麼。
next: 執行 guardian start "<任務描述>"（目前未 commit 的改動會算進這個任務，不會遺失），再依流程 check → commit。
使用者本人要直接 commit 時，請使用者在終端機執行 guardian bypass。
forbidden: 不要使用 git commit --no-verify；finish 會逐筆檢查，繞過只是把阻擋延後。

=== commit-merge-no-task ===
title: 這是合併的 commit，要由使用者確認
group: commit
when: 沒有任務時，AI 想提交一筆合併的 commit（git pull 或 git merge 之後）。
what: 目前正在合併（git pull 或 git merge 之後解衝突），而且沒有進行中的任務。
why: 合併與解衝突由人處理；guardian 無法替這份內容跑關卡，所以要人明確放行。
next: 如果你是 AI：停手，向使用者回報。
如果你是使用者：在終端機執行 guardian bypass --reason="<例如：git pull 後手動解衝突>"，再 git commit。
forbidden: 不要使用 git commit --no-verify，AI 不要自己解衝突或執行 guardian bypass。

=== commit-no-stamp ===
title: 還沒通過 check，不能 commit
group: commit
when: AI 沒有先通過 check 就執行 git commit。
what: 準備 commit 的內容沒有對應的戳記。
why: pre-commit 只比對戳記；所有檢查都在 guardian check 裡。
next: 執行 guardian check，通過後 git add -A 再 git commit。
forbidden: 不要使用 git commit --no-verify；finish 會逐筆檢查，繞過只是把阻擋延後。

=== commit-stamp-mismatch ===
title: 準備 commit 的內容和通過 check 的內容不同
group: commit
when: AI 通過 check 之後又改了檔案，沒有重跑 check 就執行 git commit。
what: 最近一次通過 check 的內容（{{stamped}}）和這次要 commit 的內容（{{staged}}）不一致。
why: 戳記是「整個工作區」的內容 hash，check 之後只要動過任何一行，或只 commit 其中一部分，就不相符。
next: 如果只加了一部分檔案：git add -A 後再 commit。
如果 check 之後改過檔案：重跑 guardian check，通過後 git add -A 再 commit。
forbidden: 不要使用 git commit --no-verify，不要分批 commit 來湊 hash。

=== lab-finish ===
title: 實驗任務不能直接收尾合併
group: finish
when: AI 對實驗任務執行 guardian finish，想直接合併。
what: 「{{description}}」是實驗任務，它的分支不會被合併。
why: 實驗沒有經過任何關卡。要進主線的內容必須轉成一般任務，走完整流程。
next: 先把實驗結果展示給使用者，再依使用者的決定：
  丟掉：guardian finish --discard
  整個轉成正式任務：guardian start "<任務描述>" --from-lab
  只留幾個檔案：guardian start "<任務描述>" --from-lab <路徑...>
forbidden: 不要用 git merge 或 cherry-pick 把實驗分支的內容帶進主線。

=== finish-approval ===
title: 併回主線前，要先讓使用者看過結果
group: finish
when: AI 執行 finish 時，還沒把結果給你看過並取得你的同意（包含第一次就自己帶上 --approved）。
what: {{premature}}檢查都通過了，但還沒有使用者同意併回 {{target}} 的紀錄。
why: 關卡只能確認「沒有違規」，不能確認「做出來的是使用者要的」。合併前對齊，比合併後才發現不對便宜。
next: 現在停下來，這一輪不要再執行任何指令。
向使用者提問（用你的提問工具，或結束這一輪等他回覆）：把下面的內容給他看，並問「是否同意併回 {{target}}？」
要給使用者看的內容：改了哪些檔案、怎麼實際試、check 報告（.guardian/report.md）的重點、還有什麼沒做、專案脈絡文件有沒有更新與理由，以及隔離審查的結果（原樣列出，不要只挑好的講）：
{{audit}}
收到使用者的回答之後：
  使用者同意：guardian finish --approved
  使用者要求修改：照改，重跑 check、commit、audit 後再問一次。
forbidden: 在收到使用者的回答之前執行 guardian finish --approved。「展示」和「執行」不能在同一個回覆裡：你自己寫出展示內容不算使用者看過，必須等到使用者真的回答。

=== audit-not-ready ===
title: 還不能開始隔離審查
group: finish
when: AI 執行 guardian audit，但還沒到可以審查的狀態（例如還有沒提交的修改）。
what: {{detail}}
why: 審查結果綁定「被審查的那一份內容」。內容還沒通過 check 並 commit，審查完又會變動，結果馬上失效。
next: 先完成：guardian check → git add -A && git commit -m "<訊息>"，再執行 guardian audit。
forbidden: 不要用 git commit --no-verify 跳過 check。

=== finish-audit-missing ===
title: 還沒有對得上的隔離審查結果
group: finish
when: AI 執行 finish，但還沒有換人審查，或審查之後內容又變了。
what: {{detail}}
why: finish 前要由沒有參與開發的審查者檢查 smoke test、Fallback、重複變數、雙來源與文件是否過時。這些問題寫的人自己最不容易看到。
next: 執行 guardian audit，照它印出的步驟開一個隔離的審查者。審查者完成後再執行 guardian finish。
forbidden: 不要自己建立或填寫 .guardian/audit-result.md，也不要把舊結果裡的 tree 改成新的。

=== finish-audit-incomplete ===
title: 隔離審查的結果沒有填完
group: finish
when: 審查結果裡有項目沒寫結論或證據。
what: 以下項目缺少結論或證據（結論只能是：通過、有問題、無法判斷）：
{{detail}}
why: 每一項都要表態並附證據，否則無從分辨是檢查過了還是跳過了。
next: 重新開一個審查者，交給它的指示只有這一句：
  讀 .guardian/audit-brief.md，把 .guardian/audit-result.md 裡還沒填的項目補完。
審查者回報完成後，由你執行 guardian finish。
forbidden: 不要自己替審查者填上結論；不要叫審查者執行 guardian finish 或任何 guardian 指令。

=== finish-audit-findings ===
title: 隔離審查發現需要使用者決定的項目
group: finish
when: 審查者在某些項目寫了「有問題」或「無法判斷」。
what: {{premature}}以下項目的結論是「有問題」或「無法判斷」：
{{detail}}
why: guardian 不判斷審查內容的對錯，這些要由使用者決定：現在修，還是接受並記錄。
next: 現在停下來，這一輪不要再執行任何指令。
向使用者提問（用你的提問工具，或結束這一輪等他回覆）：把上面的內容原樣給他看，並問「要現在修，還是接受現狀？」
收到使用者的回答之後：
  要修：照使用者的意思修改 → guardian check → commit → guardian audit（重新審查）→ guardian finish。
  使用者接受現狀：guardian finish --approved（會記入任務日誌）。
forbidden: 在收到使用者的回答之前執行 guardian finish --approved；不要修改審查結果檔讓它變成通過。

=== finish-dirty ===
title: 工作目錄不乾淨，不能收尾
group: finish
when: AI 執行 finish 時，還有沒提交的修改。
what: 還有未 commit 的變更：
{{detail}}
why: finish 只交接已經通過 check 並 commit 的內容。
next: guardian check → git add -A && git commit，然後重跑 guardian finish。
forbidden: 不要用 git stash、git checkout -- 或 git clean 把變更藏起來或丟掉。

=== finish-unstamped ===
title: 有 commit 沒有對應的戳記
group: finish
when: 任務分支上有沒通過 check 的 commit（例如用 --no-verify 繞過）。
what: 任務分支上以下 commit 沒有通過 check 的紀錄（可能是用 --no-verify 提交的）：
{{detail}}
why: 每一筆 commit 都必須是通過 check 的內容，繞過 hook 的 commit 不能交接。
next: 停手，向使用者回報這些 commit。由使用者決定要重做，還是在終端機執行 guardian bypass 留下稽核紀錄。
forbidden: 不要用 git reset、git rebase、git commit --amend 改寫歷史來掩蓋。

=== finish-needs-recheck ===
title: 併入上游後還沒重跑 check
group: finish
when: 併入遠端的新變更之後，AI 沒有重跑 check 就執行 finish。
what: 目前的內容（併入上游之後）沒有通過 check 的紀錄。
why: 併入上游會改變內容，原本的戳記就失效了，合併後的結果必須重新檢查。
next: 執行 guardian check，通過後再執行 guardian finish。check 後如果有修改，先 git add -A && git commit。
forbidden: 不要用 git reset 把合併退掉來閃過檢查。

=== finish-summary-missing ===
title: 完成摘要還沒填
group: finish
when: AI 執行 audit 或 finish 時，任務單的「完成摘要」還沒填。
what: .guardian/current-task.md 的「完成摘要」以下欄位是空的：
{{detail}}
why: 任務日誌的事實部分由 guardian 填，但「做了什麼、為什麼、遺留問題、專案文件要不要更新」只有你知道，下一個接手的人要靠它。
next: 填完這幾欄（沒有遺留問題就寫「無」），再重跑 guardian finish。這份檔案不進版控，修改它不需要重跑 check。
「專案文件是否需要更新」：這次任務改變了方向、架構或決策，就先更新專案脈絡文件（改完要重跑 check 與 commit），再寫改了哪一節；沒有就寫「不需要」與理由。
forbidden: 不要寫空泛內容（例如「完成任務」）。

=== finish-upstream-ask ===
title: 上游有新的變更，需要使用者決定是否併入
group: finish
when: 收尾時發現遠端的目標分支多了新的 commit。
what: 目標分支 {{target}} 的上游 {{upstream}} 多了 {{behind}} 筆 commit。
why: 基於舊版的任務不一定該被拉到最新，這要由使用者決定。
next: 問使用者「要不要併入上游最新變更？」，再依回答重跑：
  要併入：guardian finish --upstream=merge（併入後戳記失效，必須重跑 guardian check 再 finish）
  不併入：guardian finish --upstream=skip
forbidden: 不要自己決定，不要自己執行 git pull、git merge 或 git rebase。

=== finish-conflict ===
title: 合併衝突，停手交給人
group: finish
when: 收尾合併時發生衝突。
what: {{action}} 時發生衝突，合併已取消，工作目錄已回到合併前的狀態。衝突檔案：
{{detail}}
雙方改動詳見 .guardian/report.md。
why: 衝突代表兩邊對同一段程式有不同意圖，不能由 AI 猜。
next: 停手，向使用者回報衝突檔案清單與報告檔位置，等使用者處理。
forbidden: 不要自己解衝突，不要用 git merge -X ours/theirs、git checkout --ours/--theirs。

=== finish-target-busy ===
title: 目標分支所在的目錄無法合併，停手交給人
group: finish
when: 收尾時，目標分支正取出在另一個目錄，而且那裡無法合併。
what: 目標分支 {{target}} 目前取出在 {{path}}，git 拒絕在那裡合併：
{{detail}}
why: 那個目錄有還沒提交的修改會被合併蓋掉。那是別人（或另一個任務）進行中的工作，不能動。
next: 停手，向使用者回報上面的訊息。任務分支的內容都還在。使用者整理好那個目錄後，重跑 guardian finish 即可。
forbidden: 不要到那個目錄去 stash、還原或提交任何東西，不要改用 git merge 自己合併。

=== worktree-usage ===
title: guardian worktree 用法不正確
group: any
when: 執行 guardian worktree 時參數不對。
what: {{detail}}
why: worktree 只由 guardian 建立與移除（放在專案目錄外並上鎖），才不會被誤刪。
next: 這組指令由使用者執行：
{{usage}}
forbidden: 不要直接使用 git worktree 指令。

=== worktree-busy ===
title: 這個 worktree 還有東西，不能直接移除
group: any
when: 要移除的 worktree 裡還有進行中的任務或沒提交的修改時。
what: worktree「{{name}}」：
{{detail}}
why: 移除會讓還沒交接的工作消失。
next: 正常做法是在那個 worktree 裡把任務做完（guardian finish 會自動移除它）。
確定要放棄時，由使用者在終端機執行 guardian worktree remove {{name}} --force（移除前會先留快照）。
forbidden: 不要用 git worktree remove 或直接刪除資料夾。

=== finish-diverged ===
title: 本機與遠端分歧，停手交給人
group: finish
when: 收尾時，目標分支和遠端各有對方沒有的 commit。
what: 目標分支 {{target}} 和上游 {{upstream}} 已分歧：本機多 {{ahead}} 筆、遠端多 {{behind}} 筆。
why: 有人直接改過本機的目標分支，要怎麼整併必須由人決定。
next: 停手，向使用者回報。任務分支 {{branch}} 的內容都還在，不會遺失。轉告建議的做法：
  1. 使用者執行 git checkout {{target}}，再 git pull 把遠端的變更併進來（需要手動解衝突時，commit 前先執行 guardian bypass --reason="<理由>"）
  2. 使用者執行 git checkout {{branch}} 回到任務分支
  3. 再請 AI 重跑 guardian finish
之後做完一個任務就 push，可以避免本機累積未送出的內容。
forbidden: 不要自己執行 git pull、git rebase、git reset、git push。

=== sync-not-allowed ===
title: 現在不能做同步 commit
group: any
when: 在不適用的情況下執行 guardian sync 時（不是 SVN 專案，或任務還在進行中）。
what: {{detail}}
why: 同步 commit 是把使用者 svn update 後的變更記成一筆紀錄，只能在沒有進行中任務的主線上做。
next: {{next}}
forbidden: 不要自己執行 svn update。

=== smoke-usage ===
title: guardian smoke 用法不正確
group: check
when: AI 用 guardian smoke 新增或移除 smoke test，但參數不對、名稱重複，或想動你寫在設定檔裡的那幾條。
what: {{detail}}
why: smoke test 是 check 會親自執行的指令，用來確認做出來的東西真的能動。清單由你隨任務維護。
next: guardian smoke（列出全部）
guardian smoke add "<名稱>" "<指令>"（指令成功時結束碼要是 0）
guardian smoke remove "<名稱>"
forbidden: 不要加一條永遠會過的指令來充數（例如只印一行字）。

=== smoke-add-failed ===
title: 這條 smoke test 現在就跑不過，沒有收進清單
group: check
when: AI 新增一條 smoke test，但那條指令當場就執行失敗。
what: 「{{name}}」的指令 {{command}} 執行失敗：
{{detail}}
完整輸出：{{evidence}}
why: 收進清單的指令每次 check 都會執行。現在就失敗的指令收進來，下一次 check 一定卡住。
next: 看輸出判斷是哪一種：
  程式真的有問題：先修好程式，再重新 guardian smoke add。
  指令寫錯了（路徑、參數、環境裡沒有這個工具）：改成這台電腦上跑得起來的指令再加。
  這個功能沒辦法用一行指令驗：不用加，繼續原本的工作。
forbidden: 不要改成一條不驗任何東西的指令來通過。

=== uninstall-blocked ===
title: 現在還不能解除安裝
group: any
when: 使用者想解除安裝，但還有進行中的任務或沒提交的修改時。
what: {{detail}}
why: 解除安裝會把移除的內容提交成一筆 commit。任務做到一半或有沒提交的修改時，會把不相干的東西混在一起，也救不回任務分支上的工作。
next: 把上面的狀況告訴使用者，問他要怎麼處理那些還沒完成的東西。處理完再重新執行 guardian uninstall。
forbidden: 不要自己丟掉使用者還沒提交的修改，不要手動刪除 .guardian/ 來繞過。

=== uninstall-approval ===
title: 解除安裝之前，要先讓使用者看過會移除什麼
group: any
when: AI 執行 guardian uninstall 時，使用者還沒看過會移除與保留的清單並同意（包含第一次就自己帶上 --approved）。
what: {{premature}}{{detail}}
why: 解除安裝會刪檔案並提交，是使用者的決定，不是你的。他可能只是想暫時關掉某個檢查，或想保留其中一部分。
next: 現在停下來。把上面的清單原樣給使用者看，問他：「確定要解除安裝嗎？」
使用者同意之後：guardian uninstall{{flag}} --approved
只有使用者明確說連專案脈絡文件與架構圖也要移除時：改成 guardian uninstall --all（會另外列一份清單給他確認）。
使用者只是不想被擋：不用解除安裝，告訴他編輯鎖可以在控制台的「設定」關掉。
forbidden: 不要沒有使用者的明確同意就加上 --approved，不要自己手動刪檔案。
