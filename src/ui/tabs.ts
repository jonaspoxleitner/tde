import { TAB_ROW_HEIGHT, TabRow, type TabRowItem } from './tab-row.ts';

export const TAB_BAR_HEIGHT = TAB_ROW_HEIGHT;

export type Tab = 'files' | 'git' | 'worktrees' | 'scripts';

const LABELS: readonly TabRowItem<Tab>[] = [
  { id: 'files', text: 'Files' },
  { id: 'git', text: 'Git' },
  { id: 'worktrees', text: 'Worktrees' },
  { id: 'scripts', text: 'Scripts' },
];

const ALL_TABS: readonly Tab[] = LABELS.map((item) => item.id);

// A linked worktree hides the tab, so its neighbours have to become adjacent neighbours for cycling and clicking.
export function visibleTabs(inWorktree: boolean): readonly Tab[] {
  if (!inWorktree) return ALL_TABS;

  return ALL_TABS.filter((tab) => tab !== 'worktrees');
}

export function cycleTab(tab: Tab, step: 1 | -1, visible: readonly Tab[]): Tab {
  const index = visible.indexOf(tab);
  if (index === -1) return tab;

  return visible.at((index + step + visible.length) % visible.length) ?? tab;
}

export type TabBarOptions = {
  onSelect?: (tab: Tab) => void;
};

export class TabBar extends TabRow<Tab> {
  constructor(options: TabBarOptions = {}) {
    super({ items: LABELS, active: LABELS[0].id, onSelect: options.onSelect });
  }
}
