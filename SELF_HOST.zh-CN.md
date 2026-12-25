# 自托管 Firecrawl

[English](./SELF_HOST.md) | 简体中文

想跑起 Firecrawl？先从 [Firecrawl 自托管指南](https://docs.firecrawl.dev/contributing/self-host) 开始。
它会带你从 checkout 走到用 Docker Compose 成功抓取一次。

当你修改基线时请使用本文件。它与源码放在一起，因此服务和配置与你 checkout 的修订版一致。

## 按任务选择指南

| 你需要决定或完成 | 从这里开始 |
| --- | --- |
| 判断自托管是否合适并跑通首次抓取 | [公开自托管指南](https://docs.firecrawl.dev/contributing/self-host) |
| 查看本修订版存在哪些变量和服务 | [根 Compose 配置](./docker-compose.yaml) |
| 适配 Kubernetes 部署 | [Kubernetes manifests](./examples/kubernetes/cluster-install/) 或 [Helm chart](./examples/kubernetes/firecrawl-helm/) |
| 修改 Firecrawl 产品代码 | [Running Locally](https://docs.firecrawl.dev/contributing/guide)，然后是[贡献指南](./CONTRIBUTING.md) |
| 接入 agent 或终端客户端 | [Local MCP](https://docs.firecrawl.dev/mcp-server/local) 或 [Firecrawl CLI](https://docs.firecrawl.dev/sdks/cli#connect-the-cli-to-self-hosted-firecrawl) |

## 让首次运行保持简单

- **Release：精确 tag。** 修改前先审查目标 release 的 Compose 文件。`main` 的 checkout 与浮动 image tag 可能各自变化。
- **API 认证：`USE_DB_AUTHENTICATION=false`。** 在准备好所需数据库 schema 和应用配置之后再加认证。只改这个变量并不构成完整的已认证部署。
- **队列：NuQ PostgreSQL。** 保留它，除非你有意设置 `NUQ_BACKEND=fdb` 并准备好运维 FoundationDB。
- **抓取：内置 Playwright 加基础 fetch 回退。** 只在需要时再接入和配置独立引擎，例如 Fire-engine。
- **AI 支撑的功能：没有模型 provider。** 当某个功能需要时再接入 OpenAI、OpenAI 兼容 endpoint 或 Ollama。
- **队列管理 UI：关闭。** 只在有强 `BULL_AUTH_KEY` 且网络访问受限时启用。

在替换 backend 或添加 provider 之前，先让这套基线跑起来。

根目录 `.env` 只覆盖 `docker-compose.yaml` 引用到的变量。
不要把 `apps/api/.env.example` 当作 Compose 契约直接套用。

## 这套栈跑的是什么

在本修订版，Compose 运行 Firecrawl API 与 workers、Playwright、Redis、
RabbitMQ、NuQ PostgreSQL，以及可选队列 backend 的 FoundationDB 服务。
默认只有 API 发布到主机，端口 `3002`。

自托管给你源码和基础设施的控制权。你也同时拥有安全、可用性、容量、
升级、数据保留与合规的责任。

## 上生产之前

- **如果 API 会离开可信网络，** 先加完整的认证设计、TLS 终结和网络策略。默认 API 是无认证的。
- **如果数据必须在服务替换后存活，** 为 NuQ PostgreSQL、Redis 和 RabbitMQ 增加并测试持久化、备份与恢复。根 Compose 文件没有为它们定义持久卷。
- **如果你改 PostgreSQL 设置，** 保持 API 与数据库取值一致。本修订版内置的 `pg_cron` 配置指向默认 `postgres` 数据库。
- **如果你发布依赖端口，** 显式加固它们。PostgreSQL、Redis、RabbitMQ 与 worker 端口默认应保持私有。
- **如果你有可用性或规模目标，** 定义监控、资源限额、扩缩容触发器以及升级与回滚流程。签入的 Compose 文件是与源码对齐的起点，不是生产架构。
- **如果你把抓取路由到出站代理（`PROXY_SERVER`），** 把代理隔离在内网之外，并配置它在 DNS 解析后拦截私有、loopback、link-local（含云 metadata `169.254.169.254`）与保留 IP 段。生产环境保持 `ALLOW_LOCAL_WEBHOOKS` 未设置。参见[代理隔离与 SSRF 加固指南](https://docs.firecrawl.dev/contributing/self-host#proxy-isolation-and-ssrf-hardening)。

把 Kubernetes 与 Helm 示例当作带版本的起点，而不是这些生产决策已为你做好的证据。

## Admin 路由

主 API 端口上带 key 保护的路由 `/admin/ops/...` 与 `/admin/<key>/...`
只在设置了 `BULL_AUTH_KEY` 时存在。内部 listener 是独立的：只要设置了
`ADMIN_INTERNAL_PORT` 它就启动，且不需要 key。根 Compose 文件只传
`BULL_AUTH_KEY`；其余变量请在 API 容器的环境里设置。

| 变量 | 默认 | 作用 |
| --- | --- | --- |
| `BULL_AUTH_KEY` | 未设置 | 开启带 key 保护的 admin 路由。`/admin/ops/` 下的路由接受 `Authorization: Bearer <BULL_AUTH_KEY>`。 |
| `BULL_AUTH_KEY_PREVIOUS` | 未设置 | 第二个被接受的 bearer 值，让调用方可以无停机换成新 key。等所有调用方都发新 key 后清除它。 |
| `BULL_AUTH_KEY_PATH_ROUTES` | `false` | 设 `true` 保留把 key 放在路径段里的旧路由 `/admin/<key>/...`（含 `/admin/<key>/queues` 的队列 UI），供尚未迁移到 `/admin/ops/` 或内部 listener 的调用方使用。 |
| `ADMIN_INTERNAL_PORT` | 未设置 | 在该端口启动第二个 listener，提供下面的路由且不带 key。永远不要发布这个端口。 |
| `ADMIN_INTERNAL_HOST` | `localhost` | 内部 listener 绑定的地址。只在有网络策略限制谁能到达该端口时，才绑更宽的地址。 |

Header 认证的路由：`GET /admin/ops/redis-health`、
`POST /admin/ops/concurrency-queue-backfill`、`GET /admin/ops/metrics`、
`GET /admin/ops/nuq-metrics`、`GET /admin/ops/nuq-fdb-metrics`，以及队列
UI `/admin/ops/queues`。每条 `/admin/<key>/...` 路由通过同样的 key 检查
服务同一个 handler。

内部 listener 的路由，都不需要 key：队列 UI 在 `/admin/queues`；metrics 在
`GET /admin/metrics`、`GET /admin/nuq-metrics` 与 `GET /admin/nuq-fdb-metrics`；
以及 `GET /admin/redis-health`。任何能到达该端口的人都能使用它们。

指标 `firecrawl_admin_path_route_requests_total` 按 `route` 与 `caller`
（绝不含 key）统计发往 `/admin/<key>/...` 路由的请求，让你能在关闭它们
之前确认没有东西还在用。

卡住了？开一个 [self-host issue 模板](https://github.com/firecrawl/firecrawl/issues/new?template=self_host_issue.md)
或加入 [Firecrawl Discord 社区](https://discord.gg/firecrawl)。