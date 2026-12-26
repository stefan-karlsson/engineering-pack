import { z } from "zod";

export const reviewerTools = Object.freeze(["Glob", "Grep", "Read"] as const);
const allowedTools = Object.freeze([
  "Write",
  "Edit",
  "Bash",
  "Read",
  "Grep",
  "Glob",
  "Agent",
] as const);
const readSessionTools = Object.freeze(["Read", "Grep", "Glob"] as const);
const delegatedSessionTools = Object.freeze([
  ...readSessionTools,
  "Agent",
] as const);

const SettingsShape = z.strictObject({
  route: z.enum(["explicit", "direct", "delegated"]),
  permissionMode: z.literal("dontAsk"),
  settingSources: z.literal("project"),
  reviewerTools: z.array(z.enum(reviewerTools)),
  hasSessionLimit: z.boolean(),
  launch: z.strictObject({
    allowedTools: z.array(z.enum(allowedTools)),
    sessionTools: z.array(z.enum(delegatedSessionTools)).optional(),
    model: z.string(),
    isMcpConfigStrict: z.literal(true),
    persistsSession: z.literal(false),
  }),
});

export const ReviewSettings = SettingsShape.refine(isApprovedReviewSettings, {
  message:
    "Restore the complete approved launcher profile for the selected route. Check the reviewer tools and session limits in the proof lab.",
  path: ["launch"],
});
type ParsedSettings = z.infer<typeof SettingsShape>;
export interface ReviewSettings
  extends Omit<ParsedSettings, "reviewerTools" | "launch"> {
  readonly reviewerTools: Readonly<ParsedSettings["reviewerTools"]>;
  readonly launch: LaunchSettings;
}

type ParsedLaunch = ParsedSettings["launch"];
interface LaunchSettings
  extends Omit<ParsedLaunch, "allowedTools" | "sessionTools"> {
  readonly allowedTools: Readonly<ParsedLaunch["allowedTools"]>;
  readonly sessionTools?:
    | Readonly<NonNullable<ParsedLaunch["sessionTools"]>>
    | undefined;
}

interface ProofSettingsInput {
  readonly route: ReviewSettings["route"];
  readonly hasSessionLimit: boolean;
  readonly allowsParentAgent: boolean;
}

export function toProofSettings(input: ProofSettingsInput): ReviewSettings {
  const { route, hasSessionLimit, allowsParentAgent } = input;
  const sessionTools = allowsParentAgent
    ? delegatedSessionTools
    : readSessionTools;

  return {
    route,
    permissionMode: "dontAsk",
    settingSources: "project",
    reviewerTools,
    hasSessionLimit,
    launch: {
      allowedTools,
      ...(hasSessionLimit ? { sessionTools } : {}),
      model: "claude-sonnet-4-6",
      isMcpConfigStrict: true,
      persistsSession: false,
    },
  };
}

function isApprovedReviewSettings(settings: ReviewSettings) {
  const { route, hasSessionLimit } = settings;
  if (route === "explicit" && !hasSessionLimit) {
    return false;
  }

  // A limited delegated parent must retain Agent. The session-only denial
  // control cannot start a review and has no review settings to validate.
  const approved = toProofSettings({
    route,
    hasSessionLimit,
    allowsParentAgent: route === "delegated" && hasSessionLimit,
  });

  return JSON.stringify(approved) === JSON.stringify(settings);
}
