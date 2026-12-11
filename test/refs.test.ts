import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';

import { checkoutRef, listRefs, localBranchExists, parseRefs, type Ref } from '../src/refs.ts';
import { addLinkedWorktree, git, makeRemoteRepo } from './helpers/mkrepo.ts';

function record(fields: string[]): string {
  return fields.join('\t');
}

const RAW = [
  record(['refs/heads/main', 'main', 'aaaaaaa', '*', '', '']),
  record(['refs/heads/feat/x', 'feat/x', 'bbbbbbb', ' ', 'origin/feat/x', '']),
  record(['refs/remotes/origin/HEAD', 'origin/HEAD', 'aaaaaaa', ' ', '', 'refs/remotes/origin/main']),
  record(['refs/remotes/origin/main', 'origin/main', 'aaaaaaa', ' ', '', '']),
  record(['refs/tags/v1', 'v1', 'ccccccc', ' ', '', '']),
].join('\n');

function find(refs: Ref[], shortName: string): Ref {
  const ref = refs.find((candidate) => candidate.shortName === shortName);
  assert.ok(ref, `missing ref ${shortName}`);

  return ref;
}

test('parseRefs reads the tab-separated fields and classifies each kind', () => {
  assert.deepEqual(parseRefs(RAW), [
    { name: 'refs/heads/main', shortName: 'main', kind: 'branch', sha: 'aaaaaaa', current: true, upstream: null },
    {
      name: 'refs/heads/feat/x',
      shortName: 'feat/x',
      kind: 'branch',
      sha: 'bbbbbbb',
      current: false,
      upstream: 'origin/feat/x',
    },
    {
      name: 'refs/remotes/origin/main',
      shortName: 'origin/main',
      kind: 'remote',
      sha: 'aaaaaaa',
      current: false,
      upstream: null,
    },
    { name: 'refs/tags/v1', shortName: 'v1', kind: 'tag', sha: 'ccccccc', current: false, upstream: null },
  ]);
});

test('parseRefs drops every record that carries a symref', () => {
  const refs = parseRefs(RAW);

  assert.equal(
    refs.some((ref) => ref.shortName === 'origin/HEAD'),
    false,
  );
});

test('parseRefs ignores blank lines and unknown ref namespaces', () => {
  const raw = [record(['refs/notes/commits', 'notes/commits', 'ddddddd', ' ', '', '']), '', ''].join('\n');

  assert.deepEqual(parseRefs(raw), []);
});

test('listRefs returns local branches, remote branches and tags with exactly one current', async (t) => {
  const fixture = await makeRemoteRepo();
  t.after(fixture.cleanup);
  const { dir } = fixture;

  await git(dir, ['branch', 'scratch']);
  await git(dir, ['tag', 'v1']);
  await git(dir, ['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main']);

  const refs = await listRefs(dir);

  assert.deepEqual(
    refs.map((ref) => ref.shortName),
    ['main', 'scratch', 'origin/main', 'v1'],
  );
  assert.equal(refs.filter((ref) => ref.current).length, 1);
  assert.equal(find(refs, 'main').current, true);
  assert.equal(find(refs, 'main').kind, 'branch');
  assert.equal(find(refs, 'main').upstream, 'origin/main');
  assert.equal(find(refs, 'scratch').kind, 'branch');
  assert.equal(find(refs, 'origin/main').kind, 'remote');
  assert.equal(find(refs, 'v1').kind, 'tag');
  for (const ref of refs) assert.match(ref.sha, /^[0-9a-f]{7,}$/);
});

test('checkoutRef switches to a local branch', async (t) => {
  const fixture = await makeRemoteRepo();
  t.after(fixture.cleanup);
  const { dir } = fixture;

  await git(dir, ['branch', 'scratch']);
  const scratch = find(await listRefs(dir), 'scratch');

  const result = await checkoutRef(dir, scratch);

  assert.equal(result.code, 0);
  assert.equal((await git(dir, ['symbolic-ref', '--short', 'HEAD'])).trim(), 'scratch');
});

test('checkoutRef detaches HEAD at a tag and leaves the commit at the tag target', async (t) => {
  const fixture = await makeRemoteRepo();
  t.after(fixture.cleanup);
  const { dir } = fixture;

  await git(dir, ['tag', 'v1']);
  await writeFile(join(dir, 'file.txt'), 'two\n');
  await git(dir, ['commit', '-q', '-am', 'second']);
  const target = (await git(dir, ['rev-parse', 'v1^{commit}'])).trim();
  const v1 = find(await listRefs(dir), 'v1');

  const result = await checkoutRef(dir, v1);

  assert.equal(result.code, 0);
  assert.equal((await git(dir, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim(), 'HEAD');
  assert.equal((await git(dir, ['rev-parse', 'HEAD'])).trim(), target);
});

test('checkoutRef creates a tracking branch for a remote ref without a local branch', async (t) => {
  const fixture = await makeRemoteRepo();
  t.after(fixture.cleanup);
  const { dir } = fixture;

  await git(dir, ['push', '-q', 'origin', 'main:feat']);
  const remote = find(await listRefs(dir), 'origin/feat');
  assert.equal(await localBranchExists(dir, 'feat'), false);

  const result = await checkoutRef(dir, remote);

  assert.equal(result.code, 0);
  assert.equal((await git(dir, ['symbolic-ref', '--short', 'HEAD'])).trim(), 'feat');
  assert.equal((await git(dir, ['rev-parse', '--abbrev-ref', 'feat@{u}'])).trim(), 'origin/feat');
});

test('checkoutRef switches to the existing local branch instead of recreating it', async (t) => {
  const fixture = await makeRemoteRepo();
  t.after(fixture.cleanup);
  const { dir } = fixture;

  await git(dir, ['branch', 'feat']);
  await git(dir, ['push', '-q', 'origin', 'main:feat']);
  const remote = find(await listRefs(dir), 'origin/feat');

  const result = await checkoutRef(dir, remote);

  assert.equal(result.code, 0);
  assert.equal((await git(dir, ['symbolic-ref', '--short', 'HEAD'])).trim(), 'feat');
  assert.equal(find(await listRefs(dir), 'feat').upstream, null);
});

test('checkoutRef reports git refusing a branch checked out in another worktree and changes nothing', async (t) => {
  const fixture = await makeRemoteRepo();
  t.after(fixture.cleanup);
  const { dir } = fixture;

  await addLinkedWorktree(dir, 'busy');
  const busy = find(await listRefs(dir), 'busy');

  const result = await checkoutRef(dir, busy);

  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /busy.*worktree/);
  assert.equal((await git(dir, ['symbolic-ref', '--short', 'HEAD'])).trim(), 'main');
  assert.equal((await git(dir, ['status', '--porcelain'])).trim(), '');
});

test('localBranchExists tells a branch apart from a tag and a remote-only name', async (t) => {
  const fixture = await makeRemoteRepo();
  t.after(fixture.cleanup);
  const { dir } = fixture;

  await git(dir, ['branch', 'topic']);
  await git(dir, ['tag', 'v1']);
  await git(dir, ['push', '-q', 'origin', 'main:remote-only']);

  assert.equal(await localBranchExists(dir, 'topic'), true);
  assert.equal(await localBranchExists(dir, 'main'), true);
  assert.equal(await localBranchExists(dir, 'v1'), false);
  assert.equal(await localBranchExists(dir, 'remote-only'), false);
});
