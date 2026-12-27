import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildFeed } from '../src/buildFeed.ts';

const clips = [
  { clipId: 'old', publishedAt: 1 },
  { clipId: 'middle', publishedAt: 2 },
  { clipId: 'new', publishedAt: 3 },
];

test('shows the newest clips first and leaves out muted ones', () => {
  const feed = buildFeed({ clips, mutedClipIds: new Set(['middle']), limit: 5 });

  assert.deepEqual(feed.map((clip) => clip.clipId), ['new', 'old']);
});
