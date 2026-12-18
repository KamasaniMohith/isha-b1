import type { WorkerLogger } from "./processor.ts";

function write(level: "info" | "warn" | "error", event: string, runId?: string, details?: Record<string, string | number>) {
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    event,
    ...(runId ? { run_id: runId } : {}),
    ...(details ?? {}),
  };
  const line = JSON.stringify(entry);
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

export const jsonLogger: WorkerLogger = {
  info: (event, runId, details) => write("info", event, runId, details),
  warn: (event, runId, details) => write("warn", event, runId, details),
  error: (event, runId, details) => write("error", event, runId, details),
};
