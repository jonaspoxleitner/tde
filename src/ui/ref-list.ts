import {
  getKeybindings,
  matchesKey,
  truncateToWidth,
  visibleWidth,
  type Component,
  type TuiMouseEvent,
  type TuiMouseEventResult,
} from '@earendil-works/pi-tui';

import type { Ref, RefKind } from '../refs.ts';
import { cursor, meta, selectedRow, text } from '../theme.ts';
import { wheelScroll } from './wheel.ts';

const CURSOR = '→ ';
const GUTTER = '  ';
const GUTTER_WIDTH = 2;
const SEPARATOR = '  ';
const FLAG_SEPARATOR = ' · ';
const ELLIPSIS = '…';
const CURRENT_FLAG = 'current';

const HEADINGS: Record<RefKind, string> = {
  branch: 'local branches',
  remote: 'remote branches',
  tag: 'tags',
};

type Row = { kind: 'heading'; label: string } | { kind: 'ref'; index: number };

function buildRows(refs: readonly Ref[]): Row[] {
  const counts: Record<RefKind, number> = { branch: 0, remote: 0, tag: 0 };
  for (const ref of refs) counts[ref.kind] += 1;

  const grouped = Object.values(counts).filter((count) => count > 0).length > 1;
  const rows: Row[] = [];
  const seen = new Set<RefKind>();

  for (const [index, ref] of refs.entries()) {
    if (grouped && !seen.has(ref.kind)) {
      seen.add(ref.kind);
      rows.push({ kind: 'heading', label: `${HEADINGS[ref.kind]} (${counts[ref.kind]})` });
    }

    rows.push({ kind: 'ref', index });
  }

  return rows;
}

export type RefListOptions = {
  visibleRows: () => number;
  emptyLabel: string;
  onMove?: (shortName: string) => void;
  onCheckout?: (ref: Ref) => void;
};

export class RefList implements Component {
  readonly capturesViewportInput = true;
  onMove?: (shortName: string) => void;
  onCheckout?: (ref: Ref) => void;

  private readonly visibleRows: () => number;
  private readonly emptyLabel: string;
  private refs: readonly Ref[] = [];
  private rows: Row[] = [];
  private selectedName: string | null = null;
  private selection = 0;

  constructor(options: RefListOptions) {
    this.visibleRows = options.visibleRows;
    this.emptyLabel = options.emptyLabel;
    this.onMove = options.onMove;
    this.onCheckout = options.onCheckout;
  }

  get maxVisible(): number {
    return Math.max(1, Math.floor(this.visibleRows()));
  }

  get startIndex(): number {
    const maxVisible = this.maxVisible;

    return Math.max(
      0,
      Math.min(this.rowOf(this.selection) - Math.floor(maxVisible / 2), this.rows.length - maxVisible),
    );
  }

  getVisibleRange(): { startIndex: number; endIndex: number } {
    const startIndex = this.startIndex;

    return { startIndex, endIndex: Math.min(startIndex + this.maxVisible, this.rows.length) };
  }

  setRefs(refs: readonly Ref[], selected: string | null): void {
    this.refs = refs;
    this.rows = buildRows(refs);
    this.selectedName = selected;
    this.resolveSelection();
  }

  getSelected(): Ref | null {
    return this.refs[this.selection] ?? null;
  }

  getSelectedIndex(): number {
    return this.selection;
  }

  invalidate(): void {}

  render(width: number): readonly string[] {
    if (this.rows.length === 0) return [truncateToWidth(` ${meta(this.emptyLabel)}`, width, ELLIPSIS)];

    const { startIndex, endIndex } = this.getVisibleRange();
    const lines: string[] = [];

    for (let row = startIndex; row < endIndex; row += 1) {
      const entry = this.rows[row];
      if (entry.kind === 'heading') {
        lines.push(truncateToWidth(` ${meta(entry.label)}`, width, ELLIPSIS));
        continue;
      }

      lines.push(this.renderRef(entry.index, width));
    }

    return lines;
  }

  handleInput(data: string): void {
    if (matchesKey(data, 'up') || matchesKey(data, 'k')) {
      this.moveBy(-1);
      return;
    }

    if (matchesKey(data, 'down') || matchesKey(data, 'j')) {
      this.moveBy(1);
      return;
    }

    if (matchesKey(data, 'home')) {
      this.moveTo(0);
      return;
    }

    if (matchesKey(data, 'end')) {
      this.moveTo(this.refs.length - 1);
      return;
    }

    const keybindings = getKeybindings();
    const page = Math.max(1, this.maxVisible - 1);

    if (keybindings.matches(data, 'tui.altScreen.pageDown')) {
      this.moveTo(this.selection + page);
      return;
    }

    if (keybindings.matches(data, 'tui.altScreen.pageUp')) {
      this.moveTo(this.selection - page);
      return;
    }

    if (keybindings.matches(data, 'tui.altScreen.top')) {
      this.moveTo(0);
      return;
    }

    if (keybindings.matches(data, 'tui.altScreen.bottom')) {
      this.moveTo(this.refs.length - 1);
      return;
    }

    if (matchesKey(data, 'enter')) {
      const ref = this.getSelected();
      if (ref !== null) this.onCheckout?.(ref);
    }
  }

  handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    if (event.type === 'wheel') {
      const scroll = wheelScroll(event);
      if (scroll === null) return undefined;

      return { handled: true, render: this.moveLines(scroll.lines, scroll.direction) };
    }

    if (event.type !== 'click') return undefined;

    const row = this.rows[this.startIndex + event.y];
    if (row === undefined || row.kind !== 'ref') return undefined;

    this.moveTo(row.index);

    return { handled: true, focus: true };
  }

  private rowOf(index: number): number {
    const row = this.rows.findIndex((candidate) => candidate.kind === 'ref' && candidate.index === index);

    return row === -1 ? 0 : row;
  }

  private moveTo(index: number): void {
    if (this.refs.length === 0) return;

    const next = Math.max(0, Math.min(index, this.refs.length - 1));
    const ref = this.refs[next];
    if (ref === undefined || next === this.selection) return;

    this.selection = next;
    this.selectedName = ref.shortName;
    this.onMove?.(ref.shortName);
  }

  private moveBy(delta: number): void {
    for (let row = this.rowOf(this.selection) + delta; row >= 0 && row < this.rows.length; row += delta) {
      const entry = this.rows[row];
      if (entry === undefined || entry.kind !== 'ref') continue;

      this.moveTo(entry.index);
      return;
    }
  }

  private moveLines(lines: number, direction: 1 | -1): boolean {
    const start = this.rowOf(this.selection);
    let row = start;

    for (let line = 0; line < lines; line += 1) {
      let next = row + direction;
      while (next >= 0 && next < this.rows.length && this.rows[next]?.kind !== 'ref') next += direction;
      if (next < 0 || next >= this.rows.length) break;

      row = next;
    }

    const target = this.rows[row];
    if (row === start || target?.kind !== 'ref') return false;

    this.moveTo(target.index);
    return true;
  }

  private resolveSelection(): void {
    const found = this.selectedName === null ? -1 : this.refs.findIndex((ref) => ref.shortName === this.selectedName);
    const last = Math.max(0, this.refs.length - 1);
    this.selection = found === -1 ? Math.min(this.selection, last) : found;
    this.selectedName = this.refs[this.selection]?.shortName ?? null;
  }

  private renderRef(index: number, width: number): string {
    const ref = this.refs[index];
    if (ref === undefined) return '';

    const selected = index === this.selection;
    const marker = selected ? cursor(CURSOR) : GUTTER;
    const tail = [ref.sha, ref.current ? CURRENT_FLAG : '', ref.upstream ?? '']
      .filter((part) => part !== '')
      .join(FLAG_SEPARATOR);
    const room = Math.max(1, width - GUTTER_WIDTH);
    const tailWidth = visibleWidth(tail);
    const showTail = tailWidth > 0 && tailWidth + visibleWidth(SEPARATOR) < room;
    const nameRoom = showTail ? room - tailWidth - visibleWidth(SEPARATOR) : room;
    const name = truncateToWidth(ref.shortName, nameRoom, ELLIPSIS);
    const head = `${marker}${text(name)}`;
    const body = showTail ? `${head}${SEPARATOR}${meta(tail)}` : head;
    if (!selected) return body;

    return selectedRow(`${body}${' '.repeat(Math.max(0, width - visibleWidth(body)))}`);
  }
}
