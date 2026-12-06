import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import yaml from "js-yaml";
import {
  AnswersSchema,
  CertificationsSchema,
  EducationSchema,
  ExperienceSchema,
  PROFILE_FILENAMES,
  PersonalSchema,
  PreferencesSchema,
  ProfileDataSchema,
  ProjectsSchema,
  SkillsSchema,
  type ProfileData,
  type ProfileFilename,
  type ProfileYamlMap,
} from "@/lib/profile/types";

const PROFILE_DIR = path.join(process.cwd(), "profile");
const CANDIDATES_DIR = path.join(PROFILE_DIR, "candidates");
const RESUMES_DIR = path.join(PROFILE_DIR, "resumes");

export function normalizeCandidateEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

function getCandidateDir(email: string): string {
  const safeSlug = normalizeCandidateEmail(email).replace(/[^a-z0-9._@-]/g, "_");
  return path.join(CANDIDATES_DIR, safeSlug);
}

const FILE_HEADERS: Record<ProfileFilename, string> = {
  "personal.yaml":
    "# Your personal details, used to fill application forms.\n# Facts only: leave a field empty rather than guess.\n\n",
  "experience.yaml":
    "# One entry per role, newest first.\n# Dates are YYYY-MM; use \"present\" for a current job.\n\n",
  "skills.yaml":
    "# Skills the matcher compares against each job description.\n# level: beginner | intermediate | advanced | expert (empty if unstated)\n# tier:  core | secondary (empty if unstated)\n\n",
  "education.yaml":
    "# One entry per degree or certification, newest first.\n# Facts only: leave any field empty rather than guessing.\n\n",
  "projects.yaml":
    "# Notable personal or open-source projects extracted from your resume.\n# Facts only: leave any field empty rather than guessing.\n\n",
  "certifications.yaml":
    "# Certifications extracted from your resume.\n# Facts only: leave empty if none are listed.\n\n",
  "preferences.yaml":
    "# Your job preferences. Hard filters are applied BEFORE skill scoring.\n# Fields not stated in the resume are left empty.\n\n",
  "answers.yaml":
    "# FAQ answer bank grounded strictly in your resume/profile facts.\n\n",
};

function serializeSection(filename: ProfileFilename, payload: unknown): string {
  const dumped = yaml.dump(payload, {
    indent: 2,
    lineWidth: 100,
    noRefs: true,
    quotingType: '"',
  });
  return `${FILE_HEADERS[filename]}${dumped}`;
}

export function serializeProfileToYamlMap(data: ProfileData): ProfileYamlMap {
  return {
    "personal.yaml": serializeSection("personal.yaml", data.personal),
    "experience.yaml": serializeSection("experience.yaml", data.experience),
    "skills.yaml": serializeSection("skills.yaml", data.skills),
    "education.yaml": serializeSection("education.yaml", data.education),
    "projects.yaml": serializeSection("projects.yaml", data.projects),
    "certifications.yaml": serializeSection(
      "certifications.yaml",
      data.certifications
    ),
    "preferences.yaml": serializeSection("preferences.yaml", data.preferences),
    "answers.yaml": serializeSection("answers.yaml", data.answers),
  };
}

function safeLoadYaml(raw: string): unknown {
  if (!raw.trim()) return {};
  const loaded = yaml.load(raw);
  return loaded && typeof loaded === "object" ? loaded : {};
}

function normalizeNullableBoolean(value: unknown): boolean | null {
  if (typeof value === "boolean") return value;
  return null;
}

function normalizeNullableNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  return null;
}

function sanitizeRawYamlSection(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(raw)) {
    if (val === undefined || val === null) continue;
    out[key] = val;
  }
  return out;
}

export async function readLocalProfileFiles(
  candidateEmail?: string
): Promise<{
  profileData: ProfileData;
  profileYaml: ProfileYamlMap;
  resumeFiles: string[];
}> {
  const normalizedEmail = candidateEmail
    ? normalizeCandidateEmail(candidateEmail)
    : "";
  let targetDir = PROFILE_DIR;

  if (normalizedEmail) {
    const candidateDir = getCandidateDir(normalizedEmail);
    try {
      await readFile(path.join(candidateDir, "personal.yaml"), "utf-8");
      targetDir = candidateDir;
    } catch {
      // Fall back to root profile/ only if root personal.yaml belongs to this email
      try {
        const rootPersonalRaw = await readFile(
          path.join(PROFILE_DIR, "personal.yaml"),
          "utf-8"
        );
        const rootPersonal = safeLoadYaml(rootPersonalRaw) as {
          email?: unknown;
        };
        const rootEmail =
          typeof rootPersonal.email === "string"
            ? normalizeCandidateEmail(rootPersonal.email)
            : "";
        if (rootEmail && rootEmail !== normalizedEmail) {
          throw new Error("Different candidate");
        }
      } catch (err) {
        if (err instanceof Error && err.message === "Different candidate") {
          const emptyProfile = ProfileDataSchema.parse({});
          return {
            profileData: emptyProfile,
            profileYaml: serializeProfileToYamlMap(emptyProfile),
            resumeFiles: [],
          };
        }
      }
    }
  }

  const rawYamlMap = {} as ProfileYamlMap;

  for (const filename of PROFILE_FILENAMES) {
    const filePath = path.join(targetDir, filename);
    try {
      rawYamlMap[filename] = await readFile(filePath, "utf-8");
    } catch {
      rawYamlMap[filename] = FILE_HEADERS[filename];
    }
  }

  const parsedPersonal = PersonalSchema.safeParse(
    sanitizeRawYamlSection(safeLoadYaml(rawYamlMap["personal.yaml"]))
  );
  const parsedExperience = ExperienceSchema.safeParse(
    sanitizeRawYamlSection(safeLoadYaml(rawYamlMap["experience.yaml"]))
  );
  const parsedSkills = SkillsSchema.safeParse(
    sanitizeRawYamlSection(safeLoadYaml(rawYamlMap["skills.yaml"]))
  );
  const parsedEducation = EducationSchema.safeParse(
    sanitizeRawYamlSection(safeLoadYaml(rawYamlMap["education.yaml"]))
  );
  const parsedProjects = ProjectsSchema.safeParse(
    sanitizeRawYamlSection(safeLoadYaml(rawYamlMap["projects.yaml"]))
  );
  const parsedCertifications = CertificationsSchema.safeParse(
    sanitizeRawYamlSection(safeLoadYaml(rawYamlMap["certifications.yaml"]))
  );

  const rawPref = sanitizeRawYamlSection(
    safeLoadYaml(rawYamlMap["preferences.yaml"])
  );
  // Coerce fields that might be null in hand-authored YAML
  if (rawPref.locations && typeof rawPref.locations === "object") {
    const loc = rawPref.locations as Record<string, unknown>;
    loc.open_to_relocation = normalizeNullableBoolean(loc.open_to_relocation);
    if (loc.remote === null || loc.remote === undefined) loc.remote = "";
  }
  if (rawPref.compensation && typeof rawPref.compensation === "object") {
    const comp = rawPref.compensation as Record<string, unknown>;
    comp.salary_floor = normalizeNullableNumber(comp.salary_floor);
  }
  const parsedPreferences = PreferencesSchema.safeParse(rawPref);

  const parsedAnswers = AnswersSchema.safeParse(
    sanitizeRawYamlSection(safeLoadYaml(rawYamlMap["answers.yaml"]))
  );

  const profileData = ProfileDataSchema.parse({
    personal: parsedPersonal.success ? parsedPersonal.data : undefined,
    experience: parsedExperience.success ? parsedExperience.data : undefined,
    skills: parsedSkills.success ? parsedSkills.data : undefined,
    education: parsedEducation.success ? parsedEducation.data : undefined,
    projects: parsedProjects.success ? parsedProjects.data : undefined,
    certifications: parsedCertifications.success
      ? parsedCertifications.data
      : undefined,
    preferences: parsedPreferences.success ? parsedPreferences.data : undefined,
    answers: parsedAnswers.success ? parsedAnswers.data : undefined,
  });

  let resumeFiles: string[] = [];
  try {
    const entries = await readdir(RESUMES_DIR);
    resumeFiles = entries.filter((name) => !name.startsWith("."));
  } catch {
    resumeFiles = [];
  }

  return {
    profileData,
    profileYaml: rawYamlMap,
    resumeFiles,
  };
}

export async function writeLocalProfileFiles(
  profileYaml: ProfileYamlMap,
  resumeFile?: { filename: string; bytes: Buffer },
  candidateEmail?: string
): Promise<{ writtenToDisk: boolean; reason?: string }> {
  // Serverless environments (like Vercel) have read-only deployment filesystems.
  if (process.env.VERCEL === "1") {
    return {
      writtenToDisk: false,
      reason: "Running on Vercel serverless filesystem; stored in Supabase.",
    };
  }

  try {
    const normalizedEmail = candidateEmail
      ? normalizeCandidateEmail(candidateEmail)
      : "";
    const dirsToWrite = normalizedEmail
      ? [PROFILE_DIR, getCandidateDir(normalizedEmail)]
      : [PROFILE_DIR];

    for (const dir of dirsToWrite) {
      await mkdir(dir, { recursive: true });
      for (const filename of PROFILE_FILENAMES) {
        await writeFile(path.join(dir, filename), profileYaml[filename], "utf-8");
      }
    }

    if (resumeFile && resumeFile.filename) {
      const targetResumeDir = normalizedEmail
        ? path.join(getCandidateDir(normalizedEmail), "resumes")
        : RESUMES_DIR;
      await mkdir(targetResumeDir, { recursive: true });
      const safeName = path
        .basename(resumeFile.filename)
        .replace(/[^a-zA-Z0-9._:-]/g, "_");
      await writeFile(path.join(targetResumeDir, safeName), resumeFile.bytes);
    }

    return { writtenToDisk: true };
  } catch (err) {
    return {
      writtenToDisk: false,
      reason: err instanceof Error ? err.message : "Unable to write profile files.",
    };
  }
}

export function profileDataToSearchableText(profile: ProfileData): string {
  const parts: string[] = [];
  const p = profile.personal;
  if (p.full_name || p.email || p.city || p.country) {
    parts.push(
      [
        "PERSONAL DETAILS",
        p.full_name ? `Name: ${p.full_name}` : "",
        p.email ? `Email: ${p.email}` : "",
        p.phone ? `Phone: ${p.phone}` : "",
        [p.city, p.country].filter(Boolean).length
          ? `Location: ${[p.city, p.country].filter(Boolean).join(", ")}`
          : "",
        p.languages.length ? `Languages: ${p.languages.join(", ")}` : "",
        p.links.linkedin ? `LinkedIn: ${p.links.linkedin}` : "",
        p.links.github ? `GitHub: ${p.links.github}` : "",
        p.links.portfolio ? `Portfolio: ${p.links.portfolio}` : "",
      ]
        .filter(Boolean)
        .join("\n")
    );
  }

  if (profile.skills.skills.length > 0) {
    parts.push(
      `SKILLS\n${profile.skills.skills
        .map((s) => {
          const meta = [
            s.years !== null ? `${s.years} yrs` : "",
            s.level,
            s.tier,
          ]
            .filter(Boolean)
            .join(", ");
          return meta ? `- ${s.name} (${meta})` : `- ${s.name}`;
        })
        .join("\n")}`
    );
  }

  if (profile.experience.roles.length > 0) {
    parts.push(
      `EXPERIENCE\n${profile.experience.roles
        .map((r) =>
          [
            `${r.title} at ${r.company} (${r.start} - ${r.end || "?"})${r.location ? ` | ${r.location}` : ""}`,
            r.summary_long || r.summary_medium || r.summary_short,
            r.achievements.length
              ? `Achievements:\n${r.achievements.map((a) => `  * ${a}`).join("\n")}`
              : "",
            r.tech.length ? `Tech: ${r.tech.join(", ")}` : "",
          ]
            .filter(Boolean)
            .join("\n")
        )
        .join("\n\n")}`
    );
  }

  if (profile.projects.projects.length > 0) {
    parts.push(
      `PROJECTS & OPEN SOURCE\n${profile.projects.projects
        .map((proj) =>
          [
            `${proj.name}${proj.role ? ` (${proj.role})` : ""}`,
            proj.summary,
            proj.highlights.map((h) => `* ${h}`).join("\n"),
            proj.tech.length ? `Tech: ${proj.tech.join(", ")}` : "",
          ]
            .filter(Boolean)
            .join("\n")
        )
        .join("\n\n")}`
    );
  }

  if (profile.education.degrees.length > 0) {
    parts.push(
      `EDUCATION\n${profile.education.degrees
        .map((d) =>
          [
            d.degree,
            d.field ? `in ${d.field}` : "",
            d.institution ? `at ${d.institution}` : "",
            d.end_year ? `(${d.start_year ? `${d.start_year}-` : ""}${d.end_year})` : "",
            d.grade ? `Grade: ${d.grade}` : "",
          ]
            .filter(Boolean)
            .join(" ")
        )
        .join("\n")}`
    );
  }

  if (profile.certifications.certifications.length > 0) {
    parts.push(
      `CERTIFICATIONS\n${profile.certifications.certifications
        .map((c) => `${c.name}${c.issuer ? ` — ${c.issuer}` : ""}${c.date ? ` (${c.date})` : ""}`)
        .join("\n")}`
    );
  }

  return parts.join("\n\n");
}
