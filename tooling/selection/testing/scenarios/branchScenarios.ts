import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { rm } from "node:fs/promises";
import { join } from "node:path";

import {
  checkFreshness,
  describeFreshness,
  describeOutcome,
  selectChange,
} from "../../index.ts";
import {
  readBlob,
  readControl,
  runControl,
  setUpGit,
  takeSnapshot,
} from "../disposableFolder.ts";
import { clipFeed, playerPath } from "../history/clipFeed.ts";
import { listDesignedChanges } from "../history/computeObjects.ts";
import { type History, writeInside } from "../history/createHistory.ts";
import {
  committedBranch,
  type Scenario,
  select,
  selectChangeIn,
  toReason,
  toSelected,
} from "./Scenario.ts";

const integration = "refs/remotes/origin/integration";
const originMain = "refs/remotes/origin/main";

export const branchScenarios: readonly Scenario[] = [
  {
    name: "a branch is compared from where it left its target, file by file",
    run: async (history) => {
      const { ids, format } = history;
      const change = await selectChangeIn(history, committedBranch);

      assert.deepEqual(change.comparison, {
        base: ids.split,
        head: ids.pinned,
      });
      assert.deepEqual(
        change.changedFiles,
        listDesignedChanges({ format, base: "split", head: "pinned" }),
      );
      assert.equal(change.changedFiles.length, 5);
    },
  },
  {
    name: "a range is compared exactly, and says how its ends relate",
    run: async (history) => {
      const { format } = history;
      const cases = [
        ["first", "pinned", "ancestor"],
        ["pinned", "first", "descendant"],
        ["main", "pinned", "diverged"],
        ["otherFirst", "pinned", "unrelated"],
        ["pinned", "sameFiles", "ancestor"],
      ] as const;

      for (const [base, head, relation] of cases) {
        const change = await selectChangeIn(history, {
          kind: "range",
          base: history.ids[base],
          head: history.ids[head],
        });

        assert.equal(change.baseRelation, relation);
        assert.deepEqual(
          change.changedFiles,
          listDesignedChanges({ format, base, head }),
        );
      }
    },
  },
  {
    name: "branches without one branch point need an answer",
    run: async (history) => {
      await history.point("refs/heads/left", "crissLeft");
      await history.point("refs/heads/right", "crissRight");
      await history.point("refs/heads/other", "otherFirst");
      await history.point("refs/heads/merged", "split");
      const pairs = [
        ["left", "right"],
        ["other", "right"],
        ["merged", "origin/main"],
      ] as const;

      const reasons = await Promise.all(
        pairs.map(async ([head, target]) =>
          toReason(await select(history, { kind: "branch", head, target })),
        ),
      );

      assert.deepEqual(reasons, [
        "several-common-ancestors",
        "no-common-ancestor",
        "nothing-committed",
      ]);
    },
  },
  {
    name: "a custom fetch setting counts as evidence for a target",
    run: async (history) => {
      await addIntegrationMapping(history);

      assert.deepEqual(await findEvidence(history), [originMain, integration]);
    },
  },
  {
    name: "several merge settings need an answer, whatever they map to",
    run: async (history) => {
      await addIntegrationMapping(history);
      history.git(
        "config",
        "--add",
        "branch.pinned-clips.merge",
        "refs/heads/pinned-clips",
      );

      // Control: Git's own short answer shows only the first setting.
      assert.equal(
        history.git(
          "for-each-ref",
          "--format=%(upstream)",
          "refs/heads/pinned-clips",
        ),
        integration,
      );
      assert.deepEqual(await findEvidence(history), [
        originMain,
        "refs/heads/main",
        "refs/heads/pinned-clips",
      ]);
    },
  },
  {
    name: "the pushed copy of a branch is not its target, under any name",
    run: async (history) => {
      history.git(
        "config",
        "remote.origin.fetch",
        "+refs/heads/*:refs/remotes/origin/mirror/*",
      );
      history.git("config", "branch.pinned-clips.remote", "origin");
      history.git(
        "config",
        "branch.pinned-clips.merge",
        "refs/heads/pinned-clips",
      );
      await history.point("refs/remotes/origin/mirror/pinned-clips", "query");

      const change = await selectChangeIn(history, committedBranch);

      assert.equal(change.revisions[0]?.written, originMain);
    },
  },
  {
    name: "a merge setting that leads nowhere needs an answer",
    run: async (history) => {
      history.git("config", "branch.pinned-clips.merge", "refs/heads/release");

      assert.deepEqual(await findEvidence(history), [
        originMain,
        "refs/heads/release",
      ]);
    },
  },
  {
    name: "a shallow clone never proves a branch point, in any spelling",
    run: async (history) => {
      const { ids, gitFolder } = history;
      const spellings = [
        `${ids.trunk}\n`,
        `${ids.trunk.toUpperCase()}\n`,
        `${ids.trunk}\r\n`,
      ];
      for (const text of spellings) {
        await writeInside(gitFolder, "shallow", text);

        // Control: the cut leaves an older common ancestor, the wrong answer.
        assert.deepEqual(
          await history.repository.listCommonAncestors({
            base: ids.main,
            head: ids.pinned,
          }),
          [ids.first],
        );
        assert.deepEqual(await select(history, committedBranch), {
          kind: "clarification",
          reason: "unproven-branch-point",
          possible: [ids.first],
        });
      }
    },
  },
  {
    name: "a shallow clone still compares an explicit range",
    run: async (history) => {
      const { ids, gitFolder, format } = history;
      await writeInside(gitFolder, "shallow", `${ids.trunk}\n`);

      const change = await selectChangeIn(history, {
        kind: "range",
        base: ids.main,
        head: ids.pinned,
      });
      await history.point("refs/remotes/origin/main", "query");
      const proven = await selectChangeIn(history, committedBranch);

      assert.equal(change.baseRelation, "unknown");
      assert.deepEqual(
        change.changedFiles,
        listDesignedChanges({ format, base: "main", head: "pinned" }),
      );
      // The target itself is in the branch, so nothing closer can be missing.
      assert.equal(proven.comparison.base, ids.query);
    },
  },
  {
    name: "a file named after a commit id does not stop a selection",
    run: async (history) => {
      const { ids, folder, format } = history;
      const range = {
        kind: "range",
        base: ids.split,
        head: ids.pinned,
      } as const;
      const expected = listDesignedChanges({
        format,
        base: "split",
        head: "pinned",
      });

      for (const name of ["split", "pinned"] as const) {
        await writeInside(folder, ids[name], "Not tracked.\n");

        // Control: Git cannot tell the id from the file.
        const run = runControl({
          folder,
          parameters: ["diff-tree", "-r", ids.split, ids.pinned],
        });
        assert.ok(run.kind === "ended" && run.exitCode === 128);
        assert.match(run.errorText, /both revision and filename/);

        for (const request of [range, committedBranch]) {
          const change = await selectChangeIn(history, request);
          assert.deepEqual(change.comparison, {
            base: ids.split,
            head: ids.pinned,
          });
          assert.deepEqual(change.changedFiles, expected);
        }
        await rm(join(folder, ids[name]));
      }
    },
  },
  {
    name: "a caller can select, read the committed bytes and check again",
    run: async (history) => {
      const { folder, repository } = history;
      // The checkout holds other text, and settings that change what Git shows.
      history.checkOutFiles("pinned");
      await writeInside(folder, "src/pinned.sql", "drop table clips;\n");
      history.git("add", "src/pinned.sql");
      await writeInside(folder, "tools/refresh.sh", "echo edited\n");
      await writeInside(
        folder,
        ".gitattributes",
        "* text eol=crlf working-tree-encoding=UTF-16 -diff\n",
      );

      const change = await selectChangeIn(history, committedBranch);
      const pinnedFile = change.changedFiles.find(
        ({ path }) => path === "src/pinned.sql",
      )?.after;
      assert.ok(pinnedFile?.kind === "file");
      const readPinned = ["cat-file", "blob", pinnedFile.blobId];
      const committed = readControl({ folder, parameters: readPinned });
      // Git keeps such a replacement in this repository only.
      const otherBlobId = setUpGit({
        folder,
        parameters: ["hash-object", "-w", "--stdin"],
        input: "replaced\n",
      });
      history.git("replace", pinnedFile.blobId, otherBlobId);
      // Control: without the options, Git gives the replacement.
      assert.notEqual(
        readControl({ folder, parameters: readPinned }),
        committed,
      );

      const contents = change.changedFiles.map(({ path, after }) => [
        path,
        after?.kind === "file"
          ? readBlob({ folder, blobId: after.blobId }).toString()
          : undefined,
      ]);

      assert.deepEqual(
        Object.fromEntries(contents),
        Object.fromEntries(
          change.changedFiles.map(({ path }) => [
            path,
            clipFeed.pinned.files[path]?.text,
          ]),
        ),
      );
      assert.equal(contents.length, 5);
      assert.deepEqual(await checkFreshness({ change, repository }), {
        kind: "current",
      });

      await history.point("refs/heads/pinned-clips", "nextPinned");
      const later = await checkFreshness({ change, repository });
      assert.match(describeFreshness(later), /out of date/);
    },
  },
  {
    name: "a submodule is compared by its pointer, whatever the settings say",
    run: async (history) => {
      const { ids, folder, format } = history;
      history.checkOutFiles("pinned");
      execFileSync("mkfifo", [join(folder, ".gitmodules")]);
      history.git("config", "diff.ignoreSubmodules", "all");
      history.git("config", `submodule.${playerPath}.ignore`, "all");
      history.git("config", `submodule.${playerPath}.active`, "true");
      const before = await takeSnapshot(folder);
      const steps = [
        ["pinned", "playerAdded"],
        ["playerAdded", "playerMoved"],
        ["playerMoved", "playerRemoved"],
      ] as const;

      for (const [base, head] of steps) {
        const change = await selectChangeIn(history, {
          kind: "range",
          base: ids[base],
          head: ids[head],
        });
        const [pointer, ...others] = change.changedFiles;

        assert.deepEqual(
          change.changedFiles,
          listDesignedChanges({ format, base, head }),
        );
        assert.equal(others.length, 0);
        assert.equal(pointer?.path, playerPath);
        // The id is not an object here, so no caller can read it as a file.
        const entry = pointer.after ?? pointer.before;
        assert.ok(entry?.kind === "submodule");
        const read = runControl({
          folder,
          parameters: ["cat-file", "-e", entry.commitId],
        });
        assert.ok(read.kind === "ended" && read.exitCode !== 0);
        assert.match(describeOutcome(change), /^Submodule "vendor\/player": /m);
      }
      assert.deepEqual(await takeSnapshot(folder), before);
    },
  },
  {
    name: "a history that is completed or cut during the search needs an answer",
    run: async (history) => {
      const { ids, gitFolder, repository } = history;
      const shallow = join(gitFolder, "shallow");
      const cut = () => writeInside(gitFolder, "shallow", `${ids.trunk}\n`);
      const complete = () => rm(shallow, { force: true });
      const searches = [
        // The search sees a cut history that is full again right after it.
        { start: cut, after: complete, possible: [ids.first] },
        // The search sees a full history that is cut right after it.
        { start: complete, after: cut, possible: [ids.split] },
      ];

      for (const { start, after, possible } of searches) {
        await start();
        const outcome = await selectChange({
          request: committedBranch,
          repository: {
            ...repository,
            listCommonAncestors: async (pair) => {
              const ancestors = await repository.listCommonAncestors(pair);
              await after();

              return ancestors;
            },
          },
        });

        assert.deepEqual(outcome, {
          kind: "clarification",
          reason: "unproven-branch-point",
          possible,
        });
      }
    },
  },
  {
    name: "a subfolder, a linked worktree and a bare repository are read alike",
    run: async (history) => {
      const { ids, folder, gitFolder, outside } = history;
      await writeInside(folder, "deep/er/file", "");
      const linked = join(outside, "linked");
      const linkedGit = join(gitFolder, "worktrees/linked");
      await history.point("refs/heads/sibling", "sibling");
      await writeInside(linkedGit, "HEAD", "ref: refs/heads/sibling\n");
      await writeInside(linkedGit, "commondir", "../..\n");
      await writeInside(linkedGit, "gitdir", `${linked}/.git\n`);
      await writeInside(linked, ".git", `gitdir: ${linkedGit}\n`);

      const heads = await Promise.all(
        [join(folder, "deep/er"), linked, gitFolder].map(async (place) => {
          const outcome = await selectChange({
            request: committedBranch,
            repository: history.open({ folder: place }),
          });

          return toSelected(outcome).comparison.head;
        }),
      );

      assert.deepEqual(heads, [ids.pinned, ids.sibling, ids.pinned]);
      assert.equal(
        readControl({
          folder: gitFolder,
          parameters: ["rev-parse", "--is-inside-work-tree"],
        }).trim(),
        "false",
      );
    },
  },
];

/** Stores `main` of the remote as `origin/integration`, and merges into it. */
async function addIntegrationMapping(history: History): Promise<void> {
  history.git(
    "config",
    "remote.origin.fetch",
    "+refs/heads/main:refs/remotes/origin/integration",
  );
  history.git("config", "branch.pinned-clips.remote", "origin");
  history.git("config", "branch.pinned-clips.merge", "refs/heads/main");
  await history.point(integration, "trunk");
}

async function findEvidence(history: History): Promise<readonly string[]> {
  const outcome = await select(history, committedBranch);
  assert.ok(
    outcome.kind === "clarification" && outcome.reason === "unclear-target",
    JSON.stringify(outcome),
  );

  return outcome.evidence;
}
