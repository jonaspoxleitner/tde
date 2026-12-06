import { watch, type FSWatcher } from 'node:fs';
import path from 'node:path';

export const DEBOUNCE_MS = 250;
export const CAP_MS = 1000;

const GIT_DIR = '.git';
const GIT_FILES = new Set(['index', 'HEAD', 'packed-refs', 'MERGE_HEAD', 'REBASE_HEAD', 'CHERRY_PICK_HEAD']);
const NOISE_NAMES = new Set(['.DS_Store', '4913']);
const NOISE_SUFFIXES = ['~', '.swp', '.swx'];

export type WatchOptions = {
  onChange: () => void;
  onError: (error: Error) => void;
};

export type WatchHandle = {
  close(): void;
  setIgnoredDirs(dirs: readonly string[]): void;
};

export type Debounce = {
  trigger(): void;
  cancel(): void;
};

function toRelativePath(value: string): string {
  const slashed = value.replaceAll('\\', '/');
  return slashed.startsWith('./') ? slashed.slice(2) : slashed;
}

function ignorePrefix(dir: string): string {
  return toRelativePath(dir).replace(/\/+$/, '');
}

function isEditorNoise(relPath: string): boolean {
  const name = relPath.slice(relPath.lastIndexOf('/') + 1);
  if (NOISE_NAMES.has(name)) return true;
  if (name.startsWith('.#')) return true;

  return NOISE_SUFFIXES.some((suffix) => name.endsWith(suffix));
}

export function shouldIgnoreChange(relPath: string, ignoredDirs: Iterable<string>): boolean {
  const target = toRelativePath(relPath);
  if (target === '') return true;
  if (target === GIT_DIR || target.startsWith(`${GIT_DIR}/`)) return true;
  if (isEditorNoise(target)) return true;

  for (const dir of ignoredDirs) {
    const prefix = ignorePrefix(dir);
    if (prefix === '') continue;
    if (target === prefix || target.startsWith(`${prefix}/`)) return true;
  }

  return false;
}

export function createDebounce(fire: () => void, options: { debounceMs?: number; capMs?: number } = {}): Debounce {
  const debounceMs = options.debounceMs ?? DEBOUNCE_MS;
  const capMs = options.capMs ?? CAP_MS;
  let timer: NodeJS.Timeout | undefined;
  let firstAt = 0;

  const clear = (): void => {
    if (timer === undefined) return;

    clearTimeout(timer);
    timer = undefined;
  };

  return {
    trigger() {
      const now = Date.now();
      if (timer === undefined) firstAt = now;

      // The cap bounds how long a continuous stream of events can postpone the callback.
      const remaining = Math.max(0, Math.min(debounceMs, firstAt + capMs - now));
      clear();
      timer = setTimeout(() => {
        timer = undefined;
        fire();
      }, remaining);
    },
    cancel() {
      clear();
    },
  };
}

function watchFailure(target: string, error: unknown): Error {
  const reason = error instanceof Error ? error.message : String(error);
  return new Error(`cannot watch ${target}: ${reason}`);
}

export function startWatching(root: string, options: WatchOptions): WatchHandle {
  const watchers: FSWatcher[] = [];
  let ignoredDirs: readonly string[] = [];
  let closed = false;

  const debounce = createDebounce(() => {
    if (closed) return;
    options.onChange();
  });

  const fail = (target: string, error: unknown): void => {
    if (closed) return;
    options.onError(watchFailure(target, error));
  };

  const open = (target: string, recursive: boolean, relevant: (relPath: string) => boolean): void => {
    let watcher: FSWatcher;

    try {
      watcher = watch(target, { recursive, persistent: true }, (_event, filename) => {
        if (closed) return;
        if (filename === null || relevant(toRelativePath(filename))) debounce.trigger();
      });
    } catch (error) {
      fail(target, error);
      return;
    }

    watcher.on('error', (error) => fail(target, error));
    watchers.push(watcher);
  };

  open(root, true, (relPath) => !shouldIgnoreChange(relPath, ignoredDirs));
  open(path.join(root, GIT_DIR), false, (relPath) => GIT_FILES.has(relPath));
  open(path.join(root, GIT_DIR, 'refs'), true, () => true);

  return {
    close() {
      if (closed) return;
      closed = true;
      debounce.cancel();
      for (const watcher of watchers) watcher.close();
      watchers.length = 0;
    },
    setIgnoredDirs(dirs) {
      ignoredDirs = [...dirs];
    },
  };
}
