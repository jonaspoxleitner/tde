import assert from 'node:assert/strict';
import test from 'node:test';

import { MAX_RUN_LINES, RunPane } from '../src/ui/run-view.ts';
import { renderLines } from './helpers/render.ts';

function lines(count: number, prefix = 'line'): string[] {
  return Array.from({ length: count }, (_value, index) => `${prefix} ${index}`);
}

function paneWith(entries: readonly string[]): RunPane {
  const pane = new RunPane();
  pane.start('scripts/build.sh');

  for (const entry of entries) pane.append(entry);

  return pane;
}

test('a run starts empty, labelled, and running', () => {
  const pane = new RunPane();

  assert.equal(pane.summary, null);
  assert.equal(pane.isRunning, false);

  pane.start('scripts/build.sh');

  assert.equal(pane.isRunning, true);
  assert.equal(pane.label, 'scripts/build.sh');
  assert.deepEqual(pane.summary, { label: 'scripts/build.sh', text: 'running…' });
  assert.deepEqual(renderLines(pane, 80), ['no output']);
});

test('appended lines render in order and the exit line reports the code', () => {
  const pane = paneWith(['building', 'done']);

  assert.deepEqual(renderLines(pane, 80), ['building', 'done']);

  pane.finish({ code: 0, signal: null, cancelled: false });

  assert.equal(pane.isRunning, false);
  assert.deepEqual(pane.summary, { label: 'scripts/build.sh', text: 'exit 0' });
  assert.deepEqual(renderLines(pane, 80), ['building', 'done', '— exit 0']);
});

test('a failing run and a signalled run each get their own exit line', () => {
  const failed = paneWith(lines(2));
  failed.finish({ code: 3, signal: null, cancelled: false });

  assert.deepEqual(renderLines(failed, 80), ['line 0', 'line 1', '— exit 3']);
  assert.deepEqual(failed.summary, { label: 'scripts/build.sh', text: 'exit 3' });

  const cancelled = paneWith([]);
  cancelled.finish({ code: null, signal: 'SIGTERM', cancelled: true });

  assert.deepEqual(renderLines(cancelled, 80), ['— cancelled']);
  assert.deepEqual(cancelled.summary, { label: 'scripts/build.sh', text: 'cancelled' });
});

test('a second run clears the previous output, including its exit line', () => {
  const pane = paneWith(['first']);
  pane.finish({ code: 0, signal: null, cancelled: false });

  pane.start('scripts/test.sh');

  assert.equal(pane.isRunning, true);
  assert.deepEqual(pane.summary, { label: 'scripts/test.sh', text: 'running…' });
  assert.deepEqual(renderLines(pane, 80), ['no output']);
});

test('the run view follows the end while output arrives and stops when scrolled up', () => {
  const pane = paneWith(lines(50));

  pane.view.updateLayout(50, 10, () => {});
  assert.equal(pane.view.isFollowingEnd, true);
  assert.equal(pane.view.scrollTop, 40);

  pane.append('line 50');
  pane.view.updateLayout(51, 10, () => {});
  assert.equal(pane.view.scrollTop, 41);

  pane.view.scrollBy(-5);
  assert.equal(pane.view.isFollowingEnd, false);

  pane.append('line 51');
  pane.view.updateLayout(52, 10, () => {});
  assert.equal(pane.view.scrollTop, 36);
});

test('the run view keeps only the tail of a long run', () => {
  const pane = paneWith(lines(MAX_RUN_LINES + 10));

  const rendered = renderLines(pane, 80);

  assert.equal(rendered.length, MAX_RUN_LINES);
  assert.equal(rendered[0], 'line 10');
  assert.equal(rendered.at(-1), `line ${MAX_RUN_LINES + 9}`);
});
