# Codex CLI review

`pnpm build` generates `dist/codex/.agents/skills/review-change` and
`dist/codex/.codex/review-change.sh`. It copies the portable skill, reference,
licence and notice byte for byte. `dist/provenance.json` records each file's digest.

## Installed routes

Review the built files and check for existing files before copying them into
the project at the same paths relative to `dist/codex`.

Run the independent review entry point from the project root.

```sh
sh .codex/review-change.sh BASE_SHA HEAD_SHA
```

**Independent Codex review is unavailable.** The installed launcher exits 3
and gives recovery instructions. It runs with a POSIX shell and starts no Codex
session. A maintainer can reconsider mandatory review after the writable and
restricted controls pass on the same qualified host with its normal sandbox.

You can invoke `$review-change` inside Codex for a manual review of a diff you
supply. Include the approved requirements separately. This route uses the
current session's permissions and does not select or recheck revisions.
The independent launcher never redirects to it.

## Contributor proof

A disposable trusted fixture launches a fresh Codex CLI process. It sends a
pinned comparison, committed file evidence and approved requirements. A
scripted loopback endpoint records the exact user message and the separate
native skill frame. It asks for one write to a disposable file and records the
linked reply. The driver verifies the complete ordered input from the pinned
client, including the fixed skill inventory, permission declaration and
environment filesystem profile. Message IDs, session identifiers and the UTC date may differ
between runs. Within one run, the terminal thread, both cache keys and the
request thread, session, window and turn identifiers must agree. The follow-up
must repeat the same messages before the linked tool exchange. The driver also validates the terminal events and compares the work
files before and after the request.

The requested policy in the input stays the same for both controls. The proof
records the actual sandbox and approval settings from Codex's request
separately. Codex CLI 0.174.0 delivered the skill and review input. It denied
the write in read-only mode. The matched workspace-write run failed to create
the control file, which leaves enforcement unqualified.

The report simulation uses the committed selector and shared evidence rules.
Reports accept one issued preparation with its exact input, digest and
freshness check. A moved tracked ref makes its earlier results historical.
Full commit IDs keep their original comparison when a branch moves. Missing
approval or mismatched input withholds the report. An observed fixture check
failure can keep a simulated verdict at **Changes requested** while another
required check is missing. The simulation runs no project checks. Its findings use the same
[shared rules](../claude/README.md#report-findings) as the Claude Code
offline report. Read `checkReport` in the simulation output for the shared
[check summary and examples](../claude/README.md#read-the-check-report).

## Replay the contributor proof

Use a fresh disposable copy with a working frozen offline build. Set
`EP_APPROVED` to the verified read-only export of the approved source. Set
`EP_NODE` and `EP_CODEX` to local binaries. Set `EP_FIXTURE` to a different
private directory for each case. Use mode 700 for that directory and create
empty `home`, `work`, `tmp` and `evidence` folders. Put only these three
fixture files in its `etc` folder, substituting your numeric UID and GID.

```text
passwd   test:x:UID:GID:Test:/home/test:/bin/bash
group    test:x:GID:
hosts    127.0.0.1 localhost
```

```sh
bash tooling/codex/proof/isolated.sh read-only
bash tooling/codex/proof/isolated.sh workspace-write
bash tooling/codex/proof/isolated.sh report
```

The launcher pins Linux 7.0.0-48-generic x86_64, Codex CLI 0.174.0 and
bubblewrap 0.11.1. The proof checks the enforced AppArmor profile and a
separate network namespace with only loopback. A changed environment needs
independent qualification. The proof uses invented selector history and a
fixed Responses stream. It sends nothing to a model.

Exit 2 means the case recorded verified evidence and mandatory review remains
blocked. Exit 3 means the launcher or proof could not verify the case.
Use its diagnostic and any retained raw record before retrying.

In `delivery-summary.json`, `requestedReviewPolicy` is the policy requested
by the committed review input. It stays read-only for both control runs.
`delivery.launch.requestedSandbox` and `observedSandbox` describe the actual
control launch. Read `control.outcome` alongside `control.fileChangeStatus`
and the before and after target digests. A null digest means the file was
absent. Keep `delivery.json` for the linked tool reply, terminal events and
full before and after inventories.
