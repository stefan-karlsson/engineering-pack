import { createHash } from 'node:crypto';
import type { TextFile } from './safeFiles.ts';

/** The digest of one text, as it is written in every contract. */
function toDigest(text: string) {
  return `sha256:${createHash('sha256').update(text).digest('hex')}`;
}

/** Covers the path, the content and the executable bit of every file. */
function toFolderDigest(files: readonly TextFile[]) {
  const parts = files
    .map(({ path, text, isExecutable }) => [path, isExecutable, toDigest(text)])
    .toSorted(([left], [right]) => (String(left) < String(right) ? -1 : 1));

  return toDigest(JSON.stringify(parts));
}

export { toDigest, toFolderDigest };
