/**
 * An invented history of an invented clip feed. It is plain data: file bytes,
 * parents, times and people that do not exist. `computeObjects.ts` turns it
 * into Git objects, always the same ones.
 *
 *   first -- split -- trunk -- main -- nextMain
 *     |        |              /
 *     |        |      side --'      (side starts at first)
 *     |        |
 *     |        `-- query -- pinned -- nextPinned
 *     |              |        `------ sameFiles
 *     |              `-- sibling
 *   otherFirst                      (shares nothing with the rest)
 *
 *   crissLeft merges pinned into main, crissRight merges main into pinned.
 *   pinned -- playerAdded -- playerMoved -- playerRemoved change a submodule.
 */
export interface FileDesign {
  /** `160000` is a submodule: a commit in another repository. */
  readonly mode: "100644" | "100755" | "120000" | "160000";
  /** The content. For a submodule, a made-up name for its commit. */
  readonly text: string;
}

export type Files = Readonly<Record<string, FileDesign>>;

export interface CommitDesign {
  readonly parents: readonly CommitName[];
  readonly files: Files;
}

export const person = "Robin Example <robin@example.invalid>";

/** Seconds since 1970. Each commit is one minute after the one before. */
export const firstCommitTime = 1_700_000_000;

/** Where the submodule sits. No repository for it exists. */
export const playerPath = "vendor/player";

/** A name with a space, a line break, quotes and a letter outside ASCII. */
export const oddPath = 'docs/a "clip"\nföre.md';

const firstFiles: Files = {
  "README.md": plain("# Clip feed\n"),
  "docs/old-ranking.md": plain("Newest clips come first.\n"),
  "src/feed.sql": plain("select id from clips order by created_at desc;\n"),
  "tools/refresh.sh": plain("#!/bin/sh\necho refresh\n"),
};

const splitFiles: Files = {
  ...firstFiles,
  "src/feed.sql": plain(
    "select id, title from clips order by created_at desc;\n",
  ),
};

const trunkFiles: Files = {
  ...splitFiles,
  "README.md": plain("# Clip feed\n\nShows the newest clips.\n"),
};

const sideFiles: Files = {
  ...firstFiles,
  "docs/ranking.md": plain("Ranking notes.\n"),
};

const mainFiles: Files = {
  ...trunkFiles,
  "docs/ranking.md": plain("Ranking notes.\n"),
};

const queryFiles: Files = {
  ...splitFiles,
  "src/pinned.sql": plain("select id from clips where is_pinned;\n"),
};

const { "docs/old-ranking.md": _deleted, ...keptFiles } = queryFiles;

/** Adds a link and an odd name, deletes a file and makes a script runnable. */
const pinnedFiles: Files = {
  ...keptFiles,
  "docs/latest.md": { mode: "120000", text: "../README.md" },
  [oddPath]: plain("Pinned clips stay on top.\n"),
  "tools/refresh.sh": { mode: "100755", text: "#!/bin/sh\necho refresh\n" },
};

const mergedFiles: Files = {
  ...pinnedFiles,
  "README.md": plain("# Clip feed\n\nShows the newest clips.\n"),
  "docs/ranking.md": plain("Ranking notes.\n"),
};

export const commitNames = [
  "first",
  "split",
  "trunk",
  "side",
  "main",
  "nextMain",
  "query",
  "pinned",
  "nextPinned",
  "sameFiles",
  "sibling",
  "otherFirst",
  "crissLeft",
  "crissRight",
  "playerAdded",
  "playerMoved",
  "playerRemoved",
] as const;

export type CommitName = (typeof commitNames)[number];

export const clipFeed: Readonly<Record<CommitName, CommitDesign>> = {
  first: { parents: [], files: firstFiles },
  split: { parents: ["first"], files: splitFiles },
  trunk: { parents: ["split"], files: trunkFiles },
  side: { parents: ["first"], files: sideFiles },
  main: { parents: ["trunk", "side"], files: mainFiles },
  nextMain: {
    parents: ["main"],
    files: { ...mainFiles, "docs/release.md": plain("Release notes.\n") },
  },
  query: { parents: ["split"], files: queryFiles },
  pinned: { parents: ["query"], files: pinnedFiles },
  nextPinned: {
    parents: ["pinned"],
    files: {
      ...pinnedFiles,
      "src/pinned.sql": plain("select id, title from clips where is_pinned;\n"),
    },
  },
  sameFiles: { parents: ["pinned"], files: pinnedFiles },
  sibling: {
    parents: ["query"],
    files: { ...queryFiles, "docs/sibling.md": plain("Another try.\n") },
  },
  otherFirst: {
    parents: [],
    files: { "README.md": plain("# Something else\n") },
  },
  crissLeft: { parents: ["main", "pinned"], files: mergedFiles },
  crissRight: { parents: ["pinned", "main"], files: mergedFiles },
  playerAdded: {
    parents: ["pinned"],
    files: {
      ...pinnedFiles,
      [playerPath]: { mode: "160000", text: "player 1" },
    },
  },
  playerMoved: {
    parents: ["playerAdded"],
    files: {
      ...pinnedFiles,
      [playerPath]: { mode: "160000", text: "player 2" },
    },
  },
  playerRemoved: { parents: ["playerMoved"], files: pinnedFiles },
};

function plain(text: string): FileDesign {
  return { mode: "100644", text };
}
