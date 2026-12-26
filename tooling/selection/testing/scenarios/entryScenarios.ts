import assert from "node:assert/strict";

import type { CommitId } from "../../CommitId.ts";
import { type CommittedEntry, describeOutcome } from "../../index.ts";
import { readBlob, readControl } from "../disposableFolder.ts";
import type { History, RawEntry } from "../history/createHistory.ts";
import {
  type Scenario,
  select,
  selectChangeIn,
  toSelected,
} from "./Scenario.ts";

/** Names and content as Git stores them, which is not always text. */
export const entryScenarios: readonly Scenario[] = [
  {
    name: "file names that are not text are refused, in both directions",
    run: async (history) => {
      const blobId = await history.addBlob("select 1;\n");
      const empty = await history.addCommit([]);
      const odd = await history.addCommit([
        toFile(Buffer.from([...Buffer.from("name-"), 0x80]), blobId),
        toFile(Buffer.from([...Buffer.from("name-"), 0x81]), blobId),
      ]);

      // Control: Git tells the two names apart, and shows their bytes.
      assert.equal(
        readControl({
          folder: history.folder,
          parameters: ["diff-tree", "-r", "--name-only", empty, odd],
        }),
        '"name-\\200"\n"name-\\201"\n',
      );
      const answers = await Promise.all(
        [
          { base: empty, head: odd },
          { base: odd, head: empty },
        ].map((range) =>
          select(history, { kind: "range", ...range }).then(
            // Shows the paths that a careless reader would give.
            (outcome) => toSelected(outcome).changedFiles,
            ({ message }: Error) => message,
          ),
        ),
      );

      const refusal =
        'Git gave a name that is not valid UTF-8: "name-\\x80". It is refused, because different names could then look the same.';
      assert.deepEqual(answers, [refusal, refusal]);
    },
  },
  {
    name: "every file name that is text is kept exactly, in both directions",
    run: async (history) => {
      const blobId = await history.addBlob("select 1;\n");
      const names = [
        "name-\u00a0",
        "name-e\u0301",
        "name-\u00e9",
        // What a careless reader shows for bytes that are not text.
        "name-\ufffd",
        "\ufeffname",
      ].sort((one, other) =>
        Buffer.compare(Buffer.from(one), Buffer.from(other)),
      );
      const empty = await history.addCommit([]);
      const full = await history.addCommit(
        names.map((name) => toFile(Buffer.from(name), blobId)),
      );
      const file = { kind: "file", mode: "100644", blobId };

      const added = await selectRange(history, empty, full);
      const deleted = await selectRange(history, full, empty);

      assert.deepEqual(
        added.changedFiles,
        names.map((path) => ({ path, before: undefined, after: file })),
      );
      assert.deepEqual(
        deleted.changedFiles,
        names.map((path) => ({ path, before: file, after: undefined })),
      );
    },
  },
  {
    name: "content that is not text is selected, and read byte by byte",
    run: async (history) => {
      const content = Buffer.from([0, 0xff, 0xfe, 0x80, 0x0d, 0x0a, 0x0a]);
      const blobId = await history.addBlob(content);
      const { changedFiles } = await selectRange(
        history,
        await history.addCommit([]),
        await history.addCommit([toFile(Buffer.from("clip.bin"), blobId)]),
      );

      assert.deepEqual(changedFiles, [
        {
          path: "clip.bin",
          before: undefined,
          after: { kind: "file", mode: "100644", blobId },
        },
      ]);
      assert.deepEqual(readBlob({ folder: history.folder, blobId }), content);
    },
  },
  {
    name: "a submodule that was or becomes something else shows both sides",
    run: async (history) => {
      const { ids, trees } = history;
      const blobId = await history.addBlob("README.md");
      const commitId = ids.sibling;
      const submodule = {
        ...(await addPlayer(history, { mode: "160000", id: commitId })),
        entry: { kind: "submodule", commitId } satisfies CommittedEntry,
        text: `submodule commit ${commitId}`,
      };
      const others = [
        ["100644", `regular file ${blobId}`],
        ["100755", `executable file ${blobId}`],
        ["120000", `symbolic link ${blobId}`],
      ] as const;

      const shown = [];
      const expected = [];
      for (const [mode, text] of others) {
        const other = {
          ...(await addPlayer(history, { mode, id: blobId })),
          entry: { kind: "file", mode, blobId } satisfies CommittedEntry,
          text,
        };
        for (const [from, to] of [
          [submodule, other],
          [other, submodule],
        ] as const) {
          const change = await selectRange(history, from.id, to.id);

          assert.deepEqual(change.changedFiles, [
            { path: "player", before: from.entry, after: to.entry },
          ]);
          shown.push(findSubmoduleLine(describeOutcome(change)));
          expected.push(
            `Submodule "player": ${from.text} before, ${to.text} after.`,
          );
        }
      }
      assert.deepEqual(shown, expected);
      assert.equal(new Set(shown).size, 6);

      // Control: only a true addition or deletion has nothing on one side.
      const empty = await history.addCommit([]);
      const folder = await addPlayer(history, {
        mode: "40000",
        id: trees.otherFirst,
      });
      const lines = [];
      for (const [from, to] of [
        [empty, submodule.id],
        [submodule.id, empty],
        [folder.id, submodule.id],
        [submodule.id, folder.id],
      ] as const) {
        const change = await selectRange(history, from, to);
        lines.push(findSubmoduleLine(describeOutcome(change)));
      }
      assert.deepEqual(lines, [
        `Submodule "player": nothing before, ${submodule.text} after.`,
        `Submodule "player": ${submodule.text} before, nothing after.`,
        `Submodule "player": a folder before, ${submodule.text} after.`,
        `Submodule "player": ${submodule.text} before, a folder after.`,
      ]);
    },
  },
];

function toFile(name: Buffer, id: string): RawEntry {
  return { name, mode: "100644", id };
}

async function addPlayer(
  history: History,
  entry: { readonly mode: string; readonly id: string },
): Promise<{ readonly id: CommitId }> {
  const name = Buffer.from("player");

  return { id: await history.addCommit([{ name, ...entry }]) };
}

function selectRange(history: History, base: CommitId, head: CommitId) {
  return selectChangeIn(history, { kind: "range", base, head });
}

/** Leaves out the explanation, which is the same for every submodule. */
function findSubmoduleLine(text: string): string | undefined {
  return /^Submodule .* after\./m.exec(text)?.[0];
}
