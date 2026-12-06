import { SystemMessage } from "@langchain/core/messages";
import { StringOutputParser } from "@langchain/core/output_parsers";
import { ChatPromptTemplate } from "@langchain/core/prompts";
import { z } from "zod";
import { createChatModel } from "@/lib/ai/chat-model";
import { extractJsonObject } from "@/lib/profile/craft-profile";
import type { ProfileData } from "@/lib/profile/types";
import { profileDataToSearchableText } from "@/lib/profile/yaml-io";
import {
  computeCandidateExperienceYears,
  computeDeterministicSkillCoverage,
  evaluatePreferenceHardFilters,
  type HardFilterCheck,
} from "@/lib/matcher/hard-filters";
import type { RetrievedEvidenceItem } from "@/lib/rag/retrieve";

export const JdMatchMetricSchema = z.object({
  name: z.string(),
  score: z.number().min(0).max(100),
  weight_label: z.string().default(""),
  summary: z.string(),
});

export const BestMatchPointSchema = z.object({
  point: z.string(),
  evidence: z.string(),
  impact: z.enum(["high", "medium", "low"]).default("high"),
});

export const NotMatchPointSchema = z.object({
  gap: z.string(),
  severity: z.enum(["high", "medium", "low"]).default("medium"),
  suggestion: z.string(),
});

export const ApplyKitSchema = z.object({
  tailored_summary: z.string().default(""),
  bullet_rewrites: z
    .array(
      z.object({
        context: z.string().default(""),
        tailored_bullet: z.string().default(""),
      })
    )
    .default([]),
  outreach_note: z.string().default(""),
  matched_faqs: z
    .array(
      z.object({
        question: z.string(),
        answer: z.string(),
      })
    )
    .default([]),
});

export const RequirementsAnalysisSchema = z.object({
  must_have_skills: z.array(z.string()).default([]),
  nice_to_have_skills: z.array(z.string()).default([]),
  matched_must_haves: z.array(z.string()).default([]),
  missing_must_haves: z.array(z.string()).default([]),
  matched_nice_to_haves: z.array(z.string()).default([]),
  missing_nice_to_haves: z.array(z.string()).default([]),
  min_years_required: z.number().nullable().default(null),
  candidate_years_detected: z.number().nullable().default(null),
  deterministic_skill_score: z.number().nullable().default(null),
  hard_filter_blocked: z.boolean().default(false),
});

export const JdMatchAnalysisSchema = z.object({
  overall_score: z.number().min(0).max(100),
  should_apply: z.enum([
    "strong_apply",
    "apply",
    "apply_with_caution",
    "skip",
  ]),
  should_apply_label: z.string(),
  should_apply_reason: z.string(),
  job_summary: z
    .object({
      title: z.string().default(""),
      company: z.string().default(""),
      location: z.string().default(""),
      work_mode: z.string().default(""),
      experience_required: z.string().default(""),
    })
    .default({
      title: "",
      company: "",
      location: "",
      work_mode: "",
      experience_required: "",
    }),
  requirements_analysis: RequirementsAnalysisSchema.default(() =>
    RequirementsAnalysisSchema.parse({})
  ),
  top_metrics: z.array(JdMatchMetricSchema).min(3).max(6),
  best_matches: z.array(BestMatchPointSchema).default([]),
  not_matches: z.array(NotMatchPointSchema).default([]),
  resume_tailoring_tips: z.array(z.string()).default([]),
  apply_kit: ApplyKitSchema.default(() => ApplyKitSchema.parse({})),
});

export type JdMatchAnalysis = z.infer<typeof JdMatchAnalysisSchema>;

export interface FullJdMatchResponse {
  analysis: JdMatchAnalysis;
  hardFilters: HardFilterCheck[];
  retrievedEvidence: RetrievedEvidenceItem[];
  warnings: string[];
  modelUsed: string;
}

const JD_MATCHER_SYSTEM_PROMPT = `You are a rigorous, honest technical recruiter and career advisor evaluating how well a candidate fits a Job Description (JD).

STRICT GROUNDING RULES:
1. Base EVERY strength, metric score, evidence citation, and Apply Kit rewrite strictly on the provided <candidate_profile>, <resume_text>, and <rag_evidence>.
2. NEVER invent skills, years of experience, companies, metrics, or projects the candidate does not have.
3. Extract the JD's explicit "must_have_skills" (up to 10 concrete technical skills/tools), "nice_to_have_skills" (up to 6), and "min_years_required" (number or null if not stated in JD).
4. In "top_metrics", return 5 clear metrics:
   - Core Technical Skills Match
   - Experience & Seniority Alignment
   - Architecture, Scale & Impact Fit
   - Portfolio & Project Evidence
   - Role, Location & Preference Fit
5. In "best_matches", list concrete winning alignments with exact evidence from the resume/portfolio.
6. In "not_matches", list missing requirements, weak matches, or preference conflicts with practical suggestions.
7. In "apply_kit":
   - "tailored_summary": 2-3 sentence summary positioning the candidate's REAL experience for this specific JD.
   - "bullet_rewrites": 3 tailored resume bullets strictly rephrasing real accomplishments from <candidate_profile>/<resume_text> to highlight JD-relevant keywords (never fabricate numbers or skills).
   - "outreach_note": concise 3-4 sentence note for a recruiter or hiring manager grounded in real projects/roles.
   - "matched_faqs": up to 4 screening Q&As answered strictly using <candidate_faq> and profile facts.
8. Output ONLY valid JSON matching the exact schema below (no markdown fences).

Required JSON shape:
{
  "overall_score": 0,
  "should_apply": "strong_apply | apply | apply_with_caution | skip",
  "should_apply_label": "Strong Apply | Apply | Apply with Caution | Skip",
  "should_apply_reason": "",
  "job_summary": {
    "title": "",
    "company": "",
    "location": "",
    "work_mode": "",
    "experience_required": ""
  },
  "requirements_analysis": {
    "must_have_skills": [],
    "nice_to_have_skills": [],
    "min_years_required": null
  },
  "top_metrics": [
    { "name": "", "score": 0, "weight_label": "High", "summary": "" }
  ],
  "best_matches": [
    { "point": "", "evidence": "", "impact": "high | medium | low" }
  ],
  "not_matches": [
    { "gap": "", "severity": "high | medium | low", "suggestion": "" }
  ],
  "resume_tailoring_tips": [],
  "apply_kit": {
    "tailored_summary": "",
    "bullet_rewrites": [
      { "context": "", "tailored_bullet": "" }
    ],
    "outreach_note": "",
    "matched_faqs": [
      { "question": "", "answer": "" }
    ]
  }
}`;

const jdMatcherPrompt = ChatPromptTemplate.fromMessages([
  new SystemMessage(JD_MATCHER_SYSTEM_PROMPT),
  [
    "human",
    `<job_description>
{jdText}
</job_description>

<preference_hard_filters>
{hardFiltersText}
</preference_hard_filters>

<candidate_profile>
{profileText}
</candidate_profile>

<candidate_faq>
{faqText}
</candidate_faq>

<resume_text>
{resumeText}
</resume_text>

<rag_evidence>
{ragEvidenceText}
</rag_evidence>

Return ONLY the JSON evaluation:`,
  ],
]);

export async function runJdMatchAnalysis(params: {
  jdText: string;
  profileData: ProfileData | null;
  resumeText?: string;
  retrievedEvidence: RetrievedEvidenceItem[];
  warnings?: string[];
}): Promise<FullJdMatchResponse> {
  const hardFilters = evaluatePreferenceHardFilters(
    params.profileData,
    params.jdText
  );

  const hardFiltersText = hardFilters
    .map((f) => `- [${f.status.toUpperCase()}] ${f.label}: ${f.detail}`)
    .join("\n");

  const profileText = params.profileData
    ? [
        profileDataToSearchableText(params.profileData),
        `PREFERENCES\nTarget roles: ${params.profileData.preferences.target.roles.join(", ") || "Unspecified"}\nLocations: ${[
          ...params.profileData.preferences.locations.cities,
          ...params.profileData.preferences.locations.countries,
        ].join(", ") || "Unspecified"}\nRemote: ${params.profileData.preferences.locations.remote || "Unspecified"}\nOpen to relocation: ${String(params.profileData.preferences.locations.open_to_relocation ?? "Unspecified")}\nNotice period (days): ${String(params.profileData.preferences.availability.notice_period_days ?? "Unspecified")}\nBlacklisted companies: ${params.profileData.preferences.blacklist.companies.join(", ") || "None"}`,
      ].join("\n\n")
    : "No structured profile YAML loaded.";

  const faqText =
    params.profileData && params.profileData.answers.faq.length > 0
      ? params.profileData.answers.faq
          .slice(0, 20)
          .map((item) => `Q: ${item.question}\nA: ${item.answer}`)
          .join("\n\n")
      : "No FAQ answers configured.";

  const ragEvidenceText =
    params.retrievedEvidence.length > 0
      ? params.retrievedEvidence
          .map(
            (item, idx) =>
              `[${idx + 1}] (${item.origin.toUpperCase()}) ${item.title}${item.source ? ` — ${item.source}` : ""}\n${item.excerpt}`
          )
          .join("\n\n---\n\n")
      : "No external RAG chunks retrieved.";

  const { provider, modelName, model } = createChatModel({
    temperature: 0,
    maxTokens: 3600,
  });

  const chain = jdMatcherPrompt.pipe(model).pipe(new StringOutputParser());
  const rawOutput = await chain.invoke({
    jdText: params.jdText.slice(0, 14000),
    hardFiltersText: hardFiltersText || "None",
    profileText: profileText.slice(0, 12000),
    faqText: faqText.slice(0, 4000),
    resumeText: params.resumeText?.trim()
      ? params.resumeText.slice(0, 10000)
      : "Not separately provided (see candidate_profile and rag_evidence).",
    ragEvidenceText: ragEvidenceText.slice(0, 10000),
  });

  const parsedJson = extractJsonObject(rawOutput);
  const validated = JdMatchAnalysisSchema.safeParse(parsedJson);
  if (!validated.success) {
    console.error("[match-jd] Zod validation failed", validated.error.issues);
    throw new Error("Failed to parse structured JD match output from the model.");
  }

  const analysis = validated.data;

  // Hybrid deterministic calibration & hard-filter enforcement
  const detSkills = computeDeterministicSkillCoverage(
    params.profileData,
    params.resumeText ?? "",
    analysis.requirements_analysis.must_have_skills,
    analysis.requirements_analysis.nice_to_have_skills
  );

  const candidateYears = computeCandidateExperienceYears(params.profileData);
  const minYears = analysis.requirements_analysis.min_years_required;
  let detExpScore: number | null = null;
  if (candidateYears !== null && minYears !== null && minYears > 0) {
    if (candidateYears >= minYears) {
      detExpScore = 100;
    } else {
      detExpScore = Math.max(
        20,
        Math.round((candidateYears / minYears) * 100)
      );
    }
  }

  // Calibrate top_metrics[0] (Skills) and top_metrics[1] (Experience) deterministically when available
  if (detSkills.skillScore !== null && analysis.top_metrics[0]) {
    analysis.top_metrics[0].score = Math.round(
      detSkills.skillScore * 0.7 + analysis.top_metrics[0].score * 0.3
    );
  }
  if (detExpScore !== null && analysis.top_metrics[1]) {
    analysis.top_metrics[1].score = Math.round(
      detExpScore * 0.6 + analysis.top_metrics[1].score * 0.4
    );
  }

  // Recompute calibrated overall_score from the rubric when deterministic signals exist
  if (detSkills.skillScore !== null) {
    const metricAvg =
      analysis.top_metrics.reduce((acc, m) => acc + m.score, 0) /
      analysis.top_metrics.length;
    const rubricAnchor =
      detExpScore !== null
        ? detSkills.skillScore * 0.65 + detExpScore * 0.35
        : detSkills.skillScore;
    analysis.overall_score = Math.round(rubricAnchor * 0.5 + metricAvg * 0.5);
  }

  const failedFilters = hardFilters.filter((f) => f.status === "fail");
  const hardFilterBlocked = failedFilters.length > 0;

  analysis.requirements_analysis = {
    must_have_skills: analysis.requirements_analysis.must_have_skills,
    nice_to_have_skills: analysis.requirements_analysis.nice_to_have_skills,
    matched_must_haves: detSkills.matchedMustHaves,
    missing_must_haves: detSkills.missingMustHaves,
    matched_nice_to_haves: detSkills.matchedNiceToHaves,
    missing_nice_to_haves: detSkills.missingNiceToHaves,
    min_years_required: minYears,
    candidate_years_detected: candidateYears,
    deterministic_skill_score: detSkills.skillScore,
    hard_filter_blocked: hardFilterBlocked,
  };

  // Enforce deterministic hard-filter override in code
  if (hardFilterBlocked) {
    analysis.overall_score = Math.min(35, Math.round(analysis.overall_score));
    analysis.should_apply = "skip";
    analysis.should_apply_label = "Skip (Hard Filter)";
    const blockerText = failedFilters.map((f) => f.detail).join(" ");
    if (!analysis.should_apply_reason.includes(failedFilters[0].label)) {
      analysis.should_apply_reason = `Blocked by preference hard filter: ${blockerText} ${analysis.should_apply_reason}`;
    }
  } else {
    const score = Math.round(analysis.overall_score);
    if (score >= 80) {
      analysis.should_apply = "strong_apply";
      analysis.should_apply_label = "Strong Apply";
    } else if (score >= 65) {
      analysis.should_apply = "apply";
      analysis.should_apply_label = "Apply";
    } else if (score >= 45) {
      analysis.should_apply = "apply_with_caution";
      analysis.should_apply_label = "Apply with Caution";
    } else {
      analysis.should_apply = "skip";
      analysis.should_apply_label = "Skip";
    }
  }

  return {
    analysis,
    hardFilters,
    retrievedEvidence: params.retrievedEvidence,
    warnings: params.warnings ?? [],
    modelUsed: `${provider}:${modelName}`,
  };
}
