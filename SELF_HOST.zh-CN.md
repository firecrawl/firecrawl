[English](./SELF_HOST.md) | 简体中文

# 自行托管 Firecrawl

想把 Firecrawl 跑起来？先看
[Firecrawl 自行托管指南](https://docs.firecrawl.dev/contributing/self-host)。
它会带你从检出代码到用 Docker Compose 成功完成一次抓取。

当你要修改基线配置时，请使用本文件。它与源码放在一起，因此
其中的服务和配置与你检出的版本保持一致。

## 按用途选择指南

| 如果你需要决定或完成这件事 | 从这里开始 |
| --- | --- |
| 判断自行托管是否适合，并完成第一次抓取 | [公开的自行托管指南](https://docs.firecrawl.dev/contributing/self-host) |
| 查看当前版本有哪些变量和服务 | [根目录 Compose 配置](./docker-compose.yaml) |
| 适配 Kubernetes 部署 | [Kubernetes 清单](./examples/kubernetes/cluster-install/) 或 [Helm chart](./examples/kubernetes/firecrawl-helm/) |
| 修改 Firecrawl 产品代码 | [本地运行](https://docs.firecrawl.dev/contributing/guide)，然后看[贡献指南](./CONTRIBUTING.zh-CN.md) |
| 连接智能体或终端客户端 | [本地 MCP](https://docs.firecrawl.dev/mcp-server/local) 或 [Firecrawl CLI](https://docs.firecrawl.dev/sdks/cli#connect-the-cli-to-self-hosted-firecrawl) |

## 让首次运行保持简单

- **版本：使用确切的标签。** 在修改目标版本的 Compose 文件之前，
  先仔细查看它。检出的 `main` 分支和浮动的镜像标签可能会各自独立变化。
- **API 身份验证：`USE_DB_AUTHENTICATION=false`。** 在完成所需的数据库
  架构和应用配置之后，再添加身份验证。只修改这个变量，并不构成
  一套完整的带身份验证部署。
- **队列：NuQ PostgreSQL。** 保留它，除非你有意设置
  `NUQ_BACKEND=fdb`，并已做好运维 FoundationDB 的准备。
- **抓取：内置 Playwright，并以基础抓取作为后备。** 只有在确实需要时，
  才连接并配置 Fire-engine 等独立引擎。
- **AI 驱动的功能：不接模型提供方。** 当某个功能需要时，再连接 OpenAI、
  兼容 OpenAI 的端点或 Ollama。
- **队列管理界面：关闭。** 只有在使用强 `BULL_AUTH_KEY` 且限制网络
  访问时，才启用它。

在更换后端或添加提供方之前，先让这套基线配置正常工作。

根目录的 `.env` 只会覆盖 `docker-compose.yaml` 中引用的变量。
不要把 `apps/api/.env.example` 当作可直接替换的 Compose 约定来使用。

## 这套技术栈运行什么

在当前版本中，Compose 会运行 Firecrawl API 和工作进程、Playwright、Redis、
RabbitMQ、NuQ PostgreSQL，以及供可选队列后端使用的 FoundationDB 服务。
默认只有 API 会发布到宿主机，端口为 `3002`。

自行托管让你掌控源码和基础设施。同时，安全、可用性、容量、升级、
数据保留和合规也由你负责。

## 上生产环境之前

- **如果 API 会离开可信网络，** 请先添加完整的身份验证设计、
  TLS 终止和网络策略。默认的 API 没有身份验证。
- **如果数据必须在服务替换后保留，** 请为 NuQ PostgreSQL、Redis 和
  RabbitMQ 添加并测试持久化、备份和恢复。根目录 Compose 文件没有
  为它们定义持久卷。
- **如果修改 PostgreSQL 设置，** 请保持 API 与数据库的值一致。
  在当前版本中，内置的 `pg_cron` 配置针对默认的 `postgres` 数据库。
- **如果发布依赖服务的端口，** 请明确做好安全防护。PostgreSQL、
  Redis、RabbitMQ 和工作进程的端口默认应保持私有。
- **如果有可用性或扩缩容目标，** 请定义监控、资源限制、扩缩容触发条件，
  以及升级和回滚流程。仓库中的 Compose 文件是一个与源码对齐的起点，
  不是生产架构。
- **如果通过出站代理（`PROXY_SERVER`）路由抓取请求，** 请将代理隔离在
  内部网络之外，并配置它在 DNS 解析之后拦截私有、回环、链路本地
  （包括云元数据地址 `169.254.169.254`）和保留 IP 范围。在生产环境中
  不要设置 `ALLOW_LOCAL_WEBHOOKS`。请参阅
  [代理隔离与 SSRF 加固指南](https://docs.firecrawl.dev/contributing/self-host#proxy-isolation-and-ssrf-hardening)。

请将 Kubernetes 和 Helm 示例视为带版本的起点，而不是这些生产决策
已经替你做好的证明。

## 管理路由

主 API 端口上受密钥保护的路由 `/admin/ops/...` 和
`/admin/<key>/...`，只有在设置了 `BULL_AUTH_KEY` 时才存在。
内部监听器是独立的：只要设置了 `ADMIN_INTERNAL_PORT`，它就会启动，
且不需要密钥。根目录 Compose 文件只传入 `BULL_AUTH_KEY`；其他变量
请在 API 容器的环境中设置。

| 变量 | 默认值 | 作用 |
| --- | --- | --- |
| `BULL_AUTH_KEY` | 未设置 | 启用受密钥保护的管理路由。`/admin/ops/` 下的路由接受 `Authorization: Bearer <BULL_AUTH_KEY>`。 |
| `BULL_AUTH_KEY_PREVIOUS` | 未设置 | 第二个被接受的 bearer 令牌，以便调用方可以无停机地切换到新密钥。当所有调用方都发送新密钥后，请清除它。 |
| `BULL_AUTH_KEY_PATH_ROUTES` | `false` | 设置为 `true` 可保留将密钥作为路径段的旧路由 `/admin/<key>/...`，包括队列界面 `/admin/<key>/queues`，供尚未迁移到 `/admin/ops/` 或内部监听器的调用方使用。 |
| `ADMIN_INTERNAL_PORT` | 未设置 | 在此端口上启动第二个监听器，无需密钥即可提供下述路由。切勿发布此端口。 |
| `ADMIN_INTERNAL_HOST` | `localhost` | 内部监听器绑定的地址。只有在网络策略限制了谁能访问该端口时，才绑定更宽泛的地址。 |

使用请求头身份验证的路由：`GET /admin/ops/redis-health`、
`POST /admin/ops/concurrency-queue-backfill`、`GET /admin/ops/metrics`、
`GET /admin/ops/nuq-metrics`、`GET /admin/ops/nuq-fdb-metrics`，以及
位于 `/admin/ops/queues` 的队列界面。每条 `/admin/<key>/...` 路由
都通过相同的密钥检查提供相同的处理程序。

内部监听器路由，均不需要密钥：位于 `/admin/queues` 的队列界面；
指标接口 `GET /admin/metrics`、`GET /admin/nuq-metrics` 和
`GET /admin/nuq-fdb-metrics`；以及 `GET /admin/redis-health`。
任何能访问该端口的人都可以使用它们。

指标 `firecrawl_admin_path_route_requests_total` 会按 `route` 和
`caller`（绝不包含密钥）统计对 `/admin/<key>/...` 路由的请求，
这样你就能在关闭这些路由之前确认已没有任何调用方在使用它们。

卡住了？请打开
[自行托管问题模板](https://github.com/firecrawl/firecrawl/issues/new?template=self_host_issue.md)
或加入 [Firecrawl Discord 社区](https://discord.gg/firecrawl)。
