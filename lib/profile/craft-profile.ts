import { SystemMessage } from "@langchain/core/messages";
import { StringOutputParser } from "@langchain/core/output_parsers";
import { ChatPromptTemplate } from "@langchain/core/prompts";
import { createChatModel } from "@/lib/ai/chat-model";
import { ProfileDataSchema, type ProfileData } from "@/lib/profile/types";

const PROFILE_CRAFTER_SYSTEM_PROMPT = `You are a meticulous structured resume-to-profile extractor.

Your job is to convert the candidate's raw resume text (and optional portfolio excerpts) into a strict JSON object matching the schema below so every file in profile/* (personal.yaml, experience.yaml, skills.yaml, education.yaml, projects.yaml, certifications.yaml, preferences.yaml, answers.yaml) is accurately crafted.

CRITICAL GROUNDING RULES (NEVER VIOLATE):
1. Extract ONLY facts explicitly stated in the provided <resume_text> and <portfolio_context>.
2. NEVER invent, guess, extrapolate, or fill in any detail that is not explicitly written.
   - If city is not mentioned, set "city": "".
   - If years of experience for an individual skill are not explicitly written, set "years": null.
   - If skill proficiency level or tier is not explicitly written, set "level": "" and "tier": "".
   - If start_year or grade in education is not written, set "start_year": null and "grade": "".
   - If a project URL or docs URL is not explicitly written, set "" (do NOT guess github.com/... URLs).
   - If certifications are not listed, set "certifications": [].
   - If salary floor, currency, notice period, work authorization, or company blacklist are not written, leave them null / "" / [].
3. For experience roles (newest first):
   - Convert dates to YYYY-MM when month & year are given (e.g. "Apr 2025" -> "2025-04"), or keep "present" for current roles.
   - Write summary_short (1 concise sentence), summary_medium (2-3 sentences), and summary_long (detailed paragraph) using ONLY facts from that role's bullets.
   - List each bullet faithfully in "achievements" and technologies mentioned for that role in "tech".
4. For preferences:
   - Populate target.roles ONLY if the resume headline/summary explicitly states target role(s).
   - Populate locations.countries / open_to_relocation ONLY if explicitly stated (e.g., "Open to Worldwide Relocation" -> open_to_relocation: true).
5. For answers.faq:
   - Include 6-12 concise Q&A pairs strictly backed by explicit resume facts (e.g., current title, current company, primary skills, education, open source/projects, links). Do NOT fabricate answers about salary, visa, notice period, or demographics unless stated.
6. Output ONLY valid JSON (no markdown fences, no commentary).

Required JSON shape:
{
  "personal": {
    "full_name": "",
    "email": "",
    "phone": "",
    "city": "",
    "country": "",
    "languages": [],
    "links": { "linkedin": "", "github": "", "portfolio": "", "other": [] }
  },
  "experience": {
    "roles": [
      {
        "company": "",
        "title": "",
        "start": "",
        "end": "",
        "location": "",
        "summary_short": "",
        "summary_medium": "",
        "summary_long": "",
        "achievements": [],
        "tech": []
      }
    ]
  },
  "skills": {
    "skills": [
      { "name": "", "years": null, "level": "", "tier": "" }
    ]
  },
  "education": {
    "degrees": [
      { "institution": "", "degree": "", "field": "", "start_year": null, "end_year": null, "grade": "" }
    ]
  },
  "projects": {
    "projects": [
      { "name": "", "role": "", "url": "", "docs_url": "", "summary": "", "highlights": [], "tech": [] }
    ]
  },
  "certifications": {
    "certifications": [
      { "name": "", "issuer": "", "date": "", "credential_id": "", "url": "" }
    ]
  },
  "preferences": {
    "target": {
      "roles": [],
      "exclude_title_keywords": [],
      "seniority": [],
      "years_experience": { "min": null, "max": null },
      "job_types": []
    },
    "locations": {
      "countries": [],
      "cities": [],
      "remote": "",
      "open_to_relocation": null
    },
    "compensation": { "salary_floor": null, "currency": "", "period": "" },
    "work_authorization": [],
    "availability": { "notice_period_days": null },
    "blacklist": { "companies": [], "description_keywords": [] }
  },
  "answers": {
    "faq": [
      { "question": "", "answer": "", "tags": [] }
    ]
  }
}`;

const profileCraftPrompt = ChatPromptTemplate.fromMessages([
  new SystemMessage(PROFILE_CRAFTER_SYSTEM_PROMPT),
  [
    "human",
    `<resume_text>
{resumeText}
</resume_text>

<portfolio_context>
{portfolioContext}
</portfolio_context>

Return ONLY the strictly grounded JSON object:`,
  ],
]);

export function extractJsonObject(raw: string): unknown {
  const trimmed = raw.trim();
  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  const candidate = fencedMatch ? fencedMatch[1].trim() : trimmed;

  const firstBrace = candidate.indexOf("{");
  const lastBrace = candidate.lastIndexOf("}");
  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
    throw new Error("Model did not return a JSON object.");
  }

  return JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
}

function sanitizeNullStrings(value: unknown): unknown {
  if (value === null || value === undefined) return undefined;
  if (Array.isArray(value)) {
    return value.map(sanitizeNullStrings).filter((item) => item !== undefined);
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (v === null) {
        // Preserve explicit nulls for numeric/boolean nullable fields; drop null for string/array defaults
        if (
          k === "years" ||
          k === "start_year" ||
          k === "end_year" ||
          k === "min" ||
          k === "max" ||
          k === "open_to_relocation" ||
          k === "salary_floor" ||
          k === "authorized" ||
          k === "needs_sponsorship" ||
          k === "notice_period_days"
        ) {
          out[k] = null;
        }
        continue;
      }
      const cleaned = sanitizeNullStrings(v);
      if (cleaned !== undefined) out[k] = cleaned;
    }
    return out;
  }
  return value;
}

export async function craftProfileFromResume(
  resumeText: string,
  portfolioContext = ""
): Promise<ProfileData> {
  const { model } = createChatModel({ temperature: 0, maxTokens: 4096 });
  const chain = profileCraftPrompt.pipe(model).pipe(new StringOutputParser());

  const rawOutput = await chain.invoke({
    resumeText: resumeText.slice(0, 24000),
    portfolioContext: portfolioContext.trim()
      ? portfolioContext.slice(0, 8000)
      : "None provided.",
  });

  const parsedJson = extractJsonObject(rawOutput);
  const sanitized = sanitizeNullStrings(parsedJson);
  const result = ProfileDataSchema.safeParse(sanitized);

  if (!result.success) {
    console.error("[craft-profile] Zod validation failed", result.error.issues);
    throw new Error(
      "Failed to validate extracted profile fields from the resume."
    );
  }

  return result.data;
}
