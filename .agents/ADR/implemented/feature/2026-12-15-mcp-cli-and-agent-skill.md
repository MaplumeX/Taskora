# ADR: 无状态 Streamable HTTP MCP、REST CLI、标准 Agent Skill 与 npm 自动发版

Status: implemented

## Problem

外部 AI Agent（如 Claude Code、Codex、Cursor、T3 Code 等）需要两种互补方式操作 Taskora：一是开箱即用的远程 MCP 协议（零本机安装、结构化工具发现），二是更省上下文且便于脚本编排的 CLI + Skill 组合。需要确定 MCP 部署位置与会话模型、CLI 数据通道与分发形式、Skill 打包安装方式，以及设置页的自助接入闭环。

## Decision

### 1. 后端无状态 Streamable HTTP MCP（`/api/v1/mcp`）

- 在 `@taskora/backend` 新增 `McpModule`（`packages/backend/src/mcp/`），引入 `@modelcontextprotocol/sdk`（`1.32.2`），挂载 `/api/v1/mcp`（`POST` 处理 JSON-RPC，`GET` / `DELETE` 按规范返回 `405 Method Not Allowed` + `Allow: POST`）。
- 采用 **Stateless Streamable HTTP**（`sessionIdGenerator: undefined`、`enableJsonResponse: true`）：每次请求构造独立的 `Server` 与 `StreamableHTTPServerTransport`，响应关闭即释放，无服务端内存会话表，重启或横向扩容无感。
- 复用 [共享工具目录](../architecture/2026-12-15-pat-and-shared-agent-tool-catalog.md)：`tools/list` 按当前 PAT 权限过滤并附标准 `readOnlyHint` / `destructiveHint` / `idempotentHint` 注解，`tools/call` 执行二次权限校验；同时暴露只读 Resources（`taskora://overview/today`、`taskora://overview/inbox`、`taskora://overview/review`、`taskora://meta/account`）。
- 在 `packages/frontend/nginx.conf` 为 `/api/v1/mcp` 关闭 `proxy_buffering` / `proxy_cache` 并启用 HTTP/1.1。

### 2. 无状态直连 REST 的 `@maplume/taskora-cli`

- 新增 `packages/cli`（包名 `@maplume/taskora-cli`，可执行命令 `taskora`，Node ≥ 20），直连后端 `/api/v1/*` REST API，不维护本地 SQLite 副本。
- 配置与凭据优先级：`CLI flags` > 环境变量（`TASKORA_URL` / `TASKORA_TOKEN` / `TASKORA_PROFILE`）> `~/.config/taskora/config.json`（`0600` 权限，支持多 profile）；`taskora auth login` 支持直接保存已有 PAT，或经账密临时登录后自动签发专属 PAT 并撤销临时 Refresh Token。
- 命令树覆盖全部核心工作流：`auth`、`token`、`view`、`search`、`log-completed`、`trash empty`、`review`、`task`、`subtask`、`project`、`area`、`heading`、`tag`、`skill`；支持全局 `--json` 输出与稳定退出码（`0` 成功、`1` 错误、`2` 用法/缺确认、`3` 未认证、`4` 权限不足、`5` 未找到）；全部硬删除命令强制要求 `--yes` / `--force`。
- 构建阶段以 `esbuild` 将 `@taskora/shared`、`commander` 与源码打成自包含 `dist/cli.mjs`（零 `workspace:*` 或第三方运行时依赖），`npm pack` 产物仅 7 个文件（约 108 kB）。

### 3. 标准 Agent Skill 与一键安装

- 仓库顶层维护标准 Agent Skill：`skills/taskora/SKILL.md` 及按需参考文档 `skills/taskora/references/{commands.md,workflows.md,domain-glossary.md}`。
- `packages/cli` 构建时将 `skills/taskora/` 复制进包内 `assets/skill/`（`packages/cli/assets/` 列入 `.gitignore` 防双份入库）并随 npm 包分发，提供 `taskora skill path` 与 `taskora skill install [--target agents|claude|codex|cursor|all] [--dir <path>] [--force]`。

### 4. 设置页「外部接入」UI 与 npm 自动发版

- 在 `@taskora/api` 新增 `tokens.api.ts` 与 `useTokens.ts`，在 `@taskora/ui` 新增 `SettingsIntegrations`（接入桌面 `SettingsModal` 与移动 `MobileSettings`，遵循 [Things 3 视觉语言](../design/2026-09-27-things3-visual-language.md)），覆盖 PAT 创建、一次性明文复制横幅、列表与过期/最近使用展示、吊销二次确认，以及自动推导当前实例 URL 的 MCP / CLI 配置片段复制，补齐中英文 i18n。
- 将 `cli` 加入 `scripts/release.mjs` 的 `PACKAGES` 随 `v*` tag 统一 bump 版本；在 `.github/workflows/ci.yml` 增加 `@maplume/taskora-cli` 构建与脱离 monorepo 独立 tarball 安装冒烟；新增 `.github/workflows/cli-release.yml` 监听 `v*` tag 自动发布 `@maplume/taskora-cli` 到 npm Registry（prerelease 自动打 `next` tag）。

## Alternatives considered

- **后端 MCP + CLI 内置 `taskora mcp` stdio 桥**：可兜底仅支持 stdio 的老旧客户端，但增加一层协议转发与维护面；当前主流客户端均已原生支持 Streamable HTTP，故保持 MCP 仅由后端托管、CLI 专注命令行体验。
- **纯本地 CLI 内置 stdio MCP（后端不跑 MCP）**：后端零协议耦合，但远程/云端 Agent 无法通过 URL 免安装直连，且工具逻辑与内置 Assistant 分裂。
- **有状态 Streamable HTTP MCP（`Mcp-Session-Id` + SSE 通知）**：支持服务端主动推送资源变更，但引入进程内会话状态、受单实例部署制约且增加反代长连接故障面，对按需调工具的外部 Agent 收益有限。
- **CLI 基于 `@taskora/engine/node` 维护本机 Local Replica**：可支持离线读写，但外部 LLM Agent 本身依赖联网，维护本地 SQLite 锁竞争、冷启动同步与 schema 迁移的复杂度远高于收益。
- **仅仓库静态文档提供 Skill、不做设置页 UI、不接入 npm 发版**：减少首期工作量，但无法形成「打开客户端发令牌 → 复制 MCP 配置或 `npx @maplume/taskora-cli` + `taskora skill install`」的完整交付闭环。

## Consequences

- `packages/backend` 编译为 CommonJS 且使用 classic `node` 解析，而 `@modelcontextprotocol/sdk` 在运行时强制执行 package `exports`；通过 `packages/backend/src/mcp/mcp-sdk.ts` 集中封装 subpath `require` 与结构化类型接口，既避免脆弱的内部 `dist/` 路径类型依赖又兼容 `nest build` 与 `tsc`。
- 首次通过 `v*` tag 触发 `cli-release.yml` 发版前，维护者需先手动发布首个版本建包并在 npm 包设置中绑定 GitHub Actions Trusted Publisher（OIDC，免长期 `NPM_TOKEN`）；npm 发布版本 72 小时后不可撤回。
- 未来若需接入强制要求 OAuth 2.1 动态客户端注册的网页端连接器，可在现有 `/api/v1/mcp` 端点之上叠加 OAuth 2.1 授权层而无需改动工具目录与 CLI。
