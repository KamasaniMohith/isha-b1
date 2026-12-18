import type { z } from "zod";

export interface StructuredLlmRequest<TOutput> {
  readonly workflowId: "campaign-pulse";
  readonly promptVersion: string;
  readonly schemaVersion: string;
  readonly systemPrompt: string;
  readonly userPayload: string;
  readonly jsonSchema: Record<string, unknown>;
  readonly outputSchema: z.ZodType<TOutput>;
  readonly maxOutputTokens: number;
  readonly temperature: 0;
  readonly timeoutMs: number;
  readonly signal: AbortSignal;
}

export type ProviderFinishReason = "stop" | "length" | "content_filter" | "other";
export type ProviderUsage = { readonly inputTokens: number; readonly outputTokens: number };

export type ProviderCallOutcome<TOutput> =
  | {
      readonly outcome: "ok";
      readonly providerId: string;
      readonly modelId: string;
      readonly parsed: TOutput;
      readonly finishReason: ProviderFinishReason;
      readonly usage: ProviderUsage;
      readonly latencyMs: number;
    }
  | {
      readonly outcome: "provider_error";
      readonly providerId: string;
      readonly modelId: string;
      readonly errorClass:
        | "rate_limited"
        | "auth_config"
        | "transient_5xx"
        | "timeout_or_abort"
        | "invalid_json";
      readonly httpStatus?: number;
      readonly retryAfterMs?: number;
      readonly latencyMs: number;
      readonly usageKnown: boolean;
      readonly usage?: ProviderUsage;
    };

export interface StructuredLlmProvider {
  readonly providerId: string;
  readonly modelId: string;
  call<TOutput>(request: StructuredLlmRequest<TOutput>): Promise<ProviderCallOutcome<TOutput>>;
}

export type Sleep = (milliseconds: number, signal?: AbortSignal) => Promise<void>;

export async function boundedSleep(milliseconds: number, signal?: AbortSignal): Promise<void> {
  if (milliseconds <= 0) return;
  if (signal?.aborted) throw signal.reason instanceof Error
    ? signal.reason
    : new DOMException("Operation aborted", "AbortError");
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, milliseconds);
    function onAbort() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      reject(signal?.reason instanceof Error
        ? signal.reason
        : new DOMException("Operation aborted", "AbortError"));
    }
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export async function callWith429Retry<TOutput>(params: {
  readonly provider: StructuredLlmProvider;
  readonly request: StructuredLlmRequest<TOutput>;
  readonly remainingBudgetMs: number;
  readonly minimumCallMs?: number;
  readonly sleep?: Sleep;
}): Promise<ProviderCallOutcome<TOutput>> {
  const minimumCallMs = params.minimumCallMs ?? 5_000;
  const outcome = await params.provider.call(params.request);
  if (
    outcome.outcome !== "provider_error"
    || outcome.errorClass !== "rate_limited"
    || params.request.signal.aborted
  ) {
    return outcome;
  }
  const retryAfterMs = outcome.retryAfterMs ?? 0;
  if (
    retryAfterMs > Math.max(0, params.remainingBudgetMs - minimumCallMs)
  ) {
    return outcome;
  }
  await (params.sleep ?? boundedSleep)(retryAfterMs, params.request.signal);
  return params.provider.call(params.request);
}
