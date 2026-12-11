import { Spacer, VStack, type Component, type StackEntry, type StackEntryOptions } from '@earendil-works/pi-tui';

export const SPACER_MIN_ROWS = 14;

export type LayoutSlot = {
  pane: Component;
  visible: NonNullable<StackEntryOptions['visible']>;
};

export type LayoutPanes = {
  tabBar: Component;
  header: Component;
  gitViews: LayoutSlot;
  tree: LayoutSlot;
  filePane: LayoutSlot;
  list: LayoutSlot;
  branchList: LayoutSlot;
  tagList: LayoutSlot;
  diff: LayoutSlot;
  log: LayoutSlot;
  scriptList: LayoutSlot;
  scriptRun: LayoutSlot;
  worktreeList: LayoutSlot;
  footer: Component;
};

// The chrome keeps its rows when a document is longer than the viewport, so the whole deficit comes out of the panes;
// without shrink: 0 the proportional shrink pass takes rows from the tab bar, sub-tab row, header, and footer and
// clips the hints.
export function createLayout(panes: LayoutPanes): VStack {
  return new VStack([
    { component: panes.tabBar, basis: 'auto', shrink: 0 },
    { component: panes.gitViews.pane, basis: 'auto', shrink: 0, visible: panes.gitViews.visible },
    { component: panes.header, basis: 'auto', shrink: 0 },
    slot(panes.tree),
    slot(panes.filePane),
    slot(panes.list),
    slot(panes.branchList),
    slot(panes.tagList),
    slot(panes.diff),
    slot(panes.log),
    slot(panes.scriptList),
    slot(panes.scriptRun),
    slot(panes.worktreeList),
    {
      component: new Spacer(1),
      basis: 'auto',
      shrink: 0,
      visible: (viewport) => viewport.height >= SPACER_MIN_ROWS,
    },
    { component: panes.footer, basis: 'auto', shrink: 0 },
  ]);
}

function slot({ pane, visible }: LayoutSlot): StackEntry {
  return { component: pane, grow: 1, minSize: 1, visible };
}
