import assert from "node:assert/strict";
import { test } from "node:test";

import { setUpGit } from "../disposableFolder.ts";
import { commitNames } from "./clipFeed.ts";
import { computeObjects, objectFormats } from "./computeObjects.ts";
import { createHistory } from "./createHistory.ts";
import { expectedIds } from "./expectedIds.ts";

for (const format of objectFormats) {
  test(`${format}: the design gives the expected commit ids`, () => {
    assert.deepEqual(computeObjects(format, "commit").ids, expectedIds[format]);
  });

  test(`${format}: Git gives every object of the design the same id`, async () => {
    // The checks for a commit need its files, which the stand-ins share.
    await using history = await createHistory({ format, kind: "stand-in" });
    const { objects } = computeObjects(format, "commit");

    // Without `-w`, Git works out the id and checks the text, and stores nothing.
    const ids = objects.map(({ type, content }) =>
      setUpGit({
        folder: history.folder,
        parameters: ["hash-object", "-t", type, "--stdin"],
        input: content,
      }),
    );

    assert.deepEqual(
      ids,
      objects.map(({ id }) => id),
    );
    assert.equal(
      objects.filter(({ type }) => type === "commit").length,
      commitNames.length,
    );
  });

  test(`${format}: the simulated history is sound and holds no commit`, async () => {
    await using history = await createHistory({ format, kind: "stand-in" });

    const types = history
      .git("cat-file", "--batch-all-objects", "--batch-check=%(objecttype)")
      .split("\n");

    assert.deepEqual([...new Set(types)].sort(), ["blob", "tag", "tree"]);
    history.git("fsck", "--strict", ...Object.values(history.ids));
  });
}
