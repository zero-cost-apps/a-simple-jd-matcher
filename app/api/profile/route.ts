import { NextResponse } from "next/server";
import { getAuthenticatedCandidateEmail } from "@/lib/auth/session";
import {
  PreferencesSchema,
  ProfileDataSchema,
} from "@/lib/profile/types";
import {
  normalizeCandidateEmail,
  readLocalProfileFiles,
  serializeProfileToYamlMap,
  writeLocalProfileFiles,
} from "@/lib/profile/yaml-io";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

interface CandidateListItem {
  email: string;
  label: string;
  hasResume: boolean;
  hasPortfolio: boolean;
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const wantList = searchParams.get("list") === "true";
  const rawEmail = searchParams.get("email") ?? "";
  const requestedEmail = rawEmail ? normalizeCandidateEmail(rawEmail) : "";
  const sessionEmail = await getAuthenticatedCandidateEmail();

  if (wantList) {
    // Only return the authenticated candidate in production; allow local baseline discovery in non-prod localhost
    const allowLocalDirectory =
      process.env.NODE_ENV !== "production" ||
      process.env.ALLOW_PUBLIC_CANDIDATE_LIST === "true";

    const byEmail = new Map<string, CandidateListItem>();

    if (sessionEmail) {
      try {
        const supabase = getSupabaseAdmin();
        const { data } = await supabase
          .from("candidate_profiles")
          .select("candidate_email, label, resume_text, portfolio_id")
          .eq("candidate_email", sessionEmail)
          .order("updated_at", { ascending: false })
          .limit(1);

        for (const row of data ?? []) {
          const em = normalizeCandidateEmail(String(row.candidate_email ?? ""));
          if (!em) continue;
          byEmail.set(em, {
            email: em,
            label: String(row.label || em),
            hasResume: Boolean(row.resume_text),
            hasPortfolio: Boolean(row.portfolio_id),
          });
        }
      } catch {
        // Ignore
      }
    }

    if (allowLocalDirectory) {
      try {
        const local = await readLocalProfileFiles();
        const localEmail = normalizeCandidateEmail(
          local.profileData.personal.email
        );
        if (localEmail && !byEmail.has(localEmail)) {
          byEmail.set(localEmail, {
            email: localEmail,
            label: local.profileData.personal.full_name || localEmail,
            hasResume:
              local.profileData.experience.roles.length > 0 ||
              local.profileData.skills.skills.length > 0,
            hasPortfolio: Boolean(local.profileData.personal.links.portfolio),
          });
        }
      } catch {
        // Ignore
      }
    }

    return NextResponse.json(
      { candidates: Array.from(byEmail.values()) },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  }

  const email = requestedEmail || sessionEmail || "";

  // Enforce session isolation when a signed session exists for a different email
  if (sessionEmail && requestedEmail && sessionEmail !== requestedEmail) {
    return NextResponse.json(
      { error: "Session mismatch. Please switch candidate session first." },
      { status: 403 }
    );
  }

  if (email) {
    try {
      const supabase = getSupabaseAdmin();
      const { data: profileRow } = await supabase
        .from("candidate_profiles")
        .select(
          "id, candidate_email, access_pin_hash, label, resume_filename, resume_text, portfolio_id, profile_data, profile_yaml"
        )
        .eq("candidate_email", email)
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (profileRow) {
        // If profile has a PIN lock and requester lacks an authenticated session for this email, deny read
        if (profileRow.access_pin_hash && sessionEmail !== email) {
          return NextResponse.json(
            {
              error: "PIN required to access this candidate profile.",
              requiresPin: true,
            },
            { status: 401 }
          );
        }

        const parsedData = ProfileDataSchema.safeParse(profileRow.profile_data);
        const profileData = parsedData.success
          ? parsedData.data
          : ProfileDataSchema.parse({});
        const profileYaml =
          profileRow.profile_yaml &&
          typeof profileRow.profile_yaml === "object" &&
          "personal.yaml" in profileRow.profile_yaml
            ? profileRow.profile_yaml
            : serializeProfileToYamlMap(profileData);

        let portfolioInfo: {
          portfolioId: string;
          normalizedUrl: string;
          normalizedHost: string;
          chunksStored: number;
        } | null = null;

        if (profileRow.portfolio_id) {
          const { data: portRow } = await supabase
            .from("portfolios")
            .select("id, normalized_url, normalized_host")
            .eq("id", profileRow.portfolio_id)
            .maybeSingle();

          if (portRow?.id) {
            const { count } = await supabase
              .from("portfolio_chunks")
              .select("id", { count: "exact", head: true })
              .eq("portfolio_id", portRow.id);

            portfolioInfo = {
              portfolioId: portRow.id as string,
              normalizedUrl: String(portRow.normalized_url ?? ""),
              normalizedHost: String(portRow.normalized_host ?? ""),
              chunksStored: count ?? 0,
            };
          }
        }

        return NextResponse.json(
          {
            found: true,
            candidateEmail: email,
            profileId: profileRow.id as string,
            resumeFilename: String(profileRow.resume_filename ?? ""),
            resumeText: String(profileRow.resume_text ?? ""),
            profileData,
            profileYaml,
            portfolio: portfolioInfo,
            hasPin: Boolean(profileRow.access_pin_hash),
          },
          { status: 200, headers: { "Cache-Control": "no-store" } }
        );
      }
    } catch {
      // Fall back to local disk check below
    }
  }

  try {
    const local = await readLocalProfileFiles(email || undefined);
    const resolvedEmail =
      email || normalizeCandidateEmail(local.profileData.personal.email);
    const hasContent =
      Boolean(local.profileData.personal.full_name) ||
      local.profileData.experience.roles.length > 0 ||
      local.profileData.skills.skills.length > 0;

    return NextResponse.json(
      {
        found: hasContent,
        candidateEmail: resolvedEmail,
        profileId: null,
        resumeFilename: local.resumeFiles[0] ?? "",
        resumeText: "",
        profileData: local.profileData,
        profileYaml: local.profileYaml,
        portfolio: null,
        hasPin: false,
      },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to load candidate profile.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  let body: {
    candidateEmail?: unknown;
    preferences?: unknown;
    profileData?: unknown;
  };
  try {
    body = (await request.json()) as {
      candidateEmail?: unknown;
      preferences?: unknown;
      profileData?: unknown;
    };
  } catch {
    return NextResponse.json(
      { error: "Request body must be valid JSON." },
      { status: 400 }
    );
  }

  const sessionEmail = await getAuthenticatedCandidateEmail();
  const requestedEmail =
    typeof body.candidateEmail === "string"
      ? normalizeCandidateEmail(body.candidateEmail)
      : "";
  const email = sessionEmail || requestedEmail;

  if (!email) {
    return NextResponse.json(
      { error: "Candidate email is required to update preferences." },
      { status: 400 }
    );
  }

  if (sessionEmail && requestedEmail && sessionEmail !== requestedEmail) {
    return NextResponse.json(
      { error: "Session mismatch." },
      { status: 403 }
    );
  }

  const parsedPrefs = PreferencesSchema.safeParse(body.preferences);
  if (!parsedPrefs.success) {
    return NextResponse.json(
      { error: "Invalid preferences payload." },
      { status: 400 }
    );
  }

  let baseProfile = ProfileDataSchema.parse({});
  if (body.profileData && typeof body.profileData === "object") {
    const parsed = ProfileDataSchema.safeParse(body.profileData);
    if (parsed.success) {
      baseProfile = parsed.data;
    }
  } else {
    try {
      const local = await readLocalProfileFiles(email);
      baseProfile = local.profileData;
    } catch {
      // Ignore
    }
  }

  const updatedProfile = {
    ...baseProfile,
    preferences: parsedPrefs.data,
  };
  const updatedYaml = serializeProfileToYamlMap(updatedProfile);

  await writeLocalProfileFiles(updatedYaml, undefined, email);

  try {
    const supabase = getSupabaseAdmin();
    const { data: existing } = await supabase
      .from("candidate_profiles")
      .select("id")
      .eq("candidate_email", email)
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (existing?.id) {
      await supabase
        .from("candidate_profiles")
        .update({
          profile_data: updatedProfile,
          profile_yaml: updatedYaml,
          updated_at: new Date().toISOString(),
        })
        .eq("id", existing.id);
    } else {
      await supabase.from("candidate_profiles").insert({
        candidate_email: email,
        label: updatedProfile.personal.full_name || email,
        profile_data: updatedProfile,
        profile_yaml: updatedYaml,
        updated_at: new Date().toISOString(),
      });
    }
  } catch {
    // Non-fatal if Supabase tables not yet initialized
  }

  return NextResponse.json(
    {
      candidateEmail: email,
      profileData: updatedProfile,
      profileYaml: updatedYaml,
    },
    { status: 200 }
  );
}
