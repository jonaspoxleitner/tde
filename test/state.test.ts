import assert from 'node:assert/strict';
import test from 'node:test';

import type { Status, StatusEntry } from '../src/git.ts';
import { applyStatus, createState, type AppState } from '../src/state.ts';

function changed(path: string): StatusEntry {
  return { path, index: 'M', worktree: '.', untracked: false };
}

function modified(path: string): StatusEntry {
  return { path, index: '.', worktree: 'M', untracked: false };
}

function untracked(path: string): StatusEntry {
  return { path, index: '?', worktree: '?', untracked: true };
}

function status(entries: StatusEntry[]): Status {
  return {
    root: '/tmp/repo',
    branch: 'main',
    ahead: 2,
    behind: 1,
    detached: false,
    unborn: false,
    entries,
    ignored: [],
  };
}

function stateWith(entries: StatusEntry[], selected: number): AppState {
  const state = createState();
  applyStatus(state, status(entries));
  state.selected = selected;
  return state;
}

test('refresh copies branch, ahead, behind and staged state', () => {
  const state = createState();

  const entries = [changed('staged.txt'), modified('modified.txt'), untracked('new.txt')];
  applyStatus(state, status(entries));

  assert.equal(state.branch, 'main');
  assert.equal(state.ahead, 2);
  assert.equal(state.behind, 1);
  assert.deepEqual([...state.staged], ['staged.txt']);
});

test('refresh keeps the selected file when the list order changes', () => {
  const state = stateWith([modified('a.txt'), modified('b.txt'), modified('c.txt')], 1);

  applyStatus(state, status([modified('z.txt'), modified('c.txt'), modified('b.txt')]));

  assert.equal(state.files[state.selected]?.path, 'b.txt');
});

test('refresh falls back to the nearest index when the selected file disappears', () => {
  const state = stateWith([modified('a.txt'), modified('b.txt'), modified('c.txt')], 1);

  applyStatus(state, status([modified('a.txt'), modified('c.txt')]));

  assert.equal(state.selected, 1);
  assert.equal(state.files[state.selected]?.path, 'c.txt');
});

test('refresh clamps the fallback index when the list shrinks', () => {
  const state = stateWith([modified('a.txt'), modified('b.txt'), modified('c.txt')], 2);

  applyStatus(state, status([modified('a.txt')]));

  assert.equal(state.selected, 0);
});

test('refresh groups untracked files after tracked changes', () => {
  const state = createState();

  applyStatus(state, status([untracked('new.txt'), modified('b.txt'), changed('a.txt')]));

  assert.deepEqual(
    state.files.map((entry) => entry.path),
    ['b.txt', 'a.txt', 'new.txt'],
  );
  assert.equal(state.selected, 0);
});
