import type { PulsePromptRequest } from "./prompt.ts";
import type { ProviderFinishReason } from "./provider.ts";

export type BenchmarkProviderName = "gemini" | "groq" | "ollama";

export type BenchmarkProviderOutcome =
  | {
      readonly kind: "response";
      readonly providerId: BenchmarkProviderName;
      readonly modelId: string;
      readonly content: string | null;
      readonly finishReason: ProviderFinishReason | null;
      readonly refusal: boolean | null;
      readonly inputTokens: number | null;
      readonly outputTokens: number | null;
      readonly latencyMs: number;
    }
  | {
      readonly kind: "error";
      readonly providerId: BenchmarkProviderName;
      readonly modelId: string;
      readonly category:
        | "rate_limited"
        | "auth_config"
        | "server_error"
        | "http_error"
        | "timeout_or_abort"
        | "network_error"
        | "malformed_json";
      readonly httpStatus: number | null;
      readonly retryAfterMs: number | null;
      readonly latencyMs: number;
    };

export interface BenchmarkProvider {
  readonly providerId: BenchmarkProviderName;
  readonly modelId: string;
  call(request: PulsePromptRequest): Promise<BenchmarkProviderOutcome>;
}

export type FetchImplementation = typeof fetch;

type AdapterOptions = {
  readonly fetchImplementation?: FetchImplementation;
  readonly now?: () => number;
  readonly wallClockNow?: () => number;
};

const DEFAULT_GEMINI_MODEL = "gemini-4-hydrogen";
const DEFAULT_GROQ_MODEL = "openai/gpt-oss-20b";
const GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models";
const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
const OLLAMA_URL = "http://127.0.0.1:11434/api/chat";
const MAX_PROVIDER_RESPONSE_BYTES = 1_048_576;

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function getRecord(value: unknown, key: string): JsonRecord | null {
  if (!isRecord(value)) return null;
  const nested = value[key];
  return isRecord(nested) ? nested : null;
}

function getArray(value: unknown, key: string): unknown[] {
  if (!isRecord(value)) return [];
  return Array.isArray(value[key]) ? value[key] : [];
}

function getString(value: unknown, key: string): string | null {
  if (!isRecord(value)) return null;
  return typeof value[key] === "string" ? value[key] as string : null;
}

function getNonNegativeInteger(value: unknown, key: string): number | null {
  if (!isRecord(value)) return null;
  const field = value[key];
  return typeof field === "number" && Number.isSafeInteger(field) && field >= 0 ? field : null;
}

function normalizeFinishReason(value: string | null): ProviderFinishReason | null {
  if (value === "STOP" || value === "stop") return "stop";
  if (value === "MAX_TOKENS" || value === "length") return "length";
  if (value === "SAFETY" || value === "content_filter") return "content_filter";
  if (value === null) return null;
  return "other";
}

function parseRetryAfter(value: string | null, now: number): number | null {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, 60 * 60 * 1000);
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return null;
  return Math.min(Math.max(0, timestamp - now), 60 * 60 * 1000);
}

function errorCategory(status: number): Extract<BenchmarkProviderOutcome, { kind: "error" }>["category"] {
  if (status === 401 || status === 403) return "auth_config";
  if (status === 429) return "rate_limited";
  if (status >= 500) return "server_error";
  return "http_error";
}

function createRequestSignal(request: PulsePromptRequest): {
  readonly signal: AbortSignal;
  dispose(): void;
} {
  const controller = new AbortController();
  const abortFromCaller = () => controller.abort(request.signal.reason);
  if (request.signal.aborted) {
    abortFromCaller();
  } else {
    request.signal.addEventListener("abort", abortFromCaller, { once: true });
  }
  const timeout = setTimeout(() => {
    controller.abort(new DOMException("Provider request timed out", "TimeoutError"));
  }, request.timeoutMs);
  return {
    signal: controller.signal,
    dispose() {
      clearTimeout(timeout);
      request.signal.removeEventListener("abort", abortFromCaller);
    },
  };
}

async function withRequestSignal<T>(
  request: PulsePromptRequest,
  operation: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const scoped = createRequestSignal(request);
  try {
    return await operation(scoped.signal);
  } finally {
    scoped.dispose();
  }
}

function requestFailureCategory(signal: AbortSignal): "timeout_or_abort" | "network_error" {
  return signal.aborted ? "timeout_or_abort" : "network_error";
}

async function readJsonResponse(response: Response): Promise<unknown> {
  if (!response.body) throw new SyntaxError("Provider response body is empty");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_PROVIDER_RESPONSE_BYTES) {
        await reader.cancel();
        throw new RangeError("Provider response exceeded the size limit");
      }
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown;
}

function discardResponseBody(response: Response): void {
  if (response.body) void response.body.cancel().catch(() => undefined);
}

function elapsed(startedAt: number, now: () => number): number {
  return Math.max(0, Math.round(now() - startedAt));
}

export function createGeminiBenchmarkProvider(options: AdapterOptions & {
  readonly apiKey: string;
  readonly modelId?: string;
}): BenchmarkProvider {
  const modelId = options.modelId ?? DEFAULT_GEMINI_MODEL;
  const fetchImplementation = options.fetchImplementation ?? fetch;
  const now = options.now ?? (() => performance.now());
  const wallClockNow = options.wallClockNow ?? Date.now;

  return {
    providerId: "gemini",
    modelId,
    async call(request) {
      const startedAt = now();
      return withRequestSignal(request, async (signal) => {
      let response: Response;
      try {
        response = await fetchImplementation(
          `${GEMINI_URL}/${encodeURIComponent(modelId)}:generateContent`,
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-goog-api-key": options.apiKey,
            },
            signal,
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: request.systemPrompt }] },
              contents: [{ role: "user", parts: [{ text: request.userPayload }] }],
              generationConfig: {
                temperature: request.temperature,
                maxOutputTokens: request.maxOutputTokens,
                responseMimeType: "application/json",
                responseSchema: request.jsonSchema,
              },
            }),
          },
        );
      } catch {
        return {
          kind: "error",
          providerId: "gemini",
          modelId,
          category: requestFailureCategory(signal),
          httpStatus: null,
          retryAfterMs: null,
          latencyMs: elapsed(startedAt, now),
        };
      }

      const latencyMs = elapsed(startedAt, now);
      if (!response.ok) {
        discardResponseBody(response);
        return {
          kind: "error",
          providerId: "gemini",
          modelId,
          category: errorCategory(response.status),
          httpStatus: response.status,
          retryAfterMs: response.status === 429
            ? parseRetryAfter(response.headers.get("retry-after"), wallClockNow())
            : null,
          latencyMs,
        };
      }

      let body: unknown;
      try {
        body = await readJsonResponse(response);
      } catch {
        if (signal.aborted) {
          return {
            kind: "error",
            providerId: "gemini",
            modelId,
            category: "timeout_or_abort",
            httpStatus: response.status,
            retryAfterMs: null,
            latencyMs: elapsed(startedAt, now),
          };
        }
        return {
          kind: "error",
          providerId: "gemini",
          modelId,
          category: "malformed_json",
          httpStatus: response.status,
          retryAfterMs: null,
          latencyMs: elapsed(startedAt, now),
        };
      }

      const candidate = getArray(body, "candidates")[0];
      const contentParts = getArray(getRecord(candidate, "content"), "parts");
      const text = contentParts
        .map((part) => getString(part, "text"))
        .filter((part): part is string => part !== null)
        .join("");
      const finish = getString(candidate, "finishReason");
      const promptFeedback = getRecord(body, "promptFeedback");
      const blocked = promptFeedback?.blockReason !== undefined
        || finish === "SAFETY";
      const usage = getRecord(body, "usageMetadata");

      return {
        kind: "response",
        providerId: "gemini",
        modelId,
        content: text || null,
        finishReason: normalizeFinishReason(finish),
        refusal: blocked,
        inputTokens: getNonNegativeInteger(usage, "promptTokenCount"),
        outputTokens: getNonNegativeInteger(usage, "candidatesTokenCount"),
        latencyMs: elapsed(startedAt, now),
      };
      });
    },
  };
}

export function createGroqBenchmarkProvider(options: AdapterOptions & {
  readonly apiKey: string;
  readonly modelId?: string;
}): BenchmarkProvider {
  const modelId = options.modelId ?? DEFAULT_GROQ_MODEL;
  const fetchImplementation = options.fetchImplementation ?? fetch;
  const now = options.now ?? (() => performance.now());
  const wallClockNow = options.wallClockNow ?? Date.now;

  return {
    providerId: "groq",
    modelId,
    async call(request) {
      const startedAt = now();
      return withRequestSignal(request, async (signal) => {
      let response: Response;
      try {
        response = await fetchImplementation(GROQ_URL, {
          method: "POST",
          headers: {
            authorization: `Bearer ${options.apiKey}`,
            "content-type": "application/json",
          },
          signal,
          body: JSON.stringify({
            model: modelId,
            messages: [
              { role: "system", content: request.systemPrompt },
              { role: "user", content: request.userPayload },
            ],
            temperature: request.temperature,
            max_completion_tokens: request.maxOutputTokens,
            response_format: {
              type: "json_schema",
              json_schema: {
                name: "campaign_pulse",
                strict: true,
                schema: request.jsonSchema,
              },
            },
          }),
        });
      } catch {
        return {
          kind: "error",
          providerId: "groq",
          modelId,
          category: requestFailureCategory(signal),
          httpStatus: null,
          retryAfterMs: null,
          latencyMs: elapsed(startedAt, now),
        };
      }

      const latencyMs = elapsed(startedAt, now);
      if (!response.ok) {
        discardResponseBody(response);
        return {
          kind: "error",
          providerId: "groq",
          modelId,
          category: errorCategory(response.status),
          httpStatus: response.status,
          retryAfterMs: response.status === 429
            ? parseRetryAfter(response.headers.get("retry-after"), wallClockNow())
            : null,
          latencyMs,
        };
      }

      let body: unknown;
      try {
        body = await readJsonResponse(response);
      } catch {
        if (signal.aborted) {
          return {
            kind: "error",
            providerId: "groq",
            modelId,
            category: "timeout_or_abort",
            httpStatus: response.status,
            retryAfterMs: null,
            latencyMs: elapsed(startedAt, now),
          };
        }
        return {
          kind: "error",
          providerId: "groq",
          modelId,
          category: "malformed_json",
          httpStatus: response.status,
          retryAfterMs: null,
          latencyMs: elapsed(startedAt, now),
        };
      }

      const choice = getArray(body, "choices")[0];
      const message = getRecord(choice, "message");
      const usage = getRecord(body, "usage");
      const refusalValue = getString(message, "refusal");

      return {
        kind: "response",
        providerId: "groq",
        modelId,
        content: getString(message, "content"),
        finishReason: normalizeFinishReason(getString(choice, "finish_reason")),
        refusal: refusalValue === null ? false : refusalValue.length > 0,
        inputTokens: getNonNegativeInteger(usage, "prompt_tokens"),
        outputTokens: getNonNegativeInteger(usage, "completion_tokens"),
        latencyMs: elapsed(startedAt, now),
      };
      });
    },
  };
}

export function createOllamaBenchmarkProvider(options: AdapterOptions & {
  readonly modelId: string;
  readonly localOnlyConfirmed: boolean;
}): BenchmarkProvider {
  if (!options.localOnlyConfirmed || /(?:^|[:_-])cloud(?:$|[:_-])/i.test(options.modelId)) {
    throw new Error("Ollama benchmark requires a confirmed local-only model");
  }

  const fetchImplementation = options.fetchImplementation ?? fetch;
  const now = options.now ?? (() => performance.now());
  const wallClockNow = options.wallClockNow ?? Date.now;

  return {
    providerId: "ollama",
    modelId: options.modelId,
    async call(request) {
      const startedAt = now();
      return withRequestSignal(request, async (signal) => {
      let response: Response;
      try {
        response = await fetchImplementation(OLLAMA_URL, {
          method: "POST",
          headers: { "content-type": "application/json" },
          signal,
          body: JSON.stringify({
            model: options.modelId,
            messages: [
              { role: "system", content: request.systemPrompt },
              { role: "user", content: request.userPayload },
            ],
            stream: false,
            format: request.jsonSchema,
            options: { temperature: request.temperature, num_predict: request.maxOutputTokens },
          }),
        });
      } catch {
        return {
          kind: "error",
          providerId: "ollama",
          modelId: options.modelId,
          category: requestFailureCategory(signal),
          httpStatus: null,
          retryAfterMs: null,
          latencyMs: elapsed(startedAt, now),
        };
      }

      const latencyMs = elapsed(startedAt, now);
      if (!response.ok) {
        discardResponseBody(response);
        return {
          kind: "error",
          providerId: "ollama",
          modelId: options.modelId,
          category: errorCategory(response.status),
          httpStatus: response.status,
          retryAfterMs: response.status === 429
            ? parseRetryAfter(response.headers.get("retry-after"), wallClockNow())
            : null,
          latencyMs,
        };
      }

      let body: unknown;
      try {
        body = await readJsonResponse(response);
      } catch {
        if (signal.aborted) {
          return {
            kind: "error",
            providerId: "ollama",
            modelId: options.modelId,
            category: "timeout_or_abort",
            httpStatus: response.status,
            retryAfterMs: null,
            latencyMs: elapsed(startedAt, now),
          };
        }
        return {
          kind: "error",
          providerId: "ollama",
          modelId: options.modelId,
          category: "malformed_json",
          httpStatus: response.status,
          retryAfterMs: null,
          latencyMs: elapsed(startedAt, now),
        };
      }

      const message = getRecord(body, "message");
      return {
        kind: "response",
        providerId: "ollama",
        modelId: options.modelId,
        content: getString(message, "content"),
        finishReason: normalizeFinishReason(getString(body, "done_reason")),
        refusal: null,
        inputTokens: getNonNegativeInteger(body, "prompt_eval_count"),
        outputTokens: getNonNegativeInteger(body, "eval_count"),
        latencyMs: elapsed(startedAt, now),
      };
      });
    },
  };
}
