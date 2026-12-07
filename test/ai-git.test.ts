import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';

import { branchCommits, recentCommits, stagedDiff } from '../src/git.ts';
import { git, makeRemoteRepo, makeRepo, makeUnbornRepo } from './helpers/mkrepo.ts';

test('stagedDiff shows the staged version of a file that is also modified', async (t) => {
  const repo = await makeRepo();
  t.after(repo.cleanup);

  const diff = await stagedDiff(repo.dir);

  assert.match(diff, /^\+second$/m);
  assert.doesNotMatch(diff, /third/);
});

test('stagedDiff leaves worktree edits, untracked files and unstaged deletions out', async (t) => {
  const repo = await makeRepo();
  t.after(repo.cleanup);

  const diff = await stagedDiff(repo.dir);

  assert.match(diff, /staged\.txt/);
  assert.doesNotMatch(diff, /modified\.txt/);
  assert.doesNotMatch(diff, /untracked\.txt/);
  assert.doesNotMatch(diff, /deleted\.txt/);
  assert.doesNotMatch(diff, /node_modules/);
});

test('stagedDiff is empty when the index matches HEAD', async (t) => {
  const repo = await makeRepo();
  t.after(repo.cleanup);
  await git(repo.dir, ['add', '-A']);
  await git(repo.dir, ['commit', '-q', '-m', 'Commit everything']);

  assert.equal(await stagedDiff(repo.dir), '');
});

test('stagedDiff reads the index of an unborn HEAD', async (t) => {
  const repo = await makeUnbornRepo();
  t.after(repo.cleanup);
  await writeFile(join(repo.dir, 'first.txt'), 'hello\n');
  await git(repo.dir, ['add', 'first.txt']);

  const diff = await stagedDiff(repo.dir);

  assert.match(diff, /^new file mode /m);
  assert.match(diff, /^\+hello$/m);
});

test('recentCommits returns an empty array when HEAD has no commits', async (t) => {
  const repo = await makeUnbornRepo();
  t.after(repo.cleanup);

  assert.deepEqual(await recentCommits(repo.dir), []);
});

test('recentCommits returns newest-first subjects capped at 20', async (t) => {
  const repo = await makeUnbornRepo();
  t.after(repo.cleanup);
  for (let index = 0; index < 25; index += 1) {
    await git(repo.dir, ['commit', '-q', '--allow-empty', '-m', `Change number ${index}`]);
  }

  const subjects = await recentCommits(repo.dir);

  assert.equal(subjects.length, 20);
  assert.equal(subjects[0], 'Change number 24');
  assert.equal(subjects[19], 'Change number 5');
});

test('recentCommits honours an explicit count and drops bodies', async (t) => {
  const repo = await makeUnbornRepo();
  t.after(repo.cleanup);
  await git(repo.dir, ['commit', '-q', '--allow-empty', '-m', 'First subject\n\nbody text']);
  await git(repo.dir, ['commit', '-q', '--allow-empty', '-m', 'Second subject\n\nmore body']);

  assert.deepEqual(await recentCommits(repo.dir, 1), ['Second subject']);
});

test('branchCommits returns only the commits made on the branch', async (t) => {
  const repo = await makeUnbornRepo();
  t.after(repo.cleanup);
  await git(repo.dir, ['commit', '-q', '--allow-empty', '-m', 'Base one']);
  await git(repo.dir, ['commit', '-q', '--allow-empty', '-m', 'Base two']);
  await git(repo.dir, ['checkout', '-q', '-b', 'feature']);
  await git(repo.dir, ['commit', '-q', '--allow-empty', '-m', 'Feature one']);
  await git(repo.dir, ['commit', '-q', '--allow-empty', '-m', 'Feature two']);

  assert.deepEqual(await branchCommits(repo.dir), ['Feature two', 'Feature one']);
});

test('branchCommits ignores commits the base branch gained after the branch was cut', async (t) => {
  const repo = await makeUnbornRepo();
  t.after(repo.cleanup);
  await git(repo.dir, ['commit', '-q', '--allow-empty', '-m', 'Base one']);
  await git(repo.dir, ['checkout', '-q', '-b', 'feature']);
  await git(repo.dir, ['commit', '-q', '--allow-empty', '-m', 'Feature one']);
  await git(repo.dir, ['checkout', '-q', 'main']);
  await git(repo.dir, ['commit', '-q', '--allow-empty', '-m', 'Main later']);
  await git(repo.dir, ['checkout', '-q', 'feature']);

  assert.deepEqual(await branchCommits(repo.dir), ['Feature one']);
});

test('branchCommits keeps pushed branch commits instead of only the unpushed ones', async (t) => {
  const repo = await makeRemoteRepo();
  t.after(repo.cleanup);
  await git(repo.dir, ['checkout', '-q', '-b', 'feature']);
  await git(repo.dir, ['commit', '-q', '--allow-empty', '-m', 'Pushed change']);
  await git(repo.dir, ['push', '-q', '-u', 'origin', 'feature']);
  await git(repo.dir, ['commit', '-q', '--allow-empty', '-m', 'Local change']);
  await git(repo.dir, ['remote', 'set-head', 'origin', 'main']);

  assert.deepEqual(await branchCommits(repo.dir), ['Local change', 'Pushed change']);
});

test('branchCommits falls back to the last 20 when the branch adds no commits', async (t) => {
  const repo = await makeUnbornRepo();
  t.after(repo.cleanup);
  for (let index = 0; index < 25; index += 1) {
    await git(repo.dir, ['commit', '-q', '--allow-empty', '-m', `Change number ${index}`]);
  }

  const subjects = await branchCommits(repo.dir);

  assert.equal(subjects.length, 20);
  assert.equal(subjects[0], 'Change number 24');
});
