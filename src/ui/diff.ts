import { DocumentView, MAX_LINES, parseDiff } from './document.ts';
import { PathPane } from './pane.ts';

export const MAX_DIFF_LINES = MAX_LINES;

const NO_DIFF_LABEL = 'no diff';
const TRUNCATED_LABEL = '… diff truncated';
const LOADING_LABEL = 'loading diff…';

export class DiffDoc extends DocumentView {
  constructor(readText: () => string) {
    super(readText, parseDiff, { emptyLabel: NO_DIFF_LABEL, truncatedLabel: TRUNCATED_LABEL });
  }
}

export type DiffPaneOptions = {
  load: (path: string) => Promise<string>;
  onUpdate?: () => void;
};

export class DiffPane extends PathPane {
  constructor(options: DiffPaneOptions) {
    super({
      load: options.load,
      onUpdate: options.onUpdate,
      loadingLabel: LOADING_LABEL,
      createDocument: (readText) => new DiffDoc(readText),
    });
  }
}
