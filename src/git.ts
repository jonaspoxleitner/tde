import { spawn } from 'node:child_process';

const MAX_OUTPUT_BYTES = 32 << 20;
const MAX_OUTPUT_LABEL = `${MAX_OUTPUT_BYTES / (1 << 20)} MiB`;

export type GitResult = {
  code: number;
  stdout: string;
  stderr: string;
};

export type CommitResult = {
  code: number;
  output: string;
};

export type SyncResult = {
  code: number;
  output: string;
};

export type StatusEntry = {
  path: string;
  orig?: string;
  index: string;
  worktree: string;
  untracked: boolean;
};

export type StatusSummary = {
  branch: string;
  ahead: number;
  behind: number;
  detached: boolean;
  unborn: boolean;
  entries: StatusEntry[];
  ignored: string[];
};

export type Status = StatusSummary & {
  root: string;
};

export class GitError extends Error {
  readonly code: number;

  constructor(message: string, code: number) {
    super(message);
    this.name = 'GitError';
    this.code = code;
  }
}

type RawResult = {
  code: number;
  stdout: string;
  stdoutBytes: Buffer;
  stderr: string;
  combined: string | null;
};

type RunOptions = {
  stdin?: string;
  mergeOutput?: boolean;
  env?: NodeJS.ProcessEnv;
};

async function runGit(root: string, args: string[], options: RunOptions = {}): Promise<RawResult> {
  const child = spawn('git', ['-C', root, ...args], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: options.env === undefined ? process.env : { ...process.env, ...options.env },
  });
  const stdout: Buffer[] = [];
  const stderr: Buffer[] = [];
  const merged: Buffer[] = [];
  let bytes = 0;
  let tooLarge = false;

  const capture = (target: Buffer[], chunk: Buffer) => {
    if (tooLarge) return;

    bytes += chunk.length;
    if (bytes > MAX_OUTPUT_BYTES) {
      tooLarge = true;
      child.kill();
      return;
    }

    target.push(chunk);
    if (options.mergeOutput) merged.push(chunk);
  };

  child.stdout.on('data', (chunk: Buffer) => capture(stdout, chunk));
  child.stderr.on('data', (chunk: Buffer) => capture(stderr, chunk));
  child.stdin.on('error', () => {});

  return await new Promise<RawResult>((resolve, reject) => {
    child.on('error', (error: Error) => {
      reject(new GitError(`failed to run git: ${error.message}`, -1));
    });

    child.on('close', (code: number | null) => {
      if (tooLarge) {
        const message = `git ${args[0]} produced more than ${MAX_OUTPUT_LABEL} of output`;
        reject(new GitError(message, code ?? -1));
        return;
      }

      const stdoutBytes = Buffer.concat(stdout);
      resolve({
        code: code ?? -1,
        stdout: stdoutBytes.toString('utf8'),
        stdoutBytes,
        stderr: Buffer.concat(stderr).toString('utf8'),
        combined: options.mergeOutput ? Buffer.concat(merged).toString('utf8') : null,
      });
    });

    child.stdin.end(options.stdin ?? '');
  });
}

function asResult(result: RawResult): GitResult {
  return { code: result.code, stdout: result.stdout, stderr: result.stderr };
}

function failureMessage(fallback: string, result: GitResult): string {
  return result.stderr.trim() || result.stdout.trim() || fallback;
}

function takeFields(record: string, count: number): { fields: string[]; rest: string } {
  const fields: string[] = [];
  let offset = 0;

  while (fields.length < count) {
    const space = record.indexOf(' ', offset);
    if (space === -1) return { fields, rest: '' };

    fields.push(record.slice(offset, space));
    offset = space + 1;
  }

  return { fields, rest: record.slice(offset) };
}

function entryFromCodes(codes: string, path: string, orig?: string): StatusEntry {
  const entry: StatusEntry = {
    path,
    index: codes.charAt(0),
    worktree: codes.charAt(1),
    untracked: false,
  };
  if (orig !== undefined) entry.orig = orig;
  return entry;
}

export function parseStatus(raw: string): StatusSummary {
  const records = raw.split('\0');
  const entries: StatusEntry[] = [];
  const ignored: string[] = [];
  let branch = '';
  let oid = '';
  let ahead = 0;
  let behind = 0;
  let detached = false;
  let unborn = false;

  for (let index = 0; index < records.length; index += 1) {
    const record = records[index];
    if (record === '') continue;

    if (record.startsWith('# ')) {
      const separator = record.indexOf(' ', 2);
      const key = separator === -1 ? record.slice(2) : record.slice(2, separator);
      const value = separator === -1 ? '' : record.slice(separator + 1);

      if (key === 'branch.head') {
        detached = value === '(detached)';
        if (!detached) branch = value;
        continue;
      }

      if (key === 'branch.oid') {
        oid = value;
        unborn = value === '(initial)';
        continue;
      }

      if (key === 'branch.ab') {
        const match = /^\+(\d+) -(\d+)$/.exec(value);
        if (match) {
          ahead = Number(match[1]);
          behind = Number(match[2]);
        }
      }

      continue;
    }

    const kind = record[0];
    if (kind === '!') {
      ignored.push(record.slice(2));
      continue;
    }

    if (kind === '?') {
      entries.push({ path: record.slice(2), index: '?', worktree: '?', untracked: true });
      continue;
    }

    if (kind === '1') {
      const { fields, rest } = takeFields(record.slice(2), 7);
      entries.push(entryFromCodes(fields[0], rest));
      continue;
    }

    if (kind === '2') {
      const { fields, rest } = takeFields(record.slice(2), 8);
      index += 1;
      entries.push(entryFromCodes(fields[0], rest, records[index]));
      continue;
    }

    if (kind === 'u') {
      const { fields, rest } = takeFields(record.slice(2), 9);
      entries.push(entryFromCodes(fields[0], rest));
    }
  }

  if (detached) branch = oid.slice(0, 7);

  return { branch, ahead, behind, detached, unborn, entries, ignored };
}

export async function repoRoot(cwd: string): Promise<string> {
  const result = await runGit(cwd, ['rev-parse', '--show-toplevel']);
  if (result.code !== 0) {
    throw new GitError(failureMessage('not a git repository', result), result.code);
  }

  return result.stdout.trim();
}

export async function runGitCommand(cwd: string, args: string[]): Promise<GitResult> {
  const root = await repoRoot(cwd);
  return asResult(await runGit(root, args));
}

export async function readStatus(cwd: string): Promise<Status> {
  const root = await repoRoot(cwd);
  const result = await runGit(root, [
    'status',
    '--porcelain=v2',
    '-z',
    '--branch',
    '--untracked-files=all',
    '--ignored=matching',
  ]);
  if (result.code !== 0) {
    throw new GitError(failureMessage('git status failed', result), result.code);
  }

  return { root, ...parseStatus(result.stdout) };
}

export function indexHasChanges(entry: StatusEntry): boolean {
  return entry.index !== '.' && entry.index !== '?';
}

export async function readDiff(cwd: string, entry: StatusEntry): Promise<string> {
  const root = await repoRoot(cwd);
  const args = ['diff', '--no-color', '--no-ext-diff', '-U3'];

  if (entry.untracked) {
    args.push('--no-index', '--', '/dev/null', entry.path);
  } else {
    if (indexHasChanges(entry)) args.push('--cached');
    args.push('--', entry.path);
  }

  const result = await runGit(root, args);
  if (result.code > 1) {
    throw new GitError(failureMessage(`git diff failed for ${entry.path}`, result), result.code);
  }

  return result.stdout;
}

export async function readBlob(cwd: string, spec: string): Promise<Buffer | null> {
  const root = await repoRoot(cwd);

  try {
    const result = await runGit(root, ['show', spec]);
    if (result.code !== 0) return null;

    return result.stdoutBytes;
  } catch {
    return null;
  }
}

export async function stagedDiff(cwd: string): Promise<string> {
  const root = await repoRoot(cwd);
  const result = await runGit(root, ['diff', '--cached', '--no-color', '--no-ext-diff']);
  if (result.code !== 0) {
    throw new GitError(failureMessage('git diff --cached failed', result), result.code);
  }

  return result.stdout;
}

export async function recentCommits(cwd: string, count = 20): Promise<string[]> {
  const root = await repoRoot(cwd);
  return await logSubjects(root, ['-n', String(count)]);
}

const BRANCH_BASES = ['origin/HEAD', 'main', 'master'];

export async function branchCommits(cwd: string, count = 20): Promise<string[]> {
  const root = await repoRoot(cwd);
  const base = await branchBase(root);

  if (base !== null) {
    const subjects = await logSubjects(root, ['-n', String(count), `${base}..HEAD`]);
    if (subjects.length > 0) return subjects;
  }

  return await logSubjects(root, ['-n', String(count)]);
}

// The merge base keeps main's later commits out of the range when the branch was cut from an older tip.
async function branchBase(root: string): Promise<string | null> {
  for (const ref of BRANCH_BASES) {
    const result = await runGit(root, ['merge-base', 'HEAD', ref]);
    const base = result.stdout.trim();
    if (result.code === 0 && base !== '') return base;
  }

  return null;
}

async function logSubjects(root: string, args: string[]): Promise<string[]> {
  const result = await runGit(root, ['log', '--format=%s', ...args]);
  if (result.code !== 0) return [];

  return result.stdout.split('\n').filter((line) => line !== '');
}

async function pathOperation(cwd: string, command: string[], paths: string[]): Promise<GitResult> {
  if (paths.length === 0) return { code: 0, stdout: '', stderr: '' };

  const root = await repoRoot(cwd);
  return asResult(await runGit(root, [...command, ...paths]));
}

export async function stage(cwd: string, paths: string[]): Promise<GitResult> {
  return await pathOperation(cwd, ['add', '-A', '--'], paths);
}

export async function unstage(cwd: string, paths: string[]): Promise<GitResult> {
  return await pathOperation(cwd, ['reset', '-q', '--'], paths);
}

export async function stageAll(cwd: string): Promise<GitResult> {
  const root = await repoRoot(cwd);
  return asResult(await runGit(root, ['add', '-A']));
}

export async function unstageAll(cwd: string): Promise<GitResult> {
  const root = await repoRoot(cwd);
  return asResult(await runGit(root, ['reset', '-q']));
}

export async function commit(cwd: string, message: string): Promise<CommitResult> {
  const root = await repoRoot(cwd);
  const result = await runGit(root, ['commit', '-F', '-'], { stdin: message, mergeOutput: true });
  return { code: result.code, output: result.combined ?? '' };
}

const NO_PROMPTS = { GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: 'ssh -o BatchMode=yes' };

export async function upstream(cwd: string): Promise<string | null> {
  const root = await repoRoot(cwd);
  const result = await runGit(root, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']);
  if (result.code !== 0) return null;

  const name = result.stdout.trim();
  return name === '' ? null : name;
}

export async function currentBranch(cwd: string): Promise<string | null> {
  const root = await repoRoot(cwd);
  const result = await runGit(root, ['symbolic-ref', '--quiet', '--short', 'HEAD']);
  if (result.code !== 0) return null;

  const name = result.stdout.trim();
  return name === '' ? null : name;
}

export async function push(cwd: string): Promise<SyncResult> {
  const root = await repoRoot(cwd);
  const tracking = await upstream(root);
  const args = tracking === null ? ['push', '--set-upstream', 'origin', await trackedBranch(root)] : ['push'];
  const result = await runGit(root, args, { mergeOutput: true, env: NO_PROMPTS });
  return { code: result.code, output: result.combined ?? '' };
}

export async function fetchRemote(cwd: string): Promise<void> {
  const root = await repoRoot(cwd);
  await runGit(root, ['fetch', '--quiet'], { env: NO_PROMPTS });
}

export async function pull(cwd: string): Promise<SyncResult> {
  const root = await repoRoot(cwd);
  const result = await runGit(root, ['pull', '--ff-only'], { mergeOutput: true, env: NO_PROMPTS });
  return { code: result.code, output: result.combined ?? '' };
}

async function trackedBranch(root: string): Promise<string> {
  const branch = await currentBranch(root);
  if (branch === null) throw new GitError('detached HEAD: check out a branch first', -1);

  return branch;
}
