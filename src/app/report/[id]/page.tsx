"use client";

import { useParams } from "next/navigation";
import { ReportView } from "@/components/ReportView";

export default function ReportPage() {
  const { id } = useParams<{ id: string }>();
  return <ReportView key={id} sessionId={id} />;
}
