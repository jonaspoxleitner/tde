import assert from 'node:assert/strict';
import { chmod, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  commit,
  currentBranch,
  GitError,
  parseStatus,
  pull,
  push,
  readBlob,
  readDiff,
  readStatus,
  stage,
  stageAll,
  unstage,
  unstageAll,
  upstream,
  type Status,
  type StatusEntry,
} from '../src/git.ts';
import { cloneRemote, git, makeRemoteRepo, makeRepo, makeUnbornRepo } from './helpers/mkrepo.ts';
import { RED_1X1_PNG } from './helpers/images.ts';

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

test('parseStatus collects ignored paths without adding entries', () => {
  const status = parseStatus(porcelain(['# branch.head main', '! node_modules/', '! dist/', '? new.txt']));

  assert.deepEqual(status.ignored, ['node_modules/', 'dist/']);
  assert.deepEqual(status.entries, [{ path: 'new.txt', index: '?', worktree: '?', untracked: true }]);
});

test('readStatus lists ignored directories of the fixture', async (t) => {
  const repo = await makeRepo();
  t.after(repo.cleanup);

  const status = await readStatus(repo.dir);

  assert.deepEqual(status.ignored.sort(), ['dist/', 'node_modules/']);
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

test('readBlob returns the exact bytes of a HEAD blob', async (t) => {
  const repo = await makeRepo();
  t.after(repo.cleanup);

  const bytes = await readBlob(repo.dir, 'HEAD:modified.txt');

  assert.equal(bytes?.toString('utf8'), 'one\n');
});

test('readBlob reads the index blob from a :path spec', async (t) => {
  const repo = await makeRepo();
  t.after(repo.cleanup);

  const bytes = await readBlob(repo.dir, ':staged.txt');

  assert.equal(bytes?.toString('utf8'), 'first\nsecond\n');
});

test('readBlob keeps non-UTF-8 blob bytes intact', async (t) => {
  const repo = await makeUnbornRepo();
  t.after(repo.cleanup);
  await writeFile(join(repo.dir, 'pixel.png'), RED_1X1_PNG);
  await git(repo.dir, ['add', 'pixel.png']);

  const bytes = await readBlob(repo.dir, ':pixel.png');

  assert.ok(bytes !== null);
  assert.equal(Buffer.compare(bytes, RED_1X1_PNG), 0);
});

test('readBlob returns null when the spec does not resolve', async (t) => {
  const repo = await makeRepo();
  t.after(repo.cleanup);

  assert.equal(await readBlob(repo.dir, 'HEAD:missing.png'), null);
  assert.equal(await readBlob(repo.dir, ':missing.png'), null);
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

test('unstageAll unstages every change including untracked files', async (t) => {
  const repo = await makeRepo();
  t.after(repo.cleanup);

  await stageAll(repo.dir);
  const result = await unstageAll(repo.dir);

  assert.equal(result.code, 0);
  const status = await readStatus(repo.dir);
  for (const entry of status.entries) {
    assert.equal(entry.index, entry.untracked ? '?' : '.', `${entry.path} is still staged`);
    assert.equal(entry.worktree !== '.', true, `${entry.path} is missing worktree changes`);
  }
  assert.equal(entryFor(status, 'staged.txt').worktree, 'M');
  assert.equal(entryFor(status, 'sub/renamed from.txt').worktree, 'D');
  assert.equal(entryFor(status, 'sub/renamed to.txt').untracked, true);
});

test('unstageAll works on an unborn HEAD', async (t) => {
  const repo = await makeUnbornRepo();
  t.after(repo.cleanup);

  await writeFile(join(repo.dir, 'first.txt'), 'hello\n');
  await git(repo.dir, ['add', 'first.txt']);

  const result = await unstageAll(repo.dir);

  assert.equal(result.code, 0);
  const status = await readStatus(repo.dir);
  assert.deepEqual(entryFor(status, 'first.txt'), {
    path: 'first.txt',
    index: '?',
    worktree: '?',
    untracked: true,
  });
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

test('commit stores the body below the subject', async (t) => {
  const repo = await makeRepo();
  t.after(repo.cleanup);

  const result = await commit(repo.dir, 'subject\n\nbody one\nbody two\n');

  assert.equal(result.code, 0, result.output);
  assert.equal((await git(repo.dir, ['log', '-1', '--format=%s'])).trim(), 'subject');
  assert.equal((await git(repo.dir, ['log', '-1', '--format=%b'])).trim(), 'body one\nbody two');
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

test('push sets the upstream on a branch that was never pushed', async () => {
  const fixture = await makeRemoteRepo({ push: false });

  try {
    assert.equal(await upstream(fixture.dir), null);
    assert.equal(await currentBranch(fixture.dir), 'main');

    const result = await push(fixture.dir);

    assert.equal(result.code, 0, result.output);
    assert.equal(await upstream(fixture.dir), 'origin/main');
    assert.equal(await git(fixture.remote, ['rev-parse', 'main']), await git(fixture.dir, ['rev-parse', 'HEAD']));
  } finally {
    await fixture.cleanup();
  }
});

test('push moves a new commit to the remote and clears ahead', async () => {
  const fixture = await makeRemoteRepo();

  try {
    await writeFile(join(fixture.dir, 'file.txt'), 'one\ntwo\n');
    await git(fixture.dir, ['add', '-A']);
    await git(fixture.dir, ['commit', '-q', '-m', 'second']);

    const before = await readStatus(fixture.dir);
    assert.equal(before.ahead, 1);

    const result = await push(fixture.dir);
    assert.equal(result.code, 0, result.output);

    const after = await readStatus(fixture.dir);
    assert.equal(after.ahead, 0);
    assert.equal(await git(fixture.remote, ['rev-parse', 'main']), await git(fixture.dir, ['rev-parse', 'HEAD']));
  } finally {
    await fixture.cleanup();
  }
});

test('pull fast-forwards from the remote', async () => {
  const fixture = await makeRemoteRepo();

  try {
    const other = await cloneRemote(fixture.remote, fixture.base, 'other');
    await writeFile(join(other, 'file.txt'), 'one\nremote\n');
    await git(other, ['commit', '-q', '-am', 'remote change']);
    await git(other, ['push', '-q', 'origin', 'main']);

    const result = await pull(fixture.dir);
    assert.equal(result.code, 0, result.output);
    assert.equal(await readFile(join(fixture.dir, 'file.txt'), 'utf8'), 'one\nremote\n');

    const status = await readStatus(fixture.dir);
    assert.equal(status.behind, 0);
    assert.equal(status.entries.length, 0);
  } finally {
    await fixture.cleanup();
  }
});

test('pull refuses to merge divergent branches and leaves the tree clean', async () => {
  const fixture = await makeRemoteRepo();

  try {
    const other = await cloneRemote(fixture.remote, fixture.base, 'other');
    await writeFile(join(other, 'remote.txt'), 'remote\n');
    await git(other, ['add', '-A']);
    await git(other, ['commit', '-q', '-m', 'remote side']);
    await git(other, ['push', '-q', 'origin', 'main']);

    await writeFile(join(fixture.dir, 'local.txt'), 'local\n');
    await git(fixture.dir, ['add', '-A']);
    await git(fixture.dir, ['commit', '-q', '-m', 'local side']);
    const headBefore = await git(fixture.dir, ['rev-parse', 'HEAD']);

    const result = await pull(fixture.dir);

    assert.notEqual(result.code, 0);
    assert.match(result.output, /diverg|fast-forward/i);
    assert.equal(await git(fixture.dir, ['rev-parse', 'HEAD']), headBefore);

    const status = await readStatus(fixture.dir);
    assert.equal(status.entries.length, 0, 'no merge state or dirty files');
  } finally {
    await fixture.cleanup();
  }
});

test('pull fails with a hint when the branch has no upstream', async () => {
  const fixture = await makeRemoteRepo({ push: false });

  try {
    const result = await pull(fixture.dir);
    assert.notEqual(result.code, 0);
    assert.match(result.output, /tracking|upstream|no such remote/i);
  } finally {
    await fixture.cleanup();
  }
});

test('push refuses on a detached HEAD', async () => {
  const fixture = await makeRemoteRepo();

  try {
    await git(fixture.dir, ['checkout', '-q', '--detach']);
    await assert.rejects(
      () => push(fixture.dir),
      (error: unknown) => {
        return error instanceof GitError && /detached HEAD/.test(error.message);
      },
    );
  } finally {
    await fixture.cleanup();
  }
});
