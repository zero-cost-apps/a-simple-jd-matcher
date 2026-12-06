import { NextResponse } from "next/server";
import {
  buildSessionCookieConfig,
  createSessionToken,
  hashPin,
} from "@/lib/auth/session";
import { craftProfileFromResume } from "@/lib/profile/craft-profile";
import { parseResumeBuffer } from "@/lib/profile/parse-resume";
import {
  normalizeCandidateEmail,
  serializeProfileToYamlMap,
  writeLocalProfileFiles,
} from "@/lib/profile/yaml-io";
import { ingestResumeAndProfile } from "@/lib/rag/ingest";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: Request) {
  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      { error: "Expected multipart/form-data containing a resume file." },
      { status: 400 }
    );
  }

  const fileEntry = formData.get("file");
  if (!(fileEntry instanceof File)) {
    return NextResponse.json(
      { error: "Please upload a resume file (.pdf, .md, or .txt)." },
      { status: 400 }
    );
  }

  const rawEmail = formData.get("candidateEmail");
  const requestedEmail =
    typeof rawEmail === "string" ? normalizeCandidateEmail(rawEmail) : "";

  const rawPin = formData.get("accessPin");
  const accessPin = typeof rawPin === "string" ? rawPin.trim() : "";

  const rawPortfolioId = formData.get("portfolioId");
  const portfolioId =
    typeof rawPortfolioId === "string" && UUID_PATTERN.test(rawPortfolioId.trim())
      ? rawPortfolioId.trim()
      : null;

  const syncLocal = formData.get("syncLocal") !== "false";

  try {
    const arrayBuffer = await fileEntry.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    const parsed = await parseResumeBuffer(
      buffer,
      fileEntry.name,
      fileEntry.type
    );

    let portfolioContext = "";
    if (portfolioId) {
      try {
        const supabase = getSupabaseAdmin();
        const { data } = await supabase
          .from("portfolio_chunks")
          .select("page_title, chunk_text")
          .eq("portfolio_id", portfolioId)
          .limit(6);

        if (Array.isArray(data) && data.length > 0) {
          portfolioContext = data
            .map(
              (r) =>
                `${r.page_title ? `[${r.page_title}] ` : ""}${r.chunk_text}`
            )
            .join("\n\n");
        }
      } catch {
        // Non-blocking enrichment
      }
    }

    const profileData = await craftProfileFromResume(
      parsed.text,
      portfolioContext
    );

    const candidateEmail =
      requestedEmail ||
      normalizeCandidateEmail(profileData.personal.email || "");

    if (!candidateEmail || !candidateEmail.includes("@")) {
      return NextResponse.json(
        {
          error:
            "Please enter a valid Candidate Email ID to isolate and save this profile.",
        },
        { status: 400 }
      );
    }

    if (!profileData.personal.email) {
      profileData.personal.email = candidateEmail;
    }

    const profileYaml = serializeProfileToYamlMap(profileData);

    const diskResult = syncLocal
      ? await writeLocalProfileFiles(
          profileYaml,
          { filename: fileEntry.name, bytes: buffer },
          candidateEmail
        )
      : { writtenToDisk: false };

    const ingestResult = await ingestResumeAndProfile({
      candidateEmail,
      accessPinHash: accessPin ? hashPin(accessPin) : undefined,
      filename: fileEntry.name,
      resumeText: parsed.text,
      profileData,
      profileYaml,
      portfolioId,
    });

    const response = NextResponse.json(
      {
        candidateEmail,
        profileId: ingestResult.profileId,
        filename: fileEntry.name,
        format: parsed.format,
        resumeText: parsed.text,
        profileData,
        profileYaml,
        chunksStored: ingestResult.chunksStored,
        supabaseSaved: ingestResult.supabaseSaved,
        vectorIndexed: ingestResult.vectorIndexed,
        writtenToDisk: diskResult.writtenToDisk,
        warning: ingestResult.warning ?? diskResult.reason,
      },
      { status: 200 }
    );

    response.cookies.set(
      buildSessionCookieConfig(createSessionToken(candidateEmail))
    );
    return response;
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to process uploaded resume.";
    const lower = message.toLowerCase();
    const status =
      lower.includes("unsupported") ||
      lower.includes("empty") ||
      lower.includes("too large") ||
      lower.includes("could not extract")
        ? 400
        : lower.includes("environment variable")
          ? 503
          : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
