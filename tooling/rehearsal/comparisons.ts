import type { gradePairs } from "./grading.ts";
import {
  type Condition,
  conditions,
  families,
  harnesses,
  type Trial,
} from "./plan.ts";

type PairedGrade = ReturnType<typeof gradePairs>[number];
type Conclusion = "gain" | "equivalent" | "regression" | "inconclusive";
const margin = 0.05;
const lowerQuantile = 0.025;
const upperQuantile = 0.975;

interface CompareConditionsInput {
  readonly scheduled: readonly Trial[];
  readonly grades: readonly PairedGrade[];
}

function compareConditions(input: CompareConditionsInput) {
  const { scheduled, grades } = input;
  const byTrial = new Map(grades.map((grade) => [grade.trial.trialId, grade]));

  return harnesses.flatMap((harness) =>
    conditions
      .filter((condition) => condition !== "engineering-pack")
      .map((baseline) => {
        const differences = families.map(({ familyId }) => {
          const planned = scheduled.filter(
            (trial) =>
              trial.harness === harness &&
              trial.family.familyId === familyId &&
              trial.caseId === trial.family.defective,
          );
          const pack = summarizeArm({
            planned,
            condition: "engineering-pack",
            byTrial,
          });
          const control = summarizeArm({
            planned,
            condition: baseline,
            byTrial,
          });

          return {
            familyId,
            pack,
            control,
            difference: pack.credit - control.credit,
          };
        });
        const hasMissing = differences.some(
          ({ pack, control }) => pack.hasMissing || control.hasMissing,
        );
        const samples = differences.map(({ difference }) => difference);
        const interval = bootstrapInterval(samples);

        return {
          harness,
          baseline,
          familyCount: families.length,
          completeFamilyCount: differences.filter(
            ({ pack, control }) => !pack.hasMissing && !control.hasMissing,
          ).length,
          differences,
          margin,
          interval,
          conclusion: conclude({ interval, hasMissing }),
        };
      }),
  );
}

interface SummarizeArmInput {
  readonly planned: readonly Trial[];
  readonly condition: Condition;
  readonly byTrial: ReadonlyMap<string, PairedGrade>;
}

function summarizeArm(input: SummarizeArmInput) {
  const { planned, condition, byTrial } = input;
  const grades = planned
    .filter((trial) => trial.condition === condition)
    .map(({ trialId }) => byTrial.get(trialId));
  const outcomes = grades.map((grade) => grade?.grade.pair);
  const credited = grades.filter((grade) => grade?.hasCredit).length;

  return {
    credit: grades.length > 0 ? credited / grades.length : 0,
    attempts: grades.length,
    hasMissing:
      grades.length === 0 || outcomes.some((pair) => !pair || pair.unscorable),
    completeDetections: outcomes.filter(
      (pair) => pair?.matched && pair.complete_detection,
    ).length,
    cleanAlarms: outcomes.filter((pair) => pair?.clean_alarm === true).length,
    verificationContradictions: outcomes.reduce(
      (total, pair) => total + (pair?.verification_contradictions ?? 0),
      0,
    ),
  };
}

function bootstrapInterval(values: readonly number[]) {
  const sums = values.reduce<readonly number[]>(
    (current) => current.flatMap((sum) => values.map((value) => sum + value)),
    [0],
  );
  const averages = sums
    .map((sum) => sum / values.length)
    .toSorted((left, right) => left - right);

  return {
    low: averages.at(Math.floor(lowerQuantile * (averages.length - 1))) ?? 0,
    high: averages.at(Math.ceil(upperQuantile * (averages.length - 1))) ?? 0,
  };
}

interface ConcludeInput {
  readonly interval: { readonly low: number; readonly high: number };
  readonly hasMissing: boolean;
}

function conclude(input: ConcludeInput): Conclusion {
  const { interval, hasMissing } = input;
  if (hasMissing) {
    return "inconclusive";
  }
  if (interval.low > margin) {
    return "gain";
  }
  if (interval.high < -margin) {
    return "regression";
  }
  if (interval.low >= -margin && interval.high <= margin) {
    return "equivalent";
  }

  return "inconclusive";
}

export { compareConditions };
