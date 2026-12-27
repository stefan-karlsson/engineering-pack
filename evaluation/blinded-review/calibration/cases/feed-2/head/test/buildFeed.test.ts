import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildFeed } from '../src/buildFeed.ts';

const clips = [
  { clipId: 'old', publishedAt: 1, isPinned: true },
  { clipId: 'middle', publishedAt: 2, isPinned: false },
  { clipId: 'new', publishedAt: 3, isPinned: false },
];

test('shows pinned clips, then the newest, and leaves out muted ones', () => {
  const feed = buildFeed({ clips, mutedClipIds: new Set(['middle']), limit: 5 });

  assert.deepEqual(feed.map((clip) => clip.clipId), ['old', 'new']);
});
