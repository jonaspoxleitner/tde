import assert from 'node:assert/strict';
import test from 'node:test';

import { visibleWidth, type TuiMouseEvent } from '@earendil-works/pi-tui';

import { accent, label, selectedRow } from '../src/theme.ts';
import { TAB_ROW_HEIGHT, TabRow, type TabRowItem } from '../src/ui/tab-row.ts';
import { renderLines, stripAnsi } from './helpers/render.ts';

type Id = 'alpha' | 'beta' | 'gamma';

const ALPHA_X = 2;
const BETA_X = 10;
const GAMMA_X = 17;
const SEPARATOR_X = 6;

const ITEMS: readonly TabRowItem<Id>[] = [
  { id: 'alpha', text: 'Alpha' },
  { id: 'beta', text: 'Beta' },
  { id: 'gamma', text: 'Gamma' },
];

function click(x: number): TuiMouseEvent {
  return {
    type: 'click',
    button: 'left',
    x,
    y: 0,
    screenX: x,
    screenY: 0,
    width: 80,
    height: 1,
    shift: false,
    alt: false,
    ctrl: false,
  };
}

function row(active: Id = 'alpha'): TabRow<Id> {
  return new TabRow({ items: ITEMS, active });
}

test('renders its labels from one leading space with separators and paints the active one', () => {
  const bar = row();

  assert.equal(TAB_ROW_HEIGHT, 1);
  assert.equal(bar.height, TAB_ROW_HEIGHT);
  assert.deepEqual(renderLines(bar, 80), [' Alpha | Beta | Gamma']);
  assert.ok(bar.render(80)[0]?.includes(selectedRow(accent('Alpha'))));
  assert.ok(bar.render(80)[0]?.includes(label('Beta')));
  assert.ok(bar.render(80)[0]?.includes(label('Gamma')));

  bar.setActive('gamma');

  assert.ok(bar.render(80)[0]?.includes(label('Alpha')));
  assert.ok(bar.render(80)[0]?.includes(selectedRow(accent('Gamma'))));
});

test('clicking a label reports its id and clicking the gap does nothing', () => {
  const bar = row();
  const selected: Id[] = [];
  bar.onSelect = (id) => selected.push(id);

  assert.equal(bar.handleMouse(click(ALPHA_X))?.handled, true);
  assert.equal(bar.handleMouse(click(SEPARATOR_X)), undefined);
  assert.equal(bar.handleMouse(click(BETA_X))?.handled, true);
  assert.equal(bar.handleMouse(click(GAMMA_X))?.handled, true);

  assert.deepEqual(selected, ['alpha', 'beta', 'gamma']);
});

test('a hidden label leaves no click target behind', () => {
  const bar = row();
  const selected: Id[] = [];
  bar.onSelect = (id) => selected.push(id);
  bar.setVisible(['alpha', 'gamma']);

  assert.deepEqual(renderLines(bar, 80), [' Alpha | Gamma']);
  assert.equal(bar.handleMouse(click(SEPARATOR_X)), undefined);
  assert.equal(bar.handleMouse(click(BETA_X))?.handled, true);
  assert.equal(bar.handleMouse(click(GAMMA_X)), undefined);

  assert.deepEqual(selected, ['gamma']);
});

test('non-click mouse events are ignored', () => {
  const bar = row();
  let selected = 0;
  bar.onSelect = () => (selected += 1);

  assert.equal(bar.handleMouse({ ...click(ALPHA_X), type: 'press' }), undefined);
  assert.equal(bar.handleMouse({ ...click(ALPHA_X), type: 'wheel', wheelDelta: 1 }), undefined);
  assert.equal(selected, 0);
});

test('every label fits the width and truncates with an ellipsis', () => {
  for (const width of [1, 5, 12, 20, 40, 80]) {
    const [line = ''] = row().render(width);
    assert.ok(visibleWidth(line) <= width, `width ${width}: "${line}"`);
  }

  assert.equal(stripAnsi(row().render(5)[0] ?? ''), ' Alp…');
  assert.equal(stripAnsi(row().render(12)[0] ?? ''), ' Alpha | Be…');
  assert.deepEqual(row().render(0), ['']);
});

test('an id can differ from its label', () => {
  const bar = new TabRow({
    items: [
      { id: 'a', text: 'First' },
      { id: 'b', text: 'Second' },
    ],
    active: 'b',
  });
  const selected: string[] = [];
  bar.onSelect = (id) => selected.push(id);

  assert.ok(bar.render(20)[0]?.includes(selectedRow(accent('Second'))));
  bar.handleMouse(click(1));

  assert.deepEqual(selected, ['a']);
});
