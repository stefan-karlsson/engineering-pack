Verdict: Changes requested

1. Major. `src/buildFeed.ts:14` picks the pinned clips from every clip. The muted
   check on line 16 runs on the other clips only. A viewer who muted a pinned clip
   still sees it. Remove muted clips before the split.
2. Major. `src/buildFeed.ts:19` applies the limit to each part. With a limit of 3,
   two pinned clips and three others, the feed holds five clips. Join the parts
   first, then cut.

Checks: ran `node --test`, which passed. No test covers a muted pinned clip.
