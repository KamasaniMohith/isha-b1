import { readFileSync } from "node:fs";
import { runMockEvaluation, stage2FixtureDatasetSchema } from "../src/ai/evaluation.ts";

const fixtureUrl = new URL("../test/fixtures/campaign-pulse-golden.json", import.meta.url);
let report;

try {
  const dataset = stage2FixtureDatasetSchema.parse(JSON.parse(readFileSync(fixtureUrl, "utf8")));
  report = await runMockEvaluation(dataset.fixtures);
} catch {
  report = {
    reportVersion: "stage-7-evaluation-v2",
    runType: "mock_dry_run",
    status: "failed",
    sampleCount: 0,
    completedFixtures: 0,
    mockTransport: {
      providerId: "mock",
      calls: 0,
      networkAccess: false,
      candidateSource: "deterministic_fallback",
    },
    failure: {
      stage: "evaluation_infrastructure",
      code: "evaluation_input_failed",
    },
  };
}

if (report.status === "failed") {
  console.error(`Evaluation failed: ${report.failure.stage} (${report.failure.code}).`);
  process.exitCode = 1;
} else {
  console.error(report.humanSummary);
}
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
