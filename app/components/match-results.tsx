"use client";

import { useState } from "react";
import type { HardFilterCheck } from "@/lib/matcher/hard-filters";
import type { FullJdMatchResponse } from "@/lib/matcher/match-jd";

export type ApplicationStatus =
  | "evaluated"
  | "applied"
  | "interviewing"
  | "offer"
  | "rejected"
  | "skipped";

export interface SavedJdMatchRecord extends FullJdMatchResponse {
  matchId: string;
  candidateEmail?: string;
  jobId: string;
  jdUrl: string | null;
  jdText: string;
  applicationStatus?: ApplicationStatus | string;
  notes?: string;
  createdAt: string;
  savedToSupabase?: boolean;
}

interface MatchResultsProps {
  result: SavedJdMatchRecord;
  onStatusChange?: (matchId: string, status: ApplicationStatus) => void;
}

function getVerdictTokens(
  verdict: FullJdMatchResponse["analysis"]["should_apply"]
) {
  switch (verdict) {
    case "strong_apply":
      return {
        badge:
          "border-[#1D5E3A] bg-[#E3EFE7] text-[#15472B] dark:border-[#2E7D50] dark:bg-[#1A3024] dark:text-[#A6D9BA]",
        bar: "bg-[#1D5E3A] dark:bg-[#4CA371]",
        scoreColor: "text-[#15472B] dark:text-[#A6D9BA]",
      };
    case "apply":
      return {
        badge:
          "border-[#2B4C7E] bg-[#E4EBF5] text-[#1E375C] dark:border-[#4A70AA] dark:bg-[#1B2638] dark:text-[#B5CBEB]",
        bar: "bg-[#2B4C7E] dark:bg-[#668FC9]",
        scoreColor: "text-[#1E375C] dark:text-[#B5CBEB]",
      };
    case "apply_with_caution":
      return {
        badge:
          "border-[#855812] bg-[#F5EBD6] text-[#5C3B09] dark:border-[#AD7724] dark:bg-[#332714] dark:text-[#E8C78E]",
        bar: "bg-[#855812] dark:bg-[#D19B43]",
        scoreColor: "text-[#5C3B09] dark:text-[#E8C78E]",
      };
    case "skip":
      return {
        badge:
          "border-[#8C2D19] bg-[#F4E1DC] text-[#661E0F] dark:border-[#B84730] dark:bg-[#331B16] dark:text-[#E8A99B]",
        bar: "bg-[#8C2D19] dark:bg-[#D16852]",
        scoreColor: "text-[#661E0F] dark:text-[#E8A99B]",
      };
  }
}

function getMetricBarClass(score: number): string {
  if (score >= 80) return "bg-[#1D5E3A] dark:bg-[#4CA371]";
  if (score >= 65) return "bg-[#2B4C7E] dark:bg-[#668FC9]";
  if (score >= 45) return "bg-[#855812] dark:bg-[#D19B43]";
  return "bg-[#8C2D19] dark:bg-[#D16852]";
}

function getFilterStyle(status: HardFilterCheck["status"]): string {
  switch (status) {
    case "pass":
      return "border-[#1D5E3A]/40 bg-[#E3EFE7] text-[#15472B] dark:bg-[#1A3024] dark:text-[#A6D9BA]";
    case "warn":
      return "border-[#855812]/40 bg-[#F5EBD6] text-[#5C3B09] dark:bg-[#332714] dark:text-[#E8C78E]";
    case "fail":
      return "border-[#8C2D19]/40 bg-[#F4E1DC] text-[#661E0F] dark:bg-[#331B16] dark:text-[#E8A99B]";
    default:
      return "border-[#CFC6B4] bg-[#DBD1C0]/60 text-[#454036] dark:border-[#35312A] dark:bg-[#292621] dark:text-[#DBD1C0]";
  }
}

export function MatchResults({ result, onStatusChange }: MatchResultsProps) {
  const [viewMode, setViewMode] = useState<"analysis" | "apply_kit">(
    "analysis"
  );
  const [copiedKey, setCopiedKey] = useState<string>("");

  const {
    analysis,
    hardFilters,
    retrievedEvidence,
    warnings,
    modelUsed,
    jobId,
    jdUrl,
  } = result;
  const verdict = getVerdictTokens(analysis.should_apply);
  const roundedScore = Math.max(
    0,
    Math.min(100, Math.round(analysis.overall_score))
  );

  const summaryItems = [
    analysis.job_summary.title,
    analysis.job_summary.company,
    analysis.job_summary.location,
    analysis.job_summary.work_mode,
    analysis.job_summary.experience_required,
  ].filter(Boolean);

  const failedFilters = hardFilters.filter((f) => f.status === "fail").length;
  const topSkillMetric = analysis.top_metrics[0];
  const topExpMetric = analysis.top_metrics[1];
  const reqs = analysis.requirements_analysis;
  const applyKit = analysis.apply_kit;

  async function handleCopyText(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(""), 1600);
    } catch {
      // Ignore
    }
  }

  return (
    <section className="space-y-6">
      {/* Executive Evaluation Header */}
      <div className="rounded-[15px] border border-[#CFC6B4] bg-[#F5F2EB] p-6 dark:border-[#35312A] dark:bg-[#1D1C19]">
        <div className="grid gap-6 lg:grid-cols-[200px_1fr_320px] lg:items-center">
          {/* Editorial Score Block */}
          <div className="border-b border-[#CFC6B4] pb-5 lg:border-b-0 lg:border-r lg:pb-0 lg:pr-6 dark:border-[#35312A]">
            <div className="text-[11px] font-medium uppercase text-[#625F59] dark:text-[#9F9F9C]">
              Calibrated Match Score
            </div>
            <div className="mt-1 flex items-baseline gap-1">
              <span
                className={`text-[68px] font-bold leading-none tabular-nums ${verdict.scoreColor}`}
              >
                {roundedScore}
              </span>
              <span className="text-[20px] font-normal tabular-nums text-[#625F59] dark:text-[#9F9F9C]">
                /100
              </span>
            </div>
            <div className="mt-3 h-1.5 w-full bg-[#DBD1C0] dark:bg-[#292621]">
              <div
                className={`h-full ${verdict.bar}`}
                style={{ width: `${Math.max(3, roundedScore)}%` }}
              />
            </div>
          </div>

          {/* Verdict & Job Metadata */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-[3px] border border-[#CFC6B4] bg-[#ECE9E0] px-2.5 py-0.5 font-mono text-[12px] font-medium text-[#201F1D] tabular-nums dark:border-[#35312A] dark:bg-[#292621] dark:text-[#ECE9E0]">
                {jobId}
              </span>
              <span
                className={`inline-flex items-center rounded-[3px] border px-2.5 py-0.5 text-[12px] font-semibold ${verdict.badge}`}
              >
                {analysis.should_apply_label}
              </span>

              {onStatusChange && (
                <select
                  aria-label="Application status"
                  value={result.applicationStatus || "evaluated"}
                  onChange={(e) =>
                    onStatusChange(
                      result.matchId,
                      e.target.value as ApplicationStatus
                    )
                  }
                  className="rounded-[3px] border border-[#CFC6B4] bg-[#ECE9E0] px-2 py-0.5 text-[12px] font-medium text-[#201F1D] dark:border-[#35312A] dark:bg-[#151412] dark:text-[#ECE9E0]"
                >
                  <option value="evaluated">Status: Evaluated</option>
                  <option value="applied">Status: Applied</option>
                  <option value="interviewing">Status: Interviewing</option>
                  <option value="offer">Status: Offer</option>
                  <option value="rejected">Status: Rejected</option>
                  <option value="skipped">Status: Skipped</option>
                </select>
              )}

              {jdUrl && (
                <a
                  href={jdUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[12px] font-medium text-[#454036] underline underline-offset-4 hover:text-[#201F1D] dark:text-[#DBD1C0]"
                >
                  Open JD source
                </a>
              )}
            </div>

            <p className="text-[16px] leading-relaxed text-[#201F1D] text-pretty dark:text-[#ECE9E0]">
              {analysis.should_apply_reason}
            </p>

            {summaryItems.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {summaryItems.map((item, idx) => (
                  <span
                    key={`${item}-${idx}`}
                    className="rounded-[3px] border border-[#CFC6B4] bg-[#ECE9E0] px-2 py-0.5 text-[12px] text-[#454036] dark:border-[#35312A] dark:bg-[#151412] dark:text-[#DBD1C0]"
                  >
                    {item}
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Top Metrics Snapshot */}
          <div className="grid grid-cols-2 gap-2.5">
            <div className="rounded-[3px] border border-[#CFC6B4] bg-[#ECE9E0] p-3 dark:border-[#35312A] dark:bg-[#151412]">
              <div className="truncate text-[11px] font-medium text-[#625F59] dark:text-[#9F9F9C]">
                {topSkillMetric?.name || "Skills Fit"}
              </div>
              <div className="mt-1 text-[23px] font-semibold tabular-nums text-[#201F1D] dark:text-[#ECE9E0]">
                {topSkillMetric ? `${Math.round(topSkillMetric.score)}%` : "—"}
              </div>
            </div>
            <div className="rounded-[3px] border border-[#CFC6B4] bg-[#ECE9E0] p-3 dark:border-[#35312A] dark:bg-[#151412]">
              <div className="truncate text-[11px] font-medium text-[#625F59] dark:text-[#9F9F9C]">
                {topExpMetric?.name || "Experience Fit"}
              </div>
              <div className="mt-1 text-[23px] font-semibold tabular-nums text-[#201F1D] dark:text-[#ECE9E0]">
                {topExpMetric ? `${Math.round(topExpMetric.score)}%` : "—"}
              </div>
            </div>
            <div className="rounded-[3px] border border-[#CFC6B4] bg-[#ECE9E0] p-3 dark:border-[#35312A] dark:bg-[#151412]">
              <div className="text-[11px] font-medium text-[#625F59] dark:text-[#9F9F9C]">
                Matches / Gaps
              </div>
              <div className="mt-1 text-[23px] font-semibold tabular-nums text-[#201F1D] dark:text-[#ECE9E0]">
                {analysis.best_matches.length} / {analysis.not_matches.length}
              </div>
            </div>
            <div className="rounded-[3px] border border-[#CFC6B4] bg-[#ECE9E0] p-3 dark:border-[#35312A] dark:bg-[#151412]">
              <div className="text-[11px] font-medium text-[#625F59] dark:text-[#9F9F9C]">
                Hard Filters
              </div>
              <div
                className={`mt-1 text-[20px] font-semibold ${
                  failedFilters > 0
                    ? "text-[#8C2D19] dark:text-[#E8A99B]"
                    : "text-[#15472B] dark:text-[#A6D9BA]"
                }`}
              >
                {failedFilters > 0 ? `${failedFilters} Blocked` : "Clear"}
              </div>
            </div>
          </div>
        </div>

        {warnings.length > 0 && (
          <div className="mt-4 rounded-[3px] border border-[#855812]/40 bg-[#F5EBD6] px-3 py-2 text-[13px] text-[#5C3B09] dark:bg-[#332714] dark:text-[#E8C78E]">
            {warnings.join(" ")}
          </div>
        )}

        {/* Sub-view Switcher: Score Breakdown vs Apply Kit */}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-[#CFC6B4] pt-4 dark:border-[#35312A]">
          <div className="inline-flex rounded-[3px] border border-[#CFC6B4] bg-[#ECE9E0] p-1 dark:border-[#35312A] dark:bg-[#151412]">
            <button
              type="button"
              onClick={() => setViewMode("analysis")}
              className={`rounded-[3px] px-3.5 py-1.5 text-[13px] font-medium transition-colors duration-150 ${
                viewMode === "analysis"
                  ? "bg-[#201F1D] text-[#ECE9E0] dark:bg-[#DBD1C0] dark:text-[#201F1D]"
                  : "text-[#454036] hover:bg-[#DBD1C0] dark:text-[#DBD1C0] dark:hover:bg-[#292621]"
              }`}
            >
              Score &amp; Fit Analysis
            </button>
            <button
              type="button"
              onClick={() => setViewMode("apply_kit")}
              className={`rounded-[3px] px-3.5 py-1.5 text-[13px] font-medium transition-colors duration-150 ${
                viewMode === "apply_kit"
                  ? "bg-[#201F1D] text-[#ECE9E0] dark:bg-[#DBD1C0] dark:text-[#201F1D]"
                  : "text-[#454036] hover:bg-[#DBD1C0] dark:text-[#DBD1C0] dark:hover:bg-[#292621]"
              }`}
            >
              Apply Kit (Tailored Bullets, Pitch &amp; FAQs)
            </button>
          </div>

          {modelUsed && (
            <span className="font-mono text-[11px] text-[#625F59] dark:text-[#9F9F9C]">
              {modelUsed}
            </span>
          )}
        </div>
      </div>

      {viewMode === "analysis" ? (
        <>
          {/* Deterministic Skill Rubric Strip */}
          {(reqs.matched_must_haves.length > 0 ||
            reqs.missing_must_haves.length > 0) && (
            <div className="rounded-[15px] border border-[#CFC6B4] bg-[#F5F2EB] p-6 dark:border-[#35312A] dark:bg-[#1D1C19]">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[#CFC6B4] pb-3 dark:border-[#35312A]">
                <h3 className="text-[16px] font-medium text-[#201F1D] text-balance dark:text-[#ECE9E0]">
                  Deterministic Requirement Coverage
                </h3>
                <div className="flex flex-wrap gap-3 font-mono text-[12px] tabular-nums text-[#454036] dark:text-[#DBD1C0]">
                  {reqs.deterministic_skill_score !== null && (
                    <span>Skill Rubric: {reqs.deterministic_skill_score}%</span>
                  )}
                  {reqs.candidate_years_detected !== null && (
                    <span>
                      Your Experience: {reqs.candidate_years_detected} yrs
                      {reqs.min_years_required !== null
                        ? ` (JD asks ${reqs.min_years_required}+ yrs)`
                        : ""}
                    </span>
                  )}
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div>
                  <div className="mb-2 text-[12px] font-semibold uppercase text-[#15472B] dark:text-[#A6D9BA]">
                    Matched Must-Haves ({reqs.matched_must_haves.length})
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {reqs.matched_must_haves.length === 0 ? (
                      <span className="text-[13px] text-[#625F59]">None</span>
                    ) : (
                      reqs.matched_must_haves.map((skill) => (
                        <span
                          key={skill}
                          className="rounded-[3px] border border-[#1D5E3A]/40 bg-[#E3EFE7] px-2 py-0.5 text-[12px] font-medium text-[#15472B] dark:bg-[#1A3024] dark:text-[#A6D9BA]"
                        >
                          {skill}
                        </span>
                      ))
                    )}
                  </div>
                </div>

                <div>
                  <div className="mb-2 text-[12px] font-semibold uppercase text-[#661E0F] dark:text-[#E8A99B]">
                    Missing Must-Haves ({reqs.missing_must_haves.length})
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {reqs.missing_must_haves.length === 0 ? (
                      <span className="text-[13px] text-[#15472B] dark:text-[#A6D9BA]">
                        All must-have skills covered
                      </span>
                    ) : (
                      reqs.missing_must_haves.map((skill) => (
                        <span
                          key={skill}
                          className="rounded-[3px] border border-[#8C2D19]/40 bg-[#F4E1DC] px-2 py-0.5 text-[12px] font-medium text-[#661E0F] dark:bg-[#331B16] dark:text-[#E8A99B]"
                        >
                          {skill}
                        </span>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Top Match Metrics */}
          <div className="rounded-[15px] border border-[#CFC6B4] bg-[#F5F2EB] p-6 dark:border-[#35312A] dark:bg-[#1D1C19]">
            <h3 className="mb-4 border-b border-[#CFC6B4] pb-3 text-[17px] font-medium text-[#201F1D] text-balance dark:border-[#35312A] dark:text-[#ECE9E0]">
              Top Match Metrics
            </h3>

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
              {analysis.top_metrics.map((metric) => {
                const metricScore = Math.round(metric.score);
                return (
                  <div
                    key={metric.name}
                    className="flex flex-col justify-between rounded-[3px] border border-[#CFC6B4] bg-[#ECE9E0] p-4 dark:border-[#35312A] dark:bg-[#151412]"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-[14px] font-medium text-[#201F1D] dark:text-[#ECE9E0]">
                          {metric.name}
                        </span>
                        <span className="shrink-0 text-[16px] font-semibold tabular-nums text-[#201F1D] dark:text-[#ECE9E0]">
                          {metricScore}%
                        </span>
                      </div>
                      <div className="mt-2.5 h-1.5 w-full bg-[#DBD1C0] dark:bg-[#292621]">
                        <div
                          className={`h-full ${getMetricBarClass(metricScore)}`}
                          style={{
                            width: `${Math.max(4, Math.min(100, metricScore))}%`,
                          }}
                        />
                      </div>
                    </div>
                    <p className="mt-3 text-[13px] leading-relaxed text-[#454036] text-pretty dark:text-[#DBD1C0]">
                      {metric.summary}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Best Match vs Not Match / Gaps & Suggestions */}
          <div className="grid gap-5 lg:grid-cols-2">
            <div className="rounded-[15px] border border-[#CFC6B4] bg-[#F5F2EB] p-6 dark:border-[#35312A] dark:bg-[#1D1C19]">
              <div className="flex items-center justify-between border-b border-[#CFC6B4] pb-3 dark:border-[#35312A]">
                <div>
                  <h3 className="text-[17px] font-medium text-[#201F1D] text-balance dark:text-[#ECE9E0]">
                    Best Match Points
                  </h3>
                  <p className="text-[12px] text-[#625F59] dark:text-[#9F9F9C]">
                    Direct alignment backed by resume &amp; portfolio facts
                  </p>
                </div>
                <span className="rounded-[3px] border border-[#1D5E3A]/40 bg-[#E3EFE7] px-2 py-0.5 font-mono text-[12px] font-semibold tabular-nums text-[#15472B] dark:bg-[#1A3024] dark:text-[#A6D9BA]">
                  {analysis.best_matches.length}
                </span>
              </div>

              <ul className="mt-4 space-y-3">
                {analysis.best_matches.length === 0 ? (
                  <li className="text-[14px] text-[#625F59]">
                    No direct match highlights found.
                  </li>
                ) : (
                  analysis.best_matches.map((item, idx) => (
                    <li
                      key={`${item.point}-${idx}`}
                      className="rounded-[3px] border border-[#CFC6B4] bg-[#ECE9E0] p-3.5 dark:border-[#35312A] dark:bg-[#151412]"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <span className="text-[14px] font-medium text-[#201F1D] dark:text-[#ECE9E0]">
                          {item.point}
                        </span>
                        <span className="shrink-0 rounded-[3px] border border-[#1D5E3A]/40 bg-[#E3EFE7] px-1.5 py-0.5 text-[10px] font-semibold uppercase text-[#15472B] dark:bg-[#1A3024] dark:text-[#A6D9BA]">
                          {item.impact}
                        </span>
                      </div>
                      <p className="mt-1.5 text-[13px] leading-relaxed text-[#454036] text-pretty dark:text-[#DBD1C0]">
                        {item.evidence}
                      </p>
                    </li>
                  ))
                )}
              </ul>
            </div>

            <div className="rounded-[15px] border border-[#CFC6B4] bg-[#F5F2EB] p-6 dark:border-[#35312A] dark:bg-[#1D1C19]">
              <div className="flex items-center justify-between border-b border-[#CFC6B4] pb-3 dark:border-[#35312A]">
                <div>
                  <h3 className="text-[17px] font-medium text-[#201F1D] text-balance dark:text-[#ECE9E0]">
                    Not Match / Gaps &amp; Suggestions
                  </h3>
                  <p className="text-[12px] text-[#625F59] dark:text-[#9F9F9C]">
                    Missing requirements, conflicts &amp; recommended actions
                  </p>
                </div>
                <span className="rounded-[3px] border border-[#855812]/40 bg-[#F5EBD6] px-2 py-0.5 font-mono text-[12px] font-semibold tabular-nums text-[#5C3B09] dark:bg-[#332714] dark:text-[#E8C78E]">
                  {analysis.not_matches.length}
                </span>
              </div>

              <ul className="mt-4 space-y-3">
                {analysis.not_matches.length === 0 ? (
                  <li className="text-[14px] text-[#625F59]">
                    No major gaps detected against this JD.
                  </li>
                ) : (
                  analysis.not_matches.map((item, idx) => (
                    <li
                      key={`${item.gap}-${idx}`}
                      className="rounded-[3px] border border-[#CFC6B4] bg-[#ECE9E0] p-3.5 dark:border-[#35312A] dark:bg-[#151412]"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <span className="text-[14px] font-medium text-[#201F1D] dark:text-[#ECE9E0]">
                          {item.gap}
                        </span>
                        <span className="shrink-0 rounded-[3px] border border-[#855812]/40 bg-[#F5EBD6] px-1.5 py-0.5 text-[10px] font-semibold uppercase text-[#5C3B09] dark:bg-[#332714] dark:text-[#E8C78E]">
                          {item.severity}
                        </span>
                      </div>
                      <p className="mt-1.5 text-[13px] leading-relaxed text-[#454036] text-pretty dark:text-[#DBD1C0]">
                        {item.suggestion}
                      </p>
                    </li>
                  ))
                )}
              </ul>
            </div>
          </div>

          {/* Hard Filters & Tailoring Tips */}
          <div className="grid gap-5 lg:grid-cols-2">
            <div className="rounded-[15px] border border-[#CFC6B4] bg-[#F5F2EB] p-6 dark:border-[#35312A] dark:bg-[#1D1C19]">
              <h3 className="border-b border-[#CFC6B4] pb-3 text-[16px] font-medium text-[#201F1D] text-balance dark:border-[#35312A] dark:text-[#ECE9E0]">
                Preference Hard Filters
              </h3>
              <ul className="mt-4 space-y-2">
                {hardFilters.map((filter) => (
                  <li
                    key={filter.id}
                    className="flex items-start justify-between gap-3 rounded-[3px] border border-[#CFC6B4] bg-[#ECE9E0] px-3.5 py-2.5 text-[13px] dark:border-[#35312A] dark:bg-[#151412]"
                  >
                    <div>
                      <div className="font-medium text-[#201F1D] dark:text-[#ECE9E0]">
                        {filter.label}
                      </div>
                      <div className="mt-0.5 text-[#454036] dark:text-[#DBD1C0]">
                        {filter.detail}
                      </div>
                    </div>
                    <span
                      className={`shrink-0 rounded-[3px] border px-2 py-0.5 text-[10px] font-semibold uppercase ${getFilterStyle(filter.status)}`}
                    >
                      {filter.status}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="rounded-[15px] border border-[#CFC6B4] bg-[#F5F2EB] p-6 dark:border-[#35312A] dark:bg-[#1D1C19]">
              <h3 className="border-b border-[#CFC6B4] pb-3 text-[16px] font-medium text-[#201F1D] text-balance dark:border-[#35312A] dark:text-[#ECE9E0]">
                Application Tailoring Suggestions
              </h3>
              <ul className="mt-4 list-disc space-y-2.5 pl-4 text-[14px] leading-relaxed text-[#454036] text-pretty dark:text-[#DBD1C0]">
                {analysis.resume_tailoring_tips.map((tip, idx) => (
                  <li key={idx}>{tip}</li>
                ))}
              </ul>
            </div>
          </div>

          {retrievedEvidence.length > 0 && (
            <details className="rounded-[15px] border border-[#CFC6B4] bg-[#F5F2EB] dark:border-[#35312A] dark:bg-[#1D1C19]">
              <summary className="cursor-pointer px-6 py-4 text-[14px] font-medium text-[#201F1D] dark:text-[#ECE9E0]">
                Retrieved RAG Evidence ({retrievedEvidence.length} chunks)
              </summary>
              <div className="grid gap-3 border-t border-[#CFC6B4] p-6 dark:border-[#35312A] md:grid-cols-2">
                {retrievedEvidence.map((item, idx) => (
                  <div
                    key={idx}
                    className="rounded-[3px] border border-[#CFC6B4] bg-[#ECE9E0] p-3.5 text-[13px] dark:border-[#35312A] dark:bg-[#151412]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 font-medium text-[#201F1D] dark:text-[#ECE9E0]">
                      <span>
                        [{item.origin.toUpperCase()}] {item.title}
                      </span>
                      {item.similarity !== null && (
                        <span className="font-mono text-[11px] tabular-nums text-[#625F59] dark:text-[#9F9F9C]">
                          {(item.similarity * 100).toFixed(1)}% match
                        </span>
                      )}
                    </div>
                    <p className="mt-1.5 whitespace-pre-wrap text-[#454036] text-pretty dark:text-[#DBD1C0]">
                      {item.excerpt}
                    </p>
                  </div>
                ))}
              </div>
            </details>
          )}
        </>
      ) : (
        /* APPLY KIT VIEW */
        <div className="space-y-5">
          <div className="grid gap-5 lg:grid-cols-2">
            {/* Tailored Summary */}
            <div className="rounded-[15px] border border-[#CFC6B4] bg-[#F5F2EB] p-6 dark:border-[#35312A] dark:bg-[#1D1C19]">
              <div className="flex items-center justify-between border-b border-[#CFC6B4] pb-3 dark:border-[#35312A]">
                <h3 className="text-[16px] font-medium text-[#201F1D] dark:text-[#ECE9E0]">
                  Tailored Resume Summary
                </h3>
                <button
                  type="button"
                  onClick={() =>
                    void handleCopyText("summary", applyKit.tailored_summary)
                  }
                  className="rounded-[3px] border border-[#CFC6B4] bg-transparent px-2.5 py-1 text-[12px] font-medium text-[#454036] hover:bg-[#DBD1C0] dark:border-[#35312A] dark:text-[#DBD1C0] dark:hover:bg-[#292621]"
                >
                  {copiedKey === "summary" ? "Copied" : "Copy"}
                </button>
              </div>
              <p className="mt-4 text-[14px] leading-relaxed text-[#201F1D] text-pretty dark:text-[#ECE9E0]">
                {applyKit.tailored_summary ||
                  "No summary generated for this run."}
              </p>
            </div>

            {/* Recruiter Outreach Note */}
            <div className="rounded-[15px] border border-[#CFC6B4] bg-[#F5F2EB] p-6 dark:border-[#35312A] dark:bg-[#1D1C19]">
              <div className="flex items-center justify-between border-b border-[#CFC6B4] pb-3 dark:border-[#35312A]">
                <h3 className="text-[16px] font-medium text-[#201F1D] dark:text-[#ECE9E0]">
                  Recruiter / Hiring Manager Note
                </h3>
                <button
                  type="button"
                  onClick={() =>
                    void handleCopyText("outreach", applyKit.outreach_note)
                  }
                  className="rounded-[3px] border border-[#CFC6B4] bg-transparent px-2.5 py-1 text-[12px] font-medium text-[#454036] hover:bg-[#DBD1C0] dark:border-[#35312A] dark:text-[#DBD1C0] dark:hover:bg-[#292621]"
                >
                  {copiedKey === "outreach" ? "Copied" : "Copy"}
                </button>
              </div>
              <p className="mt-4 text-[14px] leading-relaxed text-[#201F1D] text-pretty dark:text-[#ECE9E0]">
                {applyKit.outreach_note ||
                  "No outreach note generated for this run."}
              </p>
            </div>
          </div>

          {/* Grounded Bullet Rewrites */}
          <div className="rounded-[15px] border border-[#CFC6B4] bg-[#F5F2EB] p-6 dark:border-[#35312A] dark:bg-[#1D1C19]">
            <div className="flex items-center justify-between border-b border-[#CFC6B4] pb-3 dark:border-[#35312A]">
              <h3 className="text-[16px] font-medium text-[#201F1D] dark:text-[#ECE9E0]">
                Grounded Resume Bullet Rewrites
              </h3>
              <button
                type="button"
                onClick={() =>
                  void handleCopyText(
                    "all_bullets",
                    applyKit.bullet_rewrites
                      .map((b) => `- ${b.tailored_bullet}`)
                      .join("\n")
                  )
                }
                className="rounded-[3px] border border-[#CFC6B4] bg-transparent px-2.5 py-1 text-[12px] font-medium text-[#454036] hover:bg-[#DBD1C0] dark:border-[#35312A] dark:text-[#DBD1C0] dark:hover:bg-[#292621]"
              >
                {copiedKey === "all_bullets" ? "Copied all" : "Copy all bullets"}
              </button>
            </div>
            <ul className="mt-4 space-y-3">
              {applyKit.bullet_rewrites.map((item, idx) => (
                <li
                  key={idx}
                  className="rounded-[3px] border border-[#CFC6B4] bg-[#ECE9E0] p-4 dark:border-[#35312A] dark:bg-[#151412]"
                >
                  {item.context && (
                    <div className="mb-1 text-[11px] font-semibold uppercase text-[#625F59] dark:text-[#9F9F9C]">
                      {item.context}
                    </div>
                  )}
                  <div className="flex items-start justify-between gap-3">
                    <p className="text-[14px] leading-relaxed text-[#201F1D] text-pretty dark:text-[#ECE9E0]">
                      {item.tailored_bullet}
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopyText(
                          `bullet_${idx}`,
                          item.tailored_bullet
                        )
                      }
                      className="shrink-0 rounded-[3px] border border-[#CFC6B4] bg-transparent px-2 py-1 text-[11px] font-medium text-[#454036] hover:bg-[#DBD1C0] dark:border-[#35312A] dark:text-[#DBD1C0] dark:hover:bg-[#292621]"
                    >
                      {copiedKey === `bullet_${idx}` ? "Copied" : "Copy"}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </div>

          {/* Pre-filled Screening FAQs */}
          {applyKit.matched_faqs.length > 0 && (
            <div className="rounded-[15px] border border-[#CFC6B4] bg-[#F5F2EB] p-6 dark:border-[#35312A] dark:bg-[#1D1C19]">
              <h3 className="border-b border-[#CFC6B4] pb-3 text-[16px] font-medium text-[#201F1D] dark:border-[#35312A] dark:text-[#ECE9E0]">
                Screening Question Answers (Grounded in Profile &amp; FAQ)
              </h3>
              <ul className="mt-4 grid gap-3 md:grid-cols-2">
                {applyKit.matched_faqs.map((faq, idx) => (
                  <li
                    key={idx}
                    className="rounded-[3px] border border-[#CFC6B4] bg-[#ECE9E0] p-4 dark:border-[#35312A] dark:bg-[#151412]"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="text-[13px] font-semibold text-[#201F1D] dark:text-[#ECE9E0]">
                        {faq.question}
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopyText(`faq_${idx}`, faq.answer)
                        }
                        className="shrink-0 rounded-[3px] border border-[#CFC6B4] bg-transparent px-2 py-0.5 text-[11px] font-medium text-[#454036] hover:bg-[#DBD1C0] dark:border-[#35312A] dark:text-[#DBD1C0] dark:hover:bg-[#292621]"
                      >
                        {copiedKey === `faq_${idx}` ? "Copied" : "Copy"}
                      </button>
                    </div>
                    <p className="mt-1.5 text-[13px] leading-relaxed text-[#454036] text-pretty dark:text-[#DBD1C0]">
                      {faq.answer}
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
