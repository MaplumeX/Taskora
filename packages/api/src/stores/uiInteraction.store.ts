import { create } from 'zustand';

export type SettingsTab =
  | 'general'
  | 'features'
  | 'appearance'
  | 'shortcuts'
  | 'account'
  | 'data'
  | 'about'
  | 'assistant'
  | 'integrations'
  | 'calendars';

export type SmartListEditorState =
  | { mode: 'create' }
  | { mode: 'edit'; smartListId: string }
  | null;

interface UiInteractionState {
  expandedId: string | null;
  /**
   * 待滚入视野的行（Reveal Task：点通知定位任务）。行挂载并展开后自行
   * 滚动到视野中央并清除；与 expandedId 分离，普通点击展开不触发滚动。
   */
  revealId: string | null;
  pendingAutoEditId: string | null;
  /**
   * ⇧⌘C 的待处理请求：在该任务的展开态里新建一条子任务草稿。展开态可能
   * 尚未挂载（键位同时展开任务），因此保存为待处理状态，由展开态取走。
   */
  subtaskDraftTaskId: string | null;
  /**
   * 右滑任务行打开的计划卡片（对齐 Things 3 iPhone：右滑弹出 When）所作用
   * 的任务；全局只挂一张卡片，null 为关闭。
   */
  swipeWhenTaskId: string | null;
  settingsOpen: boolean;
  settingsTab: SettingsTab;
  /**
   * 打开设置时显式指定的分类（如助手页「去配置」）；未指定为 null。
   * 窄屏设置据此决定停在分类首页还是直接推入该分类；桌面仍以 settingsTab
   * （默认外观）为准。
   */
  settingsEntryTab: SettingsTab | null;
  searchOpen: boolean;
  /** 打字唤起 Quick Find 时带入输入框的首字符；打开时取用一次。 */
  searchSeed: string | null;
  /** 当前页面是否处于项目看板全宽工作台模式（由 ProjectDetail 同步，供 MainContent / Review 适配布局）。 */
  boardCanvasActive: boolean;
  /** 当前页面是否处于项目依赖图全宽画布模式（由 ProjectDetail 同步，供 MainContent / Review 适配布局并关闭移动下拉搜索冲突）。 */
  graphCanvasActive: boolean;
  /** Anytime 视图临时显示被阻塞任务（默认 false；Reveal / 底部按钮切换）。 */
  anytimeShowBlocked: boolean;
  /** 智能列表新建 / 编辑浮起弹窗状态（全局单例，供侧边栏 / 手机首页 / 详情页唤起）。 */
  smartListEditor: SmartListEditorState;
  setSearchOpen: (open: boolean) => void;
  openSearch: (seed?: string) => void;
  takeSearchSeed: () => string | null;
  setBoardCanvasActive: (active: boolean) => void;
  setGraphCanvasActive: (active: boolean) => void;
  setAnytimeShowBlocked: (show: boolean) => void;
  setExpandedId: (id: string | null) => void;
  setRevealId: (id: string | null) => void;
  setPendingAutoEditId: (id: string | null) => void;
  clearPendingAutoEditId: () => void;
  requestSubtaskDraft: (taskId: string) => void;
  /** 取走该任务的子任务草稿请求；有则返回 true。 */
  takeSubtaskDraft: (taskId: string) => boolean;
  setSwipeWhenTaskId: (taskId: string | null) => void;
  openSettings: (tab?: SettingsTab) => void;
  closeSettings: () => void;
  setSettingsTab: (tab: SettingsTab) => void;
  openSmartListEditor: (state: NonNullable<SmartListEditorState>) => void;
  closeSmartListEditor: () => void;
}

export const useUiInteractionStore = create<UiInteractionState>()((set, get) => ({
  expandedId: null,
  revealId: null,
  pendingAutoEditId: null,
  subtaskDraftTaskId: null,
  swipeWhenTaskId: null,
  settingsOpen: false,
  settingsTab: 'appearance',
  settingsEntryTab: null,
  searchOpen: false,
  searchSeed: null,
  boardCanvasActive: false,
  graphCanvasActive: false,
  anytimeShowBlocked: false,
  smartListEditor: null,
  setSearchOpen: (open) =>
    set(open ? { searchOpen: true } : { searchOpen: false, searchSeed: null }),
  openSearch: (seed) => set({ searchOpen: true, searchSeed: seed || null }),
  takeSearchSeed: () => {
    const seed = get().searchSeed;
    if (seed !== null) set({ searchSeed: null });
    return seed;
  },
  setBoardCanvasActive: (active) => set({ boardCanvasActive: active }),
  setGraphCanvasActive: (active) => set({ graphCanvasActive: active }),
  setAnytimeShowBlocked: (show) => set({ anytimeShowBlocked: show }),
  setExpandedId: (id) => set({ expandedId: id }),
  setRevealId: (id) => set({ revealId: id }),
  setPendingAutoEditId: (id) => set({ pendingAutoEditId: id }),
  clearPendingAutoEditId: () => set({ pendingAutoEditId: null }),
  requestSubtaskDraft: (taskId) => set({ subtaskDraftTaskId: taskId }),
  takeSubtaskDraft: (taskId) => {
    if (get().subtaskDraftTaskId !== taskId) return false;
    set({ subtaskDraftTaskId: null });
    return true;
  },
  setSwipeWhenTaskId: (taskId) => set({ swipeWhenTaskId: taskId }),
  openSettings: (tab) =>
    set({ settingsOpen: true, settingsTab: tab ?? 'appearance', settingsEntryTab: tab ?? null }),
  closeSettings: () => set({ settingsOpen: false }),
  setSettingsTab: (tab) => set({ settingsTab: tab }),
  openSmartListEditor: (state) => set({ smartListEditor: state }),
  closeSmartListEditor: () => set({ smartListEditor: null }),
}));
