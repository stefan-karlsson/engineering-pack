# Where the material comes from

| Material | Origin | Licence |
| --- | --- | --- |
| `skills/`, `tooling/` and the guides | Written for this repository. The requirements come from [issue 1](https://github.com/stefan-karlsson/engineering-pack/issues/1) and [issue 2](https://github.com/stefan-karlsson/engineering-pack/issues/2). Those for `tooling/selection/` come from [issue 3](https://github.com/stefan-karlsson/engineering-pack/issues/3). The Claude Code integration and its proof address [issue 8](https://github.com/stefan-karlsson/engineering-pack/issues/8). | Apache-2.0 |
| Codex protocol literals and quoted tool diagnostics in `tooling/codex/proof/` | Observed from [OpenAI Codex CLI](https://github.com/openai/codex) 0.174.0 in the isolated fixture. The verifier pins digests of the native inventory and permission text. The captured descriptions stay outside the source tree. Unit-test descriptions are invented for this repository. | Apache-2.0 |
| The feed code and requirements in the example reviews and `tooling/examples/` | Made up for this repository. | Apache-2.0 |
| The Git history of a clip feed in `tooling/selection/testing/history/` | Made up for this repository as test material. Its commits, files and author are invented, and nothing comes from a real repository. | Apache-2.0 |
| `tooling/replay/` | The replay driver was written for this repository. The fixture and audit challenges come from the audited offline development grader integrated in [issue 4](https://github.com/stefan-karlsson/engineering-pack/issues/4). The cases, prompts and scripted responses were written for that experiment. | Apache-2.0 |
| `evaluation/blinded-review/` | Written for this repository. The requirements come from [issue 7](https://github.com/stefan-karlsson/engineering-pack/issues/7). The practice cases, keys, responses and agreed answers are made up. Nothing comes from a private source, and no user receives this folder. | Apache-2.0 |
| `LICENSE` | The [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0.txt), unmodified. | Not applicable |

AI agents drafted the material written for this repository, under Stefan Karlsson's direction. Changes undergo review.

The metadata rules in `tooling/pack/SkillMetadata.ts` follow the [Agent Skills specification](https://agentskills.io/specification). No text was copied from it.

The npm packages in the `package.json` files are used only to check and build the pack and to run the practice tools. They are not part of what users receive.

When you add material from somewhere else, add a row with its origin and licence in the same change, and keep its copyright notices. Do not add internal code, customer data or private prompts.
