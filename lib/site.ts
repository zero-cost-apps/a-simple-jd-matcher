export const SITE_URL = (
  process.env.NEXT_PUBLIC_SITE_URL?.trim() || "http://localhost:3000"
).replace(/\/+$/, "");

export const SITE_NAME = "JD Matcher";
export const SITE_TITLE =
  "JD Matcher — Resume & Portfolio Job Description Fit Analyzer";
export const SITE_DESCRIPTION =
  "Upload your resume or connect your portfolio URL, automatically craft structured profile files, and match any job description with a score, top metrics, and apply recommendation.";
