"use client";

import { useMemo, useState } from "react";
import { AlertDialog } from "@/app/components/alert-dialog";
import type {
  ApplicationStatus,
  SavedJdMatchRecord,
} from "@/app/components/match-results";

interface HistoryViewProps {
  candidateEmail: string;
  history: SavedJdMatchRecord[];
  activeMatchId: string | null;
  onOpenMatch: (item: SavedJdMatchRecord) => void;
  onStatusChange: (matchId: string, status: ApplicationStatus) => void;
  onDeleteMatch: (item: SavedJdMatchRecord) => void;
  onGoToMatcher: () => void;
}

function verdictStyle(verdict: string): string {
  switch (verdict) {
    case "strong_apply":
      return "border-[#1D5E3A]/40 bg-[#E3EFE7] text-[#15472B] dark:bg-[#1A3024] dark:text-[#A6D9BA]";
    case "apply":
      return "border-[#2B4C7E]/40 bg-[#E4EBF5] text-[#1E375C] dark:bg-[#1B2638] dark:text-[#B5CBEB]";
    case "apply_with_caution":
      return "border-[#855812]/40 bg-[#F5EBD6] text-[#5C3B09] dark:bg-[#332714] dark:text-[#E8C78E]";
    default:
      return "border-[#8C2D19]/40 bg-[#F4E1DC] text-[#661E0F] dark:bg-[#331B16] dark:text-[#E8A99B]";
  }
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

export function HistoryView({
  candidateEmail,
  history,
  activeMatchId,
  onOpenMatch,
  onStatusChange,
  onDeleteMatch,
  onGoToMatcher,
}: HistoryViewProps) {
  const [search, setSearch] = useState("");
  const [filterVerdict, setFilterVerdict] = useState<string>("all");
  const [selectedCompareIds, setSelectedCompareIds] = useState<string[]>([]);
  const [showComparePanel, setShowComparePanel] = useState(false);
  const [pendingDelete, setPendingDelete] =
    useState<SavedJdMatchRecord | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return history.filter((item) => {
      if (
        filterVerdict !== "all" &&
        item.analysis.should_apply !== filterVerdict
      ) {
        return false;
      }
      if (!q) return true;
      return (
        item.jobId.toLowerCase().includes(q) ||
        item.analysis.job_summary.title.toLowerCase().includes(q) ||
        item.analysis.job_summary.company.toLowerCase().includes(q)
      );
    });
  }, [history, search, filterVerdict]);

  const comparedItems = useMemo(
    () => history.filter((item) => selectedCompareIds.includes(item.matchId)),
    [history, selectedCompareIds]
  );

  function toggleCompare(matchId: string) {
    setSelectedCompareIds((prev) => {
      if (prev.includes(matchId)) {
        return prev.filter((id) => id !== matchId);
      }
      if (prev.length >= 3) {
        return [...prev.slice(1), matchId];
      }
      return [...prev, matchId];
    });
  }

  return (
    <div className="space-y-5">
      <AlertDialog
        open={Boolean(pendingDelete)}
        title={`Delete ${pendingDelete?.jobId ?? "this evaluation"}?`}
        description="This permanently removes the saved JD score, metrics, and analysis from this candidate's history."
        confirmLabel="Delete record"
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          if (pendingDelete) {
            onDeleteMatch(pendingDelete);
            setSelectedCompareIds((prev) =>
              prev.filter((id) => id !== pendingDelete.matchId)
            );
            setPendingDelete(null);
          }
        }}
      />

      <div className="flex flex-wrap items-center justify-between gap-4 rounded-[15px] border border-[#CFC6B4] bg-[#F5F2EB] p-6 dark:border-[#35312A] dark:bg-[#1D1C19]">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-[23px] font-medium text-[#201F1D] text-balance dark:text-[#ECE9E0]">
              Job ID Match History &amp; Application Tracker
            </h1>
            <span className="rounded-[3px] border border-[#CFC6B4] bg-[#ECE9E0] px-2.5 py-0.5 font-mono text-[12px] font-medium text-[#454036] dark:border-[#35312A] dark:bg-[#151412] dark:text-[#DBD1C0]">
              {candidateEmail}
            </span>
          </div>
          <p className="mt-1 text-[14px] text-[#625F59] text-pretty dark:text-[#9F9F9C]">
            Track application statuses, compare up to 3 Job IDs side-by-side, or
            reopen any full report.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {selectedCompareIds.length >= 2 && (
            <button
              type="button"
              onClick={() => setShowComparePanel((v) => !v)}
              className="rounded-[3px] border border-[#CFC6B4] bg-[#DBD1C0] px-3.5 py-2 text-[13px] font-medium text-[#201F1D] transition-colors duration-150 hover:bg-[#CFC6B4] dark:border-[#35312A] dark:bg-[#292621] dark:text-[#ECE9E0]"
            >
              {showComparePanel
                ? "Hide Comparison"
                : `Compare (${selectedCompareIds.length})`}
            </button>
          )}

          <button
            type="button"
            onClick={onGoToMatcher}
            className="rounded-[3px] bg-[#201F1D] px-4 py-2 text-[14px] font-medium text-[#ECE9E0] transition-colors duration-150 hover:bg-[#3B3833] dark:bg-[#DBD1C0] dark:text-[#201F1D] dark:hover:bg-[#ECE9E0]"
          >
            + Match New Job
          </button>
        </div>
      </div>

      {/* Side-by-Side Comparison Matrix */}
      {showComparePanel && comparedItems.length >= 2 && (
        <section className="rounded-[15px] border border-[#CFC6B4] bg-[#F5F2EB] p-6 dark:border-[#35312A] dark:bg-[#1D1C19]">
          <div className="mb-4 flex items-center justify-between border-b border-[#CFC6B4] pb-3 dark:border-[#35312A]">
            <h2 className="text-[17px] font-medium text-[#201F1D] dark:text-[#ECE9E0]">
              Side-by-Side Job ID Comparison
            </h2>
            <button
              type="button"
              onClick={() => {
                setShowComparePanel(false);
                setSelectedCompareIds([]);
              }}
              className="text-[12px] font-medium text-[#454036] underline underline-offset-4 dark:text-[#DBD1C0]"
            >
              Clear selection
            </button>
          </div>

          <div
            className={`grid gap-4 ${
              comparedItems.length === 2 ? "md:grid-cols-2" : "md:grid-cols-3"
            }`}
          >
            {comparedItems.map((item) => (
              <div
                key={item.matchId}
                className="space-y-3 rounded-[3px] border border-[#CFC6B4] bg-[#ECE9E0] p-4 dark:border-[#35312A] dark:bg-[#151412]"
              >
                <div className="flex items-start justify-between gap-2 border-b border-[#CFC6B4] pb-2.5 dark:border-[#35312A]">
                  <div>
                    <div className="font-mono text-[12px] font-semibold text-[#201F1D] dark:text-[#ECE9E0]">
                      {item.jobId}
                    </div>
                    <div className="text-[14px] font-medium text-[#201F1D] dark:text-[#ECE9E0]">
                      {item.analysis.job_summary.title || "Job Description"}
                    </div>
                    <div className="text-[12px] text-[#625F59] dark:text-[#9F9F9C]">
                      {item.analysis.job_summary.company || "Company unstated"}
                    </div>
                  </div>
                  <div className="text-[28px] font-bold tabular-nums text-[#201F1D] dark:text-[#ECE9E0]">
                    {Math.round(item.analysis.overall_score)}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                  <span
                    className={`rounded-[3px] border px-2 py-0.5 font-semibold ${verdictStyle(item.analysis.should_apply)}`}
                  >
                    {item.analysis.should_apply_label}
                  </span>
                  <span className="font-mono uppercase text-[#625F59] dark:text-[#9F9F9C]">
                    {item.applicationStatus || "evaluated"}
                  </span>
                </div>

                <div className="space-y-1.5 text-[12px]">
                  {item.analysis.top_metrics.map((m) => (
                    <div
                      key={m.name}
                      className="flex items-center justify-between gap-2"
                    >
                      <span className="truncate text-[#454036] dark:text-[#DBD1C0]">
                        {m.name}
                      </span>
                      <span className="font-mono font-semibold tabular-nums text-[#201F1D] dark:text-[#ECE9E0]">
                        {Math.round(m.score)}%
                      </span>
                    </div>
                  ))}
                </div>

                <div className="border-t border-[#CFC6B4] pt-2.5 text-[12px] dark:border-[#35312A]">
                  <div className="font-medium text-[#15472B] dark:text-[#A6D9BA]">
                    Top strength:{" "}
                    {item.analysis.best_matches[0]?.point ?? "See full report"}
                  </div>
                  <div className="mt-1 font-medium text-[#5C3B09] dark:text-[#E8C78E]">
                    Key gap:{" "}
                    {item.analysis.not_matches[0]?.gap ?? "None detected"}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <input
          type="search"
          aria-label="Search job ID history"
          placeholder="Search Job ID, role, or company..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="w-full max-w-sm rounded-[3px] border border-[#CFC6B4] bg-[#F5F2EB] px-3.5 py-2 text-[14px] text-[#201F1D] placeholder:text-[#625F59] dark:border-[#35312A] dark:bg-[#1D1C19] dark:text-[#ECE9E0]"
        />

        <div className="flex flex-wrap gap-1.5">
          {[
            { id: "all", label: "All" },
            { id: "strong_apply", label: "Strong Apply" },
            { id: "apply", label: "Apply" },
            { id: "apply_with_caution", label: "Caution" },
            { id: "skip", label: "Skip" },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilterVerdict(tab.id)}
              className={`rounded-[3px] px-3 py-1.5 text-[12px] font-medium transition-colors duration-150 ${
                filterVerdict === tab.id
                  ? "bg-[#201F1D] text-[#ECE9E0] dark:bg-[#DBD1C0] dark:text-[#201F1D]"
                  : "border border-[#CFC6B4] bg-transparent text-[#454036] hover:bg-[#DBD1C0] dark:border-[#35312A] dark:text-[#DBD1C0] dark:hover:bg-[#292621]"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-[15px] border border-dashed border-[#CFC6B4] bg-[#F5F2EB] p-10 text-center text-[14px] text-[#625F59] dark:border-[#35312A] dark:bg-[#1D1C19] dark:text-[#9F9F9C]">
          {history.length === 0
            ? `No Job IDs evaluated yet for ${candidateEmail}.`
            : "No matches found for the current filter."}
        </div>
      ) : (
        <div className="overflow-hidden rounded-[15px] border border-[#CFC6B4] bg-[#F5F2EB] dark:border-[#35312A] dark:bg-[#1D1C19]">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead className="border-b border-[#CFC6B4] bg-[#ECE9E0] text-[11px] font-semibold uppercase text-[#625F59] dark:border-[#35312A] dark:bg-[#151412] dark:text-[#9F9F9C]">
                <tr>
                  <th className="w-10 px-4 py-3">Cmp</th>
                  <th className="px-4 py-3">Job ID</th>
                  <th className="px-4 py-3">Role &amp; Company</th>
                  <th className="px-4 py-3">Score</th>
                  <th className="px-4 py-3">Verdict</th>
                  <th className="px-4 py-3">Stage</th>
                  <th className="px-4 py-3">Evaluated</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#CFC6B4] dark:divide-[#35312A]">
                {filtered.map((item) => {
                  const score = Math.round(item.analysis.overall_score);
                  const isActive = activeMatchId === item.matchId;
                  const checked = selectedCompareIds.includes(item.matchId);
                  return (
                    <tr
                      key={item.matchId}
                      className={`transition-colors duration-150 hover:bg-[#DBD1C0]/60 dark:hover:bg-[#292621] ${
                        isActive ? "bg-[#DBD1C0]/45 dark:bg-[#292621]/70" : ""
                      }`}
                    >
                      <td className="px-4 py-3">
                        <input
                          type="checkbox"
                          aria-label={`Select ${item.jobId} for comparison`}
                          checked={checked}
                          onChange={() => toggleCompare(item.matchId)}
                          className="size-4 accent-[#201F1D]"
                        />
                      </td>
                      <td className="px-4 py-3 font-mono font-semibold text-[#201F1D] dark:text-[#ECE9E0]">
                        <button
                          type="button"
                          onClick={() => onOpenMatch(item)}
                          className="underline underline-offset-4"
                        >
                          {item.jobId}
                        </button>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-[#201F1D] dark:text-[#ECE9E0]">
                          {item.analysis.job_summary.title || "Job Description"}
                        </div>
                        <div className="text-[12px] text-[#625F59] dark:text-[#9F9F9C]">
                          {[
                            item.analysis.job_summary.company,
                            item.analysis.job_summary.location,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </div>
                      </td>
                      <td className="px-4 py-3 font-semibold tabular-nums text-[#201F1D] dark:text-[#ECE9E0]">
                        {score}/100
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex rounded-[3px] border px-2 py-0.5 text-[11px] font-semibold ${verdictStyle(item.analysis.should_apply)}`}
                        >
                          {item.analysis.should_apply_label}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <select
                          aria-label={`Status for ${item.jobId}`}
                          value={item.applicationStatus || "evaluated"}
                          onChange={(e) =>
                            onStatusChange(
                              item.matchId,
                              e.target.value as ApplicationStatus
                            )
                          }
                          className="rounded-[3px] border border-[#CFC6B4] bg-[#ECE9E0] px-2 py-1 text-[12px] text-[#201F1D] dark:border-[#35312A] dark:bg-[#151412] dark:text-[#ECE9E0]"
                        >
                          <option value="evaluated">Evaluated</option>
                          <option value="applied">Applied</option>
                          <option value="interviewing">Interviewing</option>
                          <option value="offer">Offer</option>
                          <option value="rejected">Rejected</option>
                          <option value="skipped">Skipped</option>
                        </select>
                      </td>
                      <td className="px-4 py-3 tabular-nums text-[#625F59] dark:text-[#9F9F9C]">
                        {formatDate(item.createdAt)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onOpenMatch(item)}
                            className="rounded-[3px] border border-[#CFC6B4] bg-transparent px-2.5 py-1 text-[12px] font-medium text-[#201F1D] transition-colors duration-150 hover:bg-[#DBD1C0] dark:border-[#35312A] dark:text-[#ECE9E0] dark:hover:bg-[#292621]"
                          >
                            Open
                          </button>
                          <button
                            type="button"
                            onClick={() => setPendingDelete(item)}
                            className="rounded-[3px] border border-[#8C2D19]/30 bg-transparent px-2.5 py-1 text-[12px] font-medium text-[#8C2D19] transition-colors duration-150 hover:bg-[#F4E1DC] dark:text-[#E8A99B] dark:hover:bg-[#331B16]"
                          >
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
