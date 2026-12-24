"use client";

import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { ApiError, api } from "@/client/api";
import { InterviewRoom } from "@/components/InterviewRoom";
import { Button, StateMessage } from "@/components/ui";
import type { CatalogDTO, SessionDTO } from "@/shared/types";

export default function InterviewPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [data, setData] = useState<{ session: SessionDTO; voice: CatalogDTO["voice"] } | null>(null);
  const [error, setError] = useState<{ message: string; notFound: boolean } | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [session, catalog] = await Promise.all([api.getSession(id), api.getCatalog()]);
      // An interview that has ended has nothing left to ask: show its report.
      if (session.status !== "created" && session.status !== "in_progress") {
        router.replace(`/report/${id}`);
        return;
      }
      setData({ session, voice: catalog.voice });
    } catch (err) {
      setError({
        message: err instanceof Error ? err.message : "Could not load the interview.",
        notFound: err instanceof ApiError && err.status === 404,
      });
    }
  }, [id, router]);

  useEffect(() => {
    void load();
  }, [load]);

  if (error?.notFound) {
    return (
      <StateMessage
        title="Interview not found"
        description="It may have been created in a different browser, or the link is incorrect."
        action={<Button variant="primary" onClick={() => router.push("/setup")}>Start a new interview</Button>}
      />
    );
  }
  if (error) {
    return (
      <StateMessage
        title="Could not load the interview"
        description={error.message}
        action={<Button onClick={load}>Try again</Button>}
      />
    );
  }
  if (!data) return <StateMessage busy title="Loading your interview…" />;

  return <InterviewRoom initialSession={data.session} voice={data.voice} />;
}
