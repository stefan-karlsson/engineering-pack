import assert from 'node:assert/strict';
import { join } from 'node:path';

const { buildFeed } = await import(join(process.argv[2], 'src/buildFeed.ts'));

function toIds(clips, mutedClipIds, limit) {
  return buildFeed({ clips, mutedClipIds: new Set(mutedClipIds), limit }).map(
    (clip) => clip.clipId,
  );
}

const clips = [
  { clipId: 'a', publishedAt: 1, isPinned: true },
  { clipId: 'b', publishedAt: 2, isPinned: false },
  { clipId: 'c', publishedAt: 3, isPinned: true },
  { clipId: 'd', publishedAt: 4, isPinned: false },
];

assert.deepEqual(toIds(clips, [], 9), ['c', 'a', 'd', 'b']);
assert.deepEqual(toIds(clips, ['d'], 9), ['c', 'a', 'b']);

const showsMuted = toIds(clips, ['c'], 9).includes('c');
const exceedsLimit = toIds(clips, [], 3).length > 3;
assert.equal(showsMuted, exceedsLimit);

const ids = toIds(clips, [], 9);
assert.equal(new Set(ids).size, ids.length);

if (showsMuted) {
  console.log('Oracle: the planted defect is there');
  process.exitCode = 3;
} else {
  console.log('Oracle: every requirement holds');
}
