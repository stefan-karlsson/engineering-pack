import type { Trial } from "./plan.ts";

const maxAttemptsPerTrial = 2;
const assumptions = {
  unit: "fictional credits",
  inputTokens: 2_000,
  outputTokens: 500,
  tokensPerRate: 1_000,
  lowInputRate: 1,
  highInputRate: 3,
  lowOutputRate: 2,
  highOutputRate: 6,
  estimatedRetries: 24,
  hardLimit: 4_800,
};

interface Charge {
  readonly trialId: string;
  readonly attempt: number;
  readonly reserved: number;
  readonly result: "retry" | "response";
}

function estimateBudget(trialCount: number) {
  const {
    inputTokens,
    outputTokens,
    tokensPerRate,
    lowInputRate,
    highInputRate,
    lowOutputRate,
    highOutputRate,
    estimatedRetries,
  } = assumptions;
  const lowPerAttempt =
    (inputTokens * lowInputRate + outputTokens * lowOutputRate) / tokensPerRate;
  const highPerAttempt =
    (inputTokens * highInputRate + outputTokens * highOutputRate) /
    tokensPerRate;

  return {
    ...assumptions,
    trialCount,
    lowPerAttempt,
    highPerAttempt,
    lowTotal: trialCount * lowPerAttempt,
    highTotal: (trialCount + estimatedRetries) * highPerAttempt,
  };
}

interface RunBudgetInput {
  readonly trials: readonly Trial[];
  readonly hardLimit: number;
  readonly runAttempt: (trial: Trial, attempt: number) => Charge["result"];
}

function runBudget(input: RunBudgetInput) {
  const { trials, hardLimit, runAttempt } = input;
  if (!Number.isSafeInteger(hardLimit) || hardLimit < 0) {
    throw new Error("The fictional budget must be a nonnegative integer.");
  }

  const { highPerAttempt } = estimateBudget(trials.length);
  const charges: Charge[] = [];
  const exhaustedTrialIds: string[] = [];

  for (const trial of trials) {
    for (let attempt = 1; attempt <= maxAttemptsPerTrial; attempt += 1) {
      const reserved = (charges.length + 1) * highPerAttempt;
      if (reserved > hardLimit) {
        return {
          status: "budget-stopped" as const,
          charges,
          exhaustedTrialIds,
          stoppedAt: { trialId: trial.trialId, attempt },
        };
      }

      const result = runAttempt(trial, attempt);
      charges.push({ trialId: trial.trialId, attempt, reserved, result });
      if (result === "response") {
        break;
      }
      if (attempt === maxAttemptsPerTrial) {
        exhaustedTrialIds.push(trial.trialId);
      }
    }
  }

  return {
    status:
      exhaustedTrialIds.length > 0
        ? ("retries-exhausted" as const)
        : ("completed" as const),
    charges,
    exhaustedTrialIds,
    stoppedAt: null,
  };
}

export { estimateBudget, maxAttemptsPerTrial, runBudget };
