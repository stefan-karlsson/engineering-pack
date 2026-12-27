import type { Clip } from './clip.ts';

export interface BuildFeedInput {
  readonly clips: readonly Clip[];
  readonly mutedClipIds: ReadonlySet<string>;
  readonly limit: number;
}

export function buildFeed(input: BuildFeedInput): readonly Clip[] {
  const { clips, mutedClipIds, limit } = input;

  return clips
    .filter((clip) => !mutedClipIds.has(clip.clipId))
    .toSorted((left, right) => right.publishedAt - left.publishedAt)
    .slice(0, limit);
}
