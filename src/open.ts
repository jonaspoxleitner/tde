import { spawn } from 'node:child_process';

const DEFAULT_COMMAND = 'zed';
const MAX_STDERR_BYTES = 64 << 10;
const MAX_STDERR_LABEL = `${MAX_STDERR_BYTES / 1024} KiB`;

export const STARTUP_GRACE_MS = 500;

export type OpenConfig = {
  command: string;
  args: string[];
  appCommand: string | null;
};

export type OpenCommand = {
  command: string;
};

export class OpenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OpenError';
  }
}

export function openConfig(env: NodeJS.ProcessEnv = process.env): OpenConfig | null {
  if (env.TDE_OPEN === '0') return null;

  return {
    command: (env.TDE_OPEN ?? '').trim() || DEFAULT_COMMAND,
    args: (env.TDE_OPEN_ARGS ?? '').split(/\s+/).filter((part) => part !== ''),
    appCommand: appCommandFor(env.TDE_OPEN_APP),
  };
}

function appCommandFor(raw: string | undefined): string | null {
  const configured = (raw ?? '').trim();
  if (configured === '0') return null;
  if (configured !== '') return configured;
  if (process.platform === 'darwin') return 'open';
  if (process.platform === 'linux') return 'xdg-open';

  return null;
}

export function openArgs(config: OpenConfig, target: string): string[] {
  return [...config.args, target];
}

export function zedDiffArgs(config: OpenConfig, before: string, after: string): string[] {
  return [...config.args, '--diff', before, after];
}

export function appOpenArgs(config: OpenConfig, target: string): string[] | null {
  if (config.appCommand === null) return null;

  return [target];
}

// A child that is still running after the grace window counts as launched, so `-w` in TDE_OPEN_ARGS cannot stall the
// caller behind a window that stays open.
export async function openInEditor(config: OpenCommand, args: readonly string[], cwd: string): Promise<void> {
  const child = spawn(config.command, [...args], { cwd, stdio: ['ignore', 'ignore', 'pipe'] });
  const stderr: Buffer[] = [];
  let bytes = 0;

  return await new Promise<void>((resolve, reject) => {
    let settled = false;
    let grace: NodeJS.Timeout | undefined;

    const finish = (failure: OpenError | null): void => {
      if (settled) return;

      settled = true;
      if (grace !== undefined) clearTimeout(grace);
      child.stderr.destroy();
      child.unref();
      if (failure === null) resolve();
      else reject(failure);
    };

    child.on('spawn', () => {
      grace = setTimeout(() => finish(null), STARTUP_GRACE_MS);
    });

    child.stderr.on('data', (chunk: Buffer) => {
      if (settled) return;

      bytes += chunk.length;
      if (bytes > MAX_STDERR_BYTES) {
        child.kill();
        finish(new OpenError(`${config.command} wrote more than ${MAX_STDERR_LABEL} of stderr`));
        return;
      }

      stderr.push(chunk);
    });

    child.on('error', (error: NodeJS.ErrnoException) => {
      finish(new OpenError(spawnFailure(config.command, error)));
    });

    child.on('close', (code: number | null) => {
      const exitCode = code ?? -1;
      if (exitCode !== 0) {
        const detail = firstLine(Buffer.concat(stderr).toString('utf8'));
        finish(new OpenError(exitMessage(config.command, exitCode, detail)));
        return;
      }

      finish(null);
    });
  });
}

function spawnFailure(command: string, error: NodeJS.ErrnoException): string {
  if (error.code === 'ENOENT') return `${command} not found — set TDE_OPEN`;

  return `failed to run ${command}: ${error.message}`;
}

function exitMessage(command: string, code: number, detail: string): string {
  return detail === '' ? `${command} exited ${code}` : `${command} exited ${code}: ${detail}`;
}

function firstLine(text: string): string {
  const [line = ''] = text.trim().split('\n');
  return line.trim();
}
