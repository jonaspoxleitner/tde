import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';

import { KILL_GRACE_MS, MAX_LINE_CHARS, type RunStatus, splitArgs, startRun } from '../src/runner.ts';

async function makeTempDir(t: TestContext): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'tde-runner-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  return dir;
}

function waitFor(predicate: () => boolean): Promise<void> {
  return new Promise((resolve, reject) => {
    let attempts = 0;

    const poll = (): void => {
      if (predicate()) {
        resolve();
        return;
      }

      attempts += 1;
      if (attempts > 300) {
        reject(new Error('timed out waiting for the child to report output'));
        return;
      }

      setTimeout(poll, 10);
    };

    poll();
  });
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runOnce(command: string, args: string[], cwd: string): Promise<{ lines: string[]; status: RunStatus }> {
  const lines: string[] = [];
  const run = startRun({ command, args, cwd, onLine: (line) => lines.push(line), onExit: () => {} });

  return { lines, status: await run.done };
}

test('splitArgs splits on whitespace runs and keeps quoted tokens', () => {
  assert.deepEqual(splitArgs(''), []);
  assert.deepEqual(splitArgs('   \t '), []);
  assert.deepEqual(splitArgs('  --flag   value \t'), ['--flag', 'value']);
  assert.deepEqual(splitArgs('one two'), ['one', 'two']);
  assert.deepEqual(splitArgs("'a b' c"), ['a b', 'c']);
  assert.deepEqual(splitArgs('"a\\"b"'), ['a"b']);
  assert.deepEqual(splitArgs('a\\ b'), ['a b']);
  assert.deepEqual(splitArgs("''"), ['']);
  assert.deepEqual(splitArgs('"a b"c'), ['a bc']);
  assert.deepEqual(splitArgs('"$HOME" *.txt'), ['$HOME', '*.txt']);
  assert.deepEqual(splitArgs("'it\"s'"), ['it"s']);
});

test('splitArgs rejects an unterminated quote', () => {
  assert.throws(() => splitArgs("'a b"), /unterminated quote/);
  assert.throws(() => splitArgs('x "y'), /unterminated quote/);
});

test('startRun streams stdout and stderr as whole lines in arrival order', async (t) => {
  const dir = await makeTempDir(t);
  await writeFile(join(dir, 'order.sh'), 'echo out1\nsleep 0.05\necho err1 >&2\nsleep 0.05\necho out2\n');

  const { lines, status } = await runOnce('sh', ['order.sh'], dir);

  assert.deepEqual(lines, ['out1', 'err1', 'out2']);
  assert.deepEqual(status, { code: 0, signal: null, cancelled: false });
});

test('startRun holds a split line until its newline and flushes the tail on exit', async (t) => {
  const dir = await makeTempDir(t);
  await writeFile(join(dir, 'split.sh'), "printf 'par'; sleep 0.3; printf 'tial\\nno newline'");
  const lines: string[] = [];
  const exited: RunStatus[] = [];
  const run = startRun({
    command: 'sh',
    args: ['split.sh'],
    cwd: dir,
    onLine: (line) => lines.push(line),
    onExit: (status) => exited.push(status),
  });

  await delay(150);
  assert.deepEqual(lines, []);

  const status = await run.done;

  assert.deepEqual(lines, ['partial', 'no newline']);
  assert.deepEqual(exited, [{ code: 0, signal: null, cancelled: false }]);
  assert.deepEqual(status, exited[0]);
});

test('startRun trims CRLF endings and collapses carriage-return redraws', async (t) => {
  const dir = await makeTempDir(t);
  await writeFile(join(dir, 'crlf.js'), "process.stdout.write('one\\r\\ntwo\\r\\nprogress\\r50%\\r100%\\n');");

  const { lines } = await runOnce(process.execPath, ['crlf.js'], dir);

  assert.deepEqual(lines, ['one', 'two', '100%']);
});

test('startRun preserves a nonzero exit code', async (t) => {
  const dir = await makeTempDir(t);
  await writeFile(join(dir, 'fail.sh'), 'echo nope >&2\nexit 3\n');

  const { lines, status } = await runOnce('sh', ['fail.sh'], dir);

  assert.deepEqual(lines, ['nope']);
  assert.deepEqual(status, { code: 3, signal: null, cancelled: false });
});

test('startRun gives the child an empty stdin', async (t) => {
  const dir = await makeTempDir(t);
  await writeFile(join(dir, 'read.sh'), 'if read line; then exit 5; fi\nexit 0\n');

  const { status } = await runOnce('sh', ['read.sh'], dir);

  assert.deepEqual(status, { code: 0, signal: null, cancelled: false });
});

test('startRun truncates a line longer than MAX_LINE_CHARS', async (t) => {
  const dir = await makeTempDir(t);
  await writeFile(
    join(dir, 'long.js'),
    "const chunk = 'y'.repeat(4096);\nfor (let index = 0; index < 32; index += 1) process.stdout.write(chunk);\nprocess.stdout.write('\\nshort\\n');\n",
  );

  const { lines, status } = await runOnce(process.execPath, ['long.js'], dir);

  assert.deepEqual(lines, ['y'.repeat(MAX_LINE_CHARS), 'short']);
  assert.equal(status.code, 0);
});

test('cancel sends SIGTERM and reports cancellation', async (t) => {
  const dir = await makeTempDir(t);
  await writeFile(join(dir, 'sleep.sh'), 'echo started\nexec sleep 30\n');
  const lines: string[] = [];
  const run = startRun({
    command: 'sh',
    args: ['sleep.sh'],
    cwd: dir,
    onLine: (line) => lines.push(line),
    onExit: () => {},
  });

  await waitFor(() => lines.length > 0);
  run.cancel();
  const status = await run.done;

  assert.deepEqual(lines, ['started']);
  assert.deepEqual(status, { code: null, signal: 'SIGTERM', cancelled: true });
});

test('cancel escalates to SIGKILL after KILL_GRACE_MS', async (t) => {
  const dir = await makeTempDir(t);
  await writeFile(
    join(dir, 'stubborn.js'),
    "process.on('SIGTERM', () => {});\nsetInterval(() => {}, 1000);\nprocess.stdout.write('ready\\n');\n",
  );
  const lines: string[] = [];
  const run = startRun({
    command: process.execPath,
    args: ['stubborn.js'],
    cwd: dir,
    onLine: (line) => lines.push(line),
    onExit: () => {},
  });

  await waitFor(() => lines.length > 0);
  const startedAt = Date.now();
  run.cancel();
  const status = await run.done;
  const elapsed = Date.now() - startedAt;

  assert.deepEqual(status, { code: null, signal: 'SIGKILL', cancelled: true });
  assert.ok(elapsed >= KILL_GRACE_MS - 100, `killed after ${elapsed}ms`);
});

test('cancel after exit is a no-op', async (t) => {
  const dir = await makeTempDir(t);
  await writeFile(join(dir, 'quick.sh'), 'echo done\n');
  const lines: string[] = [];
  const run = startRun({
    command: 'sh',
    args: ['quick.sh'],
    cwd: dir,
    onLine: (line) => lines.push(line),
    onExit: () => {},
  });

  const status = await run.done;
  run.cancel();
  await delay(50);

  assert.deepEqual(lines, ['done']);
  assert.deepEqual(await run.done, status);
  assert.deepEqual(status, { code: 0, signal: null, cancelled: false });
});
