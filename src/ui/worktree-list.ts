import {
  getKeybindings,
  matchesKey,
  truncateToWidth,
  visibleWidth,
  type Component,
  type TuiMouseEvent,
  type TuiMouseEventResult,
} from '@earendil-works/pi-tui';

import type { Worktree } from '../worktrees.ts';
import { cursor, label, meta, selectedRow, text, type Paint } from '../theme.ts';
import { wheelScroll } from './wheel.ts';

const CURSOR = '→ ';
const GUTTER = '  ';
const SEPARATOR = '  ';
const FLAG_SEPARATOR = ' · ';
const ELLIPSIS = '…';
const EMPTY_LABEL = 'no worktrees found · press r to refresh';
const DETACHED_LABEL = 'detached';
const BRANCH_MAX_WIDTH = 24;
const SHA_LENGTH = 7;

type Segment = { plain: string; paint: Paint };

const PLAIN: Paint = (value) => value;

function branchLabel(worktree: Worktree): string {
  return worktree.branch ?? DETACHED_LABEL;
}

function flagsOf(worktree: Worktree): string[] {
  const flags: string[] = [];

  if (worktree.main) flags.push('main');
  if (worktree.locked !== null) flags.push('locked');
  if (worktree.prunable !== null) flags.push('prunable');
  if (worktree.bare) flags.push('bare');

  return flags;
}

function branchColumn(worktrees: readonly Worktree[]): number {
  const widths = worktrees.map((worktree) => visibleWidth(branchLabel(worktree)));

  return Math.min(BRANCH_MAX_WIDTH, Math.max(0, ...widths));
}

// Painted segments are truncated before painting, so the remaining room is measurable on the plain text.
function fit(segments: readonly Segment[], width: number): string {
  let line = '';
  let remaining = width;

  for (const segment of segments) {
    if (remaining <= 0) break;

    const segmentWidth = visibleWidth(segment.plain);
    if (segmentWidth > remaining) {
      line += segment.paint(truncateToWidth(segment.plain, remaining, ELLIPSIS));
      break;
    }

    line += segment.paint(segment.plain);
    remaining -= segmentWidth;
  }

  return line;
}

export type WorktreeListOptions = {
  visibleRows: () => number;
  onMove?: (index: number) => void;
  onNew?: () => void;
};

export class WorktreeList implements Component {
  readonly capturesViewportInput = true;
  onMove?: (index: number) => void;
  onNew?: () => void;

  private readonly visibleRows: () => number;
  private worktrees: readonly Worktree[] = [];
  private selection = 0;
  private column = 0;

  constructor(options: WorktreeListOptions) {
    this.visibleRows = options.visibleRows;
    this.onMove = options.onMove;
    this.onNew = options.onNew;
  }

  get maxVisible(): number {
    return Math.max(1, Math.floor(this.visibleRows()));
  }

  get startIndex(): number {
    const maxVisible = this.maxVisible;

    return Math.max(0, Math.min(this.selection - Math.floor(maxVisible / 2), this.worktrees.length - maxVisible));
  }

  getVisibleRange(): { startIndex: number; endIndex: number } {
    const startIndex = this.startIndex;

    return { startIndex, endIndex: Math.min(startIndex + this.maxVisible, this.worktrees.length) };
  }

  setWorktrees(worktrees: readonly Worktree[], selected: number): void {
    this.worktrees = worktrees;
    this.column = branchColumn(worktrees);
    this.selection = worktrees.length === 0 ? 0 : Math.max(0, Math.min(selected, worktrees.length - 1));
  }

  getSelected(): Worktree | null {
    return this.worktrees[this.selection] ?? null;
  }

  getSelectedIndex(): number {
    return this.selection;
  }

  invalidate(): void {}

  render(width: number): readonly string[] {
    if (this.worktrees.length === 0) return [truncateToWidth(` ${meta(EMPTY_LABEL)}`, width, ELLIPSIS)];

    const { startIndex, endIndex } = this.getVisibleRange();
    const lines: string[] = [];

    for (let index = startIndex; index < endIndex; index += 1) lines.push(this.renderRow(index, width));

    return lines;
  }

  handleInput(data: string): void {
    if (matchesKey(data, 'up') || matchesKey(data, 'k')) {
      this.moveTo(this.selection - 1);
      return;
    }

    if (matchesKey(data, 'down') || matchesKey(data, 'j')) {
      this.moveTo(this.selection + 1);
      return;
    }

    if (matchesKey(data, 'home')) {
      this.moveTo(0);
      return;
    }

    if (matchesKey(data, 'end')) {
      this.moveTo(this.worktrees.length - 1);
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
      this.moveTo(this.worktrees.length - 1);
      return;
    }

    if (matchesKey(data, 'n')) this.onNew?.();
  }

  handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    if (event.type === 'wheel') {
      const scroll = wheelScroll(event);
      if (scroll === null) return undefined;

      const before = this.selection;
      this.moveTo(this.selection + scroll.direction * scroll.lines);

      return { handled: true, render: this.selection !== before };
    }

    if (event.type !== 'click') return undefined;

    const index = this.startIndex + event.y;
    if (this.worktrees[index] === undefined) return undefined;

    this.moveTo(index);
    return { handled: true, focus: true };
  }

  private moveTo(index: number): void {
    if (this.worktrees.length === 0) return;

    const next = Math.max(0, Math.min(index, this.worktrees.length - 1));
    if (next === this.selection) return;

    this.selection = next;
    this.onMove?.(next);
  }

  private renderRow(index: number, width: number): string {
    const worktree = this.worktrees[index];
    if (worktree === undefined) return '';

    const selected = index === this.selection;
    const branch = truncateToWidth(branchLabel(worktree), this.column, ELLIPSIS).padEnd(this.column);
    const tail = [worktree.head.slice(0, SHA_LENGTH), ...flagsOf(worktree)]
      .filter((part) => part !== '')
      .join(FLAG_SEPARATOR);
    const segments: Segment[] = [
      { plain: selected ? CURSOR : GUTTER, paint: selected ? cursor : PLAIN },
      { plain: branch, paint: text },
    ];
    if (tail !== '') segments.push({ plain: SEPARATOR, paint: PLAIN }, { plain: tail, paint: meta });
    segments.push({ plain: SEPARATOR, paint: PLAIN }, { plain: worktree.path, paint: label });

    const body = fit(segments, width);
    if (!selected) return body;

    return selectedRow(`${body}${' '.repeat(Math.max(0, width - visibleWidth(body)))}`);
  }
}
