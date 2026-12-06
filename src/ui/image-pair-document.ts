import { truncateToWidth, visibleWidth, type Component } from '@earendil-works/pi-tui';

import type { ImagePair } from '../image-diff.ts';
import type { ImageData } from '../images.ts';
import { meta } from '../theme.ts';
import { renderImageBlock } from './image-document.ts';

export const MIN_PAIR_WIDTH = 24;

const ELLIPSIS = '…';
const COLUMN_GAP = 1;
const NO_IMAGE_LABEL = '(no image)';
const TOO_NARROW_LABEL = 'image diff (pane too narrow)';

type RenderedPair = { width: number; height: number; lines: readonly string[] };

export class ImagePairDocument implements Component {
  private readonly pair: ImagePair;
  private readonly viewportRows: () => number;
  private rendered: RenderedPair | null = null;

  constructor(pair: ImagePair, viewportRows: () => number = () => 0) {
    this.pair = pair;
    this.viewportRows = viewportRows;
  }

  invalidate(): void {
    this.rendered = null;
  }

  render(width: number): readonly string[] {
    const height = this.viewportRows();
    const rendered = this.rendered;
    if (rendered !== null && rendered.width === width && rendered.height === height) return rendered.lines;

    const lines = this.layout(width, height);
    this.rendered = { width, height, lines };

    return lines;
  }

  private layout(width: number, viewportRows: number): readonly string[] {
    if (width < MIN_PAIR_WIDTH) return [truncateToWidth(meta(TOO_NARROW_LABEL), width, ELLIPSIS)];

    const columnWidth = Math.max(1, Math.floor((width - COLUMN_GAP) / 2));
    const maxHeightCells = Math.max(0, viewportRows - 1);
    const before = this.column(this.pair.before, `before · ${this.pair.beforeLabel}`, columnWidth, maxHeightCells);
    const after = this.column(this.pair.after, `after · ${this.pair.afterLabel}`, columnWidth, maxHeightCells);
    const rows = Math.max(before.length, after.length);
    const gap = ' '.repeat(COLUMN_GAP);
    const lines: string[] = [];

    for (let row = 0; row < rows; row += 1) {
      lines.push(`${pad(before[row] ?? '', columnWidth)}${gap}${after[row] ?? ''}`);
    }

    return lines;
  }

  private column(image: ImageData | null, label: string, width: number, maxHeightCells: number): readonly string[] {
    const header = truncateToWidth(meta(label), width, ELLIPSIS);
    if (image === null) return [header, truncateToWidth(meta(NO_IMAGE_LABEL), width, ELLIPSIS)];

    return [header, ...renderImageBlock(image, width, { maxHeightCells })];
  }
}

function pad(line: string, width: number): string {
  return line + ' '.repeat(Math.max(0, width - visibleWidth(line)));
}
