import assert from 'node:assert/strict';
import test from 'node:test';

import { FilePane } from '../src/ui/file-pane.ts';
import { renderLines } from './helpers/render.ts';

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
