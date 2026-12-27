# Reproduce the Stage A checks

The offline checks show what the installed files do on a pinned Linux
configuration. Stage A remains incomplete. Independent committed review is
disabled in both clients.

| Route | Claude Code 2.1.357 | Codex CLI 0.174.0 |
| --- | --- | --- |
| Manual review of a supplied diff | Use `/review-change` in a trusted session with the approved requirements and diff. Review uses that session's permissions. | Use `$review-change` with the same inputs and session checks. |
| Manual review of two explicit commits | Use `/review-change` with the base, head and agreed requirement. The skill reads the selected Git objects under the current session permissions. | Use the supplied-diff route. |
| Scripted delivery after native install and restart | Fixture observed the project skill and the exact reference through Read. | Fixture observed the project skill. The reference matched on disk. Nested Bubblewrap refused the in-client read. A successful native read remains unobserved on this host. |
| Regular independent review of a committed change | Disabled. The contributor reviewer role is absent from the installed project. | Disabled. The installed launcher exits 3 before it starts a session. |
| Independent enforcement in a contributor fixture | The delegated proof exercises a writable parent and restricted reviewer in its test setup. The regular installed route still lacks enforcement evidence. | The read-only write was denied. Its matched workspace-write control did not create the file. Enforcement remains unqualified. |

Claude Code on Linux also supports [manual committed intake](../distribution/first-use.md#review-two-commits-in-claude-code).
The scripted replay checks the installed handoff, the native Bash results and
the last Git reading. The manual skill depends on the session following its
instructions. Use the [first-use steps](../distribution/first-use.md) to check
permissions before entering real material.
Interactive activation, natural-language selection, summary behaviour with a
model, authenticated review quality and the first-use time target remain
unverified. macOS, Windows, WSL,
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
then opens both clients against fixed local responses. Each launch uses a
fresh client home. All requests use the same [invented diff and requirement](../distribution/first-use.md#first-review-example).
Read the receipts by stage.

| Request | Claude Code | Codex CLI |
| --- | --- | --- |
| Explicit review | Startup offers the skill and slash command. The first request contains the command arguments and expanded project skill. The scripted Read returns the project reference. | The first request advertises the description and includes the submitted prompt and full skill with its project path. The scripted reference read stops at the nested Bubblewrap refusal on this host. |
| Natural review | The first request contains the plain prompt and a name-only skill listing. The endpoint scripts a `Skill` call. The next request contains the linked launch result and the exact installed body. | The first request contains the plain prompt and skill description. The endpoint scripts a read of the installed `SKILL.md`. The linked tool result stops at the nested Bubblewrap refusal. |
| Summary only | The first request contains the summary prompt and the same listing. The endpoint returns its terminal marker with no tool call. | The first request contains the summary prompt and the same description. The endpoint returns its terminal marker with no tool call. |
| Same natural review after removal | Startup and the first request omit the skill. The endpoint returns its terminal marker. | The first request omits the skill. The endpoint returns its terminal marker. |

The initial natural review and summary requests contain no full skill body.
The script chooses every tool call and terminal reply. Those choices do not
measure whether a model would select the skill or keep its reply to a summary.

The journey also replaces the pack in one project with an invented update,
rejects the old approval pin and reopens each project to check which version
loads. It checks natural review and summary on the updated revision before
removing that exact revision. The removal control repeats the natural prompt
with the same launch permissions in the same project and a fresh home. It
checks for the full approved body across adjacent text blocks within each
logical message, even without a path or inventory entry. It also checks
that the saved review notes survive. Keep the
JSONL receipts. Each project stage gives the route and approved version and
pin. The removal receipt identifies the version removed. Client receipts
give the initial inventory entry, user message digest, skill body path and
digest when delivered, and the scripted choice. For a tool exchange they
check the unchanged preceding messages and match the exchange to the
launched client's native events. Initial context checks pin Claude's Git and
attribution reminders for the fixture. They check Codex's project path,
read-only environment and permission text, and allow the native UTC date to
vary. The fixture checks the request session or turn identity in memory. The receipt records the verified binding without
retaining those identifiers. The Claude Read receipt records the decoded
result digest. The Codex receipt records the command's exit code and full
output digest. The exact pinned Bubblewrap refusal gets a fixed outcome
label. The receipt contains no command output text. The installed files
have their own disk digests. Exit zero means the expected trace completed.
The final record still reports independent committed review as blocked.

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
