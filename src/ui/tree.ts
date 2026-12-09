import {
  getKeybindings,
  matchesKey,
  truncateToWidth,
  visibleWidth,
  type Component,
  type TuiMouseEvent,
  type TuiMouseEventResult,
} from '@earendil-works/pi-tui';

import type { EntryKind, TreeEntry } from '../files.ts';
import { accent, error, meta, selectedRow, text, type Paint } from '../theme.ts';
import { wheelScroll } from './wheel.ts';

const LEADING = ' ';
const INDENT_WIDTH = 2;
const GLYPH_WIDTH = 1;
const NAME_GAP = 1;
const MIN_NAME_WIDTH = 1;
const MIN_CONTENT_WIDTH = GLYPH_WIDTH + NAME_GAP + MIN_NAME_WIDTH;
const ELLIPSIS = '…';
const LOADING_LABEL = 'loading …';
const MORE_LABEL = '… more entries';

const COLLAPSED_GLYPH = '▸';
const EXPANDED_GLYPH = '▾';
const SYMLINK_GLYPH = '↳';
const LEAF_GLYPH = ' ';

type DirectoryState =
  { kind: 'loaded'; entries: readonly TreeEntry[]; truncated: boolean } | { kind: 'error'; message: string };

type SelectableRow =
  | { kind: 'dir'; path: string; name: string; depth: number; expanded: boolean }
  | { kind: 'file'; path: string; name: string; depth: number }
  | { kind: 'symlink'; path: string; name: string; depth: number };

type NoteRow = { kind: 'note'; depth: number; message: string; tone: 'meta' | 'error' };

type TreeRow = SelectableRow | NoteRow;

type RowContent = { glyph: string; name: string; paint: Paint };

export type TreeSelection = { path: string; kind: EntryKind };

export type TreePaneOptions = {
  visibleRows: () => number;
  onOpenFile?: (path: string) => void;
  onToggleDir?: (path: string, expanded: boolean) => void;
  onMove?: (path: string) => void;
};

function isSelectable(row: TreeRow): row is SelectableRow {
  return row.kind !== 'note';
}

function parentPath(path: string): string | null {
  const slash = path.lastIndexOf('/');
  return slash === -1 ? null : path.slice(0, slash);
}

function rowContent(row: TreeRow): RowContent {
  if (row.kind === 'dir') {
    return { glyph: row.expanded ? EXPANDED_GLYPH : COLLAPSED_GLYPH, name: row.name, paint: accent };
  }

  if (row.kind === 'file') return { glyph: LEAF_GLYPH, name: row.name, paint: text };
  if (row.kind === 'symlink') return { glyph: SYMLINK_GLYPH, name: row.name, paint: meta };

  return { glyph: LEAF_GLYPH, name: row.message, paint: row.tone === 'error' ? error : meta };
}

function nearestSelectable(rows: readonly TreeRow[], anchor: number): number {
  if (rows.length === 0) return -1;

  const start = Math.max(0, Math.min(anchor, rows.length - 1));

  for (let offset = 0; offset < rows.length; offset += 1) {
    const after = start + offset;
    if (after < rows.length && isSelectable(rows[after])) return after;

    const before = start - offset;
    if (before >= 0 && isSelectable(rows[before])) return before;
  }

  return -1;
}

function adjacentSelectable(rows: readonly TreeRow[], from: number, direction: 1 | -1): number {
  for (let index = from + direction; index >= 0 && index < rows.length; index += direction) {
    if (isSelectable(rows[index])) return index;
  }

  return -1;
}

export class TreePane implements Component {
  readonly capturesViewportInput = true;
  onOpenFile?: (path: string) => void;
  onToggleDir?: (path: string, expanded: boolean) => void;
  onMove?: (path: string) => void;

  private readonly visibleRows: () => number;
  private readonly children = new Map<string, DirectoryState>();
  private expanded: ReadonlySet<string> = new Set();
  private selectedPath: string | null = null;
  private selectedIndex = 0;
  private cachedRows: TreeRow[] | null = null;

  constructor(options: TreePaneOptions) {
    this.visibleRows = options.visibleRows;
    this.onOpenFile = options.onOpenFile;
    this.onToggleDir = options.onToggleDir;
    this.onMove = options.onMove;
  }

  get maxVisible(): number {
    return Math.max(1, Math.floor(this.visibleRows()));
  }

  get startIndex(): number {
    const rows = this.rows();
    return Math.max(0, Math.min(this.selectedIndex - Math.floor(this.maxVisible / 2), rows.length - this.maxVisible));
  }

  getVisibleRange(): { startIndex: number; endIndex: number } {
    const startIndex = this.startIndex;
    return { startIndex, endIndex: Math.min(startIndex + this.maxVisible, this.rows().length) };
  }

  setChildren(dirPath: string, entries: readonly TreeEntry[], truncated: boolean): void {
    this.children.set(dirPath, { kind: 'loaded', entries, truncated });
    this.cachedRows = null;
  }

  setError(dirPath: string, message: string): void {
    this.children.set(dirPath, { kind: 'error', message });
    this.cachedRows = null;
  }

  setExpanded(expanded: ReadonlySet<string>): void {
    this.expanded = expanded;
    this.cachedRows = null;
  }

  setSelected(path: string | null): void {
    this.selectedPath = path;
    this.resolveSelection();
  }

  getSelectedPath(): string | null {
    this.resolveSelection();
    return this.selectedPath;
  }

  getSelected(): TreeSelection | null {
    const row = this.selectedRow();
    if (row === undefined) return null;

    return { path: row.path, kind: row.kind };
  }

  invalidate(): void {
    this.cachedRows = null;
  }

  render(width: number): readonly string[] {
    this.resolveSelection();
    const rows = this.rows();
    const { startIndex, endIndex } = this.getVisibleRange();
    const lines: string[] = [];

    for (let index = startIndex; index < endIndex; index += 1) {
      lines.push(this.renderRow(rows[index], index === this.selectedIndex, width));
    }

    return lines;
  }

  handleInput(data: string): void {
    if (matchesKey(data, 'down') || matchesKey(data, 'j')) {
      this.movePage(1, 1);
      return;
    }

    if (matchesKey(data, 'up') || matchesKey(data, 'k')) {
      this.movePage(1, -1);
      return;
    }

    if (matchesKey(data, 'home')) {
      this.movePage(Number.MAX_SAFE_INTEGER, -1);
      return;
    }

    if (matchesKey(data, 'end')) {
      this.movePage(Number.MAX_SAFE_INTEGER, 1);
      return;
    }

    const keybindings = getKeybindings();
    const page = Math.max(1, this.maxVisible - 1);
    const halfPage = Math.max(1, Math.floor(this.maxVisible / 2));

    if (keybindings.matches(data, 'tui.altScreen.pageDown')) {
      this.movePage(page, 1);
      return;
    }

    if (keybindings.matches(data, 'tui.altScreen.pageUp')) {
      this.movePage(page, -1);
      return;
    }

    if (keybindings.matches(data, 'tui.altScreen.halfPageDown')) {
      this.movePage(halfPage, 1);
      return;
    }

    if (keybindings.matches(data, 'tui.altScreen.halfPageUp')) {
      this.movePage(halfPage, -1);
      return;
    }

    if (keybindings.matches(data, 'tui.altScreen.top')) {
      this.movePage(Number.MAX_SAFE_INTEGER, -1);
      return;
    }

    if (keybindings.matches(data, 'tui.altScreen.bottom')) {
      this.movePage(Number.MAX_SAFE_INTEGER, 1);
      return;
    }

    if (matchesKey(data, 'right') || matchesKey(data, 'l')) {
      this.expandSelected();
      return;
    }

    if (matchesKey(data, 'left') || matchesKey(data, 'h')) {
      this.collapseSelected();
      return;
    }

    if (matchesKey(data, 'enter')) {
      this.activateSelected();
      return;
    }

    if (matchesKey(data, 'space')) {
      this.toggleSelectedDir();
    }
  }

  handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    if (event.type === 'wheel') {
      const scroll = wheelScroll(event);
      if (scroll === null) return undefined;

      return { handled: true, render: this.movePage(scroll.lines, scroll.direction) };
    }

    if (event.type !== 'click') return undefined;

    const index = this.startIndex + event.y;
    const row = this.rows()[index];
    if (row === undefined || !isSelectable(row)) return undefined;

    this.selectAt(index);

    if (row.kind === 'dir') {
      this.onToggleDir?.(row.path, !this.expanded.has(row.path));
      return { handled: true, focus: true };
    }

    this.onOpenFile?.(row.path);
    return { handled: true };
  }

  private rows(): TreeRow[] {
    if (this.cachedRows !== null) return this.cachedRows;

    const rows: TreeRow[] = [];
    this.appendChildren(rows, '', 0);
    this.cachedRows = rows;
    return rows;
  }

  private appendChildren(rows: TreeRow[], dirPath: string, depth: number): void {
    const state = this.children.get(dirPath);
    if (state === undefined) return;

    if (state.kind === 'error') {
      rows.push({ kind: 'note', depth, message: state.message, tone: 'error' });
      return;
    }

    for (const entry of state.entries) {
      if (entry.kind !== 'dir') {
        rows.push({ kind: entry.kind, path: entry.path, name: entry.name, depth });
        continue;
      }

      const expanded = this.expanded.has(entry.path);
      rows.push({ kind: 'dir', path: entry.path, name: entry.name, depth, expanded });
      if (expanded) this.appendExpanded(rows, entry.path, depth + 1);
    }

    if (state.truncated) rows.push({ kind: 'note', depth, message: MORE_LABEL, tone: 'meta' });
  }

  private appendExpanded(rows: TreeRow[], dirPath: string, depth: number): void {
    if (!this.children.has(dirPath)) {
      rows.push({ kind: 'note', depth, message: LOADING_LABEL, tone: 'meta' });
      return;
    }

    this.appendChildren(rows, dirPath, depth);
  }

  private resolveSelection(): void {
    const rows = this.rows();
    const found =
      this.selectedPath === null ? -1 : rows.findIndex((row) => isSelectable(row) && row.path === this.selectedPath);

    if (found !== -1) {
      this.selectedIndex = found;
      return;
    }

    const index = nearestSelectable(rows, this.selectedIndex);
    const row = index === -1 ? undefined : rows[index];

    this.selectedIndex = index;
    this.selectedPath = row !== undefined && isSelectable(row) ? row.path : null;
  }

  private selectedRow(): SelectableRow | undefined {
    this.resolveSelection();
    const row = this.rows()[this.selectedIndex];
    return row !== undefined && isSelectable(row) ? row : undefined;
  }

  private selectAt(index: number): void {
    const row = this.rows()[index];
    if (row === undefined || !isSelectable(row)) return;

    this.selectedIndex = index;
    this.selectedPath = row.path;
    this.onMove?.(row.path);
  }

  private movePage(steps: number, direction: 1 | -1): boolean {
    const rows = this.rows();
    this.resolveSelection();
    if (this.selectedIndex === -1) return false;

    let index = this.selectedIndex;
    for (let step = 0; step < steps; step += 1) {
      const next = adjacentSelectable(rows, index, direction);
      if (next === -1) break;

      index = next;
    }

    if (index === this.selectedIndex) return false;

    this.selectAt(index);
    return true;
  }

  private expandSelected(): void {
    const row = this.selectedRow();
    if (row === undefined || row.kind !== 'dir' || this.expanded.has(row.path)) return;

    this.onToggleDir?.(row.path, true);
  }

  private collapseSelected(): void {
    const row = this.selectedRow();
    if (row === undefined) return;

    if (row.kind === 'dir' && this.expanded.has(row.path)) {
      this.onToggleDir?.(row.path, false);
      return;
    }

    this.moveToParent(row.path);
  }

  private moveToParent(path: string): void {
    const parent = parentPath(path);
    if (parent === null) return;

    const index = this.rows().findIndex((row) => isSelectable(row) && row.path === parent);
    if (index === -1) return;

    this.selectAt(index);
  }

  private activateSelected(): void {
    const row = this.selectedRow();
    if (row === undefined) return;

    if (row.kind === 'dir') {
      this.onToggleDir?.(row.path, !this.expanded.has(row.path));
      return;
    }

    this.onOpenFile?.(row.path);
  }

  private toggleSelectedDir(): void {
    const row = this.selectedRow();
    if (row === undefined || row.kind !== 'dir') return;

    this.onToggleDir?.(row.path, !this.expanded.has(row.path));
  }

  private renderRow(row: TreeRow, selected: boolean, width: number): string {
    const available = width - LEADING.length;
    if (available < 1) return '';

    const { glyph, name, paint } = rowContent(row);
    const indentWidth = Math.min(row.depth * INDENT_WIDTH, Math.max(0, available - MIN_CONTENT_WIDTH));
    const contentWidth = Math.max(1, available - indentWidth);
    const body = `${LEADING}${' '.repeat(indentWidth)}${truncateToWidth(`${glyph} ${name}`, contentWidth, ELLIPSIS)}`;
    const painted = paint(body);
    if (!selected) return painted;

    return selectedRow(`${painted}${' '.repeat(Math.max(0, width - visibleWidth(body)))}`);
  }
}
