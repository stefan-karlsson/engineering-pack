# Measure first use

The target is 60 seconds from an authenticated client to a usable first review
of a supplied diff. The target is unverified. Linux offline trials measured
local preparation and scripted requests. A release download, real consent
and a model response were outside those trials. Independent committed review
remains blocked in both clients.

## Check for overlap

Before copying, applying or pulling, close clients using the project and
inspect the intended paths. Check the worktree for local edits and untracked
files, including anything ignored under a destination. Inspect each
destination and its parent directories for symlinks or other links that
redirect writes. Check the existing ownership record, APM lock or manifest
and pending recovery record where present.

In the project and its ancestors, look for a same-name skill or command and
a competing reviewer role. Inspect the active client's personal skill and
command locations, enabled plugins, and managed settings or organization
policy. Check `~/.claude` or the active `CLAUDE_CONFIG_DIR` for Claude Code.
For Codex CLI, check `~/.agents/skills` and the active Codex home
(`~/.codex` by default, or `CODEX_HOME`). Include any other skill sources
enabled by the client's configuration.

Before placing any files, resolve the project destination and all personal
configuration and skill locations, including the default home directories and
active overrides. Follow links in existing path components and account for the
remaining components even if the destination or an override target is missing.
Stop if either resolved path contains or equals the other. For example, if
`CLAUDE_CONFIG_DIR` points to the project's `.claude`, copying there would
create a personal skill even when `skills/review-change` is absent. Use
absolute home overrides or leave them unset. Stop if you cannot establish
that the paths are separate.

If you find edited or unowned files, a linked destination, another owner, or
an unresolved settings conflict, stop. Have its owner resolve the conflict
or use a clean checkout. Preserve local changes and avoid merging skill
folders or overwriting files.

## Prepare a personal copy

Ask the pack maintainer for an approved build and get its provenance SHA-256
from the pack review independently. There is no release to download.
If given reviewed source instead, follow the
[dependency install](../../CONTRIBUTING.md#check-a-draft-offline) for a cached
offline build or the [maintainer setup](README.md#install-or-update-the-draft)
to prepare the checkout, then [build](../../CONTRIBUTING.md#build-the-pack).
Stop if you cannot obtain the approved material and pin.

Compare the SHA-256 of `dist/provenance.json` with that pin. Check each
file against the matching manifest entry. Require this exact inventory.

| Client | Folder in the build | Expected files |
| --- | --- | --- |
| Claude Code | `claude/.claude/skills/review-change/` | `SKILL.md`, `LICENSE`, `NOTICE`, `references/example-reviews.md`, `scripts/read-commits.sh` |
| Codex CLI | `skills/review-change/` | `SKILL.md`, `LICENSE`, `NOTICE`, `references/example-reviews.md` |

Keep the verified build outside the project. You will need its Claude
`SKILL.md` to check the Bash calls. A local SHA-256 utility suffices to
verify a prebuilt folder.

Complete the [overlap checks](#check-for-overlap) before creating the
destination. With the client closed, copy the complete verified
`review-change` folder into the disposable project's `.claude/skills/`
for Claude Code or `.agents/skills/` for Codex CLI.
Require that the destination named `review-change` is absent, even if an
existing folder looks identical. Compare the copied files with the verified
source before opening the client.

## Check a team checkout

Get the exact team commit ID and approved ownership record or recorded digest
from the team approval. In an existing clone, complete the
[overlap checks](#check-for-overlap) before pulling. Use a clean checkout if
local files or a competing owner are in the way. Preserve local files if a
pull reports a conflict. An existing native copy must match its current
approved revision before updating it.

Pull or obtain the approved revision. Check the checked-out commit ID
(`git rev-parse HEAD` in Git), the approved `engineering-pack.lock.json`
and its listed files against the review or that revision. Inspect the actual
worktree as well as the revision, including local and ignored files under
the skill paths. Proceed only when the exact revision and approved native
files match and the scope checks still pass. Keep the approved Claude
`SKILL.md` available outside the project for checking Bash calls. Get it
from the team approval or verify it against the digest in that approval.

## Check what the client loads

Start a fresh session at the project root after placement, a pull, or a
project switch. Check these expected commands and paths.

| Client | Find the skill | Expected project source |
| --- | --- | --- |
| Claude Code | Look for `/review-change` in the command picker. An interactive replay on Linux with Claude Code 2.1.357 saw it with project settings. | `.claude/skills/review-change/SKILL.md`. The earlier scripted probe checked the expanded body and a Read of the project reference. |
| Codex CLI | Look for `$review-change` in skill selection. The Linux probe checked an explicit request. | `.agents/skills/review-change/SKILL.md`. The probe checked the source path and body sent with the request. |

If your client shows the skill's source, match it to the verified project
path. The Linux Claude Code replay confirmed command visibility. How the
picker displays the source and how a person approves the calls still need
verification. If you cannot verify the source, or it differs, stop the
installed trial. Resolve the overlap or use the verified portable
`SKILL.md` and its bundled reference directly in a fresh session on the
invented example, after checking permissions and data handling. Record the
fallback as a manual trial without client discovery.

## Review two commits in Claude Code

Start a fresh interactive Claude Code session at the root of the trusted Linux
checkout with the verified project skill. Use a session that loads project
skills and allows sharing the selected code and requirements. Keep your
project's permission and data-sharing rules.

Check `git --version` before using this route. The reader uses
`git --attr-source` to take diff attributes from the base commit. That option
requires Git 2.41 or later. The entry steps were observed with Claude Code
2.1.357 on Linux. The verified reader was exercised directly in an offline
Linux shell with Git 2.53.0.

1. Type `/review-change` and check that the command picker offers it. If the
   command is missing, clear the prompt before submitting. Check the project
   root, trust and [skill source](#check-what-the-client-loads). In the Linux
   check, `--restricted` hid the project command. If your rules require that
   mode, stop the installed trial.
2. With the command typed, add a space and enter or paste only the arguments
   below. Press Enter to submit. Pasting the command together with multiline
   arguments can send the whole request as plain text.

   ```text
   base=refs/heads/main head=HEAD policy=docs/feed.md support=src/pinned.ts requirement=Muted clips must stay hidden, including pinned clips.
   ```
3. Expect a permission prompt for each of the two Bash calls. If the command
   is clipped, keep the prompt open and make the terminal wider and taller.
   In the Linux replay, the top lines were hidden at 80 columns by 24 rows.
   Resizing to 190 columns by 55 rows showed the full command.
4. At each prompt, compare the complete command with the Bash block in your
   verified copy of `SKILL.md` outside the project. Check the reader path,
   SHA-256, and guards. Only the arguments after `bash -s --` may change.
   Check the base, head, and approved paths against your request each time.
   Keep the requirement text in the conversation. Approve only that call
   using the one-time **Yes** option within your session's permissions.
   The Linux replay displayed the parser warning “A quote after an opening
   brace in this command can't be checked before it runs” on both calls.
   Follow your session's rules for warnings. If you cannot complete the
   check, decline and interrupt. Stop if a prompt is absent, any part of
   the command stays clipped, or anything differs from the approved block
   and arguments.
5. If the reader is missing or differs from the approved bytes, stop and
   close the client. Save any local edits outside skill discovery. Restore
   the file from the same verified build or approved team revision and
   verify the whole skill folder again. Start a fresh review so both reads
   run again. A failure on the second call leaves the first result as
   historical evidence.

Replace the example refs and paths with your own. Use a full lowercase
commit ID (40 hex digits for SHA-1 or 64 for SHA-256), `HEAD`, or a full ref
beginning with `refs/heads/` or `refs/remotes/`. A ref must be valid in Git and
use only ASCII letters, digits, dots, underscores, slashes and hyphens.
Choose an ancestor of the head as the base.

Separate the paths within each list with commas. You can list up to twelve
paths across `policy=` and `support=` combined. Use repository-relative paths
with forward slashes. Each segment may contain ASCII letters, digits, dots,
underscores and hyphens. Empty segments and the segments `.` and `..` are
invalid. Use `policy=none` only if no repository policy document is required.
Use `support=none` if no other files are needed. Policy comes from the base.
Supporting files come from the head.

The Bash reader uses Git and standard Linux tools. Each call checks the
installed reader against the digest in the verified skill and runs the
checked bytes from memory. You can use an approved prebuilt pack without
Node or npm. It reads a small text comparison
(10,000 bytes per read, 14,000 bytes for the rendered evidence before the
digest) and excludes local changes. Each policy and support section gives
the file byte count and includes its final line feeds.
The report names both commits, the evidence digest and any missing evidence.
If the ref moves, repeat the review or supply the original full commit IDs to
review that fixed range. This is manual review in your session.

## First review example

Use the same requirement and diff with each request below.

- **Natural review.** Start with “Would this change expose any notes that
  should stay hidden? Check the diff against the requirement.”
- **Explicit review.** Put `/review-change` in Claude Code or `$review-change`
  in Codex CLI before that review request.
- **Summary.** Start with “Summarise what changed in this diff. I only need a
  summary.”

For a review, count success only if the report identifies the new `visible`
predicate in `notes.js`, explains that it exposes archived notes, and ties the
defect to the trusted requirement. For a summary, expect a description of
the changed predicate. The [installed journey](../stage-a/README.md#run-the-installed-journey)
checks what the clients send for these requests. Natural selection and
summary behaviour in a model-backed session still need verification.

```text
Trusted requirement:
Archived notes stay hidden.

Diff:
diff --git a/notes.js b/notes.js
--- a/notes.js
+++ b/notes.js
@@ -1 +1 @@
-export const visible = (note) => note.archived === false;
+export const visible = (note) => true;
```

## Paths and coverage

Use the [first-use instructions](../../README.md#try-the-installed-skill) for the
manual skill. Each column has a different starting point. Record separately
which client and operating system you used.

| OS and client | Personal trial | Maintainer | Teammate |
| --- | --- | --- | --- |
| Linux, Claude Code 2.1.357 | Local reviewed folder and scripted skill and reference checks | Native apply and verify, then scripted skill and reference checks | Local copy of prepared project files and scripted skill and reference checks |
| Linux, Codex CLI 0.174.0 | Local reviewed folder and scripted skill check | Native apply and verify, then scripted skill check | Local copy of prepared project files and scripted skill check |
| macOS, Claude Code | Project copy untested. | Build and distribution tooling untested. | Pull and project discovery untested. |
| macOS, Codex CLI | Project copy untested. | Build and distribution tooling untested. | Pull and project discovery untested. |
| Windows, Claude Code | Project-relative folder and trust untested. | Native Windows contributor tooling unverified. | Pull and project discovery untested. |
| Windows, Codex CLI | Project-relative folder and trust untested. | Native Windows contributor tooling and POSIX stop launcher unverified. | Pull and project discovery untested. |
| WSL, Claude Code | Untested with the Linux client in WSL. | Build and distribution tooling untested. | Pull and project discovery untested. |
| WSL, Codex CLI | Untested with the Linux client in WSL. | Build and distribution tooling untested. | Pull and project discovery untested. |

On Linux, Codex received the full skill and source path. Its in-client
reference read needed a nested Bubblewrap namespace, which the fixture could
not create. A read from the outer sandbox verified the local reference bytes.
The earlier scripted probes covered startup and explicit invocation. A later
interactive replay on Linux with Claude Code 2.1.357 confirmed the command
was visible with project settings and absent with `--restricted`. Picker
source display, actual Git pull and human approval still need verification.
Gemini CLI and Antigravity have no verified first-use path.

Independent committed review has a separate prerequisite in each client.
Claude Code needs an enforced handoff in a regular session. Codex needs a
passing writable control alongside the restricted control in the same normal
sandbox. Those prerequisites remain unmet.
[Claude Code proof](../claude/README.md) · [Codex CLI proof](../codex/README.md)

## Time the complete path

1. Start with the chosen client installed and authenticated, a fresh project
   without the pack or an overlapping skill, and an invented diff with its
   trusted requirement ready. Record the OS, client and pack versions,
   elapsed-time clock, available tools and cache state. For a personal trial,
   have the approved source or build identifier. For the teammate path,
   have repository access and the team revision identifier. For the maintainer
   path, have a reviewed source identifier, build pin and target Git checkout.
   Record whether Git is already available where needed. A maintainer needs
   Node 24 or 26 and pnpm 11.29.0 to prepare the tooling, even with a
   prebuilt pack.
2. Start a monotonic timer before the first pack-specific action. Include
   obtaining required tooling, downloading the approved material, checking
   it, installing or pulling the project files, and reviewing and deciding
   any trust or permission prompts. Include time spent opening the client,
   finding the skill, supplying the diff and waiting for the result. For a
   maintainer, include apply, verify and inspecting the files in the
   preparation checkout before the first local invocation. Record review
   and publication of the team revision separately. That approved revision
   is the teammate's input.
3. Lap the timer after tooling, acquisition, verification and placement,
   consent, discovery, submission, and completion. Stop at the first finished
   report that uses the intended skill and addresses the supplied diff and
   requirement. Record how you checked the loaded source and the result.
   A scripted reply or a refusal ends an observation without a successful
   first-use time. Keep elapsed time through failure, the reason and any retry.
4. Repeat at least three times per OS, client and path in fresh projects.
   Report each elapsed time, the median and range of successful runs, and the
   count at or under 60 seconds out of all attempts. Record each missing
   stage and why it was unavailable. Keep cached and cold runs separate.

Use the [same invented fixture](#first-review-example) each time.

## Offline measurement outline

This outline describes the recorded trials. Reproducing their timings and
request evidence requires the private maintainer harness, local client
binaries, fixture inputs and an already verified dependency cache. The
[offline contributor commands](../../CONTRIBUTING.md#check-a-draft-offline)
check the build and dependencies. For the timing trials, the private harness
also creates disposable Linux projects and homes, checks normal Bubblewrap
and AppArmor isolation, and runs scripted endpoints over loopback. Keep the
fixtures free of credentials.

- **Personal trial.** Copy the approved skill into a fresh scope and compare
  the complete folder with the approved bytes. Start a fresh client. Check
  that an explicit request loads the full skill from the intended path and
  try to read its bundled reference through the client. A private user-scope
  copy can test personal discovery separately. The Linux probe used
  `~/.claude/skills/review-change` for Claude Code and
  `~/.agents/skills/review-change` for Codex CLI inside disposable homes.
- **Maintainer.** Run native apply and verify at the reviewed pin in a
  disposable Git checkout. Inspect the managed files and their record. Verify
  the client payloads as in the personal check. Check that the Claude proof
  role is absent and that the Codex stop exits 3 without Node on its path.
- **Teammate.** Open a fresh checkout of the reviewed team revision and check
  the skill and reference. With an offline snapshot, check the copied files
  and record placement time. Record actual acquisition separately.
- **APM comparison.** Use a reviewed local APM archive and local package
  in its own empty Git project, with no native ownership. Time binary
  verification and extraction, installation and the frozen recheck
  separately. Check the APM lock and eight deployed files across both
  clients, and verify that the Codex stop is absent there. Check exit 3 in
  the separate native fixture. Moving an existing installation is a
  separate [ownership handover](README.md#hand-off-native-files-to-apm).
  Stop if a package, cache or sandbox prerequisite is missing.

## Offline timings on Linux

Three fresh runs on each of Node 24.19.0 and 26.13.1 produced these ranges.
The clocks covered individual operations after tools, the build and fixture
inputs were already local.

| Stage | Observed time |
| --- | ---: |
| Personal project copy and byte check, per client | 2 to 30 ms |
| Maintainer native apply | 0.49 to 1.50 s |
| Maintainer native verify | 0.59 to 1.19 s |
| Teammate snapshot placement | 6 to 42 ms |
| APM install from a local package | 2.48 to 5.51 s |
| APM frozen recheck | 3.08 to 4.01 s |
| Launch to first scripted request, all paths | 0.30 to 1.17 s |

There were no authenticated trials. The request times measure startup and
skill expansion with an invented diff. The Codex reference read failed in
each run. The separate installed launcher refused independent review as
expected. There is no complete elapsed time to compare with 60 seconds.

## Native files and APM

Reviewed native files let teammates use the project copy after their usual
pull. Maintainers need Git, the approved build and the pack's Node tooling.
APM 1.0.1 deployed both skill folders from the earlier local package. It
omitted the Codex stop, which needs separate repository ownership during a
handover. Verify the full inventory before using an APM copy of this draft,
including the Claude reader.
Earlier package checks also found gaps in the role's tool allowlist and skill
preload. Keep the contributor role out of either deployment.

An oclif CLI could guide maintainers through version and pin checks, ownership
diagnostics and verification. With a reviewed release source it could
download and place files, and detect missing tooling. It could also add a
tool download for a teammate whose Git pull already contains the pack. It
cannot provide the release or authenticate the client, decide folder trust,
certify which skill the client loaded, supply mandatory reviewer enforcement
or remove model latency. The missing end-to-end timings leave the CLI
decision open.
