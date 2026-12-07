import assert from 'node:assert/strict';
import test from 'node:test';

import { visibleWidth } from '@earendil-works/pi-tui';

import { splitArgs } from '../src/runner.ts';
import { ArgsBar } from '../src/ui/args-bar.ts';
import { renderLines } from './helpers/render.ts';

const ENTER = '\r';
const ESCAPE = '\x1b';
const TAB = '\t';
const SHIFT_TAB = '\x1b[Z';

function type(bar: ArgsBar, text: string): void {
  for (const char of text) bar.handleInput(char);
}

test('the args bar renders one row while open and nothing while closed', () => {
  const bar = new ArgsBar();

  assert.equal(bar.isOpen, false);
  assert.equal(bar.height, 1);
  assert.deepEqual(bar.render(40), []);

  bar.open('scripts/build.sh', '');
  assert.equal(bar.isOpen, true);
  assert.equal(bar.label, 'scripts/build.sh');
  assert.deepEqual(
    renderLines(bar, 40).map((line) => line.trimEnd()),
    [' args:'],
  );
});

test('a custom prompt labels a second bar', () => {
  const bar = new ArgsBar({ prompt: 'branch: ' });

  bar.open('', 'feat/x');

  assert.deepEqual(
    renderLines(bar, 40).map((line) => line.trimEnd()),
    [' branch: feat/x'],
  );

  bar.open('', '');

  assert.deepEqual(
    renderLines(bar, 40).map((line) => line.trimEnd()),
    [' branch:'],
  );
});

test('opening prefills the remembered arguments after the prompt', () => {
  const bar = new ArgsBar();
  bar.open('scripts/build.sh', '--fast  two');

  assert.equal(bar.value, '--fast  two');
  assert.deepEqual(
    renderLines(bar, 40).map((line) => line.trimEnd()),
    [' args: --fast  two'],
  );

  type(bar, ' --third');
  assert.equal(bar.value, '--fast  two --third');
});

test('enter submits the typed arguments and closes the bar', () => {
  const bar = new ArgsBar();
  const submitted: string[] = [];
  let escapes = 0;

  bar.onSubmit = (value) => submitted.push(value);
  bar.onEscape = () => {
    escapes += 1;
  };

  bar.open('scripts/test.sh', '');
  type(bar, '-v "a b"');
  bar.handleInput(ENTER);

  assert.deepEqual(submitted, ['-v "a b"']);
  assert.equal(escapes, 0);
  assert.equal(bar.isOpen, false);
  assert.deepEqual(bar.render(40), []);
});

test('escape closes the bar without submitting and reports the text it keeps', () => {
  const bar = new ArgsBar();
  const submitted: string[] = [];
  let escaped: string | null = null;

  bar.onSubmit = (value) => submitted.push(value);
  bar.onEscape = (value) => {
    escaped = value;
  };

  bar.open('scripts/test.sh', '--old');
  type(bar, ' --new');
  bar.handleInput(ESCAPE);

  assert.equal(escaped, '--old --new');
  assert.deepEqual(submitted, []);
  assert.equal(bar.isOpen, false);
  assert.deepEqual(bar.render(40), []);

  bar.open('scripts/test.sh', '--old --new');
  assert.equal(bar.value, '--old --new');
});

test('the args bar adds a dimmed vars row for an entry with variables', () => {
  const bar = new ArgsBar();

  assert.equal(bar.hasVariables, false);
  bar.open('scripts/build.sh', '', []);
  assert.equal(bar.hasVariables, false);
  assert.equal(bar.height, 1);
  assert.equal(renderLines(bar, 40).length, 1);

  bar.open('make build', '', ['NAME', 'SRC']);
  assert.equal(bar.hasVariables, true);
  assert.equal(bar.height, 2);
  assert.deepEqual(
    renderLines(bar, 40).map((line) => line.trimEnd()),
    [' args:', ' vars: NAME, SRC'],
  );
});

test('the vars row truncates to the width and disappears on close', () => {
  const bar = new ArgsBar();
  bar.open('make build', '', ['FIRST_VARIABLE', 'SECOND_VARIABLE', 'THIRD_VARIABLE']);

  for (const width of [12, 20, 30]) {
    const lines = renderLines(bar, width);

    assert.equal(lines.length, 2);
    for (const line of lines) assert.ok(visibleWidth(line) <= width, `width ${width}: "${line}"`);
    assert.ok(lines[1]?.endsWith('…'), `width ${width}: "${lines[1]}"`);
  }

  bar.close();

  assert.equal(bar.hasVariables, false);
  assert.equal(bar.height, 1);
  assert.deepEqual(bar.render(40), []);
});

test('tab completes the last token to the first matching variable with an equals sign', () => {
  const bar = new ArgsBar();
  const submitted: string[] = [];

  bar.onSubmit = (value) => submitted.push(value);
  bar.open('make build', '--flag NA', ['NAME', 'NATIVE']);
  bar.handleInput(TAB);

  assert.equal(bar.value, '--flag NAME=');
  assert.deepEqual(submitted, []);
  assert.equal(bar.isOpen, true);
});

test('repeated tab cycles through the matches forward, wrapping, and shift+tab backwards', () => {
  const bar = new ArgsBar();

  bar.open('make build', 'N', ['NAME', 'NATIVE', 'NIGHTLY']);
  bar.handleInput(TAB);
  assert.equal(bar.value, 'NAME=');

  bar.handleInput(TAB);
  assert.equal(bar.value, 'NATIVE=');

  bar.handleInput(TAB);
  assert.equal(bar.value, 'NIGHTLY=');

  bar.handleInput(TAB);
  assert.equal(bar.value, 'NAME=');

  bar.handleInput(SHIFT_TAB);
  assert.equal(bar.value, 'NIGHTLY=');

  bar.handleInput(SHIFT_TAB);
  assert.equal(bar.value, 'NATIVE=');
});

test('shift+tab on an incomplete token starts at the last match', () => {
  const bar = new ArgsBar();

  bar.open('make build', 'NA', ['NAME', 'NATIVE']);
  bar.handleInput(SHIFT_TAB);

  assert.equal(bar.value, 'NATIVE=');
});

test('tab leaves earlier tokens alone and changes nothing without a match', () => {
  const bar = new ArgsBar();
  const submitted: string[] = [];

  bar.onSubmit = (value) => submitted.push(value);
  bar.open('make build', 'a b  SR', ['SRC', 'TARGET']);
  bar.handleInput(TAB);

  assert.equal(bar.value, 'a b  SRC=');

  bar.open('make build', 'NAME=1', ['NAME']);
  bar.handleInput(TAB);
  assert.equal(bar.value, 'NAME=1');

  bar.open('make build', 'ZZ', ['NAME']);
  bar.handleInput(TAB);
  assert.equal(bar.value, 'ZZ');

  bar.open('make build', '--flag ', ['NAME']);
  bar.handleInput(TAB);
  assert.equal(bar.value, '--flag ');

  bar.open('make build', '', ['NAME']);
  bar.handleInput(TAB);
  assert.equal(bar.value, '');
  assert.deepEqual(submitted, []);
});

test('another key resets the completion cycle', () => {
  const bar = new ArgsBar();

  bar.open('make build', 'A', ['AA', 'AB']);
  bar.handleInput(TAB);
  assert.equal(bar.value, 'AA=');

  bar.handleInput('\x1b[D');
  bar.handleInput(TAB);

  assert.equal(bar.value, 'AA=');
});

test('submitting after completion runs the raw completed text', () => {
  const bar = new ArgsBar();
  const submitted: string[] = [];

  bar.onSubmit = (value) => submitted.push(value);
  bar.open('make build', '', ['NAME']);
  type(bar, 'NA');
  bar.handleInput(TAB);
  type(bar, 'release');
  bar.handleInput(ENTER);

  assert.deepEqual(submitted, ['NAME=release']);
  assert.deepEqual(splitArgs(submitted[0] ?? ''), ['NAME=release']);
});

test('an empty box submits an empty value that splits into no arguments', () => {
  const bar = new ArgsBar();
  const submitted: string[] = [];

  bar.onSubmit = (value) => submitted.push(value);
  bar.open('scripts/test.sh', '');
  bar.handleInput(ENTER);

  assert.deepEqual(submitted, ['']);
  assert.deepEqual(splitArgs(submitted[0] ?? ''), []);
  assert.equal(bar.isOpen, false);
});

test('a closed bar ignores input and long values truncate to the width', () => {
  const bar = new ArgsBar();
  bar.handleInput('x');

  assert.equal(bar.value, '');
  assert.deepEqual(bar.render(40), []);

  bar.open('scripts/build.sh', '-'.repeat(80));
  const [line = ''] = renderLines(bar, 20);

  assert.ok(line.length <= 20, `"${line}"`);
});
