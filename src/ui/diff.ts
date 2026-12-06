import {
  getKeybindings,
  matchesKey,
  ScrollView,
  sliceByColumn,
  truncateToWidth,
  visibleWidth,
  type Component,
} from '@earendil-works/pi-tui';

import { addition, deletion, error, hunk, meta } from '../theme.ts';

export const MAX_DIFF_LINES = 20_000;

const NO_DIFF_LABEL = 'no diff';
const TRUNCATED_LABEL = '… diff truncated';
const BINARY_LABEL = 'binary file (skipped)';
const GAP_LABEL = '…';
const ELLIPSIS = '…';
const RULE = '─';
const TAB_WIDTH = 4;
const MAX_WRAP_ROWS = 3;
const WIDE_GUTTER = 5;
const NARROW_GUTTER = 4;
const NARROW_PANE = 60;
const GUTTERLESS_PANE = 30;

const BINARY_LINE = /^Binary files .* differ$/;
const HUNK_HEADER = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

type Marker = ' ' | '+' | '-';

type DiffRow =
  | { kind: 'meta'; text: string }
  | { kind: 'hunk'; text: string }
  | { kind: 'gap' }
  | { kind: 'content'; marker: Marker; number: number; text: string };

type ParsedDiff = {
  rows: DiffRow[];
  truncated: boolean;
};

function isBinary(line: string): boolean {
  return line === 'GIT binary patch' || BINARY_LINE.test(line);
}

function isBody(line: string): boolean {
  return line.startsWith(' ') || line.startsWith('+') || line.startsWith('-');
}

function parseDiff(text: string): ParsedDiff {
  const lines = text.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();

  const rows: DiffRow[] = [];
  let oldLine = 0;
  let newLine = 0;
  let inHunk = false;
  let hunks = 0;

  for (const line of lines.slice(0, MAX_DIFF_LINES)) {
    if (isBinary(line)) {
      inHunk = false;
      rows.push({ kind: 'meta', text: BINARY_LABEL });
      continue;
    }

    const header = HUNK_HEADER.exec(line);
    if (header !== null) {
      if (hunks > 0) rows.push({ kind: 'gap' });

      hunks += 1;
      oldLine = Number(header[1]);
      newLine = Number(header[2]);
      inHunk = true;
      rows.push({ kind: 'hunk', text: line });
      continue;
    }

    if (inHunk && line.startsWith('\\')) {
      rows.push({ kind: 'meta', text: line });
      continue;
    }

    if (inHunk && isBody(line)) {
      const marker = line.charAt(0) as Marker;
      const text = line.slice(1);
      const number = marker === '+' ? newLine++ : oldLine++;
      if (marker === ' ') newLine += 1;

      rows.push({ kind: 'content', marker, number, text });
      continue;
    }

    inHunk = false;
    rows.push({ kind: 'meta', text: line });
  }

  return { rows, truncated: lines.length > MAX_DIFF_LINES };
}

function gutterWidth(width: number): number {
  if (width < GUTTERLESS_PANE) return 0;
  return width < NARROW_PANE ? NARROW_GUTTER : WIDE_GUTTER;
}

function expandTabs(text: string): string {
  if (!text.includes('\t')) return text;

  let expanded = '';
  let column = 0;

  for (const char of text) {
    if (char === '\t') {
      const spaces = TAB_WIDTH - (column % TAB_WIDTH);
      expanded += ' '.repeat(spaces);
      column += spaces;
      continue;
    }

    expanded += char;
    column += (char.codePointAt(0) ?? 0) > 0x7e ? visibleWidth(char) : 1;
  }

  return expanded;
}

function wrapToWidth(text: string, width: number): string[] {
  const limit = Math.max(1, width);
  const total = visibleWidth(text);
  if (total <= limit) return [text];

  const rows: string[] = [];
  for (let column = 0; column < total; column += limit) {
    rows.push(sliceByColumn(text, column, limit));
  }

  return rows;
}

function paintOf(marker: Marker): (text: string) => string {
  if (marker === '+') return addition;
  if (marker === '-') return deletion;
  return meta;
}

export class DiffDoc implements Component {
  private readonly readText: () => string;
  private cachedText: string | null = null;
  private cached: ParsedDiff = { rows: [], truncated: false };

  constructor(readText: () => string) {
    this.readText = readText;
  }

  invalidate(): void {
    this.cachedText = null;
  }

  render(width: number): readonly string[] {
    const text = this.readText();
    if (text === '') return [truncateToWidth(meta(NO_DIFF_LABEL), width, ELLIPSIS)];

    const parsed = this.parsed(text);
    const gutter = gutterWidth(width);
    const blankNumber = gutter === 0 ? '' : `${' '.repeat(gutter)} `;
    const contentWidth = Math.max(1, width - visibleWidth(blankNumber));
    const lines: string[] = [];

    for (const row of parsed.rows) {
      if (row.kind === 'meta') {
        for (const chunk of wrapToWidth(row.text, width)) lines.push(meta(chunk));
        continue;
      }

      if (row.kind === 'hunk') {
        lines.push(meta(RULE.repeat(Math.max(1, width))));
        lines.push(truncateToWidth(hunk(row.text), width, ELLIPSIS));
        continue;
      }

      if (row.kind === 'gap') {
        lines.push(`${blankNumber}${meta(GAP_LABEL)}`);
        continue;
      }

      const paint = paintOf(row.marker);
      const textWidth = Math.max(1, contentWidth - 1);
      const wrapped = wrapToWidth(expandTabs(row.text), textWidth);
      const shown = wrapped.slice(0, MAX_WRAP_ROWS);

      if (wrapped.length > MAX_WRAP_ROWS) {
        const last = shown.length - 1;
        shown[last] = `${truncateToWidth(shown[last], Math.max(0, textWidth - 1), '')}${ELLIPSIS}`;
      }

      const number = gutter === 0 ? '' : `${meta(String(row.number).padStart(gutter))} `;
      shown.forEach((chunk, index) => {
        if (index === 0) {
          lines.push(`${number}${paint(`${row.marker}${chunk}`)}`);
          return;
        }

        lines.push(`${blankNumber} ${paint(chunk)}`);
      });
    }

    if (parsed.truncated) lines.push(truncateToWidth(meta(TRUNCATED_LABEL), width, ELLIPSIS));

    return lines;
  }

  private parsed(text: string): ParsedDiff {
    if (this.cachedText !== text) {
      this.cachedText = text;
      this.cached = parseDiff(text);
    }

    return this.cached;
  }
}

export type DiffPaneOptions = {
  load: (path: string) => Promise<string>;
  onUpdate?: () => void;
};

export class DiffPane implements Component {
  readonly capturesViewportInput = true;
  readonly view: ScrollView;
  loading = false;
  error = '';
  text = '';

  private readonly load: (path: string) => Promise<string>;
  private readonly onUpdate?: () => void;
  private readonly document = new DiffDoc(() => this.text);
  private requestSeq = 0;
  private path: string | null = null;

  constructor(options: DiffPaneOptions) {
    this.load = options.load;
    this.onUpdate = options.onUpdate;
    this.view = new ScrollView(this, { scrollbar: 'auto', follow: 'none' });
  }

  get currentPath(): string | null {
    return this.path;
  }

  open(path: string): void {
    this.path = path;
    this.text = '';
    this.error = '';
    this.view.scrollToStart();
    void this.reload();
  }

  async reload(): Promise<void> {
    const path = this.path;
    if (path === null) return;

    const seq = (this.requestSeq += 1);
    this.loading = true;
    this.error = '';
    this.onUpdate?.();

    try {
      const text = await this.load(path);
      if (seq !== this.requestSeq) return;

      this.text = text;
    } catch (error) {
      if (seq !== this.requestSeq) return;

      this.error = error instanceof Error ? error.message : String(error);
    } finally {
      if (seq === this.requestSeq) {
        this.loading = false;
        this.onUpdate?.();
      }
    }
  }

  invalidate(): void {
    this.document.invalidate();
  }

  render(width: number): readonly string[] {
    if (this.loading) return [truncateToWidth(meta('loading diff…'), width, ELLIPSIS)];
    if (this.error !== '') return [truncateToWidth(error(this.error), width, ELLIPSIS)];

    return this.document.render(width);
  }

  handleInput(data: string): void {
    if (matchesKey(data, 'down') || matchesKey(data, 'j')) {
      this.view.scrollBy(1);
      return;
    }

    if (matchesKey(data, 'up') || matchesKey(data, 'k')) {
      this.view.scrollBy(-1);
      return;
    }

    const keybindings = getKeybindings();
    const viewportHeight = this.view.viewportHeight;

    if (keybindings.matches(data, 'tui.altScreen.pageDown')) {
      this.view.scrollBy(Math.max(1, viewportHeight - 1));
      return;
    }

    if (keybindings.matches(data, 'tui.altScreen.pageUp')) {
      this.view.scrollBy(-Math.max(1, viewportHeight - 1));
      return;
    }

    if (keybindings.matches(data, 'tui.altScreen.halfPageDown')) {
      this.view.scrollBy(Math.max(1, Math.floor(viewportHeight / 2)));
      return;
    }

    if (keybindings.matches(data, 'tui.altScreen.halfPageUp')) {
      this.view.scrollBy(-Math.max(1, Math.floor(viewportHeight / 2)));
      return;
    }

    if (keybindings.matches(data, 'tui.altScreen.top')) {
      this.view.scrollToStart();
      return;
    }

    if (keybindings.matches(data, 'tui.altScreen.bottom')) {
      this.view.scrollToEnd();
    }
  }
}
