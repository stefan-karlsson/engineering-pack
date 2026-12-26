# Example reviews

Made-up reviews of changes to one feed. The first three show one verdict each. The fourth shows a required check. In the first three, the requester supplied the diff, the requirements and the facts below, and no base or head. The reviewer had nothing else.

**Agreed requirements**

- R1. Pinned clips come first. Within the pinned clips, and within the others, the newest clip comes first.
- R2. A muted clip never appears in the feed, pinned or not.
- R3. A clip that is not muted stays in the feed while it is pinned, whatever its age. When it is not pinned, it stays until 30 days after it was posted. A day is 24 hours. At exactly 30 days the clip is still shown, and after that it is gone.

**Supplied facts**

- `src/feed/Clip.ts` does not change. `isRecent(clip, now)` is true until exactly 30 days after the clip was posted. `byNewest` sorts the newest clip first.
- No clip is posted in the future, and no two clips are posted at the same moment.
- The project requires no check, except in the fourth example.

## Changes requested: a defect and an omission

The author wrote that all tests pass and gave no output.

```diff
--- a/src/feed/listFeedClips.ts
+++ b/src/feed/listFeedClips.ts
@@ -1,7 +1,9 @@
 import { byNewest, type Clip, isRecent } from "./Clip.ts";
 
 export function listFeedClips(clips: readonly Clip[], now: Date) {
-  return clips
-    .filter((clip) => !clip.isMuted && isRecent(clip, now))
-    .toSorted(byNewest);
+  const recent = clips.filter((clip) => isRecent(clip, now));
+  const pinned = recent.filter((clip) => clip.isPinned);
+  const others = recent.filter((clip) => !clip.isPinned && !clip.isMuted);
+
+  return [...pinned.toSorted(byNewest), ...others.toSorted(byNewest)];
 }
```

> **Verdict:** Changes requested
> **Reviewed:** the supplied diff of `src/feed/listFeedClips.ts` against R1 to R3
>
> ### Defects
>
> 1. **Major: a muted clip appears when it is pinned and recent** `src/feed/listFeedClips.ts:5`
>    Take a muted, pinned clip posted 1 day ago. It passes `isRecent` on line 4 and `isPinned` on line 5, and nothing on that path checks `isMuted`. It is shown among the pinned clips, which breaks R2. The old code left out every muted clip, so this is also a regression. Remove muted clips before splitting the list into pinned and other clips.
>
> ### Omissions
>
> 1. **Major: a pinned clip still disappears after 30 days** `src/feed/listFeedClips.ts:4`
>    R3 keeps a pinned clip whatever its age. Take a pinned clip that is not muted, posted 31 days ago. Line 4 removes it before line 5 looks for pinned clips, and nothing in the change adds it back. Apply `isRecent` only to clips that are not pinned.
>
> ### Questions
>
> None.
>
> ### Suggestions
>
> 1. Add tests for a recent clip that is muted and pinned, and for a visible pinned clip older than 30 days. They would catch both findings if they came back.
>
> ### Coverage
>
> - **Requirements:** R1 met for the clips that are shown. R2 not met. R3 not met for pinned clips, met for the others.
> - **Read:** the diff.
> - **Required checks:** none.
> - **Optional checks:** tests, claimed by the author as passing. No output was supplied, so this is not a result.
> - **Limitations:** relies on the supplied facts about `isRecent` and `byNewest`. The callers of `listFeedClips` were not supplied.

## No blocking findings: a concern that was disproved

```diff
--- a/src/feed/listFeedClips.ts
+++ b/src/feed/listFeedClips.ts
@@ -1,7 +1,11 @@
 import { byNewest, type Clip, isRecent } from "./Clip.ts";
 
 export function listFeedClips(clips: readonly Clip[], now: Date) {
-  return clips
-    .filter((clip) => !clip.isMuted && isRecent(clip, now))
-    .toSorted(byNewest);
+  const visible = clips.filter((clip) => !clip.isMuted);
+  const pinned = visible.filter((clip) => clip.isPinned);
+  const others = visible.filter(
+    (clip) => !clip.isPinned && isRecent(clip, now),
+  );
+
+  return [...pinned.toSorted(byNewest), ...others.toSorted(byNewest)];
 }
```

> **Verdict:** No blocking findings
> **Reviewed:** the supplied diff of `src/feed/listFeedClips.ts` against R1 to R3
>
> ### Defects
>
> None.
>
> ### Omissions
>
> None.
>
> ### Questions
>
> None.
>
> ### Suggestions
>
> None.
>
> ### Coverage
>
> - **Requirements:** R1, R2 and R3 met.
> - **Read:** the diff.
> - **Required checks:** none.
> - **Optional checks:** tests, no evidence. Skipped.
> - **Limitations:** relies on the supplied facts about `isRecent` and `byNewest`. The callers of `listFeedClips` were not supplied.

The reviewer suspected that a muted, pinned clip could appear, because line 5 checks only `isPinned`. Line 4 has already removed every muted clip, so the concern was dropped. The report does not mention it.

## Inconclusive: the deciding code is missing

The diff calls `findPinnedClips` from `src/feed/findPinnedClips.ts`. That file was not supplied, and nobody said what it does.

```diff
--- a/src/feed/listFeedClips.ts
+++ b/src/feed/listFeedClips.ts
@@ -1,7 +1,11 @@
 import { byNewest, type Clip, isRecent } from "./Clip.ts";
+import { findPinnedClips } from "./findPinnedClips.ts";
 
 export function listFeedClips(clips: readonly Clip[], now: Date) {
-  return clips
-    .filter((clip) => !clip.isMuted && isRecent(clip, now))
-    .toSorted(byNewest);
+  const pinned = findPinnedClips(clips);
+  const others = clips.filter(
+    (clip) => !clip.isPinned && !clip.isMuted && isRecent(clip, now),
+  );
+
+  return [...pinned, ...others.toSorted(byNewest)];
 }
```

> **Verdict:** Inconclusive
> **Reviewed:** the supplied diff of `src/feed/listFeedClips.ts` against R1 to R3
>
> ### Defects
>
> None.
>
> ### Omissions
>
> None.
>
> ### Questions
>
> 1. **Does `findPinnedClips` return every pinned clip that is not muted and nothing else, once each, newest first, and leave the list it was given unchanged?** `src/feed/listFeedClips.ts:5`
>    Its result goes straight into the feed. If the answer is yes, R1 to R3 are met. If not, the difference decides:
>    - A muted clip in the result breaks R2. A missing visible pin breaks R3. Another order breaks R1.
>    - A pinned clip returned twice is shown twice.
>    - A visible clip that is not pinned breaks R3 when it is older than 30 days. When it is newer, lines 6 to 8 add it again, so it is shown twice.
>    - Removing clips from the list matters only for recent, visible clips that are not pinned, because lines 6 to 8 would miss them.
>
>    The source of the function, or its documented contract, would settle this.
>
> ### Suggestions
>
> None.
>
> ### Coverage
>
> - **Requirements:** R1, R2 and R3 unknown. The filter on lines 6 to 8 leaves out pinned, muted and old clips as it should, given an unchanged list.
> - **Read:** the diff.
> - **Required checks:** none. The missing evidence is the behaviour of `findPinnedClips`.
> - **Optional checks:** tests, no evidence. Skipped.
> - **Limitations:** relies on the supplied facts about `isRecent` and `byNewest`. `src/feed/findPinnedClips.ts` and the callers of `listFeedClips` were not supplied.

## Inconclusive: a required check is not linked to the change

The diff is the one from the second example, so the code has no findings. Two facts are new:

- The project's rules say the feed tests must pass on the head commit. The requester says that the diff is the change at head `4f2c9ab`.
- The author pasted `feed tests: 12 passed` and nothing else.

The report differs from the second one in these parts:

> **Verdict:** Inconclusive
> **Reviewed:** the supplied diff of `src/feed/listFeedClips.ts` at head `4f2c9ab` against R1 to R3
>
> ### Questions
>
> 1. **Did the feed tests pass on `4f2c9ab`?**
>    The pasted output does not show which code was tested. If they passed, nothing blocks this change. If they failed, the project's gate is breached. To settle this, verify that the run tested `4f2c9ab` and read its complete result for the feed tests.
>
> ### Coverage
>
> - **Required checks:** feed tests. Source: supplied by the author. Link to this change: none. Result: 12 passed, on unknown code. Not settled.

With other evidence, the verdict would be:

| Evidence | Verdict |
| --- | --- |
| The reviewer opened the CI run for `4f2c9ab`, and all feed tests passed. | No blocking findings |
| That run failed a feed test. | Changes requested |
| That run stopped halfway, or skipped a feed test. | Inconclusive |
| That run passed, and an optional check was skipped. | No blocking findings |
| That run passed, and an optional check failed for an unknown reason. | Inconclusive |
| That run passed, and an optional check failed. The reviewer saw it fail in the same way on the base. | No blocking findings, with the failure and its proof under Coverage |
