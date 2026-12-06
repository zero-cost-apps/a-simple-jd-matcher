import { NextResponse } from "next/server";
import { ingestSinglePage } from "@/lib/rag/ingest";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function classifyPageErrorStatus(message: string): number {
  const lower = message.toLowerCase();
  if (lower.includes("429") || lower.includes("rate limit")) {
    return 429;
  }
  if (
    lower.includes("missing or placeholder environment variable") ||
    lower.includes("unsupported embedding_provider") ||
    lower.includes("could not connect to ollama") ||
    lower.includes("could not connect to cloudflare") ||
    lower.includes("supabase")
  ) {
    return 503;
  }
  if (lower.includes("portfolio not found")) {
    return 404;
  }
  if (
    lower.includes("invalid url") ||
    lower.includes("valid http") ||
    lower.includes("must match this portfolio") ||
    lower.includes("not allowed") ||
    lower.includes("unsupported content type") ||
    lower.includes("could not resolve") ||
    lower.includes("returned http") ||
    lower.includes("no readable text")
  ) {
    return 400;
  }
  return 500;
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Request body must be valid JSON." },
      { status: 400 }
    );
  }

  const portfolioId =
    typeof body === "object" && body !== null && "portfolioId" in body
      ? (body as { portfolioId?: unknown }).portfolioId
      : undefined;
  const pageUrl =
    typeof body === "object" && body !== null && "pageUrl" in body
      ? (body as { pageUrl?: unknown }).pageUrl
      : undefined;

  if (typeof portfolioId !== "string" || !UUID_PATTERN.test(portfolioId.trim())) {
    return NextResponse.json(
      { error: "A valid portfolioId is required." },
      { status: 400 }
    );
  }

  if (typeof pageUrl !== "string" || !pageUrl.trim()) {
    return NextResponse.json(
      { error: "Please provide a page URL to index." },
      { status: 400 }
    );
  }

  if (pageUrl.trim().length > 2048) {
    return NextResponse.json(
      { error: "Page URL is too long (maximum 2048 characters)." },
      { status: 400 }
    );
  }

  const startedAt = Date.now();
  console.info("[api/ingest/page] POST request", {
    portfolioId: portfolioId.trim(),
    pageUrl: pageUrl.trim(),
  });

  try {
    const result = await ingestSinglePage(portfolioId.trim(), pageUrl.trim());
    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to index page.";
    const status = classifyPageErrorStatus(message);
    console.error("[api/ingest/page] Failed", {
      portfolioId: portfolioId.trim(),
      status,
      durationMs: Date.now() - startedAt,
      error: message,
    });
    return NextResponse.json({ error: message }, { status });
  }
}
