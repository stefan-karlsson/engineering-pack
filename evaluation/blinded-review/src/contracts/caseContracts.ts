import * as zod from 'zod';

const Identifier = zod.string().regex(/^[a-z0-9][a-z0-9-]*$/);
const Text = zod.string().trim().min(1);
const Digest = zod.string().regex(/^sha256:[0-9a-f]{64}$/);
const Severity = zod.enum(['critical', 'major', 'minor']);
const Verdict = zod.enum([
  'changes-requested',
  'no-blocking-findings',
  'inconclusive',
]);
const Language = zod.enum(['typescript', 'csharp', 'python']);
const Track = zod.enum(['domain', 'code']);

/** A defect the curator put in a case and proved by running it. */
const PlantedDefect = zod.strictObject({
  /** At least three words, so it cannot turn up in a response by chance. */
  defectId: zod.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+){2,}$/),
  subject: zod.enum(['defect', 'omission']),
  severity: Severity,
  files: zod.array(Text).min(1),
  claim: Text,
  consequence: Text,
  alsoAccept: zod.array(Text),
});

const SoundBehaviour = zod.strictObject({ claim: Text, reason: Text });

/** What the curator knows about one case. Never part of a reviewer input. */
const CaseKey = zod
  .strictObject({
    caseId: Identifier,
    familyId: Identifier,
    language: Language,
    track: Track,
    expectedVerdict: Verdict,
    defects: zod.array(PlantedDefect),
    soundBehaviour: zod.array(SoundBehaviour),
  })
  .refine(
    (key) =>
      key.defects.some((defect) => defect.severity !== 'minor') ===
      (key.expectedVerdict === 'changes-requested'),
    'A critical or major defect, and nothing else, expects changes-requested.',
  )
  .refine(
    (key) => isWithoutRepeats(key.defects.map(({ defectId }) => defectId)),
    'Each defect identifier appears once.',
  );

/** Digests of the four parts of a case, so two people can compare a case. */
const Snapshot = zod.strictObject({
  requirements: Digest,
  change: Digest,
  base: Digest,
  head: Digest,
});

/** Published before the first trial. It shows no count. */
const CaseCommitment = zod.strictObject({ seal: Digest });

/** Counts of the families that were graded. Shown when all is settled. */
const CaseCounts = zod.strictObject({
  retiredFamilies: zod.int(),
  families: zod.int(),
  cases: zod.int(),
  defectiveCases: zod.int(),
  cleanCases: zod.int(),
  familiesByLanguage: zod.record(Language, zod.int()),
  familiesByTrack: zod.record(Track, zod.int()),
});

function isWithoutRepeats(values: readonly unknown[]) {
  return new Set(values).size === values.length;
}

type CaseKey = zod.infer<typeof CaseKey>;
type Snapshot = zod.infer<typeof Snapshot>;
type CaseCommitment = zod.infer<typeof CaseCommitment>;
type CaseCounts = zod.infer<typeof CaseCounts>;

export {
  CaseCommitment,
  CaseCounts,
  CaseKey,
  Digest,
  Identifier,
  isWithoutRepeats,
  PlantedDefect,
  Severity,
  Snapshot,
  SoundBehaviour,
  Text,
  Verdict,
};
