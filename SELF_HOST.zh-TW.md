# 自行架設 Firecrawl

[English](./SELF_HOST.md) | **繁體中文**

想架設 Firecrawl 嗎？請先閱讀 [Firecrawl 自行架設指南](https://docs.firecrawl.dev/contributing/self-host)。這份指南會帶你從檢出原始碼開始，一步步使用 Docker Compose 完成第一次網頁擷取。

需要調整基本設定時，請參考本文件。這份文件與原始碼一同納入版本控制，因此列出的服務和設定都對應到你檢出的版本。

## 依需求選擇指南

| 想確認或完成的事 | 從這裡開始 |
| --- | --- |
| 評估是否適合自行架設，並完成第一次網頁擷取 | [公開的自行架設指南](https://docs.firecrawl.dev/contributing/self-host) |
| 確認這個版本有哪些變數和服務 | [根目錄的 Compose 設定檔](./docker-compose.yaml) |
| 調整 Kubernetes 部署 | [Kubernetes 資源清單](./examples/kubernetes/cluster-install/) 或 [Helm chart](./examples/kubernetes/firecrawl-helm/) |
| 修改 Firecrawl 的產品程式碼 | 先閱讀[本機執行指南](https://docs.firecrawl.dev/contributing/guide)，再參閱[貢獻指南](./CONTRIBUTING.zh-TW.md) |
| 讓代理程式或終端機用戶端連上 Firecrawl | [本機 MCP](https://docs.firecrawl.dev/mcp-server/local) 或 [Firecrawl CLI](https://docs.firecrawl.dev/sdks/cli#connect-the-cli-to-self-hosted-firecrawl) |

## 首次執行時先採用基本設定

- **請指定確切的版本標籤。** 先檢閱目標版本的 Compose 檔案，再動手修改。`main` 分支的內容與浮動標籤指向的映像檔可能各自更新。
- **先以 `USE_DB_AUTHENTICATION=false` 關閉 API 身分驗證。** 建立所需的資料庫結構並完成應用程式設定後，再啟用身分驗證。只改這個變數並不足以讓部署具備完整的身分驗證機制。
- **佇列先使用 NuQ PostgreSQL。** 請維持這項設定，除非你明確指定了 `NUQ_BACKEND=fdb`，且已準備好維運 FoundationDB。
- **擷取網頁時使用內建的 Playwright，並以基本的 fetch 作為備援。** 有需要時再連接並設定其他網頁擷取引擎，例如 Fire-engine。
- **AI 功能先不指定模型供應商。** 需要用到模型時，再串接 OpenAI、與 OpenAI 相容的端點或 Ollama。
- **佇列管理介面先保持關閉。** 只有在設定高強度的 `BULL_AUTH_KEY` 並限制網路存取後，才能啟用這個介面。

先確認這套基本設定能正常運作，再更換後端或新增服務供應商。

根目錄的 `.env` 只能覆寫 `docker-compose.yaml` 所參照的變數。請勿直接將 `apps/api/.env.example` 當成 Compose 的環境變數範本。

## Compose 會啟動哪些服務

在這個版本中，Compose 會啟動 Firecrawl API、背景工作程序（worker）、Playwright、Redis、RabbitMQ 和 NuQ PostgreSQL，也會啟動可選用的佇列後端 FoundationDB。預設只有 API 會對應到主機的 `3002` 連接埠。

自行架設讓你掌控原始碼和基礎架構。你也必須自行負責安全性、可用性、容量規劃、升級、資料保留及法規遵循。

## 上線前的準備

- **若要讓受信任網路以外的用戶端存取 API，** 請先規劃並實作完整的身分驗證機制，設定 TLS 終止與網路政策。API 預設不會驗證身分。
- **若要在更換服務後保留資料，** 請為 NuQ PostgreSQL、Redis 和 RabbitMQ 設定並測試資料持久化、備份與還原機制。根目錄的 Compose 檔案並未為這些服務定義持久性磁碟區。
- **若變更 PostgreSQL 設定，** 請確保 API 與資料庫兩端的設定值一致。這個版本內建的 `pg_cron` 設定指向預設的 `postgres` 資料庫。
- **若要對外開放相依服務的連接埠，** 請明確設定保護措施。PostgreSQL、Redis、RabbitMQ 和背景工作程序的連接埠預設都應僅供內部使用。
- **若有可用性或規模方面的目標，** 請規劃監控方式與資源上限，訂出擴充或縮減規模的觸發條件，以及升級和回復至先前版本的程序。儲存庫中的 Compose 檔案提供與原始碼相符的初始設定。正式環境的架構仍須另行設計。
- **若透過對外連線用的代理伺服器（`PROXY_SERVER`）擷取網頁，** 請將代理伺服器設在內部網路之外，並確實隔離兩者。請設定代理伺服器，讓它在 DNS 解析後封鎖所有私有、迴送（loopback）、連結本機（link-local，含雲端中繼資料服務位址 `169.254.169.254`）及保留 IP 位址。正式環境中請勿設定 `ALLOW_LOCAL_WEBHOOKS`。詳見[代理伺服器隔離與 SSRF 防護強化指南](https://docs.firecrawl.dev/contributing/self-host#proxy-isolation-and-ssrf-hardening)。

Kubernetes 和 Helm 範例與原始碼一同納入版本控制，僅供部署時參考。上述正式環境的設定仍須由你自行決定。

## 管理路由

API 主要連接埠上的管理路由 `/admin/ops/...` 和 `/admin/<key>/...` 都受金鑰保護，只有設定 `BULL_AUTH_KEY` 後才會啟用。內部監聽器獨立運作，只要設定 `ADMIN_INTERNAL_PORT` 就會啟動，存取時無須金鑰。下表的變數中，根目錄的 Compose 檔案只會傳入 `BULL_AUTH_KEY`。其餘變數請在 API 容器的環境中設定。

| 變數 | 預設值 | 作用 |
| --- | --- | --- |
| `BULL_AUTH_KEY` | 未設定 | 啟用受金鑰保護的管理路由。`/admin/ops/` 下的路由接受 `Authorization: Bearer <BULL_AUTH_KEY>` 標頭。 |
| `BULL_AUTH_KEY_PREVIOUS` | 未設定 | 讓伺服器同時接受第二組 Bearer 金鑰，方便呼叫端在服務不中斷的情況下改用新金鑰。所有呼叫端都改用新金鑰後，請清除此變數。 |
| `BULL_AUTH_KEY_PATH_ROUTES` | `false` | 設為 `true` 即可保留以金鑰作為路徑區段的舊版路由 `/admin/<key>/...`，包括位於 `/admin/<key>/queues` 的佇列管理介面。尚未改用 `/admin/ops/` 或內部監聽器的呼叫端可繼續使用這些路由。 |
| `ADMIN_INTERNAL_PORT` | 未設定 | 在此連接埠啟動第二個監聽器，提供下列無須金鑰即可存取的路由。切勿對外開放此連接埠。 |
| `ADMIN_INTERNAL_HOST` | `localhost` | 指定內部監聽器繫結的位址。只有在網路政策已限制哪些用戶端能連上此連接埠時，才能擴大繫結的位址範圍。 |

透過請求標頭驗證身分的路由包括 `GET /admin/ops/redis-health`、`POST /admin/ops/concurrency-queue-backfill`、`GET /admin/ops/metrics`、`GET /admin/ops/nuq-metrics`、`GET /admin/ops/nuq-fdb-metrics`，以及位於 `/admin/ops/queues` 的佇列管理介面。每條 `/admin/<key>/...` 路由都與對應的新版路由採用相同的金鑰驗證方式，並呼叫相同的處理函式。

內部監聽器提供的路由都無須金鑰，包括位於 `/admin/queues` 的佇列管理介面、提供指標的 `GET /admin/metrics`、`GET /admin/nuq-metrics` 和 `GET /admin/nuq-fdb-metrics`，以及 `GET /admin/redis-health`。任何能連上此連接埠的人都能使用這些路由。

`firecrawl_admin_path_route_requests_total` 指標會統計送往 `/admin/<key>/...` 路由的請求次數，並依 `route` 和 `caller` 分組，絕不以金鑰分組。停用這些路由前，你可以透過這項指標確認是否還有呼叫端在使用。

遇到問題嗎？請使用[自行架設問題範本](https://github.com/firecrawl/firecrawl/issues/new?template=self_host_issue.md)回報問題，或加入 [Firecrawl Discord 社群](https://discord.gg/firecrawl)。
