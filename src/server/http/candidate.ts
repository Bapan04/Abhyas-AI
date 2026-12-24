import { randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import { z } from "zod";

/**
 * Anonymous candidate identity.
 *
 * The brief makes authentication optional, so instead of accounts each
 * browser gets a random id in an httpOnly cookie. Sessions are scoped to it:
 * history survives a refresh, and one visitor cannot read another's
 * transcripts by guessing a URL. JavaScript on the page cannot read the
 * cookie, and it carries no personal data.
 */

const COOKIE_NAME = "abhyas_candidate";
const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;
const candidateIdSchema = z.uuid();

/** The current candidate id, or null for a first-time visitor. */
export async function getCandidateId(): Promise<string | null> {
  const value = (await cookies()).get(COOKIE_NAME)?.value;
  return candidateIdSchema.safeParse(value).success ? (value as string) : null;
}

/** Returns the candidate id, issuing the cookie on first use. */
export async function ensureCandidateId(): Promise<string> {
  const existing = await getCandidateId();
  if (existing) return existing;

  const id = randomUUID();
  (await cookies()).set(COOKIE_NAME, id, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: ONE_YEAR_SECONDS,
  });
  return id;
}
