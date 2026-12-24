import { NextResponse } from "next/server";
import { ZodError } from "zod";
import type { ApiErrorBody } from "@/shared/types";
import { AppError, badRequest } from "./errors";

/**
 * Wraps a route handler so every route reports errors the same way and no
 * internal detail (stack, SQL, provider message) reaches the client.
 */
export function route<Args extends unknown[]>(
  handler: (request: Request, ...args: Args) => Promise<Response>,
): (request: Request, ...args: Args) => Promise<Response> {
  return async (request, ...args) => {
    try {
      return await handler(request, ...args);
    } catch (error) {
      return toErrorResponse(error, request);
    }
  };
}

function toErrorResponse(error: unknown, request: Request): Response {
  if (error instanceof AppError) {
    return NextResponse.json<ApiErrorBody>(
      { error: { code: error.code, message: error.message } },
      { status: error.status, headers: error.headers },
    );
  }
  if (error instanceof ZodError) {
    const first = error.issues[0];
    const field = first?.path.join(".");
    const message = first ? (field ? `${field}: ${first.message}` : first.message) : "Invalid request.";
    return NextResponse.json<ApiErrorBody>({ error: { code: "validation_error", message } }, { status: 400 });
  }

  // Unexpected: log for the operator, return a generic message.
  const url = new URL(request.url);
  console.error(`[api] ${request.method} ${url.pathname} failed:`, error);
  return NextResponse.json<ApiErrorBody>(
    { error: { code: "internal_error", message: "Something went wrong on our side. Please try again." } },
    { status: 500 },
  );
}

/** Parse a JSON body, turning malformed JSON into a 400 instead of a 500. */
export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw badRequest("The request body must be valid JSON.", "invalid_json");
  }
}

export function json<T>(body: T, init?: ResponseInit): Response {
  return NextResponse.json(body, {
    ...init,
    headers: { "Cache-Control": "no-store", ...init?.headers },
  });
}
