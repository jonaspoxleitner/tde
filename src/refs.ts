import { GitError, runGitCommand, type GitResult } from './git.ts';

export type RefKind = 'branch' | 'remote' | 'tag';

export type Ref = {
  name: string;
  shortName: string;
  kind: RefKind;
  sha: string;
  current: boolean;
  upstream: string | null;
};

const KIND_PREFIXES: { prefix: string; kind: RefKind }[] = [
  { prefix: 'refs/heads/', kind: 'branch' },
  { prefix: 'refs/remotes/', kind: 'remote' },
  { prefix: 'refs/tags/', kind: 'tag' },
];

const REF_FORMAT = [
  '%(refname)',
  '%(refname:short)',
  '%(objectname:short)',
  '%(HEAD)',
  '%(upstream:short)',
  '%(symref)',
].join('%09');

function kindOf(name: string): RefKind | null {
  for (const entry of KIND_PREFIXES) {
    if (name.startsWith(entry.prefix)) return entry.kind;
  }

  return null;
}

export function parseRefs(raw: string): Ref[] {
  const refs: Ref[] = [];

  for (const line of raw.split('\n')) {
    if (line === '') continue;

    const [name = '', shortName = '', sha = '', head = '', upstream = '', symref = ''] = line.split('\t');
    // A symref such as `origin/HEAD` only points at another ref, so it is never a checkout target of its own.
    if (symref !== '') continue;

    const kind = kindOf(name);
    if (kind === null) continue;

    refs.push({ name, shortName, kind, sha, current: head === '*', upstream: upstream === '' ? null : upstream });
  }

  return refs;
}

export async function listRefs(cwd: string): Promise<Ref[]> {
  const result = await runGitCommand(cwd, [
    'for-each-ref',
    `--format=${REF_FORMAT}`,
    'refs/heads',
    'refs/remotes',
    'refs/tags',
  ]);
  if (result.code !== 0) {
    throw new GitError(result.stderr.trim() || result.stdout.trim() || 'git for-each-ref failed', result.code);
  }

  return parseRefs(result.stdout);
}

export async function localBranchExists(cwd: string, name: string): Promise<boolean> {
  const result = await runGitCommand(cwd, ['show-ref', '--verify', '--quiet', `refs/heads/${name}`]);
  return result.code === 0;
}

function trackingName(shortName: string): string {
  const slash = shortName.indexOf('/');
  return slash === -1 ? shortName : shortName.slice(slash + 1);
}

export async function checkoutRef(cwd: string, ref: Ref): Promise<GitResult> {
  if (ref.kind === 'branch') return await runGitCommand(cwd, ['switch', ref.shortName]);
  if (ref.kind === 'tag') return await runGitCommand(cwd, ['switch', '--detach', ref.shortName]);

  const local = trackingName(ref.shortName);
  if (await localBranchExists(cwd, local)) return await runGitCommand(cwd, ['switch', local]);

  return await runGitCommand(cwd, ['switch', '--create', local, '--track', ref.shortName]);
}
