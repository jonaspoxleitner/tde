import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';

import {
  resetCapabilitiesCache,
  setCapabilities,
  visibleWidth,
  type TerminalCapabilities,
} from '@earendil-works/pi-tui';

import type { ImagePair } from '../src/image-diff.ts';
import type { ImageData } from '../src/images.ts';
import { addition, deletion, hunk, meta } from '../src/theme.ts';
import { DiffDoc, DiffPane, MAX_DIFF_LINES } from '../src/ui/diff.ts';
import { BLUE_1X1_PNG, RED_1X1_PNG } from './helpers/images.ts';
import { renderLines } from './helpers/render.ts';

const DIFF = [
  'diff --git a/src/x.ts b/src/x.ts',
  'index 1111111..2222222 100644',
  '--- a/src/x.ts',
  '+++ b/src/x.ts',
  '@@ -1,2 +1,3 @@',
  ' context',
  '-removed',
  '+added',
  '\\ No newline at end of file',
  '',
].join('\n');

const RULE_80 = meta('─'.repeat(80));
const NO_IMAGES: TerminalCapabilities = { images: null, trueColor: false, hyperlinks: false };
const KITTY: TerminalCapabilities = { images: 'kitty', trueColor: true, hyperlinks: false };

const RED: ImageData = {
  base64: RED_1X1_PNG.toString('base64'),
  mimeType: 'image/png',
  widthPx: 1,
  heightPx: 1,
};
const BLUE: ImageData = {
  base64: BLUE_1X1_PNG.toString('base64'),
  mimeType: 'image/png',
  widthPx: 1,
  heightPx: 1,
};
const IMAGE_PAIR: ImagePair = { before: RED, after: BLUE, beforeLabel: 'HEAD', afterLabel: 'index' };

function withCapabilities(t: TestContext, capabilities: TerminalCapabilities): void {
  setCapabilities(capabilities);
  t.after(() => resetCapabilitiesCache());
}

function flush(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

test('renders a numbered gutter, a rule and colored hunk lines', () => {
  const lines = new DiffDoc(() => DIFF).render(80);

  assert.equal(lines[0], meta('diff --git a/src/x.ts b/src/x.ts'));
  assert.equal(lines[1], meta('index 1111111..2222222 100644'));
  assert.equal(lines[2], meta('--- a/src/x.ts'));
  assert.equal(lines[3], meta('+++ b/src/x.ts'));
  assert.equal(lines[4], RULE_80);
  assert.equal(lines[5], hunk('@@ -1,2 +1,3 @@'));
  assert.equal(lines[6], `${meta('    1')} ${meta(' context')}`);
  assert.equal(lines[7], `${meta('    2')} ${deletion('-removed')}`);
  assert.equal(lines[8], `${meta('    2')} ${addition('+added')}`);
  assert.equal(lines[9], meta('\\ No newline at end of file'));
  assert.equal(lines.length, 10);
});

test('numbers context and removals from the old side and additions from the new side', () => {
  const diff = ['@@ -10,2 +20,2 @@', ' a', '-b', '+c', ' d', ''].join('\n');

  assert.deepEqual(renderLines(new DiffDoc(() => diff), 80), [
    '─'.repeat(80),
    '@@ -10,2 +20,2 @@',
    '   10  a',
    '   11 -b',
    '   21 +c',
    '   12  d',
  ]);
});

test('marks skipped lines between hunks with a dim ellipsis row', () => {
  const diff = ['@@ -1 +1 @@', '-a', '+b', '@@ -9 +9 @@', '-c', '+d', ''].join('\n');

  assert.deepEqual(renderLines(new DiffDoc(() => diff), 80), [
    '─'.repeat(80),
    '@@ -1 +1 @@',
    '    1 -a',
    '    1 +b',
    '      …',
    '─'.repeat(80),
    '@@ -9 +9 @@',
    '    9 -c',
    '    9 +d',
  ]);
});

test('wraps long lines up to three rows and ends the third with an ellipsis', () => {
  const diff = `@@ -1 +1 @@\n+${'x'.repeat(200)}\n`;
  const lines = renderLines(new DiffDoc(() => diff), 40);

  assert.equal(lines.length, 5);
  assert.ok(lines[2].startsWith('   1 +xxx'), lines[2]);
  assert.ok(lines[4].endsWith('…'), lines[4]);

  for (const line of lines) {
    assert.ok(visibleWidth(line) <= 40, `"${line}" is ${visibleWidth(line)} wide`);
  }
});

test('truncates a long hunk header instead of wrapping it', () => {
  const header = `@@ -1,20 +1,20 @@ ${'context '.repeat(20)}`;
  const lines = renderLines(new DiffDoc(() => [header, '+x', ''].join('\n')), 40);

  assert.equal(lines.length, 3);
  assert.ok(lines[1].endsWith('…'), lines[1]);
  assert.ok(visibleWidth(lines[1]) <= 40, `header is ${visibleWidth(lines[1])} wide`);
});

test('expands tabs to four-column stops before measuring the width', () => {
  const diff = ['@@ -1 +1 @@', '+\tone\ttwo', ''].join('\n');
  const lines = renderLines(new DiffDoc(() => diff), 80);

  assert.deepEqual(lines, ['─'.repeat(80), '@@ -1 +1 @@', '    1 +    one two']);
  assert.ok(!lines[2].includes('\t'));
});

test('hides the gutter below 30 columns and narrows it below 60', () => {
  const diff = ['@@ -1 +1 @@', '+x', ''].join('\n');

  assert.deepEqual(renderLines(new DiffDoc(() => diff), 29), ['─'.repeat(29), '@@ -1 +1 @@', '+x']);
  assert.deepEqual(renderLines(new DiffDoc(() => diff), 30), ['─'.repeat(30), '@@ -1 +1 @@', '   1 +x']);
  assert.deepEqual(renderLines(new DiffDoc(() => diff), 60), ['─'.repeat(60), '@@ -1 +1 @@', '    1 +x']);
});

test('every row fits the pane width at 20, 30, 40, 80 and 120 columns', () => {
  const diff = [
    'diff --git a/a-very-long-path-that-keeps-going.txt b/a-very-long-path-that-keeps-going.txt',
    '@@ -1,2 +1,2 @@ a function name that keeps going',
    `-${'y'.repeat(300)}`,
    `+${'x'.repeat(300)}`,
    '',
  ].join('\n');

  for (const width of [20, 30, 40, 80, 120]) {
    for (const line of renderLines(new DiffDoc(() => diff), width)) {
      assert.ok(visibleWidth(line) <= width, `width ${width}: "${line}" is ${visibleWidth(line)} wide`);
    }
  }
});

test('maps an addition to its new-side line and a deletion to no line', () => {
  const diff = ['@@ -10,2 +20,2 @@', ' a', '-b', '+c', ' d', ''].join('\n');
  const document = new DiffDoc(() => diff);

  renderLines(document, 80);

  assert.deepEqual(
    [2, 3, 4, 5].map((row) => document.lineAt(row)),
    [10, null, 21, 12],
  );
});

test('an image pair reports no source line', async (t) => {
  withCapabilities(t, NO_IMAGES);
  const pane = new DiffPane({ load: async () => ({ kind: 'image-pair', pair: IMAGE_PAIR }) });

  pane.open('logo.png');
  await flush();
  renderLines(pane, 40);

  assert.equal(pane.lineAtTop(), null);
});

test('marks binary diffs instead of rendering their bytes', () => {
  const tracked = ['diff --git a/x.bin b/x.bin', 'index 1..2 100644', 'Binary files a/x.bin and b/x.bin differ', ''];

  assert.deepEqual(renderLines(new DiffDoc(() => tracked.join('\n')), 80), [
    'diff --git a/x.bin b/x.bin',
    'index 1..2 100644',
    'binary file (skipped)',
  ]);

  assert.deepEqual(renderLines(new DiffDoc(() => 'GIT binary patch\n'), 80), ['binary file (skipped)']);
});

test('caps a huge diff and appends a truncation marker', () => {
  const diff = Array.from({ length: MAX_DIFF_LINES + 5 }, (_, index) => `+line ${index}`).join('\n');
  const lines = renderLines(new DiffDoc(() => diff), 80);

  assert.equal(lines.length, MAX_DIFF_LINES + 1);
  assert.equal(lines.at(-1), '… diff truncated');
});

test('an empty diff renders a placeholder row', () => {
  assert.deepEqual(renderLines(new DiffDoc(() => ''), 40), ['no diff']);
});

test('a completion superseded by a newer load is discarded', async () => {
  const pending = new Map<string, (text: string) => void>();
  const pane = new DiffPane({
    load: (path) => new Promise<string>((resolve) => pending.set(path, resolve)),
  });

  pane.open('a.txt');
  pane.open('b.txt');
  assert.equal(pane.loading, true);

  pending.get('b.txt')?.('+b\n');
  await flush();
  pending.get('a.txt')?.('+a\n');
  await flush();

  assert.equal(pane.currentPath, 'b.txt');
  assert.equal(pane.text, '+b\n');
  assert.equal(pane.loading, false);
  assert.deepEqual(renderLines(pane, 40), ['+b']);
});

test('a failed load renders the error instead of a diff', async () => {
  const pane = new DiffPane({
    load: async () => {
      throw new Error('diff failed');
    },
  });

  pane.open('x.txt');
  await flush();

  assert.equal(pane.loading, false);
  assert.equal(pane.error, 'diff failed');
  assert.deepEqual(renderLines(pane, 40), ['diff failed']);
});

test('a changed image renders as a before and after pair with source labels', async (t) => {
  withCapabilities(t, NO_IMAGES);
  const pane = new DiffPane({ load: async () => ({ kind: 'image-pair', pair: IMAGE_PAIR }) });

  pane.open('logo.png');
  await flush();

  assert.equal(pane.text, '');
  assert.deepEqual(renderLines(pane, 40), [
    `${'before · HEAD'.padEnd(19)} after · index`,
    `${'[Image: [image/p...'.padEnd(19)} [Image: [image/p...`,
  ]);
});

test('an image pair never exceeds the viewport height', async (t) => {
  withCapabilities(t, KITTY);
  const pane = new DiffPane({ load: async () => ({ kind: 'image-pair', pair: IMAGE_PAIR }) });

  pane.view.updateLayout(0, 3, () => {});
  pane.open('logo.png');
  await flush();

  assert.equal(pane.viewportRows, 3);
  assert.equal(pane.render(40).length, 3);
});
