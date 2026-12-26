import { byNewest, type Clip, isRecent } from "./Clip.ts";

export function listFeedClips(clips: readonly Clip[], now: Date) {
  const visible = clips.filter((clip) => !clip.isMuted);
  const pinned = visible.filter((clip) => clip.isPinned);
  const others = visible.filter(
    (clip) => !clip.isPinned && isRecent(clip, now),
  );

  return [...pinned.toSorted(byNewest), ...others.toSorted(byNewest)];
}
