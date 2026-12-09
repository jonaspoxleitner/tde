import assert from 'node:assert/strict';
import test from 'node:test';

import { visibleWidth, type TuiMouseEvent } from '@earendil-works/pi-tui';

import type { TreeEntry } from '../src/files.ts';
import { TreePane } from '../src/ui/tree.ts';
import { renderLines } from './helpers/render.ts';

const DOWN = '\u001b[B';
const UP = '\u001b[A';
const RIGHT = '\u001b[C';
const LEFT = '\u001b[D';
const HOME = '\u001b[H';
const END = '\u001b[F';
const CTRL_HOME = '\u001b[1;5H';
const CTRL_END = '\u001b[1;5F';
const PAGE_DOWN = '\u001b[6~';
const ENTER = '\r';
const SPACE = ' ';

function entry(path: string, kind: TreeEntry['kind']): TreeEntry {
  return { path, name: path.slice(path.lastIndexOf('/') + 1), kind };
}

function file(path: string): TreeEntry {
  return entry(path, 'file');
}

function dir(path: string): TreeEntry {
  return entry(path, 'dir');
}

function click(x: number, y: number): TuiMouseEvent {
  return {
    type: 'click',
    button: 'left',
    x,
    y,
    screenX: x,
    screenY: 0,
    width: 80,
    height: 20,
    shift: false,
    alt: false,
    ctrl: false,
  };
}

function wheel(delta: number): TuiMouseEvent {
  return { ...click(3, 0), type: 'wheel', button: 'none', wheelDelta: delta };
}

function rows(tree: TreePane, width = 80): string[] {
  return renderLines(tree, width).map((line) => line.trimEnd());
}

function treeWith(entries: readonly TreeEntry[], visibleRows = 10): TreePane {
  const tree = new TreePane({ visibleRows: () => visibleRows });
  tree.setChildren('', entries, false);
  return tree;
}

test('renders fold glyphs and indents the children of an expanded directory', () => {
  const tree = treeWith([dir('src'), dir('node_modules'), file('README.md')]);
  tree.setChildren('src', [file('src/main.ts'), dir('src/ui')], false);

  assert.deepEqual(rows(tree), [' ▸ src', ' ▸ node_modules', '   README.md']);

  tree.setExpanded(new Set(['src']));

  assert.deepEqual(rows(tree), [' ▾ src', '     main.ts', '   ▸ ui', ' ▸ node_modules', '   README.md']);
});

test('renders a loading row for an expanded directory without children', () => {
  const tree = treeWith([dir('src')]);
  tree.setExpanded(new Set(['src']));

  assert.deepEqual(rows(tree), [' ▾ src', '     loading …']);
});

test('renders the error row of a directory that failed to load', () => {
  const tree = treeWith([dir('src'), file('README.md')]);
  tree.setError('src', 'cannot read src: EACCES');
  tree.setExpanded(new Set(['src']));

  assert.deepEqual(rows(tree), [' ▾ src', '     cannot read src: EACCES', '   README.md']);
});

test('renders a truncation row for a capped directory and for the root', () => {
  const tree = treeWith([dir('src')], 10);
  tree.setChildren('src', [file('src/a.ts')], true);
  tree.setExpanded(new Set(['src']));

  assert.deepEqual(rows(tree), [' ▾ src', '     a.ts', '     … more entries']);

  tree.setChildren('', [dir('src')], true);
  assert.deepEqual(rows(tree).at(-1), '   … more entries');
});

test('getSelected reports the kind and path of the selected row', () => {
  const tree = treeWith([dir('src'), file('README.md'), entry('link', 'symlink')]);
  tree.setChildren('src', [file('src/main.ts')], false);
  tree.setExpanded(new Set(['src']));

  tree.setSelected('src');
  assert.deepEqual(tree.getSelected(), { path: 'src', kind: 'dir' });

  tree.setSelected('src/main.ts');
  assert.deepEqual(tree.getSelected(), { path: 'src/main.ts', kind: 'file' });

  tree.setSelected('link');
  assert.deepEqual(tree.getSelected(), { path: 'link', kind: 'symlink' });
  assert.equal(tree.getSelectedPath(), 'link');
});

test('getSelected is null when the only row is a note', () => {
  const tree = new TreePane({ visibleRows: () => 10 });
  tree.setError('', 'cannot read .: EACCES');

  assert.equal(tree.getSelected(), null);
  assert.equal(tree.getSelectedPath(), null);
});

test('moves the cursor with j/k, home, end, ctrl+home, ctrl+end and page keys', () => {
  const tree = treeWith([file('a.txt'), file('b.txt'), file('c.txt'), file('d.txt')], 3);
  const moves: string[] = [];
  tree.onMove = (path) => moves.push(path);

  tree.setSelected('a.txt');
  tree.handleInput('j');
  assert.equal(tree.getSelectedPath(), 'b.txt');

  tree.handleInput(DOWN);
  assert.equal(tree.getSelectedPath(), 'c.txt');

  tree.handleInput('k');
  assert.equal(tree.getSelectedPath(), 'b.txt');

  tree.handleInput(UP);
  assert.equal(tree.getSelectedPath(), 'a.txt');

  tree.handleInput(END);
  assert.equal(tree.getSelectedPath(), 'd.txt');

  tree.handleInput(HOME);
  assert.equal(tree.getSelectedPath(), 'a.txt');

  tree.handleInput(CTRL_END);
  assert.equal(tree.getSelectedPath(), 'd.txt');

  tree.handleInput(CTRL_HOME);
  assert.equal(tree.getSelectedPath(), 'a.txt');

  tree.handleInput(PAGE_DOWN);
  assert.equal(tree.getSelectedPath(), 'c.txt');

  assert.deepEqual(moves, ['b.txt', 'c.txt', 'b.txt', 'a.txt', 'd.txt', 'a.txt', 'd.txt', 'a.txt', 'c.txt']);
});

test('centers the visible window on the selected row', () => {
  const entries = Array.from({ length: 10 }, (_, index) => file(`f${index}.txt`));
  const tree = treeWith(entries, 3);
  tree.setSelected('f5.txt');

  assert.deepEqual(tree.getVisibleRange(), { startIndex: 4, endIndex: 7 });
});

test('expands with right or l and collapses with left or h', () => {
  const tree = treeWith([dir('src')]);
  const toggles: [string, boolean][] = [];
  tree.onToggleDir = (path, expanded) => toggles.push([path, expanded]);

  tree.setSelected('src');
  tree.handleInput(RIGHT);
  tree.handleInput('l');

  tree.setExpanded(new Set(['src']));
  tree.handleInput(LEFT);
  tree.handleInput('h');

  assert.deepEqual(toggles, [
    ['src', true],
    ['src', true],
    ['src', false],
    ['src', false],
  ]);
});

test('left moves to the parent directory from a file or a collapsed directory', () => {
  const tree = treeWith([dir('src'), file('README.md')]);
  tree.setChildren('src', [file('src/main.ts'), dir('src/ui')], false);
  tree.setExpanded(new Set(['src']));

  tree.setSelected('src/main.ts');
  tree.handleInput(LEFT);
  assert.equal(tree.getSelectedPath(), 'src');

  tree.setSelected('src/ui');
  tree.handleInput('h');
  assert.equal(tree.getSelectedPath(), 'src');

  tree.setSelected('README.md');
  tree.handleInput(LEFT);
  assert.equal(tree.getSelectedPath(), 'README.md');
});

test('enter toggles directories and opens files while space only toggles directories', () => {
  const tree = treeWith([dir('src'), file('README.md')]);
  const toggles: [string, boolean][] = [];
  const opened: string[] = [];
  tree.onToggleDir = (path, expanded) => toggles.push([path, expanded]);
  tree.onOpenFile = (path) => opened.push(path);

  tree.setSelected('src');
  tree.handleInput(ENTER);
  tree.setExpanded(new Set(['src']));
  tree.handleInput(SPACE);

  tree.setSelected('README.md');
  tree.handleInput(ENTER);
  tree.handleInput(SPACE);

  assert.deepEqual(toggles, [
    ['src', true],
    ['src', false],
  ]);
  assert.deepEqual(opened, ['README.md']);
});

test('a symlink opens as a leaf and never expands', () => {
  const tree = treeWith([entry('link', 'symlink'), file('a.txt')]);
  const toggles: [string, boolean][] = [];
  const opened: string[] = [];
  tree.onToggleDir = (path, expanded) => toggles.push([path, expanded]);
  tree.onOpenFile = (path) => opened.push(path);

  tree.setSelected('link');
  tree.handleInput(RIGHT);
  tree.handleInput('l');
  tree.handleInput(ENTER);
  tree.handleInput(SPACE);
  tree.handleMouse(click(3, 0));

  assert.deepEqual(toggles, []);
  assert.deepEqual(opened, ['link', 'link']);
});

test('clicking a row selects it, toggles directories and opens files', () => {
  const tree = treeWith([dir('src'), file('README.md')], 20);
  const toggles: [string, boolean][] = [];
  const opened: string[] = [];
  const moves: string[] = [];
  tree.onToggleDir = (path, expanded) => toggles.push([path, expanded]);
  tree.onOpenFile = (path) => opened.push(path);
  tree.onMove = (path) => moves.push(path);

  assert.equal(tree.handleMouse(click(3, 0))?.focus, true);
  assert.equal(tree.handleMouse(click(3, 2)), undefined);

  assert.deepEqual(toggles, [['src', true]]);
  assert.deepEqual(moves, ['src']);

  assert.equal(tree.handleMouse(click(3, 1))?.focus, undefined);

  assert.deepEqual(opened, ['README.md']);
  assert.deepEqual(moves, ['src', 'README.md']);
});

test('the mouse wheel moves the cursor by the reported lines and scrolls the window', () => {
  const entries = Array.from({ length: 30 }, (_value, index) => file(`f${index}.txt`));
  const tree = treeWith(entries, 10);
  const moves: string[] = [];
  tree.onMove = (path) => moves.push(path);

  assert.deepEqual(tree.handleMouse(wheel(6)), { handled: true, render: true });
  assert.equal(tree.getSelectedPath(), 'f6.txt');
  assert.equal(tree.startIndex, 1);

  assert.deepEqual(tree.handleMouse(wheel(-2)), { handled: true, render: true });
  assert.equal(tree.getSelectedPath(), 'f4.txt');
  assert.deepEqual(moves, ['f6.txt', 'f4.txt']);

  assert.deepEqual(tree.handleMouse(wheel(-9)), { handled: true, render: true });
  assert.equal(tree.getSelectedPath(), 'f0.txt');
  assert.deepEqual(tree.handleMouse(wheel(-1)), { handled: true, render: false });
  assert.equal(tree.handleMouse({ ...wheel(1), wheelDelta: 0 }), undefined);
});

test('the mouse wheel steps over note rows instead of selecting them', () => {
  const tree = treeWith([dir('src'), file('a.txt')]);
  tree.setError('src', 'cannot read src');
  tree.setExpanded(new Set(['src']));

  tree.handleMouse(wheel(1));

  assert.equal(tree.getSelectedPath(), 'a.txt');
});

test('a click on a note row is ignored', () => {
  const tree = treeWith([dir('src')], 20);
  tree.setExpanded(new Set(['src']));

  assert.equal(tree.handleMouse(click(5, 1)), undefined);
  assert.equal(tree.getSelectedPath(), 'src');
});

test('re-selects by path after a refresh and falls back to the nearest surviving row', () => {
  const tree = treeWith([file('a.txt'), file('b.txt'), dir('src')]);
  tree.setSelected('b.txt');
  assert.equal(tree.getSelectedPath(), 'b.txt');

  tree.setChildren('', [file('z.txt'), file('b.txt'), dir('src')], false);
  assert.equal(tree.getSelectedPath(), 'b.txt');
  assert.equal(tree.startIndex, 0);

  tree.setChildren('', [file('z.txt'), dir('src')], false);
  assert.equal(tree.getSelectedPath(), 'src');
});

test('collapsing a directory keeps the cursor on a visible row', () => {
  const tree = treeWith([dir('src'), file('README.md')]);
  tree.setChildren('src', [file('src/main.ts')], false);
  tree.setExpanded(new Set(['src']));
  tree.setSelected('src/main.ts');

  tree.setExpanded(new Set());

  assert.deepEqual(rows(tree), [' ▸ src', '   README.md']);
  assert.equal(tree.getSelectedPath(), 'README.md');
});

test('every row fits the pane width at 20, 30, 40, 80 and 120 columns', () => {
  const tree = treeWith([dir('top')], 40);
  const expanded: string[] = [];
  let parent = 'top';

  for (let depth = 0; depth < 6; depth += 1) {
    const child = `${parent}/nested-directory-name-that-keeps-going`;
    tree.setChildren(parent, [file(`${parent}/a-file-with-a-long-name.txt`), dir(child)], false);
    expanded.push(parent);
    parent = child;
  }

  tree.setChildren(parent, [file(`${parent}/deep.txt`)], false);
  tree.setExpanded(new Set(expanded));

  for (const width of [20, 30, 40, 80, 120]) {
    for (const line of renderLines(tree, width)) {
      assert.ok(visibleWidth(line) <= width, `width ${width}: "${line}" is ${visibleWidth(line)} wide`);
    }
  }
});
