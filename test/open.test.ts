import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';

import {
  appOpenArgs,
  openArgs,
  openConfig,
  openInEditor,
  OpenError,
  STARTUP_GRACE_MS,
  zedDiffArgs,
  type OpenConfig,
} from '../src/open.ts';

const FAKE_ZED = join(import.meta.dirname, 'helpers', 'fake-zed.mjs');
const MISSING_COMMAND = 'tde-missing-open-command';
const CONFIG: OpenConfig = { command: 'zed', args: ['--wait'], appCommand: 'open' };

function platformOpener(): string | null {
  if (process.platform === 'darwin') return 'open';
  if (process.platform === 'linux') return 'xdg-open';

  return null;
}

async function makeDir(t: TestContext): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'tde-open-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  return dir;
}

async function withEnv<T>(values: Record<string, string>, run: () => Promise<T>): Promise<T> {
  const saved = new Map<string, string | undefined>();

  for (const [key, value] of Object.entries(values)) {
    saved.set(key, process.env[key]);
    process.env[key] = value;
  }

  try {
    return await run();
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

function isOpenError(match: RegExp): (error: unknown) => boolean {
  return (error) => {
    assert.ok(error instanceof OpenError, `expected an OpenError, got ${String(error)}`);
    assert.match(error.message, match);
    return true;
  };
}

test('openConfig applies the documented defaults', () => {
  assert.deepEqual(openConfig({}), { command: 'zed', args: [], appCommand: platformOpener() });
});

test('openConfig returns null for TDE_OPEN=0', () => {
  assert.equal(openConfig({ TDE_OPEN: '0' }), null);
});

test('openConfig honours the command and argument overrides', () => {
  const config = openConfig({ TDE_OPEN: '  code  ', TDE_OPEN_ARGS: ' --wait  --new-window ' });

  assert.deepEqual(config, { command: 'code', args: ['--wait', '--new-window'], appCommand: platformOpener() });
});

test('openConfig resolves the image opener per platform and honours TDE_OPEN_APP', () => {
  assert.equal(openConfig({ TDE_OPEN_APP: '0' })?.appCommand, null);
  assert.equal(openConfig({ TDE_OPEN_APP: ' custom-open ' })?.appCommand, 'custom-open');
  assert.equal(openConfig({ TDE_OPEN_APP: '' })?.appCommand, platformOpener());
});

test('openArgs appends exactly one positional target', () => {
  assert.deepEqual(openArgs(CONFIG, '/repo/src/main.ts'), ['--wait', '/repo/src/main.ts']);
});

test('zedDiffArgs puts --diff before both snapshot paths', () => {
  assert.deepEqual(zedDiffArgs(CONFIG, '/tmp/sides/before/a.ts', '/tmp/sides/after/a.ts'), [
    '--wait',
    '--diff',
    '/tmp/sides/before/a.ts',
    '/tmp/sides/after/a.ts',
  ]);
});

test('appOpenArgs passes the target to the image opener and reports a disabled opener', () => {
  assert.deepEqual(appOpenArgs(CONFIG, '/repo/logo.png'), ['/repo/logo.png']);
  assert.equal(appOpenArgs({ ...CONFIG, appCommand: null }, '/repo/logo.png'), null);
});

test('openInEditor hands the built argv to the CLI in the requested directory', async (t) => {
  const dir = await makeDir(t);
  const argvFile = join(dir, 'argv.json');
  const args = zedDiffArgs(CONFIG, join(dir, 'before', 'a.ts'), join(dir, 'after', 'a.ts'));

  await withEnv({ TDE_FAKE_ZED_ARGV_FILE: argvFile }, async () => {
    await openInEditor({ command: process.execPath }, [FAKE_ZED, ...args], dir);
  });

  assert.deepEqual(JSON.parse(await readFile(argvFile, 'utf8')), args);
});

test('openInEditor rejects with the documented message when the command is missing', async (t) => {
  const dir = await makeDir(t);

  await assert.rejects(
    openInEditor({ command: MISSING_COMMAND }, ['a.ts'], dir),
    isOpenError(new RegExp(`^${MISSING_COMMAND} not found — set TDE_OPEN$`)),
  );
});

test('openInEditor rejects with the exit code and the first stderr line', async (t) => {
  const dir = await makeDir(t);

  await withEnv(
    { TDE_FAKE_ZED_MODE: 'fail', TDE_FAKE_ZED_EXIT: '7', TDE_FAKE_ZED_ERROR: 'fake zed failed' },
    async () => {
      await assert.rejects(openInEditor({ command: process.execPath }, [FAKE_ZED], dir), (error) => {
        assert.ok(error instanceof OpenError, `expected an OpenError, got ${String(error)}`);
        assert.equal(error.message, `${process.execPath} exited 7: fake zed failed`);
        return true;
      });
    },
  );
});

test('openInEditor rejects output beyond the stderr cap', async (t) => {
  const dir = await makeDir(t);

  await withEnv({ TDE_FAKE_ZED_MODE: 'huge' }, async () => {
    await assert.rejects(
      openInEditor({ command: process.execPath }, [FAKE_ZED], dir),
      isOpenError(/wrote more than 64 KiB of stderr$/),
    );
  });
});

test('openInEditor resolves without waiting for a child that keeps running', async (t) => {
  const dir = await makeDir(t);
  const started = Date.now();

  await withEnv({ TDE_FAKE_ZED_MODE: 'sleep' }, async () => {
    await openInEditor({ command: process.execPath }, [FAKE_ZED, ...openArgs(CONFIG, 'src/main.ts')], dir);
  });

  assert.ok(Date.now() - started < STARTUP_GRACE_MS * 4, 'a sleeping editor must not block the caller');
});
