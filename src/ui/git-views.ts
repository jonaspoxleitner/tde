import { TAB_ROW_HEIGHT, type TabRowItem } from './tab-row.ts';

export type GitView = 'changes' | 'branches' | 'tags';

export const GIT_VIEW_BAR_HEIGHT = TAB_ROW_HEIGHT;

export const GIT_VIEW_LABELS: readonly TabRowItem<GitView>[] = [
  { id: 'changes', text: 'Changes' },
  { id: 'branches', text: 'Branches' },
  { id: 'tags', text: 'Tags' },
];

export const GIT_VIEWS: readonly GitView[] = GIT_VIEW_LABELS.map((item) => item.id);

export function cycleGitView(view: GitView, step: 1 | -1): GitView {
  const index = GIT_VIEWS.indexOf(view);
  if (index === -1) return view;

  return GIT_VIEWS.at((index + step + GIT_VIEWS.length) % GIT_VIEWS.length) ?? view;
}
