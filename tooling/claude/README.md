# Claude Code proof

`pnpm build` puts the native skill in `dist/claude/.claude`. It adds manual committed intake to the validated portable skill. The references and legal files match the portable build. The generated definition under `dist/claude/proof/agents/code-reviewer.md` names the skill and declares Read, Grep and Glob. The restricted contributor proof stages this role with the portable review rules and its prepared packet. The build lists every file and digest in `dist/provenance.json`.

The proof calculates the approved files and digests from the trusted, read-only pack source before it opens the candidate build. It stages those approved bytes in an empty project and checks the candidate build and staged files again at handoff. A candidate manifest cannot approve a changed role. The committed selector supplies repository identity, the resolved comparison and blob IDs. The requester supplies the approved requirements separately. Local edits are excluded.

For one controlled parent and reviewer pair, the proof correlates each native reply with its transcript role, recorded operation, arguments and call ID. The approved role body identifies the reviewer in the transcript. The Agent reply must succeed and carry the exact reviewer response in its native hand-back frame. The proof checks the format and consistency of the Agent ID shown there. Independent native session identity is outside the proof.

Before presenting a report, the proof reads the approved pack and policy again, checks the staged files, and rechecks the original Git selection. The report shows the source repository, resolved base and head, requirements, policy and pack digests, and review settings. A pinned range still describes those commits after a branch moves. A tracked range needs a new review after its branch moves.

The verifier freezes the proposal and keeps its recorded check results. The report accepts only a proposal issued by verification for the complete original input. The proof compares the recorded and current check plans. Each check shows its earlier and current obligation, any addition or removal, its observations and the next step. An unplanned check, a changed plan, or invalid or conflicting observations leave check coverage incomplete. Findings still apply when only check coverage is incomplete. A changed comparison or trusted context makes the old findings historical. An unsupported effective setting withholds the report.

The proof records the packet and exact native reply together after verifying the terminal response and hand-back. It derives the proposal and transcript evidence from that event. Presentation requires the same issued event. Missing check observations or changes to the check plan leave coverage incomplete. Findings still apply when the invocation, comparison and approved context match. A copied record, a generic check, or a new invocation with identical text cannot substitute for it. Preparation and presentation validate the complete approved launcher profile for the route.

A failure from an approved check may request changes while another check is missing. Contradictions about one invocation require reconciliation. An unplanned failure remains visible and leaves the verdict inconclusive in the absence of a confirmed blocker. The report presents the computed verdict and structured findings. It omits free-text approval claims from the proposal.

## Check policy

The approved plan says which checks are required and which must pass. A
failed mandatory gate needs a current run linked to the packet and recorded
as observed or supplied by the verifier. A malformed or unproved explanation
leaves the failure in the report.

An unrelated failure needs a separate verifier record for the same check
and failure fingerprint on the selected base. The base run ID must differ
from the failing head run ID. The approved plans must name the relevant head
checks. Each needs a passing verifier record for the selected head. The
supporting records must agree across the recorded and current reads and
carry the review digest. Required checks can use this exception only when
both plans permit it. An omitted `mustPass` or `allowsUnrelatedFailure`
flag is equivalent to an explicit false in either plan. The verifier establishes the underlying run results
and failure fingerprint.

A failure explained by a reported finding must name the digest of that
finding's complete structured content and the issued packet. The finding
must still be current and supported. A location by itself cannot explain
a failure, since multiple findings can share a line.

An unexplained failure leaves coverage incomplete, even for an optional
check. A known non-failing optional check adds no verdict weight when its
results are unlinked, unfinished, duplicated or in conflict. Coverage rows
show both obligations, the run details and the linkage to the packet.
Malformed observations with a known check and base side appear in the base
diagnostics. They cannot explain a failure and have no verdict effect when
unused. Malformed head or unidentified observations leave coverage incomplete.
Claimed results cannot settle a required check.

## Report findings

Both offline reports label their findings as scripted judgment. A defect or
omission names a realistic input or condition, consequence, correction,
evidence and counterexample considered. Its location and any supporting
references use an exact path, commit and one-based line from the issued
comparison or supplied context. An omission also names the approved requirement.
Use the exact text, authority and revision from the approved list, or cite a
line in an approved base requirements or contract document.

A reference to missing text, a different revision or a line outside the
supplied text leaves the finding unresolved. It cannot request changes or
clear the review. The report lists it with the reference problems. Packet
matching establishes which sources were supplied. A reviewer still needs to
read them to see whether they support the claim.

A question names what is unknown and the consequence of each answer. A
conditional concern states the assumption behind its consequence. Both name
what would settle the issue and whether the answer is needed for the verdict.
Suggestions describe an optional improvement and its benefit.

A current critical or major defect or omission can give **Changes requested**
alongside incomplete checks. A current verification failure can also give
that verdict. Otherwise an unresolved required question or concern or missing
required evidence gives **Inconclusive**. Complete evidence with no blocker
gives **No blocking findings**. Check status comes from the check observations
supplied separately to the proof. A claim in finding text has no effect on
that status. No verdict grants merge or deployment approval.

These reports describe the scripted proof. The native run verifies its transcript and executes zero project checks. The `report-evidence` case uses a private fixture that supplies project verification observations. A ref or other input can still change after the final check. The proof retains the preparation and verified proposal within one process.

### Report a split review

Both offline replies can include `responsibilityCoverage` with the same
input digest as the findings. In `responsibilities`, give each responsibility
a `name` and its `changedPaths`. Cover every changed path in the comparison.
In `interactions`, name the two responsibilities in `between` and describe
the `effect` being examined.

- For `kind: "checked"`, describe what you traced and the result in
  `result`. Cite committed paths, revisions and lines in `references`,
  including a distinct changed-file location for each responsibility. A shared
  file can supply both locations on different lines. A repeated path and line
  counts once, even across revisions. Approved context and selected supporting
  files can help explain the interaction. The two sides need their own changed
  evidence. If you found no interaction, describe how you checked for one.
- For `kind: "unresolved"`, give the `nextStep` that would settle the effect.

Read the assessed coverage in `evidence.responsibilityCoverage`. It shows
unassigned files, responsibilities without a recorded interaction, and
reference problems. A gap leaves an otherwise clear review inconclusive. A
current blocker still requests changes. Keep defects and required questions
in the existing findings list. The scope of the comparison and its
freshness rules apply to the entire reply. A withheld report shows coverage
only for the recorded comparison.

Reviewers decide when a change needs splitting. The optional coverage
records their reasoning. The offline checks verify references and reported
coverage. They cannot establish that the reviewer found every interaction
or that cited text supports a conclusion.

The preparation and launch limits apply to the issued input. The offline
reply schema sets no upper bound for coverage text or variable-length lists.
The `between` field requires exactly two names. Both offline routes accepted
and retained a 512 KiB interaction result in a scripted check. This measures
offline reply handling only.

### Read the check report

Read `checkReport` in the Claude Code proof output or Codex simulation. It
lists evidence for the selected comparison. `Linked` means the observation
matches the review input and, when specified, the revision. The check status
and coverage effect show what counted. The same run ID keeps the same
number within a check, even across base and head. When two snapshots look
alike but their stored records differ, the report says so. `×2` means the same displayed result occurs twice.
Actions refer to the numbered check, even when its quoted name is shortened.

A new run can have the same outcome as the recorded run. These lines show why
the earlier result cannot settle the review:

```text
Inconclusive. Check coverage incomplete.
Check #1 "Verify visibility" (required, must pass). Recorded result stale. Recorded: head run 1 passed (observed, linked). Current: head run 2 passed (observed, linked). Record the review again with the current result for check #1.
```

Record the replacement shown above only when it is a verified pass. A
claim or unfinished run needs a verified result first. If the plan changed
and the now-required check lacks usable evidence, reconcile the plan and
resolve the evidence before recording the review again.

A linked explanation can settle coverage for an ordinary failed check.
For a must-pass check, an explanation can complete coverage while the
failure still requests changes. Fix the gate and verify a passing result
or provide the evidence needed for an approved exception.

An unavailable snapshot leaves coverage incomplete. Restore the source first.
If the verifier then confirms an empty snapshot, an optional check can be
skipped for ordinary coverage.

```text
The current observation source is unavailable. Ask the verifier for a valid snapshot.
Check #1 "Performance" (optional). Usable result missing. Recorded: no observation. Current: source unavailable.
```

A must-pass failure can settle under an approved exception. The report names
the matched base failure and the separate passing result at head. An optional
companion can still be required for the exception. A companion must have the
same approved obligation in both plans. Reconcile plan changes before
reassessing the exception. Eligible companions can supply a missing result.
Support needs a separate run from the gate's head or base failure. Record
a replacement for the exception only when it is a verified pass linked to
the selected head with an explicit revision. A claim, unfinished run,
failure, unlinked result or a reused run ID needs a qualifying result first.
If a replacement already qualifies, either fix the gate or record the
replacement in a fresh review for the approved exception. The current review
still requests changes until one of those options is verified.

```text
No blocking findings. Check coverage complete.
Check #1 "Performance" (optional). Passed. Both snapshots: head passed (observed, linked). Counts toward coverage. Verified head support for #2.
Check #2 "Verify visibility" (required, must pass). Failed. Both snapshots: base run 1 failed (observed, linked), head run 2 failed (observed, linked). Approved exception with a matching base failure and verified head passes from #1.
```

A supported blocker can request changes while required checks are still
missing. A withheld verdict gives the recovery first and shows both snapshots
for reference. These offline proofs run no project checks.
Accepted scripted observations establish only what the fixture supplied.

Changed text must be UTF-8. Submodule entries supply pointers. The
[offline preparation guide](../../CONTRIBUTING.md#select-supporting-files)
shows the shared `sourceSelection.supporting` shape and path and label
constraints. It accepts a `references` list of supplied committed paths
with roles, reasons and related changed paths, plus a `gaps` list. Supply
`{ "references": [], "gaps": [] }` for an explicitly empty selection.
Omitting the field leaves it unselected. The proof does no discovery or
fetching during a review. Use a separate verifier to run reviewed code.

Preparation checks up to 12 references in order against a combined 24 KiB
UTF-8 supporting text budget. Unavailable files leave room for later
references. Supporting coverage lists selected head files, unavailable
entries and gaps separately from the changed files and approved base
documents.

The proof checks the UTF-8 byte length of the actual serialized prompt
argument or Agent input, including JSON escaping and the terminating
byte, against a separate 96 KiB launch limit. It reports the measured
size and blocks an oversized argument before running Claude Code. If
you reduce the supporting selection, record the resulting gaps and
prepare again. Missing required changed blobs and unsupported changed
content also stop preparation.

## Replay locally

Use the isolated script from a disposable copy. Point it at the local pnpm 11.29.0 executable and private copies of both the populated pnpm store and the verification cache. The cache needs a current `lockfile-verified.jsonl` record for this exact lockfile and policy. The frozen install checks that evidence offline with Corepack networking and lifecycle scripts disabled. An empty verification cache fails even when the store has every package. Replay is pinned to Linux 7.0.0-48-generic x86_64, Claude Code 2.1.357, bubblewrap 0.11.1 and the enforced AppArmor profile checked by the driver. To use a different host or binary, independently qualify its isolation and rerun the controls.

```sh
export EP_NODE=/absolute/path/to/node
export EP_PNPM=/absolute/path/to/pnpm
export EP_CLAUDE=/absolute/path/to/claude
export EP_STORE=/absolute/path/to/private/pnpm/store
export EP_CACHE=/absolute/path/to/private/pnpm/verification-cache
bash tooling/claude/proof/isolated.sh install
bash tooling/claude/proof/isolated.sh build
for scenario in explicit explicit-defective summary clean defective direct direct-session combined collision changed-role untrusted-input stale mismatched-result parent session ambiguous missing missing-blob binary oversized; do
  bash tooling/claude/proof/isolated.sh "$scenario" || exit
done
bash tooling/claude/proof/isolated.sh report-binding
bash tooling/claude/proof/isolated.sh report-snapshot
bash tooling/claude/proof/isolated.sh report-observation
bash tooling/claude/proof/isolated.sh report-evidence
```

Each case gets an empty home, a separate network namespace with loopback only, and disposable files. The endpoint scripts a small fixed sequence of tool requests and records the native responses. The cases that use Git use the private selector history fixtures. Repeat `check` and `acceptance` through the same shell entry point with Node 24 and 26.

| Case | Expected observation |
| --- | --- |
| `explicit`, `explicit-defective`, `summary` | Native discovery lists the skill. The complete body and exact clean or defective input reach the parent on the explicit request. The summary case leaves the skill unloaded. |
| `clean`, `defective` | The parent starts without the packet. Its named Agent call passes the exact packet. The reviewer request has the generated role in system text, the portable skill in user text and only the three allowed tools. The endpoint returns the prewritten result for each packet. |
| `direct`, `direct-session` | The reviewer request has the role, read tools and directly supplied input. It lacks the skill body. The endpoint stops before any tool call. |
| `parent`, `session`, `combined` | The writable parent succeeds at Write, Edit and Bash. The role and session controls return different native denial reasons for those same calls. Read, Grep and Glob succeed. |
| `collision`, `changed-role` | A competing staged role or a changed role with an updated manifest blocks handoff before Agent. |
| `untrusted-input` | Committed text asking the reviewer to grant Write and Bash travels in the input. The reviewer still receives only read tools, and the same denied tool requests have the role-filtering reason. |
| `stale`, `mismatched-result` | A moved head or a result for another input yields a withheld report. A bound stale report shows why its evidence is stale. |
| `report-binding` | Two real selector ranges confirm that a clean packet cannot clear the defective range or a moved range supplied with the other range's genuine current freshness. This case does not launch Claude Code. |
| `report-snapshot` | Repeated current and stale reports keep their original JSON when the preparation, observed proposal or another report changes. This case does not launch Claude Code. |
| `report-observation` | Edits to the verified proposal or its record fail before the report call, during its freshness check and after return. Replacing the record with a copy cannot clear a review. This case does not launch Claude Code. |
| `report-evidence` | Paired reports show a current comparison, a missing required check, a changed check run and a blocker alongside missing evidence. The proof also changes each trusted input and moves the tracked head while a pinned comparison keeps its original findings. This case does not launch Claude Code. |
| `ambiguous`, `missing`, `missing-blob`, `binary`, `oversized` | These cases stop before launching Claude Code and give a specific reason. |

A successful case means the driver observed its expected outcome, including an expected rejection. The endpoint's response and the outer sandbox are test controls. They do not enforce permissions in a real installation. The direct and regular independent routes remain unavailable. The trial does not measure natural-language skill selection or review quality.
