import assert from 'node:assert/strict';
import test from 'node:test';

import { visibleWidth } from '@earendil-works/pi-tui';

import type { StatusEntry } from '../src/git.ts';
import {
  applyStatus,
  clearStatus,
  createState,
  openFileInTree,
  setStatus,
  showTree,
  type AppState,
} from '../src/state.ts';
import { error, meta, success } from '../src/theme.ts';
import { Footer } from '../src/ui/footer.ts';
import { Header, type TreeStats } from '../src/ui/header.ts';
import { FileList } from '../src/ui/list.ts';
import { renderLines, stripAnsi } from './helpers/render.ts';

const LIST_HINTS = 'space stage · a all · c commit · enter diff · tab files · p pull · P push · q quit';
const DIFF_HINTS = 'esc back · j/k scroll · tab files · p pull · P push · q quit';
const COMMIT_HINTS = 'enter commit · esc cancel';
const LOG_HINTS = 'esc dismiss · j/k scroll · q quit';
const TREE_HINTS = 'enter open · ←/→ fold · tab git · r refresh · q quit';
const FILE_HINTS = 'esc back · j/k scroll · tab git · q quit';
const NO_TREE_STATS: TreeStats = { files: 0, truncated: false };

function modified(path: string): StatusEntry {
  return { path, index: '.', worktree: 'M', untracked: false };
}

function staged(path: string): StatusEntry {
  return { path, index: 'M', worktree: '.', untracked: false };
}

function stateWith(entries: StatusEntry[]): AppState {
  const state = createState();
  state.mode = 'git';
  applyStatus(state, {
    root: '/tmp/repo',
    branch: 'main',
    ahead: 0,
    behind: 0,
    detached: false,
    unborn: false,
    entries,
    ignored: [],
  });
  return state;
}

function footerFor(state: AppState): Footer {
  return new Footer(state, {
    onSubmit: () => {},
    onCancel: () => {},
    stagedCount: () => state.staged.size,
    onBlocked: () => {},
  });
}

function headerFor(state: AppState, diffPath: string | null = null, stats: TreeStats = NO_TREE_STATS): Header {
  return new Header(state, { diffPath: () => diffPath, repoName: 'tde', treeStats: () => stats });
}

function hintLine(state: AppState): string {
  const lines = footerFor(state).render(120);
  return stripAnsi(lines[3] ?? '').trim();
}

test('the hint line follows the active view', () => {
  const state = stateWith([modified('a.txt')]);

  assert.equal(hintLine(state), LIST_HINTS);

  state.view = 'diff';
  assert.equal(hintLine(state), DIFF_HINTS);

  state.view = 'log';
  assert.equal(hintLine(state), LOG_HINTS);

  state.view = 'list';
  const footer = footerFor(state);
  footer.focused = true;
  assert.equal(stripAnsi(footer.render(120)[3] ?? '').trim(), COMMIT_HINTS);
});

test('the hint line follows the files tree and preview', () => {
  const state = stateWith([modified('a.txt')]);
  state.mode = 'files';

  assert.equal(hintLine(state), TREE_HINTS);

  openFileInTree(state, 'a.txt');
  assert.equal(hintLine(state), FILE_HINTS);

  showTree(state);
  assert.equal(hintLine(state), TREE_HINTS);
});

test('hint lines truncate at narrow widths', () => {
  const state = stateWith([modified('a.txt')]);

  for (const mode of ['git', 'files'] as const) {
    state.mode = mode;

    for (const width of [20, 30, 80, 120]) {
      const line = footerFor(state).render(width)[3] ?? '';
      assert.ok(visibleWidth(line) <= width, `${mode} width ${width}: "${stripAnsi(line)}"`);
    }
  }
});

test('status messages are painted by tone and cleared to neutral', () => {
  const state = stateWith([modified('a.txt')]);

  setStatus(state, 'success', 'committed abc1234');
  assert.ok(footerFor(state).render(80)[1]?.includes(success('committed abc1234')));

  setStatus(state, 'error', 'fatal: something broke');
  assert.ok(footerFor(state).render(80)[1]?.includes(error('fatal: something broke')));

  setStatus(state, 'neutral', 'nothing staged — press a to stage all');
  assert.ok(footerFor(state).render(80)[1]?.includes(meta('nothing staged — press a to stage all')));

  clearStatus(state);
  assert.equal(state.statusLine, '');
  assert.equal(state.statusTone, 'neutral');
  assert.equal(footerFor(state).render(80)[1], '');
});

test('the list header hides level arrows and colors the counts', () => {
  const state = stateWith([modified('a.txt'), staged('b.txt')]);

  assert.deepEqual(renderLines(headerFor(state), 80), [' main · 2 changed · 1 staged']);

  state.ahead = 2;
  state.behind = 1;
  assert.deepEqual(renderLines(headerFor(state), 80), [' main ↑2 ↓1 · 2 changed · 1 staged']);
});

test('the list header names a detached HEAD and an unborn branch', () => {
  const state = stateWith([]);
  state.detached = true;
  state.branch = 'abc1234';

  assert.deepEqual(renderLines(headerFor(state), 80), [' detached at abc1234 · 0 changed · 0 staged']);

  state.detached = false;
  state.unborn = true;
  state.branch = 'main';

  assert.deepEqual(renderLines(headerFor(state), 80), [' main · no commits yet']);
});

test('the header drops the counts block before truncating the branch', () => {
  const state = stateWith([modified('a.txt')]);
  state.branch = 'feature/a-branch-name-that-keeps-going';

  const lines = renderLines(headerFor(state), 30);

  assert.equal(lines.length, 1);
  assert.ok(visibleWidth(lines[0]) <= 30, `"${lines[0]}"`);
  assert.ok(!lines[0].includes('changed'), `"${lines[0]}"`);
  assert.ok(lines[0].endsWith('…'), `"${lines[0]}"`);
});

test('the diff header titles the file with its diff mode', () => {
  const state = stateWith([staged('src/x.ts'), modified('src/y.ts')]);
  state.view = 'diff';
  state.selected = 0;

  assert.deepEqual(renderLines(headerFor(state, 'src/x.ts'), 80), [' src/x.ts · staged']);
  assert.deepEqual(renderLines(headerFor(state, 'src/y.ts'), 80), [' src/y.ts · worktree']);
  assert.deepEqual(renderLines(headerFor(state, 'gone.ts'), 80), [' gone.ts']);
});

test('the files header names the repository and counts the loaded files', () => {
  const state = stateWith([]);
  state.mode = 'files';

  assert.deepEqual(renderLines(headerFor(state), 80), [' tde · 0 files']);
  assert.deepEqual(renderLines(headerFor(state, null, { files: 1, truncated: false }), 80), [' tde · 1 file']);
  assert.deepEqual(renderLines(headerFor(state, null, { files: 12, truncated: true }), 80), [
    ' tde · 12 files · truncated',
  ]);
});

test('the files header titles the open preview with its path', () => {
  const state = stateWith([]);
  state.mode = 'files';
  openFileInTree(state, 'src/main.ts');

  assert.deepEqual(renderLines(headerFor(state), 80), [' src/main.ts']);

  showTree(state);
  assert.deepEqual(renderLines(headerFor(state), 80), [' tde · 0 files']);
});

test('status words appear only at 50 columns or wider and rows truncate with an ellipsis', () => {
  const path = 'src/deeply/nested/path/that/keeps/going/and/going.txt';
  const state = stateWith([modified(path)]);

  for (const width of [20, 30, 40, 80, 120]) {
    const list = new FileList({ visibleRows: () => 5 });
    list.setFiles(state.files, state.staged, state.selected);

    const [line = ''] = renderLines(list, width).map((row) => row.trimEnd());
    assert.ok(visibleWidth(line) <= width, `width ${width}: "${line}"`);

    if (width >= 50) {
      assert.ok(line.endsWith('modified'), `width ${width}: "${line}"`);
      continue;
    }

    assert.ok(!line.includes('modified'), `width ${width}: "${line}"`);
    assert.ok(line.endsWith('…'), `width ${width}: "${line}"`);
  }
});

test('clicking the footer focuses the commit box and accepts typing', () => {
  const footer = footerFor(stateWith([modified('a.txt')]));

  const result = footer.handleMouse({
    type: 'press',
    button: 'left',
    x: 5,
    y: 0,
    screenX: 5,
    screenY: 17,
    width: 80,
    height: 4,
    shift: false,
    alt: false,
    ctrl: false,
  });

  assert.equal(result?.focus, true);

  footer.focused = true;
  footer.handleInput('x');
  assert.ok(stripAnsi(footer.render(80)[0] ?? '').includes('x'));
});
