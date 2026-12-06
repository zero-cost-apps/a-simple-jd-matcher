import { NextResponse } from "next/server";
import { getChatProvider, getEmbeddingProvider } from "@/lib/config";

export async function GET() {
  const supabaseConfigured = Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() &&
      process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
  );

  let chatProvider = "unknown";
  let embeddingProvider = "unknown";
  try {
    chatProvider = getChatProvider();
  } catch {
    chatProvider = "invalid";
  }
  try {
    embeddingProvider = getEmbeddingProvider();
  } catch {
    embeddingProvider = "invalid";
  }

  return NextResponse.json(
    {
      status: "ok",
      timestamp: new Date().toISOString(),
      chatProvider,
      embeddingProvider,
      supabaseConfigured,
    },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
