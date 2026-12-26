import { byNewest, type Clip, isRecent } from "./Clip.ts";
import { findPinnedClips } from "./findPinnedClips.ts";

export function listFeedClips(clips: readonly Clip[], now: Date) {
  const pinned = findPinnedClips(clips);
  const others = clips.filter(
    (clip) => !clip.isPinned && !clip.isMuted && isRecent(clip, now),
  );

  return [...pinned, ...others.toSorted(byNewest)];
}
