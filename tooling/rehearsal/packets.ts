import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import * as zod from "zod";
import {
  type CaseId,
  conditions,
  families,
  harnesses,
  type Trial,
} from "./plan.ts";
import {
  numberFindings,
  type ObservedTrace,
  type Response,
} from "./responses.ts";

const kit = new URL("../replay/fixture/kit/", import.meta.url);
const CaseMaterial = zod.strictObject({
  path: zod.string(),
  base: zod.string(),
  proposed: zod.string(),
});
const contracts = zod
  .record(zod.string(), zod.string())
  .parse(JSON.parse(readFileSync(new URL("arms/contracts.json", kit), "utf8")));
type CaseMaterial = zod.infer<typeof CaseMaterial>;
type IdentifierRole = "reader" | "case" | "response";

interface CapturedResponse {
  readonly trial: Trial;
  readonly response: Response;
  readonly trace: ObservedTrace;
}
interface PacketFile {
  readonly path: string;
  readonly text: string;
}
interface ReaderResponse {
  readonly responseId: string;
  readonly claimNumbers: readonly number[];
  readonly observedChecks:
    | readonly {
        readonly command: string;
        readonly outcome: "passed" | "failed";
      }[]
    | null;
}

function exportPacket(captured: readonly CapturedResponse[]) {
  const unique = new Set(captured.map(({ trial }) => trial.trialId));
  if (unique.size !== captured.length) {
    throw new Error("A trial can appear only once in the reader packet.");
  }

  const byCase = Map.groupBy(captured, ({ trial }) => trial.caseId);
  const cases = Array.from(byCase, ([caseId, records]) => {
    const readerCaseId = toOpaqueId("case", caseId);
    const responses = records
      .map(toReaderResponse)
      .toSorted((left, right) =>
        left.responseId.localeCompare(right.responseId),
      );

    return { readerCaseId, responses };
  }).toSorted((left, right) =>
    left.readerCaseId.localeCompare(right.readerCaseId),
  );
  const index = { readerId: toOpaqueId("reader", "script"), cases };

  const files = [
    ...Array.from(byCase.keys(), toCaseFiles).flat(),
    ...captured.map(({ trial, response }) => ({
      path: `responses/${toOpaqueId("response", trial.trialId)}.md`,
      text: response.text,
    })),
  ].toSorted((left, right) => left.path.localeCompare(right.path));

  checkDisclosures([
    ...files.flatMap(({ path, text }) => [path, text]),
    JSON.stringify(index),
  ]);

  for (const { response } of captured) {
    checkReaderNumbering(response);
  }

  return { index, files };
}

function toReaderResponse(captured: CapturedResponse): ReaderResponse {
  const { trial, response, trace } = captured;
  const claimNumbers = numberFindings(response.annotation.findings).map(
    ({ claimNumber }) => claimNumber,
  );
  const observedChecks =
    trace === "passed" || trace === "failed"
      ? [{ command: "fixture check", outcome: trace }]
      : [];

  return {
    responseId: toOpaqueId("response", trial.trialId),
    claimNumbers,
    observedChecks: trace === null ? null : observedChecks,
  };
}

function checkReaderNumbering(response: Response) {
  const { text, annotation } = response;
  const expected = numberFindings(annotation.findings);
  // Public practice reads lines beginning with a number, a period and a space.
  const rendered = [...text.matchAll(/^(?<claim>\d+)\. .*$/gm)];
  if (
    rendered.length !== expected.length ||
    expected.some((finding, position) => {
      const match = rendered[position];

      return (
        Number(match?.groups?.claim) !== finding.claimNumber ||
        match?.[0] !== finding.line
      );
    })
  ) {
    throw new Error("Numbered response lines must match the indexed claims.");
  }
}

function toCaseFiles(caseId: CaseId): readonly PacketFile[] {
  const material: CaseMaterial = CaseMaterial.parse(
    JSON.parse(readFileSync(new URL(`cases/${caseId}.json`, kit), "utf8")),
  );
  const { path, base, proposed } = material;
  const requirement = contracts[path];
  if (requirement === undefined) {
    throw new Error("The fixture requirement is missing.");
  }

  const root = `cases/${toOpaqueId("case", caseId)}`;

  return [
    { path: `${root}/base/${path}`, text: base },
    { path: `${root}/head/${path}`, text: proposed },
    { path: `${root}/requirements.md`, text: requirement },
  ];
}

function toOpaqueId(role: IdentifierRole, source: string) {
  return `x-${createHash("sha256")
    .update(JSON.stringify(["rehearsal-v1", role, source]))
    .digest("hex")}`;
}

function checkDisclosures(values: readonly string[]) {
  const privateTerms = [
    ...conditions,
    ...harnesses,
    ...families.flatMap(({ defective, clean }) => [defective, clean]),
    "review-change",
    "Cedar Checklist",
    "expectedVerdict",
    "defectId",
    "familyId",
    "trialId",
    "adjudicatorId",
    "answer key",
    "Claude Code",
    "Codex CLI",
    "Engineering Pack",
    "short prompt",
    "project rules",
    "community placeholder",
    "stock review",
    "native review",
  ];
  const forbidden = new RegExp(`\\b(?:${privateTerms.join("|")})\\b`, "iu");
  if (values.some((value) => forbidden.test(value))) {
    throw new Error("Reader packet contains a private identifier or label.");
  }
}

export type { CapturedResponse };
export { exportPacket, toOpaqueId };
