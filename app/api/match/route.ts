import { NextResponse } from "next/server";
import { getAuthenticatedCandidateEmail } from "@/lib/auth/session";
import { crawlPublicJobPage } from "@/lib/crawler/crawl-site";
import { runJdMatchAnalysis } from "@/lib/matcher/match-jd";
import { ProfileDataSchema, type ProfileData } from "@/lib/profile/types";
import {
  normalizeCandidateEmail,
  readLocalProfileFiles,
} from "@/lib/profile/yaml-io";
import { retrieveEvidenceForJd } from "@/lib/rag/retrieve";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface MatchRequestBody {
  candidateEmail?: unknown;
  jobId?: unknown;
  jdText?: unknown;
  jdUrl?: unknown;
  profileId?: unknown;
  portfolioId?: unknown;
  profileData?: unknown;
  resumeText?: unknown;
  stream?: unknown;
}

function buildFallbackJobId(params: {
  company: string;
  title: string;
  jdUrl: string;
}): string {
  if (params.jdUrl) {
    try {
      const segs = new URL(params.jdUrl).pathname.split("/").filter(Boolean);
      const last = segs[segs.length - 1];
      if (last && last.length <= 36) {
        return last;
      }
    } catch {
      // Ignore malformed URL
    }
  }
  const base = [params.company, params.title]
    .filter(Boolean)
    .join("-")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 28);
  const suffix = Math.floor(1000 + Math.random() * 9000);
  return base ? `${base}-${suffix}` : `JD-${suffix}`;
}

function encodeSseEvent(event: string, data: unknown): Uint8Array {
  return new TextEncoder().encode(
    `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
  );
}

export async function POST(request: Request) {
  let body: MatchRequestBody;
  try {
    body = (await request.json()) as MatchRequestBody;
  } catch {
    return NextResponse.json(
      { error: "Request body must be valid JSON." },
      { status: 400 }
    );
  }

  const wantStream =
    body.stream === true ||
    (request.headers.get("accept") ?? "").includes("text/event-stream");

  const rawJobId = typeof body.jobId === "string" ? body.jobId.trim() : "";
  const initialJdText = typeof body.jdText === "string" ? body.jdText.trim() : "";
  const initialJdUrl = typeof body.jdUrl === "string" ? body.jdUrl.trim() : "";

  if (!initialJdText && !initialJdUrl) {
    return NextResponse.json(
      { error: "Please provide a Job Description or a public Job Post URL." },
      { status: 400 }
    );
  }

  let profileId =
    typeof body.profileId === "string" && UUID_PATTERN.test(body.profileId.trim())
      ? body.profileId.trim()
      : null;

  let portfolioId =
    typeof body.portfolioId === "string" &&
    UUID_PATTERN.test(body.portfolioId.trim())
      ? body.portfolioId.trim()
      : null;

  let profileData: ProfileData | null = null;
  if (body.profileData && typeof body.profileData === "object") {
    const parsed = ProfileDataSchema.safeParse(body.profileData);
    if (parsed.success) {
      profileData = parsed.data;
    }
  }

  let resumeText =
    typeof body.resumeText === "string" ? body.resumeText.trim() : "";

  const sessionEmail = await getAuthenticatedCandidateEmail();
  const requestedEmail = normalizeCandidateEmail(
    (typeof body.candidateEmail === "string" ? body.candidateEmail : "") ||
      profileData?.personal.email ||
      ""
  );
  const candidateEmail = sessionEmail || requestedEmail;

  if (sessionEmail && requestedEmail && sessionEmail !== requestedEmail) {
    return NextResponse.json(
      { error: "Session mismatch. Please switch candidate session first." },
      { status: 403 }
    );
  }

  if ((profileId || candidateEmail) && (!profileData || !resumeText || !portfolioId)) {
    try {
      const supabase = getSupabaseAdmin();
      const query = profileId
        ? supabase
            .from("candidate_profiles")
            .select("id, profile_data, resume_text, portfolio_id")
            .eq("id", profileId)
            .maybeSingle()
        : supabase
            .from("candidate_profiles")
            .select("id, profile_data, resume_text, portfolio_id")
            .eq("candidate_email", candidateEmail)
            .order("updated_at", { ascending: false })
            .limit(1)
            .maybeSingle();

      const { data } = await query;
      if (data) {
        if (!profileId && data.id) profileId = data.id as string;
        if (!portfolioId && data.portfolio_id) {
          portfolioId = data.portfolio_id as string;
        }
        if (!profileData && data.profile_data) {
          const parsed = ProfileDataSchema.safeParse(data.profile_data);
          if (parsed.success) profileData = parsed.data;
        }
        if (!resumeText && typeof data.resume_text === "string") {
          resumeText = data.resume_text;
        }
      }
    } catch {
      // Fallback handled below
    }
  }

  if (!profileData && !resumeText && !portfolioId) {
    try {
      const local = await readLocalProfileFiles(candidateEmail || undefined);
      const hasAnyLocalContent =
        Boolean(local.profileData.personal.full_name) ||
        local.profileData.experience.roles.length > 0 ||
        local.profileData.skills.skills.length > 0;
      if (hasAnyLocalContent) {
        profileData = local.profileData;
      }
    } catch {
      // Ignore missing local profile
    }
  }

  if (!profileData && !resumeText && !portfolioId) {
    return NextResponse.json(
      {
        error:
          "Please set up your profile (upload resume or connect portfolio URL) before running a JD match.",
      },
      { status: 400 }
    );
  }

  async function executePipeline(
    emit?: (event: string, data: unknown) => void
  ) {
    let jdText = initialJdText;
    let jdUrl = initialJdUrl;

    if (!jdText && jdUrl) {
      emit?.("stage", {
        phase: "fetching",
        label: "Fetching job post details from URL...",
      });
      const crawledJd = await crawlPublicJobPage(jdUrl);
      jdText = crawledJd.title
        ? `${crawledJd.title}\n\n${crawledJd.text}`
        : crawledJd.text;
      jdUrl = crawledJd.canonicalUrl || crawledJd.sourceUrl;
      emit?.("jd_fetched", {
        url: jdUrl,
        title: crawledJd.title || jdUrl,
        text: crawledJd.text,
      });
    }

    if (!jdText || jdText.length < 30) {
      throw new Error(
        "Job description is too short (at least 30 characters). Please paste the full JD text."
      );
    }

    emit?.("stage", {
      phase: "retrieving",
      label: "Retrieving portfolio & resume evidence...",
    });
    const { evidence, warnings } = await retrieveEvidenceForJd(jdText, {
      profileId,
      portfolioId,
    });

    if (
      portfolioId &&
      evidence.filter((e) => e.origin === "portfolio").length === 0
    ) {
      warnings.push(
        "No portfolio chunks were retrieved; verify portfolio indexing or embedding service."
      );
    }

    emit?.("stage", {
      phase: "matching",
      label: "Computing skill rubric, hard filters & Apply Kit...",
    });
    const result = await runJdMatchAnalysis({
      jdText,
      profileData,
      resumeText,
      retrievedEvidence: evidence,
      warnings,
    });

    let derivedJobId = rawJobId;
    if (!derivedJobId && jdUrl) {
      try {
        const seg = new URL(jdUrl).pathname.split("/").filter(Boolean).pop();
        if (seg && seg.length <= 36) derivedJobId = seg;
      } catch {
        // Ignore
      }
    }

    const jobId =
      derivedJobId ||
      buildFallbackJobId({
        company: result.analysis.job_summary.company,
        title: result.analysis.job_summary.title,
        jdUrl,
      });

    let matchId: string = crypto.randomUUID();
    let createdAt = new Date().toISOString();
    let savedToSupabase = false;

    try {
      const supabase = getSupabaseAdmin();
      const { data: inserted, error: insertError } = await supabase
        .from("jd_matches")
        .insert({
          candidate_email: candidateEmail,
          profile_id: profileId,
          portfolio_id: portfolioId,
          job_id: jobId,
          jd_url: jdUrl || null,
          jd_title: result.analysis.job_summary.title || null,
          company: result.analysis.job_summary.company || "",
          overall_score: Math.round(result.analysis.overall_score),
          should_apply: result.analysis.should_apply,
          application_status: "evaluated",
          notes: "",
          jd_text: jdText.slice(0, 20000),
          result: result.analysis,
          hard_filters: result.hardFilters,
          retrieved_evidence: result.retrievedEvidence,
          warnings: result.warnings,
          model_used: result.modelUsed,
        })
        .select("id, created_at")
        .single();

      if (!insertError && inserted?.id) {
        matchId = inserted.id as string;
        createdAt = (inserted.created_at as string) || createdAt;
        savedToSupabase = true;
      }
    } catch {
      // Non-blocking: client still receives full match and persists locally
    }

    return {
      ...result,
      candidateEmail,
      matchId,
      jobId,
      jdUrl: jdUrl || null,
      jdText,
      applicationStatus: "evaluated" as const,
      notes: "",
      createdAt,
      savedToSupabase,
    };
  }

  if (wantStream) {
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        try {
          const payload = await executePipeline((event, data) => {
            controller.enqueue(encodeSseEvent(event, data));
          });
          controller.enqueue(encodeSseEvent("done", payload));
        } catch (err) {
          const message =
            err instanceof Error
              ? err.message
              : "Failed to evaluate job description match.";
          const isUrlFetchError =
            Boolean(initialJdUrl && !initialJdText) &&
            (message.toLowerCase().includes("http") ||
              message.toLowerCase().includes("could not extract") ||
              message.toLowerCase().includes("unsupported content type") ||
              message.toLowerCase().includes("could not resolve"));
          controller.enqueue(
            encodeSseEvent("error", { error: message, isUrlFetchError })
          );
        } finally {
          controller.close();
        }
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
      },
    });
  }

  try {
    const payload = await executePipeline();
    return NextResponse.json(payload, { status: 200 });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to evaluate job description match.";
    const status = message.toLowerCase().includes("environment variable")
      ? 503
      : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
