import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';

import {
  addWorktree,
  copyEnvFiles,
  inLinkedWorktree,
  listWorktrees,
  parseWorktreeList,
  worktreePath,
} from '../src/worktrees.ts';
import { addLinkedWorktree, git } from './helpers/mkrepo.ts';

const PORCELAIN = [
  'worktree /repo',
  'HEAD 1111111111111111111111111111111111111111',
  'branch refs/heads/main',
  '',
  'worktree /repo-worktrees/feat/x',
  'HEAD 2222222222222222222222222222222222222222',
  'branch refs/heads/feat/x',
  '',
  'worktree /repo-worktrees/detached',
  'HEAD 3333333333333333333333333333333333333333',
  'detached',
  '',
  'worktree /repo-worktrees/locked',
  'HEAD 4444444444444444444444444444444444444444',
  'branch refs/heads/locked',
  'locked',
  '',
  'worktree /repo-worktrees/locked-reason',
  'HEAD 5555555555555555555555555555555555555555',
  'branch refs/heads/locked-reason',
  'locked checked out on another machine',
  '',
  'worktree /repo-worktrees/prunable',
  'HEAD 6666666666666666666666666666666666666666',
  'branch refs/heads/prunable',
  'prunable gitdir file points to non-existent location',
  '',
  'worktree /bare',
  'bare',
  '',
].join('\n');

async function makeWorktreeRepo(t: TestContext): Promise<string> {
  const base = await mkdtemp(join(tmpdir(), 'tde-worktrees-'));
  t.after(() => rm(base, { recursive: true, force: true }));

  const dir = join(base, 'repo');
  await mkdir(dir, { recursive: true });
  await git(dir, ['init', '-q', '-b', 'main']);
  await git(dir, ['config', 'user.email', 'tde@example.com']);
  await git(dir, ['config', 'user.name', 'tde']);
  await git(dir, ['config', 'commit.gpgsign', 'false']);
  await writeFile(join(dir, 'file.txt'), 'one\n');
  await git(dir, ['add', '-A']);
  await git(dir, ['commit', '-q', '-m', 'base']);

  return dir;
}

async function exists(target: string): Promise<boolean> {
  try {
    await stat(target);
    return true;
  } catch {
    return false;
  }
}

test('parseWorktreeList marks the first record as main and reads branch, detached, locked, prunable, and bare', () => {
  const worktrees = parseWorktreeList(PORCELAIN);

  assert.deepEqual(
    worktrees.map((worktree) => worktree.path),
    [
      '/repo',
      '/repo-worktrees/feat/x',
      '/repo-worktrees/detached',
      '/repo-worktrees/locked',
      '/repo-worktrees/locked-reason',
      '/repo-worktrees/prunable',
      '/bare',
    ],
  );
  assert.deepEqual(worktrees[0], {
    path: '/repo',
    head: '1111111111111111111111111111111111111111',
    branch: 'main',
    main: true,
    locked: null,
    prunable: null,
    bare: false,
  });
  assert.deepEqual(worktrees[1], {
    path: '/repo-worktrees/feat/x',
    head: '2222222222222222222222222222222222222222',
    branch: 'feat/x',
    main: false,
    locked: null,
    prunable: null,
    bare: false,
  });
  assert.equal(worktrees[2].branch, null);
  assert.equal(worktrees[2].locked, null);
  assert.equal(worktrees[3].locked, '');
  assert.equal(worktrees[4].locked, 'checked out on another machine');
  assert.equal(worktrees[5].locked, null);
  assert.equal(worktrees[5].prunable, 'gitdir file points to non-existent location');
  assert.deepEqual(worktrees[6], {
    path: '/bare',
    head: '',
    branch: null,
    main: false,
    locked: null,
    prunable: null,
    bare: true,
  });
  assert.equal(worktrees.filter((worktree) => worktree.main).length, 1);
});

test('parseWorktreeList returns nothing for empty output', () => {
  assert.deepEqual(parseWorktreeList(''), []);
});

test('listWorktrees lists the main checkout first and then the linked worktree', async (t) => {
  const dir = await makeWorktreeRepo(t);
  const linked = await addLinkedWorktree(dir, 'feat/x');

  const worktrees = await listWorktrees(dir);

  assert.equal(worktrees.length, 2);
  assert.equal(worktrees[0].main, true);
  assert.equal(worktrees[0].branch, 'main');
  assert.match(worktrees[0].head, /^[0-9a-f]{40}$/);
  assert.equal(worktrees[1].main, false);
  assert.equal(worktrees[1].branch, 'feat/x');
  assert.equal(worktrees[1].head, worktrees[0].head);
  assert.equal(worktrees[1].path, await realpath(linked));
});

test('inLinkedWorktree is false in a normal checkout and true in a linked one', async (t) => {
  const dir = await makeWorktreeRepo(t);

  assert.equal(await inLinkedWorktree(dir), false);
  await mkdir(join(dir, 'sub'), { recursive: true });
  assert.equal(await inLinkedWorktree(join(dir, 'sub')), false);

  const linked = await addLinkedWorktree(dir, 'feat/x');
  assert.equal(await inLinkedWorktree(linked), true);
});

test('inLinkedWorktree returns false instead of throwing outside a repository', async (t) => {
  const base = await mkdtemp(join(tmpdir(), 'tde-worktrees-plain-'));
  t.after(() => rm(base, { recursive: true, force: true }));

  assert.equal(await inLinkedWorktree(base), false);
});

test('worktreePath puts the checkout in a sibling directory named after the repo', () => {
  assert.equal(worktreePath('/x/tde', 'feat/a'), '/x/tde-worktrees/feat/a');
  assert.equal(worktreePath('/x/tde', 'main'), '/x/tde-worktrees/main');
});

test('addWorktree creates a missing branch and makes the intermediate directory', async (t) => {
  const dir = await makeWorktreeRepo(t);
  const head = (await git(dir, ['rev-parse', 'HEAD'])).trim();

  const result = await addWorktree(dir, 'feat/x', { create: true });
  const target = worktreePath(dir, 'feat/x');

  assert.equal(result.code, 0);
  assert.equal(await exists(target), true);
  assert.equal((await git(target, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim(), 'feat/x');
  assert.equal((await git(target, ['rev-parse', 'HEAD'])).trim(), head);
  assert.equal((await listWorktrees(dir)).length, 2);
});

test('addWorktree checks out an existing branch without creating it', async (t) => {
  const dir = await makeWorktreeRepo(t);
  await git(dir, ['branch', 'topic']);

  const result = await addWorktree(dir, 'topic', { create: false });
  const target = worktreePath(dir, 'topic');

  assert.equal(result.code, 0);
  assert.equal((await git(target, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim(), 'topic');
});

test('addWorktree reports a nonzero code for a branch checked out elsewhere', async (t) => {
  const dir = await makeWorktreeRepo(t);
  await addLinkedWorktree(dir, 'feat/x');

  const result = await addWorktree(dir, 'feat/x', { create: false });

  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /already/);
  assert.equal((await listWorktrees(dir)).length, 2);
});

test('copyEnvFiles keeps relative paths and skips node_modules, .git, and other worktree checkouts', async (t) => {
  const base = await mkdtemp(join(tmpdir(), 'tde-env-'));
  t.after(() => rm(base, { recursive: true, force: true }));

  const from = join(base, 'repo');
  const to = join(base, 'repo-worktrees', 'feat', 'x');

  const files: Record<string, string> = {
    '.env': 'root\n',
    '.env.local': 'local\n',
    'sub/.env.local': 'sub local\n',
    'sub/deeper/.env.production': 'deep\n',
    'node_modules/pkg/.env': 'dependency\n',
    'repo-worktrees/main/.env': 'other worktree\n',
    '.git/.env': 'git metadata\n',
    'src/notes.txt': 'not env\n',
    'environment.txt': 'not env\n',
  };

  for (const [relative, content] of Object.entries(files)) {
    const target = join(from, relative);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, content);
  }

  const copied = await copyEnvFiles(from, to);

  assert.equal(copied, 4);
  assert.equal(await readFile(join(to, '.env'), 'utf8'), 'root\n');
  assert.equal(await readFile(join(to, '.env.local'), 'utf8'), 'local\n');
  assert.equal(await readFile(join(to, 'sub', '.env.local'), 'utf8'), 'sub local\n');
  assert.equal(await readFile(join(to, 'sub', 'deeper', '.env.production'), 'utf8'), 'deep\n');
  assert.equal(await exists(join(to, 'node_modules')), false);
  assert.equal(await exists(join(to, 'repo-worktrees')), false);
  assert.equal(await exists(join(to, '.git')), false);
  assert.equal(await exists(join(to, 'src')), false);
  assert.equal(await exists(join(to, 'environment.txt')), false);
});

test('copyEnvFiles returns zero when the source has no env files', async (t) => {
  const base = await mkdtemp(join(tmpdir(), 'tde-env-empty-'));
  t.after(() => rm(base, { recursive: true, force: true }));

  const from = join(base, 'repo');
  const to = join(base, 'target');
  await mkdir(join(from, 'src'), { recursive: true });
  await writeFile(join(from, 'src', 'main.ts'), 'export {};\n');

  assert.equal(await copyEnvFiles(from, to), 0);
  assert.equal(await exists(to), false);
});
