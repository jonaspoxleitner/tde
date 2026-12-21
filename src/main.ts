#!/usr/bin/env node
import { access } from 'node:fs/promises';
import path from 'node:path';

import { type Component, matchesKey, ProcessTerminal, TuiAltScreen, type TUI } from '@earendil-works/pi-tui';

import {
  branchCommits,
  commit,
  fetchRemote,
  indexHasChanges,
  pull,
  push,
  readDiff,
  readStatus,
  runGitCommand,
  stage,
  stageAll,
  stagedDiff,
  unstage,
  unstageAll,
  type CommitResult,
  type GitResult,
  type Status,
  type SyncResult,
} from './git.ts';
import { aiConfig, buildPrompt, CANCELLED_MESSAGE, suggestMessage } from './ai.ts';
import { scriptCommand } from './command.ts';
import { cleanupDiffSides, prepareDiffSides, type DiffSides } from './diff-sides.ts';
import { isImageFile, readDirectory, readFileContent, type TreeEntry } from './files.ts';
import { readImageDiff } from './image-diff.ts';
import { formatBytes, MAX_IMAGE_BYTES } from './images.ts';
import { appOpenArgs, openArgs as editorArgs, openConfig, openInEditor, zedDiffArgs } from './open.ts';
import { splitArgs, startRun, type RunHandle, type RunStatus } from './runner.ts';
import { checkoutRef, listRefs, type Ref } from './refs.ts';
import { listScripts, type ScriptEntry } from './scripts.ts';
import {
  applyRefs,
  applyWorktrees,
  clearStatus,
  closeArgs,
  closeCreate,
  createState,
  getScriptArgs,
  openArgs,
  openCreate,
  openFileInTree,
  refresh,
  selectRef,
  selectScript,
  selectTree,
  selectWorktree,
  setGitView,
  setMode,
  setScriptArgs,
  setStatus,
  showScriptList,
  showScriptRun,
  showTree,
  toggleDir,
  type AppState,
  type RefView,
  type StatusTone,
} from './state.ts';
import { setAppearance } from './theme.ts';
import { ArgsBar } from './ui/args-bar.ts';
import { NOTHING_STAGED_HINT } from './ui/commit.ts';
import type { PaneContent } from './ui/content.ts';
import { DiffPane } from './ui/diff.ts';
import { FilePane } from './ui/file-pane.ts';
import { Footer } from './ui/footer.ts';
import { Header, type ScriptStats, type TreeStats } from './ui/header.ts';
import { cycleGitView, GIT_VIEW_BAR_HEIGHT, GIT_VIEW_LABELS, type GitView } from './ui/git-views.ts';
import { createLayout, SPACER_MIN_ROWS } from './ui/layout.ts';
import { FileList } from './ui/list.ts';
import { LogPane } from './ui/log.ts';
import { RefList } from './ui/ref-list.ts';
import { RunPane, runExitText } from './ui/run-view.ts';
import { ScriptList } from './ui/script-list.ts';
import { TabRow } from './ui/tab-row.ts';
import { TAB_BAR_HEIGHT, cycleTab, TabBar, visibleTabs, type Tab } from './ui/tabs.ts';
import { TreePane } from './ui/tree.ts';
import { WorktreeList } from './ui/worktree-list.ts';
import { DEBOUNCE_MS, startWatching, type WatchHandle } from './watch.ts';
import { addWorktree, copyEnvFiles, inLinkedWorktree, listWorktrees, worktreePath } from './worktrees.ts';

const USAGE = 'usage: tde git [--once] [--no-watch] [-C <path>]';
const COMMITTED_PREFIX = 'committed ';
const WATCH_STOPPED = 'filesystem watching stopped — press r to refresh';
const COMMIT_SHA = /^\[[^\]]+?\b([0-9a-f]{7,40})\]/m;
const BINARY_FILE_TEXT = 'binary file (skipped)';
const FILE_TRUNCATED_NOTE = '… file truncated';
const SUGGESTING_STATUS = 'suggesting commit message…';
const SUGGESTED_STATUS = 'suggested — enter commits, ctrl+- restores your draft';
const SUGGEST_FAILED = 'could not suggest a commit message';
const RUN_ACTIVE_HINT = 'a run is already active — esc cancels it';
const CANCELLING_STATUS = 'cancelling…';
const BRANCH_PROMPT = 'branch: ';
const BRANCH_REQUIRED = 'branch name required';
const WORKTREE_FAILED = 'could not create worktree';
const WORKTREE_BUSY = 'a worktree operation is already in progress';
const PREPARING_WORKTREE = 'Preparing worktree';
const DELETED_IMAGE = 'file is deleted — nothing to open';
const NO_IMAGE_OPENER = 'no image opener on this platform — set TDE_OPEN_APP';
const NO_BRANCHES = 'no branches found · press r to refresh';
const NO_TAGS = 'no tags found · press r to refresh';
const CHECKOUT_BUSY = 'a checkout is already in progress';
const CHECKOUT_DIRTY = 'working tree has changes — commit or discard first';
const CHECKOUT_FAILED = 'checkout failed';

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

// A failed `git worktree add` prints an informational "Preparing worktree (…)" line to stderr before the error.
function worktreeFailureLine(result: GitResult): string {
  const lines = outputLines(`${result.stderr}\n${result.stdout}`).filter(
    (line) => !line.startsWith(PREPARING_WORKTREE),
  );

  return lines[0] ?? WORKTREE_FAILED;
}

function checkoutFailureLine(result: GitResult): string {
  return outputLines(`${result.stderr}\n${result.stdout}`)[0] ?? CHECKOUT_FAILED;
}

// A remote is checked out as the local branch named after its first slash, which `git status` reports as the branch.
function checkoutMessage(ref: Ref, branch: string): string {
  if (ref.kind === 'tag') return `checked out tag ${ref.shortName} (detached HEAD)`;
  if (ref.kind === 'remote') return `checked out ${branch} tracking ${ref.shortName}`;

  return `checked out ${ref.shortName}`;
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
  const argsBar = new ArgsBar();
  const branchBar = new ArgsBar({ prompt: BRANCH_PROMPT });
  const runPane = new RunPane();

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

  const scriptStats: ScriptStats = { scripts: 0, targets: 0, truncated: false };

  const header = new Header(state, {
    diffPath: () => diff.currentPath,
    repoName: path.basename(repo.root) || repo.root,
    treeStats,
    scriptStats: () => scriptStats,
    scriptRun: () => runPane.summary,
  });
  const headerHeight = header.height;

  const ai = aiConfig();
  const opener = openConfig();
  const footer = new Footer(state, {
    tui,
    argsBar,
    createBar: branchBar,
    onSubmit: (message) => void runCommit(message),
    onCancel: () => showList(),
    stagedCount: () => state.staged.size,
    onBlocked: (reason) => {
      setStatus(state, 'neutral', reason);
      tui.requestRender();
    },
    suggest: () => void generateCommitMessage(),
    suggestEnabled: () => ai !== null,
    openEnabled: () => opener !== null,
    suggesting: () => state.suggesting,
    onCancelSuggest: () => suggestAbort?.abort(),
  });
  const footerHeight = (): number => footer.height;
  const spacerRows = (): number => (terminal.rows >= SPACER_MIN_ROWS ? 1 : 0);
  const gitViewRows = (): number => (state.mode === 'git' ? GIT_VIEW_BAR_HEIGHT : 0);
  const paneRows = (): number =>
    terminal.rows - TAB_BAR_HEIGHT - headerHeight - gitViewRows() - footerHeight() - spacerRows();

  const list = new FileList({
    visibleRows: paneRows,
    onMove: (index) => {
      state.selected = index;
    },
    onOpen: (path) => openDiff(path),
    onToggle: (path) => toggleStaged(path),
    onStageAll: () => void mutate(() => stageAll(cwd), 'could not stage every file', 'staged all changes'),
    onUnstageAll: () => void mutate(() => unstageAll(cwd), 'could not unstage every file', 'unstaged all changes'),
  });

  const diff = new DiffPane({
    load: (path) => loadDiff(path),
    onUpdate: () => tui.requestRender(),
  });

  const log = new LogPane();

  const scriptList = new ScriptList({
    visibleRows: paneRows,
    onMove: (id) => selectScript(state, id),
    onEditArgs: (entry) => editArgs(entry),
  });

  const worktreeList = new WorktreeList({
    visibleRows: paneRows,
    onMove: (index) => selectWorktree(state, index),
    onNew: () => openCreateBar(),
  });

  const gitViews = new TabRow<GitView>({
    items: GIT_VIEW_LABELS,
    active: state.gitView,
    onSelect: (view) => switchGitView(view),
  });

  const branchList = new RefList({
    visibleRows: paneRows,
    emptyLabel: NO_BRANCHES,
    onMove: (shortName) => selectRef(state, 'branches', shortName),
    onCheckout: (ref) => void checkoutSelected('branches', ref),
  });

  const tagList = new RefList({
    visibleRows: paneRows,
    emptyLabel: NO_TAGS,
    onMove: (shortName) => selectRef(state, 'tags', shortName),
    onCheckout: (ref) => void checkoutSelected('tags', ref),
  });

  const tabs = new TabBar({ onSelect: (tab) => switchTab(tab) });
  tabs.setVisible(visibleTabs(state.inWorktree));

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
  let suggestAbort: AbortController | undefined;
  let run: RunHandle | undefined;
  let argsEntry: ScriptEntry | null = null;
  let opening = false;
  const snapshotDirs = new Set<DiffSides>();

  const paneOf = (component: Component | null): Component | null => {
    if (component === filePane.view) return filePane;
    if (component === diff.view) return diff;
    if (component === log.view) return log;
    if (component === runPane.view) return runPane;

    return component;
  };

  const stopWatching = (): void => {
    watcher?.close();
    watcher = undefined;
  };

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

  let loadingScripts = false;

  const loadScripts = async (): Promise<void> => {
    if (loadingScripts) return;
    loadingScripts = true;

    try {
      const { entries, truncated } = await listScripts(repo.root);
      const scripts = entries.filter((entry) => entry.kind === 'shell').length;

      scriptList.setEntries(entries);
      selectScript(state, scriptList.getSelected()?.id ?? null);
      scriptStats.scripts = scripts;
      scriptStats.targets = entries.length - scripts;
      scriptStats.truncated = truncated;
    } catch (error) {
      setStatus(state, 'error', errorMessage(error));
    } finally {
      loadingScripts = false;
      tui.requestRender();
    }
  };

  let loadingWorktrees = false;

  const loadWorktrees = async (): Promise<void> => {
    if (loadingWorktrees) return;
    loadingWorktrees = true;

    try {
      applyWorktrees(state, await listWorktrees(repo.root));
      worktreeList.setWorktrees(state.worktrees, state.worktreeSelected);
    } catch (error) {
      setStatus(state, 'error', errorMessage(error));
    } finally {
      loadingWorktrees = false;
      tui.requestRender();
    }
  };

  let loadingRefs = false;

  const loadRefs = async (): Promise<void> => {
    if (loadingRefs) return;
    loadingRefs = true;

    try {
      applyRefs(state, await listRefs(repo.root));
      branchList.setRefs(state.branchRefs, state.branchSelected);
      tagList.setRefs(state.tagRefs, state.tagSelected);
    } catch (error) {
      setStatus(state, 'error', errorMessage(error));
    } finally {
      loadingRefs = false;
      tui.requestRender();
    }
  };

  const focusActivePane = (): void => {
    if (state.mode === 'files') {
      tui.setFocus(state.treeView === 'file' ? filePane : tree);
      return;
    }

    if (state.mode === 'worktrees') {
      tui.setFocus(state.createOpen ? branchBar : worktreeList);
      return;
    }

    if (state.mode === 'scripts') {
      if (state.argsOpen) {
        tui.setFocus(argsBar);
        return;
      }

      tui.setFocus(state.scriptView === 'run' ? runPane : scriptList);
      return;
    }

    if (state.gitView === 'branches') {
      tui.setFocus(branchList);
      return;
    }

    if (state.gitView === 'tags') {
      tui.setFocus(tagList);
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

  const runTone = (status: RunStatus): StatusTone => {
    if (status.cancelled) return 'neutral';

    return status.code === 0 ? 'success' : 'error';
  };

  const finishScriptRun = (status: RunStatus): void => {
    run = undefined;
    runPane.finish(status);
    setStatus(state, runTone(status), runExitText(status));
    tui.requestRender();
  };

  const startScriptRun = (entry: ScriptEntry, argsLine: string): void => {
    if (runPane.isRunning) {
      setStatus(state, 'neutral', RUN_ACTIVE_HINT);
      tui.requestRender();
      return;
    }

    let args: string[];

    try {
      args = splitArgs(argsLine);
    } catch (error) {
      setStatus(state, 'error', errorMessage(error));
      tui.requestRender();
      return;
    }

    const { command, args: commandArgs } = scriptCommand(entry, args);

    argsEntry = null;
    argsBar.close();
    showScriptRun(state);
    runPane.start(entry.label);
    setStatus(state, 'neutral', `running ${entry.label}`);
    focusActivePane();
    tui.requestRender();

    run = startRun({
      command,
      args: commandArgs,
      cwd: repo.root,
      onLine: (line) => {
        runPane.append(line);
        tui.requestRender();
      },
      onExit: (status) => finishScriptRun(status),
    });
  };

  const editArgs = (entry: ScriptEntry): void => {
    argsEntry = entry;
    openArgs(state);
    argsBar.open(entry.label, getScriptArgs(state, entry.id), entry.variables);
    focusActivePane();
    tui.requestRender();
  };

  const closeArgsBar = (): void => {
    const entry = argsEntry;
    if (entry !== null) setScriptArgs(state, entry.id, argsBar.value);

    argsEntry = null;
    closeArgs(state);
    focusActivePane();
    tui.requestRender();
  };

  const submitArgsBar = (value: string): void => {
    const entry = argsEntry;
    argsEntry = null;
    closeArgs(state);
    focusActivePane();

    if (entry === null) return;

    setScriptArgs(state, entry.id, value);
    startScriptRun(entry, value);
  };

  const cancelScriptRun = (): void => {
    if (run === undefined) return;

    setStatus(state, 'neutral', CANCELLING_STATUS);
    run.cancel();
    tui.requestRender();
  };

  const leaveRun = (): void => {
    if (runPane.isRunning) {
      cancelScriptRun();
      return;
    }

    showScriptList(state);
    focusActivePane();
    tui.requestRender();
  };

  argsBar.onSubmit = (value) => submitArgsBar(value);
  argsBar.onEscape = () => closeArgsBar();

  const selectWorktreePath = (pathname: string): void => {
    const index = state.worktrees.findIndex((worktree) => worktree.path === pathname);
    if (index === -1) return;

    selectWorktree(state, index);
    worktreeList.setWorktrees(state.worktrees, state.worktreeSelected);
  };

  const createWorktree = async (branch: string): Promise<void> => {
    await withBusy(async () => {
      let result: GitResult;

      try {
        const branchRef = await runGitCommand(cwd, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]);
        result = await addWorktree(cwd, branch, { create: branchRef.code !== 0 });
      } catch (error) {
        setStatus(state, 'error', errorMessage(error));
        tui.requestRender();
        return;
      }

      if (result.code !== 0) {
        setStatus(state, 'error', worktreeFailureLine(result));
        tui.requestRender();
        return;
      }

      const target = worktreePath(repo.root, branch);
      let copied = 0;
      let copyFailure: string | null = null;

      try {
        copied = await copyEnvFiles(repo.root, target);
      } catch (error) {
        copyFailure = errorMessage(error);
      }

      await reload();
      selectWorktreePath(target);

      if (copyFailure !== null) {
        setStatus(state, 'error', `created ${target} · ${copyFailure}`);
        tui.requestRender();
        return;
      }

      setStatus(
        state,
        'success',
        copied === 0 ? `created ${target}` : `created ${target} · ${copied} .env files copied`,
      );
      tui.requestRender();
    });
  };

  const closeCreateBar = (): void => {
    closeCreate(state);
    branchBar.close();
    focusActivePane();
    tui.requestRender();
  };

  const openCreateBar = (): void => {
    if (busy > 0) {
      setStatus(state, 'neutral', WORKTREE_BUSY);
      tui.requestRender();
      return;
    }

    openCreate(state);
    branchBar.open('', '');
    focusActivePane();
    tui.requestRender();
  };

  const submitCreateBar = (value: string): void => {
    const branch = value.trim();

    if (branch === '') {
      branchBar.open('', value);
      setStatus(state, 'error', BRANCH_REQUIRED);
      tui.requestRender();
      return;
    }

    closeCreate(state);
    focusActivePane();
    tui.requestRender();
    void createWorktree(branch);
  };

  branchBar.onSubmit = (value) => submitCreateBar(value);
  branchBar.onEscape = () => closeCreateBar();

  const switchTab = (tab: Tab): void => {
    if (state.mode === tab) return;

    if (state.createOpen) {
      closeCreate(state);
      branchBar.close();
    }

    setMode(state, tab);
    tabs.setActive(tab);
    focusActivePane();
    tui.requestRender();

    if (tab === 'scripts') void loadScripts();
    if (tab === 'worktrees') void loadWorktrees();
    if (tab === 'git') void loadRefs();
  };

  const switchGitView = (view: GitView): void => {
    if (state.gitView === view) return;

    setGitView(state, view);
    gitViews.setActive(view);
    focusActivePane();
    tui.requestRender();

    if (view !== 'changes') void loadRefs();
  };

  const checkoutSelected = async (view: RefView, ref: Ref): Promise<void> => {
    if (busy > 0) {
      setStatus(state, 'neutral', CHECKOUT_BUSY);
      tui.requestRender();
      return;
    }

    if (ref.current) {
      setStatus(state, 'neutral', `already on ${ref.shortName}`);
      tui.requestRender();
      return;
    }

    await withBusy(async () => {
      let status: Status;

      try {
        status = await readStatus(cwd);
      } catch (error) {
        setStatus(state, 'error', errorMessage(error));
        tui.requestRender();
        return;
      }

      if (status.entries.length > 0) {
        setStatus(state, 'error', CHECKOUT_DIRTY);
        tui.requestRender();
        return;
      }

      let result: GitResult;

      try {
        result = await checkoutRef(cwd, ref);
      } catch (error) {
        setStatus(state, 'error', errorMessage(error));
        tui.requestRender();
        return;
      }

      if (result.code !== 0) {
        setStatus(state, 'error', checkoutFailureLine(result));
        tui.requestRender();
        return;
      }

      selectRef(state, view, ref.shortName);
      await reload();
      setStatus(state, 'success', checkoutMessage(ref, state.branch));
      tui.requestRender();
    });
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
      if (state.mode === 'git' && state.gitView !== 'changes') await loadRefs();
      if (state.mode === 'git' && state.view === 'diff') await diff.reload();
      if (state.mode === 'files') await reloadTree();
      if (state.mode === 'scripts') await loadScripts();
      if (state.mode === 'worktrees') await loadWorktrees();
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

  const loadDiff = async (path: string): Promise<string | PaneContent> => {
    const entry = state.files.find((file) => file.path === path);
    if (entry === undefined) throw new Error(`${path} is no longer changed`);

    const pair = await readImageDiff(cwd, repo.root, entry);
    if (pair !== null) return { kind: 'image-pair', pair };

    return await readDiff(cwd, entry);
  };

  const loadFile = async (path: string): Promise<string | PaneContent> => {
    const content = await readFileContent(repo.root, path);
    if (content.kind === 'image') return { kind: 'image', image: content.image };
    if (content.kind === 'image-too-large') {
      return `image too large (${formatBytes(content.bytes)} — ${formatBytes(MAX_IMAGE_BYTES)} cap)`;
    }
    if (content.kind === 'binary') return BINARY_FILE_TEXT;
    if (!content.truncated) return content.text;

    return `${content.text}\n${FILE_TRUNCATED_NOTE}`;
  };

  const openDiff = (path: string): void => {
    state.view = 'diff';
    diff.open(path);
    focusActivePane();
    tui.requestRender();
  };

  const absolute = (relPath: string): string => path.resolve(repo.root, relPath);

  const pathExists = async (target: string): Promise<boolean> => {
    try {
      await access(target);
      return true;
    } catch {
      return false;
    }
  };

  const launch = async (command: string, args: readonly string[], message: string): Promise<boolean> => {
    try {
      await openInEditor({ command }, args, repo.root);
      setStatus(state, 'success', message);
      return true;
    } catch (error) {
      setStatus(state, 'error', errorMessage(error));
      return false;
    } finally {
      tui.requestRender();
    }
  };

  const openInApp = async (target: string, display: string): Promise<void> => {
    if (opener === null) return;

    const command = opener.appCommand;
    const args = appOpenArgs(opener, target);
    if (command === null || args === null) {
      setStatus(state, 'error', NO_IMAGE_OPENER);
      tui.requestRender();
      return;
    }

    await launch(command, args, `opened ${display}`);
  };

  const openEditorPath = async (relPath: string, line: number | null): Promise<void> => {
    if (opener === null) return;

    const target = absolute(relPath);
    const location = line === null ? target : `${target}:${line}`;
    const display = line === null ? relPath : `${relPath}:${line}`;

    await launch(opener.command, editorArgs(opener, location), `opened ${display}`);
  };

  const openChangedEntry = async (relPath: string | null): Promise<void> => {
    if (opener === null || relPath === null) return;

    const entry = state.files.find((file) => file.path === relPath);
    if (entry === undefined) return;

    if ((await readImageDiff(cwd, repo.root, entry)) !== null) {
      const copy = absolute(entry.path);
      if (!(await pathExists(copy))) {
        setStatus(state, 'error', DELETED_IMAGE);
        tui.requestRender();
        return;
      }

      await openInApp(copy, entry.path);
      return;
    }

    const sides = await prepareDiffSides(repo.root, entry);
    snapshotDirs.add(sides);

    const opened = await launch(
      opener.command,
      zedDiffArgs(opener, sides.before, sides.after),
      `opened ${entry.path} as a diff`,
    );
    if (opened) return;

    snapshotDirs.delete(sides);
    await cleanupDiffSides(sides);
  };

  const openFilesSelection = async (): Promise<void> => {
    if (state.treeView === 'file' && state.filePath !== null) {
      const relPath = state.filePath;

      if (await isImageFile(repo.root, relPath)) {
        await openInApp(absolute(relPath), relPath);
        return;
      }

      await openEditorPath(relPath, filePane.lineAtTop());
      return;
    }

    const selected = tree.getSelected();
    if (selected === null) return;

    if (await isImageFile(repo.root, selected.path)) {
      await openInApp(absolute(selected.path), selected.path);
      return;
    }

    await openEditorPath(selected.path, null);
  };

  const openWorktreeSelection = async (): Promise<void> => {
    if (opener === null) return;

    const worktree = worktreeList.getSelected();
    if (worktree === null) return;

    await launch(opener.command, editorArgs(opener, worktree.path), `opened ${worktree.path}`);
  };

  const openSelected = async (): Promise<void> => {
    if (opener === null || opening) return;

    opening = true;

    try {
      if (state.mode === 'files') {
        await openFilesSelection();
        return;
      }

      if (state.mode === 'worktrees') {
        await openWorktreeSelection();
        return;
      }

      if (state.mode === 'git') {
        const relPath = state.view === 'diff' ? diff.currentPath : (list.getSelectedFile()?.path ?? null);
        await openChangedEntry(relPath);
      }
    } catch (error) {
      setStatus(state, 'error', errorMessage(error));
      tui.requestRender();
    } finally {
      opening = false;
    }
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

  const showSuggestionError = (error: unknown, signal: AbortSignal): void => {
    if (signal.aborted) {
      setStatus(state, 'neutral', CANCELLED_MESSAGE);
      return;
    }

    const output = errorMessage(error);
    const lines = outputLines(output);
    setStatus(state, 'error', lines[0] ?? SUGGEST_FAILED);

    if (lines.length > 1) {
      state.view = 'log';
      log.open(output);
      tui.setFocus(log);
    }
  };

  const generateCommitMessage = async (): Promise<void> => {
    if (ai === null) return;
    if (state.suggesting) return;

    if (state.staged.size === 0) {
      setStatus(state, 'neutral', NOTHING_STAGED_HINT);
      tui.requestRender();
      return;
    }

    const controller = new AbortController();
    suggestAbort = controller;
    state.suggesting = true;
    setStatus(state, 'neutral', SUGGESTING_STATUS);
    tui.requestRender();

    try {
      const [diff, subjects] = await Promise.all([stagedDiff(cwd), branchCommits(cwd)]);
      const prompt = buildPrompt({ diff, subjects, branch: state.branch });
      const message = await suggestMessage(ai, prompt, { signal: controller.signal });

      footer.setMessage(message);
      tui.setFocus(footer);
      setStatus(state, 'success', SUGGESTED_STATUS);
    } catch (error) {
      showSuggestionError(error, controller.signal);
    } finally {
      suggestAbort = undefined;
      state.suggesting = false;
      tui.requestRender();
    }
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
    createLayout({
      tabBar: tabs,
      header,
      gitViews: { pane: gitViews, visible: () => state.mode === 'git' },
      tree: { pane: tree, visible: () => state.mode === 'files' && state.treeView === 'tree' },
      filePane: { pane: filePane.view, visible: () => state.mode === 'files' && state.treeView === 'file' },
      list: {
        pane: list,
        visible: () => state.mode === 'git' && state.gitView === 'changes' && state.view === 'list',
      },
      branchList: { pane: branchList, visible: () => state.mode === 'git' && state.gitView === 'branches' },
      tagList: { pane: tagList, visible: () => state.mode === 'git' && state.gitView === 'tags' },
      diff: {
        pane: diff.view,
        visible: () => state.mode === 'git' && state.gitView === 'changes' && state.view === 'diff',
      },
      log: {
        pane: log.view,
        visible: () => state.mode === 'git' && state.gitView === 'changes' && state.view === 'log',
      },
      scriptList: { pane: scriptList, visible: () => state.mode === 'scripts' && state.scriptView === 'list' },
      scriptRun: { pane: runPane.view, visible: () => state.mode === 'scripts' && state.scriptView === 'run' },
      worktreeList: { pane: worktreeList, visible: () => state.mode === 'worktrees' },
      footer,
    }),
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
      run?.cancel();
      stopWatching();
      suggestAbort?.abort();
      for (const sides of snapshotDirs) void cleanupDiffSides(sides);
      snapshotDirs.clear();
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
      if (pane === footer || pane === argsBar || pane === branchBar) return undefined;

      if (matchesKey(data, 'tab')) {
        switchTab(cycleTab(state.mode, 1, visibleTabs(state.inWorktree)));
        return { consume: true };
      }

      if (matchesKey(data, 'shift+tab')) {
        switchTab(cycleTab(state.mode, -1, visibleTabs(state.inWorktree)));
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

        if (opener !== null && matchesKey(data, 'o')) {
          void openSelected();
          return { consume: true };
        }

        if (state.treeView === 'file' && (matchesKey(data, 'escape') || matchesKey(data, 'backspace'))) {
          backToTree();
          return { consume: true };
        }

        return undefined;
      }

      if (state.mode === 'worktrees') {
        if (matchesKey(data, 'q')) {
          quit();
          return { consume: true };
        }

        if (matchesKey(data, 'r')) {
          void reload();
          return { consume: true };
        }

        if (opener !== null && matchesKey(data, 'o')) {
          void openSelected();
          return { consume: true };
        }

        return undefined;
      }

      if (state.mode === 'scripts') {
        if (matchesKey(data, 'q')) {
          quit();
          return { consume: true };
        }

        if (pane === runPane) {
          if (matchesKey(data, 'escape')) {
            leaveRun();
            return { consume: true };
          }

          return undefined;
        }

        if (matchesKey(data, 'r')) {
          void reload();
          return { consume: true };
        }

        return undefined;
      }

      if (state.mode !== 'git') return undefined;

      if (matchesKey(data, 'h')) {
        switchGitView(cycleGitView(state.gitView, -1));
        return { consume: true };
      }

      if (matchesKey(data, 'l')) {
        switchGitView(cycleGitView(state.gitView, 1));
        return { consume: true };
      }

      if (state.gitView !== 'changes') {
        if (matchesKey(data, 'q')) {
          quit();
          return { consume: true };
        }

        if (matchesKey(data, 'r')) {
          void loadRefs();
          return { consume: true };
        }

        if (matchesKey(data, 'escape')) {
          clearStatus(state);
          tui.requestRender();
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
          showList();
          showCommitBox();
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

      if (opener !== null && matchesKey(data, 'o')) {
        void openSelected();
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
        showList();
        showCommitBox();
        return { consume: true };
      }

      if (state.view === 'list' && matchesKey(data, 'g') && ai !== null) {
        showCommitBox();
        void generateCommitMessage();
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

  const state = createState({ inWorktree: await inLinkedWorktree(options.cwd) });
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
