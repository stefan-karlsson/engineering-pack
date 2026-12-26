import { z } from "zod";

const maxNameLength = 64;
const maxDescriptionLength = 1024;
const maxCompatibilityLength = 500;

/**
 * The frontmatter fields of the Agent Skills specification that this pack uses.
 * `allowed-tools` is left out on purpose: a portable skill grants no permissions.
 * No rule changes a value, because the file ships as it was written.
 */
export const SkillMetadata = z.strictObject({
  name: z
    .string('Add a "name" in text, such as "name: review-change".')
    .regex(
      /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
      'Write "name" in lowercase letters and digits, with single hyphens between words.',
    )
    .max(maxNameLength, `Shorten "name" to ${maxNameLength} characters.`),
  description: z
    .string(
      'Add a "description" in text that says what the skill does and when to use it.',
    )
    .regex(
      /\S/,
      'Fill in "description": say what the skill does and when to use it.',
    )
    .refine((text) => hasAtMost(text, maxDescriptionLength), {
      error: `Shorten "description" to ${maxDescriptionLength} characters, spaces included.`,
    }),
  license: z.literal("Apache-2.0", 'Set "license" to "Apache-2.0".'),
  compatibility: z
    .string('Write "compatibility" as text.')
    .regex(/\S/, 'Fill in "compatibility" or remove it.')
    .refine((text) => hasAtMost(text, maxCompatibilityLength), {
      error: `Shorten "compatibility" to ${maxCompatibilityLength} characters, spaces included.`,
    })
    .optional(),
  metadata: z
    .record(z.string(), z.string('Put every "metadata" value in quotes.'), {
      error: 'Write "metadata" as names with values in quotes.',
    })
    .optional(),
});

export type SkillMetadata = z.infer<typeof SkillMetadata>;

/** Counts characters as a reader does, so an emoji is one and not two. */
function hasAtMost(text: string, length: number): boolean {
  return [...text].length <= length;
}
