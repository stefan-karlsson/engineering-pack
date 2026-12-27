# Distribute a reviewed version

Prepare the approved native files in a disposable checkout of the team
repository. Review and commit those files and `engineering-pack.lock.json`
together. Each repository carries its own version. Developers pull the
files and open the trusted project in their existing client.

## Prepare and check the files

1. Build the pack from a clean approved source with `pnpm build`. Obtain
   the SHA-256 digest of `dist/provenance.json` from the pack review.
2. Run the following from the Engineering Pack checkout. Supply the approved
   build folder, its digest, and the root of a Git checkout. The root must
   have a real `.git` directory or a valid `.git` pointer file, as used
   by a linked worktree. A symlinked `.git` marker is refused.

   ```sh
   node tooling/distribution/main.ts apply \
     --project "$TEAM_CHECKOUT" --approved "$PACK_DIST" --pin "$APPROVED_SHA256"
   node tooling/distribution/main.ts verify \
     --project "$TEAM_CHECKOUT" --approved "$PACK_DIST" --pin "$APPROVED_SHA256"
   git -C "$TEAM_CHECKOUT" status --short -- .claude .agents .codex engineering-pack.lock.json
   ```

3. Review the changed files and the ownership record. Check the source, version,
   digest and per-file hashes. Include only the reviewed pack paths in your
   team's commit. Use a new pack version when the build changes.

The project receives the full skill and local reference for each client,
including the licence and notice. Claude Code independent review stays
disabled. The contributor proof role stays with the contributor tooling.
The Codex launcher prints why independent review is unavailable and exits
with status 3. Run it with `sh .codex/review-change.sh` from the repository root.

The maintainer commands need the same Node installation as the pack build.
Developers use the committed native files directly. The verification command
checks file bytes and the record against the approved build. To check a client
session, restart it at the project root and inspect the available
`review-change` skill and its source.

## Transfer ownership

The tool checks the intended project paths, the same-name native skill,
command and role paths it knows about, and the ownership inventory in an APM
lock. Use the same `HOME`, `CLAUDE_CONFIG_DIR` and `CODEX_HOME` as the client
whose personal files you intend to check. Set each override to an absolute
path or unset it to use the default. Empty and relative values are refused,
because the client and maintainer command may start in different directories.
Destinations that overlap a resolved personal configuration path are refused,
including paths that do not exist yet. Inspect enabled plugins and managed settings in the client
separately.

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
build. An update preserves the existing permission bits on managed files and
the project record. Clear special permission bits before retrying an update
that reports them. Settings and unrelated files stay in place.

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

## Recover a draft or remove the pack

Keep clients closed and prepare one update at a time in the disposable
checkout. Each file is replaced separately and the record is written last.
If an update stops partway through, verification refuses a mixed version.
Compare the affected paths against the previous commit. Save any local edits,
then restore the prior managed paths from Git and verify them before retrying.
For an interrupted first adoption, inspect the files and use `--adopt` only
when every existing destination still matches the approved build.

To roll back or remove a published copy, review the managed paths and prepare
a Git change to those paths and the record. Save any edits before restoring
or removing the paths. Leave other files in the same directories in place.
