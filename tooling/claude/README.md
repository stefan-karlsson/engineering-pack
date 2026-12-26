# Claude Code proof

`pnpm build` puts the native skill in `dist/claude/.claude`. The skill, references and legal files are exact copies from the validated portable build. The generated definition under `dist/claude/proof/agents/code-reviewer.md` names the skill and declares Read, Grep and Glob. The proof stages this role separately from the developer's skill. The build lists every file and digest in `dist/provenance.json`.

The proof calculates the approved files and digests from the trusted, read-only pack source before it opens the candidate build. It stages those approved bytes in an empty project and checks the candidate build and staged files again at handoff. A candidate manifest cannot approve a changed role. The committed selector supplies repository identity, the resolved comparison and blob IDs. The requester supplies the approved requirements separately. Local edits are excluded.

For one controlled parent and reviewer pair, the proof correlates each native reply with its transcript role, recorded operation, arguments and call ID. The approved role body identifies the reviewer in the transcript. The Agent reply must succeed and carry the exact reviewer response in its native hand-back frame. The proof checks the format and consistency of the Agent ID shown there. Independent native session identity is outside the proof.

The verifier freezes the parsed proposal and its verification record. The report accepts only the record issued by verification. It rechecks freshness through the original review preparation and compares the complete serialized input, including requirements and settings, with the packet and its recomputed digest. It withholds when the evidence fails those checks. Each returned report owns its nested data. A ref can still move immediately after the final freshness check.

Changed text must be UTF-8. Submodule entries supply pointers. The proof checks the UTF-8 byte length of the actual serialized prompt argument or Agent input, including JSON escaping, against a conservative 96 KiB launch budget. It rejects missing blobs, unsupported content and oversized arguments before running Claude Code. The proof has no read interface for unchanged consumers or verifier for running reviewed code.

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
| `stale`, `mismatched-result` | A moved head or a result for another input yields a withheld report without a verdict. |
| `report-binding` | Two real selector ranges confirm that a clean packet cannot clear the defective range or a moved range supplied with the other range's genuine current freshness. This case does not launch Claude Code. |
| `report-snapshot` | Repeated current and stale reports keep their original JSON when the preparation, observed proposal or another report changes. This case does not launch Claude Code. |
| `report-observation` | Edits to the verified proposal or its record fail before the report call, during its freshness check and after return. Replacing the record with a copy cannot clear a review. This case does not launch Claude Code. |
| `ambiguous`, `missing`, `missing-blob`, `binary`, `oversized` | These cases stop before launching Claude Code and give a specific reason. |

A successful case means the driver observed its expected outcome, including an expected rejection. The endpoint's response and the outer sandbox are test controls. They do not enforce permissions in a real installation. The direct and regular independent routes remain unavailable. The trial does not measure natural-language skill selection or review quality.
