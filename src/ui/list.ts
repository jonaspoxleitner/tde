import {
  getKeybindings,
  matchesKey,
  truncateToWidth,
  visibleWidth,
  type Component,
  type TuiMouseEvent,
  type TuiMouseEventResult,
} from '@earendil-works/pi-tui';

import { indexHasChanges, type StatusEntry } from '../git.ts';
import { cursor, label, meta, selectedRow, stagedGlyph, statusStyle, success, unstagedGlyph } from '../theme.ts';
import { wheelScroll } from './wheel.ts';

export type FileListOptions = {
  visibleRows: () => number;
  onOpen?: (path: string) => void;
  onToggle?: (path: string) => void;
  onStageAll?: () => void;
  onUnstageAll?: () => void;
  onMove?: (index: number) => void;
};

type Row = { kind: 'heading'; label: string } | { kind: 'file'; index: number };

const UNTRACKED_HEADING = 'untracked';
const EMPTY_LABEL = '✓ nothing to commit';
const QUIT_LABEL = 'q quit';
const GUTTER_WIDTH = 2;
const CHECKBOX_WIDTH = 2;
const CODE_WIDTH = 2;
const PREFIX_WIDTH = GUTTER_WIDTH + CHECKBOX_WIDTH + CODE_WIDTH;
const STATUS_WORD_MIN_WIDTH = 50;
const STATUS_WORD_GAP = 2;

const STATUS_WORDS: Record<string, string> = {
  M: 'modified',
  A: 'new file',
  D: 'deleted',
  R: 'renamed',
  C: 'copied',
  U: 'conflict',
};

function statusCode(entry: StatusEntry): string {
  if (entry.untracked) return '?';
  if (entry.worktree !== '.') return entry.worktree;
  return entry.index;
}

function statusWord(entry: StatusEntry): string {
  if (entry.untracked) return 'untracked';

  return STATUS_WORDS[statusCode(entry)] ?? '';
}

function styleCode(code: string): (text: string) => string {
  return statusStyle[code] ?? label;
}

function buildRows(files: readonly StatusEntry[]): Row[] {
  const rows: Row[] = [];
  const untrackedCount = files.filter((entry) => entry.untracked).length;
  let inUntrackedGroup = false;

  files.forEach((entry, index) => {
    if (entry.untracked && !inUntrackedGroup) {
      rows.push({ kind: 'heading', label: `${UNTRACKED_HEADING} (${untrackedCount})` });
    }

    inUntrackedGroup = entry.untracked;
    rows.push({ kind: 'file', index });
  });

  return rows;
}

export class FileList implements Component {
  readonly capturesViewportInput = true;
  onOpen?: (path: string) => void;
  onToggle?: (path: string) => void;
  onStageAll?: () => void;
  onUnstageAll?: () => void;
  onMove?: (index: number) => void;

  private readonly visibleRows: () => number;
  private files: readonly StatusEntry[] = [];
  private staged: ReadonlySet<string> = new Set();
  private rows: Row[] = [];
  private selectedIndex = 0;

  constructor(options: FileListOptions) {
    this.visibleRows = options.visibleRows;
    this.onOpen = options.onOpen;
    this.onToggle = options.onToggle;
    this.onStageAll = options.onStageAll;
    this.onUnstageAll = options.onUnstageAll;
    this.onMove = options.onMove;
  }

  get maxVisible(): number {
    return Math.max(1, Math.floor(this.visibleRows()));
  }

  get selectedRow(): number {
    const row = this.rows.findIndex((candidate) => candidate.kind === 'file' && candidate.index === this.selectedIndex);
    return row === -1 ? 0 : row;
  }

  setFiles(files: readonly StatusEntry[], staged: ReadonlySet<string>, selected: number): void {
    this.files = files;
    this.staged = staged;
    this.rows = buildRows(files);
    this.selectedIndex = files.length === 0 ? 0 : Math.max(0, Math.min(selected, files.length - 1));
  }

  setSelected(index: number): void {
    if (this.files.length === 0) return;

    const next = Math.max(0, Math.min(index, this.files.length - 1));
    if (next === this.selectedIndex) return;

    this.selectedIndex = next;
    this.onMove?.(next);
  }

  getSelectedIndex(): number {
    return this.selectedIndex;
  }

  getSelectedFile(): StatusEntry | null {
    return this.files[this.selectedIndex] ?? null;
  }

  get startIndex(): number {
    const maxVisible = this.maxVisible;
    return Math.max(0, Math.min(this.selectedRow - Math.floor(maxVisible / 2), this.rows.length - maxVisible));
  }

  getVisibleRange(): { startIndex: number; endIndex: number } {
    const startIndex = this.startIndex;
    return { startIndex, endIndex: Math.min(startIndex + this.maxVisible, this.rows.length) };
  }

  invalidate(): void {}

  render(width: number): readonly string[] {
    if (this.rows.length === 0) {
      return [
        truncateToWidth(` ${success(EMPTY_LABEL)}`, width, '…'),
        truncateToWidth(` ${meta(QUIT_LABEL)}`, width, '…'),
      ];
    }

    const { startIndex, endIndex } = this.getVisibleRange();
    const lines: string[] = [];

    for (let row = startIndex; row < endIndex; row += 1) {
      const entry = this.rows[row];
      if (entry.kind === 'heading') {
        lines.push(truncateToWidth(` ${meta(entry.label)}`, width, '…'));
        continue;
      }

      lines.push(this.renderFile(entry.index, width));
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
      this.setSelected(0);
      return;
    }

    if (matchesKey(data, 'end')) {
      this.setSelected(this.files.length - 1);
      return;
    }

    const keybindings = getKeybindings();
    const page = Math.max(1, this.maxVisible - 1);

    if (keybindings.matches(data, 'tui.altScreen.pageDown')) {
      this.setSelected(this.selectedIndex + page);
      return;
    }

    if (keybindings.matches(data, 'tui.altScreen.pageUp')) {
      this.setSelected(this.selectedIndex - page);
      return;
    }

    if (keybindings.matches(data, 'tui.altScreen.top')) {
      this.setSelected(0);
      return;
    }

    if (keybindings.matches(data, 'tui.altScreen.bottom')) {
      this.setSelected(this.files.length - 1);
      return;
    }

    if (matchesKey(data, 'space')) {
      const file = this.getSelectedFile();
      if (file !== null) this.onToggle?.(file.path);
      return;
    }

    if (matchesKey(data, 'a')) {
      this.onStageAll?.();
      return;
    }

    if (matchesKey(data, 'shift+a')) {
      this.onUnstageAll?.();
      return;
    }

    if (matchesKey(data, 'enter')) {
      const file = this.getSelectedFile();
      if (file !== null) this.onOpen?.(file.path);
    }
  }

  handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    if (event.type === 'wheel') {
      const scroll = wheelScroll(event);
      if (scroll === null) return undefined;

      return { handled: true, render: this.moveLines(scroll.lines, scroll.direction) };
    }

    if (event.type !== 'click') return undefined;

    const target = this.rows[this.startIndex + event.y];
    if (target === undefined || target.kind !== 'file') return undefined;

    this.setSelected(target.index);
    const file = this.files[target.index];
    if (file === undefined) return undefined;

    if (event.x >= GUTTER_WIDTH && event.x < GUTTER_WIDTH + CHECKBOX_WIDTH) {
      this.onToggle?.(file.path);
    } else {
      this.onOpen?.(file.path);
    }

    return { handled: true, focus: true };
  }

  private renderFile(index: number, width: number): string {
    const file = this.files[index];
    if (file === undefined) return '';

    const selected = index === this.selectedIndex;
    const marker = selected ? cursor('→ ') : '  ';
    const glyph = indexHasChanges(file) ? stagedGlyph() : unstagedGlyph();
    const code = statusCode(file);
    const word = statusWord(file);
    const showWord = width >= STATUS_WORD_MIN_WIDTH && word !== '';
    const wordWidth = showWord ? visibleWidth(word) : 0;
    const gap = showWord ? STATUS_WORD_GAP : 0;
    const pathWidth = Math.max(1, width - PREFIX_WIDTH - wordWidth - gap);
    const path = truncateToWidth(file.path, pathWidth, '…');
    const head = `${marker}${glyph} ${styleCode(code)(code)} ${path}`;
    const tail = showWord ? `${' '.repeat(gap)}${meta(word)}` : '';
    const bodyWidth = showWord ? width - wordWidth - gap : width;
    const padding = ' '.repeat(Math.max(0, bodyWidth - visibleWidth(head)));
    const body = `${head}${padding}${tail}`;

    return selected ? selectedRow(body) : body;
  }

  private moveLines(lines: number, direction: 1 | -1): boolean {
    const start = this.selectedRow;
    let row = start;

    for (let line = 0; line < lines; line += 1) {
      let next = row + direction;
      while (next >= 0 && next < this.rows.length && this.rows[next].kind !== 'file') next += direction;
      if (next < 0 || next >= this.rows.length) break;

      row = next;
    }

    const target = this.rows[row];
    if (row === start || target?.kind !== 'file') return false;

    this.setSelected(target.index);
    return true;
  }

  private moveBy(delta: number): void {
    for (let row = this.selectedRow + delta; row >= 0 && row < this.rows.length; row += delta) {
      const target = this.rows[row];
      if (target.kind !== 'file') continue;

      this.setSelected(target.index);
      return;
    }
  }
}
