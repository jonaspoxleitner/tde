import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  AiError,
  aiConfig,
  buildPrompt,
  cleanMessage,
  commitStyle,
  DEFAULT_TIMEOUT_MS,
  DIFF_TRUNCATED_NOTE,
  MAX_DIFF_BYTES,
  suggestMessage,
  type AiConfig,
} from '../src/ai.ts';

const FAKE_AI = join(import.meta.dirname, 'helpers', 'fake-ai.mjs');
const PROMPT = 'Add fake suggestion\n\nDiff: nothing';

function fakeConfig(overrides: Partial<AiConfig> = {}): AiConfig {
  return { command: process.execPath, args: [FAKE_AI], timeoutMs: 5000, ...overrides };
}

async function withFakeEnv<T>(values: Record<string, string>, run: () => Promise<T>): Promise<T> {
  const saved = new Map<string, string | undefined>();

  for (const [key, value] of Object.entries(values)) {
    saved.set(key, process.env[key]);
    process.env[key] = value;
  }

  try {
    return await run();
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

function isAiError(match: RegExp): (error: unknown) => boolean {
  return (error) => {
    assert.ok(error instanceof AiError, `expected an AiError, got ${String(error)}`);
    assert.match(error.message, match);
    return true;
  };
}

test('aiConfig applies the documented defaults', () => {
  assert.deepEqual(aiConfig({}), {
    command: 'pi',
    args: ['--print', '--no-session', '--no-tools'],
    timeoutMs: DEFAULT_TIMEOUT_MS,
  });
});

test('aiConfig disables the feature with TDE_AI=0', () => {
  assert.equal(aiConfig({ TDE_AI: '0' }), null);
});

test('aiConfig honours the command, argument and timeout overrides', () => {
  assert.deepEqual(aiConfig({ TDE_AI_CMD: 'claude', TDE_AI_ARGS: '  --model  fast ', TDE_AI_TIMEOUT_MS: '1500' }), {
    command: 'claude',
    args: ['--print', '--no-session', '--no-tools', '--model', 'fast'],
    timeoutMs: 1500,
  });
});

test('aiConfig falls back to the default timeout for unusable values', () => {
  assert.equal(aiConfig({ TDE_AI_TIMEOUT_MS: 'soon' })?.timeoutMs, DEFAULT_TIMEOUT_MS);
  assert.equal(aiConfig({ TDE_AI_TIMEOUT_MS: '0' })?.timeoutMs, DEFAULT_TIMEOUT_MS);
});

test('commitStyle reads a conventional-commits log as conventional', () => {
  const style = commitStyle(['feat: add suggest action', 'fix(ui): keep the box focused', 'docs: describe the keys']);

  assert.equal(style.kind, 'conventional');
  assert.match(style.note, /conventional commits/);
});

test('commitStyle reads this repository log as imperative', () => {
  const style = commitStyle([
    'Add multi-line commit messages: bordered footer composer, pi keybindings, and list-only visibility',
    'Add Files and Git tabs: lazy file tree, shared document renderer, read-only file preview, and updated docs',
    'Add filesystem watching: the pane auto-refreshes on worktree and .git changes',
    'Add push and pull: p pulls fast-forward only, P pushes and sets upstream',
    'Add tde git: working-tree status list, per-file diff, staging, and one-line commits',
    'Initial commit',
  ]);

  assert.equal(style.kind, 'imperative');
  assert.match(style.note, /imperative mood/);
});

test('commitStyle reads an all-lowercase log as lowercase', () => {
  const style = commitStyle([
    'tier 2 time recording',
    'time record export',
    'fix working times page behaviour',
    'warning framework',
  ]);

  assert.equal(style.kind, 'lowercase');
  assert.match(style.note, /lowercase imperative mood/);
});

test('commitStyle falls back on a thin log', () => {
  const style = commitStyle(['Add one thing']);

  assert.equal(style.kind, 'unknown');
  assert.match(style.note, /imperative mood/);
  assert.match(style.note, /match the casing of the examples/);
  assert.match(style.note, /no type prefix/);
  assert.match(style.note, /no trailing period/);
});

test('commitStyle needs 60% of a sample to claim a style', () => {
  const mostlyConventional = ['feat: one', 'fix: two', 'docs: three', 'Add four', 'Add five'];
  const evenlySplit = ['feat: one', 'fix: two', 'Add three', 'Add four', 'Add five'];

  assert.equal(commitStyle(mostlyConventional).kind, 'conventional');
  assert.equal(commitStyle(evenlySplit).kind, 'imperative');
});

test('buildPrompt carries the rules, style, branch, examples and diff', () => {
  const prompt = buildPrompt({
    diff: 'diff --git a/a.ts b/a.ts',
    subjects: ['Add one: details', 'Add two: more details', 'Add three: even more'],
    branch: 'main',
  });

  for (const rule of [
    "Write a one-line commit message for the staged changes below, matching the style of this repository's recent commits.",
    'Default to the dominant style of the examples, including their casing; do not impose conventional commits unless they already dominate.',
    'Name the user-visible capability first; put specifics after a colon when needed.',
    'Imperative mood, no type prefix, no trailing period, at most 72 characters, one line only.',
    'Describe what changed and why; do not list files.',
    'Reply with the commit message only — no preamble, no explanation, no code fences.',
  ]) {
    assert.ok(prompt.includes(rule), `missing rule: ${rule}`);
  }

  assert.match(prompt, /Style: capitalized imperative mood/);
  assert.match(prompt, /Branch: main/);
  assert.match(prompt, /Recent commits:\n- Add one: details\n- Add two: more details\n- Add three: even more/);
  assert.ok(prompt.endsWith('Staged changes:\ndiff --git a/a.ts b/a.ts'));
});

test('buildPrompt keeps the fallback style when the log is empty', () => {
  const prompt = buildPrompt({ diff: '', subjects: [], branch: 'feature/x' });

  assert.match(prompt, /Recent commits:\n- \(no commits yet\)/);
  assert.match(prompt, /imperative mood/);
  assert.match(prompt, /Branch: feature\/x/);
  assert.ok(prompt.endsWith('(no staged changes)'));
});

test('buildPrompt truncates an over-long diff and notes it', () => {
  const diff = 'x'.repeat(MAX_DIFF_BYTES + 100);

  const prompt = buildPrompt({ diff, subjects: [], branch: 'main' });

  assert.ok(prompt.includes(DIFF_TRUNCATED_NOTE));
  assert.ok(prompt.length < diff.length + 2000);
});

test('buildPrompt leaves a diff within the cap untouched', () => {
  const prompt = buildPrompt({ diff: 'short diff', subjects: ['Add x'], branch: 'main' });

  assert.doesNotMatch(prompt, /diff truncated/);
});

test('cleanMessage strips fences and labels and keeps one subject line', () => {
  assert.equal(cleanMessage('```\nAdd thing\n\nbody paragraph\n```'), 'Add thing');
  assert.equal(cleanMessage('```text\nAdd thing\n```'), 'Add thing');
  assert.equal(cleanMessage('```Add thing```'), 'Add thing');
  assert.equal(cleanMessage('Commit message: Add thing\n\nWhy: because'), 'Add thing');
  assert.equal(cleanMessage('subject: Add thing'), 'Add thing');
  assert.equal(cleanMessage('Add thing\r\n\r\nbody'), 'Add thing');
});

test('cleanMessage returns an empty string for whitespace-only input', () => {
  assert.equal(cleanMessage(''), '');
  assert.equal(cleanMessage('  \n\t\n'), '');
});

test('suggestMessage pipes the prompt to stdin and returns the cleaned reply', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'tde-ai-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const stdinFile = join(dir, 'stdin.txt');

  const message = await withFakeEnv(
    { TDE_FAKE_AI_MODE: 'success', TDE_FAKE_AI_MESSAGE: 'Add fake suggestion', TDE_FAKE_AI_STDIN_FILE: stdinFile },
    () => suggestMessage(fakeConfig(), PROMPT),
  );

  assert.equal(message, 'Add fake suggestion');
  assert.equal(await readFile(stdinFile, 'utf8'), PROMPT);
});

test('suggestMessage returns the first line of an echoing reply', async () => {
  const message = await withFakeEnv({ TDE_FAKE_AI_MODE: 'echo' }, () => suggestMessage(fakeConfig(), PROMPT));

  assert.equal(message, 'Add fake suggestion');
});

test('suggestMessage reports a nonzero exit with the first stderr line', async () => {
  const error = await withFakeEnv(
    { TDE_FAKE_AI_MODE: 'fail', TDE_FAKE_AI_EXIT: '2', TDE_FAKE_AI_ERROR: 'authentication required\nrun pi login' },
    () => suggestMessage(fakeConfig(), PROMPT).catch((reason: unknown) => reason),
  );

  assert.ok(error instanceof AiError);
  assert.equal(error.message, `${process.execPath} exited 2: authentication required`);
});

test('suggestMessage reports a missing command', async () => {
  await assert.rejects(
    suggestMessage({ command: 'tde-ai-missing-binary', args: [], timeoutMs: 5000 }, PROMPT),
    isAiError(/^tde-ai-missing-binary not found$/),
  );
});

test('suggestMessage rejects an empty reply', async () => {
  await assert.rejects(
    withFakeEnv({ TDE_FAKE_AI_MODE: 'success', TDE_FAKE_AI_MESSAGE: '   ' }, () =>
      suggestMessage(fakeConfig(), PROMPT),
    ),
    isAiError(/returned an empty message$/),
  );
});

test('suggestMessage stops a command that floods its output', async () => {
  await assert.rejects(
    withFakeEnv({ TDE_FAKE_AI_MODE: 'huge' }, () => suggestMessage(fakeConfig(), PROMPT)),
    isAiError(/produced more than 1 MiB of output$/),
  );
});

test('suggestMessage gives up when the timeout expires', async () => {
  await assert.rejects(
    withFakeEnv({ TDE_FAKE_AI_MODE: 'sleep' }, () => suggestMessage(fakeConfig({ timeoutMs: 150 }), PROMPT)),
    isAiError(/^suggesting took too long \(150ms\)$/),
  );
});

test('suggestMessage rejects as cancelled when the signal aborts', async () => {
  const controller = new AbortController();
  const pending = withFakeEnv({ TDE_FAKE_AI_MODE: 'sleep' }, () =>
    suggestMessage(fakeConfig(), PROMPT, { signal: controller.signal }),
  );

  setTimeout(() => controller.abort(), 50);

  await assert.rejects(pending, isAiError(/^suggesting cancelled$/));
});
