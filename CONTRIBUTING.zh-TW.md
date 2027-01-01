# Firecrawl 貢獻指南

[English](./CONTRIBUTING.md) | **繁體中文**

感謝你協助改進 Firecrawl！每次變更請專注於一個目標，並附上測試結果等佐證，讓審查 pull request 的人能輕鬆確認程式行為有何改變。

## 選擇合適的工作流程

| 想做的事 | 從這裡開始 |
| --- | --- |
| 修改 API、背景工作程序（worker）或測試 | [在本機執行 Firecrawl 以進行開發](https://docs.firecrawl.dev/contributing/guide) |
| 在自己的基礎架構上執行 Firecrawl，且不修改產品程式碼 | [自行架設 Firecrawl](https://docs.firecrawl.dev/contributing/self-host) |
| 修改 SDK | [`apps/`](./apps/) 下對應的目錄和該套件的指令碼 |
| 改進公開文件 | [`firecrawl-docs`](https://github.com/firecrawl/firecrawl-docs) 儲存庫 |

本機開發與自行架設的流程不同。本機開發使用 API 的測試環境管理工具（harness）和 `apps/api/.env`，透過 Docker Compose 部署時則使用儲存庫根目錄的設定。請勿將其中一份環境設定檔的內容複製到另一份。

## 設定 API 開發環境

初次設定開發環境時，請以官方的[本機執行指南](https://docs.firecrawl.dev/contributing/guide)為準。這份指南介紹 Node.js 22、pnpm `11.4.0`、Redis，以及由 harness 管理的 PostgreSQL 和 RabbitMQ 容器，並帶你在本機擷取網頁、驗證結果。

專案的指令定義在 [`apps/api/package.json`](./apps/api/package.json)。請在 `apps/api` 目錄中執行以下指令。

```bash
pnpm install
pnpm start
```

`pnpm start` 會建置 Firecrawl，並啟動 API、背景工作程序和本機相依服務的容器。請依照公開指南的說明，另行啟動 Redis 並讓它持續執行。

## 一次專注於一項變更

1. 先 fork 儲存庫，再建立分支。分支名稱應能說明變更內容。
2. 修改前，先重現目前的行為。
3. 新增或更新測試，涵蓋成功情境及相關的失敗情境。
4. 以最小幅度的修改讓這些測試通過。
5. 提出 pull request 前，先執行檢查。在能驗證這次變更的前提下，盡量縮小檢查範圍。

修改 API 時，如果要驗證的行為橫跨路由、背景工作程序、佇列或網頁擷取引擎，請優先撰寫端對端測試（snips）。

## 使用 harness 執行 API 測試

在 `apps/api` 目錄中執行以下指令，啟動相依服務並執行整套端對端測試。

```bash
pnpm harness pnpm test:snips
```

若只想執行部分測試，請透過同一個 harness 將對應的測試檔案路徑傳給 Vitest。

```bash
pnpm harness pnpm exec vitest run path/to/test.ts
```

harness 會為這次測試啟動 API、背景工作程序、PostgreSQL 和 RabbitMQ，並在指令執行完畢後清理它啟動的程序和容器。

## 執行核心單元測試

核心測試套件中的單元測試都不需要認證資訊，也不依賴任何執行中的服務。請在 `apps/api` 目錄中執行以下指令。

```bash
pnpm test:core
```

這套測試會執行所有符合 `src/**/*.test.ts` 且未被 [`vitest.core.config.ts`](./apps/api/vitest.core.config.ts) 排除的檔案。符合條件的新單元測試會自動納入，無須另行登錄。CI 會針對每個 pull request 執行這套測試。

請勿略過未通過的檢查。若失敗是這次變更造成的，請修正問題。若是儲存庫中與這次變更無關的問題，請明確指出，並提供足夠的資訊讓審查者重現問題。

## 提出 pull request

請在 pull request 中提供下列資訊。

- 為什麼需要這項變更
- 哪些行為有了改變
- 實際執行的測試或檢查明細
- 對設定、資料移轉、安全性或部署有何影響
- 有助於驗證結果的螢幕擷取畫面或請求與回應紀錄（視需要附上）

請勿在 commit 或 pull request 中包含認證資訊、本機環境設定檔、使用者原始資料或自動產生的機密資訊。

## 尋求協助

若要回報可重現的錯誤或討論功能，請使用 [GitHub issues](https://github.com/firecrawl/firecrawl/issues)。如需社群協助，歡迎加入 [Firecrawl Discord](https://discord.gg/firecrawl)。
