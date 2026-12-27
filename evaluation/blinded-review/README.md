# Blinded review cases

This folder helps a curator prepare review cases, and helps readers grade review responses without knowing the answers or who wrote them. It is a draft for [issue 7](https://github.com/stefan-karlsson/engineering-pack/issues/7).

Everything here is public practice material. There is no held-out set yet. No real trial has run, and no two people have measured their agreement.

## Words

- **Case**: one change with its requirements. A reviewer sees nothing else.
- **Family**: two cases with the same project, requirements and change description. One change has a planted defect and the other is clean.
- **Key**: what the curator knows about a case, such as the planted defect and its severity.
- **Response**: what one reviewer wrote about one case.
- **Claim**: one numbered statement in a response.
- **Reader**: a person who grades responses.
- **Adjudicator**: a person who settles open questions between readers.
- **Batch**: everything that is fixed before a trial: the plan, the scope, the team and every opaque name.
- **Receipt**: the digest of a file, kept in private by somebody other than the curator.
- **Release**: the record of which reader gets which key, made when every first pass is in.
- **Seal**: one hash of a whole set, published before a trial to show later that nothing changed.
- **Oracle**: a program that runs a change and shows whether the planted defect is there.

## Where to start

| You are                                | Read                                     |
| -------------------------------------- | ---------------------------------------- |
| A reader                               | [grading-guide.md](grading-guide.md)     |
| A curator, trial runner or adjudicator | [custody.md](custody.md), then the guide |
| Changing the commands                  | The checks below                         |

| Path                                                | What it is                                                        |
| --------------------------------------------------- | ----------------------------------------------------------------- |
| `calibration/cases/`                                | Six public cases in three families, one per language              |
| `calibration/responses/`, `calibration/roster.json` | Fifteen made-up responses, with their claims and observed checks  |
| `calibration/answers/`, `calibration/reference/`    | Keys and agreed answers. Readers open them after their first pass |
| `calibration/practice-bar.json`                     | What a pair must reach. A proposal until somebody approves it     |
| `schemas/`                                          | JSON Schema for each file, made from `src/contracts/`             |

One practice key is wrong about one behaviour on purpose, so readers can practise a dispute. A model or a skill author may have seen the practice cases. Never use them to compare reviewers.

## Run the checks

You need Node 24 or 26 and the pinned packages. Run these from the root of the repository:

```sh
node evaluation/blinded-review/checks/run.ts offline
node evaluation/blinded-review/checks/run.ts cases
```

| Check     | What it runs                                | Also needs                   |
| --------- | ------------------------------------------- | ---------------------------- |
| `offline` | Biome, TypeScript and the listed test files | Nothing                      |
| `cases`   | Every practice case against its oracle      | Python 3 and the .NET 10 SDK |

Both are required. Passing one says nothing about the other. Neither needs a network, a model account or credentials, and neither writes to Git. They use a new home and put a `git` that always fails first on the path. Each check looks up only its own tools. A missing tool, or one in another version than `package.json` pins, fails the check.

`pnpm check:git` is separate. It tests `src/git/createRepository.ts`, the only code here that makes commits. Run it only where that is allowed.

`pnpm install --frozen-lockfile` at the root installs these packages too, and `pnpm check` at the root runs both checks.

## Commands

Run `pnpm review-cases` in this folder to see every command. [custody.md](custody.md) shows the order and who gets each result.

JSON Schema cannot hold the rules that compare two fields, such as "a claim that does not hold has no severity". The commands check those rules with Zod.

## Licence and origin

Everything here was written for this project and is offered under Apache-2.0. No example comes from a private source. The licence text belongs at the root of the repository.
