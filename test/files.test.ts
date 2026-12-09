import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';

import {
  isImageFile,
  MAX_DIR_ENTRIES,
  MAX_FILE_BYTES,
  MAX_FILE_LINES,
  readDirectory,
  readFileContent,
} from '../src/files.ts';
import { MAX_IMAGE_BYTES } from '../src/images.ts';
import { BLUE_1X1_PNG, RED_1X1_PNG } from './helpers/images.ts';

type Fixture = {
  base: string;
  root: string;
};

async function makeRoot(t: TestContext): Promise<Fixture> {
  const base = await mkdtemp(join(tmpdir(), 'tde-files-'));
  t.after(() => rm(base, { recursive: true, force: true }));

  const root = join(base, 'repo');
  await mkdir(root);

  return { base, root };
}

async function readText(root: string, relPath: string): Promise<{ text: string; truncated: boolean }> {
  const result = await readFileContent(root, relPath);
  assert.ok(result.kind === 'text', `expected text for ${relPath}`);

  return { text: result.text, truncated: result.truncated };
}

test('readDirectory lists directories before files, sorted case-insensitively', async (t) => {
  const { root } = await makeRoot(t);
  await mkdir(join(root, 'src'));
  await mkdir(join(root, 'Docs'));
  await writeFile(join(root, 'beta.txt'), 'b\n');
  await writeFile(join(root, 'Alpha.txt'), 'a\n');

  assert.deepEqual(await readDirectory(root, ''), {
    entries: [
      { name: 'Docs', path: 'Docs', kind: 'dir' },
      { name: 'src', path: 'src', kind: 'dir' },
      { name: 'Alpha.txt', path: 'Alpha.txt', kind: 'file' },
      { name: 'beta.txt', path: 'beta.txt', kind: 'file' },
    ],
    truncated: false,
  });
});

test('readDirectory lists a nested directory with repo-relative child paths', async (t) => {
  const { root } = await makeRoot(t);
  await mkdir(join(root, 'src', 'ui'), { recursive: true });
  await writeFile(join(root, 'src', 'main.ts'), 'x\n');

  assert.deepEqual((await readDirectory(root, 'src')).entries, [
    { name: 'ui', path: 'src/ui', kind: 'dir' },
    { name: 'main.ts', path: 'src/main.ts', kind: 'file' },
  ]);
});

test('readDirectory skips .git at the root and in subdirectories', async (t) => {
  const { root } = await makeRoot(t);
  await mkdir(join(root, '.git', 'objects'), { recursive: true });
  await mkdir(join(root, 'pkg', '.git'), { recursive: true });
  await writeFile(join(root, 'pkg', 'index.ts'), 'x\n');

  assert.deepEqual((await readDirectory(root, '')).entries, [{ name: 'pkg', path: 'pkg', kind: 'dir' }]);
  assert.deepEqual((await readDirectory(root, 'pkg')).entries, [
    { name: 'index.ts', path: 'pkg/index.ts', kind: 'file' },
  ]);
});

test('readDirectory caps entries at MAX_DIR_ENTRIES and reports truncation', async (t) => {
  const { root } = await makeRoot(t);
  const total = MAX_DIR_ENTRIES + 3;
  await Promise.all(
    Array.from({ length: total }, (_value, index) =>
      writeFile(join(root, `f-${String(index).padStart(4, '0')}.txt`), 'x\n'),
    ),
  );

  const listing = await readDirectory(root, '');

  assert.equal(listing.truncated, true);
  assert.equal(listing.entries.length, MAX_DIR_ENTRIES);
  assert.equal(listing.entries[0].name, 'f-0000.txt');
  assert.equal(listing.entries[MAX_DIR_ENTRIES - 1].name, `f-${String(MAX_DIR_ENTRIES - 1).padStart(4, '0')}.txt`);
});

test('readDirectory reports symlinks as symlink entries, including links to directories', async (t) => {
  const { root } = await makeRoot(t);
  await mkdir(join(root, 'real-dir'));
  await writeFile(join(root, 'real.txt'), 'x\n');
  await symlink(join(root, 'real-dir'), join(root, 'dir-link'));
  await symlink(join(root, 'real.txt'), join(root, 'file-link'));
  await symlink(join(root, 'missing'), join(root, 'broken-link'));

  const kinds = new Map((await readDirectory(root, '')).entries.map((entry) => [entry.name, entry.kind]));

  assert.equal(kinds.get('real-dir'), 'dir');
  assert.equal(kinds.get('dir-link'), 'symlink');
  assert.equal(kinds.get('file-link'), 'symlink');
  assert.equal(kinds.get('broken-link'), 'symlink');
});

test('readDirectory rejects for a missing directory with the error code', async (t) => {
  const { root } = await makeRoot(t);

  await assert.rejects(readDirectory(root, 'missing'), { message: 'cannot read missing: ENOENT' });
});

test('readDirectory rejects for an unreadable directory with the error code', async (t) => {
  const { root } = await makeRoot(t);
  const locked = join(root, 'locked');
  await mkdir(locked);
  await chmod(locked, 0o000);

  if (process.getuid?.() === 0) {
    await chmod(locked, 0o755);
    t.skip('root bypasses directory permissions');
    return;
  }

  try {
    await assert.rejects(readDirectory(root, 'locked'), { message: 'cannot read locked: EACCES' });
  } finally {
    await chmod(locked, 0o755);
  }
});

test('readFileContent returns the file content unchanged', async (t) => {
  const { root } = await makeRoot(t);
  await writeFile(join(root, 'notes.txt'), 'first\nsecond\n');
  await writeFile(join(root, 'empty.txt'), '');

  assert.deepEqual(await readText(root, 'notes.txt'), { text: 'first\nsecond\n', truncated: false });
  assert.deepEqual(await readText(root, 'empty.txt'), { text: '', truncated: false });
});

test('readFileContent preserves a file without a trailing newline', async (t) => {
  const { root } = await makeRoot(t);
  await writeFile(join(root, 'tail.txt'), 'no newline at the end');

  assert.deepEqual(await readText(root, 'tail.txt'), { text: 'no newline at the end', truncated: false });
});

test('readFileContent reports a NUL byte in the first 8 KiB as binary', async (t) => {
  const { root } = await makeRoot(t);
  await writeFile(join(root, 'image.bin'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]));

  assert.deepEqual(await readFileContent(root, 'image.bin'), { kind: 'binary' });
});

test('readFileContent returns image data for a supported image', async (t) => {
  const { root } = await makeRoot(t);
  await writeFile(join(root, 'red.png'), RED_1X1_PNG);
  await writeFile(join(root, 'blue.png'), BLUE_1X1_PNG);

  assert.deepEqual(await readFileContent(root, 'red.png'), {
    kind: 'image',
    image: { base64: RED_1X1_PNG.toString('base64'), mimeType: 'image/png', widthPx: 1, heightPx: 1 },
  });
  assert.deepEqual(await readFileContent(root, 'blue.png'), {
    kind: 'image',
    image: { base64: BLUE_1X1_PNG.toString('base64'), mimeType: 'image/png', widthPx: 1, heightPx: 1 },
  });
});

test('isImageFile sniffs the magic bytes of every supported image', async (t) => {
  const { root } = await makeRoot(t);
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00]);
  const gif = Buffer.from('GIF89a\u0001\u0000\u0001\u0000', 'latin1');
  const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')]);

  await writeFile(join(root, 'red.png'), RED_1X1_PNG);
  await writeFile(join(root, 'photo.jpg'), jpeg);
  await writeFile(join(root, 'anim.gif'), gif);
  await writeFile(join(root, 'still.webp'), webp);

  assert.equal(await isImageFile(root, 'red.png'), true);
  assert.equal(await isImageFile(root, 'photo.jpg'), true);
  assert.equal(await isImageFile(root, 'anim.gif'), true);
  assert.equal(await isImageFile(root, 'still.webp'), true);
});

test('isImageFile is false for text, an image-named svg and a missing file', async (t) => {
  const { root } = await makeRoot(t);
  await writeFile(join(root, 'notes.txt'), 'plain text\n');
  await writeFile(join(root, 'icon.png'), '<svg xmlns="http://www.w3.org/2000/svg"></svg>\n');

  assert.equal(await isImageFile(root, 'notes.txt'), false);
  assert.equal(await isImageFile(root, 'icon.png'), false);
  assert.equal(await isImageFile(root, 'gone.png'), false);
  assert.equal(await isImageFile(root, 'src'), false);
});

test('readFileContent reports an image over MAX_IMAGE_BYTES with its byte size', async (t) => {
  const { root } = await makeRoot(t);
  const oversized = Buffer.concat([RED_1X1_PNG, Buffer.alloc(MAX_IMAGE_BYTES)]);
  await writeFile(join(root, 'huge.png'), oversized);

  assert.deepEqual(await readFileContent(root, 'huge.png'), { kind: 'image-too-large', bytes: oversized.length });
});

test('readFileContent treats a truncated PNG header as binary', async (t) => {
  const { root } = await makeRoot(t);
  await writeFile(join(root, 'cut.png'), RED_1X1_PNG.subarray(0, 8));

  assert.deepEqual(await readFileContent(root, 'cut.png'), { kind: 'binary' });
});

test('readFileContent keeps an svg as text', async (t) => {
  const { root } = await makeRoot(t);
  await writeFile(join(root, 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"></svg>\n');

  assert.deepEqual(await readText(root, 'icon.svg'), {
    text: '<svg xmlns="http://www.w3.org/2000/svg"></svg>\n',
    truncated: false,
  });
});

test('readFileContent truncates at MAX_FILE_BYTES', async (t) => {
  const { root } = await makeRoot(t);
  await writeFile(join(root, 'big.txt'), 'a'.repeat(MAX_FILE_BYTES + 1024));

  assert.deepEqual(await readText(root, 'big.txt'), { text: 'a'.repeat(MAX_FILE_BYTES), truncated: true });
});

test('readFileContent truncates at MAX_FILE_LINES', async (t) => {
  const { root } = await makeRoot(t);
  const lines = Array.from({ length: MAX_FILE_LINES + 5 }, (_value, index) => `line ${index}`);
  await writeFile(join(root, 'long.txt'), lines.join('\n'));

  assert.deepEqual(await readText(root, 'long.txt'), {
    text: lines.slice(0, MAX_FILE_LINES).join('\n'),
    truncated: true,
  });
});

test('readFileContent rejects for a missing file', async (t) => {
  const { root } = await makeRoot(t);

  await assert.rejects(readFileContent(root, 'gone.txt'), { message: 'gone.txt no longer exists' });
});

test('readFileContent refuses a parent traversal', async (t) => {
  const { base, root } = await makeRoot(t);
  await writeFile(join(base, 'outside.txt'), 'outside\n');

  await assert.rejects(readFileContent(root, '../outside.txt'), /outside repository/);
  await assert.rejects(readFileContent(root, 'sub/../../outside.txt'), /outside repository/);
});

test('readFileContent refuses an absolute path', async (t) => {
  const { base, root } = await makeRoot(t);
  await writeFile(join(base, 'outside.txt'), 'outside\n');

  await assert.rejects(readFileContent(root, join(base, 'outside.txt')), /outside repository/);
});

test('readFileContent refuses a symlink resolving outside the root', async (t) => {
  const { base, root } = await makeRoot(t);
  const outside = join(base, 'outside.txt');
  await writeFile(outside, 'outside\n');
  await symlink(outside, join(root, 'link.txt'));

  await assert.rejects(readFileContent(root, 'link.txt'), /outside repository/);
});

test('readFileContent follows a symlink that resolves inside the root', async (t) => {
  const { root } = await makeRoot(t);
  await writeFile(join(root, 'real.txt'), 'inside\n');
  await symlink(join(root, 'real.txt'), join(root, 'alias.txt'));

  assert.deepEqual(await readText(root, 'alias.txt'), { text: 'inside\n', truncated: false });
});
