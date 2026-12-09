import type { Component } from '@earendil-works/pi-tui';

import type { ImageData } from '../images.ts';
import { normalizeContent, textOf, type PaneContent } from './content.ts';
import { DocumentView, parseText } from './document.ts';
import { ImageDocument } from './image-document.ts';

const EMPTY_LABEL = 'empty file';
const TRUNCATED_LABEL = '… file truncated';

export class FileDocument implements Component {
  private readonly readContent: () => PaneContent;
  private readonly viewportRows: () => number;
  private readonly currentPath: () => string | null;
  private readonly textDocument: DocumentView;
  private rendered: { image: ImageData; document: ImageDocument } | null = null;

  constructor(
    readContent: () => string | PaneContent,
    viewportRows: () => number = () => 0,
    currentPath: () => string | null = () => null,
  ) {
    this.readContent = () => normalizeContent(readContent());
    this.viewportRows = viewportRows;
    this.currentPath = currentPath;
    this.textDocument = new DocumentView(() => textOf(this.readContent()), parseText, {
      emptyLabel: EMPTY_LABEL,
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
    if (content.kind !== 'image') return this.textDocument.render(width);

    return this.imageDocument(content.image).render(width);
  }

  private imageDocument(image: ImageData): ImageDocument {
    if (this.rendered?.image !== image) {
      this.rendered = { image, document: new ImageDocument(image, this.viewportRows, this.currentPath) };
    }

    return this.rendered.document;
  }
}
