import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';

import {
  listScripts,
  MAKE_FILE_BYTES,
  MAX_MAKE_TARGETS,
  MAX_MAKE_VARIABLES,
  MAX_SCRIPTS,
  SHEBANG_BYTES,
} from '../src/scripts.ts';
import { git, makeUnbornRepo } from './helpers/mkrepo.ts';

async function makeScriptRepo(t: TestContext, files: Record<string, string | Buffer>): Promise<string> {
  const { dir, cleanup } = await makeUnbornRepo();
  t.after(cleanup);

  for (const [relPath, content] of Object.entries(files)) {
    const target = join(dir, relPath);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, content);
  }

  await git(dir, ['add', '-A']);
  await git(dir, ['commit', '-q', '-m', 'fixture']);

  return dir;
}

test('listScripts lists shell scripts by shebang with their interpreter', async (t) => {
  const dir = await makeScriptRepo(t, {
    'env-bash.sh': '#!/usr/bin/env bash\necho bash\n',
    'plain-sh': '#!/bin/sh\necho sh\n',
    'z.sh': '#!/bin/zsh\n',
    'dash.sh': '#!/bin/dash\n',
    'ksh.sh': '#!/bin/ksh\n',
    'flags.sh': '#!/bin/sh -e\n',
    'crlf.sh': '#!/bin/bash\r\necho crlf\r\n',
    'notes.txt': 'hello\n',
    'image.png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]),
    'binary.bin': Buffer.from([0x00, 0x01, 0x02, 0x03]),
    'python.py': '#!/usr/bin/env python3\nprint(1)\n',
    'node-tool': '#!/usr/bin/env node\nconsole.log(1);\n',
  });

  const { entries, truncated } = await listScripts(dir);

  assert.equal(truncated, false);
  assert.deepEqual(entries, [
    { id: 'shell:crlf.sh', kind: 'shell', label: 'crlf.sh', file: 'crlf.sh', interpreter: 'bash', variables: [] },
    { id: 'shell:dash.sh', kind: 'shell', label: 'dash.sh', file: 'dash.sh', interpreter: 'dash', variables: [] },
    {
      id: 'shell:env-bash.sh',
      kind: 'shell',
      label: 'env-bash.sh',
      file: 'env-bash.sh',
      interpreter: 'bash',
      variables: [],
    },
    { id: 'shell:flags.sh', kind: 'shell', label: 'flags.sh', file: 'flags.sh', interpreter: 'sh', variables: [] },
    { id: 'shell:ksh.sh', kind: 'shell', label: 'ksh.sh', file: 'ksh.sh', interpreter: 'ksh', variables: [] },
    { id: 'shell:plain-sh', kind: 'shell', label: 'plain-sh', file: 'plain-sh', interpreter: 'sh', variables: [] },
    { id: 'shell:z.sh', kind: 'shell', label: 'z.sh', file: 'z.sh', interpreter: 'zsh', variables: [] },
  ]);
});

test('listScripts reads only the first SHEBANG_BYTES and needs the shebang on line 1', async (t) => {
  const dir = await makeScriptRepo(t, {
    'second-line': '\n#!/bin/sh\necho nope\n',
    'late.sh': `${'x'.repeat(SHEBANG_BYTES)}\n#!/bin/sh\n`,
    'no-shebang.sh': 'echo hi\n',
    'long.sh': `#!/bin/bash\n${'echo x\n'.repeat(200)}`,
  });

  const { entries } = await listScripts(dir);

  assert.deepEqual(entries, [
    { id: 'shell:long.sh', kind: 'shell', label: 'long.sh', file: 'long.sh', interpreter: 'bash', variables: [] },
  ]);
});

test('listScripts lists make targets from Makefile, GNUmakefile, and *.mk, skipping non-target lines', async (t) => {
  const dir = await makeScriptRepo(t, {
    Makefile: [
      '# build rules',
      '.PHONY: all test',
      '.SUFFIXES:',
      'NAME = tde',
      '$(NAME): main.o',
      '%.o: %.c',
      'all: build',
      'build:',
      'all: test',
      'test: ; echo test',
      'SRC = a:b',
      '',
    ].join('\n'),
    GNUmakefile: 'lint:\n',
    'extra.mk': 'target: dep\n\techo hi\n',
    'sub/Makefile': 'release:\n',
    'sub/notes.mk.txt': 'ignored:\n',
    'zz.sh': '#!/bin/sh\n',
  });

  const { entries } = await listScripts(dir);

  assert.deepEqual(entries, [
    { id: 'shell:zz.sh', kind: 'shell', label: 'zz.sh', file: 'zz.sh', interpreter: 'sh', variables: [] },
    {
      id: 'make:GNUmakefile:lint',
      kind: 'make',
      label: 'make lint',
      file: 'GNUmakefile',
      target: 'lint',
      variables: [],
    },
    {
      id: 'make:Makefile:all',
      kind: 'make',
      label: 'make all',
      file: 'Makefile',
      target: 'all',
      variables: ['NAME', 'SRC'],
    },
    {
      id: 'make:Makefile:build',
      kind: 'make',
      label: 'make build',
      file: 'Makefile',
      target: 'build',
      variables: ['NAME', 'SRC'],
    },
    {
      id: 'make:Makefile:test',
      kind: 'make',
      label: 'make test',
      file: 'Makefile',
      target: 'test',
      variables: ['NAME', 'SRC'],
    },
    {
      id: 'make:extra.mk:target',
      kind: 'make',
      label: 'make target',
      file: 'extra.mk',
      target: 'target',
      variables: [],
    },
    {
      id: 'make:sub/Makefile:release',
      kind: 'make',
      label: 'make release',
      file: 'sub/Makefile',
      target: 'release',
      variables: [],
    },
  ]);
});

test('listScripts keeps ids stable across rescans', async (t) => {
  const dir = await makeScriptRepo(t, {
    'run.sh': '#!/bin/sh\n',
    Makefile: 'build:\n',
  });

  const first = await listScripts(dir);

  assert.deepEqual(await listScripts(dir), first);
  assert.deepEqual(
    first.entries.map((entry) => entry.id),
    ['shell:run.sh', 'make:Makefile:build'],
  );
});

test('listScripts skips ignored paths such as node_modules and dist', async (t) => {
  const dir = await makeScriptRepo(t, {
    '.gitignore': 'node_modules/\ndist/\n',
    'build.sh': '#!/bin/sh\n',
    'node_modules/tool/run.sh': '#!/bin/sh\n',
    'node_modules/tool/package.mk': 'bundled:\n',
    'dist/bundle.sh': '#!/bin/sh\n',
  });

  const { entries } = await listScripts(dir);

  assert.deepEqual(
    entries.map((entry) => entry.id),
    ['shell:build.sh'],
  );
});

test('listScripts caps shell scripts at MAX_SCRIPTS and reports truncation', async (t) => {
  const files: Record<string, string> = {};
  for (let index = 0; index < MAX_SCRIPTS + 2; index += 1) {
    files[`scripts/s-${String(index).padStart(3, '0')}.sh`] = '#!/bin/sh\n';
  }

  const dir = await makeScriptRepo(t, files);
  const { entries, truncated } = await listScripts(dir);

  assert.equal(truncated, true);
  assert.equal(entries.length, MAX_SCRIPTS);
  assert.equal(entries[0].id, 'shell:scripts/s-000.sh');
  assert.equal(entries[MAX_SCRIPTS - 1].id, `shell:scripts/s-${String(MAX_SCRIPTS - 1).padStart(3, '0')}.sh`);
});

test('listScripts caps make targets at MAX_MAKE_TARGETS and reports truncation', async (t) => {
  const targets = Array.from({ length: MAX_MAKE_TARGETS + 2 }, (_value, index) => {
    return `target-${String(index).padStart(3, '0')}:`;
  });
  const dir = await makeScriptRepo(t, { Makefile: `${targets.join('\n')}\n` });

  const { entries, truncated } = await listScripts(dir);

  assert.equal(truncated, true);
  assert.equal(entries.length, MAX_MAKE_TARGETS);
  assert.equal(entries[0].id, 'make:Makefile:target-000');
  assert.equal(
    entries[MAX_MAKE_TARGETS - 1].id,
    `make:Makefile:target-${String(MAX_MAKE_TARGETS - 1).padStart(3, '0')}`,
  );
});

test('listScripts reads make files only up to MAKE_FILE_BYTES', async (t) => {
  const padding = `# ${'p'.repeat(1023)}\n`.repeat(MAKE_FILE_BYTES / 1024);
  const dir = await makeScriptRepo(t, { Makefile: `${padding}late:\n` });

  assert.deepEqual(await listScripts(dir), { entries: [], truncated: false });
});

test('listScripts exposes the assignment names of a make file and ignores non-assignments', async (t) => {
  const dir = await makeScriptRepo(t, {
    Makefile: [
      '# COMMENTED = nope',
      'PLAIN = one',
      'QUESTION ?= two',
      'COLON := three',
      'COLONCOLON ::= four',
      'PLUS += five',
      'export EXPORTED = six',
      'override OVERRIDDEN = seven',
      'private PRIVATE_VAR = eight',
      'EMPTY =',
      'PLAIN = again',
      '$(NAME) = nope',
      'define TEMPLATE',
      '\tTEMPLATE_VAR = nope',
      'endef',
      '.PHONY: target',
      'target:',
      '\tRECIPE_VAR = nope',
      '\techo TARGET_VAR = nope',
      '',
    ].join('\n'),
    'run.sh': '#!/bin/sh\n',
  });

  const { entries } = await listScripts(dir);

  const [script, target] = entries;
  assert.deepEqual(script, {
    id: 'shell:run.sh',
    kind: 'shell',
    label: 'run.sh',
    file: 'run.sh',
    interpreter: 'sh',
    variables: [],
  });
  assert.deepEqual(target.variables, [
    'COLON',
    'COLONCOLON',
    'EMPTY',
    'EXPORTED',
    'OVERRIDDEN',
    'PLAIN',
    'PLUS',
    'PRIVATE_VAR',
    'QUESTION',
  ]);
});

test('listScripts keeps the variables of each make file separate', async (t) => {
  const dir = await makeScriptRepo(t, {
    Makefile: 'ROOT = 1\nbuild:\n',
    'extra.mk': 'MOD = 3\npkg:\n',
    'sub/Makefile': 'SUB = 2\ndeploy:\n',
  });

  const { entries } = await listScripts(dir);

  assert.deepEqual(
    entries.map((entry) => [entry.id, entry.variables]),
    [
      ['make:Makefile:build', ['ROOT']],
      ['make:extra.mk:pkg', ['MOD']],
      ['make:sub/Makefile:deploy', ['SUB']],
    ],
  );
});

test('listScripts caps the variables of a make file without reporting truncation', async (t) => {
  const assignments = Array.from({ length: MAX_MAKE_VARIABLES + 2 }, (_value, index) => {
    return `V${String(index).padStart(3, '0')} = x`;
  });
  const dir = await makeScriptRepo(t, { Makefile: `${assignments.join('\n')}\nbuild:\n` });

  const { entries, truncated } = await listScripts(dir);

  assert.equal(truncated, false);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].variables.length, MAX_MAKE_VARIABLES);
  assert.equal(entries[0].variables[0], 'V000');
  assert.equal(entries[0].variables[MAX_MAKE_VARIABLES - 1], `V${String(MAX_MAKE_VARIABLES - 1).padStart(3, '0')}`);
});

test('listScripts reports a git failure with a readable message', async (t) => {
  const base = await mkdtemp(join(tmpdir(), 'tde-scripts-'));
  t.after(() => rm(base, { recursive: true, force: true }));

  await assert.rejects(listScripts(base), (error: unknown) => {
    assert.ok(error instanceof Error);
    assert.match(error.message, /^cannot list files: /);

    return true;
  });
});
