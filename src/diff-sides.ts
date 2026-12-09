import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { indexHasChanges, readBlob, type StatusEntry } from './git.ts';

const DIR_PREFIX = 'tde-diff-';
const BEFORE = 'before';
const AFTER = 'after';

export type DiffSides = {
  before: string;
  after: string;
  dir: string;
};

type SideContents = {
  before: Buffer | null;
  after: Buffer | null;
};

async function worktreeFile(root: string, relPath: string): Promise<Buffer | null> {
  try {
    return await readFile(path.resolve(root, relPath));
  } catch {
    return null;
  }
}

async function sideContents(root: string, entry: StatusEntry): Promise<SideContents> {
  if (entry.untracked) return { before: null, after: await worktreeFile(root, entry.path) };

  if (indexHasChanges(entry)) {
    return {
      before: await readBlob(root, `HEAD:${entry.orig ?? entry.path}`),
      after: await readBlob(root, `:${entry.path}`),
    };
  }

  return { before: await readBlob(root, `:${entry.path}`), after: await worktreeFile(root, entry.path) };
}

async function writeSide(dir: string, side: string, relPath: string, bytes: Buffer | null): Promise<string> {
  const target = path.join(dir, side, relPath);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, bytes ?? Buffer.alloc(0));

  return target;
}

export async function prepareDiffSides(root: string, entry: StatusEntry): Promise<DiffSides> {
  const contents = await sideContents(root, entry);
  const dir = await mkdtemp(path.join(tmpdir(), DIR_PREFIX));

  const before = await writeSide(dir, BEFORE, entry.path, contents.before);
  const after = await writeSide(dir, AFTER, entry.path, contents.after);

  return { before, after, dir };
}

export async function cleanupDiffSides(sides: DiffSides): Promise<void> {
  await rm(sides.dir, { recursive: true, force: true }).catch(() => undefined);
}
