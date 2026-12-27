import assert from "node:assert/strict";
import type { ReviewCheck } from "../../review/assessEvidence.ts";
import { handBackCheck } from "../nativeInvocation.ts";
import type { ReviewRoute } from "../prepareReview.ts";
import type { ReviewContext } from "../reviewContext.ts";
import { toProofSettings } from "../reviewSettings.ts";
import type { Case } from "./scenario.ts";
import {
  type ApprovedAssets,
  approveAssets,
  verifyFiles,
} from "./verifyAssets.ts";

interface ProofContextInput {
  readonly assets: ApprovedAssets;
  readonly requirements: readonly string[];
  readonly runtimeVersion: string;
  readonly route: ReviewRoute;
  readonly hasSessionLimit: boolean;
  readonly allowsParentAgent?: boolean;
}

export const projectCheck = "Project verification";

export function toProofContext(input: ProofContextInput): ReviewContext {
  const { assets, requirements, route, hasSessionLimit, runtimeVersion } =
    input;
  const policySha256 = assets.files.get("agents/code-reviewer.md");
  assert.ok(policySha256);

  return {
    requirements,
    sourceSelection: {
      requirements: { source: "Offline fixture", revision: "1" },
      repository: [],
    },
    policySha256,
    packVersion: assets.packVersion,
    packDigest: assets.packDigest,
    runtimeVersion,
    settings: toProofSettings({
      route,
      hasSessionLimit,
      allowsParentAgent: input.allowsParentAgent === true,
    }),
  };
}

export function toProofCheckPlan(name: Case): readonly ReviewCheck[] {
  return [
    { name: handBackCheck, isRequired: true },
    { name: projectCheck, isRequired: name === "untrusted-input" },
  ];
}

export async function readProofAssets(
  stagedFiles: ApprovedAssets["files"],
): Promise<ApprovedAssets> {
  const approved = await approveAssets("/project");
  await verifyFiles("/project/dist", approved.buildFiles);
  await verifyFiles("/work/.claude", stagedFiles);

  return approved;
}
