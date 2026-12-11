import assert from 'node:assert/strict';
import test from 'node:test';

import { visibleWidth, type TuiMouseEvent } from '@earendil-works/pi-tui';

import type { Ref, RefKind } from '../src/refs.ts';
import { RefList } from '../src/ui/ref-list.ts';
import { renderLines, stripAnsi } from './helpers/render.ts';

const HOME = '\x1b[H';
const END = '\x1b[F';
const ENTER = '\r';
const PAGE_UP = '\x1b[5~';
const PAGE_DOWN = '\x1b[6~';
const CTRL_HOME = '\x1b[1;5H';
const CTRL_END = '\x1b[1;5F';

const BRANCHES_EMPTY = 'no branches found · press r to refresh';
const TAGS_EMPTY = 'no tags found · press r to refresh';

const PREFIXES: Record<RefKind, string> = {
  branch: 'refs/heads/',
  remote: 'refs/remotes/',
  tag: 'refs/tags/',
};

function ref(shortName: string, kind: RefKind, sha: string, extra: Partial<Ref> = {}): Ref {
  return { name: `${PREFIXES[kind]}${shortName}`, shortName, kind, sha, current: false, upstream: null, ...extra };
}

function branches(count: number): Ref[] {
  return Array.from({ length: count }, (_value, index) => {
    return ref(`b-${String(index).padStart(2, '0')}`, 'branch', '1111111');
  });
}

function makeList(refs: readonly Ref[], visibleRows = 10, emptyLabel = BRANCHES_EMPTY): RefList {
  const list = new RefList({ visibleRows: () => visibleRows, emptyLabel });
  list.setRefs(refs, null);
  return list;
}

function rows(list: RefList, width: number): string[] {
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

function assertCursorVisible(list: RefList): void {
  const { startIndex, endIndex } = list.getVisibleRange();
  assert.ok(
    startIndex <= list.getSelectedIndex(),
    `ref ${list.getSelectedIndex()} is above window start ${startIndex}`,
  );
  assert.ok(list.getSelectedIndex() < endIndex, `ref ${list.getSelectedIndex()} is below window end ${endIndex}`);
  assert.ok(endIndex - startIndex <= list.maxVisible, `window ${startIndex}..${endIndex} is too tall`);
}

test('each present kind renders a heading with its count, and every ref carries sha, current, and upstream', () => {
  const list = makeList([
    ref('main', 'branch', '1111111', { current: true, upstream: 'origin/main' }),
    ref('feat/x', 'branch', '2222222'),
    ref('origin/main', 'remote', '1111111'),
    ref('v1', 'tag', '3333333'),
  ]);

  assert.deepEqual(rows(list, 80), [
    ' local branches (2)',
    '→ main  1111111 · current · origin/main',
    '  feat/x  2222222',
    ' remote branches (1)',
    '  origin/main  1111111',
    ' tags (1)',
    '  v1  3333333',
  ]);
});

test('a list holding a single kind renders no heading', () => {
  assert.deepEqual(rows(makeList([ref('main', 'branch', '1111111'), ref('feat', 'branch', '2222222')]), 80), [
    '→ main  1111111',
    '  feat  2222222',
  ]);

  assert.deepEqual(rows(makeList([ref('v1', 'tag', '1111111'), ref('v2', 'tag', '2222222')], 10, TAGS_EMPTY), 80), [
    '→ v1  1111111',
    '  v2  2222222',
  ]);
});

test('only the current ref carries the current flag', () => {
  const list = makeList([ref('main', 'branch', '1111111', { current: true }), ref('feat', 'branch', '2222222')]);

  const [current = '', other = ''] = rows(list, 80);
  assert.ok(current.includes('1111111 · current'), current);
  assert.equal(other.includes('current'), false, other);
});

test('j/k, home, end, and the page keys skip headings and stop at both ends', () => {
  const list = makeList([
    ref('main', 'branch', '1111111', { current: true }),
    ref('origin/main', 'remote', '1111111'),
    ref('v1', 'tag', '2222222'),
  ]);

  list.handleInput('k');
  assert.equal(list.getSelected()?.shortName, 'main');

  list.handleInput('j');
  assert.equal(list.getSelected()?.shortName, 'origin/main');

  list.handleInput('j');
  assert.equal(list.getSelected()?.shortName, 'v1');

  list.handleInput('j');
  assert.equal(list.getSelected()?.shortName, 'v1');

  list.handleInput('k');
  list.handleInput('k');
  assert.equal(list.getSelected()?.shortName, 'main');

  list.handleInput(END);
  assert.equal(list.getSelected()?.shortName, 'v1');

  list.handleInput(HOME);
  assert.equal(list.getSelected()?.shortName, 'main');
});

test('the arrows move one ref and a move reports the new short name', () => {
  const moved: string[] = [];
  const list = new RefList({ visibleRows: () => 10, emptyLabel: BRANCHES_EMPTY, onMove: (name) => moved.push(name) });
  list.setRefs([ref('main', 'branch', '1111111'), ref('feat', 'branch', '2222222')], null);

  list.handleInput('\x1b[B');
  assert.equal(list.getSelected()?.shortName, 'feat');

  list.handleInput('\x1b[A');
  assert.equal(list.getSelected()?.shortName, 'main');

  list.handleInput('j');
  assert.deepEqual(moved, ['feat', 'main', 'feat']);
});

test('page keys move one window, ctrl+home and ctrl+end jump to the ends, and the cursor stays in view', () => {
  const list = makeList(branches(30), 6);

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
  assertCursorVisible(list);
});

test('the window follows the cursor through a long list and never leaves it outside', () => {
  const list = makeList(branches(50), 8);

  for (let step = 0; step < 49; step += 1) {
    list.handleInput('j');
    assertCursorVisible(list);
  }

  assert.equal(list.getSelectedIndex(), 49);
  assert.ok(renderLines(list, 80).at(-1)?.includes('b-49'));
});

test('enter invokes the checkout callback once with the selected ref', () => {
  const entered: string[] = [];
  const list = new RefList({
    visibleRows: () => 10,
    emptyLabel: BRANCHES_EMPTY,
    onCheckout: (selected) => entered.push(`${selected.kind} ${selected.shortName}`),
  });
  list.setRefs([ref('main', 'branch', '1111111'), ref('v1', 'tag', '2222222')], 'main');

  list.handleInput(ENTER);
  assert.deepEqual(entered, ['branch main']);

  list.handleInput('j');
  list.handleInput(ENTER);
  list.handleInput('x');
  assert.deepEqual(entered, ['branch main', 'tag v1']);
});

test('a click selects the row without checking out, and headings and empty rows are left alone', () => {
  const calls: string[] = [];
  const list = new RefList({
    visibleRows: () => 10,
    emptyLabel: BRANCHES_EMPTY,
    onMove: (name) => calls.push(`move ${name}`),
    onCheckout: (selected) => calls.push(`checkout ${selected.shortName}`),
  });
  list.setRefs(
    [ref('main', 'branch', '1111111'), ref('origin/main', 'remote', '1111111'), ref('v1', 'tag', '2222222')],
    'main',
  );

  assert.deepEqual(list.handleMouse(click(3)), { handled: true, focus: true });
  assert.equal(list.getSelected()?.shortName, 'origin/main');

  assert.equal(list.handleMouse(click(0)), undefined);
  assert.equal(list.handleMouse(click(2)), undefined);
  assert.equal(list.handleMouse(click(9)), undefined);
  assert.equal(list.handleMouse({ ...click(1), type: 'press' }), undefined);

  assert.deepEqual(calls, ['move origin/main']);
  assert.equal(list.getSelected()?.shortName, 'origin/main');
});

test('the mouse wheel moves the cursor past headings and never checks out', () => {
  const calls: string[] = [];
  const list = new RefList({
    visibleRows: () => 10,
    emptyLabel: BRANCHES_EMPTY,
    onMove: (name) => calls.push(`move ${name}`),
    onCheckout: (selected) => calls.push(`checkout ${selected.shortName}`),
  });
  list.setRefs(
    [
      ref('main', 'branch', '1111111'),
      ref('origin/main', 'remote', '1111111'),
      ref('origin/feat', 'remote', '2222222'),
      ref('v1', 'tag', '3333333'),
    ],
    'main',
  );

  assert.deepEqual(list.handleMouse(wheel(2)), { handled: true, render: true });
  assert.equal(list.getSelected()?.shortName, 'origin/feat');

  assert.deepEqual(list.handleMouse(wheel(-1)), { handled: true, render: true });
  assert.equal(list.getSelected()?.shortName, 'origin/main');

  assert.deepEqual(list.handleMouse(wheel(-9)), { handled: true, render: true });
  assert.equal(list.getSelected()?.shortName, 'main');

  assert.deepEqual(list.handleMouse(wheel(-1)), { handled: true, render: false });
  assert.equal(list.handleMouse({ ...wheel(1), wheelDelta: 0 }), undefined);

  assert.deepEqual(calls, ['move origin/feat', 'move origin/main', 'move main']);
});

test('setRefs keeps the selected short name across a reload and clamps when it disappears', () => {
  const list = makeList([
    ref('main', 'branch', '1111111'),
    ref('feat', 'branch', '2222222'),
    ref('chore', 'branch', '3333333'),
  ]);
  list.handleInput('j');

  list.setRefs(
    [ref('chore', 'branch', '3333333'), ref('feat', 'branch', '2222222')],
    list.getSelected()?.shortName ?? null,
  );
  assert.equal(list.getSelected()?.shortName, 'feat');
  assert.equal(list.getSelectedIndex(), 1);

  list.handleInput(END);
  list.setRefs([ref('main', 'branch', '1111111'), ref('feat', 'branch', '2222222')], 'chore');
  assert.equal(list.getSelected()?.shortName, 'feat');

  list.setRefs([ref('main', 'branch', '1111111')], 'chore');
  assert.equal(list.getSelected()?.shortName, 'main');
});

test('an empty list renders the label for its view', () => {
  const branchesList = makeList([], 10, BRANCHES_EMPTY);
  assert.deepEqual(rows(branchesList, 80), [' no branches found · press r to refresh']);
  assert.equal(branchesList.getSelected(), null);
  assert.equal(branchesList.handleMouse(click(0)), undefined);

  branchesList.handleInput('j');
  branchesList.handleInput(END);
  assert.equal(branchesList.getSelectedIndex(), 0);

  const tagsList = makeList([], 10, TAGS_EMPTY);
  assert.deepEqual(rows(tagsList, 80), [' no tags found · press r to refresh']);
});

test('every rendered line fits the width and a long name truncates with an ellipsis', () => {
  const list = makeList([
    ref('feature/a-rather-long-branch-name', 'branch', '1111111', { current: true }),
    ref('v1', 'tag', '2222222'),
  ]);

  for (const width of [20, 30, 40, 60, 80]) {
    for (const line of rows(list, width)) {
      assert.ok(visibleWidth(line) <= width, `width ${width}: "${line}"`);
    }
  }

  assert.equal(rows(list, 80)[1], '→ feature/a-rather-long-branch-name  1111111 · current');

  const [middle = ''] = rows(list, 40).slice(1, 2);
  assert.ok(middle.endsWith('…  1111111 · current'), middle);

  const [narrow = ''] = rows(list, 20).slice(1, 2);
  assert.ok(narrow.endsWith('…'), narrow);
  assert.equal(narrow.includes('1111111'), false, narrow);
});

test('a selected row is painted to the full width and other rows are not padded', () => {
  const list = makeList([ref('main', 'branch', '1111111'), ref('feat', 'branch', '2222222')]);
  const [selected = '', other = ''] = list.render(40).map(stripAnsi);

  assert.equal(visibleWidth(selected), 40);
  assert.equal(visibleWidth(other), visibleWidth('  feat  2222222'));
});
