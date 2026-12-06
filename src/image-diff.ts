import { indexHasChanges, readBlob, type StatusEntry } from './git.ts';
import { readFileContent } from './files.ts';
import { imageMime, MAX_IMAGE_BYTES, toImageData, type ImageData } from './images.ts';

export type ImagePair = {
  before: ImageData | null;
  after: ImageData | null;
  beforeLabel: string;
  afterLabel: string;
};

const NONE_LABEL = 'none';
const HEAD_LABEL = 'HEAD';
const INDEX_LABEL = 'index';
const WORKTREE_LABEL = 'worktree';

function imageFromBytes(bytes: Buffer | null): ImageData | null {
  if (bytes === null || bytes.length > MAX_IMAGE_BYTES) return null;

  const mime = imageMime(bytes);
  if (mime === null) return null;

  return toImageData(bytes, mime);
}

async function readWorktreeImage(root: string, relPath: string): Promise<ImageData | null> {
  try {
    const file = await readFileContent(root, relPath);

    return file.kind === 'image' ? file.image : null;
  } catch {
    return null;
  }
}

function asPair(
  before: ImageData | null,
  after: ImageData | null,
  beforeLabel: string,
  afterLabel: string,
): ImagePair | null {
  if (before === null && after === null) return null;

  return { before, after, beforeLabel, afterLabel };
}

export async function readImageDiff(cwd: string, root: string, entry: StatusEntry): Promise<ImagePair | null> {
  if (entry.untracked) {
    const after = await readWorktreeImage(root, entry.path);

    return asPair(null, after, NONE_LABEL, WORKTREE_LABEL);
  }

  if (indexHasChanges(entry)) {
    const before = imageFromBytes(await readBlob(cwd, `HEAD:${entry.orig ?? entry.path}`));
    const after = imageFromBytes(await readBlob(cwd, `:${entry.path}`));

    return asPair(before, after, HEAD_LABEL, INDEX_LABEL);
  }

  const before = imageFromBytes(await readBlob(cwd, `:${entry.path}`));
  const after = await readWorktreeImage(root, entry.path);

  return asPair(before, after, INDEX_LABEL, WORKTREE_LABEL);
}
