# Keep the held-out cases apart

A comparison only means something if nobody who writes or runs a reviewer has seen the cases. This page says who may open what, and what must be true before a real trial.

## Current state

**There is no held-out set yet, and nothing here has been used in a real trial.**

An earlier draft set was written on a shared machine, where other agents could reach it and a session log kept a copy. It is practice material and stays that way. Moving it, renaming it, sealing it again or signing it off does not make it unseen. Its counts are not published here, because they describe nothing that will be used.

File permissions, hidden folders and instructions not to look do not separate two processes that run as the same user.

## Who does what

Use opaque identifiers such as `reader-1`. Keep the list of names somewhere else.

| Role                | How many                    | Cases                               | Keys                                         | Which reviewer wrote a response |
| ------------------- | --------------------------- | ----------------------------------- | -------------------------------------------- | ------------------------------- |
| Curator             | 1                           | All                                 | All                                          | Yes                             |
| Trial runner        | A service, or 1 person      | Exported inputs, under opaque names | No                                           | Yes                             |
| Reviewer under test | One fresh session per trial | One                                 | No                                           | Not told                        |
| Reader              | 4, in 2 fixed pairs         | At most one of each family          | After every first pass of the batch          | No                              |
| Adjudicator         | 1                           | Those with an open question         | For those cases, after both readers are done | No                              |
| Skill author        | Any                         | No                                  | No                                           | After scoring                   |

Nobody has two of these roles.

**Six people can run a trial with an automated runner**: a curator, four readers and an adjudicator. The runner is then a service with its own account. What matters is that its account cannot read cases, keys or the batch, that it records what it saw itself, and that both are proven. A person who runs the trials makes seven.

**A recusal needs cover.** With six people, the first recusal of a reader or the adjudicator costs the whole family. A cover pair adds two people and a cover adjudicator adds one, so nine people with an automated runner can continue after one recusal of each kind per family. Cover pairs practise like the others, before the batch is frozen.

Two more tasks need somebody, and they can be done by people outside the trial or as described here:

- **Case reviewer.** Checks the cases before the freeze and did not write them. This person has seen the families, so they never grade them. Count one more person for this work.
- **Receipt keeper.** Keeps the digests that others report. Anyone but the curator can do it, the adjudicator included. They keep them in a private place that shows who wrote what, and that the curator cannot change. Receipts name people and cases, so they never go into a public issue.

## Before a real trial

Each point needs evidence that another person can check.

1. **New families in a separate place.** Write them on another machine, or under an account that skill authors, their agents and their CI cannot use. Prove it with a denied read from an author's account and an allowed read from the curator's account.
2. **Separate the runner from the keys.** The runner's account can read exported inputs and cannot read cases, keys or the batch folder. Prove it the same way.
3. **Human review.** A person who did not write the cases checks that each clean case is clean, each defect is real and the severity follows the guide. They also look for paraphrases and hints that a text search cannot find.
4. **Proof.** Every family passes `prove`. Run it in a sandbox without network and without credentials. The command gives each case a new home and hides the caller's environment, but it does not close the network by itself.
5. **Commitment.** Run `seal` and publish its output before the first trial. It holds one hash of every case, key and oracle plus a random salt, and no count. Do not publish how many cases or defects there are.
6. **Practice.** Each pair, cover pairs included, has practised without open problems, against one bar that was approved first. `freeze` reads that bar once, holds it against the keeper's receipt and grades every pair again with it. Give the keeper a copy of the practice folder too, because it has no receipts of its own. That copy has no hand-over mark, so keep the batch and every hand-over out of it.
7. **Provider terms.** Running a trial sends the cases to a model provider. Confirm that the account's terms keep them out of training. After a run, treat the cases as seen by that provider.
8. **Enough families.** See the last section.

## Freeze the batch

`freeze` fixes these in one file, before the runner gets anything:

- the whole plan, with the condition, the harness and the case revision of every trial
- the scope: every reviewer gets every case of the sealed set, equally often
- the team, who is in which pair, the approved practice bar and the practice record of each pair
- who grades what, drawn at random, with an even share of defective and clean cases per pair
- every opaque name of an input, a case and a response

Before it, the evaluation owner reports the digest of the practice bar they approved. The keeper starts a file with it (`schemas/kept-receipts.schema.json`):

```json
{
  "bar": "sha256:...",
  "batch": [],
  "first": {},
  "second": {},
  "adjudication": {}
}
```

The batch also holds the real path of the practice folder, as `practicePlace`. Every command that reads a batch refuses one without this field. Only such a batch needs a new freeze, because nothing adds the field to an old one. A batch that already has it does not.

`freeze` prints one digest. The curator gives it to the keeper at once, and the keeper adds it to `batch`. Every later command refuses a batch or a bar that does not match.

The keeper adds each digest when the person who made the file reports it. A digest is `sha256:` followed by what `sha256sum <file>` prints. The runner reports `runs`, `record-responses` prints `responses`, `prepare-release` prints `release`, and each reader and adjudicator reports their own files.

## Order of work

`<batch>` stands for `--cases --keys --batch --kept`. Run `pnpm review-cases` to see every option.

| Step | Command                                   | Goes to                              | The keeper gets                |
| ---- | ----------------------------------------- | ------------------------------------ | ------------------------------ |
| 1    | `prove`, then `seal`                      | Everyone: the seal                   | The seal                       |
| 2    | `check-practice`, once per pair           |                                      | The digest of the approved bar |
| 3    | `freeze`                                  | Runner: inputs under opaque names    | The digest of the batch        |
| 4    | The trial                                 | Curator: responses and run records   | The digest of the run records  |
| 5    | `record-responses <batch>`                |                                      | The digest of the responses    |
| 6    | `export-readers <batch>`                  | Each reader: only their own folder   |                                |
| 7    | `hand-in <batch> --pass first`            |                                      | One digest per reader and case |
| 8    | `prepare-release <batch>`                 |                                      | The digest of the release      |
| 9    | `release-keys <batch>`                    | Each reader: the keys of their cases |                                |
| 10   | `hand-in <batch> --pass second`           |                                      | One digest per reader and case |
| 11   | `export-questions <batch>`, once per case | The adjudicator of the case          |                                |
| 12   | `hand-in <batch> --pass adjudication`     |                                      | One digest per case            |
| 13   | `finish <batch>`                          | Others: the counts, after a review   |                                |

**Private results have one place.** `finish` writes them to `private/results-<version>.json` in the batch folder. It takes no other destination. The batch folder belongs to the curator, so never send it, share it or synchronise it. Its permissions keep other accounts out. They do not stop a curator who copies a file somewhere else.

`private/` is for these results only. If it is a link, or holds a hand-over or any other file, `finish` refuses it and leaves it as it is, so move that out first. Results of earlier versions may stay. `finish` checks their names, that they are plain files and that they can be read as UTF-8 text. It does not check what they say, so keep a copy or a digest if that matters. It compares the results of the current version in full. If they are the same, it only closes the folder and the files again, in case somebody opened their permissions.

**Every hand-over has a folder of its own.** `freeze`, `export-readers` and `export-questions` need a new folder that is apart from the cases, the keys, the practice folder, the batch and every earlier hand-over. The commands follow links and write each real path down in `places/`. The batch itself also holds the path of the practice folder, and the keeper's receipt covers it. If the first record in `places/` is missing or differs from it, or if there is a gap, `export-readers`, `export-questions` and `finish` stop. They cannot see that only the newest records are gone. They also put a file named `BLINDED-REVIEW-HAND-OVER.txt` in every folder that is made to be sent, in the folder around the readers' packets and in `released/`. No command makes a hand-over or a batch inside a folder with that file, also after the folder was moved or copied. `finish` refuses too if the batch was moved into one, or into the practice folder. A folder that cannot be checked is refused. A folder without the file is not refused, whatever else is in it.

The commands cannot recognise a hand-over without its mark, such as a copy of only its `cases/` folder. They do not recognise the practice folder either once it is copied or moved, because it has no mark. And they do not see a folder that is swapped while they run. So check what you send.

**Everything else stays private.** Only the salted seal can be published, and later the counts, once a person has checked that they give nothing away. The digests, the messages of the commands and the results in `private/` name people, cases or conditions.

What the commands enforce:

- **What ran is what was planned.** The runner writes down the batch, input, case revision, condition and harness that it saw. Each must match the frozen trial. `finish` takes the labels from the frozen batch and from nowhere else.
- **Two people, two files.** Each reader hands in one file per case under their own name. An empty file, or one file for both, is refused.
- **No key and no count early.** `prepare-release` needs every first pass of the whole batch, complete and equal to its receipt. It writes down which reader gets which key, and for which first pass. `release-keys` needs the keeper's receipt of that record and shows all keys at once in `released/`, one folder per reader. Every later step makes the record again and refuses it, or the keys, if anything differs. `finish` gives no count until every case is settled.
- **One command at a time.** Two commands cannot use a batch together, so nobody is replaced while keys go out. The lock works on a local disk, not on a network drive.
- **Every decision is on file.** `finish` refuses a case with an open question that has no decision.
- **Plain files only.** Links, linked folders, special files, binary files and Git metadata are refused.
- **A search of everything that leaves before the keys.** Every file name and text is searched for the names of cases, defects, trials, inputs, conditions and harnesses. Reviewer inputs are also searched for the sentences of every key. A hit stops the export. It is a text search, so a person must still read the files.
- **Key wording in a response stops for a look.** A good review can use the same words as the key. Find out whether the key leaked, write a `key-text-checked` note and leave the response as it is.

What people must do:

- Never tell a reviewer or a reader that a counterpart exists for the case in front of them, or how many cases are defective. This page is public, so a reader can know that families are pairs. They must not know which side they hold.
- Send each reader only their own folder. The parent folder holds everyone's.
- Take each hand-in from the person themselves, over a channel that shows who sent it. The commands check names and digests. They cannot see who typed.
- Number the claims in a response from 1. If you number claims or remove a name, keep the original and describe the change in the `--notes` file. Use the same rule for every condition.
- Do not let two pairs talk about a family before both cases are settled.
- Log each time someone opens cases, keys or the batch folder: who, when, why.
- Keep the whole batch folder after the trial.

The curator runs the commands, so the kept file only helps if the curator cannot change it. The keeper should run `freeze`, `release-keys` and `finish` with their own copy of it, or watch.

### When a command stops halfway

| Command                              | What to do                                                                                                       |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `freeze`                             | No digest was printed, so nothing is frozen. Delete the new batch and runner folders and freeze again            |
| `recuse`, `retire-family`            | If the next command says that a receipt is missing, give the keeper the digest of the newest file in `versions/` |
| `record-responses`, `hand-in`        | Run it again. If the file already exists, it is whole, and its digest is the one to report                       |
| `prepare-release`                    | Run it again. It gives the same digest                                                                           |
| `release-keys`                       | Run it again. It ends as the same release, and it never makes another                                            |
| `export-readers`, `export-questions` | Delete the new folder and run it again with another folder name                                                  |
| `finish`                             | Run it again. It writes the whole file, or finds that it is there                                                |

Never delete `release.json`, `released/` or `places/`. The commands that need them stop without them.

## When somebody must step aside

Before each hand-out, ask every reader and adjudicator what they have seen. Put a recusal that is known before the freeze in the team file. For a later one, run `recuse`. It makes a new version of the batch, and the keeper gets its digest. Nothing in an earlier version changes.

Between `prepare-release` and the end of `release-keys` nothing can change. Finish the release first.

| What happens                       | Before the keys are out                                                     | After the keys are out                      |
| ---------------------------------- | --------------------------------------------------------------------------- | ------------------------------------------- |
| A reader steps aside               | Their case moves to a pair that has seen neither side. It gets new names    | Nobody can read it blind. Retire the family |
| An adjudicator steps aside         | Another adjudicator takes both cases of the family. The readers' names stay | The same                                    |
| Nobody is left who has not seen it | The command stops. Retire the family                                        | The same                                    |

- Finished work on every other case keeps its names and stays valid.
- `recuse` lists the hand-outs that no longer count. Ask for them back. A file for an old name is refused.
- The old assignment stays in the batch, with the people, the reason and the version. That is how a person who has seen a family is kept away from its other side.
- Run `export-readers --new-since <version>` to send out only the case that moved.
- A new pair can end up with an uneven share of the two sides. Report that.
- The team is frozen. Somebody who was not in it, or did not practise, cannot join a running batch.

**Retire a family** with `retire-family` and a reason. It leaves the counts and stays in the record. Report it, and never put it back in a later set. A replacement is a new family in a new sealed set and a new batch.

## If a case leaks

Stop using the whole family. Record who could have seen it and when. Renaming, editing or moving it does not help. Write a new family, seal again and report the change.

## How many families

The number of families matters, not the number of responses, because repeated runs of one case are not new evidence.

The proposed margin in issue 1 is five percentage points. As a rough guide, if two reviewers differ on one family in five, a 95 percent interval of plus or minus five points needs about 300 families (1.96² × 0.2 / 0.05² ≈ 307). A small set can test the process and show how much results vary. It cannot show that one reviewer is better.
