import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  createBlockedBenchmarkReport,
  createConfiguredBenchmarkProvider,
  getBenchmarkPreflight,
  JsonFileBenchmarkStateStore,
  runProviderBenchmark,
} from "../src/ai/benchmark.ts";
import { stage2FixtureDatasetSchema } from "../src/ai/evaluation.ts";

const providers = ["gemini", "groq", "ollama"];
const providerArg = process.argv.find((argument) => argument.startsWith("--provider="));
const selectedProvider = providerArg?.slice("--provider=".length);

function printReport(report) {
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}

if (selectedProvider === undefined || process.argv.includes("--preflight")) {
  printReport(createBlockedBenchmarkReport(providers));
  process.exitCode = 0;
} else if (!providers.includes(selectedProvider)) {
  console.error("Choose --provider=gemini, --provider=groq, or --provider=ollama.");
  process.exitCode = 2;
} else {
  const preflight = getBenchmarkPreflight(selectedProvider);
  if (preflight.status !== "READY") {
    printReport({
      reportVersion: "stage-8-provider-benchmark-v1",
      status: "blocked",
      providerAvailability: [preflight],
      attempted: 0,
      networkAccess: false,
      humanReviewStatus: "NOT_MEASURED",
      releaseGates: "NOT_MEASURED",
    });
    process.exitCode = 2;
  } else {
    try {
      const fixtureUrl = new URL("../test/fixtures/campaign-pulse-golden.json", import.meta.url);
      const promptUrl = new URL("../src/ai/prompt.ts", import.meta.url);
      const validatorUrl = new URL("../src/ai/validator.ts", import.meta.url);
      const [fixtureDatasetText, promptText, validatorText] = await Promise.all([
        readFile(fixtureUrl, "utf8"),
        readFile(promptUrl, "utf8"),
        readFile(validatorUrl, "utf8"),
      ]);
      const dataset = stage2FixtureDatasetSchema.parse(JSON.parse(fixtureDatasetText));
      const provider = createConfiguredBenchmarkProvider(preflight);
      const stateDirectory = process.env.BENCHMARK_STATE_DIR
        ?? join(homedir(), ".isha-b1", "benchmarks");
      const stateStore = new JsonFileBenchmarkStateStore(stateDirectory);
      const controller = new AbortController();
      const onSigint = () => controller.abort(new DOMException("Benchmark cancelled", "AbortError"));
      process.once("SIGINT", onSigint);
      const report = await runProviderBenchmark({
        provider,
        fixtures: dataset.fixtures,
        fixtureDatasetText,
        promptText,
        validatorText,
        evidenceReference: preflight.quotaEvidence,
        localOnly: selectedProvider === "ollama",
        stateStore,
        signal: controller.signal,
      });
      process.removeListener("SIGINT", onSigint);

      const reportDirectory = join(stateStore.directory, "reports");
      await mkdir(reportDirectory, { recursive: true });
      const reportHash = createHash("sha256").update(fixtureDatasetText).digest("hex").slice(0, 12);
      const reportPath = join(
        reportDirectory,
        `${selectedProvider}-${reportHash}-${Date.now()}.json`,
      );
      await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, { flag: "wx" });
      printReport(report);
      console.error(`Benchmark report saved outside the repository: ${reportPath}`);
      if (report.status !== "completed" || report.failures.length > 0) process.exitCode = 1;
    } catch {
      console.error("Benchmark failed before producing a complete report (benchmark_execution_failed).");
      process.exitCode = 1;
    }
  }
}
