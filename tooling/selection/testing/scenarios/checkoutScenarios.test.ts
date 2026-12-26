import { addScenarioTests } from "../history/addScenarioTests.ts";
import { checkoutScenarios } from "./checkoutScenarios.ts";

addScenarioTests({ kind: "stand-in", scenarios: checkoutScenarios });
