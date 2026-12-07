import assert from 'node:assert/strict';
import test from 'node:test';

import { visibleWidth, type TuiMouseEvent } from '@earendil-works/pi-tui';

import { accent, label, selectedRow } from '../src/theme.ts';
import { cycleTab, TabBar, visibleTabs, type Tab } from '../src/ui/tabs.ts';
import { renderLines, stripAnsi } from './helpers/render.ts';

const FILES_X = 2;
const SEPARATOR_X = 6;
const GIT_X = 10;
const WORKTREES_X = 16;
const SCRIPTS_X = 28;

function click(x: number): TuiMouseEvent {
  return {
    type: 'click',
    button: 'left',
    x,
    y: 0,
    screenX: x,
    screenY: 0,
    width: 80,
    height: 1,
    shift: false,
    alt: false,
    ctrl: false,
  };
}

test('renders all four tabs and paints the active one', () => {
  const bar = new TabBar();

  assert.deepEqual(renderLines(bar, 80), [' Files | Git | Worktrees | Scripts']);
  assert.ok(bar.render(80)[0]?.includes(selectedRow(accent('Files'))));
  assert.ok(bar.render(80)[0]?.includes(label('Git')));
  assert.ok(bar.render(80)[0]?.includes(label('Worktrees')));
  assert.ok(bar.render(80)[0]?.includes(label('Scripts')));

  bar.setActive('worktrees');

  assert.ok(bar.render(80)[0]?.includes(label('Files')));
  assert.ok(bar.render(80)[0]?.includes(label('Git')));
  assert.ok(bar.render(80)[0]?.includes(selectedRow(accent('Worktrees'))));
  assert.ok(bar.render(80)[0]?.includes(label('Scripts')));
});

test('tab cycles Files, Git, Worktrees, Scripts and shift+tab reverses it', () => {
  const all = visibleTabs(false);

  assert.equal(cycleTab('files', 1, all), 'git');
  assert.equal(cycleTab('git', 1, all), 'worktrees');
  assert.equal(cycleTab('worktrees', 1, all), 'scripts');
  assert.equal(cycleTab('scripts', 1, all), 'files');

  assert.equal(cycleTab('files', -1, all), 'scripts');
  assert.equal(cycleTab('scripts', -1, all), 'worktrees');
  assert.equal(cycleTab('worktrees', -1, all), 'git');
  assert.equal(cycleTab('git', -1, all), 'files');
});

test('a linked worktree drops the Worktrees label and cycles past it in both directions', () => {
  const visible = visibleTabs(true);
  const bar = new TabBar();
  bar.setVisible(visible);

  assert.deepEqual(visible, ['files', 'git', 'scripts']);
  assert.deepEqual(renderLines(bar, 80), [' Files | Git | Scripts']);

  assert.equal(cycleTab('files', 1, visible), 'git');
  assert.equal(cycleTab('git', 1, visible), 'scripts');
  assert.equal(cycleTab('scripts', 1, visible), 'files');

  assert.equal(cycleTab('files', -1, visible), 'scripts');
  assert.equal(cycleTab('scripts', -1, visible), 'git');
  assert.equal(cycleTab('git', -1, visible), 'files');
});

test('clicking a tab label selects it and clicking the gap does nothing', () => {
  const bar = new TabBar();
  const selected: Tab[] = [];
  bar.onSelect = (tab) => selected.push(tab);

  assert.equal(bar.handleMouse(click(FILES_X))?.handled, true);
  assert.equal(bar.handleMouse(click(SEPARATOR_X)), undefined);
  assert.equal(bar.handleMouse(click(GIT_X))?.handled, true);
  assert.equal(bar.handleMouse(click(WORKTREES_X))?.handled, true);
  assert.equal(bar.handleMouse(click(SCRIPTS_X))?.handled, true);

  assert.deepEqual(selected, ['files', 'git', 'worktrees', 'scripts']);
});

test('a hidden Worktrees label leaves no click target behind', () => {
  const bar = new TabBar();
  const selected: Tab[] = [];
  bar.onSelect = (tab) => selected.push(tab);
  bar.setVisible(visibleTabs(true));

  assert.equal(bar.handleMouse(click(WORKTREES_X))?.handled, true);
  assert.equal(bar.handleMouse(click(SEPARATOR_X)), undefined);

  assert.deepEqual(selected, ['scripts']);
});

test('non-click mouse events are ignored', () => {
  const bar = new TabBar();
  let selected = 0;
  bar.onSelect = () => (selected += 1);

  assert.equal(bar.handleMouse({ ...click(FILES_X), type: 'press' }), undefined);
  assert.equal(selected, 0);
});

test('the tab row fits narrow widths and truncates labels with an ellipsis', () => {
  for (const width of [20, 30, 40, 80, 120]) {
    const [line = ''] = new TabBar().render(width);
    assert.ok(visibleWidth(line) <= width, `width ${width}: "${line}"`);
  }

  const [narrow = ''] = new TabBar().render(5);
  assert.equal(stripAnsi(narrow), ' Fil…');
  assert.ok(visibleWidth(narrow) <= 5);
});
