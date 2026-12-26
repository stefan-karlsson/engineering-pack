import type { PackFile } from "./PackFile.ts";

/** A checked skill: its folder, such as `skills/review-change`, and its files. */
export interface Skill {
  readonly name: string;
  readonly folder: string;
  readonly files: readonly PackFile[];
}
