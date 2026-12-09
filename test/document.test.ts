import assert from 'node:assert/strict';
import test from 'node:test';

import { visibleWidth } from '@earendil-works/pi-tui';

import { DiffDoc } from '../src/ui/diff.ts';
import { MAX_LINES, parseText } from '../src/ui/document.ts';
import { FileDocument } from '../src/ui/file-document.ts';
import { renderLines } from './helpers/render.ts';

function fits(lines: readonly string[], width: number): void {
  for (const line of lines) {
    assert.ok(visibleWidth(line) <= width, `width ${width}: "${line}" is ${visibleWidth(line)} wide`);
  }
}

test('numbers text lines from one without diff markers', () => {
  const lines = renderLines(new FileDocument(() => 'alpha\nbeta\n'), 80);

  assert.deepEqual(lines, ['    1 alpha', '    2 beta']);
});

test('parses text rows without markers, numbered from one', () => {
  assert.deepEqual(parseText('a\nb\n'), {
    rows: [
      { kind: 'content', marker: null, number: 1, text: 'a' },
      { kind: 'content', marker: null, number: 2, text: 'b' },
    ],
    truncated: false,
  });
});

test('wraps a long text line to three rows and ends the last with an ellipsis', () => {
  const lines = renderLines(new FileDocument(() => `${'x'.repeat(200)}\n`), 40);

  assert.equal(lines.length, 3);
  assert.equal(lines[0], `   1 ${'x'.repeat(35)}`);
  assert.ok(lines[2].endsWith('…'), lines[2]);
});

test('expands tabs to four-column stops before measuring the width', () => {
  const lines = renderLines(new FileDocument(() => 'a\tb\n'), 80);

  assert.deepEqual(lines, ['    1 a   b']);
  assert.ok(!lines[0].includes('\t'));
});

test('hides the gutter below 30 columns and narrows it below 60', () => {
  const document = new FileDocument(() => 'x\n');

  assert.deepEqual(renderLines(document, 29), ['x']);
  assert.deepEqual(renderLines(document, 30), ['   1 x']);
  assert.deepEqual(renderLines(document, 60), ['    1 x']);
});

test('renders an empty file placeholder', () => {
  assert.deepEqual(renderLines(new FileDocument(() => ''), 40), ['empty file']);
});

test('appends a truncation note when the file exceeds the line cap', () => {
  const content = Array.from({ length: MAX_LINES + 5 }, (_, index) => `line ${index}`).join('\n');
  const lines = renderLines(new FileDocument(() => content), 80);

  assert.equal(lines.length, MAX_LINES + 1);
  assert.equal(lines.at(-1), '… file truncated');
});

test('maps every rendered row of a plain file back to its source line', () => {
  const document = new FileDocument(() => 'alpha\nbeta\ngamma\n');

  renderLines(document, 40);

  assert.deepEqual(
    [0, 1, 2, 3].map((row) => document.lineAt(row)),
    [1, 2, 3, null],
  );
});

test('maps wrapped rows and the ellipsis row to the line they belong to', () => {
  const document = new FileDocument(() => `${'x'.repeat(200)}\nsecond\n`);

  const lines = renderLines(document, 40);

  assert.equal(lines.length, 4);
  assert.ok(lines[2].endsWith('…'), lines[2]);
  assert.deepEqual(
    [0, 1, 2, 3].map((row) => document.lineAt(row)),
    [1, 1, 1, 2],
  );
});

test('meta, hunk, gap and deletion rows carry no source line', () => {
  const diff = [
    'diff --git a/x b/x',
    '@@ -1 +1 @@',
    '-a',
    '+b',
    '@@ -9 +9 @@',
    '-c',
    '+d',
    '\\ No newline at end of file',
    '',
  ].join('\n');
  const document = new DiffDoc(() => diff);

  renderLines(document, 80);

  assert.deepEqual(
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((row) => document.lineAt(row)),
    [null, null, null, null, 1, null, null, null, null, 9, null],
  );
});

test('the truncation note carries no source line', () => {
  const content = Array.from({ length: MAX_LINES + 5 }, (_, index) => `line ${index}`).join('\n');
  const document = new FileDocument(() => content);

  renderLines(document, 80);

  assert.equal(document.lineAt(MAX_LINES - 1), MAX_LINES);
  assert.equal(document.lineAt(MAX_LINES), null);
});

test('reports no source line before the first render', () => {
  assert.equal(new FileDocument(() => 'alpha\n').lineAt(0), null);
});

test('every rendered row fits the pane width at 20, 30, 40, 80 and 120 columns in both modes', () => {
  const file = [`\t${'y'.repeat(300)}`, `a-very-long-line-that-keeps-going ${'z'.repeat(300)}`].join('\n');
  const diff = [
    'diff --git a/a-very-long-path-that-keeps-going.txt b/a-very-long-path-that-keeps-going.txt',
    '@@ -1,2 +1,2 @@ a function name that keeps going',
    `-${'y'.repeat(300)}`,
    `+${'x'.repeat(300)}`,
  ].join('\n');

  for (const width of [20, 30, 40, 80, 120]) {
    fits(renderLines(new FileDocument(() => file), width), width);
    fits(renderLines(new DiffDoc(() => diff), width), width);
  }
});
