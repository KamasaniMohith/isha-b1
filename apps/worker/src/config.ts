import { z } from "zod";

export class WorkerConfigurationError extends Error {
  constructor(message = "Worker configuration is invalid") {
    super(message);
    this.name = "WorkerConfigurationError";
  }
}

const configSchema = z.object({
  WORKER_DATABASE_URL: z.string().url(),
  WORKER_POLL_INTERVAL_MS: z.coerce.number().int().min(250).max(60_000).default(1_000),
  WORKER_PROCESSING_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(240_000).default(120_000),
  WORKER_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(3).default(3),
  WORKER_DATABASE_SSL_CA: z.string().optional(),
  NODE_ENV: z.enum(["development", "test", "production"]).default("production"),
});

export type WorkerConfig = {
  connectionString: string;
  pollIntervalMs: number;
  processingTimeoutMs: number;
  maxAttempts: number;
  connectionTimeoutMs: number;
  statementTimeoutMs: number;
  leaseSeconds: number;
  ssl: false | { rejectUnauthorized: true; ca?: string };
};

function isLoopback(hostname: string) {
  const host = hostname.toLowerCase();
  return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
}

export function loadWorkerConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  let parsed: z.infer<typeof configSchema>;
  try {
    parsed = configSchema.parse(env);
  } catch {
    throw new WorkerConfigurationError();
  }
  let url: URL;
  try {
    url = new URL(parsed.WORKER_DATABASE_URL);
  } catch {
    throw new WorkerConfigurationError("WORKER_DATABASE_URL is invalid");
  }
  if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") {
    throw new WorkerConfigurationError("WORKER_DATABASE_URL must use PostgreSQL");
  }
  let username: string;
  try {
    username = decodeURIComponent(url.username);
  } catch {
    throw new WorkerConfigurationError("WORKER_DATABASE_URL has an invalid username");
  }
  if (username !== "isha_agent_worker") {
    throw new WorkerConfigurationError("WORKER_DATABASE_URL must authenticate as isha_agent_worker");
  }

  const localDevelopment = parsed.NODE_ENV === "development" && isLoopback(url.hostname);
  for (const parameter of ["sslmode", "sslrootcert", "sslcert", "sslkey", "options"]) {
    url.searchParams.delete(parameter);
  }
  url.searchParams.set("application_name", "isha-agent-worker");

  const ssl = localDevelopment
    ? false
    : {
        rejectUnauthorized: true as const,
        ...(parsed.WORKER_DATABASE_SSL_CA ? { ca: parsed.WORKER_DATABASE_SSL_CA.replace(/\\n/g, "\n") } : {}),
      };
  const processingTimeoutMs = parsed.WORKER_PROCESSING_TIMEOUT_MS;

  return {
    connectionString: url.toString(),
    pollIntervalMs: parsed.WORKER_POLL_INTERVAL_MS,
    processingTimeoutMs,
    maxAttempts: parsed.WORKER_MAX_ATTEMPTS,
    connectionTimeoutMs: 10_000,
    statementTimeoutMs: 10_000,
    leaseSeconds: Math.ceil(processingTimeoutMs / 1_000) + 20,
    ssl,
  };
}
