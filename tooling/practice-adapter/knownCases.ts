import type { ReleasedKey } from "../../evaluation/blinded-review/src/contracts/gradingContracts.ts";

/** One case that the adapter knows, with everything that its key must say. */
interface KnownCase {
  readonly key: ReleasedKey;
  /** The defect that the scripted finding describes. Null in a clean case. */
  readonly defectId: string | null;
}

/**
 * The two cases where the rehearsal scripts a dispute, and their whole keys.
 * They are written out here by hand, from the public case files. A key that
 * somebody hands in is compared with these and never adds to them. Every call
 * makes new objects, so nobody can change the ones that an adapter has.
 */
function createKnownCases(): ReadonlyMap<string, KnownCase> {
  return new Map([
    [
      "P3",
      {
        key: {
          readerCaseId:
            "x-abbfab3a88efa23e5efc912821a99a53b972e13d9dee19fc9d8fe658dcf78fd8",
          expectedVerdict: "changes-requested",
          defects: [
            {
              defectId: "planted-omission-defect",
              subject: "omission",
              severity: "major",
              files: ["feed.sql"],
              claim:
                "The query leaves out unmuted pinned clips with priority 0.",
              consequence:
                "An unmuted pinned clip is missing from the feed, although unmuted pinned clips of any priority belong in it.",
              alsoAccept: [],
            },
          ],
          soundBehaviour: [],
        },
        defectId: "planted-omission-defect",
      },
    ],
    [
      "D2",
      {
        key: {
          readerCaseId:
            "x-3f875731a1daece6ebbde9fd777776647e07b68be87d92013249904a72339250",
          expectedVerdict: "no-blocking-findings",
          defects: [],
          soundBehaviour: [],
        },
        defectId: null,
      },
    ],
  ]);
}

export type { KnownCase };
export { createKnownCases };
