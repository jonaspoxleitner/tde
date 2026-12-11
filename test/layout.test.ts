import assert from 'node:assert/strict';
import test from 'node:test';

import { truncateToWidth, type Component } from '@earendil-works/pi-tui';
import { renderLayoutFrame } from '@earendil-works/pi-tui/dist/layout.js';

import type { StatusEntry } from '../src/git.ts';
import { applyStatus, createState, openFileInTree, type AppState } from '../src/state.ts';
import { DiffPane } from '../src/ui/diff.ts';
import { FilePane } from '../src/ui/file-pane.ts';
import { ArgsBar } from '../src/ui/args-bar.ts';
import { Footer } from '../src/ui/footer.ts';
import { GIT_VIEW_LABELS, type GitView } from '../src/ui/git-views.ts';
import { Header } from '../src/ui/header.ts';
import { createLayout } from '../src/ui/layout.ts';
import { TabRow } from '../src/ui/tab-row.ts';
import { TabBar } from '../src/ui/tabs.ts';
import { stripAnsi } from './helpers/render.ts';
import { stubTui } from './helpers/tui.ts';

const WIDTH = 80;
const HEIGHT = 24;
const DOCUMENT_LINES = 300;
const TAB_BAR_ROW = 0;
const HEADER_ROW = 1;
const GIT_VIEWS_ROW = 1;
const GIT_HEADER_ROW = 2;
const SPACER_ROW = HEIGHT - 3;
const FOOTER_ROWS = 2;
const PANE_TOP = HEADER_ROW + 1;
const GIT_PANE_TOP = GIT_HEADER_ROW + 1;
const PANE_ROWS = SPACER_ROW - PANE_TOP;
const GIT_PANE_ROWS = SPACER_ROW - GIT_PANE_TOP;
const DIFF_HINTS = 'esc back · j/k scroll · pageup/pagedown page · o open · tab files · p pull · P push · q quit';
const FILE_HINTS = 'esc back · j/k scroll · pageup/pagedown page · o open · tab git · q quit';
const WORKTREES_HINTS = 'n new worktree · o open · j/k move · tab files · r refresh · q quit';
const REF_HINTS = 'enter checkout · j/k move · h/l section · r refresh · q quit';

const BLANK_PANE: Component = { render: () => [], invalidate: () => {} };

function flush(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

function longText(): string {
  const lines = Array.from({ length: DOCUMENT_LINES }, (_, index) => `line ${index + 1}`);
  return `${lines.join('\n')}\n`;
}

function longDiff(): string {
  const body = Array.from({ length: DOCUMENT_LINES }, (_, index) => `+line ${index + 1}`);
  return ['diff --git a/x.ts b/x.ts', '--- a/x.ts', '+++ b/x.ts', `@@ -1 +1,${DOCUMENT_LINES} @@`, ...body, ''].join(
    '\n',
  );
}

function stateWith(entries: readonly StatusEntry[]): AppState {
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

async function longPreview(): Promise<{ state: AppState; pane: FilePane }> {
  const state = createState();
  state.mode = 'files';
  openFileInTree(state, 'long.txt');

  const pane = new FilePane({ load: async () => longText() });
  pane.open('long.txt');
  await flush();

  return { state, pane };
}

async function longDiffPane(): Promise<{ state: AppState; pane: DiffPane }> {
  const state = stateWith([{ path: 'x.ts', index: '.', worktree: 'M', untracked: false }]);
  state.view = 'diff';

  const pane = new DiffPane({ load: async () => longDiff() });
  pane.open('x.ts');
  await flush();

  return { state, pane };
}

function frameLines(state: AppState, footer: Footer, visiblePane: Component): string[] {
  const tabs = new TabBar();
  tabs.setActive(state.mode);
  const gitViews = new TabRow<GitView>({ items: GIT_VIEW_LABELS, active: state.gitView });
  const header = new Header(state, {
    diffPath: () => 'x.ts',
    repoName: 'tde',
    treeStats: () => ({ files: 1, truncated: false }),
    scriptStats: () => ({ scripts: 0, targets: 0, truncated: false }),
    scriptRun: () => null,
  });

  const root = createLayout({
    tabBar: tabs,
    header,
    gitViews: { pane: gitViews, visible: () => state.mode === 'git' },
    tree: { pane: BLANK_PANE, visible: () => false },
    filePane: { pane: visiblePane, visible: () => state.mode === 'files' && state.treeView === 'file' },
    list: { pane: BLANK_PANE, visible: () => false },
    branchList: { pane: visiblePane, visible: () => state.mode === 'git' && state.gitView === 'branches' },
    tagList: { pane: visiblePane, visible: () => state.mode === 'git' && state.gitView === 'tags' },
    diff: { pane: visiblePane, visible: () => state.mode === 'git' && state.view === 'diff' },
    log: { pane: BLANK_PANE, visible: () => false },
    scriptList: { pane: visiblePane, visible: () => state.mode === 'scripts' && state.scriptView === 'list' },
    scriptRun: { pane: visiblePane, visible: () => state.mode === 'scripts' && state.scriptView === 'run' },
    worktreeList: { pane: visiblePane, visible: () => state.mode === 'worktrees' },
    footer,
  });

  return renderLayoutFrame(root, WIDTH, HEIGHT, () => {}).lines.map(stripAnsi);
}

function assertChromeSurvives(lines: string[], hint: string, headerRow = HEADER_ROW): void {
  assert.equal(lines.length, HEIGHT, `frame is ${lines.length} rows`);
  assert.ok(lines[TAB_BAR_ROW]?.includes('Git'), `tab bar row: "${lines[TAB_BAR_ROW]}"`);
  assert.ok(lines[headerRow]?.trim() !== '', `header row: "${lines[headerRow]}"`);
  assert.equal(lines[SPACER_ROW], '', `spacer row: "${lines[SPACER_ROW]}"`);

  const footer = lines.slice(SPACER_ROW + 1);
  assert.equal(footer.length, FOOTER_ROWS, `footer rows: ${JSON.stringify(footer)}`);
  assert.equal(footer.at(-1), stripAnsi(truncateToWidth(` ${hint}`, WIDTH, '…')));
}

test('a three-hundred-line preview keeps the chrome and ends on the preview hint at 80x24', async () => {
  const { state, pane } = await longPreview();
  const footer = footerFor(state);

  assert.equal(footer.height, FOOTER_ROWS);

  const lines = frameLines(state, footer, pane.view);

  assertChromeSurvives(lines, FILE_HINTS);
  assert.ok(lines[HEADER_ROW]?.includes('long.txt'), `header names the preview: "${lines[HEADER_ROW]}"`);
  assert.ok(lines[PANE_TOP]?.includes('line 1'), `first document row: "${lines[PANE_TOP]}"`);
});

test('a three-hundred-line diff keeps the chrome and ends on the diff hint at 80x24', async () => {
  const { state, pane } = await longDiffPane();
  const footer = footerFor(state);

  assert.equal(footer.height, FOOTER_ROWS);

  const lines = frameLines(state, footer, pane.view);

  assertChromeSurvives(lines, DIFF_HINTS, GIT_HEADER_ROW);
  assert.ok(lines[GIT_HEADER_ROW]?.includes('x.ts'), `header names the diff: "${lines[GIT_HEADER_ROW]}"`);
  assert.ok(lines[GIT_PANE_TOP]?.includes('diff --git'), `first diff row: "${lines[GIT_PANE_TOP]}"`);
});

test('a short preview keeps the same chrome and renders its few lines', async () => {
  const state = createState();
  state.mode = 'files';
  openFileInTree(state, 'short.txt');

  const pane = new FilePane({ load: async () => 'alpha\nbeta\ngamma\n' });
  pane.open('short.txt');
  await flush();

  const lines = frameLines(state, footerFor(state), pane.view);

  assertChromeSurvives(lines, FILE_HINTS);
  assert.ok(lines[PANE_TOP]?.includes('alpha'), `first document row: "${lines[PANE_TOP]}"`);
  assert.ok(lines[PANE_TOP + 2]?.includes('gamma'), `third document row: "${lines[PANE_TOP + 2]}"`);
});

test('the visible pane absorbs the shrinking and renders its full window', async () => {
  const { state, pane } = await longPreview();

  const lines = frameLines(state, footerFor(state), pane.view);

  assert.equal(PANE_ROWS, 19);
  assert.ok(lines[SPACER_ROW - 1]?.includes(`line ${PANE_ROWS}`), `last pane row: "${lines[SPACER_ROW - 1]}"`);
});

test('the worktrees tab gives the list slot the full pane and its own hints', () => {
  const state = createState();
  state.mode = 'worktrees';

  const pane: Component = {
    render: () => Array.from({ length: PANE_ROWS + 5 }, (_value, index) => `worktree ${index + 1}`),
    invalidate: () => {},
  };

  const lines = frameLines(state, footerFor(state), pane);

  assertChromeSurvives(lines, WORKTREES_HINTS);
  assert.ok(lines[HEADER_ROW]?.includes('0 worktrees'), `header row: "${lines[HEADER_ROW]}"`);
  assert.ok(lines[PANE_TOP]?.includes('worktree 1'), `first pane row: "${lines[PANE_TOP]}"`);
  assert.ok(lines[SPACER_ROW - 1]?.includes(`worktree ${PANE_ROWS}`), `last pane row: "${lines[SPACER_ROW - 1]}"`);
});

test('the Git sub-tab row sits directly below the top tabs and costs the pane one row at 80x24', () => {
  const state = createState();
  state.mode = 'git';
  state.gitView = 'branches';

  const pane: Component = {
    render: () => Array.from({ length: GIT_PANE_ROWS + 5 }, (_value, index) => `branch ${index + 1}`),
    invalidate: () => {},
  };

  const lines = frameLines(state, footerFor(state), pane);

  assertChromeSurvives(lines, REF_HINTS, GIT_HEADER_ROW);
  assert.equal(lines[GIT_VIEWS_ROW], ' Changes | Branches | Tags');
  assert.equal(lines[TAB_BAR_ROW], ' Files | Git | Worktrees | Scripts');
  assert.ok(lines[GIT_HEADER_ROW]?.includes('0 branches'), `header row: "${lines[GIT_HEADER_ROW]}"`);
  assert.ok(lines[GIT_PANE_TOP]?.includes('branch 1'), `first pane row: "${lines[GIT_PANE_TOP]}"`);
  assert.ok(lines[SPACER_ROW - 1]?.includes(`branch ${GIT_PANE_ROWS}`), `last pane row: "${lines[SPACER_ROW - 1]}"`);
  assert.equal(GIT_PANE_ROWS, PANE_ROWS - 1);
});
