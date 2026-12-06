import { indexHasChanges, readStatus, type Status, type StatusEntry } from './git.ts';

export type View = 'list' | 'diff' | 'log';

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
    statusLine: '',
    statusTone: 'neutral',
  };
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
