import assert from "node:assert/strict";
import { chmod, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { createSource } from "../testing/createSource.ts";
import {
  type ApprovedBuild,
  completed,
  createFixture,
  type Fixture,
  protectedFiles,
  readApproved,
  refused,
  stopped,
} from "./distributionFixture.ts";
import { managedPaths, recoveryPath } from "./recoveryRecord.ts";

const skill = ".claude/skills/review-change/SKILL.md";
const launcher = ".codex/review-change.sh";
const localEdit = "Local skill improvements.\n";
test("retries an interrupted install with no transfer and refuses premature verification", async () => {
  await using source = await createSource();
  const fixture = await createFixture(source.outside);
  const { run, project, previous } = fixture;

  stopped(run("apply", previous, skill));
  assert.equal(
    await readFile(join(project, skill), "utf8"),
    await readApproved(previous, skill),
  );
  refused(run("verify", previous), /Recovery required/u);
  refused(run("status"), /Previous recorded version: none/u);
  refused(run("apply", previous), /Recovery required/u);
  refused(run("retry", fixture.next), /Recovery required/u);
  const pending = join(project, recoveryPath);
  const saved = await readFile(pending);
  await writeFile(pending, "An edited recovery record.");
  refused(run("rollback", previous), /Invalid recovery record/u);
  await writeFile(pending, saved);

  completed(run("retry", previous), /Retry complete.*1\.2\.3/u);
  completed(run("verify", previous), /Verified installed bytes.*1\.2\.3/u);
  await assertInstalled(fixture, previous);
  await assertProtected(project);
});

test("rolls back interrupted first adoption and preserves the previously unowned copy", async () => {
  await using source = await createSource();
  const fixture = await createFixture(source.outside);
  const { run, project, previous } = fixture;
  const original = await readApproved(previous, skill);
  await writeFile(join(project, skill), original, { mode: 0o600 });

  stopped(run("apply", previous, launcher, true));
  completed(run("rollback", previous), /Rollback complete/u);

  assert.equal(await readFile(join(project, skill), "utf8"), original);
  assert.equal((await stat(join(project, skill))).mode & 0o777, 0o600);
  await assert.rejects(readFile(join(project, launcher)), { code: "ENOENT" });
  await assert.rejects(readFile(join(project, recoveryPath)), {
    code: "ENOENT",
  });
  refused(run("status"), /Unowned file/u);
  await assertProtected(project);
});

test("rejects edits and permission drift during recovery, then restores the last working version", async () => {
  await using source = await createSource();
  const fixture = await createFixture(source.outside);
  const { run, project, previous, next } = fixture;
  completed(run("apply", previous), /Prepared/u);
  await chmod(join(project, skill), 0o640);

  stopped(run("apply", next, skill));
  refused(run("verify", previous), /Recovery required/u);
  refused(run("verify", next), /Recovery required/u);
  refused(run("status"), /Previous recorded version: 1\.2\.3/u);
  const installed = join(project, skill);
  const changed = await readFile(installed);
  await writeFile(installed, localEdit);

  refused(run("rollback", next), /Save the change.*either recorded version/u);
  assert.equal(await readFile(installed, "utf8"), localEdit);
  await writeFile(installed, changed);
  await chmod(installed, 0o600);
  refused(run("retry", next), /File changed during recovery/u);

  await chmod(installed, 0o640);
  completed(run("rollback", next), /Rollback complete.*1\.2\.3/u);
  await assertInstalled(fixture, previous);
  assert.equal((await stat(installed)).mode & 0o777, 0o640);
  refused(run("verify", next), /differs from the approved build/u);
  completed(run("apply", next), /Prepared.*1\.2\.4/u);
  refused(run("verify", previous), /differs from the approved build/u);
  await assertInstalled(fixture, next);
  await assertProtected(project);
});

test("rolls back interrupted removal and retries a removal interrupted after the ownership record is gone", async () => {
  await using source = await createSource();
  const fixture = await createFixture(source.outside);
  const { run, project, previous } = fixture;
  completed(run("apply", previous), /Prepared/u);
  const before = await installedBytes(project);

  stopped(run("remove", previous, skill));
  refused(run("status"), /Recovery required for remove/u);
  await assert.rejects(readFile(join(project, skill)), { code: "ENOENT" });
  completed(run("rollback", previous), /Rollback complete.*1\.2\.3/u);
  assert.deepEqual(await installedBytes(project), before);

  stopped(run("remove", previous, "engineering-pack.lock.json"));
  refused(run("status"), /Recovery required for remove/u);
  completed(run("retry", previous), /Retry complete.*No native ownership/u);
  completed(run("remove", previous), /Already absent/u);
  completed(run("status"), /No native ownership record/u);
  await Promise.all(
    managedPaths.map(async (path) => {
      await assert.rejects(readFile(join(project, path)), { code: "ENOENT" });
    }),
  );
  await assertProtected(project);
});

test("refuses removal when the pin, file bytes or ownership disagree", async () => {
  await using source = await createSource();
  const { run, project, previous, next } = await createFixture(source.outside);
  completed(run("apply", previous), /Prepared/u);
  const installed = join(project, skill);

  refused(run("remove", next), /differs from the approved build/u);
  await chmod(installed, 0o4644);
  refused(run("apply", next), /Clear the special permission bits/u);
  await chmod(installed, 0o644);
  await writeFile(installed, localEdit);
  refused(run("remove", previous), /missing or edited/u);
  assert.equal(await readFile(installed, "utf8"), localEdit);

  await writeFile(installed, await readApproved(previous, skill));
  const owner = join(project, ".claude/agents/code-reviewer.md");
  await mkdir(dirname(owner), { recursive: true });
  await writeFile(owner, "A competing role.\n");
  refused(run("remove", previous), /competing owners/u);
  await assert.rejects(readFile(join(project, recoveryPath)), {
    code: "ENOENT",
  });
  await assertProtected(project);
});

async function assertInstalled(fixture: Fixture, build: ApprovedBuild) {
  completed(fixture.run("verify", build), /Verified installed bytes/u);
  const paths = managedPaths.filter((path) => !path.endsWith(".json"));
  const expected = await Promise.all(
    paths.map((path) => readApproved(build, path)),
  );
  const actual = await Promise.all(
    paths.map((path) => readFile(join(fixture.project, path), "utf8")),
  );
  assert.deepEqual(actual, expected);
}

async function assertProtected(project: string) {
  const actual = await Promise.all(
    protectedFiles.map((path) => readFile(join(project, path), "utf8")),
  );
  assert.deepEqual(actual, protectedFiles);
}

async function installedBytes(project: string) {
  return Promise.all(managedPaths.map((path) => readFile(join(project, path))));
}
