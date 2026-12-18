import { parseCampaignPulseContext } from "./context.ts";
import {
  AgentRunDatabase,
  type ClaimedRun,
  type WorkerFailureCode,
  isRetryableDatabaseError,
  isStaleLeaseError,
  safeDatabaseErrorCode,
} from "./database.ts";
import { dispatchWorkflow, PermanentWorkflowError, type WorkflowExecutor } from "./campaign-pulse.ts";

export type WorkerLogger = {
  info(event: string, runId?: string, details?: Record<string, string | number>): void;
  warn(event: string, runId?: string, details?: Record<string, string | number>): void;
  error(event: string, runId?: string, details?: Record<string, string | number>): void;
};

export type RunStore = Pick<AgentRunDatabase, "claim" | "read" | "complete" | "fail">;

export type ProcessorOptions = {
  processingTimeoutMs: number;
  maxAttempts: number;
  leaseSeconds: number;
  shutdownSignal?: AbortSignal;
};

export class ProcessingTimeoutError extends Error {
  constructor() {
    super("Worker processing deadline exceeded");
    this.name = "ProcessingTimeoutError";
  }
}

function delay(milliseconds: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(finish, milliseconds);
    function finish() {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    }
    signal.addEventListener("abort", finish, { once: true });
  });
}

export async function withTimeout<T>(
  action: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  callerSignal?: AbortSignal,
): Promise<T> {
  if (callerSignal?.aborted) {
    throw callerSignal.reason instanceof Error
      ? callerSignal.reason
      : new DOMException("Operation aborted", "AbortError");
  }

  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  let abortReject: ((reason: unknown) => void) | undefined;

  const onCallerAbort = () => {
    const reason = callerSignal?.reason instanceof Error
      ? callerSignal.reason
      : new DOMException("Operation aborted", "AbortError");
    controller.abort(reason);
    abortReject?.(reason);
  };
  callerSignal?.addEventListener("abort", onCallerAbort, { once: true });

  try {
    return await Promise.race([
      Promise.resolve().then(() => action(controller.signal)),
      new Promise<never>((_, reject) => {
        abortReject = reject;
        timer = setTimeout(() => {
          controller.abort(new ProcessingTimeoutError());
          reject(new ProcessingTimeoutError());
        }, timeoutMs);
      }),
      new Promise<never>((_, reject) => {
        abortReject = reject;
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
    callerSignal?.removeEventListener("abort", onCallerAbort);
  }
}

export function isProcessingTimeoutError(error: unknown): error is ProcessingTimeoutError {
  return error instanceof ProcessingTimeoutError;
}

function classifyFailure(error: unknown): { code: WorkerFailureCode; retryable: boolean } {
  if (error instanceof ProcessingTimeoutError) return { code: "worker_error", retryable: true };
  if (error instanceof PermanentWorkflowError) return { code: error.failureCode, retryable: false };
  if (error instanceof Error && error.message === "Initiating membership is no longer active") {
    return { code: "membership_revoked", retryable: false };
  }
  if (error instanceof Error && error.message === "Campaign context is unavailable") {
    return { code: "campaign_unavailable", retryable: false };
  }
  if (error instanceof Error && "detail" in error && error.detail === "agent_invalid_timezone") {
    return { code: "invalid_timezone", retryable: false };
  }
  if (error instanceof Error && error.name === "RangeError") return { code: "invalid_timezone", retryable: false };
  if (isRetryableDatabaseError(error)) {
    return { code: "worker_error", retryable: true };
  }
  return { code: "worker_error", retryable: false };
}

export async function processClaim(
  store: RunStore,
  run: ClaimedRun,
  options: ProcessorOptions,
  logger: WorkerLogger,
  executor: WorkflowExecutor = (context, signal) =>
    dispatchWorkflow("campaign-pulse", context, signal),
) {
  try {
    const result = await withTimeout(async (signal) => {
      const rawContext = await store.read(run.runId, run.leaseToken);
      const context = parseCampaignPulseContext(rawContext);
      if (context.run_id !== run.runId) throw new PermanentWorkflowError("Run context identity mismatch");
      if (signal.aborted) throw signal.reason instanceof Error
        ? signal.reason
        : new DOMException("Operation aborted", "AbortError");
      return executor(context, signal);
    }, options.processingTimeoutMs, options.shutdownSignal);
    await store.complete(run.runId, run.leaseToken, result);
    logger.info("run_completed", run.runId, { attempt: run.attemptCount });
    return "completed" as const;
  } catch (error) {
    if (isStaleLeaseError(error)) {
      logger.warn("run_lease_stale", run.runId, { attempt: run.attemptCount });
      return "stale" as const;
    }
    const failure = classifyFailure(error);
    const retry = failure.retryable && run.attemptCount < options.maxAttempts;
    try {
      await store.fail(run.runId, run.leaseToken, failure.code, retry);
      logger.warn(retry ? "run_retry_scheduled" : "run_failed", run.runId, {
        attempt: run.attemptCount,
        error_code: failure.code,
      });
      return retry ? "retry_scheduled" as const : "failed" as const;
    } catch (failureError) {
      if (isStaleLeaseError(failureError)) {
        logger.warn("run_lease_stale", run.runId, { attempt: run.attemptCount });
        return "stale" as const;
      }
      logger.error("run_failure_persist_failed", run.runId, {
        attempt: run.attemptCount,
        error_code: safeDatabaseErrorCode(failureError),
      });
      return "persistence_error" as const;
    }
  }
}

export async function runWorker(
  store: RunStore,
  options: ProcessorOptions & { pollIntervalMs: number },
  logger: WorkerLogger,
  signal: AbortSignal,
  executor?: WorkflowExecutor,
) {
  while (!signal.aborted) {
    let run: ClaimedRun | null;
    try {
      run = await store.claim(options.leaseSeconds);
    } catch (error) {
      if (signal.aborted) break;
      if (!isRetryableDatabaseError(error)) throw error;
      logger.warn("worker_poll_failed", undefined, { error_code: safeDatabaseErrorCode(error) });
      await delay(options.pollIntervalMs, signal);
      continue;
    }
    if (signal.aborted) break;
    if (!run) {
      await delay(options.pollIntervalMs, signal);
      continue;
    }
    logger.info("run_claimed", run.runId, { attempt: run.attemptCount });
    await processClaim(store, run, { ...options, shutdownSignal: signal }, logger, executor);
  }
}
