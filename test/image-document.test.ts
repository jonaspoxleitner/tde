import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';

import {
  resetCapabilitiesCache,
  setCapabilities,
  visibleWidth,
  type TerminalCapabilities,
} from '@earendil-works/pi-tui';

import type { ImageData } from '../src/images.ts';
import { ImageDocument } from '../src/ui/image-document.ts';
import { RED_1X1_PNG } from './helpers/images.ts';
import { renderLines } from './helpers/render.ts';

const NO_IMAGES: TerminalCapabilities = { images: null, trueColor: false, hyperlinks: false };
const KITTY: TerminalCapabilities = { images: 'kitty', trueColor: true, hyperlinks: false };

const RED: ImageData = {
  base64: RED_1X1_PNG.toString('base64'),
  mimeType: 'image/png',
  widthPx: 1,
  heightPx: 1,
};

function withCapabilities(t: TestContext, capabilities: TerminalCapabilities): void {
  setCapabilities(capabilities);
  t.after(() => resetCapabilitiesCache());
}

test('renders one labeled fallback line when the terminal has no image support', (t) => {
  withCapabilities(t, NO_IMAGES);

  const lines = renderLines(new ImageDocument(RED), 40);

  assert.deepEqual(lines, ['[Image: [image/png] 1x1]']);
});

test('the fallback names the file as well as the type and dimensions', (t) => {
  withCapabilities(t, NO_IMAGES);

  const document = new ImageDocument(
    RED,
    () => 0,
    () => 'assets/red.png',
  );

  assert.deepEqual(renderLines(document, 40), ['[Image: assets/red.png [image/png] 1x1]']);
});

test('an inline image is capped to the viewport height', (t) => {
  withCapabilities(t, KITTY);

  const lines = new ImageDocument(RED, () => 3).render(40);

  assert.equal(lines.length, 3);
});

test('the fallback line fits the pane width', (t) => {
  withCapabilities(t, NO_IMAGES);

  const document = new ImageDocument(
    RED,
    () => 0,
    () => 'a'.repeat(80),
  );
  const lines = renderLines(document, 20);

  assert.equal(lines.length, 1);
  assert.ok(visibleWidth(lines[0]) <= 20);
});

test('rendered lines are cached until the width, height or invalidation changes them', (t) => {
  withCapabilities(t, KITTY);

  let height = 3;
  const document = new ImageDocument(RED, () => height);
  const first = document.render(40);

  assert.equal(document.render(40), first);

  height = 2;
  const resized = document.render(40);
  assert.notEqual(resized, first);
  assert.equal(resized.length, 2);

  document.invalidate();
  assert.notEqual(document.render(40), resized);
});
