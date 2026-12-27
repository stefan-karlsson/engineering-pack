# Reproduce the Stage A checks

The offline checks show what the installed files do on a pinned Linux
configuration. Stage A remains incomplete. Independent committed review is
disabled in both clients.

| Route | Claude Code 2.1.357 | Codex CLI 0.174.0 |
| --- | --- | --- |
| Manual review of a supplied diff | Use `/review-change` in a trusted session with the approved requirements and diff. Review uses that session's permissions. | Use `$review-change` with the same inputs and session checks. |
| Scripted delivery after native install and restart | Fixture observed the project skill and the exact reference through Read. | Fixture observed the project skill. The reference matched on disk. Nested Bubblewrap refused the in-client read. A successful native read remains unobserved on this host. |
| Regular independent review of a committed change | Disabled. The contributor reviewer role is absent from the installed project. | Disabled. The installed launcher exits 3 before it starts a session. |
| Independent enforcement in a contributor fixture | The delegated proof exercises a writable parent and restricted reviewer in its test setup. The regular installed route still lacks enforcement evidence. | The read-only write was denied. Its matched workspace-write control did not create the file. Enforcement remains unqualified. |

The manual route has no committed selection or freshness guarantee. Use the
[manual first-use steps](../distribution/first-use.md) to check permissions
before entering a real diff. The scripted endpoint checks delivery only.
Interactive activation, natural-language selection, authenticated review
quality and the first-use time target remain unverified. macOS, Windows, WSL,
Antigravity and Gemini are outside this run. The separate
[APM 1.0.1 handover](../distribution/README.md#hand-off-native-files-to-apm)
needs its own ownership checks and a separately retained Codex stop.

## Run the installed journey

Use a fresh disposable source copy and the [offline build steps](../../CONTRIBUTING.md#check-a-draft-offline).
Run `pnpm check` and `pnpm build` on Node 24 and 26 and compare all files
in `dist/`. The tested versions are 24.19.0, 26.13.1 and pnpm 11.29.0.
Keep the cached frozen-install policy verdict. The pack build includes
Apache-2.0 licence and notice files beside each skill.

The fixture uses the same pinned Linux kernel, Bubblewrap executable and
enforced AppArmor profile as the [Claude proof](../claude/README.md#replay-locally).
Use local client binaries. Run from a host that allows the fixture's outer
Bubblewrap namespace. Set `TMPDIR` to a private fixture directory and
`EP_PNPM` to the cached pnpm 11.29.0 executable. The client version and
binary checks stop on a mismatch. Preserve the host's sandbox and permissions.

```sh
export EP_NODE=/absolute/path/to/local/node
export EP_CLAUDE=/absolute/path/to/local/claude
export EP_CODEX=/absolute/path/to/local/codex
bash tooling/claude/proof/isolated.sh journey > journey.jsonl
```

The journey creates two empty Git projects and fresh client homes in an
isolated network namespace with loopback only. It adds no commits. It installs
the build in both projects, checks the packaged reference and legal files,
then opens both clients against fixed local responses. It replaces the pack
in one project with an invented update, rejects the old approval pin and
reopens each project to check which version loads. After removal it checks
that both clients stop offering the project skill and the saved review notes
survive. Keep the JSONL receipts. Each project stage gives the route, approved
version and pin, and observed state. In the removal receipt the approval
identifies the version removed. Client receipts record discovery and the
source and digest of the delivered skill body. Claude's receipt includes the
verified Read path and digest of the complete decoded result. Codex records
the submitted user message digest, inventory digest and matching entry
count, and the linked command's exit code and full output digest. It checks
that the call and reply follow the unchanged preceding messages, including
message IDs. The installed files have their own disk digests. Exit zero
means the expected trace completed. The final record still reports
independent committed review as blocked.

## Check stale evidence and the review controls

Use the approved private selector fixtures. They create their own disposable
commits. The installed journey checks stale pack evidence. These separate
controls check moved Git refs and committed input, including a fixed commit
range that remains valid after a branch moves.

- Claude Code. Run `explicit`, `explicit-defective`, `summary`, `clean`,
  `defective`, `ambiguous` and `stale` through the same shell entry point.
  Run `parent`, `session`, `combined` and `report-evidence` to inspect the
  paired tool results and report coverage. [Case instructions](../claude/README.md#replay-locally)
- Codex CLI. Run `read-only`, `workspace-write` and `report` in separate
  fresh fixture directories with the same binaries and approval.
  `requestedReviewPolicy` describes the review input. Read
  `delivery.launch.requestedSandbox` and `observedSandbox` for the control
  mode. Compare `control.outcome`, the file-change event status and before
  and after digests. Retain the raw inventory and tool result. The report
  simulates freshness, including the moved ref and fixed range.
  [Case instructions](../codex/README.md#replay-the-contributor-proof)

Keep the raw receipts. If a host cannot run a control, retain the refusal
and cite the pinned recorded control separately. Mark the affected
configuration unverified. Stage A needs independent enforcement evidence
for each supported review route and both Codex controls must work in the
same isolation setup. A permission error, an expected stop, a scripted
verdict or a matching ownership record cannot supply that evidence.
