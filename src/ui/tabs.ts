import {
  truncateToWidth,
  visibleWidth,
  type Component,
  type TuiMouseEvent,
  type TuiMouseEventResult,
} from '@earendil-works/pi-tui';

import { accent, label, selectedRow } from '../theme.ts';

export const TAB_BAR_HEIGHT = 1;

const LEADING = ' ';
const SEPARATOR = ' | ';
const ELLIPSIS = '…';

export type Tab = 'files' | 'git' | 'worktrees' | 'scripts';

type TabLabel = { tab: Tab; text: string };

const LABELS: readonly TabLabel[] = [
  { tab: 'files', text: 'Files' },
  { tab: 'git', text: 'Git' },
  { tab: 'worktrees', text: 'Worktrees' },
  { tab: 'scripts', text: 'Scripts' },
];

const ALL_TABS: readonly Tab[] = LABELS.map((item) => item.tab);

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

type LabelBounds = { tab: Tab; start: number; end: number };

function visibleLabels(visible: readonly Tab[]): TabLabel[] {
  return LABELS.filter((item) => visible.includes(item.tab));
}

function labelBounds(labels: readonly TabLabel[]): LabelBounds[] {
  const bounds: LabelBounds[] = [];
  let column = visibleWidth(LEADING);

  for (const [index, item] of labels.entries()) {
    if (index > 0) column += visibleWidth(SEPARATOR);

    const width = visibleWidth(item.text);
    bounds.push({ tab: item.tab, start: column, end: column + width });
    column += width;
  }

  return bounds;
}

export type TabBarOptions = {
  onSelect?: (tab: Tab) => void;
};

export class TabBar implements Component {
  readonly height = TAB_BAR_HEIGHT;
  onSelect?: (tab: Tab) => void;

  private active: Tab = 'files';
  private visible: readonly Tab[] = ALL_TABS;

  constructor(options: TabBarOptions = {}) {
    this.onSelect = options.onSelect;
  }

  setActive(tab: Tab): void {
    this.active = tab;
  }

  setVisible(tabs: readonly Tab[]): void {
    this.visible = tabs;
  }

  invalidate(): void {}

  render(width: number): readonly string[] {
    if (width < LEADING.length) return [''];

    let text = LEADING;

    for (const [index, item] of visibleLabels(this.visible).entries()) {
      const separator = index === 0 ? '' : SEPARATOR;
      const room = width - visibleWidth(text) - visibleWidth(separator);
      if (room < 1) break;

      text += `${separator}${this.paint(item, truncateToWidth(item.text, room, ELLIPSIS))}`;
    }

    return [text];
  }

  handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    if (event.type !== 'click') return undefined;

    const target = labelBounds(visibleLabels(this.visible)).find((bounds) => {
      return event.x >= bounds.start && event.x < bounds.end;
    });
    if (target === undefined) return undefined;

    this.onSelect?.(target.tab);
    return { handled: true };
  }

  private paint(item: TabLabel, text: string): string {
    if (item.tab === this.active) return selectedRow(accent(text));

    return label(text);
  }
}
