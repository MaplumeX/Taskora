# ADR: Things 3 式「纸面安静感」视觉设计系统

Status: implemented

## Problem

Taskora 定位为 Things 风格任务管理器，但早期视觉语言存在以下问题：

- 暖米色底（`40 33% 97%`）、紫色主色（`262 60% 58%`）、Outfit 展示字体、noise 颗粒纹理与 `0.75rem` 大圆角与 Things 式的冷静白纸感相去甚远，且与已转向 Things 3 结构的移动端割裂。
- 基础组件沿用 shadcn 默认样式，缺少统一的 hover / 选中 / 聚焦 / 禁用状态契约。
- 主题 token 在 `packages/frontend`、`packages/desktop`、`packages/mobile` 各自复制一份 `index.css` 与 `tailwind.config.js`，视觉修改需三处同步。
- 字体通过 Google Fonts 在线加载，桌面端与移动端离线启动时回退不一致。
- Bucket 图标颜色硬编码在 `navItems.ts` 的 Tailwind 色板类名中，暗色模式未单独调校。

## Decision

在 `packages/ui` 建立以 token 驱动的单一视觉设计系统来源（`packages/ui/src/styles/tokens.css` 与 `packages/ui/tailwind.preset.js`），供 Web / 桌面 / 手机三端共用：

### 设计原则

1. **内容优先**：界面元素默认隐身（无边框、无卡片、无阴影），仅在交互或选中时显形。
2. **层级靠留白与字重**：分割线仅出现在 Group Header / Project Heading 下方，其余分隔一律靠间距。
3. **颜色即语义**：蓝 = 交互 / 选中；黄星 = 今天；红 = Deadline 到期 / 逾期（红色只属于 Deadline）；绿 = Logbook。装饰性用色仅限 Bucket 图标与用户自定义 Tag。
4. **浮起即编辑**：展开的任务与弹层是界面中仅有的「浮起」表面，靠阴影而非边框与背景区分。
5. **动效有物理感**：统一 spring / expand 曲线；完成任务具备「勾上—停留—离开」三段节奏。

### Design Tokens

- **颜色（HSL `--xxx: H S% L%`）**：
  - 内容与表面：`--background`（`0 0% 100%` / `225 6% 13%`）、`--foreground`（`220 9% 15%` / `220 9% 92%`）、`--sidebar`（`220 14% 96%` / `225 6% 16%`）、`--sidebar-accent`（`220 10% 90%` / `225 6% 23%`）、`--card`（`0 0% 100%` / `225 6% 17%`）、`--popover`（`0 0% 100%` / `225 6% 18%`）、`--muted`（`220 14% 96%` / `225 6% 20%`）、`--muted-foreground`（`220 6% 42%` / `220 6% 62%`）、`--accent`（`220 14% 95%` / `225 6% 20%`）、`--border`（`220 13% 90%` / `225 6% 24%`）、`--input`（`220 13% 88%` / `225 6% 26%`）。
  - 语义与交互：实心填充底（配纯白前景字）与深底文字色分设——`--primary`（`213 94% 48%` / `213 90% 48%`）、`--primary-text` / `--ring`（`213 94% 48%` / `213 95% 65%`）、`--destructive`（`3 90% 48%` / `3 82% 48%`）、`--destructive-text` / `--deadline`（`3 90% 48%` / `3 88% 68%`），由 `tailwind.preset.js` 的 `textColor` 自动把 `text-primary` / `text-destructive` 路由至 `--*-text`，使暗色实心按钮与深底文字同时满足 WCAG AA `>= 4.5:1`；`--selection`（`213 100% 94%` / `213 45% 20%`）、`--today`（`44 96% 50%` / `44 96% 56%`）、`--success`（`145 58% 40%` / `145 50% 50%`）、`--warning`（`36 90% 40%` / `36 95% 56%`）。
  - 导航语义色：`--nav-inbox` / `--nav-today` / `--nav-upcoming` / `--nav-calendar` / `--nav-anytime` / `--nav-someday` / `--nav-logbook`，亮/暗各自调校，组件改用 `text-nav-*`，不再写死 Tailwind 色板或 hex（用户数据 Tag 颜色与校色 Smart List 图标色板除外）。
- **字体与字阶**：移除 Google Fonts 在线依赖与 `font-display`，采用「系统优先 + 自托管可变中文字体兜底」栈（`-apple-system, BlinkMacSystemFont, "PingFang SC", "Noto Sans SC Variable", "Segoe UI Variable Text", "Segoe UI", system-ui, "Microsoft YaHei UI", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif`；macOS/iOS 本地命中 `PingFang SC` 零下载，Windows 等平台离线加载自托管 `@fontsource-variable/noto-sans-sc` 分片）。字阶为 `title-1`（28/34/700）、`title-2`（20/26/700）、`section`（13/18/700）、`body`（14/20/400）、`meta`（12/16/400）。
- **形状、阴影与间距**：`--radius: 0.5rem`（sm 4px / md 6px / lg 8px；弹层与展开卡片 10px）；仅保留 `shadow-row-lift` 与 `shadow-popover` 两级阴影，移除 `shadow-soft` 与 `noise-overlay`；间距以 4px 为基数（任务行水平内边距 8px，列表页边距桌面 48px / 手机 16px）。
- **动效**：`--ease-spring: cubic-bezier(0.32, 0.72, 0, 1)`、`--ease-expand: cubic-bezier(0.45, 0, 0.2, 1)`，`--dur-fast: 120ms` / `--dur-base: 200ms` / `--dur-slow: 320ms` / `--dur-expand: 200ms`（Tailwind 使用 `duration-fast/base/slow/expand`，禁用 `duration-[var(...)]` 以避免与 `tailwindcss-animate` 冲突）。移除按钮 `active:scale`，`prefers-reduced-motion` 下位移/缩放降级为瞬时或纯透明度变化。

### 组件契约要点

- **基础组件**：Button 仅 Dialog/表单主操作用实心蓝、其余用 ghost，高 28px/32px（手机触控 44px）；Popover/Menu 采用 `--popover` + `backdrop-blur-xl` + `shadow-popover` + macOS 风格蓝底白字高亮；Separator 默认 0.5px。
- **任务行与展开卡片**：单行高 32px（手机 44px），选中态统一用 `bg-selection`，14px 圆角方形 Checkbox 带 600ms 停留 + 200ms 收起节奏（停留期再点击可撤销）；展开后整行变为 `bg-card` + `shadow-row-lift` 浮起卡片，对称 `duration-expand` + `ease-expand` 展开收起，收起结束后再卸载详情。
- **侧边栏与列表**：侧边栏 `bg-sidebar` 宽 240px、右侧无边框、靠色差与内容区分隔，选中 `bg-sidebar-accent`；空状态采用居中 48px 线性灰色图标 + 单行 `muted-foreground` 文案，不加插画。

## Alternatives considered

- **各端独立维护 `index.css` 与 `tailwind.config.js`**（旧实现）：三端视觉持续漂移且每项改动需同步三处。
- **引入独立动效库（如 `motion`）**：暂不引入，优先用原生 CSS（如 `grid-template-rows` `0fr↔1fr`）实现展开与状态过渡，仅在 CSS 无法满足列表重排动画时再单独评估。
- **新增用户可见的主题色 / 强调色配置**：拒绝，Appearance 仅保留亮 / 暗 / 跟随系统，避免破坏「颜色即语义」约束。

## Consequences

- `packages/frontend`、`packages/desktop`、`packages/mobile` 的 `tailwind.config.js` 均继承 `@taskora/ui/tailwind.preset`，壳层 `index.css` 只 `@import` 共享样式并追加壳专属变量（如移动端的 `--kb-inset`、`.ptr-indicator`）。
- 桌面端与移动端离线启动时不再受 Google Fonts 加载失败导致的排版跳动影响。
- 后续涉及 UI 视觉与组件契约的新增/调整均以此 ADR（及桌面窗口外壳决策 [desktop unified window chrome](2026-10-09-desktop-unified-window-chrome.md)）作为基准约束；全量 Token、对比度验算与组件状态索引统一维护于根目录 [DESIGN.md](../../../../DESIGN.md)；项目看板画布的表面与对比度延伸见 [project board surface contract](2026-12-14-project-board-surface-contract.md)。
