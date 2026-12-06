import { getImageDimensions } from '@earendil-works/pi-tui';

export type ImageMime = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp';

export type ImageData = {
  base64: string;
  mimeType: ImageMime;
  widthPx: number;
  heightPx: number;
};

export const MAX_IMAGE_BYTES = 10 << 20;

const MIB = 1 << 20;
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff]);
const GIF_MAGIC = 'GIF8';
const RIFF_MAGIC = 'RIFF';
const WEBP_MAGIC = 'WEBP';
const RIFF_LENGTH = 4;
const WEBP_OFFSET = 8;

function ascii(head: Buffer, start: number, length: number): string {
  return head.toString('latin1', start, start + length);
}

export function imageMime(head: Buffer): ImageMime | null {
  if (head.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC)) return 'image/png';
  if (head.subarray(0, JPEG_MAGIC.length).equals(JPEG_MAGIC)) return 'image/jpeg';
  if (ascii(head, 0, RIFF_LENGTH) === GIF_MAGIC) return 'image/gif';
  if (ascii(head, 0, RIFF_LENGTH) === RIFF_MAGIC && ascii(head, WEBP_OFFSET, RIFF_LENGTH) === WEBP_MAGIC) {
    return 'image/webp';
  }

  return null;
}

export function toImageData(bytes: Buffer, mime: ImageMime): ImageData | null {
  const base64 = bytes.toString('base64');
  const dimensions = getImageDimensions(base64, mime);
  if (dimensions === null) return null;

  return { base64, mimeType: mime, widthPx: dimensions.widthPx, heightPx: dimensions.heightPx };
}

export function formatBytes(bytes: number): string {
  const mib = (bytes / MIB).toFixed(1).replace(/\.0$/, '');

  return `${mib} MiB`;
}
