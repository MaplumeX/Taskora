# Taskora

Things 风格的任务管理器（Web + 桌面端），围绕 Areas / Projects / Tasks 的层级与 Buckets 视图组织个人工作。

## Language

### 任务组织

**Area（区域）**:
用户生活/工作中的顶级组织单位，Projects 与直属 Tasks 可归属其下，并可共用 Area 内的 Headings 分组（未分组区与每个 Heading 内按活跃 Projects 在上、直属 Tasks 在下块内分层排列；侧边栏保持扁平列出该区域的活跃 Projects）。删除 Area 时 Area 本身及其 Headings 物理删除（不进 Trash），其下的 Projects（连同其中的 Tasks）与直接归属的 Tasks 一并进 Trash；放回后不再归属任何 Area（或原 Heading）。
_Avoid_: 领域、分类、category

**Project**:
属于某个 Area（或无归属）的任务容器，内部可用 Headings 分组。已完成的项目不允许存在未了结的活跃任务（对齐 Things 3）：重开其内任务，或在其中新建 / 移入 / 复制 / 放回活跃任务时，若项目已完成且不在 Trash 中，项目一并重开（其余已了结任务状态不变）。
_Avoid_: 清单、list

**Task**:
一条可完成的待办事项，可含 Subtasks、Tags，可设日期并落入 Bucket。
_Avoid_: Todo、item

**Subtask**:
Task 内的子步骤，仅存在于父 Task 内。
_Avoid_: Checklist item

**Attachment（附件）**:
Task 上附带的一个文件，仅存在于父 Task 内（同 Subtask）：随父 Task 进出 Trash、随清空 Trash 一并物理删除，自身没有 Trash；单独移除即物理删除（Delete Request）。是同步实体，只携带元数据（文件名、类型、大小、内容 hash、位次），文件内容在 Blob 里。不可改写内容：替换即移除旧的再添加新的。Repeat Instance / Repeat Project Instance 派生时随 Task 一起复制（指向同一 Blob）。只属于 Task，Project / Area 不设附件；不内嵌于 notes。
_Avoid_: 文件、file、媒体、图片（图片只是一种附件）

**Later Project（稍后项目）**:
处于休眠的 Project：未了结、未进废纸篓，且计划为 Someday，或计划日期晚于账号时区的今天（日期为今天或已过即恢复活跃）。按状态细分为「计划」（未来日期）与「某天」（Someday）。侧边栏不显示稍后项目：无区域的汇总为无区域项目列表末尾一个不可排序的「N 个稍后项目」入口（N ≥ 1 才出现），进入 Later Projects 页；有区域的只在区域页的「计划」/「某天」小节下出现。其内任务不出现在 Anytime / Someday 等汇总视图。纯推导状态，不改写 Project 或 Task 字段。
_Avoid_: 休眠项目（口语可用）、inactive project、归档

**Later Item（稍后项）**:
某个列表里暂不可着手的条目（对齐 Things 3 的 later items）：未了结、未进 Trash，且 Start 为 SOMEDAY 或计划日期晚于账号时区今天的 Task，以及 Later Project。项目页的稍后项只有任务（按任务自身判定，不看项目本身是否休眠），留在原位；区域页的稍后项是该区域的稍后项目与直属稍后任务，混排在页面最下方的「计划」/「某天」小节；Move 选择器的稍后项是稍后项目。Quick Find 不区分稍后项。纯推导，不改写字段。
_Avoid_: 休眠任务、inactive item、稍后（单用时易与 Snooze 混淆）

**Hide Later Items（隐藏稍后项）**:
列表底部一个按钮切换的显示状态：显示时为「隐藏稍后项」，隐藏时为「显示 N 个稍后项」，列表没有稍后项时不出现；另有快捷键 ⇧⌘E，没有菜单项。默认显示。项目页、区域页的状态是 Project / Area 的普通字段 `hideLaterItems`（字段级 LWW、跨端同步）；Move 选择器是一个账号偏好。Quick Find 没有这个开关。隐藏只影响渲染，被隐藏的条目照常出现在 Today / Upcoming 等其他视图；从 Quick Find 跳到被隐藏的条目时，目标列表自动切回显示。
_Avoid_: 折叠（不是折叠成一个组，而是把条目从列表里去掉）

**Heading（分组标题，原 Project Heading）**:
Project 或 Area 内的静态分组标题，用于组织 Project 内的 Tasks，或 Area 内的 Projects 与直属 Tasks（同步实体名沿用 `project-heading`）。可连同其下全部条目移到另一个 Project 或 Area，排在目标分组末尾并保留分组归属；也可转换为新 Project（继承源项目或源区域的 Area）。当 Area 下的 Heading 含有未进 Trash 的 Projects 时，不可移入其他 Project，也不可转换为 Project，仅可移往其他 Area（Projects 随分组迁移并保留 `headingId`）。删除 Heading 时其下直属 Tasks 与 Projects（连同项目内 Tasks）一并进 Trash，Heading 物理删除。归档 Heading 时若含活跃 Projects 先弹确认，确认后一并完成其下活跃 Projects（及其剩余活跃 Tasks，不派生 Repeat Instance）与直属 Tasks，已完成 Projects 与直属已了结 Tasks 在区域页「已了结」区按归档分组收拢展示。未归档的 Heading 可在 Quick Find 中按名称搜到（所属项目须是导航目标，或属于任一 Area），打开即跳到所在项目或区域，该行成为 Selection 并滚入视野。已归档的 Heading 不允许存在未了结的活跃任务或活跃项目：重开其下任务/项目（含通过重开任务联动重开其所属项目），或在其下新建 / 移入 / 复制 / 派生 / 放回活跃任务或项目时，该分组一并取消归档。
_Avoid_: 项目标题（易与项目名称混淆）、Section、Group Header

**Tag**:
可带颜色与排序、可附加在 Task/Project/Area 上的标签。Tag 可以嵌套（`parentId`，层数不限），父 Tag 本身也是普通 Tag，可以打标。按 Tag 过滤时命中它的整棵子树（不展开祖先）。删除父 Tag 时子 Tag 提升为顶层（[nested tags](.agents/ADR/implemented/feature/2026-10-06-nested-tags.md)）。
_Avoid_: Tag Group、标签分组（已退役，旧数据迁移为同 id 的父 Tag）

**Effective Tags（有效 Tag）**:
过滤与查询时使用的 Tag 集合：Task 的有效 Tag = 自身 ∪ 所属 Project ∪ 所属 Area（直接归属或经 Project）；Project 的有效 Tag = 自身 ∪ 所属 Area。只用于过滤（tagId 查询、列表过滤栏、Tag 详情页），且按子树命中：有效 Tag 中有该 Tag 或其任一后代即命中（[nested tags](.agents/ADR/implemented/feature/2026-10-06-nested-tags.md)）；行上显示仍只用自身 Tag；继承来的 Tag 不能在 Task 上单独去掉。纯推导，不存储、不同步（[effective tags](.agents/ADR/implemented/feature/2026-10-01-effective-tags.md)）。
_Avoid_: 继承标签写入、复制标签

**Account Time Zone（账号时区）**:
用户在各设备上统一使用的时区，决定「今天」、了结日期归属和 Reminder 的触发时刻；切换时区不改变已设定的计划日期与截止日期。
_Avoid_: 设备时区、服务器时区（两者都不是账号的日历口径）

**Scheduled Date（计划日期）**:
Task/Project 上计划哪天开始做的日历日期（不代表某个时刻）（对应 Things 3 的 When），永不逾期。日期已过的任务按「今天」对待：留在 Today 视图，计划卡片中选中今天，数据层日期保持原值不改写；在非语境视图（Anytime/项目内等）行上以黄色星星标记「今天」语义，在未来日期才显示灰色短日期 chip；Calendar 视图仍按原日期归格，不归入今天的格子。红色警示色只属于 Deadline，计划日期不套红。
_Avoid_: start date（口语可用，代码用 scheduledDate）、When（Things 原词，仅研究文档引用）

**Deadline（截止日期）**:
Task/Project 上必须完成的日期，可逾期（Overdue）；与计划日期（Scheduled Date，计划哪天开始做、永不逾期）对立。行上以旗帜图标 + 倒计时文案（还剩 x 天 / 今天 / 逾期 x 天）展示，到期/逾期为红色。截止日期 ≤ 今天的未了结条目出现在 Today（对齐 Things 3），与计划类型、Bucket 无关，同时留在原视图；改计划不会让它离开 Today，只有改掉或清除截止日期、或了结 / 删除才离开。Today 中计划日期在以后的这类条目仍显示灰色日期 chip。不设独立提醒（提醒仅依附计划日期）。
_Avoid_: due date（一词两义）、通知日期、DDL

**Reminder**:
Task 上的一个时刻（HH:mm），依附于计划日期（Scheduled Date），到账号时区对应时刻由各客户端触发系统通知；仅有计划日期的 Task 可设。Project 不设 Reminder。按存储的计划日期一次性触发，错过不补发、不随 Today 顺延；在计划日期已过的 Task 上开启或修改 Reminder 时，计划日期一并改写为今天（参考 Things 3：提醒经 When 设置）。
_Avoid_: 闹钟、alarm、通知时间（Reminder 是数据，通知是其触发效果）

**Snooze（稍后提醒）**:
在 Reminder 通知上把提醒顺延到目标时刻（15 分钟后 / 1 小时后 / 明天同一时刻）的动作；实现为对 Task 的普通字段改写——计划日期改为目标时刻在账号时区的日历日、Reminder 改为其 HH:mm，原提醒时刻被覆盖，经字段级 LWW 同步到各设备。不新增字段或实体。若任务在别处已被改期、改提醒、了结或删除（当前提醒时刻与通知不一致），迟到的 Snooze 被丢弃。
_Avoid_: 延后、推迟提醒（口语可用）、本机临时推迟（Snooze 不是设备本地状态）

**Repeat Rule（重复规则）**:
Task 或 Project 上的一个结构化规则字段（单位 × 间隔 × 周模式的星期几集合或月模式的日子集合），声明该 Task / Project 完成后按规则再现；月模式的日子超过当月天数时落在月末（31 即每月最后一天），只作用于当月，不漂移；锚点默认从计划日期推算（准确说是 Occurrence Date，改期不改变节奏），可选从完成日期推算；从完成日期推算是间隔型重复，编辑入口不提供星期几 / 日子选择（引擎仍兼容存量组合，下一次编辑时规整掉）。仅有计划日期的 Task / Project 可设；移入 Someday 或清除计划日期时自动清除。
_Avoid_: 循环、周期任务、RRULE、模板（无独立模板实体）

**Occurrence Date（出现日）**:
Repeat Chain 上这一环原定的日期，Task 与 Project 上的可空字段；为空即等于计划日期，只在被改期（Repeat Exception）后与计划日期不同。只随按计划日期推算的 Repeat Rule 存在（无日期、无规则或从完成日期推算时为空）。下一次出现日、Skip Occurrence、Repeat Preview 都从它推算，且须晚于计划日期（例外挪到下一次之后时，越过的出现日一并跳过）；派生实例的截止日期与重复项目内任务的日期按「目标出现日 − 出现日」平移。派生的实例为空；Duplicate 照抄。
_Avoid_: 原计划日期、锚点日期

**Repeat Exception（重复例外）**:
改期一个按计划日期推算的重复 Task / Project 而不改规则：只挪这一环，Occurrence Date 保留原定日期，节奏不变；挪回原定那天即恢复为普通的一环。不显式写规则的改期一律是例外（拖拽、多选、快捷键、Snooze、助手、REST）。单个 Task / Project 的计划日期选择器改到别的日子时询问「仅此一次」还是「更新规则」：更新规则把规则里被挪的星期几 / 日子换成新日期的（其他规则不变），新日期成为锚点，Occurrence Date 清空。从完成日期推算的规则改期不询问。
_Avoid_: 推迟、Make Exception（英文 UI 文案可用）

**Repeat Query（重复输入）**:
计划日期选择器的自然语言输入中识别出的重复说法（「每周五 9点」「每月1号和15号」「every 2 weeks on wed」）。选中后同时写入第一次出现日（今天或之后）作为计划日期与 Repeat Rule，带时刻且可设提醒时一并写入 Reminder；已有规则直接覆盖。只在单个 Task / Project 的计划日期入口可用，多选、截止日期、快速添加不识别。
_Avoid_: 重复解析、智能重复

**Repeat Instance（重复实例）**:
带 Repeat Rule 的 Task 完成时（或经 Next Copy 提前）由客户端按规则派生出的下一个 Task，携带相同规则使链得以延续。是普通 Task 而非特殊实体；未来日期落 Upcoming，计划日期已到或已过落 Today。来源有截止日期时，实例的截止日期按 Occurrence Date 的位移平移（保持提前量，与 Skip Occurrence 同口径），来源没有则实例也没有。派生后即独立：重开（撤销完成 / 撤销取消）来源任务不删除它；实例以 repeatSourceId 记录来源，来源已有未进 Trash 的实例时再次完成不重复派生。
_Avoid_: 副本、克隆（实例是正式任务，不是复制品）

**Next Copy（提前生成下一份）**:
对未了结的重复 Task / Project 现在就派生它完成时会派生的那个 Repeat Instance / Repeat Project Instance（同一确定性 id；从完成日期推算的规则以今天为完成日，计划日期在未来时从计划日期推算，下一份总晚于来源），来源原样保留（对齐 Things 3 的 Create Next Copy），可先在下一份里写备注、勾 Subtask、编辑项目内任务。之后来源完成时因已有派生实例不再派生，Skip Occurrence 同样不可用；下一份自身照常可以再提前生成。已生成过、链在下一次之前终结、已了结时不可用。入口在单个条目的菜单里（右键、展开任务的更多、触控单选工具栏、项目右键）。
_Avoid_: 复制（那是 Duplicate）、预生成

**Repeat Project Instance（重复项目实例）**:
带 Repeat Rule 的 Project 完成时派生出的下一轮 Project：项目连同其 Project Headings、Tasks、Subtasks 整份复制，全部重置为未完成——未进 Trash 的任务不论这一轮完成、取消与否都复制（对齐 Things 3：重复项目是每轮重来的清单），项目内重复链的后代除外（只复制链的源头）；任务自身的计划日期与截止日期按项目计划日期的位移平移。普通 Project，`repeatSourceId` 记录来源；派生后即独立，重开来源项目不删除它。完成仍有未了结任务的项目时先询问剩余任务标记为完成还是取消（一并了结时不派生这些任务自己的 Repeat Instance）。Skip Occurrence 同样适用于重复项目：项目与其内未了结任务的日期一起推进。
_Avoid_: 项目模板、项目副本（实例是正式项目）

**Duplicate（复制）**:
把一个 Task 或 Project 整份复制成独立的新条目（对齐 Things 3 的 ⌘D）。内容照抄（标题、备注、计划日期、截止日期、提醒、重复规则、归属、Tags；Project 连同其 Project Headings、未进 Trash 的 Tasks、Subtasks），状态一律重置为未完成（同 Repeat Project Instance 的口径，副本常被当模板用）；附件随 Task 复制，指向同一 Blob。副本不记来源（`repeatSourceId` 为 null），紧跟来源排列：Task 在列表中、Project 在侧边栏中。日期不平移。
_Avoid_: 克隆、副本任务（口语可用）、copy（易与复制为文本混淆）

**Repeat Chain（重复链）**:
同一规则沿 Task 字段传递形成的实例序列；无中心模板，编辑某实例的规则只影响该实例及其后代，链自然分叉。链在取消、移出日期或到达 until 日期时终结。
_Avoid_: 系列、模板实例（链是结果不是投影）

**Skip Occurrence（跳过本次）**:
把一个重复任务的计划日期原地推进到链的下一个出现日的动作：锚点为计划日期时从 Occurrence Date 推进，取第一个晚于出现日与计划日期、且不早于今天的出现日，Occurrence Date 清空（错过多轮计划日期则跳过全部错过的），锚点为完成日期时以今天为锚推进一次（计划日期在未来时从计划日期推进，跳过后的日期总晚于原计划日期）；已有截止日期同步平移，Subtask 全部置回未完成。不新建实例、不进 Logbook、链不分叉。已是最后一次（链在下一次之前到达 until）时，跳过即取消该任务：以已取消进 Logbook、链结束，Subtask 不动，入口文案为「跳过本次并结束重复」；重复项目没有取消态，最后一次跳过即完成项目、其内未了结的任务取消，不派生下一轮。该任务已有派生实例时不可用。
_Avoid_: 推迟、延期（那是普通改期）

**Repeat Preview（下次预告）**:
Upcoming / Calendar 中对一条 Repeat Chain 下一次出现的只读投影：每条链只投影一次，灰色弱化、无复选框、不进 Selection。不是 Task、不存储、不同步，纯渲染层推导。锚点为完成日期的规则不投影（下一次取决于实际完成日）；下一次不晚于今天、链已终结或下一次已派生时不投影。
_Avoid_: 幽灵任务、虚拟实例（预告不是实例）

**Calendar Subscription（日历订阅）**:
用户粘贴的一个外部日历 ICS 链接（Google / Outlook / iCloud 等的 iCal 地址），带名称、颜色与启用开关（[calendar subscriptions](.agents/ADR/implemented/architecture/2026-10-10-calendar-subscriptions-fetched-by-hub.md)）。存在 Sync Hub、经 REST 管理，不是同步实体，不进 Local Replica；由 hub 拉取并缓存解析结果。添加时先拉取一次，链接无效即拒绝。
_Avoid_: 日历账号、日历集成（泛称可用）、calendar sync（并不双向同步）

**Calendar Event（日程）**:
Calendar Subscription 中的一次出现，只读显示在 Today（任务之前）、Upcoming（按天分组与月份分组，均在任务之前；月份分组行上带日期）与 Calendar（格内先于任务的色块、当天面板顶部）。不是 Task：没有复选框、不能拖动或编辑、不进 Selection，按 Tag 过滤时隐藏；不进 Local Replica、不同步，客户端可保留可丢弃的本机只读快照供冷启动、跨天或短时离线先展示并在联网后后台刷新（[calendar event SWR and local snapshot](.agents/ADR/implemented/architecture/2027-01-02-calendar-event-swr-and-local-snapshot.md)）。定时日程按账号时区归到它覆盖的每一天，全天日程按日期。
_Avoid_: 事件（与 Change Event 混淆）、会议、日历任务

**Start（开始状态）**:
Task / Project 上的字段，取值 INBOX / ANYTIME / SOMEDAY（对应 Things 3 数据库的 `TMTask.start`），与计划日期一起决定条目出现在哪个 Bucket（[Start + Scheduled Date model](.agents/ADR/implemented/architecture/2026-10-11-things-start-model.md)）。有计划日期时恒为 ANYTIME（是 Today 还是 Upcoming 由日期推导）；INBOX 只用于无归属、无日期的 Task；Project 不取 INBOX。
_Avoid_: bucket、scheduledType（已退役的旧字段）、计划类型

**Bucket**:
按 Start 与计划日期过滤出的任务视图：Inbox、Anytime、Someday、Today、Upcoming、Logbook、Trash。不是存储位置，也不是字段。
_Avoid_: 收纳桶、列表、filter、缓存

**Upcoming（计划）**:
按未来计划日期组织 Task / Project 的任务视图。
_Avoid_: 即将

**Anytime（随时）**:
可随时着手的任务视图：Start 为 ANYTIME、没有计划日期或计划日期已到（≤ 今天）的任务，不含稍后项目内的任务。Today 是它的子集（对齐 Things 3），今天的任务行上带黄色星星。计划卡片的「清除」把任务放进 Anytime，无归属的也不回 Inbox。
_Avoid_: 任意时间

**Someday（某天）**:
暂不指定具体计划日期的 Start 取值（SOMEDAY，没有计划日期）及其任务视图；Later Project（稍后项目）还包含未来日期项目。
_Avoid_: 稍后（不可用来指 Someday）

**Deadlines（截止日期列表）**:
所有带截止日期的未了结、未进 Trash 的 Task 与 Project（含 Later Project 及其内任务）的隐藏列表（对齐 Things 3）：不在侧边栏、没有计数，只能从 Quick Find 进入。按截止日期升序（逾期的在最前），同一天内按 Position / Feed Position；平铺不分组，不可拖拽排序。
_Avoid_: 到期列表、DDL 列表

**Hidden List（隐藏列表）**:
不在侧边栏、没有计数、只能从 Quick Find 的「列表」组进入的列表（对齐 Things 3）：Tomorrow、Deadlines、Repeating、All Projects、Logged Projects。不能固定到侧边栏，也不在手机首页。
_Avoid_: 智能列表、smart list、隐藏视图

**Smart List（智能列表）**:
受 `smartLists` 可选功能门控、用户自定义的动态规则任务视图（同步实体 `smart-list`，协议 v8，不提高最低协议版本）：仅匹配未了结（`ACTIVE`）且未进 `Trash` 的 `Task`，以可视化嵌套布尔规则树（`AND` / `OR` / `NOT`，最大深度 4、最多 50 节点）按 7 类维度（`Effective Tags` 子树、`Start` 与稍后状态、计划日期、截止日期、`Area`/`Project` 归属、提醒/重复/子任务/附件/备注/文本，以及启用 `taskDependencies` 时的阻塞状态）实时求值；规则引用的实体被物理删除时不静默改写规则，运行时按未命中处理并在编辑器标示「已失效」。每个智能列表同步保存名称、精选线性图标（14 种）、亮/暗校色图标色键（8 种，不含红色）、排序方式、分组方式、是否显示侧边栏灰色计数与 `Position`。直接列于侧边栏与手机首页「回顾/日志/废纸篓」和「区域与项目」之间（无列表或功能关闭时隐身），接入 `Quick Find`、`.taskora` `Data Package`（导入时重映射规则内引用 ID）、内置 Assistant、`/api/v1/mcp` 与 `taskora smart-list` CLI。纯查询视图（支持行编辑、`Expanded Linger`、`Selection`、`Multi-Select Mode` 与 `TagFilterBar`，不支持列表内拖拽重排与直接新建任务）；删除走 `Delete Request` 物理删除，不进 `Trash`、不影响任何 `Task`。
_Avoid_: 隐藏列表（那是内置的 `Hidden List`）、过滤器（过泛）

**Tomorrow（明天）**:
Upcoming 中计划日期为账号时区明天的 Task 与 Project（与 Upcoming「明天」一节同一批条目）的隐藏列表；截止日期在明天不算。展示同 Today：按偏好分组或平铺、可拖拽排序，不显示 Repeat Preview。
_Avoid_: 明日待办

**Repeating（重复列表）**:
所有带 Repeat Rule、未了结、未进 Trash 的 Task 与 Project（含 Later Project 及其内任务）的隐藏列表，即每条 Repeat Chain 当前的一环，连同经 Next Copy 提前生成、尚未到来的下一份；尚未移入 Logbook 的已了结条目不算（链已经走到它派生的实例）。按计划日期（下一次出现）升序，同一天按 Position / Feed Position；按全局分组偏好分组（Grouped View，组内同此顺序）或平铺，不可拖拽排序。
_Avoid_: 重复模板列表（没有独立模板实体）

**All Projects（所有项目）**:
所有未了结、未进 Trash 的 Project（含 Later Project）的隐藏列表：无区域的在最前，之后每个有项目的 Area 一节；节与节内顺序都跟随侧边栏。不可拖拽排序。
_Avoid_: 项目总览

**Logged Projects（已完成项目）**:
Logbook 中的 Project 的隐藏列表，按了结时间分组（规则同 Logbook）；不含 Archived Logbook。
_Avoid_: 归档项目（「归档」专指 Archived Logbook）

**Inbox**:
「尚未整理」的 Bucket：Start 为 INBOX 的未了结任务，它们没有归属（Project / Area）、没有计划日期。任何整理动作都会让任务离开 Inbox：获得归属或计划日期转入 Anytime，选 Someday 转入 Someday。移入 Inbox 时同时清除归属与计划（计划日期、提醒、重复规则随之清除），截止日期保留（参考 Things 3）。不是 Project，也不是存储位置。
_Avoid_: 收件箱项目、默认项目

**New in Today（新到）**:
Today 中上次确认之后**随日期到来**才进入的 Task / 独立项目行（参考 Things 3 的黄色 new in Today 圆点）：计划日期或截止日期任一已到（≤ 今天）且晚于「最近一次确认的日期」（账号偏好 `todayReviewedOn`），且该日期字段在这天之前就写好了（字段的写入时刻，取其 HLC 墙钟，按账号时区早于该日）。当天才手动排到今天、设成今天或设成已过日期的不算；写入时刻未知的旧数据只按前一条判断。新到条目留在原有排序位置与分组里，行首左侧带黄点（被组头吸收的项目，黄点在组头上）；Today 标题下有黄色横幅「你有 X 个新的待办事项」，X 为未读新到数，最右「好」一次确认全部（已确认日期推进到今天）。单条已读：展开 / 打开（任务展开、进入项目页）、编辑任何字段、拖拽排序某条新到即清掉该条黄点（账号偏好 `todaySeenKeys`，按「条目 + 让它进入 Today 的日期」记，两条路径都成立时取计划日期；改期或改截止日期后再次到来重新算新到）；选中、悬停不算；逐条读完等同确认。进出 Today 不清除；只在 Today 页内标示，侧边栏 / 手机首页的 Today 入口不带黄点。已确认日期只进不退，单条已读跨端取并集，均经账号偏好同步。从未确认过时以首次进入 Today 的日期为起点，不标新到。纯推导，不改写 Task / Project 字段。
_Avoid_: 通知、新任务（不是新建的任务，而是新进入 Today 的任务）

**Review（回顾）**:
定期逐个检查 Project 与 Area 是否仍然有效、是否缺下一步的动作（参考 OmniFocus Review）。参与回顾的是所有 Area，以及未了结、未进 Trash 的 Project（含 Later Project）；Task 不参与。每个对象都必须参与，不可关闭（不想常看就把间隔设长）。
_Avoid_: 复盘、周回顾（回顾按对象各自的间隔排期，不是全局周期）、todayReviewedOn（那是 New in Today 的「已确认」日期，与回顾无关）

**Review Interval（回顾间隔）**:
Project / Area 上的「N × 单位（天/周/月/年）」字段：标记已回顾时下次回顾日为今天加间隔。新建时写入该对象类型的 Default Review Interval，之后属于对象自己。修改间隔时，下次回顾日若仍是排期算出的值（上次回顾日，从未回顾则创建日，加原间隔），就按新间隔从同一起点重算（结果可能已到期）；被手动改过（直接编辑、延后、新建时指定）则不动。Repeat Project Instance 派生时沿用来源的间隔。为空只出现在存量或不合法数据上，按默认值计算，标记已回顾时补写。
_Avoid_: 回顾周期、review frequency、跟随默认（间隔总是对象自己的值，没有继承）

**Default Review Interval（默认回顾间隔）**:
账号偏好里按对象类型分的两档回顾间隔：项目（初始每周，含 Later Project）、Area（初始每月）。只决定新建对象时写入的间隔；修改它不影响已有对象。
_Avoid_: 全局回顾周期

**Next Review Date（下次回顾日）**:
Project / Area 上下次该回顾的日历日；不晚于账号时区的今天即为「待回顾」。用户可直接编辑（含明天 / 1 周后 / 1 个月后快捷项）。新建（含 Repeat Project Instance 派生）时为当日 + 回顾间隔。「手动改过」不单独存储，由它是否等于排期算出的值推导（见 Review Interval）。
_Avoid_: 回顾截止日、review due（不逾期、无红色警示）

**Last Reviewed Date（上次回顾日）**:
Project / Area 上最近一次标记已回顾的日历日，只由标记已回顾写入，用户不可直接编辑；为空即「从未回顾」。用于显示，并作为修改间隔时重算下次回顾日的起点。新建与 Repeat Project Instance 派生时为空。
_Avoid_: 上次查看、最后修改时间

**Mark Reviewed（标记已回顾）**:
完成对一个 Project / Area 的回顾：上次回顾日记为账号时区的今天，下次回顾日为今天加回顾间隔，与原下次回顾日无关（同 OmniFocus；11.1 每月、12.3 才回顾 → 1.3）。只在 Review 里提供（回顾模式的回顾栏与回顾列表），「…」菜单的回顾设置里没有。
_Avoid_: 完成回顾（「完成」专指 Task / Project 的了结）

**Postpone Review（延后）**:
回顾模式中把当前对象的下次回顾日改到之后某天（明天 / 1 周后 / 1 个月后 / 选日期）并进入下一个；不算已回顾，上次回顾日不变。
_Avoid_: 下一个（只前进、不改任何数据，对象仍待回顾）、推迟回顾

**Review Mode（回顾模式）**:
从侧边栏 Review 入口（与 Logbook、Trash 同组，带待回顾数）进入的逐个回顾流程：进入时把待回顾的 Project / Area 按下次回顾日、同日按侧边栏顺序排成一份队列快照，一次展示一个对象的完整可编辑页面，配回顾栏（进度、回顾设置、标记已回顾、延后、下一个、上一个、退出；回顾设置与「…」菜单是同一个选择器）。标记已回顾、延后或了结 / 删除当前对象（即「处理」）后自动去本轮下一个未处理的对象（先往后找，后面都处理过就从头找），本轮全部处理完才结束并回到列表；上一个 / 下一个只在快照里前后移动（不标记、不改日期，对象仍待回顾），到头 / 到尾时禁用，不结束本轮。快照只活在本次访问中，重新进入即按当时的待回顾集合重建；不持久化、不同步。队列空时为空状态，显示下一次回顾日。
_Avoid_: Review 视图 / Bucket（它不是按状态过滤的视图，而是一个流程）、Review 透视（OmniFocus 词）

**Grouped View（分组视图）**:
Bucket 视图的一种展示形态：视图内任务按其直接父级（Project，无项目时按 Area）聚类显示，区别于任务平铺的 Flat View。组是纯渲染层推导，不改数据模型。
_Avoid_: 分节、分类显示

**Group Header（分组头）**:
Grouped View 中位于每组任务上方、代表其父级 Project / Area 的标题行；有 ≥1 个可见任务才出现（空父级不出现），下横线小节标题形态、不可折叠，组间顺序跟随侧边栏中 Project / Area 的全局视觉顺序（扁平单层：区域内项目的任务直接归入项目组，不再嵌套于 Area 组）。项目自身日期匹配视图但无视图内任务时，仍以独立项目行出现（此时无组头）。与 Project Heading（项目内部的静态分组标题）是不同概念。
_Avoid_: Section、Project Heading

**Logbook Entry**:
已了结（完成或取消）的 Task 与 Project 的档案记录，按了结日期倒序分组展示。Logbook 即所有 Logbook Entry 的聚合视图。何时从原视图移入由 Logging Mode 决定，尚未移入的是 Unlogged Item，不在 Logbook 里。当所属 Project 已移入 Logbook 时，其内已了结任务（含此前已先一步进入 Logbook 的任务）不再单独列在 Logbook 主列表（收拢在项目内，点进项目默认展开可见，保留各自的了结日期，全局搜索与 Reveal 跳往该项目页）；重开项目后，这些仍处于已了结态的任务恢复在 Logbook 主列表中按原了结日期出现（对齐 Things 3）。
_Avoid_: 已完成列表（Logbook 不只含完成任务）

**Cancelled**:
任务被主动放弃的终态：留痕、可逆，记录于 Logbook。与 Completed（做完的了结）、Trashed（软删除暂存）三者互斥。取消已完成的任务会直接改写终态（不必先重开）。取消父 Task 不改动其 Subtasks。
_Avoid_: 取消 = 删除、abandoned、丢弃

**Settled / Settled At（已了结 / 了结时间）**:
任务进入终态（Completed 或 Cancelled）这一事实的统称；了结时间记录何时发生，不区分是哪种了结（由 status 表达）。Logbook Entry 按了结时间分组。
_Avoid_: 已完成泛指完成与取消的集合、完成时间（取消任务并未"完成"）

**Task Terminal State**:
任务的两种了结状态：Completed（做完）与 Cancelled（放弃）。皆留痕、可逆，记录于 Logbook；与 Trash（软删除）正交。取消父 Task 不改动其 Subtasks。
_Avoid_: 把 Cancelled 当作 COMPLETED 的子集、把终态与删除混淆

**Logging Mode（移入时机）**:
账号偏好 `loggingMode`，决定已了结的 Task / Project 何时离开原视图、成为 Logbook Entry（对齐 Things 3）：立即（缺省）、每天（了结日按账号时区早于今天即移入）、手动（执行 Log Completed 才移入）。经账号偏好同步（LWW）。从立即切到每天 / 手动、或在两者之间切换时，水位线 `loggedThrough` 设为当前时刻（切换之前了结的不回到原视图）；切回立即不写水位线，剩余的 Unlogged Item 全部按已移入对待。
_Avoid_: 归档时机（「归档」专指 Archived Logbook）

**Unlogged Item（未移入条目）**:
已了结但尚未移入 Logbook 的 Task / Project，纯推导：立即模式下不存在；否则了结时间晚于水位线 `loggedThrough`（每天模式下还须了结日为今天）、且不早于 Archived Logbook 的保留期截止时刻。任务一律按自己的了结时间判断（项目了结时其内任务同时了结，结果与项目一致；早已了结的旧任务不会因项目刚完成而回到原视图）。留在原视图原位（Inbox / Today / Upcoming / Anytime / Someday、项目页、Area 页、Tag 页、侧边栏中的已完成项目），删除线 + 弱化，Quick Find 按普通条目搜到；不出现在 Logbook（含项目页的「已了结」面板），不在 Deadlines，不计入侧边栏 / 首页角标与状态栏常驻通知，不算 Today 的新到（项目进度照常计为已完成）。点勾选框即重开（已取消的撤销取消）；重复任务完成后它与派生的 Repeat Instance 同时可见。Calendar 不受影响。
_Avoid_: 待归档、已完成未归档

**Log Completed（移入已了结）**:
把账号所有 Unlogged Item 一次移入 Logbook 的命令：把 `loggedThrough` 推进到当前时刻。入口：`⇧⌘Y`（可改绑）、任务 / 项目右键菜单、Logbook 页顶部按钮（手机端的入口）；立即模式下全部隐藏。执行后可撤销（Undo），撤销把水位线退回执行前的值（水位线唯一的回退）。
_Avoid_: 归档已完成、清理已完成

**Trash（废纸篓）**:
软删除的暂存处，可放回；倾倒后不可恢复。放回只撤销删除：回到删除前的位置与状态（已了结的回到 Logbook），进 Trash 时清掉的提醒不恢复。在 Trash 中改计划 / 截止日期、归属、标签、重复规则即隐式放回（项目连同随它进 Trash 的任务）；改状态、标题、备注、子任务不放回。
_Avoid_: 回收站

**Put Back（放回）**:
撤销 Task / Project 的软删除，返回删除前的位置与状态；不是重开任务。
_Avoid_: 恢复（用于此动作时）

**Empty Trash（倾倒废纸篓）**:
永久删除废纸篓中所有 Task / Project 的动作，不可恢复。
_Avoid_: 清空废纸篓

**Account（账号）**:
用户登录并在各设备上访问同一份任务数据的身份，账号偏好跨设备统一。
_Avoid_: 账户、帐号

**Optional Feature（可选功能）**:
默认不打扰核心界面、由用户在「设置 → 功能」中按需启闭的扩展能力（由 `@taskora/shared` 集中注册表驱动，开关状态存于账号偏好 `UserPreferences.features`，跨设备同步）。关闭时仅隐藏对应入口与快捷键并回退核心形态，不改写或删除已产生的实体数据。
_Avoid_: 实验功能（若非不稳定实验）、本地开关（它是跨端同步的账号偏好）

**Board View（看板视图）**:
`Project` 的一种可选展示形态（受 `projectBoard` 可选功能门控，项目级普通同步字段 `Project.viewMode` 取值 `LIST` / `BOARD` / `GRAPH`，默认 `LIST`，走字段级 LWW）：将项目内未归档的 `Project Heading` 投影为横向列，列顺序即 Heading 的 `Position`，跨列拖拽改写任务的 `headingId` 与 `Position`，与列表视图同源互切。最左侧常驻不可排序的「未分组」列承接无分组任务（仅在 Tag 过滤且无命中时隐藏）。`Duplicate` 与 `Repeat Project Instance` 沿用 `viewMode`；`Review Mode` 跟随项目自身 `viewMode`。
_Avoid_: 独立看板列、状态列（列即 `Project Heading`，不引入并行分组实体或状态模板）

**Dependency Graph View（依赖图视图）**:
`Project` 的一种可视化有向无环图画布形态（受 `taskDependencies` 可选功能门控，与 `projectBoard` 正交解耦，对应 `Project.viewMode = GRAPH`，快捷键 `toggleProjectGraphView` 默认 `⇧⌘G` / `Ctrl+Shift+G` / `Alt+Shift+G`）：全屏画布铺满主区，仅在原列表页头位置悬浮单行项目标题栏（不含备注、元信息与隐藏开关），展示项目内未移入 Logbook 的全部任务（含孤立任务，自动整理时按 `Position` 排布于主依赖链下方独立区；忽略 `hideLaterItems` / `hideBlockedItems` 与 `⇧⌘E` / `⇧⌘U` 以保持依赖链路完整）与 1-hop 活跃跨项目外部桥接节点（点击经 Reveal 跳转）。节点支持自由拖动并经 `Task.graphPosition`（`{ x, y } | null`，字段级 LWW）跨端同步，换项目、移出项目或单任务 `Duplicate` / `Repeat Instance` 清零，项目 `Duplicate` 与 `Repeat Project Instance` 保留；支持 LR / TB 一键自动整理（单步 `Undo`）、桌面端拖拽端口连线（实时 `blockedByCreatesCycle` 防环）与点边断连、点击/双击展开高图层浮起编辑卡片（不推动周边节点与连线）。关闭 `taskDependencies` 时隐藏切换入口与快捷键并回退列表视图，不改写存储数据。
_Avoid_: 全局流程图页、甘特图、分组容器框（`Project Heading` 仅作为节点元信息标签展示）

**Task Dependency（任务依赖）**:
受 `taskDependencies` 可选功能门控的任务间显式前置依赖有向无环图（DAG）：`Task.blockedByIds`（排序去重的 Task id 数组，字段级 LWW，Hub 侧物化为 `TaskDependency` 关系表，对齐 `Task.tagIds` / `TaskTag`）。任意未进 `Trash` 的 `Task` 可跨 `Project` / `Area` 互设前置依赖，移动归属不断裂；写入路径拒绝自依赖与成环，`Sync Hub` 合并后由 `repairEntity` 以虚拟设备 0 确定性断环，读路径带 `visited` 防环。`Repeat Project Instance` 与项目 `Duplicate` 自动将项目内依赖重映射到新任务 id 并丢弃外部依赖；单任务 `Duplicate` 与 `Repeat Instance` 不继承依赖。关闭 `taskDependencies` 时隐藏全部入口与过滤并回退核心形态，不改写存储数据。
_Avoid_: 顺序项目模式、Sequential Project（不引入隐式按 `Position` 串联）

**Blocked Task（被阻塞任务）**:
至少存在一条前置 `Task` 仍处于 `ACTIVE` 且未进 `Trash`（含 `Later Item` 与 `Later Project` 内任务）的未了结 `Task`（纯推导，不存储）。前置进入终态（`Completed` / `Cancelled`）、移入 `Trash` 或被归档裁剪（`Archived Logbook`）即解除阻塞；进 `Trash` 保留关系、`Put Back` 放回自动恢复阻塞，`Empty Trash` / Compact 物理清理。启用 `taskDependencies` 时，`Anytime` 默认隐藏被阻塞任务（底部按钮临时展开），`Today` 保留已排期 / `Deadline ≤ 今天` 的任务并标示锁定状态，`Project` / `Area` 弱化展示；勾选框呈单色锁定态禁止直接完成（允许取消），直至前置了结、进废纸篓或解除依赖。
_Avoid_: 不可用任务、软解锁任务

**Hide Blocked Items（隐藏被阻塞项）**:
列表底部按钮与快捷键 `toggleBlockedItems`（默认 `⇧⌘U` / `Ctrl+Shift+U` / `Alt+Shift+U`，受 `taskDependencies` 门控）切换的显示状态：`Project` / `Area` 为普通同步布尔字段 `hideBlockedItems`（默认 `false`，字段级 LWW，跨端同步；`Board View` 与 `Hide Later Items` 合并保序）；`Anytime` 默认隐藏、按钮临时展开；`Tag` 详情页为页面临时开关。经 `Quick Find` 或点击依赖链接跳转（Reveal）到被隐藏的阻塞项时，目标视图自动切回显示。
_Avoid_: 过滤被阻塞（与 `Hide Later Items` 同一交互范式）

### 界面交互

**Selection**:
仅存在于键盘交互域：键盘导航下当前被高亮、并作为键盘动作（完成、删除、新建于下方等）作用对象的 Task / Project / Project Heading；区别于 focus（DOM 焦点）与完成态。可多选（对齐 Things 3 Mac）：⌘A 全选，⌘/Ctrl+点击切换单行，⇧+点击 / ⇧↑↓ 选中锚点到光标的连续范围；多选只含 Task。拖动多选中的一行即多项拖拽：其余选中行收起（被拖条目始终贴着手），松手后整组按原顺序落在落点，并一起改归属 / Heading / 计划日期；也可整组拖到侧边栏（Sidebar Drop）。右键多选中的一行，菜单作用于整组；右键多选之外的行则改为只选中该行。触控交互没有 Selection：点击 = 打开详情，勾选用专用 checkbox，长按只负责拖动排序，批量或行级操作走 Multi-Select Mode。
_Avoid_: 高亮、hover、焦点

**Sidebar Selection（侧边栏多选）**:
桌面 / Web 侧边栏项目行的多选（对齐 Things 3 Mac）：⌘/Ctrl+点击切换单行（首次多选时当前打开的项目一并选中），⇧+点击选中锚点到该行的连续范围；只含 Project，不含区域。多选只改高亮、不导航，主区域仍是当前列表；普通点击某行或路由变化即清空。拖动多选中的一个项目 = 整组拖动（规则同 Selection 的多项拖拽，跨区域的各自改归属）；右键多选中的项目，菜单作用于整组（完成、计划、截止日期、标签、移动、删除），右键多选之外的项目则清空多选。与键盘 Selection、Multi-Select Mode 互不相通，只在本窗口内存里。
_Avoid_: Selection（列表里的键盘选中）

**Expanded Linger（展开暂留）**:
展开（打开）中的 Task 被编辑后不再属于当前视图时（如在 Inbox 里设为今天、在 Upcoming 里改为 Someday、在项目里移动到另一个项目），留在原位、原分组继续编辑，收起后才离开（对齐 Things 3）。Upcoming 里改到另一个未来日期同样留在原日期，收起后才移到新日期；同一天内的排序照常跟随。数据即时写入，只是列表推迟移除这一行；行内容照常显示最新数据。进了 Trash、已不存在、或已出现在同页另一个列表里（如 Search 从「任务」段移到「Logbook」段）时不暂留。仅针对展开行：未展开的行被改动后立即离开。纯渲染层行为，不改写数据。
_Avoid_: 延迟保存、草稿（编辑并没有推迟写入）

**Multi-Select Mode（多选模式）**:
触控交互中显式进入 / 退出的模式（对齐 Things 3 iPhone）：左滑 Task 行进入并勾选该行，模式中点击行 = 切换勾选，底部工具栏对勾选集合批量执行计划、移动、删除，其余动作（完成、取消、截止日期等）收在「更多」里。长按勾选中的一行拖动即多项拖拽（规则同 Selection 的多项拖拽），拖勾选之外的行只拖它自己；拖拽不退出模式。动作执行完、点「完成」、切换页面或系统返回即退出。与键盘 Selection 互不相通：进入时清空 Selection、收起展开行。Trash 中同样左滑进入，工具栏「删除」换成「放回」。右滑 Task 行（多选模式外、未展开、不在 Trash）则弹出该任务的计划卡片（对齐 Things 3 iPhone 的右滑 When）。
_Avoid_: Selection（键盘专属）、编辑模式、批量选择

**Magic Plus**:
手机端右下角的添加按钮（对齐 Things 3 iPhone）。点按新建（追加到列表末尾；只有首页弹菜单选择新建什么，区域页同其他列表直接新建任务，区域内的新项目由首页把按钮拖进该区域新建）；按住拖动则把一条新建的空条目放到落点，字段变化与现有行拖到同一落点完全一致（插入位置、跨组改归属、进 Heading、Upcoming 某天改计划日期）。另有三个专属落点：左下角 Inbox 目标（就地弹出快速添加卡片）、项目页或区域页屏幕左边缘（新建 Heading，切开所在组）、首页区域内（在该区域新建项目）。多选模式中不显示。
_Avoid_: FAB（实现名，可用于代码）、加号按钮、浮动按钮

**Undo（撤销）**:
撤销最近一步编辑（对齐 Things 3）：桌面端与 Web 按 ⌘Z / Ctrl+Z 直接撤销（焦点在输入框里时是原生文字撤销），手机端摇一摇弹出「撤销 …？」确认，确认即撤销；可连续撤销更早的步骤，不支持重做。一步（Undo Step）= 两次用户输入（按下、点击、按键）之间发起的全部编辑，所以一个动作内部的多次写入（完成并派生下一次重复实例、多选批量改期、整组拖拽）一起撤销。撤销把这一步改过的字段写回原值（之后又被改过的字段不动），新建的条目被删除，删除的 Subtask 按原内容重建，Log Completed 退回水位线；回写是普通编辑，照常同步到各设备。无法还原的物理删除（清空 Trash、删除区域 / 标签 / Heading / 附件、转换为项目）清空撤销历史。撤销历史只在本机内存里，重启或登出即清空；通知上的动作、其他设备同步来的编辑不进撤销历史。桌面端每个窗口、Web 每个标签页各有一份撤销历史。
_Avoid_: 回滚、历史版本（不是数据版本管理）、Redo（不支持）

**Sidebar Drop（拖到侧边栏）**:
桌面 / Web 指针交互中把 Task（含 Selection 多选整组）或 Project 行拖放到侧边栏行上的动作（对齐 Things 3 Mac），是对应既有动作的快捷方式，不引入新语义：Inbox / 区域 / 项目 = 移动，Today = 计划为今天，Upcoming = 条目不动、在该行旁弹出计划日期卡片（同「计划」选择器），Anytime = 清除计划（无归属的任务一并离开 Inbox），Someday = 计划为 Someday，Logbook = 完成，Trash = 删除。Project 不接收 Inbox 与项目落点。Calendar、回顾、稍后项目入口不是落点。已符合目标的条目落下即跳过；落下后停留在当前页、清空 Selection。触控交互没有 Sidebar Drop。
_Avoid_: 拖入、投放、drop target（泛指落点时可用）

**Secondary Window（副窗口）**:
桌面端在主窗口之外打开的窗口（对齐 Things 3 Mac 的多窗口）：完整界面（含侧边栏），从打开时的列表开始，导航、Selection、展开、撤销各窗口独立，数据改动实时出现在所有窗口。入口：右上角新窗口按钮（⌥ 点击打开当前列表）、⌃⌘N、项目 / 区域 / 标签的「在新窗口中打开」、⌥ + 「在项目中显示」。没有自己的 Engine，读写经主窗口的 Engine（[desktop secondary windows proxy](.agents/ADR/implemented/architecture/2026-10-11-desktop-secondary-windows-proxy-main-engine.md)）；关闭即销毁、重启不恢复；登出时全部关闭。主窗口关闭只是隐藏到托盘，不是副窗口的一种。
_Avoid_: 标签页（web 的浏览器标签页另有其事）、子窗口、浮窗（Quick Add 浮窗不是副窗口）

### 引擎与同步（local-first）

**Engine（引擎）**:
本地数据副本与同步机制的统称：UI 的所有读写都直接作用于本地副本，由 Engine 负责与服务器收敛。工程上是一个跨端共享包，不绑定具体存储实现。
_Avoid_: 数据库、缓存、ORM、offline cache

**Local Replica（本地副本）**:
每台设备持有的该用户数据镜像，是 UI 读写的直接对象；不可视为可随时丢弃的缓存。除 Archived Logbook 与 Blob（按需下载）外是全量的。
_Avoid_: cache、镜像只读副本

**Blob**:
Attachment 的文件内容，以 sha256 内容寻址、写入后不可变，因此不参与字段级 LWW、永无冲突。不走 Change Event：经独立的上传 / 下载通道在设备与 Sync Hub 之间传输。Local Replica 不预取 Blob，打开或预览附件时才按需下载并缓存在本机；本机缓存可随时丢弃重下。Sync Hub 按用户隔离存储（同用户内同内容只存一份），不再被任何 Attachment 引用的 Blob 由 hub GC 回收。
_Avoid_: 文件内容写进 Change Event、附件本体（Attachment 指元数据实体）

**Archived Logbook（归档 Logbook）**:
Local Replica 不保留的旧 Logbook Entry：了结时间早于保留期（缺省 365 天）、不在 Trash、不属于进行中项目的已了结任务及其 Subtask。它们留在 Sync Hub，Logbook 滚到底时按页读取，只读；在 hub 上被修改后会随变更回到副本。归档不是删除：不产生 Compact Event，也不登记。
_Avoid_: 已删除、冷数据、Trash

### 同步

**Change Event**:
同步协议中的变更单元，携带实体、字段与元信息，双向流动于设备与 sync hub 之间；不再仅指服务端推送。
_Avoid_: 消息、推送、payload

**Sync Hub**:
服务器在 local-first 架构中的角色：接收各设备推送的 Change Event、按字段级 LWW 合并、供设备拉取。不再是唯一的写入入口。
_Avoid_: API 服务器、权威数据库（ authoritative 只指合并后的服务端副本）

**Field-level LWW（字段级 Last-Writer-Wins）**:
冲突解决模型：每个实体的每个字段独立携带修改时间戳，并发冲突时新者胜；同一字段真并发时按设备 ID 决胜，败方编辑被丢弃（接受的语义，不弹冲突 UI）。合并出违反跨字段规则的组合（别的项目的分组、Someday 带提醒等）时，由 Sync Hub 按规则纠正，收紧的一方获胜。
_Avoid_: 整实体覆盖、弹窗合并

**HLC（Hybrid Logical Clock，混合逻辑时钟）**:
字段时间戳的取值机制：墙上时钟 + 逻辑计数，兼顾可读性与因果序；每条变更另携设备 ID 作决胜。
_Avoid_: 服务器时间、纯墙上时钟

**Position**:
实体在列表中的排序位次（Task、Subtask、Project、Project Heading、Area、Tag 都有），用 fractional indexing 字符串表达，是实体的普通字段，纳入字段级 LWW；插队只需在两个邻居间生成新串，无需重排他人。需要后台偶尔 re-balance 防字符串膨胀。列表顺序只看 Position（旧的整数 sortOrder 已随同步协议 4 退役）。
_Avoid_: 整数序号、sortOrder、order index

**Feed Position**:
Project 在 feed 视图（Today / Upcoming / Someday 等）中作为独立项目行、与 Task 混排时的排序位次；与 Task 的 Position 同处一个 fractional indexing 键空间，是 Project 的普通字段，纳入字段级 LWW。只在 feed 中拖动项目行时写入；为空时 feed 按项目的 Position 排。项目的 Position 只表达侧边栏顺序，两者互不影响。Task Position 与 Feed Position 一起 re-balance，保证修复膨胀键不打乱混排顺序。
_Avoid_: 今日排序、todayIndex、视图内序号

**Outbox**:
断网或同步未完成时，本地写操作在设备上的排队区；联网后一次性 flush 到 Sync Hub。
_Avoid_: 消息队列（MQ 意义上的）

**Sync Cursor**:
设备记录的「已拉取到的每用户单调序号」位置，增量拉取以此为起点。序号由 Sync Hub 的持久化变更日志分配（保留 30 天），hub 重启不失效；早于保留窗口或来自旧世代的 cursor 触发全量 bootstrap。
_Avoid_: offset、分页游标

**Compact Event（压缩变更）**:
Hub 的 GC 物理删除实体后下发给设备的变更类型：指令设备从 Local Replica 中移除一批实体，区别于携带实体内容的 Change Event。在倾倒废纸篓 / 级联清理 / Delete Request 后产生；设备写入 hub 上已不存在的实体时，hub 也回以 Compact Event 让它收敛。
_Avoid_: 硬删除广播、tombstone（我们用软删除，无墓碑）

**Delete Request（删除请求）**:
设备发给 Sync Hub 的物理删除请求（[device-initiated delete requests](.agents/ADR/implemented/architecture/2026-09-20-device-initiated-delete-requests.md)）：携带实体类型与一批 id，hub 校验归属后删除并以 Compact Event 广播；设备端在 Outbox 排队、断网可用。与设备端软删除（trashedAt 等普通字段变更）相对。
_Avoid_: 硬删除广播、墓碑（不携带值与时钟）

**App 外写入（Out-of-app Write）**:
Android 上不经主界面产生的写入：通知上的「完成 / 稍后」、状态栏或桌面小组件拉起的快速添加，以及桌面小组件上的直接勾选完成（[out-of-app writes via background token](.agents/ADR/implemented/architecture/2026-10-17-out-of-app-writes-via-background-token.md)、[Android home screen widgets](.agents/ADR/implemented/feature/2026-12-15-android-home-screen-widgets.md)）。原生先入队，同时用设备后台凭据直接送达 Sync Hub，由 hub 按与设备相同的规则应用；没送达的由 App 下次运行时从队列落库。与经 Outbox 推送的普通本地写相对。
_Avoid_: 后台同步（副本不在后台同步）、离线写入（Outbox 已覆盖断网）

**Event Stream**:
设备与 Sync Hub 之间的常驻双向通道，按单调递增的序号传输 Change Event；从旧的服务端单向推送通道演化而来，现为同步协议的传输层。
_Avoid_: WebSocket、订阅、频道

**Data Package（数据包）**:
导出 / 导入用的 `.taskora` 文件（zip）：全部同步实体的 wire 字段（不含时钟，含 Trash 与归档任务）、偏好、日历订阅，以及可选的附件 Blob。带整数 format，导入时逐级迁移旧 format、拒绝更新的 format；旧版导出的 JSON 视为 format 0。账号凭据、设备、助手配置与会话、同步内部状态不进数据包。
_Avoid_: 备份文件、导出 JSON（旧格式）、快照（bootstrap 快照是同步协议的概念）

**Import as Copy（导入为副本）**:
唯一的导入方式：数据包里的记录全部换新 id，作为新数据追加到当前账号，不覆盖、不删除现有数据；同标题路径的 Tag 合并到现有 Tag，Area / Project 不合并；导入的条目排在现有条目之后。在 Sync Hub 上以一个事务写入，经合并器产生 Change Event，各设备随同步收到。同一数据包再次导入会产生重复数据（导入前提示）。
_Avoid_: 恢复、覆盖导入、合并导入（只有 Tag 合并）

### 助手（Agent）

**Assistant**:
用户可见的对话式助手功能名（文案中称「助手 / Assistant」）。工程上由 Agent 模块实现。
_Avoid_: Copilot、聊天机器人

**Conversation（对话）**:
用户与 Assistant 的一段持久化对话，含完整消息历史；用户可创建多个并切换。对话列表中的每一条就是一个 Conversation。
_Avoid_: 会话（认证场景称「登录会话」）、Session（与 pi-agent-core 的 `sessionId`——仅作 provider 缓存用途——冲突）、Chat

**Destructive Operation**:
不可逆或影响全局结构的工具操作（删除、倾倒废纸篓、改动 Area/Project 结构），执行前必须经用户批准卡片放行。
_Avoid_: 危险操作
