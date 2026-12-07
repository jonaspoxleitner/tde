import { copyFile, mkdir, readdir } from 'node:fs/promises';
import path from 'node:path';

import { GitError, repoRoot, runGitCommand, type GitResult } from './git.ts';

const BRANCH_PREFIX = 'refs/heads/';
const SKIPPED_DIRECTORIES = new Set(['.git', 'node_modules']);
const WORKTREE_DIRECTORY_SUFFIX = '-worktrees';
const ENV_PREFIX = '.env';

export type Worktree = {
  path: string;
  head: string;
  branch: string | null;
  main: boolean;
  locked: string | null;
  prunable: string | null;
  bare: boolean;
};

export type AddWorktreeOptions = {
  create: boolean;
};

function splitRecord(record: string): { key: string; value: string } {
  const space = record.indexOf(' ');
  if (space === -1) return { key: record, value: '' };

  return { key: record.slice(0, space), value: record.slice(space + 1) };
}

function newWorktree(pathname: string, main: boolean): Worktree {
  return { path: pathname, head: '', branch: null, main, locked: null, prunable: null, bare: false };
}

function applyRecord(worktree: Worktree, key: string, value: string): void {
  if (key === 'HEAD') {
    worktree.head = value;
    return;
  }

  if (key === 'branch') {
    worktree.branch = value.startsWith(BRANCH_PREFIX) ? value.slice(BRANCH_PREFIX.length) : value;
    return;
  }

  if (key === 'detached') {
    worktree.branch = null;
    return;
  }

  if (key === 'locked') {
    worktree.locked = value;
    return;
  }

  if (key === 'prunable') {
    worktree.prunable = value;
    return;
  }

  if (key === 'bare') worktree.bare = true;
}

export function parseWorktreeList(raw: string): Worktree[] {
  const worktrees: Worktree[] = [];

  for (const block of raw.split('\n\n')) {
    let worktree: Worktree | null = null;

    for (const record of block.split('\n')) {
      if (record === '') continue;

      const { key, value } = splitRecord(record);

      if (key === 'worktree') {
        worktree = newWorktree(value, worktrees.length === 0);
        worktrees.push(worktree);
        continue;
      }

      if (worktree !== null) applyRecord(worktree, key, value);
    }
  }

  return worktrees;
}

export async function listWorktrees(cwd: string): Promise<Worktree[]> {
  const result = await runGitCommand(cwd, ['worktree', 'list', '--porcelain']);
  if (result.code !== 0) {
    throw new GitError(result.stderr.trim() || result.stdout.trim() || 'git worktree list failed', result.code);
  }

  return parseWorktreeList(result.stdout);
}

export async function inLinkedWorktree(cwd: string): Promise<boolean> {
  let output: string;

  try {
    const result = await runGitCommand(cwd, ['rev-parse', '--show-toplevel', '--git-dir', '--git-common-dir']);
    if (result.code !== 0) return false;

    output = result.stdout;
  } catch {
    return false;
  }

  const [root, gitDir, commonDir] = output.trim().split('\n');
  if (root === undefined || gitDir === undefined || commonDir === undefined) return false;

  // A linked worktree carries its own git dir under the main checkout's .git/worktrees while sharing the common dir.
  return path.resolve(root, gitDir) !== path.resolve(root, commonDir);
}

export function worktreePath(root: string, branch: string): string {
  return path.join(path.dirname(root), `${path.basename(root)}${WORKTREE_DIRECTORY_SUFFIX}`, branch);
}

export async function addWorktree(cwd: string, branch: string, options: AddWorktreeOptions): Promise<GitResult> {
  const target = worktreePath(await repoRoot(cwd), branch);
  await mkdir(path.dirname(target), { recursive: true });

  const args = options.create ? ['worktree', 'add', '-b', branch, target] : ['worktree', 'add', target, branch];

  return await runGitCommand(cwd, args);
}

async function copyEnvTree(fromRoot: string, toRoot: string, relative: string): Promise<number> {
  const source = relative === '' ? fromRoot : path.join(fromRoot, relative);
  const entries = await readdir(source, { withFileTypes: true });
  let copied = 0;

  for (const entry of entries) {
    const entryPath = relative === '' ? entry.name : path.join(relative, entry.name);

    if (entry.isDirectory()) {
      // `.git` and `node_modules` hold no env files, and a `*-worktrees` sibling holds another checkout of this repository.
      if (SKIPPED_DIRECTORIES.has(entry.name)) continue;
      if (entry.name.endsWith(WORKTREE_DIRECTORY_SUFFIX)) continue;

      copied += await copyEnvTree(fromRoot, toRoot, entryPath);
      continue;
    }

    if (!entry.isFile() || !entry.name.startsWith(ENV_PREFIX)) continue;

    const target = path.join(toRoot, entryPath);
    await mkdir(path.dirname(target), { recursive: true });
    await copyFile(path.join(fromRoot, entryPath), target);
    copied += 1;
  }

  return copied;
}

export async function copyEnvFiles(fromRoot: string, toRoot: string): Promise<number> {
  return await copyEnvTree(fromRoot, toRoot, '');
}
