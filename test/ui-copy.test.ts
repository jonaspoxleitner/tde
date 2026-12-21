import assert from 'node:assert/strict';
import test from 'node:test';

import { visibleWidth, type TuiMouseEvent } from '@earendil-works/pi-tui';

import type { StatusEntry } from '../src/git.ts';
import type { Ref, RefKind } from '../src/refs.ts';
import {
  applyStatus,
  clearStatus,
  closeArgs,
  closeCreate,
  createState,
  openArgs,
  openCreate,
  openFileInTree,
  setStatus,
  showTree,
  type AppState,
} from '../src/state.ts';
import { error, meta, success } from '../src/theme.ts';
import { ArgsBar } from '../src/ui/args-bar.ts';
import { Footer } from '../src/ui/footer.ts';
import { Header, type ScriptStats, type TreeStats } from '../src/ui/header.ts';
import type { RunSummary } from '../src/ui/run-view.ts';
import { FileList } from '../src/ui/list.ts';
import { renderLines, stripAnsi } from './helpers/render.ts';
import { stubTui } from './helpers/tui.ts';

const LIST_HINTS =
  'space stage · a all · A unstage · c commit · enter diff · o open · tab files · p pull · P push · q quit';
const LIST_HINTS_OFF = 'space stage · a all · A unstage · c commit · enter diff · tab files · p pull · P push · q quit';
const DIFF_HINTS = 'esc back · j/k scroll · pageup/pagedown page · o open · tab files · p pull · P push · q quit';
const DIFF_HINTS_OFF = 'esc back · j/k scroll · pageup/pagedown page · tab files · p pull · P push · q quit';
const COMMIT_HINTS = 'enter commit · shift+enter newline · esc cancel · ctrl+g suggest';
const SUGGEST_HINTS = 'esc cancel · suggesting commit message…';
const LOG_HINTS = 'esc/q back · j/k scroll · pageup/pagedown page';
const TREE_HINTS = 'enter open · o open · ←/→ fold · tab git · r refresh · q quit';
const TREE_HINTS_OFF = 'enter open · ←/→ fold · tab git · r refresh · q quit';
const FILE_HINTS = 'esc back · j/k scroll · pageup/pagedown page · o open · tab git · q quit';
const FILE_HINTS_OFF = 'esc back · j/k scroll · pageup/pagedown page · tab git · q quit';
const SCRIPTS_HINTS = 'enter args · j/k move · tab files · r rescan · q quit';
const REF_HINTS = 'enter checkout · j/k move · h/l section · r refresh · q quit';
const ARGS_HINTS = 'enter run · esc close';
const ARGS_HINTS_COMPLETE = 'enter run · tab complete · esc close';
const RUN_HINTS = 'esc back/cancel · j/k scroll · pageup/pagedown page';
const WORKTREES_HINTS = 'n new worktree · o open · j/k move · tab files · r refresh · q quit';
const WORKTREES_HINTS_OFF = 'n new worktree · j/k move · tab files · r refresh · q quit';
const CREATE_HINTS = 'enter create · esc close';
const NO_TREE_STATS: TreeStats = { files: 0, truncated: false };
const NO_SCRIPT_STATS: ScriptStats = { scripts: 0, targets: 0, truncated: false };
const SHIFT_ENTER = '\x1b[13;2u';

function modified(path: string): StatusEntry {
  return { path, index: '.', worktree: 'M', untracked: false };
}

function staged(path: string): StatusEntry {
  return { path, index: 'M', worktree: '.', untracked: false };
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

function footerFor(state: AppState, argsBar = new ArgsBar(), createBar = new ArgsBar(), openEnabled = true): Footer {
  return new Footer(state, {
    tui: stubTui(),
    argsBar,
    createBar,
    onSubmit: () => {},
    onCancel: () => {},
    stagedCount: () => state.staged.size,
    onBlocked: () => {},
    suggest: () => {},
    suggestEnabled: () => true,
    openEnabled: () => openEnabled,
    suggesting: () => state.suggesting,
    onCancelSuggest: () => {},
  });
}

function footerLines(state: AppState, width = 120): readonly string[] {
  return footerFor(state).render(width);
}

const STATUS_ROW = 3;

function headerFor(
  state: AppState,
  diffPath: string | null = null,
  stats: TreeStats = NO_TREE_STATS,
  scriptStats: ScriptStats = NO_SCRIPT_STATS,
  run: RunSummary | null = null,
): Header {
  return new Header(state, {
    diffPath: () => diffPath,
    repoName: 'tde',
    treeStats: () => stats,
    scriptStats: () => scriptStats,
    scriptRun: () => run,
  });
}

function hintLine(state: AppState): string {
  return stripAnsi(footerLines(state).at(-1) ?? '').trim();
}

function disabledHintLine(state: AppState): string {
  return stripAnsi(footerFor(state, new ArgsBar(), new ArgsBar(), false).render(200).at(-1) ?? '').trim();
}

function focusedHintLine(state: AppState): string {
  const footer = footerFor(state);
  footer.focused = true;

  return stripAnsi(footer.render(120).at(-1) ?? '').trim();
}

function plainFooter(state: AppState): string[] {
  return footerLines(state).map(stripAnsi);
}

function footerClick(): TuiMouseEvent {
  return {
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
  };
}

test('the hint line follows the active view', () => {
  const state = stateWith([modified('a.txt')]);

  assert.equal(hintLine(state), LIST_HINTS);

  state.view = 'diff';
  assert.equal(hintLine(state), DIFF_HINTS);

  state.view = 'log';
  assert.equal(hintLine(state), LOG_HINTS);

  state.view = 'list';
  assert.equal(focusedHintLine(state), COMMIT_HINTS);
});

test('a focused footer outside the list still shows the view hints', () => {
  const state = stateWith([modified('a.txt')]);
  state.mode = 'files';

  assert.equal(focusedHintLine(state), TREE_HINTS);

  openFileInTree(state, 'a.txt');
  assert.equal(focusedHintLine(state), FILE_HINTS);

  state.mode = 'git';
  state.view = 'diff';
  assert.equal(focusedHintLine(state), DIFF_HINTS);

  state.view = 'log';
  assert.equal(focusedHintLine(state), LOG_HINTS);
});

test('every hint row offers o open and drops it with the feature off', () => {
  const state = stateWith([modified('a.txt')]);

  assert.equal(disabledHintLine(state), LIST_HINTS_OFF);

  state.view = 'diff';
  assert.equal(disabledHintLine(state), DIFF_HINTS_OFF);

  state.view = 'list';
  state.mode = 'files';
  assert.equal(disabledHintLine(state), TREE_HINTS_OFF);

  openFileInTree(state, 'a.txt');
  assert.equal(disabledHintLine(state), FILE_HINTS_OFF);

  state.mode = 'worktrees';
  assert.equal(disabledHintLine(state), WORKTREES_HINTS_OFF);

  state.mode = 'scripts';
  assert.equal(disabledHintLine(state), SCRIPTS_HINTS);

  assert.ok(TREE_HINTS.includes('o open'));
  assert.ok(FILE_HINTS.includes('o open'));
  assert.ok(LIST_HINTS.includes('o open'));
  assert.ok(DIFF_HINTS.includes('o open'));
  assert.ok(WORKTREES_HINTS.includes('o open'));
});

test('the footer renders two rows without the box outside the Git list', () => {
  const state = stateWith([modified('a.txt')]);
  state.mode = 'files';

  assert.deepEqual(plainFooter(state), ['', ` ${TREE_HINTS}`]);
  assert.equal(footerFor(state).height, 2);

  openFileInTree(state, 'a.txt');
  assert.deepEqual(plainFooter(state), ['', ` ${FILE_HINTS}`]);
  assert.equal(footerFor(state).height, 2);

  state.mode = 'git';
  state.view = 'diff';
  assert.deepEqual(plainFooter(state), ['', ` ${DIFF_HINTS}`]);
  assert.equal(footerFor(state).height, 2);

  state.view = 'log';
  assert.deepEqual(plainFooter(state), ['', ` ${LOG_HINTS}`]);
  assert.equal(footerFor(state).height, 2);

  state.view = 'list';
  const withBox = footerFor(state);
  const lines = withBox.render(120).map(stripAnsi);

  assert.equal(withBox.height, 5);
  assert.equal(lines.length, 5);
  assert.equal(lines[0], '─'.repeat(120));
  assert.equal(lines[2], '─'.repeat(120));
  assert.equal(lines[3], '');
  assert.equal(withBox.render(120).at(-1)?.trim(), meta(LIST_HINTS).trim());
});

test('a draft line grows the footer and keeps the hints on the last row', () => {
  const state = stateWith([modified('a.txt')]);
  const footer = footerFor(state);
  footer.focused = true;

  const empty = footer.render(120);

  assert.equal(empty.length, footer.height);
  assert.equal(stripAnsi(empty.at(-1) ?? '').trim(), COMMIT_HINTS);

  for (const char of 'test: spike') footer.handleInput(char);
  footer.handleInput(SHIFT_ENTER);
  for (const char of 'body one') footer.handleInput(char);

  const draft = footer.render(120);

  assert.equal(draft.length, empty.length + 1);
  assert.equal(draft.length, footer.height);
  assert.equal(stripAnsi(draft.at(-1) ?? '').trim(), COMMIT_HINTS);
});

test('a draft survives a detour through the diff and returns with the box focused', () => {
  const state = stateWith([modified('a.txt')]);
  const footer = footerFor(state);
  footer.focused = true;

  for (const char of 'test: keep the draft') footer.handleInput(char);

  state.view = 'diff';
  footer.focused = false;

  assert.equal(footer.height, 2);
  assert.deepEqual(footer.render(120).map(stripAnsi), ['', ` ${DIFF_HINTS}`]);

  state.view = 'list';
  footer.focused = true;

  const rows = footer.render(120).map(stripAnsi);

  assert.equal(rows.length, footer.height);
  assert.equal(rows[1]?.trimEnd(), ' test: keep the draft');
  assert.equal(rows.at(-1)?.trim(), COMMIT_HINTS);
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

  for (const mode of ['git', 'files', 'worktrees', 'scripts'] as const) {
    state.mode = mode;

    for (const width of [20, 30, 80, 120]) {
      const line = footerLines(state, width).at(-1) ?? '';
      assert.ok(visibleWidth(line) <= width, `${mode} width ${width}: "${stripAnsi(line)}"`);
    }
  }

  state.mode = 'git';

  for (const gitView of ['branches', 'tags'] as const) {
    state.gitView = gitView;

    for (const width of [20, 30, 80, 120]) {
      const line = footerLines(state, width).at(-1) ?? '';
      assert.ok(visibleWidth(line) <= width, `${gitView} width ${width}: "${stripAnsi(line)}"`);
    }
  }
});

test('status messages are painted by tone and cleared to neutral', () => {
  const state = stateWith([modified('a.txt')]);

  setStatus(state, 'success', 'committed abc1234');
  assert.ok(footerLines(state, 80)[STATUS_ROW]?.includes(success('committed abc1234')));

  setStatus(state, 'error', 'fatal: something broke');
  assert.ok(footerLines(state, 80)[STATUS_ROW]?.includes(error('fatal: something broke')));

  setStatus(state, 'neutral', 'nothing staged — press a to stage all');
  assert.ok(footerLines(state, 80)[STATUS_ROW]?.includes(meta('nothing staged — press a to stage all')));

  clearStatus(state);
  assert.equal(state.statusLine, '');
  assert.equal(state.statusTone, 'neutral');
  assert.equal(footerLines(state, 80)[STATUS_ROW], '');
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

test('the scripts header counts scripts and make targets with a truncation suffix', () => {
  const state = stateWith([]);
  state.mode = 'scripts';

  assert.deepEqual(renderLines(headerFor(state), 80), [' tde · 0 scripts · 0 make targets']);
  assert.deepEqual(
    renderLines(headerFor(state, null, NO_TREE_STATS, { scripts: 1, targets: 1, truncated: false }), 80),
    [' tde · 1 script · 1 make target'],
  );
  assert.deepEqual(
    renderLines(headerFor(state, null, NO_TREE_STATS, { scripts: 4, targets: 2, truncated: true }), 80),
    [' tde · 4 scripts · 2 make targets · truncated'],
  );
});

test('the worktrees tab names its own keys and the repo worktree count', () => {
  const state = stateWith([modified('a.txt')]);
  state.mode = 'worktrees';

  assert.equal(hintLine(state), WORKTREES_HINTS);
  assert.equal(focusedHintLine(state), WORKTREES_HINTS);
  assert.deepEqual(plainFooter(state), ['', ` ${WORKTREES_HINTS}`]);
  assert.deepEqual(renderLines(headerFor(state), 80), [' tde · 0 worktrees']);

  state.worktrees = [
    { path: '/repo', head: '1111111', branch: 'main', main: true, locked: null, prunable: null, bare: false },
  ];

  assert.deepEqual(renderLines(headerFor(state), 80), [' tde · 1 worktree']);

  const footer = footerFor(state);

  assert.equal(footer.height, 2);
  assert.equal(footer.handleMouse(footerClick()), undefined);
});

test('the create bar opens above the status line in the worktrees tab', () => {
  const state = stateWith([modified('a.txt')]);
  state.mode = 'worktrees';

  const createBar = new ArgsBar({ prompt: 'branch: ' });
  createBar.open('', 'feat/x');
  openCreate(state);

  const footer = footerFor(state, new ArgsBar(), createBar);
  const rows = footer.render(120).map(stripAnsi);

  assert.equal(footer.height, 3);
  assert.equal(rows.length, 3);
  assert.equal(rows[0]?.trimEnd(), ' branch: feat/x');
  assert.equal(rows[1], '');
  assert.equal(rows[2]?.trim(), CREATE_HINTS);

  closeCreate(state);

  assert.equal(footer.height, 2);
  assert.deepEqual(footer.render(120).map(stripAnsi), ['', ` ${WORKTREES_HINTS}`]);
});

test('the create bar stays hidden outside the worktrees tab', () => {
  const state = stateWith([modified('a.txt')]);

  const createBar = new ArgsBar({ prompt: 'branch: ' });
  createBar.open('', '');
  openCreate(state);

  const rows = footerFor(state, new ArgsBar(), createBar).render(120).map(stripAnsi);

  assert.ok(!rows.some((row) => row.includes('branch:')), JSON.stringify(rows));
  assert.equal(rows.at(-1)?.trim(), LIST_HINTS);

  state.mode = 'scripts';

  const scriptFooter = footerFor(state, new ArgsBar(), createBar);

  assert.equal(scriptFooter.height, 2);
  assert.deepEqual(scriptFooter.render(120).map(stripAnsi), ['', ` ${SCRIPTS_HINTS}`]);
});

test('the branches and tags sub-tabs count their refs and name their own keys', () => {
  const state = stateWith([modified('a.txt')]);

  state.gitView = 'branches';
  assert.equal(hintLine(state), REF_HINTS);
  assert.equal(focusedHintLine(state), REF_HINTS);
  assert.deepEqual(plainFooter(state), ['', ` ${REF_HINTS}`]);
  assert.deepEqual(renderLines(headerFor(state), 80), [' tde · 0 branches']);

  state.branchRefs = [ref('main', 'branch', { current: true }), ref('feat/x', 'branch'), ref('origin/main', 'remote')];
  assert.deepEqual(renderLines(headerFor(state), 80), [' tde · 3 branches']);

  state.gitView = 'tags';
  assert.equal(hintLine(state), REF_HINTS);
  assert.deepEqual(plainFooter(state), ['', ` ${REF_HINTS}`]);
  assert.deepEqual(renderLines(headerFor(state), 80), [' tde · 0 tags']);

  state.tagRefs = [ref('v1', 'tag')];
  assert.deepEqual(renderLines(headerFor(state), 80), [' tde · 1 tag']);
});

test('the commit box stays hidden in the branches and tags sub-tabs', () => {
  const state = stateWith([modified('a.txt')]);
  state.view = 'list';

  for (const gitView of ['changes', 'branches', 'tags'] as const) {
    state.gitView = gitView;

    const footer = footerFor(state);
    const rows = footer.render(120).map(stripAnsi);

    assert.equal(footer.height, gitView === 'changes' ? 5 : 2, gitView);
    assert.equal(
      rows.some((row) => row.startsWith('─')),
      gitView === 'changes',
      JSON.stringify(rows),
    );
    assert.equal(rows.at(-1)?.trim(), gitView === 'changes' ? LIST_HINTS : REF_HINTS);
  }
});

test('the branches header truncates its count at narrow widths', () => {
  const state = stateWith([modified('a.txt')]);
  state.gitView = 'branches';
  state.branchRefs = [ref('main', 'branch', { current: true })];

  for (const width of [8, 12, 20, 40, 80]) {
    const [line = ''] = renderLines(headerFor(state), width);
    assert.ok(visibleWidth(line) <= width, `width ${width}: "${line}"`);
  }
});

test('the scripts tab names its own keys and never shows the commit box', () => {
  const state = stateWith([modified('a.txt')]);
  state.mode = 'scripts';

  assert.equal(hintLine(state), SCRIPTS_HINTS);
  assert.equal(focusedHintLine(state), SCRIPTS_HINTS);
  assert.deepEqual(plainFooter(state), ['', ` ${SCRIPTS_HINTS}`]);

  const footer = footerFor(state);

  assert.equal(footer.height, 2);
  assert.equal(footer.handleMouse(footerClick()), undefined);
});

test('the args bar opens above the status line and swaps the hints', () => {
  const state = stateWith([modified('a.txt')]);
  state.mode = 'scripts';

  const argsBar = new ArgsBar();
  argsBar.open('scripts/build.sh', '--fast');
  openArgs(state);

  const footer = footerFor(state, argsBar);
  const rows = footer.render(120).map(stripAnsi);

  assert.equal(footer.height, 3);
  assert.equal(rows.length, 3);
  assert.equal(rows[0]?.trimEnd(), ' args: --fast');
  assert.equal(rows[1], '');
  assert.equal(rows[2]?.trim(), ARGS_HINTS);

  closeArgs(state);

  assert.equal(footer.height, 2);
  assert.deepEqual(footer.render(120).map(stripAnsi), ['', ` ${SCRIPTS_HINTS}`]);
});

test('the args bar with make variables adds a vars row and the completion hint', () => {
  const state = stateWith([modified('a.txt')]);
  state.mode = 'scripts';

  const argsBar = new ArgsBar();
  argsBar.open('make build', 'NAME=', ['NAME', 'SRC']);
  openArgs(state);

  const footer = footerFor(state, argsBar);
  const rows = footer.render(120).map(stripAnsi);

  assert.equal(footer.height, 4);
  assert.equal(rows.length, 4);
  assert.equal(rows[0]?.trimEnd(), ' args: NAME=');
  assert.equal(rows[1]?.trimEnd(), ' vars: NAME, SRC');
  assert.equal(rows[2], '');
  assert.equal(rows[3]?.trim(), ARGS_HINTS_COMPLETE);

  argsBar.open('scripts/build.sh', '--fast');

  assert.equal(footer.height, 3);
  assert.equal(stripAnsi(footer.render(120).at(-1) ?? '').trim(), ARGS_HINTS);
});

test('the args bar stays hidden in the other tabs', () => {
  const state = stateWith([modified('a.txt')]);
  const argsBar = new ArgsBar();

  argsBar.open('scripts/build.sh', '');
  openArgs(state);

  const footer = footerFor(state, argsBar);
  const rows = footer.render(120).map(stripAnsi);

  assert.equal(footer.height, 5);
  assert.ok(!rows.some((row) => row.includes('args:')), JSON.stringify(rows));
  assert.equal(rows.at(-1)?.trim(), LIST_HINTS);
});

test('the run view names the running entry and the run hints', () => {
  const state = stateWith([]);
  state.mode = 'scripts';
  state.scriptView = 'run';

  assert.equal(hintLine(state), RUN_HINTS);
  assert.deepEqual(plainFooter(state), ['', ` ${RUN_HINTS}`]);
  assert.deepEqual(renderLines(headerFor(state), 80), [' tde · 0 scripts · 0 make targets']);

  const running = { label: 'scripts/build.sh', text: 'running…' };
  assert.deepEqual(renderLines(headerFor(state, null, NO_TREE_STATS, NO_SCRIPT_STATS, running), 80), [
    ' scripts/build.sh · running…',
  ]);

  const done = { label: 'scripts/build.sh', text: 'exit 0' };
  assert.deepEqual(renderLines(headerFor(state, null, NO_TREE_STATS, NO_SCRIPT_STATS, done), 80), [
    ' scripts/build.sh · exit 0',
  ]);

  state.scriptView = 'list';
  assert.deepEqual(renderLines(headerFor(state, null, NO_TREE_STATS, NO_SCRIPT_STATS, done), 80), [
    ' tde · 0 scripts · 0 make targets',
  ]);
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

  assert.equal(footer.handleMouse(footerClick())?.focus, true);

  footer.focused = true;
  footer.handleInput('x');
  assert.ok(stripAnsi(footer.render(80)[1] ?? '').includes('x'));
});

test('a click on the footer outside the Git list is left to the renderer', () => {
  const state = stateWith([modified('a.txt')]);
  state.view = 'diff';

  assert.equal(footerFor(state).handleMouse(footerClick()), undefined);

  state.mode = 'files';
  assert.equal(footerFor(state).handleMouse(footerClick()), undefined);
});
