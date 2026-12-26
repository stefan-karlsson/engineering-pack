import { byNewest, type Clip, isRecent } from "./Clip.ts";

export function listFeedClips(clips: readonly Clip[], now: Date) {
  return clips
    .filter((clip) => !clip.isMuted && isRecent(clip, now))
    .toSorted(byNewest);
}
