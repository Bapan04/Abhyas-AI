import { getDb } from "@/server/db/client";
import { json, route } from "@/server/http/handler";

export const dynamic = "force-dynamic";

/** Liveness probe: also proves the database file is reachable. */
export const GET = route(async () => {
  getDb().prepare("SELECT 1").get();
  return json({ status: "ok", time: new Date().toISOString() });
});
