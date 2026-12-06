#!/usr/bin/env node
import path from 'node:path';

import {
  decodePrintableKey,
  matchesKey,
  ProcessTerminal,
  Spacer,
  TuiAltScreen,
  VStack,
  type TUI,
} from '@earendil-works/pi-tui';

import {
  commit,
  fetchRemote,
  indexHasChanges,
  pull,
  push,
  readDiff,
  stage,
  stageAll,
  unstage,
  type CommitResult,
  type GitResult,
  type SyncResult,
} from './git.ts';
import { clearStatus, createState, refresh, setStatus, type AppState } from './state.ts';
import { setAppearance } from './theme.ts';
import { DiffPane } from './ui/diff.ts';
import { Footer } from './ui/footer.ts';
import { Header } from './ui/header.ts';
import { FileList } from './ui/list.ts';
import { LogPane } from './ui/log.ts';

const USAGE = 'usage: tde git [--once] [-C <path>]';
const COMMITTED_PREFIX = 'committed ';
const COMMIT_SHA = /^\[[^\]]+?\b([0-9a-f]{7,40})\]/m;
const SPACER_MIN_ROWS = 14;

type Options = {
  once: boolean;
  cwd: string;
};

class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UsageError';
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function firstOutputLine(output: string): string {
  const line = output.split('\n').find((candidate) => candidate.trim() !== '');
  return line === undefined ? 'commit failed' : line.trim();
}

function outputLines(output: string): string[] {
  return output
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

function plural(count: number): string {
  return count === 1 ? 'commit' : 'commits';
}

function parseArgs(argv: readonly string[]): Options {
  const options: Options = { once: false, cwd: process.cwd() };
  let subcommandSeen = false;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    if (arg === '--once') {
      options.once = true;
      continue;
    }

    if (arg === '-C' || arg === '--cwd') {
      const value = argv[index + 1];
      if (value === undefined) throw new UsageError(`${arg} needs a path`);

      options.cwd = path.resolve(value);
      index += 1;
      continue;
    }

    if (!arg.startsWith('-') && !subcommandSeen) {
      if (arg !== 'git') throw new UsageError(`unknown command: ${arg}`);

      subcommandSeen = true;
      continue;
    }

    throw new UsageError(`unknown argument: ${arg}`);
  }

  return options;
}

function formatStatus(state: AppState): string {
  const lines = [`branch ${state.branch} (ahead ${state.ahead}, behind ${state.behind})`];

  for (const entry of state.files) {
    const codes = entry.untracked ? '??' : `${entry.index}${entry.worktree}`;
    const origin = entry.orig === undefined ? '' : ` (from ${entry.orig})`;
    lines.push(`${codes} ${entry.path}${origin}`);
  }

  return `${lines.join('\n')}\n`;
}

const VIEW_BOUND_KEYS = new Set(['j', 'k', 'a', 'c', 'q', 'r', 'p', 'P', ' ']);

function printableChar(data: string): string | undefined {
  const decoded = decodePrintableKey(data);
  if (decoded !== undefined) return decoded;

  const chars = [...data];
  if (chars.length !== 1) return undefined;

  const code = chars[0].codePointAt(0) ?? 0;
  return code >= 32 && code !== 127 ? chars[0] : undefined;
}

async function applyTerminalAppearance(tui: TUI): Promise<void> {
  const colors = await tui.queryTerminalColors({ timeoutMs: 250 });
  const background = colors.background;
  if (background === undefined) return;

  const luminance = (0.2126 * background.r + 0.7152 * background.g + 0.0722 * background.b) / 255;
  setAppearance(luminance < 0.5 ? 'dark' : 'light');
  tui.invalidate();
  tui.requestRender();
}

async function runPane(cwd: string, state: AppState): Promise<void> {
  const terminal = new ProcessTerminal();
  const tui = new TuiAltScreen(terminal);
  tui.setTerminalColorSchemeNotifications(true);
  tui.onTerminalColorSchemeChange((scheme) => {
    setAppearance(scheme);
    tui.invalidate();
    tui.requestRender();
  });
  const header = new Header(state, { diffPath: () => diff.currentPath });
  const headerHeight = header.height;

  const footer = new Footer(state, {
    onSubmit: (message) => void runCommit(message),
    onCancel: () => showList(),
    stagedCount: () => state.staged.size,
    onBlocked: (reason) => {
      setStatus(state, 'neutral', reason);
      tui.requestRender();
    },
  });
  const footerHeight = footer.height;
  const spacerRows = (): number => (terminal.rows >= SPACER_MIN_ROWS ? 1 : 0);

  const list = new FileList({
    visibleRows: () => terminal.rows - headerHeight - footerHeight - spacerRows(),
    onMove: (index) => {
      state.selected = index;
    },
    onOpen: (path) => openDiff(path),
    onToggle: (path) => toggleStaged(path),
    onStageAll: () => void mutate(() => stageAll(cwd), 'could not stage every file', 'staged all changes'),
  });

  const diff = new DiffPane({
    load: (path) => loadDiff(path),
    onUpdate: () => tui.requestRender(),
  });

  const log = new LogPane();

  let refreshing = false;

  const reload = async (): Promise<void> => {
    if (refreshing) return;
    refreshing = true;

    try {
      await refresh(cwd, state);
      list.setFiles(state.files, state.staged, state.selected);
      clearStatus(state);
      if (state.view === 'diff') await diff.reload();
    } catch (error) {
      setStatus(state, 'error', errorMessage(error));
    } finally {
      refreshing = false;
      tui.requestRender();
    }
  };

  const mutate = async (
    operation: () => Promise<GitResult>,
    fallback: string,
    successMessage: string,
  ): Promise<void> => {
    let result: GitResult;

    try {
      result = await operation();
    } catch (error) {
      setStatus(state, 'error', errorMessage(error));
      tui.requestRender();
      return;
    }

    if (result.code !== 0) {
      setStatus(state, 'error', result.stderr.trim() || result.stdout.trim() || fallback);
      tui.requestRender();
      return;
    }

    await reload();
    setStatus(state, 'success', successMessage);
    tui.requestRender();
  };

  const loadDiff = async (path: string): Promise<string> => {
    const entry = state.files.find((file) => file.path === path);
    if (entry === undefined) throw new Error(`${path} is no longer changed`);

    return await readDiff(cwd, entry);
  };

  const openDiff = (path: string): void => {
    state.view = 'diff';
    diff.open(path);
    tui.setFocus(diff);
    tui.requestRender();
  };

  const showList = (): void => {
    state.view = 'list';
    tui.setFocus(list);
    tui.requestRender();
  };

  const showCommitBox = (): void => {
    tui.setFocus(footer);
    tui.requestRender();
  };

  const toggleStaged = (path: string): void => {
    const entry = state.files.find((file) => file.path === path);
    if (entry === undefined) return;

    const staged = indexHasChanges(entry);
    const operation = staged ? async () => await unstage(cwd, [path]) : async () => await stage(cwd, [path]);

    void mutate(operation, `could not change staging for ${path}`, staged ? 'unstaged' : 'staged');
  };

  const runCommit = async (message: string): Promise<void> => {
    let result: CommitResult;

    try {
      result = await commit(cwd, message);
    } catch (error) {
      setStatus(state, 'error', errorMessage(error));
      tui.requestRender();
      return;
    }

    if (result.code !== 0) {
      setStatus(state, 'error', firstOutputLine(result.output));
      state.view = 'log';
      log.open(result.output);
      tui.setFocus(log);
      tui.requestRender();
      return;
    }

    const sha = COMMIT_SHA.exec(result.output)?.[1];
    footer.clearMessage();
    showList();
    await reload();
    setStatus(state, 'success', sha === undefined ? 'committed' : `${COMMITTED_PREFIX}${sha}`);
    tui.requestRender();
  };

  let syncing = false;

  const runSync = async (kind: 'pull' | 'push'): Promise<void> => {
    if (syncing) return;

    if (state.detached) {
      setStatus(state, 'error', 'detached HEAD — check out a branch first');
      tui.requestRender();
      return;
    }

    const aheadBefore = state.ahead;
    const behindBefore = state.behind;
    let result: SyncResult;

    syncing = true;
    setStatus(state, 'neutral', kind === 'pull' ? 'pulling…' : 'pushing…');
    tui.requestRender();

    try {
      result = kind === 'pull' ? await pull(cwd) : await push(cwd);
    } catch (error) {
      setStatus(state, 'error', errorMessage(error));
      tui.requestRender();
      return;
    } finally {
      syncing = false;
    }

    if (result.code !== 0) {
      const lines = outputLines(result.output);

      if (kind === 'push') {
        await fetchRemote(cwd).catch(() => {});
      }

      await reload();

      const hint =
        state.behind > 0
          ? 'remote is ahead — pull or merge outside tde'
          : kind === 'push'
            ? 'push rejected — retry'
            : (lines[0] ?? 'pull failed');
      setStatus(state, 'error', hint);

      if (lines.length > 1) {
        state.view = 'log';
        log.open(result.output);
        tui.setFocus(log);
      }

      tui.requestRender();
      return;
    }

    await reload();

    const moved = kind === 'pull' ? behindBefore : aheadBefore;
    setStatus(
      state,
      'success',
      moved === 0 ? 'already up to date' : `${kind === 'pull' ? 'pulled' : 'pushed'} ${moved} ${plural(moved)}`,
    );
    tui.requestRender();
  };

  list.setFiles(state.files, state.staged, state.selected);

  tui.setLayoutRoot(
    new VStack([
      { component: header, basis: 'auto' },
      { component: list, grow: 1, minSize: 1, visible: () => state.view === 'list' },
      { component: diff.view, grow: 1, minSize: 1, visible: () => state.view === 'diff' },
      { component: log.view, grow: 1, minSize: 1, visible: () => state.view === 'log' },
      {
        component: new Spacer(1),
        basis: 'auto',
        visible: (viewport) => viewport.height >= SPACER_MIN_ROWS,
      },
      { component: footer, basis: 'auto' },
    ]),
  );
  tui.setFocus(list);

  await new Promise<void>((resolve) => {
    const quit = (): void => {
      tui.stop({ preserveScreen: true });
      resolve();
    };

    tui.addInputListener((data) => {
      if (matchesKey(data, 'ctrl+c')) {
        quit();
        return { consume: true };
      }

      if (state.statusLine.startsWith(COMMITTED_PREFIX)) {
        clearStatus(state);
        tui.requestRender();
      }

      const focused = tui.getFocusedComponent();
      if (focused === footer) return undefined;

      if (focused === log) {
        if (matchesKey(data, 'q') || matchesKey(data, 'escape')) {
          showList();
          return { consume: true };
        }

        if (matchesKey(data, 'c')) {
          showCommitBox();
          return { consume: true };
        }

        const printableInLog = printableChar(data);
        if (printableInLog !== undefined && !VIEW_BOUND_KEYS.has(printableInLog)) {
          showCommitBox();
          footer.handleInput(printableInLog);
          return { consume: true };
        }

        return undefined;
      }

      if (focused !== list && focused !== diff) return undefined;

      if (matchesKey(data, 'q')) {
        quit();
        return { consume: true };
      }

      if (matchesKey(data, 'r')) {
        void reload();
        return { consume: true };
      }

      if (matchesKey(data, 'p')) {
        void runSync('pull');
        return { consume: true };
      }

      if (matchesKey(data, 'shift+p')) {
        void runSync('push');
        return { consume: true };
      }

      if (matchesKey(data, 'c')) {
        showCommitBox();
        return { consume: true };
      }

      if (state.view === 'diff' && (matchesKey(data, 'escape') || matchesKey(data, 'backspace'))) {
        showList();
        return { consume: true };
      }

      if (state.view === 'list' && matchesKey(data, 'escape')) {
        clearStatus(state);
        tui.requestRender();
        return { consume: true };
      }

      const printable = printableChar(data);
      if (printable !== undefined && !VIEW_BOUND_KEYS.has(printable)) {
        showCommitBox();
        footer.handleInput(printable);
        return { consume: true };
      }

      return undefined;
    });

    tui.start();
    void applyTerminalAppearance(tui);
  });
}

async function main(argv: readonly string[]): Promise<number> {
  let options: Options;

  try {
    options = parseArgs(argv);
  } catch (error) {
    if (error instanceof UsageError) {
      process.stderr.write(`tde: ${error.message}\n${USAGE}\n`);
      return 2;
    }

    throw error;
  }

  const state = createState();

  try {
    await refresh(options.cwd, state);
  } catch (error) {
    process.stderr.write(`tde: ${errorMessage(error)}\n`);
    return 1;
  }

  if (options.once) {
    process.stdout.write(formatStatus(state));
    return 0;
  }

  await runPane(options.cwd, state);
  return 0;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  process.stderr.write(`tde: ${errorMessage(error)}\n`);
  process.exitCode = 1;
}
