import { stdout } from "node:process";
import { parseArgs } from "node:util";
import * as zod from "zod";
import { runRehearsal } from "./rehearsal.ts";

const { values } = parseArgs({
  options: {
    budget: { type: "string" },
    packet: { type: "boolean" },
    "exhaust-retries": { type: "boolean" },
  },
});
const hardLimit = zod
  .string()
  .regex(/^[0-9]+$/u)
  .transform(Number)
  .pipe(zod.int().nonnegative())
  .optional()
  .parse(values.budget);
const result = runRehearsal({
  hardLimit,
  isRetryExhaustion: values["exhaust-retries"],
});

stdout.write(
  `${JSON.stringify(values.packet ? result.packet : result.report, null, 2)}\n`,
);
