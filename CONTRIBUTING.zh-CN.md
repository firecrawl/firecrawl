[English](./CONTRIBUTING.md) | 简体中文

# 为 Firecrawl 做贡献

感谢你帮助改进 Firecrawl。请让每处改动保持聚焦，证明你所改变的行为，
并让拉取请求易于审查。

## 选择合适的工作流程

| 如果你想 | 从这里开始 |
| --- | --- |
| 修改 API、工作进程或测试 | [在本地运行 Firecrawl 进行开发](https://docs.firecrawl.dev/contributing/guide) |
| 在自己的基础设施上运行 Firecrawl，而不修改产品代码 | [自行托管 Firecrawl](https://docs.firecrawl.dev/contributing/self-host) |
| 修改某个 SDK | [`apps/`](./apps/) 下对应的目录及其包脚本 |
| 改进公开文档 | [`firecrawl-docs`](https://github.com/firecrawl/firecrawl-docs) 仓库 |

本地开发和自行托管是两条不同的路径。开发使用 API 测试框架
（harness）和 `apps/api/.env`；Docker Compose 部署使用根目录配置。
不要将一个环境文件复制到另一个环境中。

## 设置 API 开发环境

公开的[本地运行](https://docs.firecrawl.dev/contributing/guide)指南是
权威的首次成功路径。它涵盖 Node.js 22、pnpm `11.4.0`、Redis、
由测试框架管理的 PostgreSQL 和 RabbitMQ 容器，以及一次经过验证的
本地抓取。

由源码维护的命令位于 [`apps/api/package.json`](./apps/api/package.json)。
在 `apps/api` 目录下：

```bash
pnpm install
pnpm start
```

`pnpm start` 会构建 Firecrawl，并启动 API、工作进程和本地依赖容器。
请按公开指南所述，让 Redis 单独保持运行。

## 做一处聚焦的改动

1. 复刻（fork）仓库，并创建一个能描述改动内容的分支。
2. 在编辑之前，先复现当前行为。
3. 为成功路径和相关失败情况添加或更新测试覆盖。
4. 做能满足这些测试的最小改动。
5. 在打开拉取请求之前，运行范围最窄但有用的检查。

对于 API 改动，如果行为跨越路由、工作进程、队列或抓取引擎，
请优先使用端到端代码片段覆盖。

## 使用测试框架运行 API 测试

在 `apps/api` 目录下，连同其依赖一起运行代码片段测试套件：

```bash
pnpm harness pnpm test:snips
```

如需运行范围更窄的测试，请通过同一个测试框架传入相关的 Vitest 路径：

```bash
pnpm harness pnpm exec vitest run path/to/test.ts
```

测试框架会为该命令启动 API、工作进程、PostgreSQL 和 RabbitMQ，
然后清理它启动的进程和容器。

## 运行核心单元测试

不需要凭据、也不需要运行中服务的单元测试构成了核心套件。
在 `apps/api` 目录下：

```bash
pnpm test:core
```

该套件会运行 [`vitest.core.config.ts`](./apps/api/vitest.core.config.ts)
未排除的每个 `src/**/*.test.ts` 文件，因此新的单元测试无需注册
即可加入其中。CI 会在每个拉取请求上运行它。

不要绕过失败的检查。请修复由你的改动引起的失败，并足够详细地
指出与你无关的仓库失败，以便审查者能够复现。

## 打开拉取请求

请包含：

- 为什么需要这处改动；
- 行为发生了什么变化；
- 你运行的确切测试或检查；
- 任何配置、迁移、安全或部署方面的影响；以及
- 在有助于验证结果时，提供截图或请求/响应证据。

请勿将凭据、本地环境文件、原始用户数据和生成的密钥放入提交和
拉取请求中。

## 获取帮助

对于可复现的 bug 和功能讨论，请使用
[GitHub issues](https://github.com/firecrawl/firecrawl/issues)。
如需社区帮助，请加入 [Firecrawl Discord](https://discord.gg/firecrawl)。
