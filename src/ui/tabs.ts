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

export type Tab = 'files' | 'git' | 'scripts';

type TabLabel = { tab: Tab; text: string };

const LABELS: readonly TabLabel[] = [
  { tab: 'files', text: 'Files' },
  { tab: 'git', text: 'Git' },
  { tab: 'scripts', text: 'Scripts' },
];

export function cycleTab(tab: Tab, step: 1 | -1): Tab {
  const index = LABELS.findIndex((item) => item.tab === tab);
  const next = LABELS.at((index + step + LABELS.length) % LABELS.length);

  return next?.tab ?? tab;
}

type LabelBounds = { tab: Tab; start: number; end: number };

function labelBounds(): LabelBounds[] {
  const bounds: LabelBounds[] = [];
  let column = visibleWidth(LEADING);

  for (const [index, item] of LABELS.entries()) {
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

  constructor(options: TabBarOptions = {}) {
    this.onSelect = options.onSelect;
  }

  setActive(tab: Tab): void {
    this.active = tab;
  }

  invalidate(): void {}

  render(width: number): readonly string[] {
    if (width < LEADING.length) return [''];

    let line = LEADING;

    for (const [index, item] of LABELS.entries()) {
      const separator = index === 0 ? '' : SEPARATOR;
      const room = width - visibleWidth(line) - visibleWidth(separator);
      if (room < 1) break;

      line += `${separator}${this.paint(item, truncateToWidth(item.text, room, ELLIPSIS))}`;
    }

    return [line];
  }

  handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    if (event.type !== 'click') return undefined;

    const target = labelBounds().find((bounds) => event.x >= bounds.start && event.x < bounds.end);
    if (target === undefined) return undefined;

    this.onSelect?.(target.tab);
    return { handled: true };
  }

  private paint(item: TabLabel, text: string): string {
    if (item.tab === this.active) return selectedRow(accent(text));

    return label(text);
  }
}
