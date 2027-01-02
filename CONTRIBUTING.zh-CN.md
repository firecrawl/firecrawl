# 为 Firecrawl 贡献

感谢帮助把 Firecrawl 做得更好。让每个改动保持聚焦，证明你改过的行为，
并让 pull request 易于评审。

[English](./CONTRIBUTING.md) | 简体中文

## 选择正确的工作流

| 你想要 | 从这里开始 |
| --- | --- |
| 修改 API、workers 或测试 | [Run Firecrawl locally for development](https://docs.firecrawl.dev/contributing/guide) |
| 在自己的基础设施上跑 Firecrawl 而不改产品代码 | [Self-hosting Firecrawl](https://docs.firecrawl.dev/contributing/self-host) |
| 修改 SDK | [`apps/`](./apps/) 下对应目录及其 package scripts |
| 改进公开文档 | [`firecrawl-docs`](https://github.com/firecrawl/firecrawl-docs) 仓库 |

本地开发与自托管是两条不同的路。开发使用 API harness 和 `apps/api/.env`；
Docker Compose 部署使用根配置。不要把一个环境文件复制进另一个。

## 搭建 API 开发

公开的 [Running Locally](https://docs.firecrawl.dev/contributing/guide) 指南
是权威的首次成功路径。它覆盖 Node.js 22、pnpm `11.4.0`、Redis、
harness 管理的 PostgreSQL 与 RabbitMQ 容器，以及一次验证过的本地抓取。

源码拥有的命令在 [`apps/api/package.json`](./apps/api/package.json)。
从 `apps/api`：

```bash
pnpm install
pnpm start
```

`pnpm start` 会构建 Firecrawl 并启动 API、workers 和本地依赖容器。
Redis 按公开指南所述单独保持运行。

## 做一个聚焦的改动

1. Fork 仓库并创建一个名字能描述该改动的分支。
2. 在编辑前复现当前行为。
3. 为成功路径与相关失败路径增加或更新覆盖。
4. 做满足这些测试的最小改动。
5. 开 pull request 前跑最窄而有用的检查。

对 API 改动，当行为跨 routes、workers、队列或抓取引擎时，优先用
端到端 snippet 覆盖。

## 用 harness 跑 API 测试

从 `apps/api` 用其依赖跑 snippet 套件：

```bash
pnpm harness pnpm test:snips
```

要更窄的测试，通过同一 harness 传相关 Vitest 路径：

```bash
pnpm harness pnpm exec vitest run path/to/test.ts
```

harness 为该命令启动 API、workers、PostgreSQL 与 RabbitMQ，然后清理它
启动的进程与容器。

## 跑核心单元测试

不需要凭据、不需要运行服务的单元测试构成核心套件。从 `apps/api`：

```bash
pnpm test:core
```

该套件运行 [`vitest.core.config.ts`](./apps/api/vitest.core.config.ts)
未排除的每个 `src/**/*.test.ts` 文件，所以新单元测试无需注册即加入。
CI 在每个 pull request 上运行它。

不要绕过失败的检查。修好由你的改动引起的失败；对无关的仓库失败，
给出足够细节让评审者能复现。

## 开 pull request

包含：

- 为什么需要该改动；
- 什么行为变了；
- 你跑过的确切测试或检查；
- 任何配置、迁移、安全或部署影响；以及
- 当截图或 request/response 证据让结果更易验证时附上它们。

把凭据、本地环境文件、原始用户数据和生成的 secrets 留在 commit 与
pull request 之外。

## 获取帮助

可复现的 bug 与功能讨论用 [GitHub issues](https://github.com/firecrawl/firecrawl/issues)。
社区帮助请加入 [Firecrawl Discord](https://discord.gg/firecrawl)。