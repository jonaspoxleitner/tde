import assert from 'node:assert/strict';
import test from 'node:test';

import { visibleWidth, type TuiMouseEvent } from '@earendil-works/pi-tui';

import type { StatusEntry } from '../src/git.ts';
import { applyStatus, createState, type AppState } from '../src/state.ts';
import { ArgsBar } from '../src/ui/args-bar.ts';
import { Footer } from '../src/ui/footer.ts';
import { Header } from '../src/ui/header.ts';
import { FileList } from '../src/ui/list.ts';
import { TAB_BAR_HEIGHT } from '../src/ui/tabs.ts';
import { TreePane } from '../src/ui/tree.ts';
import { renderLines } from './helpers/render.ts';
import { stubTui } from './helpers/tui.ts';

const HOME = '\x1b[H';
const END = '\x1b[F';
const SHIFT_ENTER = '\x1b[13;2u';
const PAGE_UP = '\x1b[5~';
const PAGE_DOWN = '\x1b[6~';
const CTRL_HOME = '\x1b[1;5H';
const CTRL_END = '\x1b[1;5F';

function changed(path: string): StatusEntry {
  return { path, index: 'M', worktree: '.', untracked: false };
}

function modified(path: string): StatusEntry {
  return { path, index: '.', worktree: 'M', untracked: false };
}

function untracked(path: string): StatusEntry {
  return { path, index: '?', worktree: '?', untracked: true };
}

function names(count: number, prefix: string): StatusEntry[] {
  return Array.from({ length: count }, (_, index) => {
    return modified(`${prefix}-${String(index).padStart(2, '0')}.txt`);
  });
}

function stagedOf(files: readonly StatusEntry[]): ReadonlySet<string> {
  return new Set(files.filter((entry) => entry.index === 'M').map((entry) => entry.path));
}

function makeList(files: readonly StatusEntry[], visibleRows: number): FileList {
  const list = new FileList({ visibleRows: () => visibleRows });
  list.setFiles(files, stagedOf(files), 0);
  return list;
}

function rows(list: FileList, width: number): string[] {
  return renderLines(list, width).map((line) => line.trimEnd());
}

function click(x: number, y: number): TuiMouseEvent {
  return {
    type: 'click',
    button: 'left',
    x,
    y,
    screenX: x,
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
  return { ...click(1, 0), type: 'wheel', button: 'none', wheelDelta: delta };
}

function assertCursorVisible(list: FileList): void {
  const { startIndex, endIndex } = list.getVisibleRange();
  const row = list.selectedRow;

  assert.ok(startIndex <= row, `row ${row} is above window start ${startIndex}`);
  assert.ok(row < endIndex, `row ${row} is below window end ${endIndex}`);
  assert.ok(endIndex - startIndex <= list.maxVisible, `window ${startIndex}..${endIndex} too tall`);
}

function footerFor(state: AppState): Footer {
  return new Footer(state, {
    tui: stubTui(),
    argsBar: new ArgsBar(),
    createBar: new ArgsBar(),
    onSubmit: () => {},
    onCancel: () => {},
    stagedCount: () => state.staged.size,
    onBlocked: () => {},
    suggest: () => {},
    suggestEnabled: () => true,
    openEnabled: () => true,
    suggesting: () => state.suggesting,
    onCancelSuggest: () => {},
  });
}

function headerFor(state: AppState): Header {
  return new Header(state, {
    diffPath: () => null,
    repoName: 'repo',
    treeStats: () => ({ files: 0, truncated: false }),
    scriptStats: () => ({ scripts: 0, targets: 0, truncated: false }),
    scriptRun: () => null,
  });
}

test('the window keeps the selected row visible while moving down', () => {
  const list = makeList(names(50, 'file'), 8);

  for (let step = 0; step < 45; step += 1) {
    list.handleInput('j');
    assertCursorVisible(list);
  }

  assert.equal(list.getSelectedIndex(), 45);
});

test('the window keeps the selected row visible while moving up', () => {
  const list = makeList(names(50, 'file'), 8);
  list.handleInput(END);

  for (let step = 0; step < 45; step += 1) {
    list.handleInput('k');
    assertCursorVisible(list);
  }

  assert.equal(list.getSelectedIndex(), 4);
});

test('home and end select the first and last file rows', () => {
  const list = makeList(names(30, 'file'), 6);

  list.handleInput(END);
  assert.equal(list.getSelectedIndex(), 29);
  assertCursorVisible(list);

  list.handleInput(HOME);
  assert.equal(list.getSelectedIndex(), 0);
  assert.equal(list.startIndex, 0);
});

test('page keys move by one window and clamp at both ends', () => {
  const list = makeList(names(30, 'file'), 6);

  list.handleInput(PAGE_DOWN);
  assert.equal(list.getSelectedIndex(), 5);
  assertCursorVisible(list);

  list.handleInput(PAGE_DOWN);
  list.handleInput(PAGE_DOWN);
  list.handleInput(PAGE_DOWN);
  list.handleInput(PAGE_DOWN);
  list.handleInput(PAGE_DOWN);
  list.handleInput(PAGE_DOWN);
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

test('the window start follows a resize', () => {
  let visibleRows = 20;
  const list = new FileList({ visibleRows: () => visibleRows });
  const files = names(40, 'file');
  list.setFiles(files, stagedOf(files), 0);

  list.handleInput(END);
  assert.equal(list.startIndex, 20);

  visibleRows = 5;
  assertCursorVisible(list);
  assert.equal(list.startIndex, 35);
});

test('the cursor stays in view across the untracked heading', () => {
  const files = [...names(20, 'file'), untracked('new-a.txt'), untracked('new-b.txt')];
  const list = makeList(files, 4);

  for (let step = 0; step < 30; step += 1) {
    list.handleInput('j');
    assertCursorVisible(list);
  }

  assert.equal(list.getSelectedIndex(), 21);
  list.handleInput('k');
  assert.equal(list.getSelectedIndex(), 20);
});

test('the selected row is marked by a cursor gutter, the rest align to it', () => {
  const list = makeList([modified('a.txt'), modified('b.txt')], 10);

  assert.deepEqual(rows(list, 80), [
    `→ ▢ M a.txt${' '.repeat(80 - 11 - 2 - 8)}  modified`,
    `  ▢ M b.txt${' '.repeat(80 - 11 - 2 - 8)}  modified`,
  ]);
});

test('rows carry a checkbox, status code and path with a group count', () => {
  const files = [changed('staged.txt'), modified('modified.txt'), untracked('untracked.txt')];
  const list = makeList(files, 10);

  assert.deepEqual(rows(list, 80), [
    `→ ▣ M staged.txt${' '.repeat(80 - 16 - 2 - 8)}  modified`,
    `  ▢ M modified.txt${' '.repeat(80 - 18 - 2 - 8)}  modified`,
    ' untracked (1)',
    `  ▢ ? untracked.txt${' '.repeat(80 - 19 - 2 - 9)}  untracked`,
  ]);
});

test('status words are dropped below 50 columns so the path wins', () => {
  const list = makeList([modified('a.txt')], 10);

  assert.deepEqual(rows(list, 50), ['→ ▢ M a.txt' + ' '.repeat(50 - 11 - 2 - 8) + '  modified']);
  assert.deepEqual(rows(list, 49), ['→ ▢ M a.txt']);
  assert.deepEqual(rows(list, 40), ['→ ▢ M a.txt']);
});

test('long paths truncate with an ellipsis instead of overflowing', () => {
  const path = 'a/deeply/nested/path/that/keeps/going/and/going.txt';
  const list = makeList([modified(path)], 10);

  for (const width of [20, 30, 40]) {
    const [line] = renderLines(list, width).map((row) => row.trimEnd());
    assert.ok(visibleWidth(line) <= width, `width ${width}: "${line}"`);
    assert.ok(line.endsWith('…'), `width ${width}: "${line}"`);
  }
});

test('an empty working tree shows the clean line and a quit hint', () => {
  const list = makeList([], 10);

  assert.deepEqual(rows(list, 80), [' ✓ nothing to commit', ' q quit']);
});

test('space toggles the selected file, a stages every file and A unstages every file', () => {
  const calls: string[] = [];
  const list = new FileList({
    visibleRows: () => 10,
    onToggle: (path) => calls.push(`toggle ${path}`),
    onStageAll: () => calls.push('stage all'),
    onUnstageAll: () => calls.push('unstage all'),
  });
  list.setFiles([modified('a.txt'), modified('b.txt')], new Set(), 0);

  list.handleInput(' ');
  list.handleInput('j');
  list.handleInput(' ');
  list.handleInput('a');
  list.handleInput('A');

  assert.deepEqual(calls, ['toggle a.txt', 'toggle b.txt', 'stage all', 'unstage all']);
});

test('a click on the checkbox column toggles instead of opening', () => {
  const calls: string[] = [];
  const list = new FileList({
    visibleRows: () => 10,
    onToggle: (path) => calls.push(`toggle ${path}`),
    onOpen: (path) => calls.push(`open ${path}`),
  });
  list.setFiles([modified('a.txt'), modified('b.txt')], new Set(), 0);

  assert.deepEqual(list.handleMouse(click(2, 0)), { handled: true, focus: true });
  assert.deepEqual(list.handleMouse(click(12, 1)), { handled: true, focus: true });

  assert.deepEqual(calls, ['toggle a.txt', 'open b.txt']);
  assert.equal(list.getSelectedIndex(), 1);
});

test('a click on the cursor gutter opens the file', () => {
  const calls: string[] = [];
  const list = new FileList({
    visibleRows: () => 10,
    onToggle: (path) => calls.push(`toggle ${path}`),
    onOpen: (path) => calls.push(`open ${path}`),
  });
  list.setFiles([modified('a.txt'), modified('b.txt')], new Set(), 0);

  assert.deepEqual(list.handleMouse(click(1, 0)), { handled: true, focus: true });
  assert.deepEqual(calls, ['open a.txt']);
});

test('the mouse wheel moves the selected file by the reported lines, skipping group headings', () => {
  const moves: number[] = [];
  const list = new FileList({ visibleRows: () => 10, onMove: (index) => moves.push(index) });
  list.setFiles([modified('a.txt'), modified('b.txt'), untracked('new.txt')], new Set(), 0);

  assert.deepEqual(list.handleMouse(wheel(2)), { handled: true, render: true });
  assert.equal(list.getSelectedFile()?.path, 'new.txt');
  assert.deepEqual(list.handleMouse(wheel(-1)), { handled: true, render: true });
  assert.equal(list.getSelectedFile()?.path, 'b.txt');
  assert.deepEqual(list.handleMouse(wheel(-9)), { handled: true, render: true });
  assert.equal(list.getSelectedFile()?.path, 'a.txt');
  assert.deepEqual(list.handleMouse(wheel(-1)), { handled: true, render: false });
  assert.deepEqual(moves, [2, 1, 0]);
  assert.equal(list.handleMouse({ ...wheel(1), wheelDelta: 0 }), undefined);
});

test('a click on a group heading or outside the rows is ignored', () => {
  const calls: string[] = [];
  const list = new FileList({
    visibleRows: () => 10,
    onToggle: (path) => calls.push(`toggle ${path}`),
    onOpen: (path) => calls.push(`open ${path}`),
  });
  list.setFiles([modified('a.txt'), untracked('new.txt')], new Set(), 0);

  assert.equal(list.handleMouse(click(1, 1)), undefined);
  assert.equal(list.handleMouse(click(1, 9)), undefined);
  assert.deepEqual(calls, []);
});

test('every pane row fits the given width', () => {
  const entries = [changed('a/deeply/nested/path/that/keeps/going.txt'), modified('x.txt'), untracked('new file.txt')];
  const state = createState();
  state.mode = 'git';
  applyStatus(state, {
    root: '/tmp/repo',
    branch: 'feature/a-branch-name-that-is-long',
    ahead: 12,
    behind: 7,
    detached: false,
    unborn: false,
    entries,
    ignored: [],
  });
  state.statusLine = 'fatal: something went wrong while reading the working tree';
  state.statusTone = 'error';

  for (const width of [20, 30, 40, 80, 120]) {
    const list = new FileList({ visibleRows: () => 5 });
    list.setFiles(state.files, state.staged, state.selected);

    const lines = [...headerFor(state).render(width), ...list.render(width), ...footerFor(state).render(width)];

    for (const line of lines) {
      assert.ok(visibleWidth(line) <= width, `width ${width}: "${line}" is ${visibleWidth(line)} wide`);
    }
  }
});

function repoState(entries: readonly StatusEntry[]): AppState {
  const state = createState();
  state.mode = 'git';
  applyStatus(state, {
    root: '/tmp/repo',
    branch: 'main',
    ahead: 0,
    behind: 0,
    detached: false,
    unborn: false,
    entries: [...entries],
    ignored: [],
  });
  return state;
}

test('a second draft line shrinks each pane window without clipping its last row', () => {
  const files = names(40, 'file');
  const state = repoState(files);

  const header = headerFor(state);
  const footer = footerFor(state);
  const paneRows = (): number => 24 - TAB_BAR_HEIGHT - header.height - footer.height - 1;

  const list = new FileList({ visibleRows: paneRows });
  list.setFiles(state.files, state.staged, state.selected);

  const tree = new TreePane({ visibleRows: paneRows });
  tree.setChildren(
    '',
    files.map((entry) => ({ name: entry.path, path: entry.path, kind: 'file' })),
    false,
  );

  const shortRows = paneRows();
  assert.equal(list.render(80).length, shortRows);
  assert.equal(tree.render(80).length, shortRows);

  footer.focused = true;
  for (const char of 'test: spike') footer.handleInput(char);
  footer.handleInput(SHIFT_ENTER);
  for (const char of 'body one') footer.handleInput(char);

  assert.equal(footer.height, 6);
  assert.equal(paneRows(), shortRows - 1);

  list.handleInput(END);
  tree.handleInput(END);

  const listRows = renderLines(list, 80);
  const treeRows = renderLines(tree, 80);

  assert.equal(listRows.length, paneRows());
  assert.equal(treeRows.length, paneRows());
  assert.ok(listRows.at(-1)?.includes('file-39.txt'), `list last row: "${listRows.at(-1)}"`);
  assert.ok(treeRows.at(-1)?.includes('file-39.txt'), `tree last row: "${treeRows.at(-1)}"`);
});

test('hiding the commit box gives its three rows back to the panes', () => {
  const files = names(40, 'file');
  const state = repoState(files);
  const header = headerFor(state);
  const footer = footerFor(state);
  const paneRows = (): number => 24 - TAB_BAR_HEIGHT - header.height - footer.height - 1;

  const list = new FileList({ visibleRows: paneRows });
  list.setFiles(state.files, state.staged, state.selected);

  const tree = new TreePane({ visibleRows: paneRows });
  tree.setChildren(
    '',
    files.map((entry) => ({ name: entry.path, path: entry.path, kind: 'file' })),
    false,
  );

  assert.equal(footer.height, 5);
  const withBox = paneRows();
  assert.equal(list.render(80).length, withBox);
  assert.equal(tree.render(80).length, withBox);

  state.mode = 'files';

  assert.equal(footer.height, 2);
  assert.equal(paneRows(), withBox + 3);
  assert.equal(renderLines(list, 80).length, paneRows());
  assert.equal(renderLines(tree, 80).length, paneRows());
});
