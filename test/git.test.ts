import assert from 'node:assert/strict';
import { chmod, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  commit,
  GitError,
  parseStatus,
  readDiff,
  readStatus,
  stage,
  stageAll,
  unstage,
  type Status,
  type StatusEntry,
} from '../src/git.ts';
import { git, makeRepo, makeUnbornRepo } from './helpers/mkrepo.ts';

const HEADER = [
  '# branch.oid 1111111111111111111111111111111111111111',
  '# branch.head main',
  '# branch.upstream origin/main',
  '# branch.ab +2 -1',
];

function porcelain(records: string[]): string {
  return records.map((record) => `${record}\0`).join('');
}

function entryFor(status: Status, path: string): StatusEntry {
  const entry = status.entries.find((candidate) => candidate.path === path);
  assert.ok(entry, `missing status entry for ${path}`);
  return entry;
}

test('parseStatus reads branch, ahead/behind and file entries', () => {
  const status = parseStatus(
    porcelain([...HEADER, '1 .M N... 100644 100644 100644 aaa bbb src/one two.ts', '? new file.txt']),
  );

  assert.equal(status.branch, 'main');
  assert.equal(status.detached, false);
  assert.equal(status.ahead, 2);
  assert.equal(status.behind, 1);
  assert.deepEqual(status.entries, [
    { path: 'src/one two.ts', index: '.', worktree: 'M', untracked: false },
    { path: 'new file.txt', index: '?', worktree: '?', untracked: true },
  ]);
});

test('parseStatus consumes the original path of a rename', () => {
  const status = parseStatus(
    porcelain([
      '# branch.oid 1111111111111111111111111111111111111111',
      '# branch.head main',
      '2 R. N... 100644 100644 100644 aaa bbb R100 sub/renamed to.txt',
      'sub/renamed from.txt',
      '1 .D N... 100644 100644 000000 aaa aaa deleted.txt',
    ]),
  );

  assert.deepEqual(status.entries, [
    {
      path: 'sub/renamed to.txt',
      orig: 'sub/renamed from.txt',
      index: 'R',
      worktree: '.',
      untracked: false,
    },
    { path: 'deleted.txt', index: '.', worktree: 'D', untracked: false },
  ]);
});

test('parseStatus reports the short SHA when HEAD is detached', () => {
  const status = parseStatus(
    porcelain(['# branch.oid 91848f8a0cd6998d60fa06c39f877e59b5954f02', '# branch.head (detached)']),
  );

  assert.equal(status.detached, true);
  assert.equal(status.unborn, false);
  assert.equal(status.branch, '91848f8');
  assert.deepEqual(status.entries, []);
});

test('parseStatus defaults ahead/behind to zero without an upstream', () => {
  const status = parseStatus(porcelain(['# branch.oid (initial)', '# branch.head main', '? first.txt']));

  assert.equal(status.branch, 'main');
  assert.equal(status.ahead, 0);
  assert.equal(status.behind, 0);
  assert.equal(status.unborn, true);
});

test('parseStatus keeps unmerged entries', () => {
  const status = parseStatus(
    porcelain(['# branch.head main', 'u UU N... 100644 100644 100644 100644 aaa bbb ccc conflict.txt']),
  );

  assert.deepEqual(status.entries, [{ path: 'conflict.txt', index: 'U', worktree: 'U', untracked: false }]);
});

test('readStatus describes every kind of change in the fixture', async (t) => {
  const repo = await makeRepo();
  t.after(repo.cleanup);

  const status = await readStatus(repo.dir);

  assert.equal(status.root, await realpath(repo.dir));
  assert.equal(status.branch, 'main');
  assert.deepEqual(status.entries.map((entry) => entry.path).sort(), [
    'deleted.txt',
    'modified.txt',
    'staged.txt',
    'sub/renamed to.txt',
    'untracked.txt',
  ]);
  assert.deepEqual(entryFor(status, 'modified.txt'), {
    path: 'modified.txt',
    index: '.',
    worktree: 'M',
    untracked: false,
  });
  assert.deepEqual(entryFor(status, 'staged.txt'), {
    path: 'staged.txt',
    index: 'M',
    worktree: 'M',
    untracked: false,
  });
  assert.deepEqual(entryFor(status, 'sub/renamed to.txt'), {
    path: 'sub/renamed to.txt',
    orig: 'sub/renamed from.txt',
    index: 'R',
    worktree: '.',
    untracked: false,
  });
  assert.deepEqual(entryFor(status, 'untracked.txt'), {
    path: 'untracked.txt',
    index: '?',
    worktree: '?',
    untracked: true,
  });
});

test('readStatus reports root-relative paths when started in a subdirectory', async (t) => {
  const repo = await makeRepo();
  t.after(repo.cleanup);

  const status = await readStatus(join(repo.dir, 'sub'));

  assert.equal(status.root, await realpath(repo.dir));
  assert.deepEqual(status.entries.map((entry) => entry.path).sort(), [
    'deleted.txt',
    'modified.txt',
    'staged.txt',
    'sub/renamed to.txt',
    'untracked.txt',
  ]);
});

test('readStatus fails with the git message outside a repository', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'tde-norepo-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  await assert.rejects(readStatus(dir), (error: unknown) => {
    assert.ok(error instanceof GitError);
    assert.match(error.message, /not a git repository/);
    return true;
  });
});

test('readDiff shows the worktree diff of an unstaged file', async (t) => {
  const repo = await makeRepo();
  t.after(repo.cleanup);

  const diff = await readDiff(repo.dir, entryFor(await readStatus(repo.dir), 'modified.txt'));

  assert.match(diff, /^@@ /m);
  assert.match(diff, /^ one$/m);
  assert.match(diff, /^\+two$/m);
});

test('readDiff shows the staged diff when the index differs from HEAD', async (t) => {
  const repo = await makeRepo();
  t.after(repo.cleanup);

  const diff = await readDiff(repo.dir, entryFor(await readStatus(repo.dir), 'staged.txt'));

  assert.match(diff, /^\+second$/m);
  assert.doesNotMatch(diff, /third/);
});

test('readDiff reads an untracked file through --no-index', async (t) => {
  const repo = await makeRepo();
  t.after(repo.cleanup);

  const diff = await readDiff(repo.dir, entryFor(await readStatus(repo.dir), 'untracked.txt'));

  assert.match(diff, /^new file mode /m);
  assert.match(diff, /^\+new$/m);
});

test('stage stages only the given paths', async (t) => {
  const repo = await makeRepo();
  t.after(repo.cleanup);

  const result = await stage(repo.dir, ['modified.txt']);

  assert.equal(result.code, 0);
  const status = await readStatus(repo.dir);
  assert.deepEqual(entryFor(status, 'modified.txt'), {
    path: 'modified.txt',
    index: 'M',
    worktree: '.',
    untracked: false,
  });
  assert.deepEqual(entryFor(status, 'deleted.txt'), {
    path: 'deleted.txt',
    index: '.',
    worktree: 'D',
    untracked: false,
  });
});

test('unstage unstages only the given paths', async (t) => {
  const repo = await makeRepo();
  t.after(repo.cleanup);

  const result = await unstage(repo.dir, ['staged.txt']);

  assert.equal(result.code, 0);
  const status = await readStatus(repo.dir);
  assert.deepEqual(entryFor(status, 'staged.txt'), {
    path: 'staged.txt',
    index: '.',
    worktree: 'M',
    untracked: false,
  });
});

test('unstage works on an unborn HEAD', async (t) => {
  const repo = await makeUnbornRepo();
  t.after(repo.cleanup);

  await writeFile(join(repo.dir, 'first.txt'), 'hello\n');
  await git(repo.dir, ['add', 'first.txt']);

  const result = await unstage(repo.dir, ['first.txt']);

  assert.equal(result.code, 0);
  const status = await readStatus(repo.dir);
  assert.deepEqual(entryFor(status, 'first.txt'), {
    path: 'first.txt',
    index: '?',
    worktree: '?',
    untracked: true,
  });
});

test('stageAll stages every change including untracked files', async (t) => {
  const repo = await makeRepo();
  t.after(repo.cleanup);

  const result = await stageAll(repo.dir);

  assert.equal(result.code, 0);
  const status = await readStatus(repo.dir);
  assert.equal(status.entries.length, 5);
  for (const entry of status.entries) {
    assert.notEqual(entry.index, '.', `${entry.path} is still unstaged`);
    assert.equal(entry.untracked, false, `${entry.path} is still untracked`);
  }
});

test('commit reads its message from stdin and commits the index', async (t) => {
  const repo = await makeRepo();
  t.after(repo.cleanup);
  const message = 'test: $HOME "quoted" `ticks`';

  const result = await commit(repo.dir, message);

  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /test: \$HOME "quoted" `ticks`/);
  assert.equal((await git(repo.dir, ['log', '-1', '--format=%s'])).trim(), message);
  assert.equal(entryFor(await readStatus(repo.dir), 'untracked.txt').untracked, true);
});

test('commit makes the first commit on an unborn HEAD', async (t) => {
  const repo = await makeUnbornRepo();
  t.after(repo.cleanup);

  await writeFile(join(repo.dir, 'first.txt'), 'hello\n');
  await git(repo.dir, ['add', 'first.txt']);

  const result = await commit(repo.dir, 'test: first commit');

  assert.equal(result.code, 0, result.output);
  assert.equal((await git(repo.dir, ['log', '-1', '--format=%s'])).trim(), 'test: first commit');
  assert.equal((await git(repo.dir, ['rev-parse', '--verify', 'HEAD'])).trim().length, 40);
});

test('commit surfaces hook failures verbatim and leaves the index alone', async (t) => {
  const repo = await makeRepo();
  t.after(repo.cleanup);

  const hook = join(repo.dir, '.git', 'hooks', 'pre-commit');
  await writeFile(hook, '#!/bin/sh\necho "hook rejects this commit" >&2\nexit 1\n');
  await chmod(hook, 0o755);

  const result = await commit(repo.dir, 'test: rejected');

  assert.equal(result.code, 1);
  assert.match(result.output, /hook rejects this commit/);
  assert.equal(entryFor(await readStatus(repo.dir), 'staged.txt').index, 'M');
});
