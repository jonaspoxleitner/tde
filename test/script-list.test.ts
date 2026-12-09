import assert from 'node:assert/strict';
import test from 'node:test';

import { visibleWidth, type TuiMouseEvent } from '@earendil-works/pi-tui';

import type { ScriptEntry } from '../src/scripts.ts';
import { ScriptList } from '../src/ui/script-list.ts';
import { renderLines } from './helpers/render.ts';

const HOME = '\x1b[H';
const END = '\x1b[F';
const ENTER = '\r';
const PAGE_UP = '\x1b[5~';
const PAGE_DOWN = '\x1b[6~';
const CTRL_HOME = '\x1b[1;5H';
const CTRL_END = '\x1b[1;5F';

function shell(file: string, interpreter = 'sh'): ScriptEntry {
  return { id: `shell:${file}`, kind: 'shell', label: file, file, interpreter, variables: [] };
}

function make(file: string, target: string): ScriptEntry {
  return { id: `make:${file}:${target}`, kind: 'make', label: `make ${target}`, file, target, variables: [] };
}

function names(count: number): ScriptEntry[] {
  return Array.from({ length: count }, (_value, index) => {
    return shell(`scripts/s-${String(index).padStart(2, '0')}.sh`);
  });
}

function makeList(entries: readonly ScriptEntry[], visibleRows = 10): ScriptList {
  const list = new ScriptList({ visibleRows: () => visibleRows });
  list.setEntries(entries);
  return list;
}

function rows(list: ScriptList, width: number): string[] {
  return renderLines(list, width).map((line) => line.trimEnd());
}

function click(y: number): TuiMouseEvent {
  return {
    type: 'click',
    button: 'left',
    x: 3,
    y,
    screenX: 3,
    screenY: y,
    width: 80,
    height: 10,
    shift: false,
    alt: false,
    ctrl: false,
    clickCount: 1,
  };
}

function wheel(delta: number): TuiMouseEvent {
  return { ...click(0), type: 'wheel', button: 'none', wheelDelta: delta };
}

function assertCursorVisible(list: ScriptList): void {
  const { startIndex, endIndex } = list.getVisibleRange();
  const row = list.selectedRow;

  assert.ok(startIndex <= row, `row ${row} is above window start ${startIndex}`);
  assert.ok(row < endIndex, `row ${row} is below window end ${endIndex}`);
  assert.ok(endIndex - startIndex <= list.maxVisible, `window ${startIndex}..${endIndex} is too tall`);
}

test('each kind renders one heading with its count and one row per entry', () => {
  const list = makeList([shell('build.sh'), shell('test.sh'), make('Makefile', 'all'), make('extra.mk', 'lint')]);

  assert.deepEqual(rows(list, 80), [
    ' shell scripts (2)',
    '→ build.sh',
    '  test.sh',
    ' make targets (2)',
    '  make all · Makefile',
    '  make lint · extra.mk',
  ]);
});

test('the list preselects the first entry and reports a move by id', () => {
  const moved: string[] = [];
  const list = new ScriptList({ visibleRows: () => 10, onMove: (id) => moved.push(id) });
  list.setEntries([shell('a.sh'), make('Makefile', 'test')]);

  assert.equal(list.getSelected()?.id, 'shell:a.sh');

  list.handleInput('j');
  list.handleInput('j');

  assert.deepEqual(moved, ['make:Makefile:test']);
  assert.equal(list.getSelected()?.id, 'make:Makefile:test');
  assert.equal(list.getSelectedIndex(), 1);
});

test('j/k and the arrows move one entry and stop at both ends', () => {
  const list = makeList([shell('a.sh'), shell('b.sh'), shell('c.sh')]);

  list.handleInput('j');
  assert.equal(list.getSelectedIndex(), 1);

  list.handleInput('k');
  list.handleInput('k');
  assert.equal(list.getSelectedIndex(), 0);

  list.handleInput('\x1b[B');
  assert.equal(list.getSelectedIndex(), 1);

  list.handleInput('\x1b[A');
  assert.equal(list.getSelectedIndex(), 0);
});

test('home and end jump to the first and last entry', () => {
  const list = makeList(names(30), 6);

  list.handleInput(END);
  assert.equal(list.getSelectedIndex(), 29);
  assertCursorVisible(list);

  list.handleInput(HOME);
  assert.equal(list.getSelectedIndex(), 0);
  assert.equal(list.startIndex, 0);
});

test('page keys move one window and clamp at both ends', () => {
  const list = makeList(names(30), 6);

  list.handleInput(PAGE_DOWN);
  assert.equal(list.getSelectedIndex(), 5);
  assertCursorVisible(list);

  for (let step = 0; step < 10; step += 1) list.handleInput(PAGE_DOWN);
  assert.equal(list.getSelectedIndex(), 29);
  assertCursorVisible(list);

  list.handleInput(PAGE_UP);
  assert.equal(list.getSelectedIndex(), 24);
  assertCursorVisible(list);

  list.handleInput(CTRL_HOME);
  assert.equal(list.getSelectedIndex(), 0);

  list.handleInput(CTRL_END);
  assert.equal(list.getSelectedIndex(), 29);
});

test('the window keeps the cursor in view while walking a long list', () => {
  const list = makeList(names(50), 8);

  for (let step = 0; step < 49; step += 1) {
    list.handleInput('j');
    assertCursorVisible(list);
  }

  assert.equal(list.getSelectedIndex(), 49);
  assert.ok(renderLines(list, 80).at(-1)?.includes('s-49.sh'));
});

test("enter opens the selected entry's arguments and e does nothing", () => {
  const calls: string[] = [];
  const list = new ScriptList({
    visibleRows: () => 10,
    onEditArgs: (entry) => calls.push(`args ${entry.id}`),
  });
  list.setEntries([shell('a.sh'), shell('b.sh')]);

  list.handleInput(ENTER);
  list.handleInput('j');
  list.handleInput('e');

  assert.deepEqual(calls, ['args shell:a.sh']);
  assert.equal(list.getSelectedIndex(), 1);
});

test('a click selects the row and opens its arguments without claiming focus, while a heading and an empty row are left alone', () => {
  const calls: string[] = [];
  const list = new ScriptList({
    visibleRows: () => 10,
    onMove: (id) => calls.push(`move ${id}`),
    onEditArgs: (entry) => calls.push(`args ${entry.id}`),
  });
  list.setEntries([shell('a.sh'), make('Makefile', 'test')]);

  assert.deepEqual(list.handleMouse(click(3)), { handled: true });
  assert.equal(list.handleMouse(click(0)), undefined);
  assert.equal(list.handleMouse(click(2)), undefined);
  assert.equal(list.handleMouse(click(9)), undefined);

  assert.deepEqual(calls, ['move make:Makefile:test', 'args make:Makefile:test']);
  assert.equal(list.getSelected()?.id, 'make:Makefile:test');
});

test('the mouse wheel moves the selected entry by the reported lines', () => {
  const calls: string[] = [];
  const list = new ScriptList({ visibleRows: () => 10, onMove: (id) => calls.push(id) });
  list.setEntries([shell('a.sh'), shell('b.sh'), make('Makefile', 'test')]);

  assert.deepEqual(list.handleMouse(wheel(2)), { handled: true, render: true });
  assert.equal(list.getSelected()?.id, 'make:Makefile:test');
  assert.deepEqual(list.handleMouse(wheel(-1)), { handled: true, render: true });
  assert.equal(list.getSelected()?.id, 'shell:b.sh');
  assert.deepEqual(calls, ['make:Makefile:test', 'shell:b.sh']);

  assert.deepEqual(list.handleMouse(wheel(-9)), { handled: true, render: true });
  assert.equal(list.getSelected()?.id, 'shell:a.sh');
  assert.deepEqual(list.handleMouse(wheel(-1)), { handled: true, render: false });
  assert.equal(list.handleMouse({ ...wheel(1), wheelDelta: 0 }), undefined);
});

test('an empty list renders the rescan hint', () => {
  const list = makeList([]);

  assert.deepEqual(rows(list, 80), [' no scripts found · press r to rescan']);
  assert.equal(list.getSelected(), null);
  assert.equal(list.handleMouse(click(0)), undefined);
});

test('a rescan keeps the selected id while it exists and falls back when it is gone', () => {
  const list = makeList([shell('a.sh'), shell('b.sh'), shell('c.sh')]);
  list.handleInput('j');

  list.setEntries([shell('c.sh'), shell('a.sh'), shell('b.sh')]);

  assert.equal(list.getSelected()?.id, 'shell:b.sh');

  list.setEntries([shell('a.sh'), shell('b.sh')]);

  assert.equal(list.getSelected()?.id, 'shell:b.sh');

  list.setEntries([shell('a.sh'), shell('c.sh')]);

  assert.equal(list.getSelected()?.id, 'shell:c.sh');
});

test('long paths truncate with an ellipsis instead of overflowing', () => {
  const path = 'scripts/a/deeply/nested/path/that/keeps/going/and/going.sh';

  for (const width of [20, 30, 40]) {
    const list = makeList([shell(path)]);
    const line = rows(list, width).at(-1) ?? '';

    assert.ok(visibleWidth(line) <= width, `width ${width}: "${line}"`);
    assert.ok(line.endsWith('…'), `width ${width}: "${line}"`);
  }
});

test('a make row keeps its file name in view while it fits and drops it before the target', () => {
  const list = makeList([make('sub/deep/Makefile', 'release')], 10);

  assert.deepEqual(rows(list, 80), [' make targets (1)', '→ make release · sub/deep/Makefile']);

  for (const width of [20, 30, 40]) {
    const [line = ''] = rows(list, width);

    assert.ok(visibleWidth(line) <= width, `width ${width}: "${line}"`);
  }
});
