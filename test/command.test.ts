import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';

import { scriptCommand } from '../src/command.ts';
import type { ScriptEntry } from '../src/scripts.ts';

function makeEntry(file: string, target: string): ScriptEntry {
  return {
    id: `make:${file}:${target}`,
    kind: 'make',
    label: `make ${target}`,
    file,
    target,
    variables: [],
  };
}

function shellEntry(file: string, interpreter = 'bash'): ScriptEntry {
  return { id: `shell:${file}`, kind: 'shell', label: file, file, interpreter, variables: [] };
}

function exec(command: string, args: string[], cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(command, args, { cwd }, (error, stdout) => {
      if (error) reject(error);
      else resolve(stdout);
    });
  });
}

async function hasMake(): Promise<boolean> {
  try {
    await exec('make', ['--version'], process.cwd());
    return true;
  } catch {
    return false;
  }
}

async function makeTempDir(t: TestContext): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'tde-command-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  return dir;
}

test('scriptCommand runs a root Makefile target with -C, -f and --no-print-directory', () => {
  assert.deepEqual(scriptCommand(makeEntry('Makefile', 'build'), []), {
    command: 'make',
    args: ['-C', '.', '-f', 'Makefile', '--no-print-directory', 'build'],
  });
});

test('scriptCommand runs a nested Makefile target from its own directory', () => {
  assert.deepEqual(scriptCommand(makeEntry('sub/Makefile', 'deploy'), []), {
    command: 'make',
    args: ['-C', 'sub', '-f', 'Makefile', '--no-print-directory', 'deploy'],
  });
});

test('scriptCommand runs a fragment target with the fragment as -f', () => {
  assert.deepEqual(scriptCommand(makeEntry('sub/extra.mk', 'pkg'), []), {
    command: 'make',
    args: ['-C', 'sub', '-f', 'extra.mk', '--no-print-directory', 'pkg'],
  });
});

test('scriptCommand treats a GNUmakefile like any other make file', () => {
  assert.deepEqual(scriptCommand(makeEntry('sub/GNUmakefile', 'lint'), []), {
    command: 'make',
    args: ['-C', 'sub', '-f', 'GNUmakefile', '--no-print-directory', 'lint'],
  });
});

test('scriptCommand runs a shell entry through its interpreter', () => {
  assert.deepEqual(scriptCommand(shellEntry('scripts/build.sh'), []), {
    command: 'bash',
    args: ['scripts/build.sh'],
  });
  assert.deepEqual(scriptCommand(shellEntry('notes/run', 'sh'), []), {
    command: 'sh',
    args: ['notes/run'],
  });
  assert.deepEqual(scriptCommand({ ...shellEntry('notes/run'), interpreter: undefined }, []), {
    command: 'sh',
    args: ['notes/run'],
  });
});

test('scriptCommand appends arguments after the target and after the script path', () => {
  const args = ['NAME=value', '--flag', 'a b'];

  assert.deepEqual(scriptCommand(makeEntry('sub/extra.mk', 'pkg'), args).args, [
    '-C',
    'sub',
    '-f',
    'extra.mk',
    '--no-print-directory',
    'pkg',
    'NAME=value',
    '--flag',
    'a b',
  ]);
  assert.deepEqual(scriptCommand(shellEntry('scripts/build.sh'), args).args, [
    'scripts/build.sh',
    'NAME=value',
    '--flag',
    'a b',
  ]);
});

test('a fragment target runs its own recipe instead of the neighbouring Makefile', async (t) => {
  if (!(await hasMake())) {
    t.skip('make is not installed');
    return;
  }

  const dir = await makeTempDir(t);
  await mkdir(join(dir, 'sub'), { recursive: true });
  await writeFile(join(dir, 'sub', 'Makefile'), 'pkg:\n\t@echo from makefile\n');
  await writeFile(join(dir, 'sub', 'extra.mk'), 'pkg:\n\t@echo from fragment\n');

  const { command, args } = scriptCommand(makeEntry('sub/extra.mk', 'pkg'), []);
  const output = await exec(command, args, dir);

  assert.equal(output.trim(), 'from fragment');
  assert.doesNotMatch(output, /Entering directory/);
});

test('arguments reach the recipe as make overrides', async (t) => {
  if (!(await hasMake())) {
    t.skip('make is not installed');
    return;
  }

  const dir = await makeTempDir(t);
  await writeFile(join(dir, 'Makefile'), 'show:\n\t@echo NAME=$(NAME)\n');

  const { command, args } = scriptCommand(makeEntry('Makefile', 'show'), ['NAME=value']);
  const output = await exec(command, args, dir);

  assert.equal(output.trim(), 'NAME=value');
});
