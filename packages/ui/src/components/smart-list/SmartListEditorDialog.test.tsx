import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SmartListResponseDto } from '@taskora/shared';

import {
  useSmartListLivePreview,
  useSmartListQuery,
  useUiInteractionStore,
} from '@taskora/api';

import { SmartListEditorDialog } from './SmartListEditorDialog';

const createMutate = vi.fn();
const updateMutate = vi.fn();

if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

vi.mock('@taskora/api', async (importOriginal) => ({
  ...(await importOriginal()),
  useSmartListQuery: vi.fn(),
  useSmartListLivePreview: vi.fn(),
  useFeatureEnabled: () => true,
  useTagsQuery: () => ({ data: [{ id: 'tag-1', title: 'Work', color: '#3B82F6', parentId: null }] }),
  useAreasQuery: () => ({ data: [{ id: 'area-1', title: 'Engineering', tags: [] }] }),
  useProjectsQuery: () => ({ data: [] }),
  useCreateSmartList: () => ({ mutate: createMutate, isPending: false }),
  useUpdateSmartList: () => ({ mutate: updateMutate, isPending: false }),
}));

describe('SmartListEditorDialog', () => {
  beforeEach(() => {
    createMutate.mockReset();
    updateMutate.mockReset();
    useUiInteractionStore.setState({ smartListEditor: null });
    vi.mocked(useSmartListQuery).mockReturnValue({ data: undefined } as never);
    vi.mocked(useSmartListLivePreview).mockReturnValue({
      count: 7,
      sampleTasks: [
        { id: 't-1', title: 'Prepare release notes', dueDate: '2026-12-18T00:00:00.000Z' },
        { id: 't-2', title: 'Review budget', dueDate: null },
      ],
    });
  });

  it('applies a starter preset, expands live match preview, and submits creation payload', async () => {
    useUiInteractionStore.setState({ smartListEditor: { mode: 'create' } });
    render(
      <MemoryRouter>
        <SmartListEditorDialog />
      </MemoryRouter>,
    );

    const previewToggle = document.querySelector('[data-smart-list-preview-count]') as HTMLButtonElement;
    expect(previewToggle.textContent).toContain('7');
    expect(document.querySelector('[data-smart-list-preview-panel]')).toBeNull();

    await userEvent.click(previewToggle);
    expect(screen.getByText('Prepare release notes')).toBeTruthy();
    expect(screen.getByText('Review budget')).toBeTruthy();

    // Click the "Overdue / 已逾期" starter preset
    const overduePreset = screen.getByRole('button', { name: /已逾期|Overdue/i });
    await userEvent.click(overduePreset);

    const saveBtn = screen.getByRole('button', { name: /保存|Save/i });
    await userEvent.click(saveBtn);

    expect(createMutate).toHaveBeenCalledTimes(1);
    expect(createMutate.mock.calls[0][0]).toMatchObject({
      icon: 'flag',
      color: 'pink',
      rules: {
        type: 'group',
        combinator: 'AND',
        children: [{ type: 'condition', field: 'dueDate', op: 'overdue' }],
      },
    });
  });

  it('renders removed-ref badge for deleted tag IDs in edit mode without dropping them', () => {
    const existing: SmartListResponseDto = {
      id: 'sl-1',
      title: 'Dangling Ref List',
      icon: 'sparkles',
      color: 'blue',
      rules: {
        type: 'group',
        combinator: 'AND',
        children: [{ type: 'condition', field: 'tags', op: 'hasAny', tagIds: ['deleted-tag-id'] }],
      },
      showCount: true,
      position: 'a0',
      createdAt: '2026-12-16T00:00:00.000Z',
      updatedAt: '2026-12-16T00:00:00.000Z',
    };
    vi.mocked(useSmartListQuery).mockReturnValue({ data: existing } as never);
    useUiInteractionStore.setState({ smartListEditor: { mode: 'edit', smartListId: 'sl-1' } });

    render(
      <MemoryRouter>
        <SmartListEditorDialog />
      </MemoryRouter>,
    );

    const removedChip = document.querySelector('[data-removed-ref="true"]');
    expect(removedChip).not.toBeNull();
  });

  it('adds conditions from grouped icon menu and switches left-gutter combinator without native <select>', async () => {
    useUiInteractionStore.setState({ smartListEditor: { mode: 'create' } });
    render(
      <MemoryRouter>
        <SmartListEditorDialog />
      </MemoryRouter>,
    );

    expect(document.querySelectorAll('select').length).toBe(0);

    const titleInput = document.getElementById('smart-list-title') as HTMLInputElement;
    await userEvent.type(titleInput, 'Sentence Flow List');

    // Add first condition via grouped menu ("Deadline" / "截止日期")
    const addBtn = screen.getByRole('button', { name: /添加条件|Add Condition/i });
    await userEvent.click(addBtn);
    await userEvent.click(await screen.findByRole('menuitem', { name: /截止日期|Deadline/i }));

    // Add second condition via grouped menu ("Tags" / "标签")
    await userEvent.click(addBtn);
    await userEvent.click(await screen.findByRole('menuitem', { name: /标签|Tags/i }));

    // Switch group combinator via the left gutter pill ("且" / "And" -> "或" / "Or")
    const andPill = screen.getByText(/^(且|And)$/).closest('button')!;
    await userEvent.click(andPill);
    await userEvent.click(await screen.findByRole('menuitemradio', { name: /或|Or/i }));

    const saveBtn = screen.getByRole('button', { name: /保存|Save/i });
    await userEvent.click(saveBtn);

    expect(createMutate).toHaveBeenCalledTimes(1);
    expect(createMutate.mock.calls[0][0]).toMatchObject({
      title: 'Sentence Flow List',
      rules: {
        type: 'group',
        combinator: 'OR',
        children: [
          { type: 'condition', field: 'dueDate', op: 'nextDays', days: 7 },
          { type: 'condition', field: 'tags', op: 'hasAny', tagIds: [] },
        ],
      },
    });
  });
});
