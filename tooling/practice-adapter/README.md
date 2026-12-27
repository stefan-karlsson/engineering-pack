# Carry one answer between practice and the rehearsal

The [blinded grading package](../../evaluation/blinded-review/README.md) and
the [rehearsal](../rehearsal/README.md) settle disputed claims in two formats.
This adapter carries the one answer that both have. It is for public practice
and scripted responses only. No command uses it, nobody has approved it for a
real trial, and the build leaves it out of the distributed files.

It knows the two cases where the rehearsal scripts a dispute, `P3` and `D2`.
Their whole keys are written out in `knownCases.ts`, and a key that differs in
any field is withheld: the verdict, the claim, the consequence, the severity,
the files or anything else. White space at the ends of a text does not count,
because the practice contract drops it. It withholds every other case too. A
new case needs a change there and a review.

## What the 24 answers cover

The rehearsal has 24 disputes: 20 confirmed and 4 rejected. Each one asks if a
finding is confirmed. Practice asks more. When two invented readers grade the
same responses, practice leaves 92 questions open:

| Practice question | Confirmed | Rejected | From the rehearsal |
| --- | --- | --- | --- |
| `standing`: does the claim hold? | 20 | 4 | Yes, 24 answers |
| `severity` | 20 | 4 | No |
| `claimOutcome`: is it in the key? | 20 | 4 | No |
| `detection`: is the defect caught? | 20 | 0 | No |

So 68 answers remain: 60 for the confirmed claims and 8 for the rejected ones.
The adapter lists them in `leftOut` and invents none. Every practice
adjudication stays incomplete until somebody answers them, and
`checkAdjudication` refuses it until then.

## What each direction needs

Both directions take the whole practice case: the roster, the key, both
gradings, the questions that were asked, and who was assigned. The practice
package checks the gradings, and the adapter makes the open questions again.
The next section says what the adapter cannot check.

| Rehearsal | Practice | To practice | To the rehearsal |
| --- | --- | --- | --- |
| `confirmed` | `standing` is `holds` | A reader ties the claim to the defect of the finding | The same, and `claimOutcome` is `in-key` and that defect is `caught` |
| `rejected` | `standing` is `does-not-hold` | Yes | `claimOutcome` is `false-alarm` |
| `undecidable` | `standing` is `unresolved`, or `claimOutcome` is `unsettled` | Withheld | Withheld |

On the way back, the adapter puts the agreed answers and the decisions about the
response together. The practice package must find that they fit both gradings.
The detection of another defect never
confirms a claim, and it does not matter how fully that defect was caught.

`holds` is not the same as `confirmed`. A claim can be true and still not be the
planted defect, but the scorer counts a confirmed finding as that defect, found
in full. So the way back needs more answers than the way there.

A decision that the rehearsal already has must be about the same claim, by the
same person and with the same verdict. Then the reason from practice replaces
its reason. If there is none, practice adds one. Anything else is withheld.

## What it checks and what it takes as given

It checks these itself, against content that no input can change:

- the trial, the disputed finding and the check result, against the script of
  the rehearsal
- the name of the case and the whole key, against `knownCases.ts`
- both gradings, the questions and the answers, against the roster and the key.
  The answers about this one response must also fit together.

The adapter has its own copy of the known keys. Changing a copy from
`createKnownCases`, or a map after it was given to `createAdapter`, has no
effect on an adapter that exists. The script makes new trials and findings on
every call too, so changing what `createPlan`, `createResponse` or
`createDisputes` returned does not change what a finding is compared with. This
guards against mistakes. It is not a defence against other code in the same
process.

It takes these from the caller:

- **Who was assigned.** The names must be the same everywhere, but if somebody
  changes the assignment and every name with it, the adapter cannot tell.
- **Whether the response has more findings, and so the claim number.** Checked
  findings beside the disputed one are accepted if the text, the roster and both
  gradings have them. The number of the disputed finding is its place in the
  given response, not in the script. If another finding comes first, claim 1
  becomes claim 2, and that is accepted when everything says 2. A question, a
  finding or a decision that still says 1 is withheld.
- **Which other responses the case has.** A roster and gradings with only this
  response are accepted. So the adapter cannot show that a whole case was
  graded.
- **Whether the answers about other responses make sense.** They must answer
  the open questions, but only this response is checked as a whole.

A trial needs the frozen batch of the practice package for these.

## When it withholds

The result is `carried` with one decision, or `withheld` with a reason:

- `other-identity`: the case, response, claim or finding is not the scripted
  one, the key is not the known one, the readers or the adjudicator are not the
  assigned people, or the rehearsal has a decision about another claim or by
  somebody else.
- `unsupported`: practice refuses the case or the answers, or the questions are
  not exactly the open ones. A repeated, unknown, missing or changed question
  counts as that. So does a rehearsal question with two equal sides or an empty
  one, and evidence that is invented or contradicted. On the way there one
  reader who says so is enough. On the way back the settled answer decides,
  also when both readers agreed and nobody was asked.
- `ambiguous`: the answers contradict each other, no reader or more than one
  claim is tied to the defect, a reader took the claim for a question or a
  suggestion, the rehearsal already says something else, or the answers have no
  single word in the rehearsal.
- `insufficient-evidence`: nobody could decide, or the reason has fewer than the
  12 characters that the scorer asks for. Characters are counted as Python
  counts them. At the ends, white space and every control character are left
  out. That is stricter than Python, which keeps some of them, such as U+FEFF
  and U+0001. So the adapter can withhold a reason that the scorer accepts, and
  not the other way round.

Leave a withheld dispute open. It earns no credit.

## One judge is not two

The [protocol](../replay/fixture/kit/PROTOCOL.md) of the scorer accepts a finding
without an example only if two different blinded adjudicators each write down
their decision and reason. Nothing here meets that:

- Practice assigns one adjudicator to a case. The adapter carries that one name
  and one reason. It checks the name against the assignment that the caller
  gives. It cannot check who typed.
- The rehearsal's grader adds two fixed names, `script-first` and
  `script-second`, to every decision, because the scorer needs two. They are
  labels in a script. Nobody with those names read anything, and both get the
  same decision and reason.

So a score from a carried decision shows that the formats fit. It does not show
that two people agreed, or that anybody was blinded.

## What the tests show

Two invented readers grade the rehearsal's own packet, and one script label
stands for the practice adjudicator. All 24 decisions go to practice. They come
back the same once the tests add 68 invented answers, and every score of the
rehearsal stays as it was. Another example has two claims and two defects, and
only the detection of the right defect counts. It is not one of the two known
cases, so its tests hand in their own with `createAdapter`. An ordinary call
withholds it.

## Decisions for a maintainer

- Approve the table of what each direction needs. The two formats were written
  apart.
- Decide who the second adjudicator is before a real finding without an example
  can count.
- Decide whether the rehearsal should ask the other questions too. Until then,
  those answers stay on the practice side.
