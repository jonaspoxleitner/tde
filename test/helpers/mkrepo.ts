import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export type Fixture = {
  dir: string;
  cleanup: () => Promise<void>;
};

export function git(cwd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('git', ['-C', cwd, ...args], { encoding: 'utf8', maxBuffer: 32 << 20 }, (error, stdout) => {
      if (error) reject(error);
      else resolve(stdout);
    });
  });
}

async function initRepo(): Promise<Fixture> {
  const dir = await mkdtemp(join(tmpdir(), 'tde-fixture-'));
  await git(dir, ['init', '-q', '-b', 'main']);
  await git(dir, ['config', 'user.email', 'tde@example.com']);
  await git(dir, ['config', 'user.name', 'tde']);
  await git(dir, ['config', 'commit.gpgsign', 'false']);
  return { dir, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

export async function makeUnbornRepo(): Promise<Fixture> {
  return await initRepo();
}

export async function makeRepo(): Promise<Fixture> {
  const fixture = await initRepo();
  const { dir } = fixture;

  await writeFile(join(dir, 'modified.txt'), 'one\n');
  await writeFile(join(dir, 'deleted.txt'), 'gone\n');
  await writeFile(join(dir, 'staged.txt'), 'first\n');
  await mkdir(join(dir, 'sub'), { recursive: true });
  await writeFile(join(dir, 'sub', 'renamed from.txt'), 'moving\n');
  await git(dir, ['add', '-A']);
  await git(dir, ['commit', '-q', '-m', 'fixture base']);

  await writeFile(join(dir, 'modified.txt'), 'one\ntwo\n');
  await rm(join(dir, 'deleted.txt'));
  await git(dir, ['mv', 'sub/renamed from.txt', 'sub/renamed to.txt']);
  await writeFile(join(dir, 'staged.txt'), 'first\nsecond\n');
  await git(dir, ['add', 'staged.txt']);
  await writeFile(join(dir, 'staged.txt'), 'first\nsecond\nthird\n');
  await writeFile(join(dir, 'untracked.txt'), 'new\n');

  return fixture;
}
