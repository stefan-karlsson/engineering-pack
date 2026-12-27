import assert from "node:assert/strict";
import {
  chmod,
  copyFile,
  mkdir,
  readFile,
  rename,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { createSource } from "../testing/createSource.ts";
import {
  completed,
  createFixture,
  readApproved,
  refused,
  stopped,
} from "./distributionFixture.ts";
import { managedPaths, recoveryPath } from "./recoveryRecord.ts";

const skill = ".claude/skills/review-change/SKILL.md";
const launcher = ".codex/review-change.sh";
const codexSkill = ".agents/skills/review-change/SKILL.md";
const journal = recoveryPath;
const readOnlyFile = 0o444;
const readOnlyDirectory = 0o555;
const isPrivileged = process.getuid?.() === 0;
const readOnlyParent = { skip: isPrivileged && "Needs an unprivileged user" };

test(
  "install adopts a read-only launcher without writing to its read-only directory",
  readOnlyParent,
  async () => {
    await using source = await createSource();
    const { project, previous, run } = await createFixture(source.outside);
    const target = join(project, launcher);
    await writeFile(target, await readApproved(previous, launcher));
    await chmod(target, readOnlyFile);

    await withReadOnlyDirectory(dirname(target), async () => {
      completed(run("apply", previous, undefined, true), /Prepared/u);
      assert.equal(await mode(target), readOnlyFile);
      completed(run("verify", previous), /Verified installed bytes/u);
    });
  },
);

test(
  "update replaces a readable 0444 skill and preserves its mode",
  readOnlyParent,
  async () => {
    await using source = await createSource();
    const { project, previous, next, run } = await createFixture(
      source.outside,
    );
    completed(run("apply", previous), /Prepared/u);
    const target = join(project, skill);
    await chmod(target, readOnlyFile);

    await withReadOnlyDirectory(join(project, ".codex"), async () => {
      completed(run("apply", next), /Prepared/u);
      assert.equal(
        await readFile(target, "utf8"),
        await readApproved(next, skill),
      );
      assert.equal(await mode(target), readOnlyFile);
      completed(run("verify", next), /Verified installed bytes/u);
      refused(run("verify", previous), /differs from the approved build/u);
    });
  },
);

test(
  "removal preflights every changed parent and removes a readable 0444 file",
  readOnlyParent,
  async () => {
    await using source = await createSource();
    const { project, previous, run } = await createFixture(source.outside);
    completed(run("apply", previous), /Prepared/u);
    const target = join(project, skill);
    await chmod(target, readOnlyFile);
    const before = await snapshot(project);

    await withReadOnlyDirectory(
      dirname(join(project, codexSkill)),
      async () => {
        refused(run("remove", previous), /Cannot change.*\.agents/u);
        assert.deepEqual(await snapshot(project), before);
      },
    );

    completed(run("remove", previous), /Removed/u);
    completed(run("status"), /Absent/u);
  },
);

test(
  "retry needs only pending writes and a writable journal parent",
  readOnlyParent,
  async () => {
    await using source = await createSource();
    const { project, previous, next, run } = await createFixture(
      source.outside,
    );
    completed(run("apply", previous), /Prepared/u);
    const target = join(project, codexSkill);
    await chmod(target, readOnlyFile);
    stopped(run("apply", next, skill));
    const pending = await snapshot(project);

    await withReadOnlyDirectory(project, async () => {
      refused(run("retry", next), /Cannot change engineering-pack.lock.json/u);
      assert.deepEqual(await snapshot(project), pending);
    });
    await withReadOnlyDirectory(join(project, ".codex"), async () => {
      completed(run("retry", next), /Retry complete/u);
      assert.equal(await mode(target), readOnlyFile);
    });
  },
);

test(
  "rollback checks the journal parent before rolling back and skips unchanged directories",
  readOnlyParent,
  async () => {
    await using source = await createSource();
    const { project, previous, next, run } = await createFixture(
      source.outside,
    );
    completed(run("apply", previous), /Prepared/u);
    const target = join(project, skill);
    await chmod(target, readOnlyFile);
    stopped(run("apply", next, skill));
    const pending = await snapshot(project);

    await withReadOnlyDirectory(project, async () => {
      refused(
        run("rollback", next),
        /Cannot change engineering-pack.recovery.json/u,
      );
      assert.deepEqual(await snapshot(project), pending);
    });
    await withReadOnlyDirectory(join(project, ".codex"), async () => {
      completed(run("rollback", next), /Rollback complete.*1\.2\.3/u);
      assert.equal(await mode(target), readOnlyFile);
      completed(run("verify", previous), /Verified installed bytes/u);
    });
  },
);

test("a stop before journal publication leaves managed paths untouched", async () => {
  await using source = await createSource();
  const { project, previous, run } = await createFixture(source.outside);
  const cut = run("apply", previous, journal, false, "before-link");
  const staged = stoppedStaging(cut);
  const bytes = await readFile(staged);

  completed(run("status"), /Absent/u);
  for (const path of managedPaths) {
    await assert.rejects(readFile(join(project, path)), { code: "ENOENT" });
  }
  await assert.rejects(readFile(join(project, journal)), { code: "ENOENT" });

  completed(run("apply", previous), /Prepared/u);
  assert.deepEqual(await readFile(staged), bytes);
  assert.equal((await stat(staged)).nlink, 1);
});

test("journal publication refuses a moved alias until the confirmed staging name is unlinked", async () => {
  await using source = await createSource();
  const { project, previous, run } = await createFixture(source.outside);
  const cut = run("apply", previous, journal, false, "after-link");
  const staged = stoppedStaging(cut);
  const live = join(project, journal);

  refused(run("status"), /Multiple hard links.*recovery.json/u);
  await detachKnownAlias(staged, live);
  refused(run("status"), /Recovery required/u);
  completed(
    run("rollback", previous),
    /Rollback complete.*No native ownership/u,
  );
  completed(run("status"), /Absent/u);
});

test("cleanup leaves an unrelated replacement at the staging name", async () => {
  await using source = await createSource();
  const { project, previous, run } = await createFixture(source.outside);
  const result = run("apply", previous, journal, false, "replace-staging");
  const staged = stagingName(result.stderr);

  refused(result, /Multiple hard links.*recovery.json/u);
  assert.equal(await readFile(staged, "utf8"), "An unrelated replacement.\n");
  assert.ok(
    (await snapshot(project)).slice(0, -1).every((entry) => entry === null),
  );

  await detachKnownAlias(`${staged}.original`, join(project, journal));
  completed(run("retry", previous), /Retry complete/u);
  assert.equal(await readFile(staged, "utf8"), "An unrelated replacement.\n");
});

test("a skill stage stopped before cleanup cannot become a second live copy", async () => {
  await using source = await createSource();
  const { project, previous, run } = await createFixture(source.outside);
  const cut = run("apply", previous, skill, false, "before-cleanup");
  const staged = stoppedStaging(cut);
  const live = join(project, skill);
  const unrelated = `${live}.unrelated.tmp`;
  await writeFile(unrelated, "Local notes.\n");

  refused(run("retry", previous), /Multiple hard links.*SKILL.md/u);
  await detachKnownAlias(staged, live);
  completed(run("retry", previous), /Retry complete/u);
  assert.equal((await stat(live)).nlink, 1);
  assert.equal(await readFile(unrelated, "utf8"), "Local notes.\n");
});

test("clean first-install rollback clears published files and refuses other versions", async () => {
  await using source = await createSource();
  const { previous, next, project, run } = await createFixture(source.outside);
  stopped(run("apply", previous, skill));
  assert.equal((await stat(join(project, skill))).nlink, 1);

  refused(run("rollback", next), /Recovery required/u);
  completed(
    run("rollback", previous),
    /Rollback complete.*No native ownership/u,
  );
  completed(run("status"), /Absent/u);
  refused(run("verify", previous), /differs from the approved build/u);
  assert.ok((await snapshot(project)).every((entry) => entry === null));
});

test("a copied recovery record cannot remove matching unowned work in another checkout", async () => {
  await using source = await createSource();
  const donor = await createFixture(source.outside);
  const otherRoot = join(source.outside, "other-team");
  await mkdir(otherRoot);
  const recipient = await createFixture(otherRoot);
  stopped(donor.run("apply", donor.previous, skill));

  const live = join(recipient.project, skill);
  const donorFile = join(donor.project, skill);
  await copyFile(donorFile, live);
  await chmod(live, await mode(donorFile));
  await copyFile(
    join(donor.project, journal),
    join(recipient.project, journal),
  );
  const before = await snapshot(recipient.project);

  refused(recipient.run("status"), /different checkout/u);
  refused(recipient.run("rollback", recipient.previous), /different checkout/u);
  refused(recipient.run("retry", recipient.previous), /different checkout/u);
  assert.deepEqual(await snapshot(recipient.project), before);

  completed(donor.run("rollback", donor.previous), /Rollback complete/u);
});

async function withReadOnlyDirectory(
  folder: string,
  operation: () => Promise<void>,
) {
  const previous = await mode(folder);
  await chmod(folder, readOnlyDirectory);
  try {
    await operation();
  } finally {
    await chmod(folder, previous);
  }
}

async function mode(path: string) {
  return (await stat(path)).mode & 0o777;
}

async function snapshot(project: string) {
  return Promise.all(
    [...managedPaths, journal].map(async (path) => {
      const target = join(project, path);
      try {
        return { bytes: await readFile(target), mode: await mode(target) };
      } catch (error) {
        if (
          error instanceof Error &&
          "code" in error &&
          error.code === "ENOENT"
        ) {
          return null;
        }
        throw error;
      }
    }),
  );
}

function stoppedStaging(result: Parameters<typeof stopped>[0]) {
  stopped(result);
  return stagingName(result.stderr);
}

function stagingName(stderr: string) {
  const [, path] = /^Staged name: (.+)$/mu.exec(stderr) ?? [];
  assert.ok(path);
  return path;
}

async function detachKnownAlias(staged: string, live: string) {
  const moved = `${staged}.moved`;
  await rename(staged, moved);
  const liveStat = await stat(live);
  const movedStat = await stat(moved);
  assert.equal(movedStat.dev, liveStat.dev);
  assert.equal(movedStat.ino, liveStat.ino);
  assert.equal(liveStat.nlink, 2);

  const saved = `${moved}.copy`;
  await copyFile(moved, saved);
  assert.notEqual((await stat(saved)).ino, liveStat.ino);
  await unlink(moved);
  assert.equal((await stat(live)).nlink, 1);
  assert.deepEqual(await readFile(saved), await readFile(live));
}
