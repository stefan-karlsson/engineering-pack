import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { checkFreshness } from "../../index.ts";
import { readControl } from "../disposableFolder.ts";
import { type History, writeInside } from "../history/createHistory.ts";
import {
  committedBranch,
  findMeaning,
  type Scenario,
  select,
  selectChangeIn,
  toKinds,
} from "./Scenario.ts";

const reservedNames = [
  "FETCH_HEAD",
  "ORIG_HEAD",
  "MERGE_HEAD",
  "CHERRY_PICK_HEAD",
];

export const nameScenarios: readonly Scenario[] = [
  {
    name: "every way to write a commit gives that commit",
    run: async (history) => {
      const { ids } = history;
      await history.point("refs/tags/v1", "first");
      await history.addTag("v2", "split");
      await history.point("refs/heads/main", "main");
      const expected = {
        "pinned-clips": ids.pinned,
        "heads/pinned-clips": ids.pinned,
        "refs/heads/pinned-clips": ids.pinned,
        HEAD: ids.pinned,
        "@": ids.pinned,
        "HEAD~1": ids.query,
        "origin/main": ids.main,
        origin: ids.main,
        v1: ids.first,
        v2: ids.split,
        "v2~1": ids.first,
        "main~2": ids.split,
        "main^2": ids.side,
        "main^2~1": ids.first,
        "main^0": ids.main,
        [ids.query]: ids.query,
        [`${ids.query}~1`]: ids.split,
        [ids.query.toUpperCase()]: ids.query,
        [ids.query.slice(0, 12)]: ids.query,
        "main~9": "unknown-revision",
        "no-such-name": "unknown-revision",
        [history.trees.pinned]: "unknown-revision",
      };

      assert.deepEqual(await findMeanings(history, expected), expected);
    },
  },
  {
    name: "refs that are not branches or tags are refused",
    run: async (history) => {
      await history.point("refs/stash", "sibling");
      await history.point("refs/notes/commits", "sibling");

      assert.deepEqual(
        await findMeanings(history, { stash: "", "refs/notes/commits": "" }),
        {
          stash: "unknown-revision",
          "refs/notes/commits": "unknown-revision",
        },
      );

      history.git("symbolic-ref", "HEAD", "refs/stash");
      assert.equal(await findMeaning(history, "HEAD"), "unknown-revision");
    },
  },
  {
    name: "a branch never hides a name that Git moves on its own",
    run: async (history) => {
      const { ids } = history;
      for (const name of reservedNames) {
        await history.point(name, "sibling");
        await history.point(`refs/heads/${name}`, "query");
      }

      // Control: Git reads its own file, not the branch.
      assert.equal(
        readControl({
          folder: history.folder,
          parameters: ["rev-parse", "--verify", "ORIG_HEAD"],
        }).trim(),
        ids.sibling,
      );
      for (const name of reservedNames) {
        assert.equal(await findMeaning(history, name), "reserved-name");
        assert.equal(await findMeaning(history, `${name}~1`), "reserved-name");
        assert.equal(
          await findMeaning(history, `refs/heads/${name}`),
          ids.query,
        );
      }
    },
  },
  {
    name: "a file in .git with the name of a branch makes the name unclear",
    run: async (history) => {
      const { ids } = history;
      await history.point("release", "sibling");
      await history.point("refs/heads/release", "query");
      const unclear = await findMeaning(history, "release");
      const full = await findMeaning(history, "refs/heads/release");
      await history.point("release", "query");
      const same = await findMeaning(history, "release");

      assert.deepEqual(
        [unclear, full, same],
        ["several-matches", ids.query, ids.query],
      );
    },
  },
  {
    name: "a name shared by a branch, a tag or a short id needs an answer",
    run: async (history) => {
      const { ids } = history;
      const shortId = ids.first.slice(0, 7);
      await history.point("refs/heads/v1", "query");
      await history.point("refs/tags/v1", "first");
      await history.point(`refs/heads/${shortId}`, "query");
      const expected = {
        v1: "several-matches",
        "heads/v1": ids.query,
        "tags/v1": ids.first,
        [shortId]: "several-matches",
        [`refs/heads/${shortId}`]: ids.query,
        [ids.first]: ids.first,
      };

      assert.deepEqual(await findMeanings(history, expected), expected);
    },
  },
  {
    name: "only an id of full length skips the branches and tags",
    run: async (history) => {
      const { ids, format } = history;
      const lengths = [39, 40, 41, 63, 64];
      const names = lengths.map((length) => ids.first.slice(0, length));
      for (const name of new Set(names)) {
        await history.point(`refs/tags/${name}`, "query");
      }

      const meanings = await Promise.all(
        names.map((name) => findMeaning(history, name)),
      );

      const unclear = "several-matches";
      assert.deepEqual(
        meanings,
        format === "sha1"
          ? [unclear, ids.first, ids.first, ids.first, ids.first]
          : [unclear, unclear, unclear, unclear, ids.first],
      );
    },
  },
  {
    name: "a checked-out branch whose name is not text is refused",
    run: async (history) => {
      const { ids, folder, gitFolder } = history;
      const parameters = ["rev-parse", "HEAD"];
      // The last byte is a letter in Latin-1, and not text in UTF-8.
      const oddName = Buffer.from([...Buffer.from("refs/heads/caf"), 0xe9]);
      const oddRemote = Buffer.from([
        ...Buffer.from("refs/remotes/origin/caf"),
        0xe9,
      ]);
      const lines = [oddName, oddRemote].map((name) =>
        Buffer.concat([
          Buffer.from(`${ids.sibling} `),
          name,
          Buffer.from("\n"),
        ]),
      );
      await writeFile(join(gitFolder, "packed-refs"), Buffer.concat(lines));
      await writeFile(
        join(gitFolder, "HEAD"),
        Buffer.concat([Buffer.from("ref: "), oddName, Buffer.from("\n")]),
      );
      await history.point("refs/heads/caf\ufffd", "query");

      // Control: Git finds the branch by its bytes.
      assert.equal(readControl({ folder, parameters }).trim(), ids.sibling);
      await assert.rejects(
        select(history, committedBranch),
        /not valid UTF-8: "refs\/heads\/caf\\xe9"/,
      );
      // A name that is not text does not get in the way of the others.
      assert.equal(await findMeaning(history, "origin"), ids.main);
      assert.equal(await findMeaning(history, "caf\ufffd"), ids.query);
    },
  },
  {
    name: "a checked-out branch keeps a space at the end of its name",
    run: async (history) => {
      const { ids, folder, gitFolder } = history;
      // A no-break space. Git allows it, and trimming would cut it off.
      await history.point("refs/heads/pinned-clips\u00a0", "sibling");
      await writeInside(
        gitFolder,
        "HEAD",
        "ref: refs/heads/pinned-clips\u00a0\n",
      );

      // Control: Git finds the branch by its whole name.
      assert.equal(
        readControl({ folder, parameters: ["rev-parse", "HEAD"] }).trim(),
        ids.sibling,
      );
      const change = await selectChangeIn(history, committedBranch);
      assert.equal(change.comparison.head, ids.sibling);
      assert.deepEqual(
        await checkFreshness({ change, repository: history.repository }),
        { kind: "current" },
      );
      assert.equal(await findMeaning(history, "pinned-clips"), ids.pinned);
    },
  },
  {
    name: "a branch with an unusual but valid name is current until it moves",
    run: async (history) => {
      const { ids, folder, gitFolder, repository } = history;
      // Two line separators and two control characters outside ASCII.
      for (const character of ["\u2028", "\u2029", "\u0085", "\u009f"]) {
        const name = `${character}clips`;
        const head = `refs/heads/${name}`;
        const target = `refs/remotes/origin/${character}main`;
        await history.point(head, "pinned");
        await history.point(target, "main");
        await writeInside(gitFolder, "HEAD", `ref: ${head}\n`);
        await writeInside(
          gitFolder,
          "refs/remotes/origin/HEAD",
          `ref: ${target}\n`,
        );
        // Control: Git accepts both names.
        assert.equal(
          readControl({
            folder,
            parameters: ["rev-parse", "HEAD", "origin/HEAD"],
          }),
          `${ids.pinned}\n${ids.main}\n`,
        );

        const changes = [
          // Works out the head and the target from the two names.
          await selectChangeIn(history, committedBranch),
          await selectChangeIn(history, {
            kind: "range",
            base: `${head}~2`,
            head: "HEAD",
          }),
        ];
        const check = () =>
          Promise.all(
            changes.map(async (change) =>
              toKinds(await checkFreshness({ change, repository })),
            ),
          );
        const unmoved = await check();
        await history.point(target, "nextMain");
        const targetMoved = await check();
        await history.point(target, "main");
        await history.point(head, "nextPinned");
        const headMoved = await check();

        assert.deepEqual(
          changes.map(({ comparison }) => comparison),
          changes.map(() => ({ base: ids.split, head: ids.pinned })),
        );
        assert.deepEqual(
          { unmoved, targetMoved, headMoved },
          {
            unmoved: [["current"], ["current"]],
            targetMoved: [["moved"], ["current"]],
            headMoved: [["moved"], ["moved", "moved"]],
          },
        );
        assert.equal(await findMeaning(history, name), ids.nextPinned);
      }
    },
  },
  {
    name: "a replaced object does not change what is compared",
    run: async (history) => {
      const { ids, format } = history;
      await history.point(`refs/replace/${ids.pinned}`, "otherFirst");
      const before = ["diff-tree", "-r", ids.query, ids.pinned];

      // Control: a plain Git command compares the other files.
      const output = readControl({
        folder: history.folder,
        parameters: before,
      });
      const files = await history.repository.listChangedFiles({
        base: ids.query,
        head: ids.pinned,
      });

      assert.match(output, /README\.md/, format);
      assert.equal(
        files.some(({ path }) => path === "README.md"),
        false,
      );
    },
  },
  {
    name: "settings left behind by a hook do not point to another repository",
    run: async (history) => {
      const { ids } = history;
      // `disposableFolder.ts` sets GIT_DIR and GIT_INDEX_FILE to other places.
      assert.match(process.env.GIT_DIR ?? "", /nonexistent/);
      await writeInside(history.outside, "note", "");

      assert.equal(await findMeaning(history, "pinned-clips"), ids.pinned);
    },
  },
];

async function findMeanings(
  history: History,
  names: Readonly<Record<string, string>>,
): Promise<Readonly<Record<string, string>>> {
  const entries = await Promise.all(
    Object.keys(names).map(
      async (name) => [name, await findMeaning(history, name)] as const,
    ),
  );

  return Object.fromEntries(entries);
}
