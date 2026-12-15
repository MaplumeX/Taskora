import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectHeadingResponseDto } from '@taskora/shared';
import { HeadingStatus } from '@taskora/shared';

import { useSelectionStore, useUiInteractionStore } from '@taskora/api';
import { mockDesktop } from '@/test/media';
import { ProjectHeadingRow } from './ProjectHeadingRow';

vi.mock('@taskora/api', async (importOriginal) => ({
  ...(await importOriginal()),
  useUpdateProjectHeading: () => ({ mutate: mutationMocks.update }),
  useDeleteProjectHeading: () => ({
    mutate: mutationMocks.remove,
    isPending: false,
  }),
  useConvertProjectHeadingToProject: () => ({
    mutate: mutationMocks.convert,
    isPending: false,
  }),
  useArchiveProjectHeading: () => ({
    mutate: mutationMocks.archive,
    isPending: false,
  }),
  useUnarchiveProjectHeading: () => ({
    mutate: mutationMocks.unarchive,
    isPending: false,
  }),
  useMoveProjectHeading: () => ({
    mutate: mutationMocks.move,
    isPending: false,
  }),
  useProjectsQuery: () => ({
    data: projectsMock.current,
  }),
  useAreasQuery: () => ({
    data: [
      {
        id: 'area-1',
        title: 'Work',
        notes: null,
        tags: [],
        createdAt: '2026-07-31T00:00:00.000Z',
        updatedAt: '2026-07-31T00:00:00.000Z',
      },
      {
        id: 'area-2',
        title: 'Personal',
        notes: null,
        tags: [],
        createdAt: '2026-07-31T00:00:00.000Z',
        updatedAt: '2026-07-31T00:00:00.000Z',
      },
    ],
  }),
  useLaterProjectKind: () => () => null,
}));

const mutationMocks = vi.hoisted(() => ({
  update: vi.fn(),
  remove: vi.fn(),
  convert: vi.fn(),
  archive: vi.fn(),
  unarchive: vi.fn(),
  move: vi.fn(),
}));

const pickerProject = vi.hoisted(() => ({
  notes: null,
  areaId: null as string | null,
  headingId: null as string | null,
  status: 'ACTIVE',
  start: 'ANYTIME',
  scheduledDate: null,
  dueDate: null,
  completedAt: null,
  trashedAt: null,
  taskTotalCount: 0,
  taskCompletedCount: 0,
  createdAt: '2026-07-31T00:00:00.000Z',
  updatedAt: '2026-07-31T00:00:00.000Z',
}));

const projectsMock = vi.hoisted(() => ({
  current: [] as Array<Record<string, unknown>>,
}));

const heading: ProjectHeadingResponseDto = {
  id: 'heading-1',
  projectId: 'project-1',
  title: 'Build',
  status: HeadingStatus.ACTIVE,
  completedAt: null,
  createdAt: '2026-07-31T00:00:00.000Z',
  updatedAt: '2026-07-31T00:00:00.000Z',
};

describe('ProjectHeadingRow', () => {
  let restoreMedia: () => void;
  beforeEach(() => {
    vi.clearAllMocks();
    projectsMock.current = [
      { ...pickerProject, id: 'project-1', title: 'Launch' },
      { ...pickerProject, id: 'project-2', title: 'Roadmap' },
    ];
    useUiInteractionStore.setState({ pendingAutoEditId: null });
    restoreMedia = mockDesktop(true);
  });
  afterEach(() => restoreMedia());

  it('opens a bottom action sheet on narrow screens', async () => {
    restoreMedia();
    restoreMedia = mockDesktop(false);
    const user = userEvent.setup();
    render(<ProjectHeadingRow heading={heading} />);

    await user.click(screen.getByRole('button', { name: /Heading actions|分组标题操作/ }));
    const sheet = await screen.findByRole('dialog', { name: 'Build' });
    expect(screen.queryByRole('menuitem')).not.toBeInTheDocument();

    await user.click(within(sheet).getByRole('button', { name: /^Archive$|^归档$/ }));
    expect(mutationMocks.archive).toHaveBeenCalledWith('heading-1', expect.any(Object));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('provides an accessible inline editor and commits a renamed heading', async () => {
    const user = userEvent.setup();
    render(<ProjectHeadingRow heading={heading} />);

    await user.click(screen.getByRole('button', { name: 'Build' }));
    const input = screen.getByRole('textbox', {
      name: /New heading|新分组标题/,
    });
    await user.clear(input);
    await user.type(input, 'Release');
    fireEvent.blur(input);

    expect(mutationMocks.update).toHaveBeenCalledWith(
      { id: 'heading-1', data: { title: 'Release' } },
      expect.objectContaining({ onError: expect.any(Function) }),
    );
  });

  it('consumes pending auto-edit state and focuses a newly created empty heading', async () => {
    useUiInteractionStore.setState({ pendingAutoEditId: heading.id });
    render(<ProjectHeadingRow heading={{ ...heading, title: '' }} />);

    const input = screen.getByRole('textbox', {
      name: /New heading|新分组标题/,
    });
    await waitFor(() => expect(input).toHaveFocus());
    expect(useUiInteractionStore.getState().pendingAutoEditId).toBeNull();
  });

  it('requires destructive confirmation before deleting a heading', async () => {
    const user = userEvent.setup();
    render(<ProjectHeadingRow heading={heading} />);

    await user.click(
      screen.getByRole('button', {
        name: /Heading actions|分组标题操作/,
      }),
    );
    await user.click(
      await screen.findByRole('button', {
        name: /Delete heading|删除分组标题/,
      }),
    );

    expect(
      screen.getByRole('dialog', {
        name: /Delete this heading|删除这个分组标题/,
      }),
    ).toBeInTheDocument();
    expect(screen.getByText(/including their subtasks|及其子任务/)).toBeInTheDocument();
    expect(mutationMocks.remove).not.toHaveBeenCalled();

    await user.click(
      screen.getByRole('button', {
        name: /Delete heading|删除分组标题/,
      }),
    );
    expect(mutationMocks.remove).toHaveBeenCalledWith(
      'heading-1',
      expect.objectContaining({
        onSuccess: expect.any(Function),
        onError: expect.any(Function),
      }),
    );
  });

  it('converts the heading to a project after confirming', async () => {
    const user = userEvent.setup();
    render(<ProjectHeadingRow heading={heading} />);

    await user.click(
      screen.getByRole('button', {
        name: /Heading actions|分组标题操作/,
      }),
    );
    await user.click(
      await screen.findByRole('button', {
        name: /Convert to Project|转换为项目/,
      }),
    );
    expect(mutationMocks.convert).not.toHaveBeenCalled();

    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: /Convert to Project|转换为项目/,
      }),
    );

    expect(mutationMocks.convert).toHaveBeenCalledWith(
      'heading-1',
      expect.objectContaining({
        onError: expect.any(Function),
      }),
    );
  });

  it('moves the heading to another project from the actions menu', async () => {
    const user = userEvent.setup();
    render(<ProjectHeadingRow heading={heading} />);

    await user.click(
      screen.getByRole('button', {
        name: /Heading actions|分组标题操作/,
      }),
    );
    await user.click(await screen.findByRole('button', { name: /^Move$|^移动$/ }));

    const current = await screen.findByRole('option', { name: 'Launch' });
    expect(current).toHaveAttribute('aria-current', 'true');
    // 选当前项目不写入
    await user.click(current);
    expect(mutationMocks.move).not.toHaveBeenCalled();

    await user.click(screen.getByRole('option', { name: 'Roadmap' }));
    expect(mutationMocks.move).toHaveBeenCalledWith(
      { id: 'heading-1', targetProjectId: 'project-2', targetAreaId: undefined },
      expect.objectContaining({
        onError: expect.any(Function),
      }),
    );
    await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument());
  });

  it('moves the heading to an area from the actions menu', async () => {
    const user = userEvent.setup();
    render(<ProjectHeadingRow heading={heading} />);

    await user.click(
      screen.getByRole('button', {
        name: /Heading actions|分组标题操作/,
      }),
    );
    await user.click(await screen.findByRole('button', { name: /^Move$|^移动$/ }));
    await user.click(await screen.findByRole('option', { name: 'Work' }));

    expect(mutationMocks.move).toHaveBeenCalledWith(
      { id: 'heading-1', targetProjectId: undefined, targetAreaId: 'area-1' },
      expect.objectContaining({
        onError: expect.any(Function),
      }),
    );
  });

  it('archives the heading from the actions menu', async () => {
    const user = userEvent.setup();
    render(<ProjectHeadingRow heading={heading} />);

    await user.click(
      screen.getByRole('button', {
        name: /Heading actions|分组标题操作/,
      }),
    );
    await user.click(
      await screen.findByRole('button', {
        name: /Archive|归档/,
      }),
    );

    expect(mutationMocks.archive).toHaveBeenCalledWith(
      'heading-1',
      expect.objectContaining({
        onError: expect.any(Function),
      }),
    );
  });

  /* --------------------------- archived-state variant --------------------------- */

  const archivedHeading: ProjectHeadingResponseDto = {
    ...heading,
    status: HeadingStatus.COMPLETED,
    completedAt: '2026-07-31T00:00:00.000Z',
  };

  it('hides the drag handle for an archived heading', () => {
    render(<ProjectHeadingRow heading={archivedHeading} />);
    expect(
      screen.queryByRole('button', { name: /Drag heading|拖动分组标题/ }),
    ).not.toBeInTheDocument();
  });

  it('shows Unarchive (not Archive) in the menu for an archived heading', async () => {
    const user = userEvent.setup();
    render(<ProjectHeadingRow heading={archivedHeading} />);

    await user.click(screen.getByRole('button', { name: /Heading actions|分组标题操作/ }));

    expect(await screen.findByRole('button', { name: /Unarchive|取消归档/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Archive$|^归档$/ })).not.toBeInTheDocument();
  });

  it('unarchives the heading from the actions menu', async () => {
    const user = userEvent.setup();
    render(<ProjectHeadingRow heading={archivedHeading} />);

    await user.click(screen.getByRole('button', { name: /Heading actions|分组标题操作/ }));
    await user.click(await screen.findByRole('button', { name: /Unarchive|取消归档/ }));

    expect(mutationMocks.unarchive).toHaveBeenCalledWith(
      'heading-1',
      expect.objectContaining({
        onError: expect.any(Function),
      }),
    );
  });

  it('Quick Find 打开 Heading：该行成为 Selection 并滚到视野中央，请求一次性消费', async () => {
    const scrollIntoView = vi.fn();
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrollIntoView;
    useSelectionStore.setState({ selectedIds: [] });
    useUiInteractionStore.setState({ revealId: 'heading-1' });
    try {
      render(<ProjectHeadingRow heading={heading} />);
      await act(async () => {
        await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
      });
      expect(useSelectionStore.getState().selectedIds).toEqual(['heading-1']);
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
      expect(useUiInteractionStore.getState().revealId).toBeNull();
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it('含活跃项目的区域 Heading：隐藏转为项目、移动仅列区域、归档与删除均提示含项目确认', async () => {
    const user = userEvent.setup();
    const areaHeading: ProjectHeadingResponseDto = {
      ...heading,
      id: 'area-heading-1',
      projectId: null,
      areaId: 'area-1',
      title: 'Q1',
    };
    projectsMock.current = [
      { ...pickerProject, id: 'project-1', title: 'Launch', areaId: 'area-1', headingId: 'area-heading-1' },
      { ...pickerProject, id: 'project-2', title: 'Roadmap' },
    ];
    render(<ProjectHeadingRow heading={areaHeading} />);

    await user.click(screen.getByRole('button', { name: /Heading actions|分组标题操作/ }));
    expect(screen.queryByRole('button', { name: /Convert to Project|转换为项目/ })).not.toBeInTheDocument();

    // 移动仅列区域，不显示项目
    await user.click(await screen.findByRole('button', { name: /^Move$|^移动$/ }));
    expect(await screen.findByRole('option', { name: 'Personal' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Roadmap' })).not.toBeInTheDocument();
    await user.keyboard('{Escape}');

    // 归档含活跃项目时先弹二次确认
    await user.click(screen.getByRole('button', { name: /Heading actions|分组标题操作/ }));
    await user.click(await screen.findByRole('button', { name: /^Archive$|^归档$/ }));
    expect(mutationMocks.archive).not.toHaveBeenCalled();
    const archiveDialog = await screen.findByRole('dialog');
    await user.click(within(archiveDialog).getByRole('button', { name: /^Archive$|^归档$/ }));
    expect(mutationMocks.archive).toHaveBeenCalledWith('area-heading-1', expect.any(Object));
    act(() => {
      mutationMocks.archive.mock.calls[0][1].onSuccess?.();
    });

    // 删除确认文案提示包含项目
    await user.click(screen.getByRole('button', { name: /Heading actions|分组标题操作/ }));
    await user.click(await screen.findByRole('button', { name: /Delete heading|删除分组标题/ }));
    expect(screen.getByText(/projects and tasks|所有项目、任务/)).toBeInTheDocument();
  });
});
