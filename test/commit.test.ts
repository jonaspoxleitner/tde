import assert from 'node:assert/strict';
import test from 'node:test';

import { CommitBox, EMPTY_MESSAGE_HINT, NOTHING_STAGED_HINT, normalizeMessage } from '../src/ui/commit.ts';

type Calls = {
  submitted: string[];
  cancelled: number;
  blocked: string[];
};

function makeBox(stagedCount: number): { box: CommitBox; calls: Calls } {
  const calls: Calls = { submitted: [], cancelled: 0, blocked: [] };
  const box = new CommitBox({
    onSubmit: (message) => calls.submitted.push(message),
    onCancel: () => {
      calls.cancelled += 1;
    },
    stagedCount: () => stagedCount,
    onBlocked: (reason) => calls.blocked.push(reason),
  });
  return { box, calls };
}

function type(box: CommitBox, text: string): void {
  for (const char of text) box.handleInput(char);
}

test('a message is trimmed to a single line without a trailing newline', () => {
  assert.equal(normalizeMessage('  test: spike \n'), 'test: spike');
  assert.equal(normalizeMessage('test: spike\nbody line'), 'test: spike');
  assert.equal(normalizeMessage('fix: crlf\r\nbody'), 'fix: crlf');
  assert.equal(normalizeMessage('   '), '');
});

test('enter submits the normalized message when files are staged', () => {
  const { box, calls } = makeBox(1);
  type(box, '  test: spike  ');
  box.handleInput('\r');

  assert.deepEqual(calls.submitted, ['test: spike']);
  assert.deepEqual(calls.blocked, []);
});

test('enter with nothing staged does not run git and explains why', () => {
  const { box, calls } = makeBox(0);
  type(box, 'test: spike');
  box.handleInput('\r');

  assert.deepEqual(calls.submitted, []);
  assert.deepEqual(calls.blocked, [NOTHING_STAGED_HINT]);
});

test('enter with an empty message is blocked', () => {
  const { box, calls } = makeBox(1);
  type(box, '   ');
  box.handleInput('\r');

  assert.deepEqual(calls.submitted, []);
  assert.deepEqual(calls.blocked, [EMPTY_MESSAGE_HINT]);
});

test('escape cancels without submitting', () => {
  const { box, calls } = makeBox(1);
  type(box, 'test: spike');
  box.handleInput('\x1b');

  assert.equal(calls.cancelled, 1);
  assert.deepEqual(calls.submitted, []);
});

test('clearing the message leaves an empty box', () => {
  const { box, calls } = makeBox(1);
  type(box, 'test: spike');
  box.clear();
  box.handleInput('\r');

  assert.deepEqual(calls.submitted, []);
  assert.deepEqual(calls.blocked, [EMPTY_MESSAGE_HINT]);
});
