const conditions = [
  "stock",
  "native",
  "short-prompt",
  "project-rules",
  "community-placeholder",
  "engineering-pack",
] as const;
type Condition = (typeof conditions)[number];

const harnesses = ["claude-code", "codex-cli"] as const;
type Harness = (typeof harnesses)[number];

const families = [
  { familyId: "feed", defective: "P3", clean: "D2" },
  { familyId: "ages", defective: "A7", clean: "M1" },
  { familyId: "duration", defective: "L3", clean: "R4" },
] as const;
type Family = (typeof families)[number];
type CaseId = Family["defective"] | Family["clean"];

const blocks = ["content", "explicit", "automatic"] as const;
type Block = (typeof blocks)[number];
type Request = "review" | "summary" | "explanation" | "denied-review";

const content = {
  stock: "Inspect the change.",
  native: "Prioritize actionable findings in the changed code.",
  "short-prompt":
    "Point out defects with evidence. Otherwise say what you checked.",
  "project-rules":
    "Project rule: cite the affected line and show a concrete example.",
  "community-placeholder":
    "Invented Cedar Checklist: compare the request and actual behavior.",
  "engineering-pack": "Use the supplied review-change skill body.",
} satisfies Record<Condition, string>;

interface Trial {
  readonly trialId: string;
  readonly harness: Harness;
  readonly block: Block;
  readonly condition: Condition;
  readonly family: Family;
  readonly repeat: number;
  readonly position: number;
  readonly caseId: CaseId;
  readonly request: Request;
}

const balancedOffsets = [0, 1, 5, 2, 4, 3];
const repeats = [1, 2];
const activationControls = ["summary", "explanation", "denied-review"] as const;
const controlsFamily = families[0];

function createPlan() {
  const paired = harnesses.flatMap((harness) =>
    blocks.flatMap((block) =>
      repeats.flatMap((repeat, cycle) =>
        families.flatMap((family, familyIndex) =>
          createOrder({
            harness,
            block,
            family,
            repeat,
            row: cycle * families.length + familyIndex,
          }),
        ),
      ),
    ),
  );

  const controls = harnesses.flatMap((harness) =>
    blocks
      .filter((block) => block !== "content")
      .flatMap((block) =>
        conditions.flatMap((condition, position) =>
          activationControls.map((request) =>
            createTrial({
              harness,
              block,
              condition,
              family: controlsFamily,
              repeat: 1,
              position,
              caseId: controlsFamily.clean,
              request,
            }),
          ),
        ),
      ),
  );

  return [...paired, ...controls];
}

interface CreateOrderInput {
  readonly harness: Harness;
  readonly block: Block;
  readonly family: Family;
  readonly repeat: number;
  readonly row: number;
}

function createOrder(input: CreateOrderInput) {
  const { harness, block, family, repeat, row } = input;
  const cases =
    row % 2 === 0
      ? [family.defective, family.clean]
      : [family.clean, family.defective];

  return balancedOffsets.flatMap((offset, position) => {
    const condition = conditions[(row + offset) % conditions.length];
    if (condition === undefined) {
      throw new Error("Missing condition in the order.");
    }

    return cases.map((caseId) =>
      createTrial({
        harness,
        block,
        family,
        repeat,
        condition,
        position,
        caseId,
        request: "review",
      }),
    );
  });
}

type CreateTrialInput = Omit<Trial, "trialId">;

function createTrial(input: CreateTrialInput) {
  const { harness, block, condition, repeat, caseId, request } = input;

  return {
    ...input,
    trialId: [harness, block, condition, repeat, caseId, request].join("-"),
  } satisfies Trial;
}

export type { Block, CaseId, Condition, Harness, Trial };
export { conditions, content, createPlan, families, harnesses };
