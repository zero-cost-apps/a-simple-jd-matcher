import { NextResponse } from "next/server";
import { getAuthenticatedCandidateEmail } from "@/lib/auth/session";
import { normalizeCandidateEmail } from "@/lib/profile/yaml-io";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const VALID_STATUSES = new Set([
  "evaluated",
  "applied",
  "interviewing",
  "offer",
  "rejected",
  "skipped",
]);

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const rawEmail = searchParams.get("email") ?? "";
  const requestedEmail = normalizeCandidateEmail(rawEmail);
  const sessionEmail = await getAuthenticatedCandidateEmail();
  const candidateEmail = sessionEmail || requestedEmail;

  if (sessionEmail && requestedEmail && sessionEmail !== requestedEmail) {
    return NextResponse.json(
      { error: "Session mismatch." },
      { status: 403 }
    );
  }

  if (!candidateEmail) {
    return NextResponse.json(
      { matches: [], supabaseAvailable: true },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  }

  try {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("jd_matches")
      .select(
        "id, candidate_email, job_id, jd_url, jd_title, company, overall_score, should_apply, application_status, notes, jd_text, result, hard_filters, retrieved_evidence, warnings, model_used, created_at"
      )
      .eq("candidate_email", candidateEmail)
      .order("created_at", { ascending: false })
      .limit(50);

    if (error) {
      return NextResponse.json(
        { matches: [], supabaseAvailable: false, warning: error.message },
        { status: 200, headers: { "Cache-Control": "no-store" } }
      );
    }

    const matches = (data ?? []).map((row) => ({
      matchId: row.id as string,
      candidateEmail: String(row.candidate_email ?? candidateEmail),
      jobId: (row.job_id as string) || "Untitled JD",
      jdUrl: (row.jd_url as string | null) ?? null,
      jdText: (row.jd_text as string) || "",
      applicationStatus: (row.application_status as string) || "evaluated",
      notes: (row.notes as string) || "",
      analysis: row.result,
      hardFilters: Array.isArray(row.hard_filters) ? row.hard_filters : [],
      retrievedEvidence: Array.isArray(row.retrieved_evidence)
        ? row.retrieved_evidence
        : [],
      warnings: Array.isArray(row.warnings) ? row.warnings : [],
      modelUsed: (row.model_used as string) || "",
      createdAt: row.created_at as string,
      savedToSupabase: true,
    }));

    return NextResponse.json(
      { matches, supabaseAvailable: true },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  } catch {
    return NextResponse.json(
      { matches: [], supabaseAvailable: false },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  }
}

export async function PATCH(request: Request) {
  let body: {
    id?: unknown;
    email?: unknown;
    applicationStatus?: unknown;
    notes?: unknown;
  };
  try {
    body = (await request.json()) as {
      id?: unknown;
      email?: unknown;
      applicationStatus?: unknown;
      notes?: unknown;
    };
  } catch {
    return NextResponse.json(
      { error: "Request body must be valid JSON." },
      { status: 400 }
    );
  }

  const id = typeof body.id === "string" ? body.id.trim() : "";
  if (!id || !UUID_PATTERN.test(id)) {
    return NextResponse.json(
      { error: "A valid match id is required." },
      { status: 400 }
    );
  }

  const sessionEmail = await getAuthenticatedCandidateEmail();
  const requestedEmail =
    typeof body.email === "string" ? normalizeCandidateEmail(body.email) : "";
  const candidateEmail = sessionEmail || requestedEmail;

  if (sessionEmail && requestedEmail && sessionEmail !== requestedEmail) {
    return NextResponse.json({ error: "Session mismatch." }, { status: 403 });
  }

  const updateFields: Record<string, string> = {};
  if (
    typeof body.applicationStatus === "string" &&
    VALID_STATUSES.has(body.applicationStatus)
  ) {
    updateFields.application_status = body.applicationStatus;
  }
  if (typeof body.notes === "string") {
    updateFields.notes = body.notes.slice(0, 2000);
  }

  if (Object.keys(updateFields).length === 0) {
    return NextResponse.json(
      { error: "No valid status or notes update provided." },
      { status: 400 }
    );
  }

  try {
    const supabase = getSupabaseAdmin();
    const query = candidateEmail
      ? supabase
          .from("jd_matches")
          .update(updateFields)
          .eq("id", id)
          .eq("candidate_email", candidateEmail)
      : supabase.from("jd_matches").update(updateFields).eq("id", id);

    const { error } = await query;
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json({ updated: true, id, ...updateFields }, { status: 200 });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to update match status.",
      },
      { status: 500 }
    );
  }
}

export async function DELETE(request: Request) {
  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id")?.trim();
  const rawEmail = searchParams.get("email") ?? "";
  const requestedEmail = normalizeCandidateEmail(rawEmail);
  const sessionEmail = await getAuthenticatedCandidateEmail();
  const candidateEmail = sessionEmail || requestedEmail;

  if (sessionEmail && requestedEmail && sessionEmail !== requestedEmail) {
    return NextResponse.json({ error: "Session mismatch." }, { status: 403 });
  }

  if (!id || !UUID_PATTERN.test(id)) {
    return NextResponse.json(
      { error: "A valid match id is required." },
      { status: 400 }
    );
  }

  try {
    const supabase = getSupabaseAdmin();
    const query = candidateEmail
      ? supabase
          .from("jd_matches")
          .delete()
          .eq("id", id)
          .eq("candidate_email", candidateEmail)
      : supabase.from("jd_matches").delete().eq("id", id);

    const { error } = await query;
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json({ deleted: true, id }, { status: 200 });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to delete match history.",
      },
      { status: 500 }
    );
  }
}
