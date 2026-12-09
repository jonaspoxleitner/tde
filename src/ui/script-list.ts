import {
  getKeybindings,
  matchesKey,
  truncateToWidth,
  visibleWidth,
  type Component,
  type TuiMouseEvent,
  type TuiMouseEventResult,
} from '@earendil-works/pi-tui';

import type { ScriptEntry } from '../scripts.ts';
import { cursor, meta, selectedRow, text } from '../theme.ts';
import { wheelScroll } from './wheel.ts';

const CURSOR = '→ ';
const GUTTER = '  ';
const GUTTER_WIDTH = 2;
const ELLIPSIS = '…';
const EMPTY_LABEL = 'no scripts found · press r to rescan';
const SHELL_HEADING = 'shell scripts';
const MAKE_HEADING = 'make targets';
const MAKE_FILE_SEPARATOR = ' · ';

type Row = { kind: 'heading'; label: string } | { kind: 'script'; index: number };

function buildRows(entries: readonly ScriptEntry[]): Row[] {
  const counters = {
    shell: entries.filter((entry) => entry.kind === 'shell').length,
    make: entries.filter((entry) => entry.kind === 'make').length,
  };
  const rows: Row[] = [];
  const seen = new Set<ScriptEntry['kind']>();

  for (const [index, entry] of entries.entries()) {
    if (!seen.has(entry.kind)) {
      seen.add(entry.kind);
      const heading = entry.kind === 'shell' ? SHELL_HEADING : MAKE_HEADING;
      rows.push({ kind: 'heading', label: `${heading} (${counters[entry.kind]})` });
    }

    rows.push({ kind: 'script', index });
  }

  return rows;
}

export type ScriptListOptions = {
  visibleRows: () => number;
  onMove?: (id: string) => void;
  onEditArgs?: (entry: ScriptEntry) => void;
};

export class ScriptList implements Component {
  readonly capturesViewportInput = true;
  onMove?: (id: string) => void;
  onEditArgs?: (entry: ScriptEntry) => void;

  private readonly visibleRows: () => number;
  private entries: readonly ScriptEntry[] = [];
  private rows: Row[] = [];
  private selectedId: string | null = null;
  private selectedIndex = 0;

  constructor(options: ScriptListOptions) {
    this.visibleRows = options.visibleRows;
    this.onMove = options.onMove;
    this.onEditArgs = options.onEditArgs;
  }

  get maxVisible(): number {
    return Math.max(1, Math.floor(this.visibleRows()));
  }

  get startIndex(): number {
    const maxVisible = this.maxVisible;

    return Math.max(0, Math.min(this.selectedRow - Math.floor(maxVisible / 2), this.rows.length - maxVisible));
  }

  get selectedRow(): number {
    const row = this.rows.findIndex((candidate) => {
      return candidate.kind === 'script' && candidate.index === this.selectedIndex;
    });

    return row === -1 ? 0 : row;
  }

  getVisibleRange(): { startIndex: number; endIndex: number } {
    const startIndex = this.startIndex;

    return { startIndex, endIndex: Math.min(startIndex + this.maxVisible, this.rows.length) };
  }

  setEntries(entries: readonly ScriptEntry[]): void {
    this.entries = entries;
    this.rows = buildRows(entries);
    this.resolveSelection();
  }

  getSelected(): ScriptEntry | null {
    return this.entries[this.selectedIndex] ?? null;
  }

  getSelectedIndex(): number {
    return this.selectedIndex;
  }

  invalidate(): void {}

  render(width: number): readonly string[] {
    if (this.rows.length === 0) return [truncateToWidth(` ${meta(EMPTY_LABEL)}`, width, ELLIPSIS)];

    const { startIndex, endIndex } = this.getVisibleRange();
    const lines: string[] = [];

    for (let row = startIndex; row < endIndex; row += 1) {
      const entry = this.rows[row];
      if (entry.kind === 'heading') {
        lines.push(truncateToWidth(` ${meta(entry.label)}`, width, ELLIPSIS));
        continue;
      }

      lines.push(this.renderEntry(entry.index, width));
    }

    return lines;
  }

  handleInput(data: string): void {
    if (matchesKey(data, 'up') || matchesKey(data, 'k')) {
      this.moveTo(this.selectedIndex - 1);
      return;
    }

    if (matchesKey(data, 'down') || matchesKey(data, 'j')) {
      this.moveTo(this.selectedIndex + 1);
      return;
    }

    if (matchesKey(data, 'home')) {
      this.moveTo(0);
      return;
    }

    if (matchesKey(data, 'end')) {
      this.moveTo(this.entries.length - 1);
      return;
    }

    const keybindings = getKeybindings();
    const page = Math.max(1, this.maxVisible - 1);

    if (keybindings.matches(data, 'tui.altScreen.pageDown')) {
      this.moveTo(this.selectedIndex + page);
      return;
    }

    if (keybindings.matches(data, 'tui.altScreen.pageUp')) {
      this.moveTo(this.selectedIndex - page);
      return;
    }

    if (keybindings.matches(data, 'tui.altScreen.top')) {
      this.moveTo(0);
      return;
    }

    if (keybindings.matches(data, 'tui.altScreen.bottom')) {
      this.moveTo(this.entries.length - 1);
      return;
    }

    if (matchesKey(data, 'enter')) {
      const entry = this.getSelected();
      if (entry !== null) this.onEditArgs?.(entry);
    }
  }

  handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    if (event.type === 'wheel') {
      const scroll = wheelScroll(event);
      if (scroll === null) return undefined;

      const before = this.selectedIndex;
      this.moveTo(this.selectedIndex + scroll.direction * scroll.lines);

      return { handled: true, render: this.selectedIndex !== before };
    }

    if (event.type !== 'click') return undefined;

    const row = this.rows[this.startIndex + event.y];
    if (row === undefined || row.kind !== 'script') return undefined;

    const entry = this.entries[row.index];
    if (entry === undefined) return undefined;

    this.moveTo(row.index);
    this.onEditArgs?.(entry);

    // Claiming focus makes the tui refocus this list after the handler returns,
    // which would steal it back from the args bar this click just opened.
    return { handled: true };
  }

  private moveTo(index: number): void {
    if (this.entries.length === 0) return;

    const next = Math.max(0, Math.min(index, this.entries.length - 1));
    const entry = this.entries[next];
    if (entry === undefined || next === this.selectedIndex) return;

    this.selectedIndex = next;
    this.selectedId = entry.id;
    this.onMove?.(entry.id);
  }

  private resolveSelection(): void {
    const found = this.selectedId === null ? -1 : this.entries.findIndex((entry) => entry.id === this.selectedId);
    const last = Math.max(0, this.entries.length - 1);
    this.selectedIndex = found === -1 ? Math.min(this.selectedIndex, last) : found;
    this.selectedId = this.entries[this.selectedIndex]?.id ?? null;
  }

  private renderEntry(index: number, width: number): string {
    const entry = this.entries[index];
    if (entry === undefined) return '';

    const selected = index === this.selectedIndex;
    const marker = selected ? cursor(CURSOR) : GUTTER;
    const suffix = entry.kind === 'make' ? `${MAKE_FILE_SEPARATOR}${entry.file}` : '';
    const room = Math.max(1, width - GUTTER_WIDTH);
    const suffixWidth = visibleWidth(suffix);
    const showSuffix = suffixWidth > 0 && suffixWidth < room;
    const name = truncateToWidth(entry.label, showSuffix ? room - suffixWidth : room, ELLIPSIS);
    const body = `${marker}${text(name)}${showSuffix ? meta(suffix) : ''}`;
    if (!selected) return body;

    return selectedRow(`${body}${' '.repeat(Math.max(0, width - visibleWidth(body)))}`);
  }
}
