import assert from 'node:assert/strict';
import test from 'node:test';

import { ScrollView, TuiAltScreen, VStack, type Component, type Terminal } from '@earendil-works/pi-tui';

import type { TreeEntry } from '../src/files.ts';
import { TreePane } from '../src/ui/tree.ts';

const WHEEL_DOWN = '\x1b[<65;4;2M';
const WHEEL_UP = '\x1b[<64;4;2M';
const ROWS = 24;
const COLUMNS = 80;

// The two members pi-tui keeps private but that a headless test needs: painting a frame without taking over the
// real terminal, and feeding it the byte sequence a terminal sends for a wheel notch.
type TuiInternals = {
  altScreenActive: boolean;
  doRender: () => void;
  handleTerminalInput: (data: string) => void;
};

class FakeTerminal implements Terminal {
  readonly columns = COLUMNS;
  readonly rows = ROWS;
  readonly kittyProtocolActive = false;

  start(): void {}
  stop(): void {}
  async drainInput(): Promise<void> {}
  write(): void {}
  moveBy(): void {}
  hideCursor(): void {}
  showCursor(): void {}
  clearLine(): void {}
  clearFromCursor(): void {}
  clearScreen(): void {}
  setTitle(): void {}
  setProgress(): void {}
  setProgramStatus(): void {}
}

// Driving the real router is the point: the tree only sees a wheel event because pi-tui dispatches it to the
// component under the cursor, and a component that is not a ScrollView never receives one from routeWheel.
function mounted(component: Component): TuiInternals {
  const tui = new TuiAltScreen(new FakeTerminal(), false, undefined, { mouse: true });
  const internals = tui as unknown as TuiInternals;

  internals.altScreenActive = true;
  tui.setLayoutRoot(component);
  internals.doRender();

  return internals;
}

function paneOf(component: Component): VStack {
  return new VStack([{ component, basis: 'auto', grow: 1, minSize: 1 }]);
}

function files(count: number): TreeEntry[] {
  return Array.from({ length: count }, (_value, index) => {
    const name = `f${index}.txt`;
    return { path: name, name, kind: 'file' };
  });
}

test('a wheel over the Files tree moves its cursor one row per reported line', () => {
  const tree = new TreePane({ visibleRows: () => ROWS });
  tree.setChildren('', files(40), false);
  const tui = mounted(paneOf(tree));

  tui.handleTerminalInput(WHEEL_DOWN);
  assert.equal(tree.getSelectedPath(), 'f1.txt');

  tui.handleTerminalInput(WHEEL_DOWN);
  assert.equal(tree.getSelectedPath(), 'f2.txt');

  tui.handleTerminalInput(WHEEL_UP);
  assert.equal(tree.getSelectedPath(), 'f1.txt');
});

test('a wheel over a scroll view still scrolls it', () => {
  const lines = Array.from({ length: 200 }, (_value, index) => `line ${index + 1}`);
  const document: Component = { render: () => lines, invalidate: () => {} };
  const view = new ScrollView(document);
  const tui = mounted(paneOf(view));

  tui.handleTerminalInput(WHEEL_DOWN);
  assert.equal(view.scrollTop, 1);

  tui.handleTerminalInput(WHEEL_UP);
  assert.equal(view.scrollTop, 0);
});
