import { describe, expect, it } from "vitest";
import { DatabaseUrlError, parseDatabaseUrl } from "@/server/db/databaseUrl";

// Synthetic values only: none of these is a real host or password.
describe("reading DATABASE_URL", () => {
  it("reads a pooler address into separate fields", () => {
    const target = parseDatabaseUrl(
      "postgresql://postgres.abcdefghijklmnop:s3cret-value@aws-0-example-1.pooler.example.com:6543/postgres",
    );
    expect(target).toEqual({
      host: "aws-0-example-1.pooler.example.com",
      port: 6543,
      user: "postgres.abcdefghijklmnop",
      password: "s3cret-value",
      database: "postgres",
      local: false,
    });
  });

  it("decodes a percent-encoded password", () => {
    expect(parseDatabaseUrl("postgres://app:p%40ss%23word%2F1@db.example.com/app").password).toBe("p@ss#word/1");
  });

  it("uses the default port and database when they are left out", () => {
    const target = parseDatabaseUrl("postgresql://app:pw@db.example.com");
    expect(target.port).toBe(5432);
    expect(target.database).toBe("postgres");
  });

  it("ignores options in the address, so they cannot change the TLS settings", () => {
    const target = parseDatabaseUrl("postgresql://app:pw@db.example.com:6543/postgres?sslmode=disable&workaround=x");
    expect(Object.keys(target).sort()).toEqual(["database", "host", "local", "password", "port", "user"]);
    expect(target.local).toBe(false);
  });

  it("treats only this machine as local", () => {
    expect(parseDatabaseUrl("postgresql://app:pw@localhost:5432/app").local).toBe(true);
    expect(parseDatabaseUrl("postgresql://app:pw@127.0.0.1:5432/app").local).toBe(true);
    expect(parseDatabaseUrl("postgresql://app:pw@[::1]:5432/app").local).toBe(true);
    expect(parseDatabaseUrl("postgresql://app:pw@localhost.example.com/app").local).toBe(false);
  });

  it("rejects the dashboard's password placeholder", () => {
    expect(() =>
      parseDatabaseUrl("postgresql://postgres.ref:[YOUR-DATABASE-PASSWORD]@pooler.example.com:6543/postgres"),
    ).toThrow(/placeholder/);
  });

  it("takes the password from a separate setting, leaving the address as the dashboard shows it", () => {
    const pasted = "postgresql://postgres.ref:[YOUR-DATABASE-PASSWORD]@pooler.example.com:6543/postgres";
    expect(parseDatabaseUrl(pasted, "p@ss#100%/raw").password).toBe("p@ss#100%/raw");
    expect(parseDatabaseUrl("postgresql://app@db.example.com/app", "separate").password).toBe("separate");
    // The separate setting wins over a password written in the address.
    expect(parseDatabaseUrl("postgresql://app:old@db.example.com/app", "new").password).toBe("new");
    // An empty separate setting is the same as none.
    expect(() => parseDatabaseUrl(pasted, "")).toThrow(/placeholder/);
  });

  it("rejects other schemes, a missing password and unreadable addresses", () => {
    expect(() => parseDatabaseUrl("mysql://app:pw@db.example.com/app")).toThrow(/postgresql:\/\//);
    expect(() => parseDatabaseUrl("postgresql://app@db.example.com/app")).toThrow(/no password/);
    expect(() => parseDatabaseUrl("not an address")).toThrow(DatabaseUrlError);
    expect(() => parseDatabaseUrl("postgresql://app:100%sure@db.example.com/app")).toThrow(/percent-encoded/);
  });

  it("never repeats the address, which holds the password, in an error", () => {
    const secret = "hunter2-not-real";
    for (const bad of [`mysql://app:${secret}@db.example.com/app`, `postgresql://app:${secret}%zz@db.example.com/app`]) {
      try {
        parseDatabaseUrl(bad);
        throw new Error("expected a failure");
      } catch (error) {
        expect((error as Error).message).not.toContain(secret);
      }
    }
  });
});
