import { writeFile } from "node:fs/promises";
import {
  isolationStop,
  prepareInput,
  readPreparation,
} from "../reviewInput.ts";
import { observeDelivery, verifyEnvelope } from "./delivery.ts";
import { Sandbox } from "./deliveryEvidence.ts";
import { makeFixture } from "./fixture.ts";
import { exerciseReports } from "./report.ts";

try {
  const parentNetwork = process.argv.at(3);
  if (!parentNetwork) {
    throw new Error("Missing network namespace control.");
  }
  await verifyEnvelope(parentNetwork);
  if (process.argv.at(2) === "report") {
    await record("report-simulation", await exerciseReports());
  } else {
    await recordDelivery(Sandbox.parse(process.argv.at(2)));
  }
  process.exitCode = 2;
} catch (error) {
  console.error(isolationStop);
  console.error(error);
  process.exitCode = 3;
}

async function recordDelivery(sandbox: Sandbox) {
  const { history, approval, assets, skill } = await makeFixture();
  await using disposable = history;
  const input = await prepareInput(
    disposable.folder,
    {
      kind: "range",
      base: disposable.ids.split,
      head: disposable.ids.pinned,
    },
    approval,
  );
  if (input.kind !== "prepared") {
    throw new Error(JSON.stringify(input));
  }
  const packet = readPreparation(input);
  if (!packet) {
    throw new Error("The review input was not issued by preparation.");
  }
  const result = await observeDelivery(sandbox, packet.prompt, assets, skill);
  if ((await packet.finish()) !== "current") {
    throw new Error(
      "The comparison changed during delivery. Prepare the trusted comparison again.",
    );
  }
  await record("delivery-summary", {
    comparison: packet.snapshot.comparison,
    requestedReviewPolicy: packet.snapshot.requestedPolicy,
    inputSha256: packet.inputSha256,
    ...result,
  });
}

async function record(name: string, value: unknown) {
  const text = JSON.stringify(value, null, 2);
  await writeFile(`/evidence/${name}.json`, `${text}\n`, { flag: "wx" });
  console.log(text);
}
