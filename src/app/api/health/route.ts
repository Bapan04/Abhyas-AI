import { getDb } from "@/server/db/client";
import { json, route } from "@/server/http/handler";

export const dynamic = "force-dynamic";

/**
 * Liveness probe: also proves the database answers, and says which kind is in
 * use ("postgres" = hosted through DATABASE_URL, "embedded" = local folder).
 */
export const GET = route(async () => {
  const db = await getDb();
  await db.query("SELECT 1");
  return json({ status: "ok", database: db.kind, time: new Date().toISOString() });
});
