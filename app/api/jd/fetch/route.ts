import { NextResponse } from "next/server";
import { crawlPublicJobPage } from "@/lib/crawler/crawl-site";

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

  if (typeof rawUrl !== "string" || !rawUrl.trim()) {
    return NextResponse.json(
      { error: "Please provide a job posting URL." },
      { status: 400 }
    );
  }

  if (rawUrl.trim().length > 2048) {
    return NextResponse.json(
      { error: "URL is too long (maximum 2048 characters)." },
      { status: 400 }
    );
  }

  try {
    const page = await crawlPublicJobPage(rawUrl.trim());
    return NextResponse.json(
      {
        url: page.canonicalUrl || page.sourceUrl,
        title: page.title,
        text: page.text,
      },
      { status: 200 }
    );
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to fetch job description URL.";
    const lower = message.toLowerCase();
    const status =
      lower.includes("valid http") ||
      lower.includes("invalid url") ||
      lower.includes("not allowed") ||
      lower.includes("unsupported content type") ||
      lower.includes("could not extract") ||
      lower.includes("returned http")
        ? 400
        : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
