import {
  truncateToWidth,
  visibleWidth,
  type Component,
  type TuiMouseEvent,
  type TuiMouseEventResult,
} from '@earendil-works/pi-tui';

import { accent, label, selectedRow } from '../theme.ts';

export const TAB_ROW_HEIGHT = 1;

const LEADING = ' ';
const SEPARATOR = ' | ';
const ELLIPSIS = '…';

export type TabRowItem<T extends string> = { id: T; text: string };

type LabelBounds<T extends string> = { id: T; start: number; end: number };

export type TabRowOptions<T extends string> = {
  items: readonly TabRowItem<T>[];
  active: T;
  onSelect?: (id: T) => void;
};

export class TabRow<T extends string> implements Component {
  readonly height = TAB_ROW_HEIGHT;
  onSelect?: (id: T) => void;

  private readonly items: readonly TabRowItem<T>[];
  private active: T;
  private visible: readonly T[];

  constructor(options: TabRowOptions<T>) {
    this.items = options.items;
    this.active = options.active;
    this.onSelect = options.onSelect;
    this.visible = options.items.map((item) => item.id);
  }

  setActive(id: T): void {
    this.active = id;
  }

  setVisible(ids: readonly T[]): void {
    this.visible = ids;
  }

  invalidate(): void {}

  render(width: number): readonly string[] {
    if (width < LEADING.length) return [''];

    let text = LEADING;

    for (const [index, item] of this.visibleItems().entries()) {
      const separator = index === 0 ? '' : SEPARATOR;
      const room = width - visibleWidth(text) - visibleWidth(separator);
      if (room < 1) break;

      text += `${separator}${this.paint(item, truncateToWidth(item.text, room, ELLIPSIS))}`;
    }

    return [text];
  }

  handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    if (event.type !== 'click') return undefined;

    const target = this.labelBounds().find((bounds) => {
      return event.x >= bounds.start && event.x < bounds.end;
    });
    if (target === undefined) return undefined;

    this.onSelect?.(target.id);
    return { handled: true };
  }

  private visibleItems(): TabRowItem<T>[] {
    return this.items.filter((item) => this.visible.includes(item.id));
  }

  private labelBounds(): LabelBounds<T>[] {
    const bounds: LabelBounds<T>[] = [];
    let column = visibleWidth(LEADING);

    for (const [index, item] of this.visibleItems().entries()) {
      if (index > 0) column += visibleWidth(SEPARATOR);

      const width = visibleWidth(item.text);
      bounds.push({ id: item.id, start: column, end: column + width });
      column += width;
    }

    return bounds;
  }

  private paint(item: TabRowItem<T>, text: string): string {
    if (item.id === this.active) return selectedRow(accent(text));

    return label(text);
  }
}
