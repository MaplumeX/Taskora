import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SmartListResponseDto } from '@taskora/shared';

import {
  useFeatureEnabled,
  useSmartListCountsQuery,
  useSmartListsQuery,
} from '@taskora/api';

import { SidebarSmartListSection } from './SidebarSmartListSection';

vi.mock('@taskora/api', async (importOriginal) => ({
  ...(await importOriginal()),
  useFeatureEnabled: vi.fn(),
  useSmartListsQuery: vi.fn(),
  useSmartListCountsQuery: vi.fn(),
  useCreateSmartList: () => ({ mutate: vi.fn() }),
  useDeleteSmartList: () => ({ mutate: vi.fn() }),
  useReorderSmartLists: () => ({ mutate: vi.fn() }),
  useUiInteractionStore: (selector: (s: { openSmartListEditor: () => void }) => unknown) =>
    selector({ openSmartListEditor: vi.fn() }),
}));

const SAMPLE_LISTS: SmartListResponseDto[] = [
  {
    id: 'sl-1',
    title: 'Due Soon',
    icon: 'clock',
    color: 'amber',
    rules: { type: 'group', combinator: 'AND', children: [] },
    showCount: true,
    position: 'a0',
    createdAt: '2026-12-16T00:00:00.000Z',
    updatedAt: '2026-12-16T00:00:00.000Z',
  },
  {
    id: 'sl-2',
    title: 'Quiet List',
    icon: 'sparkles',
    color: 'blue',
    rules: { type: 'group', combinator: 'AND', children: [] },
    showCount: false,
    position: 'a1',
    createdAt: '2026-12-16T00:00:00.000Z',
    updatedAt: '2026-12-16T00:00:00.000Z',
  },
];

describe('SidebarSmartListSection', () => {
  beforeEach(() => {
    vi.mocked(useFeatureEnabled).mockReturnValue(true);
    vi.mocked(useSmartListsQuery).mockReturnValue({ data: SAMPLE_LISTS } as never);
    vi.mocked(useSmartListCountsQuery).mockReturnValue({ 'sl-1': 5, 'sl-2': 9 });
  });

  it('hides completely when smartLists optional feature is disabled', () => {
    vi.mocked(useFeatureEnabled).mockReturnValue(false);
    const { container } = render(
      <MemoryRouter>
        <SidebarSmartListSection variant="sidebar" />
      </MemoryRouter>,
    );
    expect(container.firstChild).toBeNull();
  });

  it('hides completely when no smart lists exist', () => {
    vi.mocked(useSmartListsQuery).mockReturnValue({ data: [] } as never);
    const { container } = render(
      <MemoryRouter>
        <SidebarSmartListSection variant="sidebar" />
      </MemoryRouter>,
    );
    expect(container.firstChild).toBeNull();
  });

  it('renders lists with calibrated icon links and respects per-list showCount', () => {
    render(
      <MemoryRouter initialEntries={['/today']}>
        <SidebarSmartListSection variant="sidebar" />
      </MemoryRouter>,
    );
    expect(screen.getByText('Due Soon')).toBeTruthy();
    expect(screen.getByText('5')).toBeTruthy();
    expect(screen.getByText('Quiet List')).toBeTruthy();
    expect(screen.queryByText('9')).toBeNull();
  });

  it('renders mobile home variant rows with links to /smart-lists/:id', () => {
    render(
      <MemoryRouter initialEntries={['/home']}>
        <SidebarSmartListSection variant="home" />
      </MemoryRouter>,
    );
    const link = screen.getByText('Due Soon').closest('a');
    expect(link?.getAttribute('href')).toBe('/smart-lists/sl-1');
  });
});
