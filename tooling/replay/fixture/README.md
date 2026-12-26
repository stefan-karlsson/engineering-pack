# Development grader fixture

`kit/` holds the audited synthetic cases, prompt material, scorer, oracle and
scripted transport. The TypeScript test verifies the original source manifest
against its pinned digest before running any fixture code. The scripts inside
the kit use their original Python, shell and C. The archived protocol stays in
the source seal. The replay uses the offline checks only.

`reference.sha256` records eight stable outputs that agreed in both audited
reference runs. The test compares new outputs with those digests. The replay
log contains interpreter and SQLite versions, so its digest is checked by the
receipt verifier within each attempt. That verifier also rechecks the eight
bound transport trials and their reader exports.

`challenge.py` is the audit's script for fresh failures, source and receipt
tampering, and targeted changes to grading rules. `ordering_mutations.py`
replays the audit's 17 mutations with a relative fixture location and fails if
one survives. In particular, removing either guard for the ordering workaround
must change the expected evidence label, even if the pair score stays the same.

The fixture uses original development examples and scripted claims. Its
export and adjudication tests use synthetic data. Human grading and material
reserved for independent evaluation have their own process.
