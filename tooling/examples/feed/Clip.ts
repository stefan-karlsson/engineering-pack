export interface Clip {
  readonly postedAt: Date;
  readonly isMuted: boolean;
  readonly isPinned: boolean;
}

const thirtyDays = 30 * 24 * 60 * 60 * 1000;

/** True until exactly 30 times 24 hours after the clip was posted. */
export function isRecent(clip: Clip, now: Date): boolean {
  return now.getTime() - clip.postedAt.getTime() <= thirtyDays;
}

export function byNewest(left: Clip, right: Clip): number {
  return right.postedAt.getTime() - left.postedAt.getTime();
}
