import { Pool, type PoolClient } from "pg";
import { z } from "zod";
import type { WorkerConfig } from "./config.ts";

export type WorkerFailureCode =
  | "membership_revoked"
  | "campaign_unavailable"
  | "invalid_timezone"
  | "provider_unavailable"
  | "invalid_provider_output"
  | "worker_error";

export type ClaimedRun = {
  runId: string;
  leaseToken: string;
  leaseExpiresAt: Date;
  attemptCount: number;
};

const claimedRunSchema = z.object({
  run_id: z.string().uuid(),
  lease_token: z.string().uuid(),
  lease_expires_at: z.union([z.date(), z.string().datetime({ offset: true })]),
  attempt_count: z.number().int().min(1).max(3),
}).strict();

export class WorkerIdentityError extends Error {
  constructor() {
    super("Database login is not isha_agent_worker");
    this.name = "WorkerIdentityError";
  }
}

export function assertWorkerDatabaseIdentity(currentUser: string, sessionUser: string) {
  if (currentUser !== "isha_agent_worker" || sessionUser !== "isha_agent_worker") {
    throw new WorkerIdentityError();
  }
}

export class DatabaseCallError extends Error {
  readonly sqlState?: string;
  readonly detail?: string;

  constructor(error: unknown) {
    const candidate = error as { code?: unknown; detail?: unknown; message?: unknown };
    super(typeof candidate.message === "string" ? candidate.message : "Database request failed");
    this.name = "DatabaseCallError";
    if (typeof candidate.code === "string") this.sqlState = candidate.code;
    if (typeof candidate.detail === "string") this.detail = candidate.detail;
  }
}

export function safeDatabaseErrorCode(error: unknown) {
  const candidate = error as { code?: unknown; sqlState?: unknown };
  const code = typeof candidate.sqlState === "string"
    ? candidate.sqlState
    : typeof candidate.code === "string"
      ? candidate.code
      : "";
  return /^[0-9A-Z]{5}$/.test(code) || /^[A-Z][A-Z0-9_]{2,30}$/.test(code)
    ? code
    : "database_error";
}

export function isRetryableDatabaseError(error: unknown) {
  const code = safeDatabaseErrorCode(error);
  return code.startsWith("08")
    || ["57014", "57P01", "57P02", "57P03", "ECONNABORTED", "ECONNREFUSED", "ECONNRESET", "EPIPE", "ETIMEDOUT"].includes(code);
}

export function isStaleLeaseError(error: unknown) {
  return error instanceof DatabaseCallError && error.sqlState === "40001";
}

function isConnectionError(error: unknown) {
  const code = safeDatabaseErrorCode(error);
  return code.startsWith("08")
    || ["57P01", "57P02", "57P03", "ECONNABORTED", "ECONNREFUSED", "ECONNRESET", "EPIPE", "ETIMEDOUT"].includes(code);
}

export class AgentRunDatabase {
  private readonly pool: Pool;

  constructor(config: WorkerConfig, onConnectionError: (errorCode: string) => void = () => {}) {
    this.pool = new Pool({
      connectionString: config.connectionString,
      ssl: config.ssl,
      max: 1,
      connectionTimeoutMillis: config.connectionTimeoutMs,
      statement_timeout: config.statementTimeoutMs,
      idleTimeoutMillis: 30_000,
      keepAlive: true,
    });
    this.pool.on("error", (error) => onConnectionError(safeDatabaseErrorCode(error)));
  }

  async verifyIdentity() {
    await this.withClient(async (client) => {
      const { rows } = await client.query<{ current_user: string; session_user: string }>(
        "select current_user::text as current_user, session_user::text as session_user",
      );
      const row = rows[0];
      assertWorkerDatabaseIdentity(row?.current_user ?? "", row?.session_user ?? "");
    });
  }

  async claim(leaseSeconds: number): Promise<ClaimedRun | null> {
    return this.withClient(async (client) => {
      const { rows } = await client.query(
        "select run_id, lease_token, lease_expires_at, attempt_count from public.claim_agent_run($1::integer)",
        [leaseSeconds],
      );
      const rawRow: unknown = rows[0];
      if (rawRow === undefined) return null;
      const row = claimedRunSchema.parse(rawRow);
      return {
        runId: row.run_id,
        leaseToken: row.lease_token,
        leaseExpiresAt: new Date(row.lease_expires_at),
        attemptCount: row.attempt_count,
      };
    });
  }

  async read(runId: string, leaseToken: string): Promise<unknown> {
    return this.withClient(async (client) => {
      const { rows } = await client.query<{ context: unknown }>(
        "select public.read_agent_run($1::uuid, $2::uuid) as context",
        [runId, leaseToken],
      );
      return rows[0]?.context;
    });
  }

  async complete(runId: string, leaseToken: string, result: unknown) {
    return this.withClient(async (client) => {
      await client.query(
        "select public.complete_agent_run($1::uuid, $2::uuid, $3::jsonb, $4::text, $5::text, $6::text)",
        [runId, leaseToken, JSON.stringify(result), "deterministic", "none", "campaign-pulse-v1"],
      );
    });
  }

  async fail(runId: string, leaseToken: string, failureCode: WorkerFailureCode, retry: boolean) {
    return this.withClient(async (client) => {
      await client.query(
        "select public.fail_agent_run($1::uuid, $2::uuid, $3::public.agent_run_failure_code, $4::boolean)",
        [runId, leaseToken, failureCode, retry],
      );
    });
  }

  async close() {
    await this.pool.end();
  }

  private async withClient<T>(action: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    let destroyWith: Error | undefined;
    try {
      return await action(client);
    } catch (error) {
      if (error instanceof WorkerIdentityError) {
        destroyWith = error;
        throw error;
      }
      if (error instanceof DatabaseCallError) throw error;
      if (isConnectionError(error)) {
        destroyWith = error instanceof Error ? error : new Error("Database connection failed");
      }
      throw new DatabaseCallError(error);
    } finally {
      client.release(destroyWith);
    }
  }
}
