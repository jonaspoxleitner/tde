import type { Component } from '@earendil-works/pi-tui';

import type { ImagePair } from '../image-diff.ts';
import { normalizeContent, textOf, type PaneContent } from './content.ts';
import { DocumentView, MAX_LINES, parseDiff } from './document.ts';
import { ImagePairDocument } from './image-pair-document.ts';
import { PathPane } from './pane.ts';

export const MAX_DIFF_LINES = MAX_LINES;

const NO_DIFF_LABEL = 'no diff';
const TRUNCATED_LABEL = '… diff truncated';
const LOADING_LABEL = 'loading diff…';

export class DiffDoc implements Component {
  private readonly readContent: () => PaneContent;
  private readonly viewportRows: () => number;
  private readonly textDocument: DocumentView;
  private rendered: { pair: ImagePair; document: ImagePairDocument } | null = null;

  constructor(readContent: () => string | PaneContent, viewportRows: () => number = () => 0) {
    this.readContent = () => normalizeContent(readContent());
    this.viewportRows = viewportRows;
    this.textDocument = new DocumentView(() => textOf(this.readContent()), parseDiff, {
      emptyLabel: NO_DIFF_LABEL,
      truncatedLabel: TRUNCATED_LABEL,
    });
  }

  invalidate(): void {
    this.textDocument.invalidate();
    this.rendered?.document.invalidate();
  }

  lineAt(row: number): number | null {
    if (this.readContent().kind !== 'text') return null;

    return this.textDocument.lineAt(row);
  }

  render(width: number): readonly string[] {
    const content = this.readContent();
    if (content.kind === 'image-pair') return this.pairDocument(content.pair).render(width);

    return this.textDocument.render(width);
  }

  private pairDocument(pair: ImagePair): ImagePairDocument {
    if (this.rendered?.pair !== pair) {
      this.rendered = { pair, document: new ImagePairDocument(pair, this.viewportRows) };
    }

    return this.rendered.document;
  }
}

export type DiffPaneOptions = {
  load: (path: string) => Promise<string | PaneContent>;
  onUpdate?: () => void;
};

export class DiffPane extends PathPane {
  constructor(options: DiffPaneOptions) {
    super({
      load: options.load,
      onUpdate: options.onUpdate,
      loadingLabel: LOADING_LABEL,
      createDocument: (content, viewportRows) => new DiffDoc(content, viewportRows),
    });
  }
}
