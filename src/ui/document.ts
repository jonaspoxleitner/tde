import { sliceByColumn, truncateToWidth, visibleWidth, type Component } from '@earendil-works/pi-tui';

import { addition, deletion, hunk, meta, text, type Paint } from '../theme.ts';

export const MAX_LINES = 20_000;

const GAP_LABEL = '…';
const ELLIPSIS = '…';
const RULE = '─';
const TAB_WIDTH = 4;
const MAX_WRAP_ROWS = 3;
const WIDE_GUTTER = 5;
const NARROW_GUTTER = 4;
const NARROW_PANE = 60;
const GUTTERLESS_PANE = 30;

const BINARY_LABEL = 'binary file (skipped)';
const BINARY_LINE = /^Binary files .* differ$/;
const HUNK_HEADER = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

export type Marker = ' ' | '+' | '-';

export type ContentRow = { kind: 'content'; marker: Marker | null; number: number; text: string };

export type DocumentRow =
  { kind: 'meta'; text: string } | { kind: 'hunk'; text: string } | { kind: 'gap' } | ContentRow;

export type ParsedDocument = {
  rows: DocumentRow[];
  truncated: boolean;
};

export type RenderOptions = {
  emptyLabel: string;
  truncated?: string;
};

export type DocumentLabels = {
  emptyLabel: string;
  truncatedLabel: string;
};

function splitLines(text: string): string[] {
  const lines = text.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();

  return lines;
}

function isBinary(line: string): boolean {
  return line === 'GIT binary patch' || BINARY_LINE.test(line);
}

function isBody(line: string): boolean {
  return line.startsWith(' ') || line.startsWith('+') || line.startsWith('-');
}

export function parseDiff(text: string): ParsedDocument {
  const lines = splitLines(text);
  const rows: DocumentRow[] = [];
  let oldLine = 0;
  let newLine = 0;
  let inHunk = false;
  let hunks = 0;

  for (const line of lines.slice(0, MAX_LINES)) {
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
      const content = line.slice(1);
      const number = marker === '+' ? newLine++ : oldLine++;
      if (marker === ' ') newLine += 1;

      rows.push({ kind: 'content', marker, number, text: content });
      continue;
    }

    inHunk = false;
    rows.push({ kind: 'meta', text: line });
  }

  return { rows, truncated: lines.length > MAX_LINES };
}

export function parseText(content: string): ParsedDocument {
  const lines = splitLines(content);
  const rows = lines
    .slice(0, MAX_LINES)
    .map((line, index): DocumentRow => ({ kind: 'content', marker: null, number: index + 1, text: line }));

  return { rows, truncated: lines.length > MAX_LINES };
}

export function gutterWidth(width: number): number {
  if (width < GUTTERLESS_PANE) return 0;
  return width < NARROW_PANE ? NARROW_GUTTER : WIDE_GUTTER;
}

export function expandTabs(content: string): string {
  if (!content.includes('\t')) return content;

  let expanded = '';
  let column = 0;

  for (const char of content) {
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

export function wrapToWidth(content: string, width: number): string[] {
  const limit = Math.max(1, width);
  const total = visibleWidth(content);
  if (total <= limit) return [content];

  const rows: string[] = [];
  for (let column = 0; column < total; column += limit) {
    rows.push(sliceByColumn(content, column, limit));
  }

  return rows;
}

function paintOf(marker: Marker | null): Paint {
  if (marker === '+') return addition;
  if (marker === '-') return deletion;
  if (marker === null) return text;
  return meta;
}

function contentLines(row: ContentRow, gutter: number, contentWidth: number, blankPrefix: string): string[] {
  const paint = paintOf(row.marker);
  const markerPad = row.marker === null ? '' : ' ';
  const textWidth = Math.max(1, contentWidth - markerPad.length);
  const wrapped = wrapToWidth(expandTabs(row.text), textWidth);
  const shown = wrapped.slice(0, MAX_WRAP_ROWS);

  if (wrapped.length > MAX_WRAP_ROWS) {
    const last = shown.length - 1;
    shown[last] = `${truncateToWidth(shown[last], Math.max(0, textWidth - 1), '')}${ELLIPSIS}`;
  }

  const number = gutter === 0 ? '' : `${meta(String(row.number).padStart(gutter))} `;

  return shown.map((chunk, index) => {
    if (index === 0) return `${number}${paint(`${row.marker ?? ''}${chunk}`)}`;
    return `${blankPrefix}${markerPad}${paint(chunk)}`;
  });
}

export type IndexedRender = {
  lines: readonly string[];
  sourceLineAt: (row: number) => number | null;
};

export function renderRowsIndexed(rows: readonly DocumentRow[], width: number, options: RenderOptions): IndexedRender {
  if (rows.length === 0) {
    return { lines: [truncateToWidth(meta(options.emptyLabel), width, ELLIPSIS)], sourceLineAt: () => null };
  }

  const gutter = gutterWidth(width);
  const blankPrefix = gutter === 0 ? '' : `${' '.repeat(gutter)} `;
  const contentWidth = Math.max(1, width - visibleWidth(blankPrefix));
  const lines: string[] = [];
  const sourceLines: (number | null)[] = [];

  const push = (line: string, sourceLine: number | null): void => {
    lines.push(line);
    sourceLines.push(sourceLine);
  };

  for (const row of rows) {
    if (row.kind === 'meta') {
      for (const chunk of wrapToWidth(row.text, width)) push(meta(chunk), null);
      continue;
    }

    if (row.kind === 'hunk') {
      push(meta(RULE.repeat(Math.max(1, width))), null);
      push(truncateToWidth(hunk(row.text), width, ELLIPSIS), null);
      continue;
    }

    if (row.kind === 'gap') {
      push(`${blankPrefix}${meta(GAP_LABEL)}`, null);
      continue;
    }

    // A deletion row is numbered from the old side, which has no line in the file the editor opens.
    const sourceLine = row.marker === '-' ? null : row.number;
    for (const line of contentLines(row, gutter, contentWidth, blankPrefix)) push(line, sourceLine);
  }

  if (options.truncated !== undefined) push(truncateToWidth(meta(options.truncated), width, ELLIPSIS), null);

  return {
    lines,
    sourceLineAt: (row: number): number | null => {
      if (!Number.isInteger(row) || row < 0 || row >= sourceLines.length) return null;

      return sourceLines[row] ?? null;
    },
  };
}

export function renderRows(rows: readonly DocumentRow[], width: number, options: RenderOptions): readonly string[] {
  return renderRowsIndexed(rows, width, options).lines;
}

export class DocumentView implements Component {
  private readonly readText: () => string;
  private readonly parse: (text: string) => ParsedDocument;
  private readonly labels: DocumentLabels;
  private cachedText: string | null = null;
  private cached: ParsedDocument = { rows: [], truncated: false };
  private sourceLineAt: ((row: number) => number | null) | null = null;

  constructor(readText: () => string, parse: (text: string) => ParsedDocument, labels: DocumentLabels) {
    this.readText = readText;
    this.parse = parse;
    this.labels = labels;
  }

  invalidate(): void {
    this.cachedText = null;
  }

  lineAt(row: number): number | null {
    return this.sourceLineAt?.(row) ?? null;
  }

  render(width: number): readonly string[] {
    const parsed = this.parsed(this.readText());
    const indexed = renderRowsIndexed(parsed.rows, width, {
      emptyLabel: this.labels.emptyLabel,
      truncated: parsed.truncated ? this.labels.truncatedLabel : undefined,
    });
    this.sourceLineAt = indexed.sourceLineAt;

    return indexed.lines;
  }

  private parsed(text: string): ParsedDocument {
    if (this.cachedText !== text) {
      this.cachedText = text;
      this.cached = this.parse(text);
    }

    return this.cached;
  }
}
