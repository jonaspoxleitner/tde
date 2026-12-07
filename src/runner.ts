import { spawn } from 'node:child_process';

export const MAX_LINE_CHARS = 8192;
export const KILL_GRACE_MS = 2000;

export type RunStatus = {
  code: number | null;
  signal: NodeJS.Signals | null;
  cancelled: boolean;
};

export type RunOptions = {
  command: string;
  args: string[];
  cwd: string;
  onLine: (line: string) => void;
  onExit: (status: RunStatus) => void;
};

export type RunHandle = {
  cancel(): void;
  done: Promise<RunStatus>;
};

type LineBuffer = {
  text: string;
  discarding: boolean;
};

function trimLine(text: string): string {
  // A carriage return redraws the line in place, so only its final segment survives.
  const line = text.replace(/\r+$/, '');
  const redraw = line.lastIndexOf('\r');

  return redraw === -1 ? line : line.slice(redraw + 1);
}

function feed(buffer: LineBuffer, chunk: string, emit: (line: string) => void): void {
  let rest = chunk;

  while (rest !== '') {
    const newline = rest.indexOf('\n');
    const piece = newline === -1 ? rest : rest.slice(0, newline);
    rest = newline === -1 ? '' : rest.slice(newline + 1);

    if (buffer.discarding) {
      if (newline === -1) continue;
      buffer.discarding = false;
      continue;
    }

    buffer.text += piece;
    if (buffer.text.length > MAX_LINE_CHARS) {
      emit(trimLine(buffer.text.slice(0, MAX_LINE_CHARS)));
      buffer.text = '';
      buffer.discarding = newline === -1;
      continue;
    }

    if (newline === -1) continue;
    emit(trimLine(buffer.text));
    buffer.text = '';
  }
}

function flush(buffer: LineBuffer, emit: (line: string) => void): void {
  if (buffer.discarding) {
    buffer.discarding = false;
    buffer.text = '';
    return;
  }

  if (buffer.text === '') return;

  const text = buffer.text;
  buffer.text = '';
  emit(trimLine(text.slice(0, MAX_LINE_CHARS)));
}

export function splitArgs(line: string): string[] {
  const args: string[] = [];
  let current = '';
  let started = false;
  let quote: '"' | "'" | null = null;
  let index = 0;

  const pushToken = (): void => {
    if (!started) return;
    args.push(current);
    current = '';
    started = false;
  };

  while (index < line.length) {
    const char = line[index];

    if (quote === null && /\s/.test(char)) {
      pushToken();
      index += 1;
      continue;
    }

    if (quote !== "'" && char === '\\' && index + 1 < line.length) {
      current += line[index + 1];
      started = true;
      index += 2;
      continue;
    }

    if (quote === null && (char === '"' || char === "'")) {
      quote = char;
      started = true;
      index += 1;
      continue;
    }

    if (char === quote) {
      quote = null;
      index += 1;
      continue;
    }

    current += char;
    started = true;
    index += 1;
  }

  if (quote !== null) throw new Error('unterminated quote');

  pushToken();

  return args;
}

export function startRun(options: RunOptions): RunHandle {
  const child = spawn(options.command, options.args, {
    cwd: options.cwd,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stdout: LineBuffer = { text: '', discarding: false };
  const stderr: LineBuffer = { text: '', discarding: false };
  let cancelRequested = false;
  let finished = false;
  let killTimer: NodeJS.Timeout | undefined;

  const emit = (line: string): void => options.onLine(line);

  child.stdout?.setEncoding('utf8');
  child.stderr?.setEncoding('utf8');
  child.stdout?.on('data', (chunk: string) => feed(stdout, chunk, emit));
  child.stderr?.on('data', (chunk: string) => feed(stderr, chunk, emit));
  child.on('error', (error: Error) => emit(`cannot run ${options.command}: ${error.message}`));

  const done = new Promise<RunStatus>((resolve) => {
    child.on('close', (code: number | null, signal: NodeJS.Signals | null) => {
      if (finished) return;
      finished = true;

      if (killTimer !== undefined) {
        clearTimeout(killTimer);
        killTimer = undefined;
      }

      flush(stdout, emit);
      flush(stderr, emit);

      const status: RunStatus = { code, signal, cancelled: cancelRequested && signal !== null };
      options.onExit(status);
      resolve(status);
    });
  });

  return {
    cancel() {
      if (finished || cancelRequested) return;
      cancelRequested = true;
      child.kill('SIGTERM');
      killTimer = setTimeout(() => {
        killTimer = undefined;
        child.kill('SIGKILL');
      }, KILL_GRACE_MS);
      killTimer.unref();
    },
    done,
  };
}
