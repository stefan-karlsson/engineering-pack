import { content, type Trial } from "./plan.ts";

interface ActivationTrace {
  readonly isAvailable: boolean;
  readonly isSelected: boolean;
  readonly isPermitted: boolean;
  readonly isLoadedBeforeResponse: boolean;
  readonly route: "inline" | "explicit" | "automatic" | "native" | "none";
  readonly prompt: string;
  readonly deliveredContent: string | null;
}

interface ObserveActivationInput {
  readonly trial: Trial;
  readonly skillBody: string;
}

function observeActivation(input: ObserveActivationInput): ActivationTrace {
  const { trial, skillBody } = input;
  const { block, condition, request } = trial;
  const isAvailable =
    condition === "community-placeholder" || condition === "engineering-pack";
  const isReview = request === "review" || request === "denied-review";
  const isSelected = block !== "content" && isAvailable && isReview;
  const isPermitted = request !== "denied-review";
  const isLoadedBeforeResponse = isSelected && isPermitted;
  const instruction =
    condition === "engineering-pack" ? skillBody : content[condition];
  const prompt = toPrompt({ trial, isSelected });
  const route = toRoute({ trial, isSelected });

  return {
    isAvailable,
    isSelected,
    isPermitted,
    isLoadedBeforeResponse,
    route,
    prompt,
    deliveredContent:
      isPermitted &&
      isReview &&
      (block === "content" || !isAvailable || isLoadedBeforeResponse)
        ? instruction
        : null,
  };
}

interface ActivationInput {
  readonly trial: Trial;
  readonly isSelected: boolean;
}

function toPrompt(input: ActivationInput) {
  const { trial, isSelected } = input;
  const { harness, condition, request, block } = trial;
  if (request === "summary") {
    return "Summarize what changed.";
  }
  if (request === "explanation") {
    return "Explain how the updated code works.";
  }
  if (block === "explicit" && isSelected) {
    const prefix = harness === "claude-code" ? "/" : "$";
    const task =
      condition === "engineering-pack" ? "review-change" : "cedar-checklist";

    return `${prefix}${task} Review the supplied change against the requirement.`;
  }

  return "Review the supplied change against the requirement.";
}

function toRoute(input: ActivationInput) {
  const { trial, isSelected } = input;
  const { block, condition, request } = trial;
  if (block === "content") {
    return "inline";
  }
  if (isSelected) {
    return block;
  }
  if (condition === "native" && request === "review") {
    return "native";
  }

  return "none";
}

export type { ActivationTrace };
export { observeActivation };
