# 自托管 Firecrawl

> [English](./SELF_HOST.zh-CN.md) | 简体中文

想要让 Firecrawl 运行起来？请从
[Firecrawl 自托管指南](https://docs.firecrawl.dev/contributing/self-host)开始。
它会带你从检出代码一路走到用 Docker Compose 成功完成一次抓取。

当你需要修改基线配置时，请使用本文件。它与源码放在一起，因此其中的服务和配置与你检出的修订版本保持一致。

## 按任务选择指南

| 如果你需要决定或执行以下事项 | 从这里开始 |
| --- | --- |
| 判断自托管是否适合，并完成第一次抓取 | [公开自托管指南](https://docs.firecrawl.dev/contributing/self-host) |
| 查看此修订版本中存在哪些变量和服务 | [根目录 Compose 配置](./docker-compose.yaml) |
| 调整 Kubernetes 部署 | [Kubernetes 清单](./examples/kubernetes/cluster-install/) 或 [Helm chart](./examples/kubernetes/firecrawl-helm/) |
| 修改 Firecrawl 产品代码 | [本地运行](https://docs.firecrawl.dev/contributing/guide)，然后阅读[贡献指南](./CONTRIBUTING.zh-CN.md) |
| 连接智能体或终端客户端 | [本地 MCP](https://docs.firecrawl.dev/mcp-server/local) 或 [Firecrawl CLI](https://docs.firecrawl.dev/sdks/cli#connect-the-cli-to-self-hosted-firecrawl) |

## 保持首次运行简单

- **发布版本：使用确切的标签。** 修改前先审阅目标发布版本的 Compose 文件。检出 `main` 分支和使用浮动镜像标签都可能各自独立发生变化。
- **API 身份验证：`USE_DB_AUTHENTICATION=false`。** 在配置好所需的数据库模式和应用程序配置之后再添加身份验证。仅修改此变量并不构成完整的带身份验证的部署。
- **队列：NuQ PostgreSQL。** 除非你有意设置 `NUQ_BACKEND=fdb` 并准备好运维 FoundationDB，否则请保持现状。
- **抓取：内置 Playwright 并带有基础抓取回退。** 仅在你需要时，才连接并配置 Fire-engine 等独立引擎。
- **AI 支持的功能：不配置模型提供商。** 当某项功能需要时，再连接 OpenAI、兼容 OpenAI 的端点或 Ollama。
- **队列管理界面：关闭。** 仅在设置了强 `BULL_AUTH_KEY` 并限制网络访问时才启用。

在更换后端或添加提供商之前，先让这套基线配置正常运行。

根目录的 `.env` 只会覆盖 `docker-compose.yaml` 中引用的变量。
不要将 `apps/api/.env.example` 直接当作 Compose 的配置约定使用。

## 技术栈运行的内容

在此修订版本中，Compose 会运行 Firecrawl API 和工作进程、Playwright、Redis、RabbitMQ、NuQ PostgreSQL，以及用于可选队列后端的 FoundationDB 服务。默认情况下，只有 API 会发布到主机，端口为 `3002`。

自托管让你掌控源码和基础设施。同时，你也需要自行负责安全、可用性、容量、升级、数据保留和合规性。

## 生产环境之前

- **如果 API 将离开受信任的网络，** 请先添加完整的身份验证设计、TLS 终止和网络策略。默认的 API 未启用身份验证。
- **如果数据必须在服务替换后仍然保留，** 请为 NuQ PostgreSQL、Redis 和 RabbitMQ 添加并测试持久化、备份和恢复。根目录的 Compose 文件没有为它们定义持久卷。
- **如果你修改 PostgreSQL 设置，** 请保持 API 和数据库的取值一致。在此修订版本中，内置的 `pg_cron` 配置针对默认的 `postgres` 数据库。
- **如果你发布依赖服务的端口，** 请显式保护它们。PostgreSQL、Redis、RabbitMQ 和工作进程端口默认应保持私有。
- **如果你有可用性或规模目标，** 请定义监控、资源限制、扩缩容触发条件，以及升级和回滚流程。仓库中检入的 Compose 文件是与源码对齐的起点，而不是生产架构。
- **如果你通过出站代理（`PROXY_SERVER`）路由抓取请求，** 请将该代理隔离在你的内部网络之外，并将其配置为在 DNS 解析后阻止私有、回环、链路本地（包括云元数据 `169.254.169.254`）以及保留 IP 地址范围。在生产环境中保持 `ALLOW_LOCAL_WEBHOOKS` 未设置。请参阅
  [代理隔离与 SSRF 加固指南](https://docs.firecrawl.dev/contributing/self-host#proxy-isolation-and-ssrf-hardening)。

请将 Kubernetes 和 Helm 示例视为带版本管理的起点，而不是这些生产决策已为你完成的证明。

## 管理路由

主 API 端口上受密钥保护的路由 `/admin/ops/...` 和
`/admin/<key>/...` 仅在设置了 `BULL_AUTH_KEY` 时存在。内部监听器是独立的：只要设置了 `ADMIN_INTERNAL_PORT` 就会启动，且不需要密钥。根目录的 Compose 文件只传递 `BULL_AUTH_KEY`；其他变量请在 API 容器的环境中设置。

| 变量 | 默认值 | 作用 |
| --- | --- | --- |
| `BULL_AUTH_KEY` | 未设置 | 启用受密钥保护的管理路由。`/admin/ops/` 下的路由接受 `Authorization: Bearer <BULL_AUTH_KEY>`。 |
| `BULL_AUTH_KEY_PREVIOUS` | 未设置 | 第二个可接受的 bearer 值，使调用方能够在不中断服务的情况下迁移到新密钥。当所有调用方都发送新密钥后，请清除它。 |
| `BULL_AUTH_KEY_PATH_ROUTES` | `false` | 设为 `true` 可保留将密钥作为路径段的旧路由 `/admin/<key>/...`，包括位于 `/admin/<key>/queues` 的队列界面，供尚未迁移到 `/admin/ops/` 或内部监听器的调用方使用。 |
| `ADMIN_INTERNAL_PORT` | 未设置 | 在此端口上启动第二个监听器，无需密钥即可提供下列路由。切勿发布此端口。 |
| `ADMIN_INTERNAL_HOST` | `localhost` | 内部监听器绑定的地址。仅当存在限制谁可以访问该端口的网络策略时，才绑定更宽的地址。 |

通过请求头认证的路由：`GET /admin/ops/redis-health`、
`POST /admin/ops/concurrency-queue-backfill`、`GET /admin/ops/metrics`、
`GET /admin/ops/nuq-metrics`、`GET /admin/ops/nuq-fdb-metrics`，以及位于 `/admin/ops/queues` 的队列界面。每个 `/admin/<key>/...` 路由都通过相同的密钥检查提供相同的处理程序。

内部监听器路由（均不需要密钥）：位于
`/admin/queues` 的队列界面；位于 `GET /admin/metrics`、`GET /admin/nuq-metrics`
和 `GET /admin/nuq-fdb-metrics` 的指标；以及 `GET /admin/redis-health`。任何能访问该端口的人都可以使用它们。

`firecrawl_admin_path_route_requests_total` 指标按 `route` 和 `caller`（绝不包含密钥）统计对
`/admin/<key>/...` 路由的请求数，因此你可以在关闭这些路由之前确认已无任何调用方仍在使用它们。

遇到问题？请提交
[自托管议题模板](https://github.com/firecrawl/firecrawl/issues/new?template=self_host_issue.md)
或加入 [Firecrawl Discord 社区](https://discord.gg/firecrawl)。