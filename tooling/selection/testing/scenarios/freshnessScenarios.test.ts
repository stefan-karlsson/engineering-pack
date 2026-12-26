import { addScenarioTests } from "../history/addScenarioTests.ts";
import { freshnessScenarios } from "./freshnessScenarios.ts";

addScenarioTests({ kind: "stand-in", scenarios: freshnessScenarios });
