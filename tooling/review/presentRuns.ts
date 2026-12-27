import { isDeepStrictEqual } from "node:util";
import type { AssessedCheck, Observations } from "./assessCheck.ts";

type Run = AssessedCheck["recordedRuns"][number];

export function presentRuns(
  check: AssessedCheck,
  recorded: Observations,
  current: Observations | undefined,
): string {
  const { name, recordedRuns, currentRuns } = check;
  const runs = [...recordedRuns, ...currentRuns];
  const identities = [
    ...new Set([
      ...recordedRuns.map(({ observation }) => observation.runId).toSorted(),
      ...currentRuns.map(({ observation }) => observation.runId).toSorted(),
    ]),
  ];
  const spansBothSides =
    runs.some(({ observation }) => observation.side === "base") &&
    runs.some(({ observation }) => observation.side !== "base");
  const numbers = identities.length > 1 || spansBothSides ? identities : [];
  const before = describeSnapshot(name, recorded, recordedRuns, numbers);
  const now = describeSnapshot(name, current, currentRuns, numbers);
  if (before === now) {
    return sameRuns(recordedRuns, currentRuns)
      ? `Both snapshots: ${before}.`
      : `Both snapshots show ${before}. The stored records differ.`;
  }

  return `Recorded: ${before}. Current: ${now}.`;
}

export function observationSourceStatus(
  observations: Observations | undefined,
): "unavailable" | "malformed" | undefined {
  return observations ? observations.sourceStatus : "unavailable";
}

function describeSnapshot(
  name: string,
  snapshot: Observations | undefined,
  runs: readonly Run[],
  identities: readonly string[],
): string {
  const sourceStatus = observationSourceStatus(snapshot);
  const descriptions = runs.map(({ observation, isLinked }) => {
    const source = observation.source;
    const link = isLinked ? "linked" : "unlinked";
    const side = observation.side ?? "head";
    const run =
      identities.length > 0
        ? ` run ${identities.indexOf(observation.runId) + 1}`
        : "";

    return `${side}${run} ${observation.outcome} (${source}, ${link})`;
  });
  const grouped = Map.groupBy(descriptions.toSorted(), (label) => label);
  const evidence = [...grouped].map(([label, records]) =>
    records.length > 1 ? `${label} ×${records.length}` : label,
  );
  if (sourceStatus) {
    evidence.push(`source ${sourceStatus}`);
  }
  if (snapshot?.invalidNames.includes(name)) {
    evidence.push("malformed head record");
  }
  if (snapshot?.invalidBaseNames?.includes(name)) {
    evidence.push("malformed base record");
  }
  if (snapshot?.hasUnidentifiedEntries && !sourceStatus) {
    evidence.push("unidentified records");
  }

  return evidence.join(", ") || "no observation";
}

function sameRuns(recorded: readonly Run[], current: readonly Run[]): boolean {
  if (recorded.length !== current.length) {
    return false;
  }

  const unmatched = [...current];
  return recorded.every((run) => {
    const index = unmatched.findIndex((other) => isDeepStrictEqual(run, other));
    if (index < 0) {
      return false;
    }

    unmatched.splice(index, 1);
    return true;
  });
}
