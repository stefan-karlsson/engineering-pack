# Rehearse a comparison with scripted responses

Run this contributor exercise to check the comparison procedure end to end.
It uses public development fixtures and scripted responses, including both
scripted readers and a scripted adjudicator. The two harness names label
test conditions. The exercise makes zero model calls. All results, including
the gain and equivalence labels, describe the scripts.

## Run it

Use Node 24 or 26 and Python 3 on Linux. Prepare the development dependencies
with a policy-verified offline cache as described in
[Check a draft offline](../../CONTRIBUTING.md#check-a-draft-offline).
From the pack root, run these commands in a disposable copy with a private
home and no network access.

```sh
umask 077
node tooling/rehearsal/main.ts > rehearsal-report.json
node tooling/rehearsal/main.ts --packet > reader-packet.json
node tooling/rehearsal/main.ts --budget 17 > budget-stop.json
node tooling/rehearsal/main.ts --exhaust-retries > retries-exhausted.json
node --test tooling/rehearsal/*.test.ts
```

The report and packet are deterministic. Keep the report private. The packet
command emits a JSON bundle with the reader index and the text files it
references. The budget example charges 9 fictional credits for the first
attempt, then stops at the retry. The full run charges 4,545 credits across
504 scheduled trials and one retry. The exhaustion example uses both attempts
on the first trial and continues with the remaining trials. Its report records
the exhausted trial and excludes the missing response from paired scoring.

## Read the results

- **Order.** Stock, native, short prompt, project rules alone, the invented
  Cedar Checklist and Engineering Pack run within each harness. Cedar stands
  in for a community alternative that a later pilot would review. Six orders
  balance position and immediate predecessors within each harness and block.
  Each case family appears twice per block, with the clean and defective
  changes alternating first.
- **Delivery.** The content block uses the same inline delivery for each
  condition, including scripted native instructions. The explicit block
  records a named request where the condition supplies a skill. The automatic
  block records selection from a natural request. The simulated loader
  records availability, selection, permission and whether content arrived in
  time. Look for summary and explanation requests that stay unloaded and
  review requests that are selected but denied. The [installed journey](../stage-a/README.md#run-the-installed-journey)
  observes real client requests with local scripted responses. Neither
  exercise measures a model's choice.
- **Reader packet.** Inspect the case files and response text under independent
  case and response names. The index follows the public issue 7 reader index
  shape. Every claim number in the index points to the same numbered line
  in the response. A null observation means
  missing trace. An empty list means the script completed without a check.
  Export projects an allowlist and rejects known disclosure terms. The fixture
  and identifiers are reproducible from public inputs. The packet tests the
  export boundary only.
- **Paired outcomes.** The content block supplies the quality pairs. Look for
  the missed age requirement, the rejected alarm on the sound feed, and the
  confirmed priority-zero omission. The report shows the open question before
  its scripted decision, with the adjudicator ID. The adapter checks the
  case, response, claim number and exact finding before passing a decision
  to the scorer. A missing trace makes a pair inadmissible. A
  contradicted verification claim or invalid citation bars credit even when
  the response detects a defect.
- **Uncertainty.** Each comparison averages repeat outcomes within the feed,
  ages and duration families. The report enumerates all resamples of the three
  family differences with replacement and takes the outer 2.5% and 97.5%
  empirical quantiles. The margin is five percentage points. For example, the
  native comparison spans 0 to 1 and is inconclusive. An incomplete pair
  contributes zero credit and forces the affected comparison to be
  inconclusive. With three development families these intervals illustrate
  the calculation only.

## Cost example

Assume 2,000 input tokens and 500 output tokens per attempt. Use fictional
rates of 1 to 3 credits per thousand input tokens and 2 to 6 per thousand
output tokens. The estimate ranges from 1,512 credits with no retries to
4,752 credits with 24 estimated retries. The runner allows two attempts per
trial, reserves 9 credits before each attempt and stops before the next
reservation would exceed the 4,800-credit limit. These are arithmetic inputs
and local simulation limits.

## Integration limits

The adapter checks the seal and calls the existing development grader for
findings, check claims and pair matching. Its sample table, trace events and
receipts are scripted. The separate [sealed replay](../../CONTRIBUTING.md#replay-the-development-grader)
checks observed execution and receipt binding. The rehearsal uses the public
issue 7 packet, question and decision shapes locally. It has no import from
that draft and exercises neither its roster workflow nor key release.
Real readers, genuinely blind packets, fresh task families, runtime checks,
pricing and any approval to spend belong to a separate evaluation.
