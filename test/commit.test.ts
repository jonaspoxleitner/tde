import assert from 'node:assert/strict';
import test from 'node:test';

import { CommitBox, EMPTY_MESSAGE_HINT, NOTHING_STAGED_HINT, hasSubject, normalizeMessage } from '../src/ui/commit.ts';
import { accent, setAppearance } from '../src/theme.ts';
import { stripAnsi } from './helpers/render.ts';
import { stubTui } from './helpers/tui.ts';

const ENTER = '\r';
const SHIFT_ENTER = '\x1b[13;2u';
const CTRL_J = '\n';
const ALT_ENTER = '\x1b\r';
const ESCAPE = '\x1b';

type Calls = {
  submitted: string[];
  cancelled: number;
  blocked: string[];
};

function makeBox(stagedCount: number, columns = 80): { box: CommitBox; calls: Calls } {
  const calls: Calls = { submitted: [], cancelled: 0, blocked: [] };
  const box = new CommitBox({
    tui: stubTui(24, columns),
    onSubmit: (message) => calls.submitted.push(message),
    onCancel: () => {
      calls.cancelled += 1;
    },
    stagedCount: () => stagedCount,
    onBlocked: (reason) => calls.blocked.push(reason),
    suggest: () => {},
    suggestEnabled: () => true,
    suggesting: () => false,
    onCancelSuggest: () => {},
  });
  return { box, calls };
}

function type(box: CommitBox, text: string): void {
  for (const char of text) box.handleInput(char);
}

function draft(box: CommitBox): string {
  return box
    .render(80)
    .slice(1, -1)
    .map((line) => stripAnsi(line).trimEnd())
    .join('\n');
}

test('a body follows the subject after exactly one blank line', () => {
  assert.equal(normalizeMessage('subject\nbody'), 'subject\n\nbody');
  assert.equal(normalizeMessage('subject\n\n\nbody'), 'subject\n\nbody');
  assert.equal(normalizeMessage('subject\n\nbody one\n\nbody two'), 'subject\n\nbody one\n\nbody two');
});

test('CRLF and CR bodies normalize to the same shape as LF bodies', () => {
  const lf = normalizeMessage('fix: line endings\nbody one\nbody two');

  assert.equal(lf, 'fix: line endings\n\nbody one\nbody two');
  assert.equal(normalizeMessage('fix: line endings\r\nbody one\r\nbody two'), lf);
  assert.equal(normalizeMessage('fix: line endings\rbody one\rbody two'), lf);
});

test('surrounding whitespace is trimmed without touching body indentation', () => {
  assert.equal(
    normalizeMessage('  test: spike  \n\n  body one  \n\tbody two\t\n\n'),
    'test: spike\n\n  body one\n\tbody two',
  );
});

test('leading and trailing blank lines are dropped', () => {
  assert.equal(normalizeMessage('\n\nsubject\n\nbody\n\n'), 'subject\n\nbody');
  assert.equal(normalizeMessage('   '), '');
});

test('a message without a subject is reported as such', () => {
  assert.equal(hasSubject('subject'), true);
  assert.equal(hasSubject('subject\nbody'), true);
  assert.equal(hasSubject('\nbody'), false);
  assert.equal(hasSubject('   \nbody'), false);
  assert.equal(hasSubject(''), false);
});

test('shift+enter and ctrl+j add a body line that enter submits', () => {
  for (const newLine of [SHIFT_ENTER, CTRL_J]) {
    const { box, calls } = makeBox(1);
    type(box, 'test: spike');
    box.handleInput(newLine);
    type(box, 'body one');
    box.handleInput(ENTER);

    assert.deepEqual(calls.submitted, ['test: spike\n\nbody one'], JSON.stringify(newLine));
    assert.deepEqual(calls.blocked, []);
  }
});

test('alt+enter adds a line instead of cancelling', () => {
  const { box, calls } = makeBox(1);
  type(box, 'test: spike');
  box.handleInput(ALT_ENTER);
  type(box, 'body one');

  assert.equal(calls.cancelled, 0);
  assert.equal(draft(box), ' test: spike\n body one');

  box.handleInput(ENTER);
  assert.deepEqual(calls.submitted, ['test: spike\n\nbody one']);
});

test('enter submits the normalized message when files are staged', () => {
  const { box, calls } = makeBox(1);
  type(box, '  test: spike  ');
  box.handleInput(ENTER);

  assert.deepEqual(calls.submitted, ['test: spike']);
  assert.deepEqual(calls.blocked, []);
});

test('enter with nothing staged does not run git, explains why, and keeps the draft', () => {
  const { box, calls } = makeBox(0);
  type(box, 'test: spike');
  box.handleInput(ENTER);

  assert.deepEqual(calls.submitted, []);
  assert.deepEqual(calls.blocked, [NOTHING_STAGED_HINT]);
  assert.equal(draft(box), ' test: spike');
});

test('enter without a subject is blocked and keeps the body', () => {
  const { box, calls } = makeBox(1);
  box.handleInput(SHIFT_ENTER);
  type(box, 'body only');
  box.handleInput(ENTER);

  assert.deepEqual(calls.submitted, []);
  assert.deepEqual(calls.blocked, [EMPTY_MESSAGE_HINT]);
  assert.equal(draft(box), '\n body only');
});

test('escape cancels without submitting and keeps the text in place', () => {
  const { box, calls } = makeBox(1);
  type(box, 'test: spike');
  box.handleInput(ESCAPE);

  assert.equal(calls.cancelled, 1);
  assert.deepEqual(calls.submitted, []);
  assert.equal(draft(box), ' test: spike');
});

test('an empty box renders one content row between two accent rules', () => {
  setAppearance('dark');

  const { box } = makeBox(1);
  const lines = box.render(20);

  assert.equal(lines.length, 3);
  assert.equal(lines[0], accent('─'.repeat(20)));
  assert.equal(stripAnsi(lines[1] ?? ''), ' '.repeat(20));
  assert.equal(lines[2], accent('─'.repeat(20)));
});

test('each draft line gets its own row between the rules', () => {
  setAppearance('dark');

  const { box } = makeBox(1);
  type(box, 'subject');
  box.handleInput(SHIFT_ENTER);
  type(box, 'body');

  const lines = box.render(20);

  assert.equal(lines[0], accent('─'.repeat(20)));
  assert.equal(lines.at(-1), accent('─'.repeat(20)));
  assert.deepEqual(
    lines.slice(1, -1).map((line) => stripAnsi(line).trimEnd()),
    [' subject', ' body'],
  );
});

test('the box measures its current text at the terminal width', () => {
  const { box } = makeBox(1);

  assert.equal(box.height, 3);

  type(box, 'subject');
  box.handleInput(SHIFT_ENTER);
  type(box, 'body');

  assert.equal(box.height, 4);
});

test('a narrow terminal wraps the draft into more rows', () => {
  const { box } = makeBox(1, 20);

  type(box, 'subject');
  box.handleInput(SHIFT_ENTER);
  type(box, 'a body line that wraps');

  assert.equal(box.height, 5);
});

test('clearing the message empties the box and resets the cursor', () => {
  const { box, calls } = makeBox(1);
  type(box, 'test: spike');
  box.clear();

  assert.equal(draft(box), '');

  box.handleInput(ENTER);
  assert.deepEqual(calls.submitted, []);
  assert.deepEqual(calls.blocked, [EMPTY_MESSAGE_HINT]);

  type(box, 'x');
  assert.equal(draft(box), ' x');
});
