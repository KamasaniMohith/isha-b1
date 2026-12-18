import { loadWorkerConfig, WorkerConfigurationError } from "./config.ts";
import {
  AgentRunDatabase,
  isRetryableDatabaseError,
  WorkerIdentityError,
  safeDatabaseErrorCode,
} from "./database.ts";
import { jsonLogger } from "./logger.ts";
import { runWorker } from "./processor.ts";

function waitForRetry(milliseconds: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, milliseconds);
    signal.addEventListener("abort", finish, { once: true });
    if (signal.aborted) finish();
  });
}

async function main() {
  const config = loadWorkerConfig();
  const database = new AgentRunDatabase(config, (errorCode) => {
    jsonLogger.warn("database_connection_interrupted", undefined, { error_code: errorCode });
  });
  const shutdown = new AbortController();
  let stopping = false;
  const stop = (signal: string) => {
    if (stopping) return;
    stopping = true;
    jsonLogger.info("shutdown_requested", undefined, { signal });
    shutdown.abort();
  };
  process.once("SIGINT", () => stop("SIGINT"));
  process.once("SIGTERM", () => stop("SIGTERM"));

  try {
    let identityVerified = false;
    while (!shutdown.signal.aborted && !identityVerified) {
      try {
        await database.verifyIdentity();
        identityVerified = true;
      } catch (error) {
        if (error instanceof WorkerIdentityError) throw error;
        if (!isRetryableDatabaseError(error)) throw error;
        jsonLogger.warn("database_startup_unavailable", undefined, {
          error_code: safeDatabaseErrorCode(error),
        });
        await waitForRetry(config.pollIntervalMs, shutdown.signal);
      }
    }
    if (identityVerified && !shutdown.signal.aborted) {
      jsonLogger.info("worker_started");
      await runWorker(database, {
        processingTimeoutMs: config.processingTimeoutMs,
        maxAttempts: config.maxAttempts,
        leaseSeconds: config.leaseSeconds,
        pollIntervalMs: config.pollIntervalMs,
      }, jsonLogger, shutdown.signal);
    }
  } finally {
    await database.close();
    jsonLogger.info("worker_stopped");
  }
}

main().catch((error: unknown) => {
  jsonLogger.error("worker_startup_failed", undefined, {
    error_code: error instanceof WorkerConfigurationError
      ? "invalid_configuration"
      : error instanceof WorkerIdentityError
        ? "invalid_worker_identity"
        : safeDatabaseErrorCode(error),
  });
  process.exitCode = 1;
});
