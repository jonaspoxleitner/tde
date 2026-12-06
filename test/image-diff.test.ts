import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';

import { readStatus } from '../src/git.ts';
import { readImageDiff, type ImagePair } from '../src/image-diff.ts';
import { MAX_IMAGE_BYTES } from '../src/images.ts';
import { BLUE_1X1_PNG, RED_1X1_PNG } from './helpers/images.ts';
import { git, makeUnbornRepo, type Fixture } from './helpers/mkrepo.ts';

const RED_BASE64 = RED_1X1_PNG.toString('base64');
const BLUE_BASE64 = BLUE_1X1_PNG.toString('base64');
const TOO_LARGE_PNG = Buffer.concat([BLUE_1X1_PNG, Buffer.alloc(MAX_IMAGE_BYTES)]);

async function makeImageRepo(t: TestContext): Promise<Fixture> {
  const repo = await makeUnbornRepo();
  t.after(repo.cleanup);

  await mkdir(join(repo.dir, 'sub'));
  await writeFile(join(repo.dir, 'changed.png'), RED_1X1_PNG);
  await writeFile(join(repo.dir, 'staged.png'), RED_1X1_PNG);
  await writeFile(join(repo.dir, 'gone.png'), RED_1X1_PNG);
  await writeFile(join(repo.dir, 'staged-gone.png'), RED_1X1_PNG);
  await writeFile(join(repo.dir, 'notes.txt'), 'one\n');
  await writeFile(join(repo.dir, 'blob.bin'), Buffer.from([0x00, 0x01, 0x02]));
  await writeFile(join(repo.dir, 'sub', 'old.png'), RED_1X1_PNG);
  await git(repo.dir, ['add', '-A']);
  await git(repo.dir, ['commit', '-q', '-m', 'images']);

  return repo;
}

async function pairOf(dir: string, relPath: string): Promise<ImagePair | null> {
  const status = await readStatus(dir);
  const entry = status.entries.find((candidate) => candidate.path === relPath);
  assert.ok(entry, `missing status entry for ${relPath}`);

  return await readImageDiff(dir, status.root, entry);
}

function assertPair(pair: ImagePair | null): ImagePair {
  assert.ok(pair, 'expected an image pair');
  return pair;
}

test('an untracked image diffs none against the worktree', async (t) => {
  const repo = await makeImageRepo(t);
  await writeFile(join(repo.dir, 'new.png'), BLUE_1X1_PNG);

  const pair = assertPair(await pairOf(repo.dir, 'new.png'));

  assert.equal(pair.before, null);
  assert.deepEqual(pair.after, { base64: BLUE_BASE64, mimeType: 'image/png', widthPx: 1, heightPx: 1 });
  assert.equal(pair.beforeLabel, 'none');
  assert.equal(pair.afterLabel, 'worktree');
});

test('a staged image change diffs HEAD against the index', async (t) => {
  const repo = await makeImageRepo(t);
  await writeFile(join(repo.dir, 'staged.png'), BLUE_1X1_PNG);
  await git(repo.dir, ['add', 'staged.png']);

  const pair = assertPair(await pairOf(repo.dir, 'staged.png'));

  assert.equal(pair.before?.base64, RED_BASE64);
  assert.equal(pair.after?.base64, BLUE_BASE64);
  assert.equal(pair.beforeLabel, 'HEAD');
  assert.equal(pair.afterLabel, 'index');
});

test('a staged change ignores a newer worktree edit, like the text diff', async (t) => {
  const repo = await makeImageRepo(t);
  await writeFile(join(repo.dir, 'staged.png'), BLUE_1X1_PNG);
  await git(repo.dir, ['add', 'staged.png']);
  await writeFile(join(repo.dir, 'staged.png'), RED_1X1_PNG);

  const pair = assertPair(await pairOf(repo.dir, 'staged.png'));

  assert.equal(pair.before?.base64, RED_BASE64);
  assert.equal(pair.after?.base64, BLUE_BASE64);
});

test('an unstaged image change diffs the index against the worktree', async (t) => {
  const repo = await makeImageRepo(t);
  await writeFile(join(repo.dir, 'changed.png'), BLUE_1X1_PNG);

  const pair = assertPair(await pairOf(repo.dir, 'changed.png'));

  assert.equal(pair.before?.base64, RED_BASE64);
  assert.equal(pair.after?.base64, BLUE_BASE64);
  assert.equal(pair.beforeLabel, 'index');
  assert.equal(pair.afterLabel, 'worktree');
});

test('a worktree-deleted image has no after side', async (t) => {
  const repo = await makeImageRepo(t);
  await rm(join(repo.dir, 'gone.png'));

  const pair = assertPair(await pairOf(repo.dir, 'gone.png'));

  assert.equal(pair.before?.base64, RED_BASE64);
  assert.equal(pair.after, null);
  assert.equal(pair.beforeLabel, 'index');
  assert.equal(pair.afterLabel, 'worktree');
});

test('a staged image deletion has no after side', async (t) => {
  const repo = await makeImageRepo(t);
  await git(repo.dir, ['rm', '-q', 'staged-gone.png']);

  const pair = assertPair(await pairOf(repo.dir, 'staged-gone.png'));

  assert.equal(pair.before?.base64, RED_BASE64);
  assert.equal(pair.after, null);
  assert.equal(pair.beforeLabel, 'HEAD');
  assert.equal(pair.afterLabel, 'index');
});

test('a renamed image reads its before side from the original path', async (t) => {
  const repo = await makeImageRepo(t);
  await git(repo.dir, ['mv', 'sub/old.png', 'sub/new.png']);

  const pair = assertPair(await pairOf(repo.dir, 'sub/new.png'));

  assert.equal(pair.before?.base64, RED_BASE64);
  assert.equal(pair.after?.base64, RED_BASE64);
  assert.equal(pair.beforeLabel, 'HEAD');
  assert.equal(pair.afterLabel, 'index');
});

test('a text-only change has no image pair', async (t) => {
  const repo = await makeImageRepo(t);
  await writeFile(join(repo.dir, 'notes.txt'), 'one\ntwo\n');

  assert.equal(await pairOf(repo.dir, 'notes.txt'), null);
});

test('a non-image binary change has no image pair', async (t) => {
  const repo = await makeImageRepo(t);
  await writeFile(join(repo.dir, 'blob.bin'), Buffer.from([0x00, 0x03]));

  assert.equal(await pairOf(repo.dir, 'blob.bin'), null);
});

test('a symlinked image outside the repository is not read', async (t) => {
  const repo = await makeImageRepo(t);
  const outside = await mkdtemp(join(tmpdir(), 'tde-outside-'));
  t.after(() => rm(outside, { recursive: true, force: true }));
  const target = join(outside, 'outside.png');
  await writeFile(target, BLUE_1X1_PNG);
  await symlink(target, join(repo.dir, 'link.png'));

  assert.equal(await pairOf(repo.dir, 'link.png'), null);
});

test('an image over the cap counts as absent, not truncated', async (t) => {
  const repo = await makeImageRepo(t);
  await writeFile(join(repo.dir, 'new.png'), TOO_LARGE_PNG);
  await writeFile(join(repo.dir, 'changed.png'), TOO_LARGE_PNG);

  assert.equal(await pairOf(repo.dir, 'new.png'), null);

  const pair = assertPair(await pairOf(repo.dir, 'changed.png'));
  assert.equal(pair.before?.base64, RED_BASE64);
  assert.equal(pair.after, null);
});
