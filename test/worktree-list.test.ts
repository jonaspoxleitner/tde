import assert from 'node:assert/strict';
import test from 'node:test';

import { visibleWidth, type TuiMouseEvent } from '@earendil-works/pi-tui';

import type { Worktree } from '../src/worktrees.ts';
import { WorktreeList } from '../src/ui/worktree-list.ts';
import { renderLines } from './helpers/render.ts';

const HOME = '\x1b[H';
const END = '\x1b[F';
const PAGE_UP = '\x1b[5~';
const PAGE_DOWN = '\x1b[6~';
const CTRL_HOME = '\x1b[1;5H';
const CTRL_END = '\x1b[1;5F';

function worktree(path: string, branch: string | null, head: string, extra: Partial<Worktree> = {}): Worktree {
  return {
    path,
    head,
    branch,
    main: false,
    locked: null,
    prunable: null,
    bare: false,
    ...extra,
  };
}

function mainWorktree(): Worktree {
  return worktree('/repo', 'main', '1111111111111111111111111111111111111111', { main: true });
}

function twoWorktrees(): Worktree[] {
  return [mainWorktree(), worktree('/repo-worktrees/feat/x', 'feat/x', '2222222222222222222222222222222222222222')];
}

function makeList(worktrees: readonly Worktree[], visibleRows = 10): WorktreeList {
  const list = new WorktreeList({ visibleRows: () => visibleRows });
  list.setWorktrees(worktrees, 0);
  return list;
}

function rows(list: WorktreeList, width: number): string[] {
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

function assertCursorVisible(list: WorktreeList): void {
  const { startIndex, endIndex } = list.getVisibleRange();

  assert.ok(
    startIndex <= list.getSelectedIndex(),
    `row ${list.getSelectedIndex()} is above window start ${startIndex}`,
  );
  assert.ok(list.getSelectedIndex() < endIndex, `row ${list.getSelectedIndex()} is below window end ${endIndex}`);
  assert.ok(endIndex - startIndex <= list.maxVisible, `window ${startIndex}..${endIndex} is too tall`);
}

test('the list renders the main checkout first with branch, short sha, path, and its flag', () => {
  const list = makeList(twoWorktrees());

  assert.deepEqual(rows(list, 80), ['→ main    1111111 · main  /repo', '  feat/x  2222222  /repo-worktrees/feat/x']);
});

test('the branch column pads to the widest entry and caps at twenty-four columns', () => {
  const short = makeList([
    worktree('/repo', 'main', '1111111', { main: true }),
    worktree('/repo-worktrees/x', 'x', '2222222'),
  ]);
  assert.deepEqual(rows(short, 80), ['→ main  1111111 · main  /repo', '  x     2222222  /repo-worktrees/x']);

  const long = makeList([worktree('/repo', 'feature/a-rather-long-branch-name', '1111111')], 10);
  const [line = ''] = rows(long, 80);

  assert.equal(line, '→ feature/a-rather-long-b…  1111111  /repo');
});

test('detached, locked, prunable, and bare records carry their own labels', () => {
  const list = makeList([
    mainWorktree(),
    worktree('/repo-worktrees/detached', null, '3333333333333333333333333333333333333333'),
    worktree('/repo-worktrees/locked', 'locked', '4444444444444444444444444444444444444444', { locked: '' }),
    worktree('/repo-worktrees/prunable', 'prunable', '5555555555555555555555555555555555555555', {
      prunable: 'gitdir file points to non-existent location',
    }),
    worktree('/bare', null, '', { bare: true }),
  ]);

  assert.deepEqual(rows(list, 120), [
    '→ main      1111111 · main  /repo',
    '  detached  3333333  /repo-worktrees/detached',
    '  locked    4444444 · locked  /repo-worktrees/locked',
    '  prunable  5555555 · prunable  /repo-worktrees/prunable',
    '  detached  bare  /bare',
  ]);
});

test('j/k and the arrows move one row and stop at both ends', () => {
  const list = makeList(twoWorktrees());

  assert.equal(list.getSelected()?.path, '/repo');

  list.handleInput('j');
  assert.equal(list.getSelectedIndex(), 1);
  assert.equal(list.getSelected()?.branch, 'feat/x');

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

test('a move reports the new index', () => {
  const moved: number[] = [];
  const list = new WorktreeList({ visibleRows: () => 10, onMove: (index) => moved.push(index) });
  list.setWorktrees(twoWorktrees(), 0);

  list.handleInput('j');
  list.handleInput('k');

  assert.deepEqual(moved, [1, 0]);
});

test('home, end, the page keys, and ctrl+home/ctrl+end move through a long list', () => {
  const worktrees = Array.from({ length: 30 }, (_value, index) => {
    return worktree(`/repo-worktrees/w-${String(index).padStart(2, '0')}`, `w-${index}`, '1111111');
  });
  const list = makeList(worktrees, 6);

  list.handleInput(END);
  assert.equal(list.getSelectedIndex(), 29);
  assertCursorVisible(list);

  list.handleInput(HOME);
  assert.equal(list.getSelectedIndex(), 0);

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

test('n asks for a new worktree and j does not', () => {
  let created = 0;
  const list = new WorktreeList({ visibleRows: () => 10, onNew: () => (created += 1) });
  list.setWorktrees(twoWorktrees(), 0);

  list.handleInput('j');
  list.handleInput('n');

  assert.equal(created, 1);
});

test('the mouse wheel moves the selected checkout by the reported lines', () => {
  const moves: number[] = [];
  const list = new WorktreeList({ visibleRows: () => 10, onMove: (index) => moves.push(index) });
  list.setWorktrees(
    [
      mainWorktree(),
      worktree('/repo-worktrees/feat/x', 'feat/x', '2222222222222222222222222222222222222222'),
      worktree('/repo-worktrees/feat/y', 'feat/y', '3333333333333333333333333333333333333333'),
    ],
    0,
  );

  assert.deepEqual(list.handleMouse(wheel(2)), { handled: true, render: true });
  assert.equal(list.getSelected()?.branch, 'feat/y');
  assert.deepEqual(list.handleMouse(wheel(-1)), { handled: true, render: true });
  assert.equal(list.getSelected()?.branch, 'feat/x');
  assert.deepEqual(list.handleMouse(wheel(-9)), { handled: true, render: true });
  assert.equal(list.getSelected()?.branch, 'main');
  assert.deepEqual(list.handleMouse(wheel(-1)), { handled: true, render: false });
  assert.deepEqual(moves, [2, 1, 0]);
  assert.equal(list.handleMouse({ ...wheel(1), wheelDelta: 0 }), undefined);
});

test('a click selects the row under the cursor and empty rows are left alone', () => {
  const list = makeList(twoWorktrees());

  assert.deepEqual(list.handleMouse(click(1)), { handled: true, focus: true });
  assert.equal(list.getSelected()?.branch, 'feat/x');

  assert.equal(list.handleMouse(click(2)), undefined);
  assert.equal(list.handleMouse({ ...click(0), type: 'press' }), undefined);
  assert.equal(list.getSelected()?.branch, 'feat/x');
});

test('an empty list renders the refresh hint', () => {
  const list = makeList([]);

  assert.deepEqual(rows(list, 80), [' no worktrees found · press r to refresh']);
  assert.equal(list.getSelected(), null);
  assert.equal(list.handleMouse(click(0)), undefined);

  list.handleInput('j');
  list.handleInput(END);
  assert.equal(list.getSelectedIndex(), 0);
});

test('setWorktrees keeps the row the caller selected and clamps it to the list', () => {
  const list = makeList(twoWorktrees());
  list.setWorktrees(twoWorktrees(), 1);
  assert.equal(list.getSelectedIndex(), 1);

  list.setWorktrees(twoWorktrees(), 9);
  assert.equal(list.getSelectedIndex(), 1);

  list.setWorktrees([mainWorktree()], 1);
  assert.equal(list.getSelectedIndex(), 0);
});

test('every rendered line stays within the width and truncates the path at the end', () => {
  const worktrees = [
    mainWorktree(),
    worktree('/repo-worktrees/feat/a-deeply-nested-path-that-keeps-going', 'feat/a-deeply-nested-path', '2222222'),
  ];

  for (const width of [20, 30, 40, 60, 80]) {
    const list = makeList(worktrees);

    for (const line of rows(list, width)) {
      assert.ok(visibleWidth(line) <= width, `width ${width}: "${line}"`);
    }
  }

  const [first = ''] = rows(makeList([mainWorktree()]), 80);
  assert.equal(first, '→ main  1111111 · main  /repo');

  const wide = rows(makeList(worktrees), 60).at(-1) ?? '';
  assert.ok(wide.startsWith('  feat/a-deeply-nested-pa…  2222222  /repo-worktrees/'), `"${wide}"`);
  assert.ok(wide.endsWith('…'), `"${wide}"`);
});
