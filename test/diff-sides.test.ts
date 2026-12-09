import assert from 'node:assert/strict';
import { access, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import test from 'node:test';

import { cleanupDiffSides, prepareDiffSides, type DiffSides } from '../src/diff-sides.ts';
import { readStatus, type StatusEntry } from '../src/git.ts';
import { git, makeRepo, makeUnbornRepo, type Fixture } from './helpers/mkrepo.ts';

async function entryFor(root: string, relPath: string): Promise<StatusEntry> {
  const status = await readStatus(root);
  const entry = status.entries.find((candidate) => candidate.path === relPath);
  assert.ok(entry, `missing status entry for ${relPath}`);

  return entry;
}

async function sidesFor(fixture: Fixture, relPath: string): Promise<DiffSides> {
  const sides = await prepareDiffSides(fixture.dir, await entryFor(fixture.dir, relPath));
  assert.equal(dirname(sides.dir), tmpdir());
  assert.ok(basename(sides.dir).startsWith('tde-diff-'));

  return sides;
}

async function assertSides(sides: DiffSides, relPath: string, before: string, after: string): Promise<void> {
  assert.equal(sides.before, join(sides.dir, 'before', relPath));
  assert.equal(sides.after, join(sides.dir, 'after', relPath));
  assert.equal(await readFile(sides.before, 'utf8'), before);
  assert.equal(await readFile(sides.after, 'utf8'), after);
}

async function assertCleaned(sides: DiffSides): Promise<void> {
  await cleanupDiffSides(sides);
  await assert.rejects(access(sides.dir));
  await cleanupDiffSides(sides);
  await assert.rejects(access(sides.dir));
}

test('prepareDiffSides compares HEAD with the index for a staged change', async (t) => {
  const fixture = await makeUnbornRepo();
  t.after(fixture.cleanup);

  await writeFile(join(fixture.dir, 'staged.txt'), 'base\n');
  await git(fixture.dir, ['add', '-A']);
  await git(fixture.dir, ['commit', '-q', '-m', 'base']);
  await writeFile(join(fixture.dir, 'staged.txt'), 'base\nstaged\n');
  await git(fixture.dir, ['add', 'staged.txt']);

  const sides = await sidesFor(fixture, 'staged.txt');
  await assertSides(sides, 'staged.txt', 'base\n', 'base\nstaged\n');
  await assertCleaned(sides);
});

test('prepareDiffSides compares the index with the worktree for an unstaged change', async (t) => {
  const fixture = await makeRepo();
  t.after(fixture.cleanup);

  const sides = await sidesFor(fixture, 'modified.txt');
  await assertSides(sides, 'modified.txt', 'one\n', 'one\ntwo\n');
  await assertCleaned(sides);
});

test('prepareDiffSides ignores the worktree when the index also changed', async (t) => {
  const fixture = await makeRepo();
  t.after(fixture.cleanup);

  const entry = await entryFor(fixture.dir, 'staged.txt');
  assert.equal(`${entry.index}${entry.worktree}`, 'MM');

  const sides = await sidesFor(fixture, 'staged.txt');
  await assertSides(sides, 'staged.txt', 'first\n', 'first\nsecond\n');
  await assertCleaned(sides);
});

test('prepareDiffSides starts an untracked file from an empty side', async (t) => {
  const fixture = await makeRepo();
  t.after(fixture.cleanup);

  const sides = await sidesFor(fixture, 'untracked.txt');
  await assertSides(sides, 'untracked.txt', '', 'new\n');
  await assertCleaned(sides);
});

test('prepareDiffSides keeps the indexed content of a deleted file as the before side', async (t) => {
  const fixture = await makeRepo();
  t.after(fixture.cleanup);

  const sides = await sidesFor(fixture, 'deleted.txt');
  await assertSides(sides, 'deleted.txt', 'gone\n', '');
  await assertCleaned(sides);
});

test('prepareDiffSides reads the original blob of a staged rename', async (t) => {
  const fixture = await makeRepo();
  t.after(fixture.cleanup);

  const entry = await entryFor(fixture.dir, 'sub/renamed to.txt');
  assert.equal(entry.orig, 'sub/renamed from.txt');

  const sides = await sidesFor(fixture, 'sub/renamed to.txt');
  await assertSides(sides, 'sub/renamed to.txt', 'moving\n', 'moving\n');
  await assertCleaned(sides);
});

test('prepareDiffSides starts from an empty side when HEAD is unborn', async (t) => {
  const fixture = await makeUnbornRepo();
  t.after(fixture.cleanup);

  await writeFile(join(fixture.dir, 'first.txt'), 'first\n');
  await git(fixture.dir, ['add', 'first.txt']);

  const sides = await sidesFor(fixture, 'first.txt');
  await assertSides(sides, 'first.txt', '', 'first\n');
  await assertCleaned(sides);
});
