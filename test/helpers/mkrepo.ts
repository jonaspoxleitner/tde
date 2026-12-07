import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';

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
  await writeFile(join(dir, '.gitignore'), 'node_modules/\ndist/\n');
  await mkdir(join(dir, 'sub'), { recursive: true });
  await writeFile(join(dir, 'sub', 'renamed from.txt'), 'moving\n');
  await git(dir, ['add', '-A']);
  await git(dir, ['commit', '-q', '-m', 'fixture base']);

  await mkdir(join(dir, 'node_modules', 'left-pad'), { recursive: true });
  await writeFile(join(dir, 'node_modules', 'left-pad', 'index.js'), 'module.exports = 1;\n');
  await mkdir(join(dir, 'dist'), { recursive: true });
  await writeFile(join(dir, 'dist', 'bundle.js'), 'built\n');

  await writeFile(join(dir, 'modified.txt'), 'one\ntwo\n');
  await rm(join(dir, 'deleted.txt'));
  await git(dir, ['mv', 'sub/renamed from.txt', 'sub/renamed to.txt']);
  await writeFile(join(dir, 'staged.txt'), 'first\nsecond\n');
  await git(dir, ['add', 'staged.txt']);
  await writeFile(join(dir, 'staged.txt'), 'first\nsecond\nthird\n');
  await writeFile(join(dir, 'untracked.txt'), 'new\n');

  return fixture;
}

export async function addLinkedWorktree(dir: string, branch: string): Promise<string> {
  const target = join(dirname(dir), `${basename(dir)}-worktrees`, branch);
  await mkdir(dirname(target), { recursive: true });
  await git(dir, ['worktree', 'add', '-q', '-b', branch, target]);
  return target;
}

export type RemoteFixture = Fixture & {
  base: string;
  remote: string;
};

export async function makeRemoteRepo(options: { push?: boolean } = {}): Promise<RemoteFixture> {
  const base = await mkdtemp(join(tmpdir(), 'tde-remote-'));
  const remote = join(base, 'remote.git');
  const dir = join(base, 'work');

  await git(base, ['init', '-q', '--bare', remote]);
  await git(base, ['init', '-q', '-b', 'main', dir]);
  await git(dir, ['config', 'user.email', 'tde@example.com']);
  await git(dir, ['config', 'user.name', 'tde']);
  await git(dir, ['config', 'commit.gpgsign', 'false']);
  await git(dir, ['remote', 'add', 'origin', remote]);
  await writeFile(join(dir, 'file.txt'), 'one\n');
  await git(dir, ['add', '-A']);
  await git(dir, ['commit', '-q', '-m', 'base']);

  if (options.push !== false) {
    await git(dir, ['push', '-q', '-u', 'origin', 'main']);
  }

  return { base, dir, remote, cleanup: () => rm(base, { recursive: true, force: true }) };
}

export async function cloneRemote(remote: string, base: string, name: string): Promise<string> {
  const dir = join(base, name);

  await git(base, ['clone', '-q', remote, dir]);
  await git(dir, ['config', 'user.email', 'tde@example.com']);
  await git(dir, ['config', 'user.name', 'tde']);
  await git(dir, ['config', 'commit.gpgsign', 'false']);

  return dir;
}
