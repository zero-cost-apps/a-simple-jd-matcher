import type { ProfileData } from "@/lib/profile/types";

export interface HardFilterCheck {
  id: string;
  label: string;
  status: "pass" | "warn" | "fail" | "unknown";
  detail: string;
}

export interface DeterministicSkillMatch {
  matchedMustHaves: string[];
  missingMustHaves: string[];
  matchedNiceToHaves: string[];
  missingNiceToHaves: string[];
  skillScore: number | null;
}

function normalizeText(value: string): string {
  return value.toLowerCase().replace(/\s+/g, " ").trim();
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function containsKeyword(haystack: string, keyword: string): boolean {
  const clean = keyword.trim().toLowerCase();
  if (!clean) return false;
  const pattern = new RegExp(`\\b${escapeRegExp(clean)}\\b`, "i");
  return pattern.test(haystack);
}

const SKILL_ALIASES: Record<string, string[]> = {
  javascript: ["javascript", "js", "es6", "es6+", "ecmascript"],
  typescript: ["typescript", "ts"],
  react: ["react", "reactjs", "react.js"],
  "next.js": ["nextjs", "next.js", "next"],
  "node.js": ["nodejs", "node.js", "node"],
  "tailwind css": ["tailwind", "tailwindcss", "tailwind css"],
  "tanstack query": ["tanstack query", "react query", "react-query"],
  "rest api": ["rest", "rest api", "rest apis", "restful"],
  css: ["css", "css3"],
  html: ["html", "html5"],
  postgresql: ["postgres", "postgresql"],
  "ci/cd": ["ci/cd", "cicd", "github actions"],
};

function normalizeSkillToken(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\(.*?\)/g, "")
    .replace(/[^a-z0-9.+#/ -]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function buildCandidateSkillCorpus(
  profile: ProfileData | null,
  resumeText: string
): { tokens: Set<string>; fullText: string } {
  const tokens = new Set<string>();
  const textParts: string[] = [];

  if (profile) {
    for (const s of profile.skills.skills) {
      if (s.name) {
        const norm = normalizeSkillToken(s.name);
        tokens.add(norm);
        textParts.push(s.name);
      }
    }
    for (const r of profile.experience.roles) {
      for (const t of r.tech) {
        if (t) {
          tokens.add(normalizeSkillToken(t));
          textParts.push(t);
        }
      }
      textParts.push(r.title, r.summary_long, ...r.achievements);
    }
    for (const p of profile.projects.projects) {
      for (const t of p.tech) {
        if (t) {
          tokens.add(normalizeSkillToken(t));
          textParts.push(p.name, t);
        }
      }
      textParts.push(p.summary, ...p.highlights);
    }
  }

  if (resumeText) {
    textParts.push(resumeText);
  }

  return {
    tokens,
    fullText: textParts.join("\n").toLowerCase(),
  };
}

function candidateHasSkill(
  skill: string,
  corpus: { tokens: Set<string>; fullText: string }
): boolean {
  const norm = normalizeSkillToken(skill);
  if (!norm) return false;
  if (corpus.tokens.has(norm)) return true;

  const variants = new Set<string>([norm]);
  for (const [canonical, aliases] of Object.entries(SKILL_ALIASES)) {
    if (norm === canonical || aliases.includes(norm)) {
      variants.add(canonical);
      for (const a of aliases) variants.add(a);
    }
  }

  for (const variant of variants) {
    if (corpus.tokens.has(variant)) return true;
    const pattern = new RegExp(`(^|[^a-z0-9])${escapeRegExp(variant)}([^a-z0-9]|$)`, "i");
    if (pattern.test(corpus.fullText)) return true;
  }

  return false;
}

export function computeDeterministicSkillCoverage(
  profile: ProfileData | null,
  resumeText: string,
  mustHaveSkills: string[],
  niceToHaveSkills: string[]
): DeterministicSkillMatch {
  const corpus = buildCandidateSkillCorpus(profile, resumeText);

  const matchedMustHaves: string[] = [];
  const missingMustHaves: string[] = [];
  for (const skill of mustHaveSkills) {
    if (candidateHasSkill(skill, corpus)) {
      matchedMustHaves.push(skill);
    } else {
      missingMustHaves.push(skill);
    }
  }

  const matchedNiceToHaves: string[] = [];
  const missingNiceToHaves: string[] = [];
  for (const skill of niceToHaveSkills) {
    if (candidateHasSkill(skill, corpus)) {
      matchedNiceToHaves.push(skill);
    } else {
      missingNiceToHaves.push(skill);
    }
  }

  const mustTotal = matchedMustHaves.length + missingMustHaves.length;
  const niceTotal = matchedNiceToHaves.length + missingNiceToHaves.length;

  let skillScore: number | null = null;
  if (mustTotal > 0 && niceTotal > 0) {
    const mustPct = (matchedMustHaves.length / mustTotal) * 100;
    const nicePct = (matchedNiceToHaves.length / niceTotal) * 100;
    skillScore = Math.round(mustPct * 0.8 + nicePct * 0.2);
  } else if (mustTotal > 0) {
    skillScore = Math.round((matchedMustHaves.length / mustTotal) * 100);
  } else if (niceTotal > 0) {
    skillScore = Math.round((matchedNiceToHaves.length / niceTotal) * 100);
  }

  return {
    matchedMustHaves,
    missingMustHaves,
    matchedNiceToHaves,
    missingNiceToHaves,
    skillScore,
  };
}

function parseYearMonth(raw: string): number | null {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return null;
  if (trimmed === "present" || trimmed === "current" || trimmed === "now") {
    const now = new Date();
    return now.getFullYear() * 12 + now.getMonth();
  }
  const ym = trimmed.match(/^(\d{4})-(\d{1,2})$/);
  if (ym) {
    const y = Number.parseInt(ym[1], 10);
    const m = Math.max(1, Math.min(12, Number.parseInt(ym[2], 10))) - 1;
    return y * 12 + m;
  }
  const yOnly = trimmed.match(/^(\d{4})$/);
  if (yOnly) {
    return Number.parseInt(yOnly[1], 10) * 12;
  }
  return null;
}

export function computeCandidateExperienceYears(
  profile: ProfileData | null
): number | null {
  if (!profile || profile.experience.roles.length === 0) return null;

  const intervals: Array<[number, number]> = [];
  for (const role of profile.experience.roles) {
    const start = parseYearMonth(role.start);
    const end = parseYearMonth(role.end || "present");
    if (start !== null && end !== null && end >= start) {
      intervals.push([start, end + 1]);
    }
  }
  if (intervals.length === 0) return null;

  intervals.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [intervals[0]];
  for (let i = 1; i < intervals.length; i++) {
    const prev = merged[merged.length - 1];
    const cur = intervals[i];
    if (cur[0] <= prev[1]) {
      prev[1] = Math.max(prev[1], cur[1]);
    } else {
      merged.push(cur);
    }
  }

  const totalMonths = merged.reduce((sum, [s, e]) => sum + (e - s), 0);
  return Math.round((totalMonths / 12) * 10) / 10;
}

export function evaluatePreferenceHardFilters(
  profile: ProfileData | null,
  jdText: string
): HardFilterCheck[] {
  if (!profile) {
    return [
      {
        id: "profile",
        label: "Preferences profile",
        status: "unknown",
        detail:
          "No structured preferences loaded; evaluating strictly against portfolio/resume.",
      },
    ];
  }

  const prefs = profile.preferences;
  const checks: HardFilterCheck[] = [];
  const lowerJd = normalizeText(jdText);
  const firstLines = lowerJd.slice(0, 600);

  if (prefs.blacklist.companies.length > 0) {
    const matchedCompany = prefs.blacklist.companies.find((company) =>
      containsKeyword(firstLines, company)
    );
    if (matchedCompany) {
      checks.push({
        id: "blacklist_company",
        label: "Company blacklist",
        status: "fail",
        detail: `JD mentions "${matchedCompany}", which is in preferences.yaml blacklist.companies.`,
      });
    } else {
      checks.push({
        id: "blacklist_company",
        label: "Company blacklist",
        status: "pass",
        detail: `No blacklisted companies (${prefs.blacklist.companies.join(", ")}) detected.`,
      });
    }
  }

  if (prefs.target.exclude_title_keywords.length > 0) {
    const excludedHit = prefs.target.exclude_title_keywords.find((kw) =>
      containsKeyword(firstLines, kw)
    );
    if (excludedHit) {
      checks.push({
        id: "excluded_title",
        label: "Excluded role keywords",
        status: "fail",
        detail: `Header/title area contains excluded keyword "${excludedHit}".`,
      });
    } else {
      checks.push({
        id: "excluded_title",
        label: "Excluded role keywords",
        status: "pass",
        detail: "No excluded role keywords found in title.",
      });
    }
  }

  if (prefs.blacklist.description_keywords.length > 0) {
    const descHit = prefs.blacklist.description_keywords.find((kw) =>
      containsKeyword(lowerJd, kw)
    );
    if (descHit) {
      checks.push({
        id: "blacklist_keywords",
        label: "Description blacklist",
        status: "fail",
        detail: `JD contains blacklisted keyword "${descHit}".`,
      });
    } else {
      checks.push({
        id: "blacklist_keywords",
        label: "Description blacklist",
        status: "pass",
        detail: "No blacklisted description keywords detected.",
      });
    }
  }

  if (prefs.target.roles.length > 0) {
    const matchedRole = prefs.target.roles.find((role) =>
      lowerJd.includes(role.toLowerCase())
    );
    if (matchedRole) {
      checks.push({
        id: "target_role",
        label: "Target role match",
        status: "pass",
        detail: `Matches target role "${matchedRole}".`,
      });
    } else {
      checks.push({
        id: "target_role",
        label: "Target role match",
        status: "warn",
        detail: `Target roles (${prefs.target.roles.slice(0, 4).join(", ")}) did not match verbatim.`,
      });
    }
  }

  const hasLocationPrefs =
    prefs.locations.countries.length > 0 ||
    prefs.locations.cities.length > 0 ||
    Boolean(prefs.locations.remote);
  if (hasLocationPrefs) {
    const cityMatch = prefs.locations.cities.find((c) =>
      containsKeyword(lowerJd, c)
    );
    const countryMatch = prefs.locations.countries.find((c) =>
      containsKeyword(lowerJd, c)
    );
    const remoteMatch =
      prefs.locations.remote === "allowed" && /\bremote\b/i.test(lowerJd);

    if (cityMatch || countryMatch || remoteMatch) {
      const matched = [cityMatch, countryMatch, remoteMatch ? "Remote" : ""]
        .filter(Boolean)
        .join(", ");
      checks.push({
        id: "location",
        label: "Location & remote preference",
        status: "pass",
        detail: `Matches preferred location/mode: ${matched}.`,
      });
    } else if (prefs.locations.open_to_relocation === true) {
      checks.push({
        id: "location",
        label: "Location & remote preference",
        status: "warn",
        detail:
          "Preferred city/country not matched, though profile allows relocation.",
      });
    } else {
      checks.push({
        id: "location",
        label: "Location & remote preference",
        status: "unknown",
        detail: "Verify job location and work authorization manually.",
      });
    }
  }

  return checks;
}
