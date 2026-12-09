import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';

import { resetCapabilitiesCache, setCapabilities, type TerminalCapabilities } from '@earendil-works/pi-tui';

import type { ImageData } from '../src/images.ts';
import { FilePane } from '../src/ui/file-pane.ts';
import { RED_1X1_PNG } from './helpers/images.ts';
import { renderLines } from './helpers/render.ts';

const NO_IMAGES: TerminalCapabilities = { images: null, trueColor: false, hyperlinks: false };
const KITTY: TerminalCapabilities = { images: 'kitty', trueColor: true, hyperlinks: false };
const PAGE_DOWN = '\x1b[6~';
const CTRL_HOME = '\x1b[7^';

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

function flush(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

test('renders the numbered text of the open file', async () => {
  const pane = new FilePane({ load: async () => 'alpha\nbeta\n' });

  pane.open('notes.txt');
  await flush();

  assert.equal(pane.currentPath, 'notes.txt');
  assert.deepEqual(renderLines(pane, 40), ['   1 alpha', '   2 beta']);
});

test('reload reads the current path again', async () => {
  let content = 'one\n';
  const pane = new FilePane({ load: async () => content });

  pane.open('notes.txt');
  await flush();

  content = 'one\ntwo\n';
  await pane.reload();

  assert.deepEqual(renderLines(pane, 40), ['   1 one', '   2 two']);
});

test('an empty file renders the empty placeholder', async () => {
  const pane = new FilePane({ load: async () => '' });

  pane.open('empty.txt');
  await flush();

  assert.deepEqual(renderLines(pane, 40), ['empty file']);
});

test('a failed load renders an error row and clears the loading state', async () => {
  const pane = new FilePane({
    load: async () => {
      throw new Error('notes.txt no longer exists');
    },
  });

  pane.open('notes.txt');
  await flush();

  assert.equal(pane.loading, false);
  assert.equal(pane.error, 'notes.txt no longer exists');
  assert.deepEqual(renderLines(pane, 40), ['notes.txt no longer exists']);
});

test('a completion superseded by a newer load is discarded', async () => {
  const pending = new Map<string, (text: string) => void>();
  const pane = new FilePane({
    load: (path) => new Promise<string>((resolve) => pending.set(path, resolve)),
  });

  pane.open('a.txt');
  pane.open('b.txt');
  assert.equal(pane.loading, true);

  pending.get('b.txt')?.('beta\n');
  await flush();
  pending.get('a.txt')?.('alpha\n');
  await flush();

  assert.equal(pane.currentPath, 'b.txt');
  assert.equal(pane.text, 'beta\n');
  assert.equal(pane.loading, false);
  assert.deepEqual(renderLines(pane, 40), ['   1 beta']);
});

test('lineAtTop reports the source line at the top of the viewport', async () => {
  const content = Array.from({ length: 30 }, (_, index) => `line ${index + 1}`).join('\n');
  const pane = new FilePane({ load: async () => content });

  pane.open('notes.txt');
  await flush();
  pane.view.updateLayout(30, 10, () => {});
  renderLines(pane, 40);

  assert.equal(pane.lineAtTop(), 1);

  pane.handleInput('j');
  assert.equal(pane.lineAtTop(), 2);

  pane.handleInput(PAGE_DOWN);
  assert.equal(pane.lineAtTop(), 11);

  pane.handleInput(CTRL_HOME);
  assert.equal(pane.lineAtTop(), 1);
});

test('lineAtTop maps a wrapped line to its source line, not its rendered row', async () => {
  const pane = new FilePane({ load: async () => `${'x'.repeat(200)}\nsecond\n` });

  pane.open('notes.txt');
  await flush();
  pane.view.updateLayout(4, 2, () => {});
  renderLines(pane, 40);

  pane.handleInput('j');
  pane.handleInput('j');

  assert.equal(pane.view.scrollTop, 2);
  assert.equal(pane.lineAtTop(), 1);
});

test('lineAtTop is null for image content', async (t) => {
  withCapabilities(t, NO_IMAGES);
  const pane = new FilePane({ load: async () => ({ kind: 'image', image: RED }) });

  pane.open('logo.png');
  await flush();
  renderLines(pane, 40);

  assert.equal(pane.lineAtTop(), null);
});

test('renders an image instead of the file text', async (t) => {
  withCapabilities(t, NO_IMAGES);
  const pane = new FilePane({ load: async () => ({ kind: 'image', image: RED }) });

  pane.open('logo.png');
  await flush();

  assert.equal(pane.text, '');
  assert.deepEqual(renderLines(pane, 40), ['[Image: logo.png [image/png] 1x1]']);
});

test('an image preview never exceeds the viewport height', async (t) => {
  withCapabilities(t, KITTY);
  const pane = new FilePane({ load: async () => ({ kind: 'image', image: RED }) });

  pane.view.updateLayout(0, 3, () => {});
  pane.open('logo.png');
  await flush();

  assert.equal(pane.viewportRows, 3);
  assert.equal(pane.render(40).length, 3);
});

test('switching from an image back to a text file renders the numbered text', async (t) => {
  withCapabilities(t, NO_IMAGES);
  const contents = new Map<string, string | { kind: 'image'; image: ImageData }>([
    ['logo.png', { kind: 'image', image: RED }],
    ['notes.txt', 'alpha\n'],
  ]);
  const pane = new FilePane({ load: async (path) => contents.get(path) ?? '' });

  pane.open('logo.png');
  await flush();
  pane.open('notes.txt');
  await flush();

  assert.equal(pane.text, 'alpha\n');
  assert.deepEqual(renderLines(pane, 40), ['   1 alpha']);
});
