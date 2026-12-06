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
import { ImagePairDocument } from '../src/ui/image-pair-document.ts';
import { BLUE_1X1_PNG, RED_1X1_PNG } from './helpers/images.ts';
import { renderLines } from './helpers/render.ts';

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
const PAIR: ImagePair = { before: RED, after: BLUE, beforeLabel: 'HEAD', afterLabel: 'index' };

function withCapabilities(t: TestContext, capabilities: TerminalCapabilities): void {
  setCapabilities(capabilities);
  t.after(() => resetCapabilitiesCache());
}

test('renders a before and an after column with source labels', (t) => {
  withCapabilities(t, NO_IMAGES);

  const lines = renderLines(new ImagePairDocument(PAIR), 80);

  assert.deepEqual(lines, [
    `${'before · HEAD'.padEnd(39)} ${'after · index'}`,
    `${'[Image: [image/png] 1x1]'.padEnd(39)} ${'[Image: [image/png] 1x1]'}`,
  ]);
});

test('a missing side renders the no image placeholder', (t) => {
  withCapabilities(t, NO_IMAGES);

  const pair: ImagePair = { before: null, after: BLUE, beforeLabel: 'none', afterLabel: 'worktree' };
  const lines = renderLines(new ImagePairDocument(pair), 40);

  assert.deepEqual(lines, [
    `${'before · none'.padEnd(19)} after · worktree`,
    `${'(no image)'.padEnd(19)} [Image: [image/p...`,
  ]);
});

test('a deleted image renders the placeholder on the after side', (t) => {
  withCapabilities(t, NO_IMAGES);

  const pair: ImagePair = { before: RED, after: null, beforeLabel: 'index', afterLabel: 'worktree' };
  const lines = renderLines(new ImagePairDocument(pair), 40);

  assert.deepEqual(lines, [
    `${'before · index'.padEnd(19)} after · worktree`,
    `${'[Image: [image/p...'.padEnd(19)} (no image)`,
  ]);
});

test('every row fits the pane width at 24, 40, 80 and 120 columns', (t) => {
  withCapabilities(t, NO_IMAGES);

  for (const width of [24, 40, 80, 120]) {
    for (const line of renderLines(new ImagePairDocument(PAIR), width)) {
      assert.ok(visibleWidth(line) <= width, `width ${width}: "${line}" is ${visibleWidth(line)} wide`);
    }
  }
});

test('image rows never exceed the viewport', (t) => {
  withCapabilities(t, KITTY);

  for (const viewportRows of [2, 4, 20]) {
    const lines = new ImagePairDocument(PAIR, () => viewportRows).render(60);

    assert.ok(lines.length <= viewportRows, `${lines.length} rows for a ${viewportRows}-row viewport`);
  }
});

test('a viewport of one row or less still caps the image height', (t) => {
  withCapabilities(t, KITTY);

  for (const viewportRows of [0, 1]) {
    const lines = new ImagePairDocument(PAIR, () => viewportRows).render(60);

    assert.equal(lines.length, 2, `${lines.length} rows for a ${viewportRows}-row viewport`);
  }
});

test('below 24 columns the view renders one too-narrow row', (t) => {
  withCapabilities(t, NO_IMAGES);

  assert.deepEqual(renderLines(new ImagePairDocument(PAIR), 23), ['image diff (pane too n…']);
  assert.equal(renderLines(new ImagePairDocument(PAIR), 24).length, 2);
});

test('rendered lines are cached until the width, height or invalidation changes them', (t) => {
  withCapabilities(t, KITTY);

  let height = 20;
  const document = new ImagePairDocument(PAIR, () => height);
  const first = document.render(60);

  assert.equal(document.render(60), first);

  height = 10;
  const resized = document.render(60);
  assert.notEqual(resized, first);

  document.invalidate();
  assert.notEqual(document.render(60), resized);
});
