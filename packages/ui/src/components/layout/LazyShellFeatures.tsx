import { lazy, Suspense, useEffect, useState } from 'react';
import { useUiInteractionStore } from '@taskora/api';

import { useAssistantPanelLayout } from '../agent/assistant-panel-layout';
import { shellLoaders } from '../../lib/page-loaders';

const AssistantPanel = lazy(shellLoaders.AssistantPanel);
const SettingsModal = lazy(shellLoaders.SettingsModal);
const SmartListEditorDialog = lazy(shellLoaders.SmartListEditorDialog);

/** 首次打开才加载；之后保持挂载，保留原有关闭时的状态和清理行为。 */
function useHasOpened(open: boolean): boolean {
  const [hasOpened, setHasOpened] = useState(false);
  useEffect(() => {
    if (open) setHasOpened(true);
  }, [open]);
  return open || hasOpened;
}

export function LazyAssistantPanel() {
  const { visible, width } = useAssistantPanelLayout();
  const mounted = useHasOpened(visible);
  return mounted ? (
    <Suspense fallback={<div style={{ width }} className="shrink-0 border-l" aria-busy="true" />}>
      <AssistantPanel />
    </Suspense>
  ) : null;
}

export function LazySettingsModal() {
  const open = useUiInteractionStore((state) => state.settingsOpen);
  const mounted = useHasOpened(open);
  return mounted ? (
    <Suspense fallback={null}>
      <SettingsModal />
    </Suspense>
  ) : null;
}

export function LazySmartListEditorDialog() {
  const open = useUiInteractionStore((state) => state.smartListEditor !== null);
  const mounted = useHasOpened(open);
  return mounted ? (
    <Suspense fallback={null}>
      <SmartListEditorDialog />
    </Suspense>
  ) : null;
}
