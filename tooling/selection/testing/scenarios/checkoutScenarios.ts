import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { constants } from "node:fs";
import {
  access,
  appendFile,
  chmod,
  open,
  readdir,
  rm,
  utimes,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";

import { checkFreshness } from "../../index.ts";
import {
  isolatedEnvironment,
  readControl,
  runControl,
  takeSnapshot,
} from "../disposableFolder.ts";
import { type History, writeInside } from "../history/createHistory.ts";
import {
  committedBranch,
  type Scenario,
  select,
  selectChangeIn,
} from "./Scenario.ts";

interface ConfiguredProgram {
  readonly name: string;
  /** Sets the program up. It leaves a marker whenever it runs. */
  readonly configure: (input: {
    readonly history: History;
    readonly program: string;
  }) => Promise<void>;
}

const programs: readonly ConfiguredProgram[] = [
  {
    name: "a clean filter",
    configure: async ({ history, program }) => {
      history.git("config", "filter.mark.clean", program);
      await writeAttributes(history, "filter=mark");
    },
  },
  {
    name: "a clean filter with an empty name",
    configure: async ({ history, program }) => {
      await appendFile(
        join(history.gitFolder, "config"),
        `[filter ""]\n\tclean = ${program}\n`,
      );
      await writeAttributes(history, "filter=");
    },
  },
  {
    name: "a filter process",
    configure: async ({ history, program }) => {
      history.git("config", "filter.mark.process", program);
      await writeAttributes(history, "filter=mark");
    },
  },
  {
    name: "a file monitor",
    configure: async ({ history, program }) => {
      history.git("config", "core.fsmonitor", program);
    },
  },
  {
    name: "a hook on index changes",
    configure: async ({ history, program }) => {
      await writeInside(
        history.gitFolder,
        "hooks/post-index-change",
        `#!/bin/sh\nexec ${program}\n`,
      );
      await chmod(join(history.gitFolder, "hooks/post-index-change"), 0o755);
    },
  },
  {
    name: "a text converter",
    configure: async ({ history, program }) => {
      history.git("config", "diff.mark.textconv", program);
      await writeAttributes(history, "diff=mark");
    },
  },
  {
    name: "an external diff program",
    configure: async ({ history, program }) => {
      history.git("config", "diff.external", program);
    },
  },
];

const programScenarios = programs.map(
  ({ name, configure }): Scenario => ({
    name: `${name} never runs, and no file changes`,
    run: async (history) => {
      const marker = join(history.outside, "program-ran");
      const program = join(history.outside, "program");
      await writeFile(program, `#!/bin/sh\necho ran >> '${marker}'\ncat\n`);
      await chmod(program, 0o755);
      await addLocalWork(history);
      await configure({ history, program });
      await rm(marker, { force: true });

      await assertLeavesUnchanged(history);
      await assert.rejects(access(marker));

      // Control: a plain diff of the same checkout runs the program.
      readControl({ folder: history.folder, parameters: ["diff"] });
      await access(marker);
    },
  }),
);

const specialFiles = [
  {
    path: ".gitattributes",
    setting: undefined,
    control: ["check-attr", "--all", "README.md"],
  },
  {
    path: ".gitignore",
    setting: undefined,
    control: ["ls-files", "--others", "--exclude-standard"],
  },
  {
    path: "excludes",
    setting: "core.excludesFile",
    control: ["ls-files", "--others", "--exclude-standard"],
  },
  {
    path: "attributes",
    setting: "core.attributesFile",
    control: ["check-attr", "--all", "README.md"],
  },
] as const;

export const checkoutScenarios: readonly Scenario[] = [
  ...programScenarios,
  {
    name: "a split index keeps its times",
    run: async (history) => {
      await addLocalWork(history);
      history.git("update-index", "--split-index");
      const shared = (await readdir(history.gitFolder)).find((name) =>
        name.startsWith("sharedindex."),
      );
      assert.ok(shared);
      const old = new Date(Date.now() - 20_000);
      await utimes(join(history.gitFolder, shared), old, old);

      const before = await assertLeavesUnchanged(history);

      // Control: a plain listing renews the time of the shared file.
      readControl({ folder: history.folder, parameters: ["ls-files"] });
      const after = await takeSnapshot(history.folder);
      assert.notEqual(
        after.get(`.git/${shared}`),
        before.get(`.git/${shared}`),
      );
    },
  },
  {
    name: "pipes in place of ordinary files never hold up a selection",
    run: async (history) => {
      history.checkOutFiles("pinned");
      for (const { path, setting, control } of specialFiles) {
        const pipe = join(
          setting === undefined ? history.folder : history.outside,
          path,
        );
        execFileSync("mkfifo", [pipe]);
        if (setting !== undefined) {
          history.git("config", setting, pipe);
        }

        await selectChangeIn(history, committedBranch);
        const { kind } = runControl({
          folder: history.folder,
          parameters: control,
          timeLimit: 500,
        });

        // Control: a plain command waits for the pipe until it is stopped.
        assert.equal(kind, "stopped", path);
        await rm(pipe);
      }
    },
  },
  {
    name: "a Git command that waits is stopped, and leaves no process",
    run: async (history) => {
      const pipe = join(history.gitFolder, "shallow");
      execFileSync("mkfifo", [pipe]);
      const repository = history.open({ timeLimit: 400 });

      const started = performance.now();
      await assert.rejects(repository.hasFullHistory(), /could not read/);

      assert.ok(performance.now() - started < 10_000);
      assert.equal(await hasReader(pipe), false);

      // Control: the same check sees a plain Git command that waits.
      const waiting = spawn("git", ["rev-parse", "--is-shallow-repository"], {
        cwd: history.folder,
        env: isolatedEnvironment,
        stdio: "ignore",
      });
      const isSeen = await waitForReader(pipe);
      waiting.kill("SIGKILL");
      assert.equal(isSeen, true);
    },
  },
  {
    name: "a range is never held up by local work, a checked-out branch is once",
    run: async (history) => {
      await addLocalWork(history);
      const { ids } = history;
      const localWork = {
        staged: ["README.md"],
        unstaged: ["src/feed.sql"],
        untracked: ["notes.txt"],
      };

      const range = await selectChangeIn(history, {
        kind: "range",
        base: ids.first,
        head: "pinned-clips",
      });
      const unobserved = await select(history, { kind: "branch" });
      const observed = await select(history, {
        kind: "branch",
        observedLocalWork: localWork,
      });
      const limited = await selectChangeIn(history, {
        ...committedBranch,
        observedLocalWork: localWork,
      });

      assert.deepEqual(range.excludedLocalWork, { kind: "not-inspected" });
      assert.deepEqual(unobserved, {
        kind: "clarification",
        reason: "unobserved-local-work",
      });
      assert.deepEqual(observed, {
        kind: "clarification",
        reason: "local-work",
        localWork,
      });
      assert.deepEqual(limited.excludedLocalWork, {
        kind: "observed",
        localWork,
      });
    },
  },
];

/** Stages one edit, leaves one unstaged with a new time, and adds a file. */
async function addLocalWork(history: History): Promise<void> {
  const { folder } = history;
  history.checkOutFiles("pinned");
  await writeInside(folder, "README.md", "# Clip feed, edited\n");
  history.git("add", "README.md");
  await writeInside(folder, "src/feed.sql", "select 1;\n");
  await writeInside(folder, "notes.txt", "Not tracked.\n");
  const old = new Date(Date.now() - 60_000);
  await utimes(join(folder, "docs/latest.md"), old, old).catch(() => {});
}

function writeAttributes(history: History, attribute: string): Promise<void> {
  return writeInside(
    history.folder,
    ".gitattributes",
    `*.sql ${attribute}\n*.md ${attribute}\n`,
  );
}

/** Selects both kinds of request and checks one again, between snapshots. */
async function assertLeavesUnchanged(
  history: History,
): Promise<ReadonlyMap<string, string>> {
  const before = await takeSnapshot(history.folder);
  await selectChangeIn(history, {
    kind: "range",
    base: history.ids.first,
    head: history.ids.pinned,
  });
  const change = await selectChangeIn(history, committedBranch);
  assert.deepEqual(
    await checkFreshness({ change, repository: history.repository }),
    { kind: "current" },
  );
  assert.deepEqual(await takeSnapshot(history.folder), before);

  return before;
}

/** A pipe can be opened for writing without waiting only while it is read. */
async function hasReader(pipe: string): Promise<boolean> {
  try {
    const file = await open(pipe, constants.O_WRONLY | constants.O_NONBLOCK);
    await file.close();

    return true;
  } catch {
    return false;
  }
}

async function waitForReader(pipe: string): Promise<boolean> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (await hasReader(pipe)) {
      return true;
    }
    await wait(50);
  }

  return false;
}
