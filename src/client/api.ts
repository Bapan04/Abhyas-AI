import type { CreateSessionInput, SaveAnswerInput } from "@/shared/schemas";
import type {
  ApiErrorBody,
  CatalogDTO,
  ReportDTO,
  SessionDTO,
  SessionListItemDTO,
} from "@/shared/types";

/**
 * Browser-side API client. Every call has a timeout, and calls to idempotent
 * endpoints are retried with backoff, so a flaky connection does not turn
 * into a lost answer or a stuck screen.
 */

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
  ) {
    super(message);
    this.name = "ApiError";
  }

  /** No response reached us: offline, DNS, timeout. */
  get isNetwork(): boolean {
    return this.status === 0;
  }

  get isTransient(): boolean {
    return this.isNetwork || this.status === 429 || this.status >= 500;
  }
}

interface RequestOptions {
  method?: "GET" | "POST" | "PUT";
  body?: unknown;
  formData?: FormData;
  timeoutMs?: number;
  /** Extra attempts. Only pass for endpoints that are safe to repeat. */
  retries?: number;
  signal?: AbortSignal;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function once(path: string, options: RequestOptions): Promise<Response> {
  const { method = "GET", body, formData, timeoutMs = 15_000, signal } = options;
  const timeout = AbortSignal.timeout(timeoutMs);

  let response: Response;
  try {
    response = await fetch(path, {
      method,
      headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: formData ?? (body !== undefined ? JSON.stringify(body) : undefined),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      credentials: "same-origin",
      cache: "no-store",
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    const timedOut = error instanceof DOMException && error.name === "TimeoutError";
    throw new ApiError(
      timedOut
        ? "The server took too long to respond."
        : "Could not reach the server. Check your internet connection.",
      0,
      timedOut ? "timeout" : "network_error",
    );
  }

  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as ApiErrorBody | null;
    throw new ApiError(
      payload?.error.message ?? "The request failed. Please try again.",
      response.status,
      payload?.error.code ?? "http_error",
    );
  }
  return response;
}

async function request(path: string, options: RequestOptions = {}): Promise<Response> {
  const retries = options.retries ?? 0;
  for (let attempt = 0; ; attempt++) {
    try {
      return await once(path, options);
    } catch (error) {
      const retriable = error instanceof ApiError && error.isTransient && attempt < retries;
      if (!retriable) throw error;
      await sleep(400 * 2 ** attempt + Math.random() * 250);
    }
  }
}

async function requestJson<T>(path: string, options?: RequestOptions): Promise<T> {
  return (await request(path, options)).json() as Promise<T>;
}

export const api = {
  getCatalog: () => requestJson<CatalogDTO>("/api/catalog", { retries: 2 }),

  listSessions: () =>
    requestJson<{ sessions: SessionListItemDTO[] }>("/api/sessions", { retries: 2 }).then((r) => r.sessions),

  /** Safe to retry: the server de-duplicates on `clientRequestId`. */
  createSession: (input: CreateSessionInput) =>
    requestJson<{ session: SessionDTO }>("/api/sessions", { method: "POST", body: input, retries: 2 }).then(
      (r) => r.session,
    ),

  getSession: (id: string) =>
    requestJson<{ session: SessionDTO }>(`/api/sessions/${id}`, { retries: 2 }).then((r) => r.session),

  startSession: (id: string) =>
    requestJson<{ session: SessionDTO }>(`/api/sessions/${id}/start`, { method: "POST", retries: 2 }).then(
      (r) => r.session,
    ),

  /** Upsert on the server, so retrying cannot duplicate the answer. */
  saveAnswer: (id: string, questionId: string, input: SaveAnswerInput) =>
    requestJson<{ session: SessionDTO }>(`/api/sessions/${id}/questions/${questionId}/answer`, {
      method: "PUT",
      body: input,
      retries: 3,
    }).then((r) => r.session),

  skipQuestion: (id: string, questionId: string) =>
    requestJson<{ session: SessionDTO }>(`/api/sessions/${id}/questions/${questionId}/skip`, {
      method: "POST",
      retries: 3,
    }).then((r) => r.session),

  endSession: (id: string) =>
    requestJson<{ session: SessionDTO }>(`/api/sessions/${id}/end`, { method: "POST", retries: 3 }).then(
      (r) => r.session,
    ),

  requestEvaluation: (id: string) =>
    requestJson<{ outcome: "started" | "already_running" | "already_done" }>(`/api/sessions/${id}/evaluate`, {
      method: "POST",
      retries: 2,
    }),

  getReport: (id: string) => requestJson<ReportDTO>(`/api/sessions/${id}/report`, { retries: 1 }),

  transcribe: (sessionId: string, audio: Blob) => {
    const form = new FormData();
    form.append("sessionId", sessionId);
    form.append("audio", audio, "answer");
    return requestJson<{ transcript: string }>("/api/stt", {
      method: "POST",
      formData: form,
      timeoutMs: 60_000,
      retries: 1,
    }).then((r) => r.transcript);
  },

  synthesize: async (sessionId: string, text: string, signal: AbortSignal) => {
    const response = await request("/api/tts", {
      method: "POST",
      body: { sessionId, text },
      timeoutMs: 12_000,
      signal,
    });
    return response.blob();
  },
};
