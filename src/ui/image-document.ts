import { Image, type Component } from '@earendil-works/pi-tui';

import type { ImageData } from '../images.ts';
import { meta } from '../theme.ts';

type RenderedImage = { width: number; height: number; lines: readonly string[] };

export type ImageBlockOptions = {
  maxHeightCells?: number;
  filename?: string;
};

export function renderImageBlock(image: ImageData, width: number, options: ImageBlockOptions): readonly string[] {
  const component = new Image(
    image.base64,
    image.mimeType,
    { fallbackColor: meta },
    {
      maxWidthCells: Math.max(1, width),
      maxHeightCells: options.maxHeightCells,
      filename: options.filename,
    },
    { widthPx: image.widthPx, heightPx: image.heightPx },
  );

  return component.render(width);
}

export class ImageDocument implements Component {
  private readonly image: ImageData;
  private readonly viewportRows: () => number;
  private readonly currentPath: () => string | null;
  private rendered: RenderedImage | null = null;

  constructor(image: ImageData, viewportRows: () => number = () => 0, currentPath: () => string | null = () => null) {
    this.image = image;
    this.viewportRows = viewportRows;
    this.currentPath = currentPath;
  }

  invalidate(): void {
    this.rendered = null;
  }

  render(width: number): readonly string[] {
    const height = this.viewportRows();
    const rendered = this.rendered;
    if (rendered !== null && rendered.width === width && rendered.height === height) return rendered.lines;

    const lines = renderImageBlock(this.image, width, {
      maxHeightCells: height > 0 ? height : undefined,
      filename: this.currentPath() ?? undefined,
    });

    this.rendered = { width, height, lines };

    return lines;
  }
}
