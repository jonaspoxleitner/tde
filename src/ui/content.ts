import type { ImagePair } from '../image-diff.ts';
import type { ImageData } from '../images.ts';

export type PaneContent =
  { kind: 'text'; text: string } | { kind: 'image'; image: ImageData } | { kind: 'image-pair'; pair: ImagePair };

export function normalizeContent(content: string | PaneContent): PaneContent {
  if (typeof content === 'string') return { kind: 'text', text: content };

  return content;
}

export function textOf(content: PaneContent): string {
  if (content.kind === 'text') return content.text;

  return '';
}
