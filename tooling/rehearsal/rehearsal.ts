import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { verifySource } from "../replay/sealedFixture.ts";
import { type ActivationTrace, observeActivation } from "./activation.ts";
import { estimateBudget, maxAttemptsPerTrial, runBudget } from "./budget.ts";
import { compareConditions } from "./comparisons.ts";
import { collectPairs, gradePairs } from "./grading.ts";
import { type CapturedResponse, exportPacket } from "./packets.ts";
import { createPlan, type Trial } from "./plan.ts";
import { createResponse, observeCheck } from "./responses.ts";

const skillSource = readFileSync(
  new URL("../../skills/review-change/SKILL.md", import.meta.url),
  "utf8",
);
const skillBody = skillSource.replace(/^---\n[\s\S]*?\n---\n/u, "").trim();
const executionAssumptions = {
  model: "script",
  effort: "fixed",
  policy: "read-only",
  toolBudget: 1,
};

interface ActivationRecord extends Omit<ActivationTrace, "deliveredContent"> {
  readonly trialId: string;
  readonly contentDigest: string | null;
}

interface RunRehearsalInput {
  readonly hardLimit?: number | undefined;
  readonly isRetryExhaustion?: boolean | undefined;
}

function runRehearsal(input: RunRehearsalInput = {}) {
  const { hardLimit, isRetryExhaustion } = input;
  verifySource(
    fileURLToPath(new URL("../replay/fixture/kit/", import.meta.url)),
  );
  const plan = createPlan();
  const budget = estimateBudget(plan.length);
  const retryTrialId = plan[0]?.trialId;
  const captures: CapturedResponse[] = [];
  const activation: ActivationRecord[] = [];

  const execution = runBudget({
    trials: plan,
    hardLimit: hardLimit ?? budget.hardLimit,
    runAttempt(trial, attempt) {
      if (
        trial.trialId === retryTrialId &&
        (attempt === 1 || isRetryExhaustion)
      ) {
        return "retry";
      }

      const observed = observeActivation({ trial, skillBody });
      activation.push(toActivationRecord({ trial, observed }));
      if (isContentReview(trial)) {
        const trace = observeCheck(trial);
        const response = createResponse(trial);
        captures.push({ trial, trace, response });
      }

      return "response";
    },
  });
  const pairs = collectPairs(captures);
  const grades = gradePairs(pairs);
  const packet = exportPacket(captures);
  const comparisons = compareConditions({
    scheduled: plan.filter(isContentReview),
    grades,
  });

  return {
    packet,
    report: {
      purpose:
        "Synthetic contributor rehearsal. Comparison labels describe scripted outcomes only.",
      executionAssumptions: { ...executionAssumptions },
      budget: {
        ...budget,
        hardLimit: hardLimit ?? budget.hardLimit,
        maxAttemptsPerTrial,
      },
      status: execution.status,
      exhaustedTrialIds: execution.exhaustedTrialIds,
      spent: execution.charges.at(-1)?.reserved ?? 0,
      stoppedAt: execution.stoppedAt,
      charges: execution.charges,
      plan,
      activation,
      pairGrades: grades,
      adjudications: pairs.flatMap(({ defective, clean }) =>
        [defective, clean].flatMap(
          ({ trial, adjudication, openQuestion, disputedClaim }) =>
            adjudication === null
              ? []
              : [
                  {
                    trialId: trial.trialId,
                    openQuestion,
                    disputedClaim,
                    adjudication,
                  },
                ],
        ),
      ),
      comparisons,
    },
  };
}

function isContentReview(trial: Trial) {
  return trial.block === "content" && trial.request === "review";
}

interface ToActivationRecordInput {
  readonly trial: Trial;
  readonly observed: ActivationTrace;
}

function toActivationRecord(input: ToActivationRecordInput) {
  const {
    trial,
    observed: { deliveredContent, ...trace },
  } = input;
  const digest =
    deliveredContent === null
      ? null
      : createHash("sha256").update(deliveredContent).digest("hex");

  return { trialId: trial.trialId, ...trace, contentDigest: digest };
}

export { runRehearsal };
