import assert from 'node:assert/strict';
import test from 'node:test';

import { formatBytes, imageMime, MAX_IMAGE_BYTES, toImageData } from '../src/images.ts';
import { BLUE_1X1_PNG, RED_1X1_PNG } from './helpers/images.ts';

const JPEG_1X1 = Buffer.from(
  '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oACAEBAAA/AKpA/9k=',
  'base64',
);

const GIF_1X1 = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

const WEBP_1X1 = Buffer.from('UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==', 'base64');

test('imageMime detects the supported formats by magic bytes', () => {
  assert.equal(imageMime(RED_1X1_PNG), 'image/png');
  assert.equal(imageMime(JPEG_1X1), 'image/jpeg');
  assert.equal(imageMime(GIF_1X1), 'image/gif');
  assert.equal(imageMime(WEBP_1X1), 'image/webp');
});

test('imageMime ignores text, svg and truncated headers', () => {
  assert.equal(imageMime(Buffer.from('plain text\n')), null);
  assert.equal(imageMime(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), null);
  assert.equal(imageMime(Buffer.from([0x89, 0x50, 0x4e, 0x47])), null);
  assert.equal(imageMime(Buffer.from('RIFF0000WAVE')), null);
  assert.equal(imageMime(Buffer.alloc(0)), null);
});

test('toImageData keeps the exact bytes and reads the pixel dimensions', () => {
  assert.deepEqual(toImageData(RED_1X1_PNG, 'image/png'), {
    base64: RED_1X1_PNG.toString('base64'),
    mimeType: 'image/png',
    widthPx: 1,
    heightPx: 1,
  });
  assert.notEqual(toImageData(BLUE_1X1_PNG, 'image/png')?.base64, RED_1X1_PNG.toString('base64'));
  assert.deepEqual(toImageData(GIF_1X1, 'image/gif'), {
    base64: GIF_1X1.toString('base64'),
    mimeType: 'image/gif',
    widthPx: 1,
    heightPx: 1,
  });
});

test('toImageData rejects a header without readable dimensions', () => {
  assert.equal(toImageData(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), 'image/png'), null);
});

test('formatBytes reports mebibytes with at most one decimal', () => {
  assert.equal(formatBytes(MAX_IMAGE_BYTES), '10 MiB');
  assert.equal(formatBytes(MAX_IMAGE_BYTES + (1 << 19)), '10.5 MiB');
  assert.equal(formatBytes(3 << 20), '3 MiB');
});
