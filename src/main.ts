#!/usr/bin/env node
import path from 'node:path';

import {
  type Component,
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
  type Status,
  type SyncResult,
} from './git.ts';
import { readDirectory, readFileText, type TreeEntry } from './files.ts';
import {
  clearStatus,
  createState,
  openFileInTree,
  refresh,
  selectTree,
  setMode,
  setStatus,
  showTree,
  toggleDir,
  type AppState,
} from './state.ts';
import { setAppearance } from './theme.ts';
import { DiffPane } from './ui/diff.ts';
import { FilePane } from './ui/file-pane.ts';
import { Footer } from './ui/footer.ts';
import { Header, type TreeStats } from './ui/header.ts';
import { FileList } from './ui/list.ts';
import { LogPane } from './ui/log.ts';
import { TAB_BAR_HEIGHT, TabBar, type Tab } from './ui/tabs.ts';
import { TreePane } from './ui/tree.ts';
import { DEBOUNCE_MS, startWatching, type WatchHandle } from './watch.ts';

const USAGE = 'usage: tde git [--once] [--no-watch] [-C <path>]';
const COMMITTED_PREFIX = 'committed ';
const WATCH_STOPPED = 'filesystem watching stopped — press r to refresh';
const COMMIT_SHA = /^\[[^\]]+?\b([0-9a-f]{7,40})\]/m;
const SPACER_MIN_ROWS = 14;
const BINARY_FILE_TEXT = 'binary file (skipped)';
const FILE_TRUNCATED_NOTE = '… file truncated';

type DirectoryLoad = { entries: TreeEntry[]; truncated: boolean };

type Options = {
  once: boolean;
  watch: boolean;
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
  const options: Options = { once: false, watch: true, cwd: process.cwd() };
  let subcommandSeen = false;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    if (arg === '--once') {
      options.once = true;
      continue;
    }

    if (arg === '--no-watch') {
      options.watch = false;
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

async function runPane(cwd: string, state: AppState, repo: Status, watching: boolean): Promise<void> {
  const terminal = new ProcessTerminal();
  const tui = new TuiAltScreen(terminal);
  tui.setTerminalColorSchemeNotifications(true);
  tui.onTerminalColorSchemeChange((scheme) => {
    setAppearance(scheme);
    tui.invalidate();
    tui.requestRender();
  });
  const directories = new Map<string, DirectoryLoad>();
  const pendingDirs = new Set<string>();

  const treeStats = (): TreeStats => {
    let files = 0;
    let truncated = false;

    for (const dirPath of ['', ...state.treeExpanded]) {
      const loaded = directories.get(dirPath);
      if (loaded === undefined) continue;

      files += loaded.entries.filter((entry) => entry.kind !== 'dir').length;
      truncated = truncated || loaded.truncated;
    }

    return { files, truncated };
  };

  const header = new Header(state, {
    diffPath: () => diff.currentPath,
    repoName: path.basename(repo.root) || repo.root,
    treeStats,
  });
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
  const paneRows = (): number => terminal.rows - TAB_BAR_HEIGHT - headerHeight - footerHeight - spacerRows();

  const list = new FileList({
    visibleRows: paneRows,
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

  const tabs = new TabBar({ onSelect: (tab) => switchTab(tab) });

  const tree = new TreePane({
    visibleRows: paneRows,
    onOpenFile: (path) => openFile(path),
    onToggleDir: (path, expanded) => expandTreeDir(path, expanded),
    onMove: (path) => selectTree(state, path),
  });

  const filePane = new FilePane({
    load: (path) => loadFile(path),
    onUpdate: () => tui.requestRender(),
  });

  let refreshing = false;
  let busy = 0;
  let pending = false;
  let mutedUntil = 0;
  let watcher: WatchHandle | undefined;

  // A click focuses the ScrollView that wraps a pane, so map it back to the pane that owns the keys.
  const paneOf = (component: Component | null): Component | null => {
    if (component === filePane.view) return filePane;
    if (component === diff.view) return diff;
    if (component === log.view) return log;

    return component;
  };

  const stopWatching = (): void => {
    watcher?.close();
    watcher = undefined;
  };

  // A status read can rewrite .git/index, so the watcher stays muted around each reload to avoid a duplicate refresh.
  const muteWatching = (): void => {
    mutedUntil = Date.now() + DEBOUNCE_MS;
  };

  const loadDirectory = async (dirPath: string): Promise<void> => {
    if (pendingDirs.has(dirPath)) return;

    pendingDirs.add(dirPath);

    try {
      const listing = await readDirectory(repo.root, dirPath);
      directories.set(dirPath, listing);
      tree.setChildren(dirPath, listing.entries, listing.truncated);
    } catch (error) {
      directories.delete(dirPath);
      tree.setError(dirPath, errorMessage(error));
    } finally {
      pendingDirs.delete(dirPath);
      tui.requestRender();
    }
  };

  const expandTreeDir = (dirPath: string, expanded: boolean): void => {
    toggleDir(state, dirPath, expanded);
    tree.setExpanded(state.treeExpanded);

    if (expanded && !directories.has(dirPath)) void loadDirectory(dirPath);

    tui.requestRender();
  };

  const reloadTree = async (): Promise<void> => {
    const selected = tree.getSelectedPath();

    for (const dirPath of [...directories.keys()]) {
      if (dirPath === '' || state.treeExpanded.has(dirPath)) continue;
      directories.delete(dirPath);
    }

    await Promise.all([...new Set(['', ...state.treeExpanded])].map((dirPath) => loadDirectory(dirPath)));

    tree.setExpanded(state.treeExpanded);
    tree.setSelected(selected);
    state.treeSelected = tree.getSelectedPath();

    if (state.treeView === 'file' && state.filePath !== null) await filePane.reload();
  };

  const focusActivePane = (): void => {
    if (state.mode === 'files') {
      tui.setFocus(state.treeView === 'file' ? filePane : tree);
      return;
    }

    if (state.view === 'log') {
      tui.setFocus(log);
      return;
    }

    if (state.view === 'diff') {
      tui.setFocus(diff);
      return;
    }

    tui.setFocus(list);
  };

  const switchTab = (tab: Tab): void => {
    if (state.mode === tab) return;

    setMode(state, tab);
    tabs.setActive(tab);
    focusActivePane();
    tui.requestRender();
  };

  const openFile = (path: string): void => {
    openFileInTree(state, path);
    filePane.open(path);
    focusActivePane();
    tui.requestRender();
  };

  const backToTree = (): void => {
    showTree(state);
    tree.setSelected(state.treeSelected);
    focusActivePane();
    tui.requestRender();
  };

  const reload = async (options: { auto?: boolean } = {}): Promise<void> => {
    if (refreshing) return;
    refreshing = true;

    try {
      const status = await refresh(cwd, state);
      watcher?.setIgnoredDirs(status.ignored);
      list.setFiles(state.files, state.staged, state.selected);
      if (options.auto !== true) clearStatus(state);
      if (state.mode === 'git' && state.view === 'diff') await diff.reload();
      if (state.mode === 'files') await reloadTree();
    } catch (error) {
      setStatus(state, 'error', errorMessage(error));
    } finally {
      refreshing = false;
      muteWatching();
      tui.requestRender();
    }
  };

  const handleWatchChange = (): void => {
    if (Date.now() < mutedUntil) return;

    if (busy > 0) {
      pending = true;
      return;
    }

    void reload({ auto: true });
  };

  const finishOperation = (): void => {
    busy -= 1;
    if (busy > 0) return;

    const flush = pending;
    pending = false;
    if (flush === false || Date.now() < mutedUntil) return;

    void reload({ auto: true });
  };

  const withBusy = async <T>(operation: () => Promise<T>): Promise<T> => {
    busy += 1;

    try {
      return await operation();
    } finally {
      finishOperation();
    }
  };

  const mutate = async (
    operation: () => Promise<GitResult>,
    fallback: string,
    successMessage: string,
  ): Promise<void> => {
    await withBusy(async () => {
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
    });
  };

  const loadDiff = async (path: string): Promise<string> => {
    const entry = state.files.find((file) => file.path === path);
    if (entry === undefined) throw new Error(`${path} is no longer changed`);

    return await readDiff(cwd, entry);
  };

  const loadFile = async (path: string): Promise<string> => {
    const text = await readFileText(repo.root, path);
    if (text.kind === 'binary') return BINARY_FILE_TEXT;
    if (!text.truncated) return text.text;

    // FileDocument only detects the line cap, so a byte-capped file needs the extra line to surface the note.
    return `${text.text}\n${FILE_TRUNCATED_NOTE}`;
  };

  const openDiff = (path: string): void => {
    state.view = 'diff';
    diff.open(path);
    focusActivePane();
    tui.requestRender();
  };

  const showList = (): void => {
    state.view = 'list';
    focusActivePane();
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
    await withBusy(async () => {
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
    });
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

    syncing = true;
    setStatus(state, 'neutral', kind === 'pull' ? 'pulling…' : 'pushing…');
    tui.requestRender();

    try {
      await withBusy(async () => {
        let result: SyncResult;

        try {
          result = kind === 'pull' ? await pull(cwd) : await push(cwd);
        } catch (error) {
          setStatus(state, 'error', errorMessage(error));
          tui.requestRender();
          return;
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
      });
    } finally {
      syncing = false;
    }
  };

  list.setFiles(state.files, state.staged, state.selected);

  tui.setLayoutRoot(
    new VStack([
      { component: tabs, basis: 'auto' },
      { component: header, basis: 'auto' },
      {
        component: tree,
        grow: 1,
        minSize: 1,
        visible: () => state.mode === 'files' && state.treeView === 'tree',
      },
      {
        component: filePane.view,
        grow: 1,
        minSize: 1,
        visible: () => state.mode === 'files' && state.treeView === 'file',
      },
      { component: list, grow: 1, minSize: 1, visible: () => state.mode === 'git' && state.view === 'list' },
      { component: diff.view, grow: 1, minSize: 1, visible: () => state.mode === 'git' && state.view === 'diff' },
      { component: log.view, grow: 1, minSize: 1, visible: () => state.mode === 'git' && state.view === 'log' },
      {
        component: new Spacer(1),
        basis: 'auto',
        visible: (viewport) => viewport.height >= SPACER_MIN_ROWS,
      },
      { component: footer, basis: 'auto' },
    ]),
  );
  tui.setFocus(tree);

  muteWatching();
  if (watching) {
    watcher = startWatching(repo.root, {
      onChange: handleWatchChange,
      onError: () => {
        stopWatching();
        setStatus(state, 'error', WATCH_STOPPED);
        tui.requestRender();
      },
    });
    watcher.setIgnoredDirs(repo.ignored);
  }

  await new Promise<void>((resolve) => {
    const quit = (): void => {
      stopWatching();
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
      const pane = paneOf(focused);
      if (pane === footer) return undefined;

      if (matchesKey(data, 'tab') || matchesKey(data, 'shift+tab')) {
        switchTab(state.mode === 'files' ? 'git' : 'files');
        return { consume: true };
      }

      if (state.mode === 'files') {
        if (matchesKey(data, 'q')) {
          quit();
          return { consume: true };
        }

        if (matchesKey(data, 'r')) {
          void reload();
          return { consume: true };
        }

        if (state.treeView === 'file' && (matchesKey(data, 'escape') || matchesKey(data, 'backspace'))) {
          backToTree();
          return { consume: true };
        }

        return undefined;
      }

      if (pane === log) {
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

      if (pane !== list && pane !== diff) return undefined;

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
    void loadDirectory('');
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
  let repo: Status;

  try {
    repo = await refresh(options.cwd, state);
  } catch (error) {
    process.stderr.write(`tde: ${errorMessage(error)}\n`);
    return 1;
  }

  if (options.once) {
    process.stdout.write(formatStatus(state));
    return 0;
  }

  await runPane(options.cwd, state, repo, options.watch);
  return 0;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  process.stderr.write(`tde: ${errorMessage(error)}\n`);
  process.exitCode = 1;
}
