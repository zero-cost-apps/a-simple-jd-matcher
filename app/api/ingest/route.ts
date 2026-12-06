import { NextResponse } from "next/server";
import {
  buildSessionCookieConfig,
  createSessionToken,
  getAuthenticatedCandidateEmail,
} from "@/lib/auth/session";
import { normalizeCandidateEmail } from "@/lib/profile/yaml-io";
import {
  ingestPortfolio,
  linkPortfolioToCandidateEmail,
} from "@/lib/rag/ingest";

function classifyErrorStatus(message: string): number {
  const lower = message.toLowerCase();
  if (lower.includes("currently being indexed") || lower.includes("in queue")) {
    return 409;
  }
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
  if (
    lower.includes("(401)") ||
    lower.includes("(403)") ||
    lower.includes("unauthorized")
  ) {
    return 502;
  }
  if (
    lower.includes("invalid url") ||
    lower.includes("only http") ||
    lower.includes("not allowed") ||
    lower.includes("did not return html") ||
    lower.includes("unsupported content type") ||
    lower.includes("robots.txt") ||
    lower.includes("could not resolve") ||
    lower.includes("returned http") ||
    lower.includes("no readable text") ||
    lower.includes("no non-empty")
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

  const rawUrl =
    typeof body === "object" && body !== null && "url" in body
      ? (body as { url?: unknown }).url
      : undefined;
  const refresh =
    typeof body === "object" && body !== null && "refresh" in body
      ? (body as { refresh?: unknown }).refresh === true
      : false;
  const rawEmail =
    typeof body === "object" && body !== null && "candidateEmail" in body
      ? (body as { candidateEmail?: unknown }).candidateEmail
      : undefined;

  const sessionEmail = await getAuthenticatedCandidateEmail();
  const requestedEmail =
    typeof rawEmail === "string" ? normalizeCandidateEmail(rawEmail) : "";

  if (typeof rawUrl !== "string" || !rawUrl.trim()) {
    return NextResponse.json(
      { error: "Please provide a portfolio URL." },
      { status: 400 }
    );
  }

  if (rawUrl.trim().length > 2048) {
    return NextResponse.json(
      { error: "URL is too long (maximum 2048 characters)." },
      { status: 400 }
    );
  }

  const targetUrl = rawUrl.trim();

  try {
    const summary = await ingestPortfolio(targetUrl, { refresh });
    const candidateEmail =
      requestedEmail ||
      sessionEmail ||
      `portfolio@${summary.normalizedHost}`;
    const linkedProfileId = await linkPortfolioToCandidateEmail(
      candidateEmail,
      summary.portfolioId
    );
    const response = NextResponse.json(
      { ...summary, candidateEmail, profileId: linkedProfileId },
      { status: 200 }
    );
    response.cookies.set(
      buildSessionCookieConfig(createSessionToken(candidateEmail))
    );
    return response;
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to ingest portfolio website.";
    const status = classifyErrorStatus(message);
    return NextResponse.json({ error: message }, { status });
  }
}
