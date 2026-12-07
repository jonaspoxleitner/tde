import { spawn } from 'node:child_process';

const DEFAULT_COMMAND = 'pi';
const DEFAULT_ARGS = ['--print', '--no-session', '--no-tools'];
const MAX_OUTPUT_BYTES = 1 << 20;
const MAX_OUTPUT_LABEL = '1 MiB';
const MIN_STYLE_SAMPLE = 3;
const CONVENTIONAL_SUBJECT = /^[a-z]+(\(.+\))?!?:/;
const IMPERATIVE_SUBJECT = /^[A-Z][a-z]+(?: |:)/;
const LOWERCASE_SUBJECT = /^[a-z]/;

export const DEFAULT_TIMEOUT_MS = 90_000;
export const MAX_DIFF_BYTES = 64 << 10;
export const DIFF_TRUNCATED_NOTE = '… diff truncated';
export const CANCELLED_MESSAGE = 'suggesting cancelled';

export type AiConfig = {
  command: string;
  args: string[];
  timeoutMs: number;
};

export type CommitStyle = {
  kind: 'conventional' | 'imperative' | 'lowercase' | 'unknown';
  note: string;
};

export type PromptInput = {
  diff: string;
  subjects: readonly string[];
  branch: string;
};

export type SuggestOptions = {
  signal?: AbortSignal;
};

const STYLE_NOTES: Record<CommitStyle['kind'], string> = {
  conventional: 'conventional commits dominate — keep the type prefix, such as `feat: …`',
  imperative: 'capitalized imperative mood, details after a colon, no type prefix',
  lowercase: 'lowercase imperative mood, details after a colon, no type prefix',
  unknown:
    'no consistent style detected — use imperative mood, no type prefix, no trailing period, and match the casing of the examples',
};

const RULES = [
  "Write a one-line commit message for the staged changes below, matching the style of this repository's recent commits.",
  '',
  'Rules:',
  '- Default to the dominant style of the examples, including their casing; do not impose conventional commits unless they already dominate.',
  '- Name the user-visible capability first; put specifics after a colon when needed.',
  '- Imperative mood, no type prefix, no trailing period, at most 72 characters, one line only.',
  '- Describe what changed and why; do not list files.',
  '- Reply with the commit message only — no preamble, no explanation, no code fences.',
];

export class AiError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AiError';
  }
}

export function aiConfig(env: NodeJS.ProcessEnv = process.env): AiConfig | null {
  if (env.TDE_AI === '0') return null;

  const command = (env.TDE_AI_CMD ?? '').trim() || DEFAULT_COMMAND;
  const extraArgs = (env.TDE_AI_ARGS ?? '').split(/\s+/).filter((part) => part !== '');

  return { command, args: [...DEFAULT_ARGS, ...extraArgs], timeoutMs: parseTimeout(env.TDE_AI_TIMEOUT_MS) };
}

export function commitStyle(subjects: readonly string[]): CommitStyle {
  const sample = trimSubjects(subjects);

  if (dominates(sample, (subject) => CONVENTIONAL_SUBJECT.test(subject))) {
    return { kind: 'conventional', note: STYLE_NOTES.conventional };
  }

  if (dominates(sample, (subject) => IMPERATIVE_SUBJECT.test(subject))) {
    return { kind: 'imperative', note: STYLE_NOTES.imperative };
  }

  if (dominates(sample, (subject) => LOWERCASE_SUBJECT.test(subject))) {
    return { kind: 'lowercase', note: STYLE_NOTES.lowercase };
  }

  return { kind: 'unknown', note: STYLE_NOTES.unknown };
}

export function buildPrompt(input: PromptInput): string {
  const subjects = trimSubjects(input.subjects);
  const examples = subjects.length === 0 ? ['- (no commits yet)'] : subjects.map((subject) => `- ${subject}`);
  const diff = input.diff.trim() === '' ? '(no staged changes)' : capDiff(input.diff);

  return [
    ...RULES,
    '',
    `Style: ${commitStyle(subjects).note}`,
    `Branch: ${input.branch}`,
    '',
    'Recent commits:',
    ...examples,
    '',
    'Staged changes:',
    diff,
  ].join('\n');
}

export function cleanMessage(raw: string): string {
  const [subject = ''] = raw
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .filter((line) => !/^\s*```[\w+-]*\s*$/.test(line))
    .map((line) => line.replace(/```/g, '').trim())
    .filter((line) => line !== '');

  return subject.replace(/^(commit message|subject)[ \t]*:[ \t]*/i, '').trim();
}

export async function suggestMessage(config: AiConfig, prompt: string, options: SuggestOptions = {}): Promise<string> {
  const { signal } = options;
  const child = spawn(config.command, config.args, { stdio: ['pipe', 'pipe', 'pipe'] });
  const stdout: Buffer[] = [];
  const stderr: Buffer[] = [];
  let bytes = 0;

  return await new Promise<string>((resolve, reject) => {
    let settled = false;

    const finish = (failure: AiError | null, message = '') => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      if (failure === null) resolve(message);
      else reject(failure);
    };

    const stop = (failure: AiError) => {
      child.kill();
      finish(failure);
    };

    const timer = setTimeout(() => stop(new AiError(timeoutMessage(config.timeoutMs))), config.timeoutMs);
    const onAbort = () => stop(new AiError(CANCELLED_MESSAGE));
    signal?.addEventListener('abort', onAbort);

    const capture = (target: Buffer[], chunk: Buffer) => {
      if (settled) return;

      bytes += chunk.length;
      if (bytes > MAX_OUTPUT_BYTES) {
        stop(new AiError(`${config.command} produced more than ${MAX_OUTPUT_LABEL} of output`));
        return;
      }

      target.push(chunk);
    };

    child.stdout.on('data', (chunk: Buffer) => capture(stdout, chunk));
    child.stderr.on('data', (chunk: Buffer) => capture(stderr, chunk));
    child.stdin.on('error', () => {});

    child.on('error', (error: NodeJS.ErrnoException) => {
      const failure =
        error.code === 'ENOENT' ? `${config.command} not found` : `failed to run ${config.command}: ${error.message}`;
      finish(new AiError(failure));
    });

    child.on('close', (code: number | null) => {
      const exitCode = code ?? -1;
      if (exitCode !== 0) {
        const detail = firstLine(Buffer.concat(stderr).toString('utf8'));
        finish(new AiError(exitMessage(config, exitCode, detail)));
        return;
      }

      const message = cleanMessage(Buffer.concat(stdout).toString('utf8'));
      if (message === '') {
        finish(new AiError(`${config.command} returned an empty message`));
        return;
      }

      finish(null, message);
    });

    child.stdin.end(prompt);
    if (signal?.aborted === true) onAbort();
  });
}

function parseTimeout(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === '') return DEFAULT_TIMEOUT_MS;

  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return DEFAULT_TIMEOUT_MS;

  return Math.round(value);
}

function trimSubjects(subjects: readonly string[]): string[] {
  return subjects.map((subject) => subject.trim()).filter((subject) => subject !== '');
}

function dominates(subjects: readonly string[], matches: (subject: string) => boolean): boolean {
  if (subjects.length < MIN_STYLE_SAMPLE) return false;

  const matching = subjects.filter((subject) => matches(subject)).length;
  return matching * 5 >= subjects.length * 3;
}

function capDiff(diff: string): string {
  if (Buffer.byteLength(diff, 'utf8') <= MAX_DIFF_BYTES) return diff;

  const truncated = Buffer.from(diff, 'utf8').subarray(0, MAX_DIFF_BYTES).toString('utf8');
  return `${truncated}\n${DIFF_TRUNCATED_NOTE}`;
}

function firstLine(text: string): string {
  const [line = ''] = text.trim().split('\n');
  return line.trim();
}

function exitMessage(config: AiConfig, code: number, detail: string): string {
  return detail === '' ? `${config.command} exited ${code}` : `${config.command} exited ${code}: ${detail}`;
}

function timeoutMessage(timeoutMs: number): string {
  const seconds = timeoutMs / 1000;
  const label = timeoutMs < 1000 ? `${timeoutMs}ms` : `${Number.isInteger(seconds) ? seconds : seconds.toFixed(1)}s`;
  return `suggesting took too long (${label})`;
}
