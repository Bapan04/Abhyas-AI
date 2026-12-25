/**
 * Reads a Postgres connection string into separate fields.
 *
 * The fields are handed to the driver one by one instead of passing the
 * string through, so that options inside the string (such as `sslmode`)
 * cannot silently override the TLS settings chosen in `client.ts`.
 *
 * Error messages never include the string itself: it contains the password.
 */

export interface DatabaseTarget {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  /** A database on this machine: no TLS. */
  local: boolean;
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

const HINT =
  "Copy the connection string again and replace only the password. " +
  "Characters such as @ # ? / % or a space inside the password must be percent-encoded.";

export class DatabaseUrlError extends Error {
  constructor(message: string) {
    super(`DATABASE_URL ${message}`);
    this.name = "DatabaseUrlError";
  }
}

function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    throw new DatabaseUrlError(`contains a character that is not percent-encoded. ${HINT}`);
  }
}

export function parseDatabaseUrl(raw: string): DatabaseTarget {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new DatabaseUrlError(`is not a valid address. ${HINT}`);
  }

  if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") {
    throw new DatabaseUrlError("must start with postgresql://");
  }

  const host = url.hostname.replace(/^\[|\]$/g, "");
  const user = decode(url.username);
  const password = decode(url.password);
  if (!host || !user) throw new DatabaseUrlError(`is missing the host or the user name. ${HINT}`);
  if (!password) throw new DatabaseUrlError("has no password.");

  // The dashboard shows a placeholder where the password goes.
  if (/^\[.*\]$/.test(password) || password.toUpperCase().includes("YOUR-")) {
    throw new DatabaseUrlError("still contains the password placeholder. Replace it with the database password.");
  }

  const port = url.port ? Number(url.port) : 5432;
  const database = decode(url.pathname.replace(/^\//, "")) || "postgres";

  return { host, port, user, password, database, local: LOCAL_HOSTS.has(host) };
}
