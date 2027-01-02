# 为 Firecrawl 做贡献

> [English](./CONTRIBUTING.zh-CN.md) | 简体中文

感谢你帮助 Firecrawl 变得更好。请保持每次改动聚焦，证明你所改动的行为，并让拉取请求易于审查。

## 选择正确的工作流程

| 如果你想 | 从这里开始 |
| --- | --- |
| 修改 API、worker 或测试 | [在本地运行 Firecrawl 进行开发](https://docs.firecrawl.dev/contributing/guide) |
| 在不修改产品代码的情况下在你自己的基础设施上运行 Firecrawl | [自托管 Firecrawl](https://docs.firecrawl.dev/contributing/self-host) |
| 修改某个 SDK | [`apps/`](./apps/) 下对应的目录及其包脚本 |
| 改进公开文档 | [`firecrawl-docs`](https://github.com/firecrawl/firecrawl-docs) 仓库 |

本地开发和自托管是两条不同的路径。开发使用 API 测试编排器和 `apps/api/.env`；Docker Compose 部署使用根目录配置。不要把一个环境文件复制到另一个中。

## 搭建 API 开发环境

公开的 [Running Locally](https://docs.firecrawl.dev/contributing/guide) 指南是首次成功运行的标准路径。它涵盖了 Node.js 22、pnpm `11.4.0`、Redis、由测试编排器管理的 PostgreSQL 和 RabbitMQ 容器，以及一次经过验证的本地抓取。

由源码维护的命令位于 [`apps/api/package.json`](./apps/api/package.json)。在 `apps/api` 目录下：

```bash
pnpm install
pnpm start
```

`pnpm start` 会构建 Firecrawl 并启动 API、worker 和本地依赖容器。请按照公开指南中的说明单独保持 Redis 运行。

## 进行聚焦的改动

1. 复刻(fork)仓库并创建一个名称能描述该改动的分支。
2. 在编辑之前先复现当前行为。
3. 为成功路径和相关失败情况添加或更新测试覆盖。
4. 做出满足这些测试的最小改动。
5. 在打开拉取请求之前运行范围最窄的有效检查。

对于 API 改动，当行为跨越路由、worker、队列或抓取引擎时，优先使用端到端代码片段覆盖。

## 使用测试编排器运行 API 测试

在 `apps/api` 目录下，连同其依赖一起运行代码片段测试套件：

```bash
pnpm harness pnpm test:snips
```

对于范围更窄的测试，通过同一个测试编排器传入相关的 Vitest 路径：

```bash
pnpm harness pnpm exec vitest run path/to/test.ts
```

测试编排器会为该命令启动 API、worker、PostgreSQL 和 RabbitMQ，然后清理它启动的进程和容器。

## 运行核心单元测试

不需要凭据、也不需要运行中服务的单元测试构成核心套件。在 `apps/api` 目录下：

```bash
pnpm test:core
```

该套件会运行 [`vitest.core.config.ts`](./apps/api/vitest.core.config.ts) 未排除的每一个 `src/**/*.test.ts` 文件，因此新的单元测试无需注册即可加入其中。CI 会在每个拉取请求上运行它。

不要绕过失败的检查。修复由你的改动导致的失败，并详细说明与你的改动无关的仓库失败，以便审查者能够复现。

## 打开拉取请求

请包含：

- 为什么需要这项改动；
- 哪些行为发生了变化；
- 你运行的确切测试或检查；
- 任何配置、迁移、安全或部署方面的影响；以及
- 当截图或请求/响应证据能让结果更易于验证时，提供这些内容。

请勿将凭据、本地环境文件、原始用户数据和生成的密钥提交到提交或拉取请求中。

## 获取帮助

对于可复现的缺陷和功能讨论，请使用 [GitHub 议题](https://github.com/firecrawl/firecrawl/issues)。如需社区帮助，请加入 [Firecrawl Discord](https://discord.gg/firecrawl)。