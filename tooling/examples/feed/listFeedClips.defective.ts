import { byNewest, type Clip, isRecent } from "./Clip.ts";

export function listFeedClips(clips: readonly Clip[], now: Date) {
  const recent = clips.filter((clip) => isRecent(clip, now));
  const pinned = recent.filter((clip) => clip.isPinned);
  const others = recent.filter((clip) => !clip.isPinned && !clip.isMuted);

  return [...pinned.toSorted(byNewest), ...others.toSorted(byNewest)];
}
