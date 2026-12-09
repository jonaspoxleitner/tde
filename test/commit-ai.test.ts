import assert from 'node:assert/strict';
import test from 'node:test';

import type { StatusEntry } from '../src/git.ts';
import { applyStatus, createState, type AppState } from '../src/state.ts';
import { CommitBox } from '../src/ui/commit.ts';
import { ArgsBar } from '../src/ui/args-bar.ts';
import { Footer } from '../src/ui/footer.ts';
import { stripAnsi } from './helpers/render.ts';
import { stubTui } from './helpers/tui.ts';

const ENTER = '\r';
const SHIFT_ENTER = '\x1b[13;2u';
const ESCAPE = '\x1b';
const CTRL_G = '\x07';
const CTRL_UNDO = '\x1b[45;5u';
const SUGGESTION = 'Add suggest action for staged changes';
const COMMIT_HINTS = 'enter commit · shift+enter newline · esc cancel';
const SUGGEST_HINTS = 'esc cancel · suggesting commit message…';

type Flags = { enabled: boolean; running: boolean };

type Calls = {
  submitted: string[];
  cancelled: number;
  cancelledSuggestions: number;
  suggestions: number;
};

function makeBox(stagedCount = 1): { box: CommitBox; flags: Flags; calls: Calls } {
  const flags: Flags = { enabled: true, running: false };
  const calls: Calls = { submitted: [], cancelled: 0, cancelledSuggestions: 0, suggestions: 0 };

  const box = new CommitBox({
    tui: stubTui(24, 120),
    onSubmit: (message) => calls.submitted.push(message),
    onCancel: () => {
      calls.cancelled += 1;
    },
    stagedCount: () => stagedCount,
    onBlocked: () => {},
    suggest: () => {
      calls.suggestions += 1;
      flags.running = true;
    },
    suggestEnabled: () => flags.enabled,
    suggesting: () => flags.running,
    onCancelSuggest: () => {
      calls.cancelledSuggestions += 1;
      flags.running = false;
    },
  });

  return { box, flags, calls };
}

function type(box: CommitBox, text: string): void {
  for (const char of text) box.handleInput(char);
}

function draft(box: CommitBox): string {
  return box
    .render(120)
    .slice(1, -1)
    .map((line) => stripAnsi(line).trimEnd())
    .join('\n');
}

function staged(path: string): StatusEntry {
  return { path, index: 'M', worktree: '.', untracked: false };
}

function stateWith(entries: StatusEntry[]): AppState {
  const state = createState();
  state.mode = 'git';

  applyStatus(state, {
    root: '/tmp/repo',
    branch: 'main',
    ahead: 0,
    behind: 0,
    detached: false,
    unborn: false,
    entries,
    ignored: [],
  });

  return state;
}

function footerFor(state: AppState, enabled = true): Footer {
  return new Footer(state, {
    tui: stubTui(),
    argsBar: new ArgsBar(),
    createBar: new ArgsBar(),
    onSubmit: () => {},
    onCancel: () => {},
    stagedCount: () => state.staged.size,
    onBlocked: () => {},
    suggest: () => {
      state.suggesting = true;
    },
    suggestEnabled: () => enabled,
    openEnabled: () => true,
    suggesting: () => state.suggesting,
    onCancelSuggest: () => {
      state.suggesting = false;
    },
  });
}

function hintLine(footer: Footer): string {
  return stripAnsi(footer.render(120).at(-1) ?? '').trim();
}

test('ctrl+g asks for a suggestion and leaves the draft where it was', () => {
  const { box, calls } = makeBox();
  type(box, 'my draft');
  box.handleInput(CTRL_G);

  assert.equal(calls.suggestions, 1);
  assert.equal(draft(box), ' my draft');
  assert.deepEqual(calls.submitted, []);
});

test('ctrl+g is a no-op when the feature is disabled', () => {
  const { box, flags, calls } = makeBox();
  flags.enabled = false;
  type(box, 'my draft');
  box.handleInput(CTRL_G);

  assert.equal(calls.suggestions, 0);
  assert.equal(flags.running, false);
  assert.equal(draft(box), ' my draft');
});

test('a suggestion fills the box with one editable row and the cursor at the end', () => {
  const { box, flags, calls } = makeBox();
  flags.running = true;
  box.setMessage(SUGGESTION);
  flags.running = false;

  assert.equal(draft(box), ` ${SUGGESTION}`);
  assert.equal(box.height, 3);
  assert.deepEqual(calls.submitted, []);

  type(box, '!');
  assert.equal(draft(box), ` ${SUGGESTION}!`);
});

test('enter, undo and escape work on a suggestion exactly as on a typed draft', () => {
  const { box, calls } = makeBox();
  type(box, 'my draft');
  box.setMessage(SUGGESTION);

  box.handleInput(CTRL_UNDO);
  assert.equal(draft(box), ' my draft');

  box.setMessage(SUGGESTION);
  box.handleInput(ESCAPE);
  assert.equal(calls.cancelled, 1);
  assert.deepEqual(calls.submitted, []);
  assert.equal(draft(box), ` ${SUGGESTION}`);

  box.handleInput(ENTER);
  assert.deepEqual(calls.submitted, [SUGGESTION]);
});

test('a running suggestion swallows every key but escape, which aborts it and keeps the box', () => {
  const { box, flags, calls } = makeBox();
  type(box, 'my draft');
  flags.running = true;

  for (const key of ['x', ENTER, SHIFT_ENTER, CTRL_UNDO]) box.handleInput(key);

  assert.equal(draft(box), ' my draft');
  assert.deepEqual(calls.submitted, []);
  assert.equal(calls.cancelled, 0);

  box.handleInput(ESCAPE);

  assert.equal(calls.cancelledSuggestions, 1);
  assert.equal(calls.cancelled, 0);
  assert.equal(flags.running, false);
  assert.equal(draft(box), ' my draft');
});

test('a cancelled suggestion leaves the box editable again', () => {
  const { box, calls } = makeBox();
  type(box, 'my draft');
  box.handleInput(CTRL_G);
  box.handleInput(ESCAPE);

  type(box, '!');
  assert.equal(draft(box), ' my draft!');

  box.handleInput(ENTER);
  assert.deepEqual(calls.submitted, ['my draft!']);
});

test('the footer hint names ctrl+g only while the feature is enabled', () => {
  const state = stateWith([staged('a.txt')]);

  const enabled = footerFor(state);
  enabled.focused = true;
  assert.equal(hintLine(enabled), `${COMMIT_HINTS} · ctrl+g suggest`);

  const disabled = footerFor(state, false);
  disabled.focused = true;
  assert.equal(hintLine(disabled), COMMIT_HINTS);
});

test('the footer hint swaps to the suggestion copy while a suggestion runs', () => {
  const state = stateWith([staged('a.txt')]);
  const footer = footerFor(state);
  footer.focused = true;

  footer.handleInput(CTRL_G);
  assert.equal(state.suggesting, true);
  assert.equal(hintLine(footer), SUGGEST_HINTS);

  footer.handleInput(ESCAPE);
  assert.equal(state.suggesting, false);
  assert.equal(hintLine(footer), `${COMMIT_HINTS} · ctrl+g suggest`);
});

test('the footer renders a delivered suggestion in place of the draft', () => {
  const state = stateWith([staged('a.txt')]);
  const footer = footerFor(state);
  footer.focused = true;

  footer.setMessage(SUGGESTION);

  const rows = footer.render(120).map(stripAnsi);

  assert.equal(rows.length, footer.height);
  assert.equal(rows[1]?.trimEnd(), ` ${SUGGESTION}`);
  assert.equal(rows.at(-1)?.trim(), `${COMMIT_HINTS} · ctrl+g suggest`);
});
