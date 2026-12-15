/**
 * 安卓桌面小组件原生插件薄壳（tauri-plugin-widgets）。
 */

import { addPluginListener, invoke } from '@tauri-apps/api/core';

export interface PendingWidgetCompletion {
  taskId: string;
  tappedAt: number;
}

export interface WidgetLaunchAction {
  kind: 'navigate' | 'reveal';
  target: string;
}

export async function syncWidgetSnapshot(data: string): Promise<void> {
  await invoke('plugin:widgets|sync_snapshot', { args: { data } });
}

export async function clearWidgetSnapshot(): Promise<void> {
  try {
    await invoke('plugin:widgets|clear_snapshot');
  } catch {
    // 非 Android 或小组件插件不可用时忽略
  }
}

export async function takePendingWidgetCompletions(): Promise<PendingWidgetCompletion[]> {
  try {
    return await invoke<PendingWidgetCompletion[]>('plugin:widgets|take_pending_completions');
  } catch (error) {
    console.warn('[widgets] take pending completions failed:', error);
    return [];
  }
}

function normalizeLaunchAction(
  raw: { kind?: string; target?: string } | null | undefined,
): WidgetLaunchAction | null {
  if (!raw?.target) return null;
  if (raw.kind === 'navigate' || raw.kind === 'reveal') {
    return { kind: raw.kind, target: raw.target };
  }
  return null;
}

export async function takeWidgetLaunchAction(): Promise<WidgetLaunchAction | null> {
  try {
    const raw = await invoke<{ kind?: string; target?: string } | null>(
      'plugin:widgets|take_launch_action',
    );
    return normalizeLaunchAction(raw);
  } catch (error) {
    console.warn('[widgets] take launch action failed:', error);
    return null;
  }
}

export async function onWidgetCompletionsAvailable(cb: () => void): Promise<() => void> {
  const handle = await addPluginListener('widgets', 'completions-available', () => cb());
  return () => {
    void handle.unregister().catch(() => undefined);
  };
}

export async function onWidgetLaunchAction(
  cb: (action: WidgetLaunchAction) => void,
): Promise<() => void> {
  const handle = await addPluginListener<{ kind?: string; target?: string }>(
    'widgets',
    'launch-action',
    (payload) => {
      const action = normalizeLaunchAction(payload);
      if (action) cb(action);
    },
  );
  return () => {
    void handle.unregister().catch(() => undefined);
  };
}
