import { addScenarioTests } from "../history/addScenarioTests.ts";
import { entryScenarios } from "./entryScenarios.ts";

addScenarioTests({ kind: "stand-in", scenarios: entryScenarios });
