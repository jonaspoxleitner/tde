import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';

import { readStatus } from '../src/git.ts';
import { createDebounce, DEBOUNCE_MS, shouldIgnoreChange, startWatching, type WatchHandle } from '../src/watch.ts';
import { git, makeUnbornRepo } from './helpers/mkrepo.ts';

const SETTLE_MS = DEBOUNCE_MS + 200;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs;

  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error('timed out waiting for a change callback');

    await sleep(10);
  }
}

type Watched = {
  dir: string;
  errors: Error[];
  count: () => number;
  handle: WatchHandle;
};

async function watchRepo(t: TestContext): Promise<Watched> {
  const repo = await makeUnbornRepo();
  let count = 0;
  const errors: Error[] = [];
  const handle = startWatching(repo.dir, {
    onChange: () => {
      count += 1;
    },
    onError: (error) => errors.push(error),
  });

  t.after(async () => {
    handle.close();
    await repo.cleanup();
  });

  // FSEvents-based recursive watching needs a moment before it reports writes.
  await sleep(100);

  return { dir: repo.dir, errors, count: () => count, handle };
}

test('shouldIgnoreChange drops everything inside .git', () => {
  assert.equal(shouldIgnoreChange('.git', []), true);
  assert.equal(shouldIgnoreChange('.git/index', []), true);
  assert.equal(shouldIgnoreChange('.git/refs/heads/main', []), true);
  assert.equal(shouldIgnoreChange('src/.gitignore', []), false);
});

test('shouldIgnoreChange matches ignored directories by prefix', () => {
  assert.equal(shouldIgnoreChange('node_modules', ['node_modules/']), true);
  assert.equal(shouldIgnoreChange('node_modules/lib/index.js', ['node_modules']), true);
  assert.equal(shouldIgnoreChange('packages/a/dist/out.js', ['packages/a/dist']), true);
  assert.equal(shouldIgnoreChange('dist-other/out.js', ['dist']), false);
  assert.equal(shouldIgnoreChange('src/main.ts', ['dist', 'node_modules']), false);
  assert.equal(shouldIgnoreChange('src/main.ts', []), false);
});

test('shouldIgnoreChange drops editor noise', () => {
  assert.equal(shouldIgnoreChange('src/main.ts~', []), true);
  assert.equal(shouldIgnoreChange('src/.#main.ts', []), true);
  assert.equal(shouldIgnoreChange('src/.main.ts.swp', []), true);
  assert.equal(shouldIgnoreChange('src/.main.ts.swx', []), true);
  assert.equal(shouldIgnoreChange('.DS_Store', []), true);
  assert.equal(shouldIgnoreChange('src/.DS_Store', []), true);
  assert.equal(shouldIgnoreChange('4913', []), true);
  assert.equal(shouldIgnoreChange('src/main.ts', []), false);
  assert.equal(shouldIgnoreChange('src/4913.txt', []), false);
});

test('createDebounce coalesces a burst into one callback', async () => {
  let count = 0;
  const debounce = createDebounce(
    () => {
      count += 1;
    },
    { debounceMs: 20, capMs: 500 },
  );

  debounce.trigger();
  await sleep(5);
  debounce.trigger();
  await sleep(5);
  debounce.trigger();
  assert.equal(count, 0);

  await sleep(60);
  assert.equal(count, 1);
  debounce.cancel();
});

test('createDebounce fires once per burst', async () => {
  let count = 0;
  const debounce = createDebounce(
    () => {
      count += 1;
    },
    { debounceMs: 10, capMs: 500 },
  );

  debounce.trigger();
  await sleep(40);
  assert.equal(count, 1);

  debounce.trigger();
  await sleep(40);
  assert.equal(count, 2);
  debounce.cancel();
});

test('createDebounce cancel drops the pending callback', async () => {
  let count = 0;
  const debounce = createDebounce(
    () => {
      count += 1;
    },
    { debounceMs: 10, capMs: 500 },
  );

  debounce.trigger();
  debounce.cancel();
  await sleep(40);

  assert.equal(count, 0);
});

test('createDebounce fires at the cap while events keep arriving', async () => {
  const fires: number[] = [];
  const start = Date.now();
  const capMs = 120;
  const debounce = createDebounce(
    () => {
      fires.push(Date.now() - start);
    },
    { debounceMs: 40, capMs },
  );
  const interval = setInterval(() => debounce.trigger(), 20);

  await sleep(capMs + 200);
  clearInterval(interval);
  debounce.cancel();

  assert.ok(fires.length >= 1, 'expected the capped burst to fire');
  assert.ok(fires[0] >= 90, `first fire came too early: ${fires[0]}ms`);
  assert.ok(fires[0] < 260, `first fire ignored the cap: ${fires[0]}ms`);
});

test('a single worktree write fires one callback', async (t) => {
  const watched = await watchRepo(t);

  await writeFile(join(watched.dir, 'one.txt'), 'one\n');
  await waitFor(() => watched.count() === 1);

  assert.deepEqual(watched.errors, []);
});

test('five quick writes coalesce into one callback', async (t) => {
  const watched = await watchRepo(t);

  await Promise.all([0, 1, 2, 3, 4].map((index) => writeFile(join(watched.dir, `many-${index}.txt`), 'many\n')));
  await waitFor(() => watched.count() === 1);
  await sleep(SETTLE_MS);

  assert.equal(watched.count(), 1);
});

test('close stops further callbacks', async (t) => {
  const watched = await watchRepo(t);

  watched.handle.close();
  watched.handle.close();
  await writeFile(join(watched.dir, 'after-close.txt'), 'late\n');
  await sleep(SETTLE_MS);

  assert.equal(watched.count(), 0);
});

test('git index, ref and HEAD updates fire callbacks', async (t) => {
  const watched = await watchRepo(t);

  await writeFile(join(watched.dir, 'tracked.txt'), 'one\n');
  await waitFor(() => watched.count() === 1);
  await sleep(SETTLE_MS);

  await git(watched.dir, ['add', '--', 'tracked.txt']);
  await waitFor(() => watched.count() >= 2);
  await sleep(SETTLE_MS);
  const afterAdd = watched.count();

  await git(watched.dir, ['commit', '-q', '-m', 'one']);
  await waitFor(() => watched.count() > afterAdd);
  await sleep(SETTLE_MS);
  const afterCommit = watched.count();

  await git(watched.dir, ['checkout', '-q', '-b', 'feature']);
  await waitFor(() => watched.count() > afterCommit);

  assert.deepEqual(watched.errors, []);
});

test('unwatched .git files and ignored directories fire nothing', async (t) => {
  const watched = await watchRepo(t);

  await mkdir(join(watched.dir, 'node_modules'), { recursive: true });
  watched.handle.setIgnoredDirs(['node_modules/']);
  await sleep(SETTLE_MS);
  const baseline = watched.count();

  await writeFile(join(watched.dir, 'node_modules', 'left-pad.js'), 'module.exports = 1;\n');
  await writeFile(join(watched.dir, '.git', 'COMMIT_EDITMSG'), 'message\n');
  await sleep(SETTLE_MS);

  assert.equal(watched.count(), baseline);
});

test('the ignore list from status suppresses changes inside ignored trees', async (t) => {
  const repo = await makeUnbornRepo();
  t.after(repo.cleanup);

  await mkdir(join(repo.dir, 'build', 'nested'), { recursive: true });
  await writeFile(join(repo.dir, '.gitignore'), 'build/\n');
  await writeFile(join(repo.dir, 'build', 'nested', 'out.js'), 'built\n');

  const ignored = (await readStatus(repo.dir)).ignored;
  assert.deepEqual(ignored, ['build/']);

  let count = 0;
  const errors: Error[] = [];
  const handle = startWatching(repo.dir, {
    onChange: () => {
      count += 1;
    },
    onError: (error) => errors.push(error),
  });
  handle.setIgnoredDirs(ignored);
  t.after(() => handle.close());

  await sleep(100);
  await writeFile(join(repo.dir, 'build', 'nested', 'more.js'), 'more\n');
  await sleep(SETTLE_MS);
  assert.equal(count, 0);

  await writeFile(join(repo.dir, 'src.txt'), 'src\n');
  await waitFor(() => count === 1);
  assert.deepEqual(errors, []);
});

test('watch failures are reported through onError', async (t) => {
  const parent = await mkdtemp(join(tmpdir(), 'tde-watch-missing-'));
  t.after(() => rm(parent, { recursive: true, force: true }));

  const errors: Error[] = [];
  const handle = startWatching(join(parent, 'missing'), {
    onChange: () => assert.fail('unexpected change callback'),
    onError: (error) => errors.push(error),
  });
  t.after(() => handle.close());

  assert.ok(errors.length > 0, 'expected an error for the missing directory');
  assert.match(errors[0].message, /^cannot watch .*missing/);
});
