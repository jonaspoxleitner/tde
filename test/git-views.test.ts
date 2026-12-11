import assert from 'node:assert/strict';
import test from 'node:test';

import { visibleWidth } from '@earendil-works/pi-tui';

import { accent, label, selectedRow } from '../src/theme.ts';
import { cycleGitView, GIT_VIEW_BAR_HEIGHT, GIT_VIEW_LABELS, GIT_VIEWS, type GitView } from '../src/ui/git-views.ts';
import { TabRow } from '../src/ui/tab-row.ts';
import { TabBar } from '../src/ui/tabs.ts';
import { renderLines } from './helpers/render.ts';

function gitRow(active: GitView = 'changes'): TabRow<GitView> {
  return new TabRow({ items: GIT_VIEW_LABELS, active });
}

test('the three sub-tabs are Changes, Branches, and Tags in that order', () => {
  assert.deepEqual(GIT_VIEWS, ['changes', 'branches', 'tags']);
  assert.deepEqual(
    GIT_VIEW_LABELS.map((item) => item.text),
    ['Changes', 'Branches', 'Tags'],
  );
  assert.equal(GIT_VIEW_BAR_HEIGHT, 1);
});

test('h and l cycle the sub-tabs and wrap in both directions', () => {
  assert.equal(cycleGitView('changes', 1), 'branches');
  assert.equal(cycleGitView('branches', 1), 'tags');
  assert.equal(cycleGitView('tags', 1), 'changes');

  assert.equal(cycleGitView('changes', -1), 'tags');
  assert.equal(cycleGitView('tags', -1), 'branches');
  assert.equal(cycleGitView('branches', -1), 'changes');
});

test('the row reads Changes | Branches | Tags from the same left edge as the top row', () => {
  const top = renderLines(new TabBar(), 80)[0] ?? '';
  const git = renderLines(gitRow(), 80)[0] ?? '';

  assert.equal(git, ' Changes | Branches | Tags');
  assert.equal(git.indexOf('Changes'), top.indexOf('Files'));
});

test('the active sub-tab is painted like an active top-level tab', () => {
  const row = gitRow('branches');
  const [line = ''] = row.render(80);

  assert.ok(line.includes(selectedRow(accent('Branches'))), line);
  assert.ok(line.includes(label('Changes')), line);
  assert.ok(line.includes(label('Tags')), line);

  row.setActive('tags');

  assert.ok(row.render(80)[0]?.includes(selectedRow(accent('Tags'))));
  assert.ok(row.render(80)[0]?.includes(label('Branches')));
});

test('the sub-tab row fits any width', () => {
  for (const width of [5, 10, 20, 40, 80, 120]) {
    const [line = ''] = gitRow().render(width);
    assert.ok(visibleWidth(line) <= width, `width ${width}: "${line}"`);
  }
});
