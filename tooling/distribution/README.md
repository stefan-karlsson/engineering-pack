# Distribute a reviewed version

Prepare the approved native files in a disposable checkout of the team
repository. Close both clients and keep one maintainer in the checkout while
applying, removing or recovering the pack. Review and commit those files and `engineering-pack.lock.json`
together. Each repository carries its own version. Developers pull the
files and open the trusted project in their existing client.
[First-use steps and measurement](first-use.md)

## Install or update the draft

1. Get the reviewed Engineering Pack source from the maintainer and the
   SHA-256 digest of `dist/provenance.json` from the pack review. No release
   download is available. You can use the maintainer's reviewed build or
   build the approved source and verify it against the reviewer-supplied pin.
2. In the clean Engineering Pack source checkout, use Git on PATH, Node 24
   or 26 and pnpm 11.29.0. Install dependencies even with a prebuilt pack.
   The distribution command runs from this source checkout and imports the
   installed packages. [Offline dependency install](../../CONTRIBUTING.md#check-a-draft-offline)

   ```sh
   pnpm install --frozen-lockfile --ignore-scripts
   ```

   If you need the build, run `pnpm build` after the install.
3. Before applying, inspect your target worktree and the client settings.
   [Ownership and destination checks](first-use.md#check-for-overlap)
   [Home overrides and ownership transfer](#transfer-ownership)
   Work from a clean, disposable team checkout. It needs a real `.git`
   directory or a valid `.git` pointer file. Choose a real checkout path
   with unlinked destinations. If this is an update, verify the existing
   files against their approved build and compare the worktree with its
   reviewed revision. Stop for edits, unknown ownership, links or recovery.
   For an installation from the inline-reader draft, use that draft's
   maintainer tooling to verify the old build and finish any pending recovery
   before applying the new build.
4. Set `TEAM_CHECKOUT` to the absolute root of that team checkout and
   `PACK_DIST` to the absolute directory containing the approved
   `provenance.json`. Set `APPROVED_SHA256` to its 64-character lowercase
   SHA-256 from the pack review. Run these commands from the prepared
   Engineering Pack checkout.

   ```sh
   node tooling/distribution/main.ts apply \
     --project "$TEAM_CHECKOUT" --approved "$PACK_DIST" --pin "$APPROVED_SHA256" &&
   node tooling/distribution/main.ts verify \
     --project "$TEAM_CHECKOUT" --approved "$PACK_DIST" --pin "$APPROVED_SHA256" &&
   git -C "$TEAM_CHECKOUT" status --short -- .claude .agents .codex engineering-pack.lock.json
   ```

5. Proceed only after verification passes and you have inspected the changes,
   including new files. Compare the record's source, version, provenance pin
   and file hashes with the approval. Invoke the skill only after those checks.
   Review the exact files and record before any team commit. Use a new pack
   version when the build changes.

The project receives the full skill and local reference for each client,
including the licence and notice. The Claude skill also receives
`scripts/read-commits.sh`. Its ownership record and provenance pin cover the
reader. Claude Code independent review stays
disabled. The contributor proof role stays with the contributor tooling.
The Codex launcher prints why independent review is unavailable and exits
with status 3. Run it with `sh .codex/review-change.sh` from the repository root.

Teammates use the committed native files directly. Run
`node tooling/distribution/main.ts status --project "$TEAM_CHECKOUT"` to
see what the local record owns. Verify with the intended pin when checking
against an approved build. An older version can have a matching local record
and still fail that check.

Use fresh sessions and the [client checks](first-use.md#check-what-the-client-loads)
after verification and inspection. Try the
[invented example](first-use.md#first-review-example) after confirming the
intended source and session permissions. After removal, check that neither
client offers the project skill. The maintainer commands check disk state.

## Transfer ownership

The tool checks the intended project paths, the same-name native skill,
command and role paths it knows about, and the ownership inventory in an APM
lock. Use the same `HOME`, `CLAUDE_CONFIG_DIR` and `CODEX_HOME` as the client
whose personal files you intend to check. Set each override to an absolute
path or unset it to use the default. Empty and relative values are refused,
because the client and maintainer command may start in different directories.
Destinations that overlap a resolved personal configuration path are refused,
including paths that do not exist yet. Before applying or transferring,
inspect enabled plugins and managed settings separately. The command cannot
resolve those sources for you.

If a personal or other native owner overlaps, have its owner move only the
reported definition out of discovery. Keep a copy that preserves local edits
and any files it references. Release APM-owned paths through APM before
adopting them. The check reads project-relative claims from version 4 locks
and accepts the empty version 2 lock APM 1.0.1 leaves after uninstalling its
last dependency. APM manifests without a lock, unsupported deployment
records and inconsistent claims stop the transfer. Resolve those in APM
before retrying. A maintainer can adopt existing project files that match the
approved build byte for byte by appending `--adopt` to the first command.
A differing file needs to be moved aside or incorporated into a newly reviewed
build. An update preserves the existing rwx bits on managed files and the project
record. A readable file can be replaced in a writable parent directory even
when the file itself is read-only. Clear special permission bits before retrying
an update that reports them. Settings and unrelated files stay in place.

### Hand off native files to APM

APM 1.0.1 can adopt byte-identical skill files while leaving
`engineering-pack.lock.json` in place. A later APM uninstall can remove those
files and leave the native record behind. The maintainer command cannot control
APM. Review and release native ownership before installing the same skill
through APM.

1. In a disposable checkout, with clients closed, verify the current native
   record against its approved build. If verification reports a missing file,
   an edit or another owner, stop and resolve it. Save local edits outside skill
   discovery before restoring reviewed bytes. Keep notes, settings and review
   records in place.
2. Review the intended APM deployment. Keep the approved Codex stop
   `.codex/review-change.sh` separately under repository ownership and confirm
   it exits 3. Keep the contributor Claude role out of the deployment. APM
   1.0.1 omitted the stop in the tested package. If the required block cannot
   be kept, stop the handover.
3. Move the verified skill files listed in the native record out of discovery,
   then retire `engineering-pack.lock.json`. Keep a rollback copy of the
   reviewed files and record. Save any extra notes from the two skill folders
   outside discovery as well. APM can skip a folder containing a local note
   and still report success. Leave settings, review records and other
   unrelated files in place. Review the release before enabling APM for
   these paths.
4. Install the reviewed APM package. Check its lock and all expected files
   in both skill folders against the approved bytes. Confirm the native record
   is absent and the retained stop still exits 3. If APM skips any required
   file, release the partial deployment through APM and resolve the conflict
   before retrying. Keep one owner for each skill path.

To roll back, release the paths using APM uninstall. Resolve any APM conflict
before writing the native files again. Reapply the prior approved native build
with `--adopt` for the separately kept, byte-identical launcher, then verify the
native record and both review blocks. Restore the saved extra notes only to
paths that the pack does not own.

## Remove the native pack

Use the approved build and pin for the installed version.

```sh
node tooling/distribution/main.ts remove \
  --project "$TEAM_CHECKOUT" --approved "$PACK_DIST" --pin "$APPROVED_SHA256"
node tooling/distribution/main.ts status --project "$TEAM_CHECKOUT"
```

The command removes the files in the reviewed ownership record and the record
itself. It leaves directories, extra files, settings and review records in
place. If it reports a missing or edited file, save any edit outside skill
discovery. Restore the exact reviewed file before trying again. An unowned copy
must be handled by its owner. Review the removal in Git before committing.

## Recover an interrupted operation

A draft can contain a mix of versions until recovery finishes. Leave both
clients closed. `status` and `verify` stop while
`engineering-pack.recovery.json` exists, even if the last file change already
finished. The record holds the prior bytes and rwx bits for the managed paths.
Keep it in the original checkout and out of Git. A copied record is refused even when the other
checkout has the same approved files. If the original checkout was moved or
replaced, save the record and reconcile the managed paths against the reviewed
Git state.

Use the same approved build and pin that started the operation, including for
rollback. Choose one command.

```sh
node tooling/distribution/main.ts retry \
  --project "$TEAM_CHECKOUT" --approved "$PACK_DIST" --pin "$APPROVED_SHA256"
node tooling/distribution/main.ts rollback \
  --project "$TEAM_CHECKOUT" --approved "$PACK_DIST" --pin "$APPROVED_SHA256"
```

- `retry` finishes the interrupted install, update or removal.
- `rollback` restores the prior managed bytes, rwx bits and pack ownership.
  Restored files take their filesystem owner, group and ACL from normal file
  creation. A clean first install rolls back to no pack. If you had adopted
  matching files, rollback returns them to their original unowned state.
  `status` then reports an unowned file because there is no ownership record
  to claim it. Review those files before adopting them again or moving them
  aside.
- If a file changed during recovery, copy the reported file out of discovery.
  Restore its bytes and permissions to either recorded version before trying
  again. Take the prior copy from the reviewed checkout or the recovery record.
  Take the intended copy from the approved build. A path absent from that
  version must be absent on disk too.
- If another owner appeared or permissions changed, resolve the reported
  ownership or permission problem and run the same recovery command again.

Run `status`, verify the intended approved version if installed, and check
both clients after restarting. To roll back a completed publication, review
a Git revert of the managed paths and ownership record. Save local edits
before restoring any files.

### Inspect a staging file after a stop

A stop before journal publication can leave staging bytes without a live
record. No managed path has changed at that point. A stop after a new file
is linked and before cleanup can leave its staging name linked to the live
file. The command refuses a live managed file or journal with multiple hard
links. Moving the staging name on the same filesystem leaves the two names
linked.

Keep the writer stopped. Identify the staging name by inspecting the affected
directory and confirming it has the same device and inode as the reported live
path. A name of the form `<target>.<uuid>.tmp` is a clue. If you cannot identify
the other name or who owns it, stop and resolve that with its owner.

On Linux, use `realpath -e` to check that the confirmed staging name and the
live file resolve to two distinct entries. Check that neither original path
traverses a symlink. If you need a saved copy, make it at a new path outside
skill discovery and confirm that `test "$copy" -ef "$live"` is false. Use the
two confirmed absolute paths to detach the staging name.

```sh
test "$candidate" != "$live" &&
  test -f "$candidate" && test -f "$live" &&
  test "$candidate" -ef "$live" &&
  unlink -- "$candidate"
stat -c '%h' -- "$live"
```

Continue only when the live file's link count is one. Preserve any unrelated
file, including a file with a similar name. If a staging file has no live
counterpart, inspect it separately and keep it when ownership is unclear.

Use one writer in the checkout. Checks can detect changes between individual
file operations. Storage failure or power loss can require the reviewed Git
copy.
