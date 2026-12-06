import { NextResponse } from "next/server";
import { getIngestStatus } from "@/lib/rag/ingest";

export async function GET() {
  try {
    const status = await getIngestStatus();
    return NextResponse.json(status, {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to check ingest status.";
    console.error("[api/ingest/status] Failed", { error: message });
    return NextResponse.json(
      { busy: false, activeCount: 0, activeHost: null, error: message },
      { status: 503 }
    );
  }
}
