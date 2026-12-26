import type { Clip } from "./Clip.ts";

type FindPinnedClips = (clips: readonly Clip[]) => readonly Clip[];

let pretended: FindPinnedClips | undefined;

/**
 * Stands in for the helper that the reviewer in the third example could not
 * read. A test says what it does with `pretendThatFindPinnedClips`.
 */
export function findPinnedClips(clips: readonly Clip[]): readonly Clip[] {
  if (pretended === undefined) {
    throw new Error("Say what findPinnedClips does first.");
  }

  return pretended(clips);
}

export function pretendThatFindPinnedClips(behaviour: FindPinnedClips): void {
  pretended = behaviour;
}
