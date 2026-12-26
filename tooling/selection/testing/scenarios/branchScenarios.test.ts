import { addScenarioTests } from "../history/addScenarioTests.ts";
import { branchScenarios } from "./branchScenarios.ts";

addScenarioTests({ kind: "stand-in", scenarios: branchScenarios });
