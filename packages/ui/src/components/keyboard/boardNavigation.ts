export type BoardNavDirection = 'up' | 'down' | 'left' | 'right';

export interface BoardKeyboardHandlers {
  move: (direction: BoardNavDirection, currentId: string | null) => string | null;
  createTaskInColumn: (currentId: string | null) => boolean;
}

let activeHandlers: BoardKeyboardHandlers | null = null;

/**
 * 项目看板挂载时注册二维键盘导航与「当前列新建任务」处理器（单活跃画布，卸载即注销）。
 * See ADR 2026-12-14-project-board-view.
 */
export function registerBoardKeyboard(handlers: BoardKeyboardHandlers): () => void {
  activeHandlers = handlers;
  return () => {
    if (activeHandlers === handlers) activeHandlers = null;
  };
}

export function moveBoardSelection(
  direction: BoardNavDirection,
  currentId: string | null,
): string | null {
  return activeHandlers?.move(direction, currentId) ?? null;
}

export function createTaskInSelectedBoardColumn(currentId: string | null): boolean {
  return activeHandlers?.createTaskInColumn(currentId) ?? false;
}
