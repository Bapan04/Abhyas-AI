import { idSchema } from "@/shared/schemas";
import { notFound } from "./errors";

/** A malformed id can never match a row, so it is a 404 rather than a 400. */
export function parseId(value: string, what = "Session"): string {
  const parsed = idSchema.safeParse(value);
  if (!parsed.success) throw notFound(what);
  return parsed.data;
}

export type SessionParams = { params: Promise<{ id: string }> };
export type QuestionParams = { params: Promise<{ id: string; questionId: string }> };
