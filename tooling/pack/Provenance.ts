import { z } from "zod";

/**
 * What provenance.json says about a pack. This is an internal format and can
 * change in any version. It uses only rules that a JSON Schema can also state.
 * Such a rule cannot parse a URL, so reading package.json checks that.
 */
export const Provenance = z.strictObject({
  name: z.string().regex(/\S/, 'Fill in "name".'),
  version: z
    .string()
    .regex(
      /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]+)?$/,
      'Write "version" as three numbers with dots, such as 1.2.3.',
    ),
  source: z.string().regex(/^https:\/\/\S+$/),
  license: z.literal("Apache-2.0", 'Set "license" to "Apache-2.0".'),
  files: z
    .array(
      z.strictObject({
        path: z
          .string()
          .regex(
            /^(?:skills\/\S+|claude\/\.claude\/skills\/review-change\/\S+|codex\/(?:\.agents\/skills\/review-change\/\S+|\.codex\/review-change\.sh)|claude\/proof\/agents\/code-reviewer\.md)$/,
          ),
        sha256: z.string().regex(/^[0-9a-f]{64}$/),
      }),
    )
    .min(1),
});

export type Provenance = z.infer<typeof Provenance>;
