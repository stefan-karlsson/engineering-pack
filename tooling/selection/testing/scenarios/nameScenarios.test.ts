import { addScenarioTests } from "../history/addScenarioTests.ts";
import { nameScenarios } from "./nameScenarios.ts";

addScenarioTests({ kind: "stand-in", scenarios: nameScenarios });
