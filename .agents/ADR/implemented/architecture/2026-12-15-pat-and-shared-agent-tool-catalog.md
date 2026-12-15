# ADR: Personal Access Token 分级鉴权与共享 Agent 工具目录

Status: implemented

## Problem

Taskora 面向外部 Agent（MCP 客户端、CLI 与自动化脚本）开放任务读写与整理能力时，原有后端认证与工具层存在两处结构性缺口：

1. **现有认证凭据不可用于外部 Agent**：后端仅支持登录会话（15 分钟 JWT + 30 天单次轮换且带重用检测的 Refresh Token）与 Android 专属受限 Background Token。将 Refresh Token 静态配置给多个外部 Agent 时，并发刷新会触发重用检测并吊销整条会话家族；而 Background Token 权限硬限制在提醒计划与三个 App 外写入端点，无法读写任务。
2. **工具层耦合于内置 Assistant**：原有 33 个工具全部内联在 `packages/backend/src/agent/tools/agent-tools.ts` 并耦合 `pi-agent-core` 与进程内前端审批卡，缺少 Review、Reminder 时刻、Hidden Lists、Duplicate / Next Copy / Convert-to-project、Heading 归档与移动、删 Tag/Subtask 及 Log Completed 等核心工作流能力；外部 Agent 既没有前端审批卡 UI，也不应再独立维护一套会漂移的工具定义。

## Decision

### 1. Personal Access Token（PAT）数据模型与三档权限

- 在 PostgreSQL 新增 `PersonalAccessToken` 表（`packages/backend/prisma/schema.prisma` 与 `20261215180000_personal_access_tokens` 迁移）：包含 `id`、`userId`（级联删除）、`name`、`prefix`（前 12 位明文前缀）、`tokenHash`（完整令牌 SHA-256 十六进制哈希，唯一索引）、`scope`（枚举 `READ | WRITE | ADMIN`）、`expiresAt`、`lastUsedAt`（鉴权时 60 秒节流异步刷新以减少行锁争用）、`revokedAt`、`createdAt`。
- 令牌明文仅在创建响应中返回一次，格式为 `tsk_<32-byte-base64url>`（共享定义于 `packages/shared/src/pat.ts`）。
- 三档权限定义：
  - `read`：只读查询（任务、项目、区域、分组、标签、搜索、Feed、Hidden Lists、Review 队列、`GET /auth/me`）以及经 `POST /api/v1/auth/tokens/revoke-current` 吊销自身。
  - `write`（推荐默认）：包含 `read` + 常规创建/编辑/排序/完成/取消/跳过/复制/回顾/Log Completed + 软删除（移入 Trash，可经 Put Back 放回）与放回。
  - `admin`：包含 `write` + 不可逆物理删除与全局清理（`empty_trash`、`DELETE /areas/:id`、`DELETE /project-headings/:id`、`DELETE /tags/:id`、`DELETE /subtasks/:id`）。

### 2. 统一鉴权与敏感接口隔离

- `AuthModule` 标记为 `@Global()`，导出 `PatService` 与升级后的 `JwtAuthGuard`（`packages/backend/src/auth/jwt-auth.guard.ts`）。当请求携带 `Authorization: Bearer tsk_...` 时走 `PatService.verify()` 并向 `req.user` 注入 `{ id, authType: 'pat', patScope, patId }`；其余 Bearer Token 走既有 Passport JWT 策略并标记 `authType: 'jwt'`。
- 通过路由元数据装饰器（`packages/backend/src/auth/pat-scope.decorator.ts`）在 `JwtAuthGuard` 内强制执行默认收紧策略：
  - `@RequireAuthMode('jwt')`：禁止任何 PAT 访问账号资料与安全（`UsersController`）、PAT 管理列表/创建/吊销（`PatController`）、内置 Assistant 对话与 BYOK 配置（`AgentConversationsController`、`AgentConfigController`）、Sync 协议（`SyncController`）、数据包导入导出（`DataPackageController`）、日历订阅（`CalendarController`）、附件/Blob（`AttachmentsController`、`BlobsController`）与 Event Stream（`EventsController`）。
  - `@RequirePatScope('read' | 'write' | 'admin')`：GET/HEAD/OPTIONS 默认 `read`，非只读业务路由默认 `write`，5 个不可逆硬删除端点显式声明 `admin`；`/api/v1/mcp` 入口声明 `read` 并由 MCP 层按工具 `scope` 二次校验。
- 所有经 PAT 发起的写操作均走既有 NestJS Domain Services → `SyncHubService.writeAsHub`（虚拟设备 0），遵循 [the local-first engine decision](2026-09-20-local-first-engine.md)。

### 3. 共享 Agent 工具目录

- 将 `packages/backend/src/agent/tools/agent-tools.ts` 重构为协议无关的领域分层目录 `packages/backend/src/agent/tools/catalog/`（`areas` / `projects` / `tasks` / `subtasks` / `headings` / `tags` / `views` / `review`），统一使用 `SharedToolDefinition`（`tool-definition.ts`），声明 `name`、`label`、`description`、`parameters`（TypeBox）、`scope`、`annotations`（`readOnlyHint` / `destructiveHint` / `idempotentHint`）、`approvalRequired` 与 `execute`。
- 同步补齐核心工作流后端与工具缺口：Hidden Lists（`tomorrow`、`deadlines`、`repeating`、项目 `all`/`logged` 视图）、Task `reminderTime`、Task/Project `duplicate` / `next_copy`、`convert_task_to_project`、`skip_project`、Heading `list` / `archive` / `unarchive` / `move` / `convert_to_project`、`delete_subtask` / `delete_tag`、Review（`GET /api/v1/review/queue` + `list_review_queue` / `mark_reviewed` / `postpone_review`）与 `POST /api/v1/feed/log-completed`（`log_completed`）。
- 协议适配分离：
  - 内置 Assistant 经 `pi-adapter.ts` 消费 `AgentToolsService.build(userId)`，继续遵循 [the backend agent decision](2026-09-16-backend-agent-with-pi-agent-core-byok.md) 的 `beforeToolCall` 审批卡门槛（拦截 5 个不可逆硬删除工具：`empty_trash`、`delete_area`、`delete_project_heading`、`delete_subtask`、`delete_tag`）。
  - 外部 MCP Server 经 `AgentToolsService.buildCatalog(userId)` 动态消费同一目录（见 [MCP, CLI & Agent Skill decision](../feature/2026-12-15-mcp-cli-and-agent-skill.md)）。

## Alternatives considered

- **PAT + OAuth 2.1 授权服务器同步交付**：可兼容强制 OAuth 动态注册的网页版连接器，但首期需维护完整授权服务器、PKCE、授权确认页与 DCR 协议栈，安全与开发成本成倍增加；选 PAT 先行，未来可增量叠加 OAuth 2.1。
- **无管理界面的单一长效 Token**：省去数据库表与前端设置页，但无法区分多 Agent 权限，也无法在泄露时单点吊销某一个 Agent 凭据。
- **仅设 `read` / `write` 两档，`write` 放行硬删除**：实现更简单，但在外部 Agent 自动批准模式或无人值守脚本下存在误清空 Trash 或硬删 Area 的不可逆风险。
- **外部 Agent 一律禁止硬删除**：最保守，但外部 Agent 无法清理空 Area、废弃 Heading 或无用 Tag；以 `admin` 显式授权兼顾安全默认值与完整管理能力。
- **MCP 独立维护工具注册表，不动内置 Assistant**：短期隔离回归风险，但两套工具定义会迅速漂移，且内置 Assistant 享受不到本次补齐的新能力。

## Consequences

- `read` / `write` / `admin` 三档权限与敏感路由 JWT 独占策略由 `packages/backend/test/pat.auth.spec.ts` 以反射与行为测试固化，新增敏感 Controller 或硬删除路由时必须同步标注 `@RequireAuthMode('jwt')` 或 `@RequirePatScope('admin')`。
- 内置 Assistant 的不可逆审批卡集合从 3 个扩展为 5 个（新增 `delete_tag` 与 `delete_subtask`），且自动获得 Review、Hidden Lists、Reminder、Duplicate / Next Copy、Heading 归档与移动及 Log Completed 等新工具。
- `lastUsedAt` 采用 60 秒节流异步刷新，读路径高并发不会产生数据库行锁争用；相应地，设置页展示的「最近使用时间」精度为分钟级。
- `PrismaService` 需在每次新增表时补充模型 getter 代理（已补 `personalAccessToken`）。
