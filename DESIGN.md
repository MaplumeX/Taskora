# Taskora Design System

Taskora 共享设计系统单一真相索引，覆盖 Web（`packages/frontend`）、桌面端（`packages/desktop`）与移动端（`packages/mobile`）。

- **Token 源**：`packages/ui/src/styles/tokens.css`
- **Tailwind 映射**：`packages/ui/tailwind.preset.js`
- **基础组件原语**：`packages/ui/src/components/ui/`
- **设计 ADR**：
  - `.agents/ADR/implemented/design/2026-09-27-things3-visual-language.md`（主视觉语言）
  - `.agents/ADR/implemented/design/2026-10-09-desktop-unified-window-chrome.md`（桌面自绘窗口外壳）
  - `.agents/ADR/implemented/design/2026-12-14-project-board-surface-contract.md`（看板视图表面契约）

---

## 1. Product & Brand Context

### 目标用户与使用场景
面向日常高频整理个人工作的桌面与移动端用户，围绕 `Area` / `Project` / `Task` 与 `Bucket`（Inbox、Today、Upcoming、Anytime、Someday、Logbook、Trash）组织任务。桌面端以键盘驱动（`Selection`、快捷键、Quick Find）为主，移动端以单手触控（`Magic Plus`、左滑 `Multi-Select Mode`、右滑排期、下拉搜索）为主。

### 文案语态（Voice & Tone）
克制、直白、零说教，严格使用 `CONTEXT.md` 领域词汇（如「计划日期」「截止日期」「放回」「倾倒废纸篓」「已了结」），不做俏皮营销腔：

| 场景 | 推荐示例（实装文案） | 避免 |
|---|---|---|
| 主操作按钮 | `创建`、`保存`、`确认`、`撤销` | `立即开始体验`、`好的，知道了` |
| 危险确认 | 标题 `倾倒废纸篓？` / 说明 `将永久删除废纸篓中的所有任务和项目，此操作不可恢复。` / 动作 `倾倒` | `确认删除吗？`（含糊）或红色按钮默认常驻列表页 |
| 空状态 | `收件箱是空的`、`今天没有任务`、`没有待回顾的项目或区域` | `空空如也，快去添加第一条吧！`（加感叹号或插画） |
| 错误反馈 | `保存失败`、`倾倒废纸篓失败`、`端点未返回任何模型`（配合可重试路径或撤销） | `出错啦，请稍后再试`（无上下文） |

### 视觉主张与辨识特征（Aesthetic Thesis）
**Things 3 式「纸面安静感」**：
1. **内容优先**：常规列表行无边框、无卡片、无阴影，只在悬停、选中或展开编辑时显形。
2. **层级靠留白与字重**：分割线（`0.5px` 发丝线）仅用于 `Group Header` / `Heading` 下方，其余分隔一律靠间距与背景色差（白纸内容区 + 浅灰侧边栏）。
3. **颜色即语义**：蓝 = 交互 / 选中；黄星 = 今天；红 = `Deadline` 到期 / 逾期（红色专属 `Deadline` 与破坏性确认）；绿 = `Logbook` / 成功。装饰色仅限 Bucket 图标、用户 Tag 与校准后的 Smart List 图标。
4. **浮起即编辑**：展开的任务卡片（`shadow-row-lift`）与浮层（`shadow-popover`）是界面中唯二「浮起」表面；桌面看板静息卡片仅用轻描边（`border-border/60`）与零阴影保持克制。
5. **物理动效**：统一 `spring` / `expand` 曲线；勾选任务采用「笔画描勾 → 600ms 停留可撤销 → 200ms 收起」三段节奏。

### What NOT to do（硬性禁忌）
- 禁止把红色用于非 `Deadline` 的计划日期、提醒或装饰性图标（含 Smart List 图标色板）。
- 禁止在各壳（`frontend` / `desktop` / `mobile`）复制颜色或字体 token；必须统一走 `@taskora/ui/styles/tokens.css` 与 `tailwind.preset.js`。
- 禁止新增用户自定义主题色 / 强调色，Appearance 仅保留亮 / 暗 / 跟随系统。
- 禁止在列表页、看板卡片、Alert 横幅上使用单侧彩条（如圆角卡片的 `border-left` 色条）、无源渐变、平底页面硬加毛玻璃或空状态插画。
- 禁止纯黑 `#000` 作为暗色背景或亮色文字；禁止在组件中写死 Tailwind 默认色板（如 `text-blue-500`、`bg-gray-100`）替代语义 token（已校准的 `SMART_LIST_COLOR_CLASS` 与用户自定义 Tag 色除外）。
- 禁止 `transition: all` 或用 `duration-[var(...)]`（与 `tailwindcss-animate` 冲突，统一用 `duration-fast/base/slow/expand`）。
- 禁止全局 `outline: none` 吞掉键盘焦点环；禁止按钮 `active:scale` 缩放抖动。

---

## 2. Tokens & Cross-Component Conventions

### 颜色系统与亮 / 暗语义映射
采用 shadcn 风格的扁平语义 HSL 变量（`--token: H S% L%`，Tailwind 以 `hsl(var(--token))` 消费），暗色模式通过 `.dark` 类只切换语义变量：

| 语义分组 | Token | Light（HSL / Hex） | Dark（HSL / Hex） | 用途 |
|---|---|---|---|---|
| 表面 | `--background` | `0 0% 100%` (`#FFFFFF`) | `225 6% 13%` (`#1F2023`) | 主内容区白纸 / 暗纸底 |
| 表面 | `--sidebar` | `220 14% 96%` (`#F3F4F6`) | `225 6% 16%` (`#26282B`) | 侧边栏、Drawer、看板列底槽 |
| 表面 | `--card` | `0 0% 100%` (`#FFFFFF`) | `225 6% 17%` (`#292A2E`) | 展开任务卡片、看板卡片 |
| 表面 | `--popover` | `0 0% 100%` (`#FFFFFF`) | `225 6% 18%` (`#2B2D31`) | 菜单、Popover、Dialog、Toast |
| 表面 | `--secondary` / `--muted` | `220 14% 96%` (`#F3F4F6`) | `225 6% 18%` / `20%` (`#2B2D31` / `#303136`) | 弱填充表面、次按钮、代码块底 |
| 表面 | `--accent` / `--sidebar-accent` | `220 14% 95%` / `220 10% 90%` (`#F0F2F4` / `#E3E5E8`) | `225 6% 20%` / `23%` (`#303136` / `#37393E`) | 悬停底色、侧边栏选中态 |
| 文字 | `--foreground` | `220 9% 15%` (`#23252A`) | `220 9% 92%` (`#E9EAEC`) | 主正文、标题 |
| 文字 | `--muted-foreground` | `220 6% 42%` (`#656972`) | `220 6% 62%` (`#989CA4`) | 元信息、次级说明、空状态文案 |
| 边框 | `--border` / `--input` | `220 13% 90%` / `88%` (`#E2E4E9` / `#DCDFE5`) | `225 6% 24%` / `26%` (`#3A3B41` / `#3F4046`) | 发丝线、卡片描边、输入框描边 |
| 交互 | `--primary` / `--primary-text` | `213 94% 48%` (`#076FED`) | `213 90% 48%` (`#0C6FE9`) / `213 95% 65%` (`#519DFB`) | 实心主操作/菜单高亮底（配白字 `#FFFFFF`）；文字/链接/图标与 `--ring` 走 `--primary-text` |
| 交互 | `--selection` | `213 100% 94%` (`#E0EEFF`) | `213 45% 20%` (`#1C314A`) | 键盘 `Selection` 整行高亮 |
| 语义 | `--today` | `44 96% 50%` (`#FAB905`) | `44 96% 56%` (`#FBC123`) | Today 黄星与 New in Today 黄点 |
| 语义 | `--destructive` / `--destructive-text` / `--deadline` | `3 90% 48%` (`#E9170C`) | `3 82% 48%` (`#DF2016`) / `3 88% 68%` (`#F56D66`) | 实心破坏确认底（配白字 `#FFFFFF`）；深底错误文案、危险菜单项与 `Deadline` 走 `--destructive-text` / `--deadline` |
| 语义 | `--success` / `--warning` | `145 58% 40%` / `36 90% 40%` (`#2BA15C` / `#C2780A`) | `145 50% 50%` / `36 95% 56%` (`#40BF75` / `#F9A424`) | 完成/Logbook/状态图标（亮色仅作图标） |
| 导航 | `--nav-{inbox,today,upcoming,calendar,anytime,someday,logbook}` | 亮色独立调校 | 暗色独立调校 | Bucket 侧边栏与页头图标 |

> **扩展图标色板**：Smart List 图标使用 `packages/ui/src/components/smart-list/smartListTheme.ts` 中亮/暗独立校色的 8 色键（`blue / indigo / violet / pink / amber / emerald / teal / slate`，全部在亮色 sidebar ≥ 3.4:1、暗色 sidebar ≥ 4.9:1，刻意不含红色）。

#### WCAG 对比度实测记录（`check_contrast.py`）
- **亮色模式**：所有中性正文/表面组合通过 `4.5:1`（`foreground` 12.15–15.33:1，`muted-foreground` 4.67–5.50:1）；`primary-foreground` on `primary`（4.66:1）、`primary` on `background/card`（4.66:1）、`destructive-foreground` on `destructive`（4.57:1）、`deadline` on `background/card`（4.57:1）均通过。
  - **已知约束**：`primary` on `sidebar` 为 `4.24:1`（仅可作非文字 UI 指示，**不可**作侧边栏/看板列标题文字，见看板 ADR）；`today` 黄星 on 白底/灰底为 `1.75:1` / `1.59:1`（实心星形 + 旁侧文案兜底的既定例外）；`success`（3.30:1）与 `warning`（3.51:1）on 白底仅限 16px 图标，不可直接作小号正文文字。
- **暗色模式**：实心填充（`bg-primary` / `bg-destructive` 配纯白字）与深底文字（`text-primary` / `text-destructive` 经 `tailwind.preset.js` `textColor` 自动映射到 `--primary-text` / `--destructive-text`，同步提供 `text-primary-text` / `text-destructive-text` 显式类名）拆分后，所有配对全部通过 WCAG AA `4.5:1`：`foreground`（9.60–13.53:1）、`muted-foreground`（4.71–5.92:1，含 `selection` 4.80:1）、白字 on `primary`（4.70:1，`/90` 5.36:1，`/80` 6.12:1）、`primary-text` on `background/sidebar/card/popover/selection`（5.87 / 5.32 / 5.16 / 4.97 / 4.77:1）、白字 on `destructive`（4.82:1，`/90` 5.49:1，`/80` 6.23:1）、`destructive-text`/`deadline` on `background/sidebar/card/popover/selection`（5.63 / 5.11 / 4.96 / 4.77 / 4.57:1）、`success`/`warning` on `background`（6.92 / 8.04:1）及全部 `nav-*` / `today` 图标（4.70–9.89:1）。

### 排版与 CJK 节奏
- **字体栈**：`-apple-system, BlinkMacSystemFont, "PingFang SC", "Noto Sans SC Variable", "Segoe UI Variable Text", "Segoe UI", system-ui, "Microsoft YaHei UI", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif`（自托管 `@fontsource-variable/noto-sans-sc` 按 `unicode-range` 惰性分片，macOS/iOS 本地命中 `PingFang SC` 零下载）。
- **字阶（5 档）**：

| Token | 字号 / 行高 | 字重 / 字距 | 用途 |
|---|---|---|---|
| `text-title-1` | `28px / 34px`（1.21） | `700` / `-0.01em` | 视图大标题（Bucket / Project / Area） |
| `text-title-2` | `20px / 26px`（1.30） | `700` / `-0.005em` | Dialog / 卡片标题 |
| `text-section` | `13px / 18px`（1.38） | `700` | Group Header / Project Heading / 看板列头 |
| `text-body` | `14px / 20px`（1.43） | `400`（强调 `500/600`） | 任务标题、菜单项、正文 |
| `text-meta` | `12px / 16px`（1.33） | `400/500` | 日期徽章、角标、Tooltip、辅助说明 |

- **数字与行宽**：计数、日期、时刻一律加 `.tabular-nums`；常规列表内容区限制在 `max-w-3xl`（`768px`），桌面水平内边距 `48px`（`md:px-12`），移动端 `16px`（`px-4`）；仅 `/calendar`、`/agent`、Board View 与 Dependency Graph 展开为全宽画布（看板页头仍锁在 `max-w-3xl` 对齐列表页）。

### 间距、控件高度与圆角
- **间距基准**：遵循 Tailwind 4px 阶梯，组间间距显著大于组内间距。
- **控件高度**：
  - 桌面端：`sm = 28px`（`h-7`，菜单项/徽章触发器/小按钮）、`default = 32px`（`h-8`，常规按钮/输入框/单行任务）、`lg = 36–40px`（`h-9` Select / `h-10` 大按钮）。
  - 移动端（`< 768px`）：触控目标强制 `>= 44px`（`max-md:h-11` / `h-12`，如 `ActionSheetItem`、`DropdownMenuItem`、`Select`、单行任务、Dialog 关闭钮）。
- **圆角刻度**（`--radius: 0.5rem` = `8px`）：
  - `4px`（`rounded-sm` / `rounded-[4px]`）：Checkbox、`kbd`。
  - `6px`（`rounded-md`）：Button、Input、Select、菜单项、看板静息卡片。
  - `8px`（`rounded-lg`）：展开任务卡片、看板列底槽。
  - `10px / 12px / 16px`（`rounded-[10px]` / `rounded-xl` / `rounded-2xl`）：Popover/Menu/Toast（10px）、居中 Dialog（12px）、移动端 ActionSheet 与 `FieldPickerDialog`（16px）。

### 表面景深、输入框与按钮层级
- **景深（仅 2 级阴影）**：
  - `.shadow-row-lift`：唯一用于展开编辑的任务卡片。
  - `.shadow-popover`：用于 Popover、DropdownMenu、Dialog、Drawer、ActionSheet、Toast、DragOverlay；桌面浮层配 `bg-popover/90 backdrop-blur-xl backdrop-saturate-150`（叠在日期卡片之上的 `TimePicker` 例外，用不透明 `bg-popover` 防透字）。
  - 暗色模式下通过更浅的抬升表面（`background 13% → sidebar 16% → card 17% → popover 18%`）配合 `--shadow-strength: 3` 建立层次；看板静息卡片用 `border border-border/60` 零阴影。
- **输入框处理**：`border border-input bg-background`，聚焦时切 `focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/20`；行内编辑标题与 Notes WYSIWYG 保持无边框纸面感，聚焦不破版。
- **三档按钮层级**：
  1. **主操作（`variant="default"`，实心蓝）**：每屏/每个弹窗最多 1 个，仅用于 Dialog 或表单提交确认。
  2. **次操作（`variant="outline"` / `secondary`）**：工具栏筛选、视图切换或次要表单项。
  3. **轻操作（`variant="ghost"` / `link`）**：列表内与工具栏默认形态；**破坏性操作（`variant="destructive"`）** 在菜单中仅作文字/图标标红，实心红底按钮只在确认弹窗出现。

### 聚焦、禁用、动效、层级与断点
- **Focus / Disabled**：交互控件统一 `focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60`（输入框用 `3px` `primary/20` 柔和光环）；禁用态统一 `disabled:pointer-events-none disabled:opacity-40`（表单输入与 Switch 为 `opacity-50`）。
- **动效**：`--dur-fast: 120ms`（hover/状态色）、`--dur-base: 200ms`（弹层/Switch/Toast）、`--dur-slow: 320ms`、`--dur-expand: 200ms`（任务与 `Collapse` 展开）；缓动 `--ease-spring` / `--ease-expand`；侧边栏行用 `.hover-instant`（移入零延迟、移出 150ms 淡出）；`prefers-reduced-motion: reduce` 全局降级为 `1ms` 与纯透明度过渡。
- **z-index 分层**：
  - `z-10`：主内容列、侧边栏拖拽把手、图节点浮标
  - `z-20`：页内吸顶条（Review 栏、依赖图悬浮页头）
  - `z-30`：移动端吸顶顶栏 / 底部固定操作栏、图画布展开编辑卡片
  - `z-40` / `z-[41]`：移动端悬浮工具栏 / FAB / 更新提示、桌面自绘拖拽带（`z-40`）与侧边栏账号按钮（`z-[41]`）
  - `z-50`：Dialog / Drawer / ActionSheet / Popover / DropdownMenu / Tooltip / Toast
  - `z-[60]`：桌面自绘窗口最小化/最大化/关闭按钮（始终可点且不触发模态关闭）
- **断点与布局几何**：
  - 核心分界线为 Tailwind `md`（`768px`，与 `useIsDesktop()` 同源）：`< 768px` 走移动端首页/全屏或底部面板/44px 触控目标，`>= 768px` 走桌面双栏工作台。
  - 移动端双导航骨架（本机 `useMobileLayoutStore`，默认 `hub`）：`hub` 为 Things 3 首页目录 + Push 返回；`tabs` 为统一吸顶 `MobileTopBar`（主 Tab 右上角单色 `搜索 / 助手 / 设置`，子页左 `< 返回` + 右 `搜索`）+ 固定底栏 `MobileBottomBar`（`56px + --safe-area-bottom`，`z-30`，4 格 `今天 / 收件箱 / 计划 / 浏览`），在 `/agent`、`/review/*`、依赖图画布、展开任务与 `Multi-Select Mode` 自动隐藏让位，显示时同步抬升 `MobileFab`、`MagicPlusInbox` 与 `SyncIndicator`。
  - 侧边栏可拖拽调宽：`200px–400px`（默认 `240px`，`< 120px` 松手自动收起）。
  - 看板列宽：桌面 `280px–420px` 弹性列并独立纵滚，移动端 `85vw` 横向吸附滚动。
  - 系统安全区：`--safe-area-top` / `--safe-area-bottom`（兼容 Android WebView 原生注入）、`--titlebar-h`（桌面自绘顶栏）、`--kb-inset`（移动端虚拟键盘避让）。

---

## 3. Component Index & State Matrix

> 状态标记：`✓` 已实装 · `–` 不适用 · `✗` 缺失/需补齐。

### 基础原语（`packages/ui/src/components/ui/`）

| 组件 | 路径 | 变体 / 尺寸 | default / hover / focus-visible / disabled / loading / error / empty | Token 绑定 | 已知缺口 / 说明 |
|---|---|---|---|---|---|
| `Button` | `ui/button.tsx` | `default / destructive / outline / secondary / ghost / link`；`sm / default / lg / icon` | `✓ / ✓ / ✓ / ✓ / ✗ / – / –` | `primary`, `destructive`, `secondary`, `accent`, `input`, `ring` | 无内置 `loading` 态（调用方手动传 `disabled` + spinner） |
| `Input` | `ui/input.tsx` | 原生 HTML input，`h-8` | `✓ / – / ✓ / ✓ / – / ✗ / –` | `background`, `input`, `primary`, `muted-foreground` | 无内置 `aria-invalid` / 错误态样式；窄屏未自动放大到 44px |
| `Textarea` | `ui/textarea.tsx` | 原生 textarea，`min-h-[60px]` | `✓ / – / ✓ / ✓ / – / ✗ / –` | `background`, `input`, `primary`, `muted-foreground` | 同 `Input`，无内置 `error` 边框态 |
| `Label` | `ui/label.tsx` | 单一变体 `text-sm font-medium` | `✓ / – / – / ✓(peer) / – / – / –` | 继承前景色 | 极简 Radix 封装 |
| `Checkbox` | `ui/checkbox.tsx` | `14×14px` 圆角方框 | `✓ / ✓ / ✓ / ✓ / – / – / –` | `background`, `muted-foreground`, `primary`, `ring` | 表单通用复选框；任务勾选请用 `TaskCheckbox` |
| `Switch` | `ui/switch.tsx` | 桌面 `36×20px`；移动端自动切 M3 `52×32px` | `✓ / – / ✓ / ✓ / – / – / –` | `primary`, `sidebar-accent`, `muted`, `muted-foreground`, `ring` | 窄屏自动对齐 Material 3 轨道与滑块尺寸 |
| `Select` | `ui/select.tsx` | `outline / ghost`；`default(36px/44px) / sm(32px/40px)`；支持分组与描述 | `✓ / ✓ / ✓ / ✓ / – / ✗ / ✗` | `background`, `input`, `accent`, `selection`, `primary`, `popover` | 基于 Radix DropdownMenu；无 `options` 为空时的兜底提示与错误态 |
| `Dialog` | `ui/dialog.tsx` | 居中弹窗 / `mobileFullscreen`；可选 `hideClose` | `✓ / ✓(close) / ✓ / – / – / – / –` | `popover`, `background`, `shadow-popover`, `text-title-2` | `mobileFullscreen` 解除移动端 `transform` 避免劫持子级 `fixed` |
| `Drawer` | `ui/drawer.tsx` | 左侧滑出抽屉 `w-72 max-w-[85vw]` | `✓ / ✓(close) / ✓ / – / – / – / –` | `sidebar`, `shadow-popover`, `--safe-area-*` | 用于 Assistant 会话列表等按需呼出侧栏 |
| `ActionSheet` | `ui/action-sheet.tsx` | 移动端底部面板；支持下拉关闭手势与 `destructive` 项 | `✓ / ✓(active) / – / ✓ / – / – / –` | `popover`, `border`, `destructive`, `shadow-popover`, `--safe-area-bottom` | 触屏专用菜单替代；按钮缺少显式 `focus-visible` 环（触屏场景影响小） |
| `Popover` | `ui/popover.tsx` | 通用毛玻璃浮层 `rounded-[10px]` | `✓ / – / – / – / – / – / –` | `popover/90`, `shadow-popover`, `backdrop-blur-xl` | 自动阻断点击冒泡，防止误收起展开中的任务行 |
| `DropdownMenu` | `ui/dropdown-menu.tsx` | Item / Checkbox / Radio / SubMenu / Label / Separator / Shortcut | `✓ / ✓(focus) / ✓ / ✓ / – / – / –` | `popover/90`, `primary`, `primary-foreground`, `shadow-popover` | macOS 风格蓝底白字高亮；移动端单项 `h-11` |
| `Tooltip` & `Hint` | `ui/tooltip.tsx`, `ui/hint.tsx` | 反色提示气泡；`Hint` 自动关联 `keymap` 渲染平台快捷键 | `✓ / ✓ / ✓ / – / – / – / –` | `foreground/90`, `background`, `shadow-popover` | 快捷键文案与用户自定义键位同源 |
| `Calendar` | `ui/calendar.tsx` | 单日选择器（`react-day-picker` v10） | `✓ / ✓ / ✓ / ✓ / – / – / –` | `primary`, `accent`, `muted-foreground`, `ring` | 自绘 `CalendarDayButton`；今天带蓝字 + 底部圆点 |
| `TimePicker` | `ui/time-picker.tsx` | 24 小时双列滚轮 Popover（不透明底） | `✓ / ✓ / ✓ / ✓ / – / – / –` | `muted`, `sidebar-accent`, `popover`, `primary`, `ring` | 兼容外层 `stopPropagation` 与触屏滚动锁 |
| `Collapse` | `ui/collapse.tsx` | WAAPI 高度+透明度折叠，可选 `reveal` 节奏 | `✓ / – / – / – / – / – / –` | `--dur-expand` (200ms), `--ease-expand` | 收起结束后卸载 DOM；`reduced-motion` 下瞬时切换 |
| `Separator` | `ui/separator.tsx` | `horizontal / vertical`，高 DPR `0.5px` 发丝线 | `✓ / – / – / – / – / – / –` | `border`, `.hairline-x/y` | 仅用于分组头、菜单与面板分隔 |
| `ScrollArea` | `ui/scroll-area.tsx` | 自定义滚动条容器 | `✓ / – / – / – / – / – / –` | `muted-foreground/30` | 全局原生滚动条已在 `tokens.css` 美化 |
| `Toaster` | `ui/sonner.tsx` | `success / error / warning / info / loading` + Action/Cancel | `✓ / ✓(btn) / ✓(btn) / – / ✓ / ✓ / –` | `popover/90`, `shadow-popover`, `success/destructive/warning/primary` | 遵循「图标表意、不整块填色」原则 |

### 核心领域模式组件（`packages/ui/src/components/common/` & `task/`）

| 组件 | 路径 | 职责与变体 | 支持状态 | Token 绑定 | 已知缺口 / 说明 |
|---|---|---|---|---|---|
| `EmptyState` | `common/EmptyState.tsx` | 居中 48px 灰色 Bucket 线性图标 + 单行提示 | `empty` | `muted-foreground` | 路由自动匹配 Bucket 图标；无 CTA 槽位（视图内靠底部栏/FAB 新建） |
| `FieldPicker` | `common/FieldPicker.tsx` | 响应式字段选择器：桌面 Popover / 移动居中卡片 | `default / open` | `popover`, `dialog`, `--kb-inset` | 自动跟随移动端键盘避让 |
| `MetaBadge` / `MetaTagPills` | `common/MetaBadge.tsx` | 页头元信息徽章（`urgent` 红 / `accent` 蓝）与标签胶囊 | `default / hover` | `deadline`, `primary`, `muted-foreground`, `color-mix` | 标签浅底用 `color-mix(tag.color 16%)` + 正文色保可读性 |
| `TaskCheckbox` | `task/TaskCheckbox.tsx` | 任务复选框（普通 / Someday 虚线 / 完成描勾 / 取消 `×` / 阻塞锁定） | `default / hover / disabled / locked` | `primary`, `muted-foreground`, `muted`, `.checkbox-draw` | 锁定态自动包裹 `Hint` 说明前置阻塞任务 |
| `LaterItemsToggle` / `BlockedItemsToggle` | `common/LaterItemsToggle.tsx`, `common/BlockedItemsToggle.tsx` | 列表底部显隐稍后项 / 被阻塞项切换按钮 | `default / hover` | `muted-foreground`, `muted/40` | 数量为 0 自动隐藏；非键盘 `Selection` 停留点 |
| `UndoPrompt` | `common/UndoPrompt.tsx` | 移动端摇一摇撤销确认弹窗 | `default / loading / error` | `Dialog`, `Button`, `toast` | 操作失败自动弹错误 Toast |
| `MobileBottomBar` | `layout/MobileBottomBar.tsx` | 移动端 `tabs` 模式固定底部 4 格导航栏（`今天 / 收件箱 / 计划 / 浏览`） | `default / active / badge / hidden` | `background`, `border`, `primary`, `muted-foreground`, `muted`, `foreground`, `deadline` | `z-30`，`56px + --safe-area-bottom`，不透明底；在全屏/底部工具栏场景自动让位 |
| `MobileBrowseWorkspace` | `layout/MobileBrowseWorkspace.tsx` | 移动端 `tabs` 模式「浏览」工作台（4 格圆形图标 Dock + 3 格辅助链 + 智能列表横滑胶囊 + 原生 `SidebarProjectSection`） | `default / empty / badge` | `background`, `muted`, `card`, `border`, `primary`, `deadline`, `nav-*` | 复用原生 `SidebarProjectSection` 折叠、排序与 `Magic Plus` 区域落点 |
| `MobileCalendarSplitView` | `calendar/MobileCalendarSplitView.tsx` | 移动端 `< 768px` 日历「行间原地撕开」视图（单行年月顶栏 + 整屏 6×7 文字色块月历；点任意日期将所在周保留文字色块固定于顶部、中间原地展开原生列表、底部探出下一周） | `month / day / empty / loading / error` | `background`, `foreground`, `muted-foreground`, `primary`, `primary-foreground`, `deadline`, `border`, `CALENDAR_COLOR_CLASS` | 对齐滴答清单移动端月视图交互并替代模态抽屉；同周切日零跳屏且持续可见文字色块，复点选中日或点底部探出周即合回整月；列表原生支持 `Multi-Select Mode` 与 `ExpandedTaskToolbar`，浮动 `+` 避让 `MobileBottomBar` 与 `--kb-inset` |

### 已知设计系统技术债（按优先级）
1. **表单错误态与骨架屏原语缺失**：
   - `Input` / `Textarea` / `Select` 尚未内置 `aria-invalid` 边框与错误提示契约；异步加载（如 `MainContent` `Suspense`）目前用小圆圈 spinner，若出现 >1s 的列表首屏加载需补齐匹配行高的骨架屏。
