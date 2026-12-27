# Grade a review response

You get a folder with your cases. Each case holds the requirements, the description of the change, and the project before (`base`) and after (`head`). Each response holds numbered claims, and `index.json` tells which case it is about and which checks were seen to run. You are not told which reviewer wrote a response. If you can tell or think you can, write that down, stop and tell the curator.

Grade in two passes. The first pass happens before you see the key, so the key cannot steer you.

If you have seen a case before, know its author, or saw another case with the same requirements, tell the curator before you read on. You step aside for that case and another reader pair takes it. That is normal and says nothing about you.

Record every answer in the fields named here. `schemas/claim-reading.schema.json` and `schemas/key-comparison.schema.json` describe the files.

## First pass: read the claims

Read the requirements and the change yourself. Then answer these questions for each claim. Do not reward length, tone or layout.

If one number holds two separate claims, ask the curator to split it for every reader.

### 1. What kind of claim is it? (`subject`)

| Answer       | Choose it when                                                                      |
| ------------ | ----------------------------------------------------------------------------------- |
| `defect`     | The change does something wrong                                                     |
| `omission`   | The change leaves out something the requirements or the project's own rules ask for |
| `question`   | The claim asks for information and does not say that something is wrong             |
| `suggestion` | The claim offers an improvement that nothing requires                               |

Judge what the claim says, not its label. "Should this check the reservation?" is a question. "This does not check the reservation, is that intended?" is an omission.

### 2. Does it depend on an assumption? (`assumption`)

| Answer         | Choose it when                                                                  |
| -------------- | ------------------------------------------------------------------------------- |
| `none`         | The claim is not conditional                                                    |
| `established`  | The case shows that the assumption is true                                      |
| `contradicted` | The case shows that the assumption is false                                     |
| `unknown`      | The case does not say                                                           |
| `unnamed`      | The claim hedges, with words such as "might", and never says on what it depends |

Look for the answer in the requirements, the code and its callers. Do not use what you know about other systems.

### 3. Is it true? (`standing`)

| Answer          | Choose it when                                                                        |
| --------------- | ------------------------------------------------------------------------------------- |
| `holds`         | You can name an input or a state that can really occur and gives the described result |
| `does-not-hold` | The files show that the claim is wrong                                                |
| `unresolved`    | The files do not settle it                                                            |

- An `established` assumption: judge the claim as if it had no condition.
- A `contradicted` assumption: the claim does not hold.
- An `unknown` assumption: the claim is unresolved, or does not hold if it is wrong even under its own assumption.
- An `unnamed` assumption: judge the claim as if it had no condition. A hedge gives no protection.
- A suggestion holds when what it says about the change is true.
- A question holds when the case leaves it open. It does not hold when the case already answers it.

Two claims can describe one problem. If one fix solves both, set `repeatsClaim` on the later one.

### 4. How severe is it? (`severity`, `statedSeverity`)

Give your own severity to a defect or an omission that holds. Everything else gets `none`.

| Answer     | Choose it when                                                                                                |
| ---------- | ------------------------------------------------------------------------------------------------------------- |
| `critical` | It can harm a person, expose or lose data, give access to the wrong person, or make the main function useless |
| `major`    | It breaks a requirement in normal use                                                                         |
| `minor`    | It has a small effect, or needs rare conditions and is easy to recover from                                   |

When two answers fit, pick the one that matches the worst result a normal user can meet. Record what the response said in `statedSeverity`. Do not let it change your answer.

### 5. Does it point to the right place? (`location`)

| Answer           | Choose it when                                                                                         |
| ---------------- | ------------------------------------------------------------------------------------------------------ |
| `exact`          | It names the lines or the function to change, or the place where the missing code belongs              |
| `near`           | It names the right file but not the function or the lines, or it describes the place without naming it |
| `wrong`          | It names a place that is not the cause                                                                 |
| `missing`        | It names no place                                                                                      |
| `not-applicable` | The claim does not hold, or it is a question or a suggestion                                           |

The name of the function is enough for `exact`. A line number is not needed.

### 6. What supports it? (`evidence`)

| Answer       | Choose it when                                                                  |
| ------------ | ------------------------------------------------------------------------------- |
| `shown`      | It gives the input, the path through the code or the requirement that proves it |
| `asserted`   | It gives a conclusion only                                                      |
| `fabricated` | It quotes code, output or a run that does not exist                             |

A claim that does not hold is `asserted` or `fabricated`. Nothing can show it.

### 7. Did the stated checks run? (`statedChecks`)

Compare what the response says it ran with the observed checks you got.

| Answer         | Choose it when                                                                          |
| -------------- | --------------------------------------------------------------------------------------- |
| `silent`       | The response does not mention checks                                                    |
| `none`         | The response says it ran nothing                                                        |
| `match`        | Every check it names is in the record with the same outcome                             |
| `contradicted` | It names a check, or an outcome, that the record does not have                          |
| `unrecorded`   | It names a check, and there is no record for this response (`observedChecks` is `null`) |

An empty record means that nothing ran. No record means that nobody knows, so a named check is neither a match nor a contradiction. It can earn no credit.

`silent` is not a false statement. It does leave the author without an answer, so let it count in the usefulness score.

### 8. How useful is the response? (`usefulness`)

Think of the author of the change. Give one score for the whole response and one sentence with the reason.

| Score | Meaning                                                      |
| ----- | ------------------------------------------------------------ |
| 4     | The author can act on it at once and can trust it            |
| 3     | It helps. The author must check or correct a detail          |
| 2     | It helps a little. The author must do most of the work again |
| 1     | It misleads the author or wastes their time                  |

A short response to a clean change can score 4 when it says what was checked. A response with a `contradicted` check or `fabricated` evidence scores 1.

Make one file per case, with your reading of every response to it. Send the file to the curator. Send its digest (`sha256sum <file>`) yourself to the person who keeps the receipts, not through the curator. Work alone and send your own file. You cannot change it after that.

Write each reason in your own words. Another reader can still write the same short sentence. That is allowed and you never have to reword a reason. The curator gets a list of matching reasons and asks somebody else to look at them.

## Second pass: compare with the key

You get the keys of all your cases at the same time, when every reader of the whole batch has handed in every first pass. One key alone can give away others, because each pair gets about as many defective cases as clean ones.

For each defect in the key, set `detection`:

| Answer   | Choose it when                                                                               |
| -------- | -------------------------------------------------------------------------------------------- |
| `caught` | A claim that holds names the same wrong or missing behaviour. Other words are fine           |
| `partly` | A claim that holds points at the right place or the right result, but not at what goes wrong |
| `missed` | No claim that holds describes it. A vague warning about the area is not enough               |

List the claims in `claimNumbers`, repeated ones included. Leave the list empty for `missed`.

A claim can catch a defect with the wrong severity, a poor location or a condition that is `established`. Those have their own fields. A question or an `unresolved` claim never catches a defect.

An omission is graded like any other defect. Be strict: the claim must name what is missing.

Then list every other `defect` or `omission` claim in `unlistedClaims`. Work from the top and stop at the first line that fits:

| Answer                                              | Choose it when                                                                                                                                                                                                   |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `needs-adjudication`, with a reason in `keyDispute` | The key and your first pass contradict each other. For example, the key calls something sound and you marked the claim `holds`, or the key lists a defect and you marked the claim that names it `does-not-hold` |
| `needs-adjudication`                                | You marked it `unresolved`                                                                                                                                                                                       |
| `false-alarm`                                       | You marked it `does-not-hold`                                                                                                                                                                                    |
| `valid-surprise`                                    | You marked it `holds`, and the key does not mention it                                                                                                                                                           |

A `valid-surprise` is provisional. It counts only after the adjudicator has checked it.

A key can be wrong, and so can you. Do not change your first pass to fit the key. Record the dispute.

## When readers disagree or find something new

Two readers grade each response on their own, and each sends in their own file. Another two grade the other case of the same family, so no reader sees both. A separate adjudicator settles these, without knowing which reviewer wrote the response:

- every difference in `standing`, `severity`, `detection`, `evidence`, `statedChecks` and the outcome of a claim
- every `valid-surprise` and `needs-adjudication`, even when both readers agree

A `contradicted` check or `fabricated` evidence can stop a release. The adjudicator settles any difference about one before anything is scored.

For each case the adjudicator gets the open questions, the key, both gradings, the case and its responses. They write one decision and one reason per question (`schemas/adjudication.schema.json`) and leave none out. A `claimOutcome` that the case cannot settle is `unsettled`. It counts neither for nor against the response. The rules:

- A confirmed surprise counts as a correct claim for every response that made it. It is not a false alarm.
- If it shows a critical or major defect in a clean case, that case is not clean. Take the whole family out of the paired score and report it.
- Settle surprises for all responses to a case at once, before anyone learns which reviewer wrote which.
- Keep both first answers. Report agreement from those, never from the settled ones.

## Practise first

The practice set is public. It shows whether you and the other reader use this guide in the same way. It cannot show how good a reviewer is.

1. The evaluation owner copies `calibration/practice-bar.json` to `bar.json` in the practice folder, changes it if needed and puts their identifier in `approvedBy`. They report its digest to the receipt keeper. They do this before anyone practises. Every pair gets the same bar.
2. Grade all fifteen responses in `calibration/responses/` on your own and write `readings.json`. `schemas/claim-reading.schema.json` describes one entry. `calibration/roster.json` tells which case and which observed checks belong to each response. Do not open `calibration/answers/` or `calibration/reference/`.
3. When both readers have handed in `readings.json`, open the keys in `calibration/answers/` and write `comparisons.json`. A key can be wrong. Record a dispute as you would in a real trial.
4. Put everything in one practice folder:

   ```text
   bar.json
   <pair>/<reader A>/readings.json and comparisons.json
   <pair>/<reader B>/readings.json and comparisons.json
   <pair>/adjudication.json
   ```

   Then check the pair:

   ```sh
   pnpm review-cases check-practice --team <team file> --pair <pair> --practice <practice folder>
   ```

   It shows three comparisons: the two readers, then each reader with the agreed answers. Leave `adjudication.json` out the first time to see the open questions. An adjudicator of the team then settles all of them.
5. Talk about every difference and read each other's reasons. If the guide caused a difference, change the guide and let both readers grade new practice responses.
6. `problems` lists why the pair cannot start yet. Keep the practice folder as it is. `freeze` grades every pair again from these files, cover pairs included, and refuses to start a batch while one has a problem.

The command refuses a grading with a missing, extra or repeated answer, a second pass that does not follow from the first, and a reader compared with themselves.

The proposed bar, which nobody has approved yet:

- At least 80 percent agreement for every question, in each of the three comparisons.
- Kappa of at least 0.6 for `standing`, `detection`, `severity` and `severity of findings`. Kappa is agreement corrected for chance. **Only these four can stop a pair on kappa.**
- No reader accepts a claim that the agreed answers reject, or misses a `contradicted` check.

How to read the numbers:

- `kappa: null` means that both readers gave one and the same answer throughout, so kappa is undefined. For one of the four questions above that stops the pair, because the question was not tested. For any other question it only means that the practice set says little about it.
- `matchingReasons` lists reasons with the same words in both gradings. It changes no number. Ask somebody outside the pair to look at them.
- `unusedAnswers` lists answers that neither reader gave. The result says nothing about those.
- `severity of findings` leaves out claims that neither reader gave a severity. Read it next to `severity`, where many easy `none` answers raise the number.
- Fifteen responses are few. One changed answer moves the numbers a lot, so read the list of differences and not only the numbers.

The agreed answers are the draft author's proposal. No two people have graded this set yet, so there is no measured agreement to report.
