import { indexHasChanges, readStatus, type Status, type StatusEntry } from './git.ts';

export type View = 'list' | 'diff' | 'log';

export type Mode = 'git' | 'files' | 'scripts';

export type ScriptView = 'list' | 'run';

export type TreeView = 'tree' | 'file';

export type StatusTone = 'neutral' | 'success' | 'error';

export type AppState = {
  files: StatusEntry[];
  branch: string;
  ahead: number;
  behind: number;
  detached: boolean;
  unborn: boolean;
  staged: Set<string>;
  selected: number;
  view: View;
  mode: Mode;
  treeExpanded: Set<string>;
  treeSelected: string | null;
  treeView: TreeView;
  filePath: string | null;
  scriptSelected: string | null;
  scriptView: ScriptView;
  scriptArgs: Map<string, string>;
  argsOpen: boolean;
  suggesting: boolean;
  statusLine: string;
  statusTone: StatusTone;
};

export function createState(): AppState {
  return {
    files: [],
    branch: '',
    ahead: 0,
    behind: 0,
    detached: false,
    unborn: false,
    staged: new Set(),
    selected: 0,
    view: 'list',
    mode: 'files',
    treeExpanded: new Set(),
    treeSelected: null,
    treeView: 'tree',
    filePath: null,
    scriptSelected: null,
    scriptView: 'list',
    scriptArgs: new Map(),
    argsOpen: false,
    suggesting: false,
    statusLine: '',
    statusTone: 'neutral',
  };
}

export function setMode(state: AppState, mode: Mode): void {
  state.mode = mode;
}

export function selectTree(state: AppState, path: string | null): void {
  state.treeSelected = path;
}

export function selectScript(state: AppState, id: string | null): void {
  state.scriptSelected = id;
}

export function getScriptArgs(state: AppState, id: string): string {
  return state.scriptArgs.get(id) ?? '';
}

export function setScriptArgs(state: AppState, id: string, value: string): void {
  if (value.trim() === '') {
    state.scriptArgs.delete(id);
    return;
  }

  state.scriptArgs.set(id, value);
}

export function openArgs(state: AppState): void {
  state.argsOpen = true;
}

export function closeArgs(state: AppState): void {
  state.argsOpen = false;
}

export function showScriptRun(state: AppState): void {
  state.scriptView = 'run';
  state.argsOpen = false;
}

export function showScriptList(state: AppState): void {
  state.scriptView = 'list';
  state.argsOpen = false;
}

export function toggleDir(state: AppState, path: string, expanded: boolean): void {
  if (expanded) {
    state.treeExpanded.add(path);
    return;
  }

  state.treeExpanded.delete(path);
  const prefix = `${path}/`;
  for (const dirPath of [...state.treeExpanded]) {
    if (dirPath.startsWith(prefix)) state.treeExpanded.delete(dirPath);
  }
}

export function openFileInTree(state: AppState, path: string): void {
  state.treeSelected = path;
  state.filePath = path;
  state.treeView = 'file';
}

export function showTree(state: AppState): void {
  state.treeView = 'tree';
}

export function setStatus(state: AppState, tone: StatusTone, line: string): void {
  state.statusTone = tone;
  state.statusLine = line;
}

export function clearStatus(state: AppState): void {
  setStatus(state, 'neutral', '');
}

function orderFiles(entries: readonly StatusEntry[]): StatusEntry[] {
  return [...entries.filter((entry) => !entry.untracked), ...entries.filter((entry) => entry.untracked)];
}

function selectionAfter(files: readonly StatusEntry[], path: string | undefined, index: number): number {
  if (files.length === 0) return 0;

  const found = path === undefined ? -1 : files.findIndex((entry) => entry.path === path);
  const candidate = found === -1 ? index : found;
  return Math.max(0, Math.min(candidate, files.length - 1));
}

export function applyStatus(state: AppState, status: Status): void {
  const path = state.files[state.selected]?.path;
  const files = orderFiles(status.entries);

  state.files = files;
  state.branch = status.branch;
  state.ahead = status.ahead;
  state.behind = status.behind;
  state.detached = status.detached;
  state.unborn = status.unborn;
  state.staged = new Set(files.filter(indexHasChanges).map((entry) => entry.path));
  state.selected = selectionAfter(files, path, state.selected);
}

export async function refresh(cwd: string, state: AppState): Promise<Status> {
  const status = await readStatus(cwd);
  applyStatus(state, status);
  return status;
}
