import type {
  ProviderCallOutcome,
  ProviderUsage,
  StructuredLlmProvider,
  StructuredLlmRequest,
} from "./provider.ts";

export type MockProviderOutcome =
  | { readonly kind: "valid_output"; readonly candidate: unknown }
  | { readonly kind: "malformed_json"; readonly text?: string }
  | { readonly kind: "http_status"; readonly status: 429 | 401 | 403 | 500 | 502 | 503 | 504; readonly retryAfterMs?: number }
  | { readonly kind: "timeout" }
  | { readonly kind: "abort" }
  | { readonly kind: "unknown_usage"; readonly candidate: unknown };

export type MockProviderOptions = {
  readonly providerId?: string;
  readonly modelId?: string;
  readonly outcomes?: readonly MockProviderOutcome[];
  readonly latencyMs?: number;
  readonly usage?: ProviderUsage;
  readonly finishReason?: "stop" | "length" | "content_filter" | "other";
  readonly onCall?: (callIndex: number, request: StructuredLlmRequest<unknown>) => void;
  readonly onAbort?: () => void;
};

export class MockStructuredLlmProvider implements StructuredLlmProvider {
  readonly providerId: string;
  readonly modelId: string;
  private callIndex = 0;
  private readonly options: MockProviderOptions;

  constructor(options: MockProviderOptions = {}) {
    this.options = options;
    this.providerId = options.providerId ?? "mock";
    this.modelId = options.modelId ?? "mock-model";
  }

  getCallCount(): number {
    return this.callIndex;
  }

  async call<TOutput>(
    request: StructuredLlmRequest<TOutput>,
  ): Promise<ProviderCallOutcome<TOutput>> {
    const index = this.callIndex++;
    this.options.onCall?.(index, request as StructuredLlmRequest<unknown>);

    if (request.signal.aborted) {
      this.options.onAbort?.();
      return this.error(request, "timeout_or_abort", undefined, undefined, false);
    }

    const outcome = this.options.outcomes?.[index]
      ?? this.options.outcomes?.[this.options.outcomes.length - 1]
      ?? { kind: "valid_output", candidate: null };

    if (outcome.kind === "abort" || outcome.kind === "timeout") {
      return new Promise<ProviderCallOutcome<TOutput>>((resolve) => {
        const cleanup = () => {
          clearTimeout(timer);
          request.signal.removeEventListener("abort", onAbort);
        };
        const timer = setTimeout(() => {
          cleanup();
          if (outcome.kind === "abort") this.options.onAbort?.();
          resolve(this.error(
            request,
            "timeout_or_abort",
            undefined,
            undefined,
            false,
          ));
        }, outcome.kind === "timeout" ? request.timeoutMs : 1);
        const onAbort = () => {
          cleanup();
          this.options.onAbort?.();
          resolve(this.error(request, "timeout_or_abort", undefined, undefined, false));
        };
        request.signal.addEventListener("abort", onAbort, { once: true });
      });
    }

    if (outcome.kind === "http_status") {
      if (outcome.status === 429) {
        return this.error(
          request,
          "rate_limited",
          429,
          outcome.retryAfterMs,
          true,
          this.options.usage,
        );
      }
      if (outcome.status === 401 || outcome.status === 403) {
        return this.error(request, "auth_config", outcome.status, undefined, true);
      }
      return this.error(request, "transient_5xx", outcome.status, undefined, true);
    }

    if (outcome.kind === "malformed_json") {
      return this.error(request, "invalid_json", undefined, undefined, true);
    }

    if (outcome.kind === "unknown_usage") {
      return this.error(request, "timeout_or_abort", undefined, undefined, false);
    }

    const candidate = outcome.candidate;
    const parsed = candidate as TOutput;
    return {
      outcome: "ok",
      providerId: this.providerId,
      modelId: this.modelId,
      parsed,
      finishReason: this.options.finishReason ?? "stop",
      usage: this.options.usage ?? { inputTokens: 100, outputTokens: 50 },
      latencyMs: this.options.latencyMs ?? 1,
    };
  }

  private error<TOutput>(
    _request: StructuredLlmRequest<TOutput>,
    errorClass: "rate_limited" | "auth_config" | "transient_5xx" | "timeout_or_abort" | "invalid_json",
    httpStatus: number | undefined,
    retryAfterMs: number | undefined,
    usageKnown: boolean,
    usage?: ProviderUsage,
  ): ProviderCallOutcome<TOutput> {
    const result: ProviderCallOutcome<TOutput> = {
      outcome: "provider_error",
      providerId: this.providerId,
      modelId: this.modelId,
      errorClass,
      latencyMs: this.options.latencyMs ?? 1,
      usageKnown,
      ...(httpStatus === undefined ? {} : { httpStatus }),
      ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
      ...(usage === undefined ? {} : { usage }),
    };
    return result;
  }
}
