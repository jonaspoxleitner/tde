import assert from 'node:assert/strict';
import test from 'node:test';

import type { Status, StatusEntry } from '../src/git.ts';
import type { Ref, RefKind } from '../src/refs.ts';
import {
  applyRefs,
  applyStatus,
  applyWorktrees,
  closeArgs,
  closeCreate,
  createState,
  getScriptArgs,
  openArgs,
  openCreate,
  openFileInTree,
  selectRef,
  selectScript,
  selectTree,
  selectWorktree,
  setGitView,
  setMode,
  setScriptArgs,
  showScriptList,
  showScriptRun,
  showTree,
  toggleDir,
  type AppState,
} from '../src/state.ts';
import type { Worktree } from '../src/worktrees.ts';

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

function worktree(path: string, branch: string | null, extra: Partial<Worktree> = {}): Worktree {
  return { path, head: '1111111', branch, main: false, locked: null, prunable: null, bare: false, ...extra };
}

function ref(shortName: string, kind: RefKind, extra: Partial<Ref> = {}): Ref {
  return {
    name: `refs/${kind}/${shortName}`,
    shortName,
    kind,
    sha: '1111111',
    current: false,
    upstream: null,
    ...extra,
  };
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

test('the pane opens on the files tree', () => {
  const state = createState();

  assert.equal(state.mode, 'files');
  assert.equal(state.treeView, 'tree');
  assert.equal(state.filePath, null);
  assert.deepEqual([...state.treeExpanded], []);
});

test('switching tabs restores the view each tab was left in', () => {
  const state = createState();
  state.view = 'diff';

  setMode(state, 'files');
  assert.equal(state.view, 'diff');

  setMode(state, 'git');
  assert.equal(state.view, 'diff');

  openFileInTree(state, 'src/main.ts');
  setMode(state, 'git');
  setMode(state, 'files');
  assert.equal(state.treeView, 'file');
  assert.equal(state.filePath, 'src/main.ts');
});

test('the scripts tab starts on its list with no selection and no arguments', () => {
  const state = createState();

  assert.equal(state.scriptSelected, null);
  assert.equal(state.scriptView, 'list');
  assert.deepEqual([...state.scriptArgs], []);
});

test('the scripts tab keeps its own selection across tab switches', () => {
  const state = createState();

  setMode(state, 'scripts');
  selectScript(state, 'make:Makefile:test');
  setMode(state, 'git');
  setMode(state, 'scripts');

  assert.equal(state.scriptSelected, 'make:Makefile:test');
});

test('remembered arguments are kept per entry across tab switches', () => {
  const state = createState();

  setScriptArgs(state, 'shell:scripts/build.sh', '--fast');
  setScriptArgs(state, 'make:Makefile:test', '-v "a b"');

  setMode(state, 'scripts');
  setMode(state, 'git');
  setMode(state, 'scripts');

  assert.equal(getScriptArgs(state, 'shell:scripts/build.sh'), '--fast');
  assert.equal(getScriptArgs(state, 'make:Makefile:test'), '-v "a b"');
  assert.equal(getScriptArgs(state, 'shell:scripts/other.sh'), '');

  setScriptArgs(state, 'shell:scripts/build.sh', '  ');
  assert.equal(getScriptArgs(state, 'shell:scripts/build.sh'), '');
});

test('the args bar and the run view switch the scripts view', () => {
  const state = createState();

  assert.equal(state.argsOpen, false);
  assert.equal(state.scriptView, 'list');

  openArgs(state);
  assert.equal(state.argsOpen, true);

  closeArgs(state);
  assert.equal(state.argsOpen, false);

  openArgs(state);
  showScriptRun(state);
  assert.equal(state.scriptView, 'run');
  assert.equal(state.argsOpen, false);

  showScriptList(state);
  assert.equal(state.scriptView, 'list');
});

test('opening a file selects it and esc returns to the tree with the same path', () => {
  const state = createState();

  openFileInTree(state, 'src/tree.ts');
  assert.equal(state.treeSelected, 'src/tree.ts');
  assert.equal(state.filePath, 'src/tree.ts');
  assert.equal(state.treeView, 'file');

  selectTree(state, 'README.md');
  showTree(state);

  assert.equal(state.treeView, 'tree');
  assert.equal(state.filePath, 'src/tree.ts');
  assert.equal(state.treeSelected, 'README.md');
});

test('expanding a directory records it and collapsing drops its descendants', () => {
  const state = createState();

  toggleDir(state, 'src', true);
  toggleDir(state, 'src/ui', true);
  toggleDir(state, 'src/ui/tabs', true);
  toggleDir(state, 'docs', true);

  assert.deepEqual([...state.treeExpanded], ['src', 'src/ui', 'src/ui/tabs', 'docs']);

  toggleDir(state, 'src', false);
  assert.deepEqual([...state.treeExpanded], ['docs']);

  toggleDir(state, 'docs', false);
  assert.deepEqual([...state.treeExpanded], []);
});

test('the pane starts outside a linked worktree with an empty worktree list', () => {
  const state = createState();

  assert.equal(state.inWorktree, false);
  assert.deepEqual(state.worktrees, []);
  assert.equal(state.worktreeSelected, 0);

  assert.equal(createState({ inWorktree: true }).inWorktree, true);
});

test('applyWorktrees keeps the selected checkout when it survives and clamps otherwise', () => {
  const state = createState();
  const main = worktree('/repo', 'main', { main: true });
  const feat = worktree('/repo-worktrees/feat/x', 'feat/x');

  applyWorktrees(state, [main, feat]);
  assert.equal(state.worktrees.length, 2);
  assert.equal(state.worktreeSelected, 0);

  selectWorktree(state, 1);
  applyWorktrees(state, [feat]);

  assert.equal(state.worktreeSelected, 0);
  assert.equal(state.worktrees[state.worktreeSelected]?.path, '/repo-worktrees/feat/x');
});

test('applyWorktrees clamps a stale index to the new list and resets on an empty one', () => {
  const state = createState();

  applyWorktrees(state, [worktree('/repo', 'main'), worktree('/a', 'a'), worktree('/b', 'b')]);
  selectWorktree(state, 2);

  applyWorktrees(state, [worktree('/repo', 'main')]);
  assert.equal(state.worktreeSelected, 0);

  applyWorktrees(state, []);
  assert.equal(state.worktreeSelected, 0);
});

test('selectWorktree ignores an empty list and clamps both ends', () => {
  const state = createState();

  selectWorktree(state, 3);
  assert.equal(state.worktreeSelected, 0);

  applyWorktrees(state, [worktree('/repo', 'main'), worktree('/a', 'a')]);

  selectWorktree(state, 9);
  assert.equal(state.worktreeSelected, 1);

  selectWorktree(state, -4);
  assert.equal(state.worktreeSelected, 0);
});

test('the create bar opens and closes on its own flag', () => {
  const state = createState();

  assert.equal(state.createOpen, false);

  openCreate(state);
  assert.equal(state.createOpen, true);

  closeCreate(state);
  assert.equal(state.createOpen, false);
});

test('the git tab starts on Changes with no refs and no selection', () => {
  const state = createState();

  assert.equal(state.gitView, 'changes');
  assert.deepEqual(state.branchRefs, []);
  assert.deepEqual(state.tagRefs, []);
  assert.equal(state.branchSelected, null);
  assert.equal(state.tagSelected, null);

  setGitView(state, 'branches');
  assert.equal(state.gitView, 'branches');

  setMode(state, 'files');
  setMode(state, 'git');
  assert.equal(state.gitView, 'branches');
});

test('applyRefs splits branches and remotes from tags', () => {
  const state = createState();

  applyRefs(state, [ref('main', 'branch', { current: true }), ref('origin/main', 'remote'), ref('v1', 'tag')]);

  assert.deepEqual(
    state.branchRefs.map((entry) => entry.shortName),
    ['main', 'origin/main'],
  );
  assert.deepEqual(
    state.tagRefs.map((entry) => entry.shortName),
    ['v1'],
  );
});

test('applyRefs starts on the current branch and the first tag', () => {
  const state = createState();

  applyRefs(state, [
    ref('feat', 'branch'),
    ref('main', 'branch', { current: true }),
    ref('v2', 'tag'),
    ref('v1', 'tag'),
  ]);

  assert.equal(state.branchSelected, 'main');
  assert.equal(state.tagSelected, 'v2');
});

test('applyRefs keeps the selected refs across a reload and falls back when one disappears', () => {
  const state = createState();

  applyRefs(state, [ref('main', 'branch', { current: true }), ref('feat', 'branch'), ref('v1', 'tag')]);
  selectRef(state, 'branches', 'feat');
  selectRef(state, 'tags', 'v1');

  applyRefs(state, [ref('feat', 'branch'), ref('main', 'branch', { current: true }), ref('v1', 'tag')]);
  assert.equal(state.branchSelected, 'feat');
  assert.equal(state.tagSelected, 'v1');

  applyRefs(state, [ref('main', 'branch', { current: true })]);
  assert.equal(state.branchSelected, 'main');
  assert.equal(state.tagSelected, null);
});

test('selectRef records a selection per view and applyRefs on an empty list clears it', () => {
  const state = createState();

  selectRef(state, 'branches', 'feat');
  selectRef(state, 'tags', 'v1');

  assert.equal(state.branchSelected, 'feat');
  assert.equal(state.tagSelected, 'v1');

  applyRefs(state, []);

  assert.equal(state.branchSelected, null);
  assert.equal(state.tagSelected, null);
});
