import { spawn } from 'node:child_process';
import { open, type FileHandle } from 'node:fs/promises';
import path from 'node:path';

export const MAX_SCRIPTS = 500;
export const MAX_MAKE_TARGETS = 200;
export const MAX_MAKE_VARIABLES = 100;
export const SHEBANG_BYTES = 128;
export const MAKE_FILE_BYTES = 256 << 10;

const SHELL_INTERPRETERS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh']);
const MAKE_FILE_NAMES = new Set(['Makefile', 'makefile', 'GNUmakefile']);
const MAKE_FILE_SUFFIX = '.mk';
const MAKE_VARIABLE = /^(?:override |export |private )*([A-Za-z_][A-Za-z0-9_]*)\s*(?::=|::=|\?=|\+=|=)/;

export type ScriptKind = 'shell' | 'make';

export type ScriptEntry = {
  id: string;
  kind: ScriptKind;
  label: string;
  file: string;
  target?: string;
  interpreter?: string;
  variables: string[];
};

function compareText(left: string, right: string): number {
  if (left === right) return 0;

  return left < right ? -1 : 1;
}

function listFiles(root: string): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const child = spawn('git', ['-C', root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];

    child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk));

    child.on('error', (error: Error) => reject(new Error(`cannot list files: ${error.message}`)));
    child.on('close', (code: number | null) => {
      if (code !== 0) {
        const detail = Buffer.concat(stderr).toString('utf8').trim();
        reject(new Error(`cannot list files: ${detail === '' ? `git ls-files exited with ${code}` : detail}`));
        return;
      }

      const listing = Buffer.concat(stdout).toString('utf8');
      resolve(listing.split('\0').filter((file) => file !== ''));
    });
  });
}

async function readHead(target: string, limit: number): Promise<Buffer | null> {
  let handle: FileHandle;
  try {
    handle = await open(target, 'r');
  } catch {
    return null;
  }

  try {
    const { size } = await handle.stat();
    const buffer = Buffer.alloc(Math.min(size, limit));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);

    return buffer.subarray(0, bytesRead);
  } catch {
    return null;
  } finally {
    await handle.close();
  }
}

function envInterpreter(tokens: string[]): string | null {
  const target = tokens.find((token) => !token.startsWith('-'));

  return target === undefined ? null : path.posix.basename(target);
}

function scriptInterpreter(bytes: Buffer): string | null {
  if (bytes.length < 3 || bytes[0] !== 0x23 || bytes[1] !== 0x21) return null;

  const line = bytes.toString('utf8', 2).split('\n')[0].trim();
  const tokens = line.split(/\s+/).filter((token) => token !== '');
  if (tokens.length === 0) return null;

  const name = path.posix.basename(tokens[0]);
  const interpreter = name === 'env' ? envInterpreter(tokens.slice(1)) : name;
  if (interpreter === null || !SHELL_INTERPRETERS.has(interpreter)) return null;

  return interpreter;
}

function makeTargets(text: string): string[] {
  const targets = new Set<string>();

  for (const raw of text.split('\n')) {
    if (raw.startsWith('\t')) continue;

    const line = raw.split('#')[0].trim();
    if (line === '') continue;

    const colon = line.indexOf(':');
    if (colon === -1) continue;
    if (/^:+=/.test(line.slice(colon))) continue;
    if (line.slice(0, colon).includes('=')) continue;

    for (const target of line.slice(0, colon).split(/\s+/)) {
      if (target === '' || target.startsWith('.') || target.includes('%') || target.includes('$')) continue;
      targets.add(target);
    }
  }

  return [...targets];
}

function makeVariables(text: string): string[] {
  const variables = new Set<string>();

  for (const raw of text.split('\n')) {
    if (variables.size >= MAX_MAKE_VARIABLES) break;
    if (raw.startsWith('\t')) continue;

    const name = MAKE_VARIABLE.exec(raw)?.[1];
    if (name === undefined) continue;

    variables.add(name);
  }

  return [...variables].sort(compareText);
}

function isMakeFile(file: string): boolean {
  const name = path.posix.basename(file);

  return MAKE_FILE_NAMES.has(name) || name.endsWith(MAKE_FILE_SUFFIX);
}

async function shellEntry(root: string, file: string): Promise<ScriptEntry | null> {
  const bytes = await readHead(path.resolve(root, file), SHEBANG_BYTES);
  const interpreter = bytes === null ? null : scriptInterpreter(bytes);
  if (interpreter === null) return null;

  return { id: `shell:${file}`, kind: 'shell', label: file, file, interpreter, variables: [] };
}

async function readMakeFile(root: string, file: string): Promise<string> {
  const bytes = await readHead(path.resolve(root, file), MAKE_FILE_BYTES);

  return bytes === null ? '' : bytes.toString('utf8');
}

export async function listScripts(root: string): Promise<{ entries: ScriptEntry[]; truncated: boolean }> {
  const files = await listFiles(root);
  const shell: ScriptEntry[] = [];
  const make: ScriptEntry[] = [];
  let truncated = false;

  for (const file of files) {
    if (isMakeFile(file)) {
      const text = await readMakeFile(root, file);
      const variables = makeVariables(text);

      for (const target of makeTargets(text)) {
        if (make.length >= MAX_MAKE_TARGETS) {
          truncated = true;
          continue;
        }

        make.push({ id: `make:${file}:${target}`, kind: 'make', label: `make ${target}`, file, target, variables });
      }

      continue;
    }

    const entry = await shellEntry(root, file);
    if (entry === null) continue;

    if (shell.length >= MAX_SCRIPTS) {
      truncated = true;
      continue;
    }

    shell.push(entry);
  }

  shell.sort((left, right) => compareText(left.file, right.file));
  make.sort((left, right) => compareText(left.file, right.file) || compareText(left.target ?? '', right.target ?? ''));

  return { entries: [...shell, ...make], truncated };
}
