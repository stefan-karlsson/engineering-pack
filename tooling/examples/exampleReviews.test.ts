import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFile,
  glob,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { lexer } from "marked";
import { byNewest, type Clip } from "./feed/Clip.ts";
import { pretendThatFindPinnedClips } from "./feed/findPinnedClips.ts";
import { listFeedClips as listBefore } from "./feed/listFeedClips.before.ts";
import { listFeedClips as listClean } from "./feed/listFeedClips.clean.ts";
import { listFeedClips as listDefective } from "./feed/listFeedClips.defective.ts";
import { listFeedClips as listUndecided } from "./feed/listFeedClips.undecided.ts";

// These tests run only the code in ./feed. The text of the example reviews is
// compared with a diff of that code. It is never run or given to a program.

const now = new Date("2026-06-30T12:00:00Z");
const day = 24 * 60 * 60 * 1000;

const createClip = (days: number, ...marks: readonly string[]): Clip => ({
  postedAt: new Date(now.getTime() - days * day),
  isMuted: marks.includes("muted"),
  isPinned: marks.includes("pinned"),
});

const describeClip = (clip: Clip): string =>
  [
    `day ${(now.getTime() - clip.postedAt.getTime()) / day}`,
    ...(clip.isMuted ? ["muted"] : []),
    ...(clip.isPinned ? ["pinned"] : []),
  ].join(", ");

/** Every clip has its own age, because no two clips are posted together. */
const everyKindOfClip = [
  createClip(32),
  createClip(4, "pinned"),
  createClip(33, "muted", "pinned"),
  createClip(2),
  createClip(31, "pinned"),
  createClip(1, "muted", "pinned"),
  createClip(30),
  createClip(3, "muted"),
];

/** What requirements R1 to R3 in the example reviews ask for. */
const requiredFeed = ["day 4, pinned", "day 31, pinned", "day 2", "day 30"];

const showFeed = (
  list: (clips: readonly Clip[], now: Date) => readonly Clip[],
): readonly string[] =>
  list([...everyKindOfClip], now).map((clip) => describeClip(clip));

/** Lets Git write the diff between two files in ./feed. */
async function createDiff(before: string, after: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "example-diff-"));

  try {
    for (const [side, name] of Object.entries({ a: before, b: after })) {
      const folder = join(root, side, "src", "feed");
      await mkdir(folder, { recursive: true });
      await copyFile(
        join(import.meta.dirname, "feed", `listFeedClips.${name}.ts`),
        join(folder, "listFeedClips.ts"),
      );
    }

    // An empty settings file keeps the contributor's Git settings out.
    const settings = join(root, "settings");
    await writeFile(settings, "");

    const { stdout, stderr } = spawnSync(
      "git",
      [
        "diff",
        "--no-index",
        "--no-prefix",
        "--no-color",
        "--no-ext-diff",
        "--unified=3",
        "--diff-algorithm=myers",
        "a",
        "b",
      ],
      {
        cwd: root,
        encoding: "utf8",
        env: {
          ...process.env,
          GIT_CONFIG_GLOBAL: settings,
          GIT_CONFIG_NOSYSTEM: "1",
        },
      },
    );
    const start = stdout?.indexOf("--- ") ?? -1;
    assert.notEqual(start, -1, `Git made no diff. Is it installed? ${stderr}`);

    return stdout.slice(start).trimEnd();
  } finally {
    await rm(root, { recursive: true });
  }
}

async function readExampleReviews(): Promise<string> {
  const paths: string[] = [];

  // The skill may be renamed, so its folder name is not written here.
  for await (const path of glob("skills/*/references/example-reviews.md")) {
    paths.push(path);
  }

  const [path, ...others] = paths;
  assert.ok(path, "Keep the example reviews in example-reviews.md.");
  assert.deepEqual(others, []);

  return readFile(path, "utf8");
}

test("the example diffs are what Git gives for the code in these tests", async () => {
  const diffs = lexer(await readExampleReviews()).flatMap((token) =>
    token.type === "code" && token.lang === "diff" ? [token.text] : [],
  );

  assert.deepEqual(diffs, [
    await createDiff("before", "defective"),
    await createDiff("before", "clean"),
    await createDiff("before", "undecided"),
  ]);
});

test("the example reviews show every verdict", async () => {
  const reviews = await readExampleReviews();
  const verdicts = reviews.matchAll(/^> \*\*Verdict:\*\* (?<verdict>.*?) *$/gm);

  assert.deepEqual(
    [...verdicts].map((match) => match.groups?.verdict),
    [
      "Changes requested",
      "No blocking findings",
      "Inconclusive",
      "Inconclusive",
    ],
  );
});

test("before the change, the feed has no muted or old clips and no pinned order", () => {
  assert.deepEqual(showFeed(listBefore), ["day 2", "day 4, pinned", "day 30"]);
});

test("the first change shows a recent muted pin and leaves out an old pin", () => {
  assert.deepEqual(showFeed(listDefective), [
    "day 1, muted, pinned",
    "day 4, pinned",
    "day 2",
    "day 30",
  ]);
});

test("the second change gives the required feed", () => {
  assert.deepEqual(showFeed(listClean), requiredFeed);
});

test("the second change drops an ordinary clip just after 30 days", () => {
  const justOver = createClip(30 + 1 / day);

  assert.deepEqual(listClean([justOver], now), []);
});

type Helper = (clips: readonly Clip[]) => readonly Clip[];

const findVisiblePins: Helper = (clips) =>
  clips.filter((clip) => clip.isPinned && !clip.isMuted).toSorted(byNewest);

const findOrdinaryClips: Helper = (clips) =>
  clips.filter((clip) => !clip.isPinned && !clip.isMuted).toSorted(byNewest);

/** Finds the pins, and also removes clips from the list it was given. */
const removing =
  (shouldRemove: (clip: Clip) => boolean): Helper =>
  (clips) => {
    const pins = findVisiblePins(clips);
    const kept = clips.filter((clip) => !shouldRemove(clip));
    (clips as Clip[]).splice(0, clips.length, ...kept);

    return pins;
  };

const rightHelpers: Readonly<Record<string, Helper>> = {
  "gives the visible pins, newest first": findVisiblePins,
  "also removes the pins from the list": removing((clip) => clip.isPinned),
};

for (const [behaviour, helper] of Object.entries(rightHelpers)) {
  test(`the third change is right when the helper ${behaviour}`, () => {
    pretendThatFindPinnedClips(helper);

    assert.deepEqual(showFeed(listUndecided), requiredFeed);
  });
}

const wrongHelpers: Readonly<
  Record<string, { readonly helper: Helper; readonly feed: readonly string[] }>
> = {
  "keeps muted pins": {
    helper: (clips) => clips.filter((clip) => clip.isPinned).toSorted(byNewest),
    feed: [
      "day 1, muted, pinned",
      "day 4, pinned",
      "day 31, pinned",
      "day 33, muted, pinned",
      "day 2",
      "day 30",
    ],
  },
  "leaves out a visible pin": {
    helper: (clips) => findVisiblePins(clips).slice(1),
    feed: ["day 31, pinned", "day 2", "day 30"],
  },
  "gives the oldest first": {
    helper: (clips) => findVisiblePins(clips).toReversed(),
    feed: ["day 31, pinned", "day 4, pinned", "day 2", "day 30"],
  },
  "gives a pin twice": {
    helper: (clips) =>
      findVisiblePins(clips).flatMap((clip) =>
        describeClip(clip) === "day 4, pinned" ? [clip, clip] : [clip],
      ),
    feed: ["day 4, pinned", ...requiredFeed],
  },
  "adds a recent clip that is not pinned": {
    helper: (clips) => [
      ...findVisiblePins(clips),
      ...findOrdinaryClips(clips).slice(0, 1),
    ],
    feed: ["day 4, pinned", "day 31, pinned", "day 2", "day 2", "day 30"],
  },
  "adds an old clip that is not pinned": {
    helper: (clips) => [
      ...findVisiblePins(clips),
      ...findOrdinaryClips(clips).slice(-1),
    ],
    feed: ["day 4, pinned", "day 31, pinned", "day 32", "day 2", "day 30"],
  },
  "also removes a clip that is not pinned from the list": {
    helper: removing((clip) => describeClip(clip) === "day 2"),
    feed: ["day 4, pinned", "day 31, pinned", "day 30"],
  },
};

for (const [behaviour, { helper, feed }] of Object.entries(wrongHelpers)) {
  test(`the third change is wrong when the helper ${behaviour}`, () => {
    pretendThatFindPinnedClips(helper);

    assert.deepEqual(showFeed(listUndecided), feed);
    assert.notDeepEqual(feed, requiredFeed);
  });
}
