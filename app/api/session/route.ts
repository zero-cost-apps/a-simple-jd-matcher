import { NextResponse } from "next/server";
import {
  buildClearSessionCookieConfig,
  buildSessionCookieConfig,
  createSessionToken,
  getAuthenticatedCandidateEmail,
  hashPin,
  verifyPin,
} from "@/lib/auth/session";
import { normalizeCandidateEmail } from "@/lib/profile/yaml-io";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

export async function GET() {
  const email = await getAuthenticatedCandidateEmail();
  return NextResponse.json(
    { authenticated: Boolean(email), candidateEmail: email },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}

export async function POST(request: Request) {
  let body: { email?: unknown; pin?: unknown };
  try {
    body = (await request.json()) as { email?: unknown; pin?: unknown };
  } catch {
    return NextResponse.json(
      { error: "Request body must be valid JSON." },
      { status: 400 }
    );
  }

  const email =
    typeof body.email === "string" ? normalizeCandidateEmail(body.email) : "";
  const pin = typeof body.pin === "string" ? body.pin.trim() : "";

  if (!email || !email.includes("@")) {
    return NextResponse.json(
      { error: "Please enter a valid candidate email address." },
      { status: 400 }
    );
  }

  // Verify access PIN if the candidate has set one in Supabase
  try {
    const supabase = getSupabaseAdmin();
    const { data } = await supabase
      .from("candidate_profiles")
      .select("id, access_pin_hash")
      .eq("candidate_email", email)
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    const storedHash =
      data && typeof data.access_pin_hash === "string"
        ? data.access_pin_hash
        : "";

    if (storedHash && !verifyPin(pin, storedHash)) {
      return NextResponse.json(
        { error: "Invalid access PIN for this candidate profile." },
        { status: 401 }
      );
    }

    // If user provided a PIN on a profile without a PIN yet, store its hash
    if (data?.id && !storedHash && pin) {
      await supabase
        .from("candidate_profiles")
        .update({ access_pin_hash: hashPin(pin) })
        .eq("id", data.id);
    }
  } catch {
    // Allow local/offline session when Supabase candidate_profiles isn't initialized
  }

  const token = createSessionToken(email);
  const response = NextResponse.json(
    { authenticated: true, candidateEmail: email },
    { status: 200 }
  );
  response.cookies.set(buildSessionCookieConfig(token));
  return response;
}

export async function DELETE() {
  const response = NextResponse.json(
    { authenticated: false, candidateEmail: null },
    { status: 200 }
  );
  response.cookies.set(buildClearSessionCookieConfig());
  return response;
}
