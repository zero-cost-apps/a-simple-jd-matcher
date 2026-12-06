"use client";

import {
  useState,
  useSyncExternalStore,
  type ChangeEvent,
  type FormEvent,
} from "react";
import {
  PROFILE_FILENAMES,
  type ProfileData,
  type ProfileFilename,
  type ProfileYamlMap,
} from "@/lib/profile/types";

interface ProfileSourcesViewProps {
  candidateEmail: string;
  profileData: ProfileData | null;
  profileYaml: ProfileYamlMap | null;
  portfolioInfo: {
    portfolioId: string;
    normalizedUrl: string;
    normalizedHost: string;
    chunksStored: number;
  } | null;
  isProcessingResume: boolean;
  isIngestingPortfolio: boolean;
  ingestQueueBusy: boolean;
  resumeError: string | null;
  portfolioError: string | null;
  statusBanner: string | null;
  onUploadResume: (file: File) => void;
  onConnectPortfolio: (url: string, refresh: boolean) => void;
  onIndexSpecificPage: (pageUrl: string) => Promise<void>;
  onSavePreferences: (
    preferences: ProfileData["preferences"]
  ) => Promise<void>;
  onGoToMatcher: () => void;
}

const subscribeNoop = () => () => {};

function splitCsv(raw: string): string[] {
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function useMemoBuildBookmarklet(origin: string): string {
  const targetOrigin = origin || "http://localhost:3000";
  return `javascript:(function(){var m=document.querySelector('main,[role="main"],article,.jobs-description,.job-description');var raw=((m&&m.innerText)||document.body.innerText||'').trim();if(!raw){alert('No job text found on this page.');return;}var payload={type:'JD_MATCHER_PAYLOAD',jdUrl:location.href,jobId:(document.title||'').slice(0,80),jdText:raw.slice(0,15000)};var w=window.open('${targetOrigin}/?source=bookmarklet#matcher','_blank');if(!w){alert('Popup blocked! Allow popups for this site to send the JD.');return;}var done=false;function ack(e){if(e.data&&e.data.type==='JD_MATCHER_ACK'){done=true;clearInterval(iv);window.removeEventListener('message',ack);}else if(e.data&&e.data.type==='JD_MATCHER_READY'&&!done){try{w.postMessage(payload,'*');}catch(_){}}}window.addEventListener('message',ack);var tries=0;var iv=setInterval(function(){if(done||w.closed||tries++>40){clearInterval(iv);window.removeEventListener('message',ack);return;}try{w.postMessage(payload,'*');}catch(_){}},250);})();`;
}

export function ProfileSourcesView({
  candidateEmail,
  profileData,
  profileYaml,
  portfolioInfo,
  isProcessingResume,
  isIngestingPortfolio,
  ingestQueueBusy,
  resumeError,
  portfolioError,
  statusBanner,
  onUploadResume,
  onConnectPortfolio,
  onIndexSpecificPage,
  onSavePreferences,
  onGoToMatcher,
}: ProfileSourcesViewProps) {
  const [portfolioUrl, setPortfolioUrl] = useState(
    portfolioInfo?.normalizedUrl ?? ""
  );
  const [pageUrlInput, setPageUrlInput] = useState("");
  const [isIndexingPage, setIsIndexingPage] = useState(false);
  const [pageMessage, setPageMessage] = useState<string | null>(null);
  const [activeFile, setActiveFile] = useState<ProfileFilename>("personal.yaml");
  const [copiedKey, setCopiedKey] = useState<string>("");

  // Editable preferences state
  const prefs = profileData?.preferences;
  const [targetRolesCsv, setTargetRolesCsv] = useState(
    prefs?.target.roles.join(", ") ?? ""
  );
  const [excludeKeywordsCsv, setExcludeKeywordsCsv] = useState(
    prefs?.target.exclude_title_keywords.join(", ") ?? ""
  );
  const [countriesCsv, setCountriesCsv] = useState(
    prefs?.locations.countries.join(", ") ?? ""
  );
  const [citiesCsv, setCitiesCsv] = useState(
    prefs?.locations.cities.join(", ") ?? ""
  );
  const [remoteMode, setRemoteMode] = useState(prefs?.locations.remote ?? "");
  const [openToRelocation, setOpenToRelocation] = useState(
    prefs?.locations.open_to_relocation ?? false
  );
  const [salaryFloor, setSalaryFloor] = useState(
    prefs?.compensation.salary_floor !== null &&
      prefs?.compensation.salary_floor !== undefined
      ? String(prefs.compensation.salary_floor)
      : ""
  );
  const [currency, setCurrency] = useState(prefs?.compensation.currency ?? "");
  const [noticeDays, setNoticeDays] = useState(
    prefs?.availability.notice_period_days !== null &&
      prefs?.availability.notice_period_days !== undefined
      ? String(prefs.availability.notice_period_days)
      : ""
  );
  const [blacklistCompaniesCsv, setBlacklistCompaniesCsv] = useState(
    prefs?.blacklist.companies.join(", ") ?? ""
  );
  const [blacklistDescCsv, setBlacklistDescCsv] = useState(
    prefs?.blacklist.description_keywords.join(", ") ?? ""
  );
  const [isSavingPrefs, setIsSavingPrefs] = useState(false);
  const [prefsMessage, setPrefsMessage] = useState<string | null>(null);
  const [prefsError, setPrefsError] = useState<string | null>(null);

  const origin = useSyncExternalStore(
    subscribeNoop,
    () => window.location.origin,
    () => ""
  );
  const bookmarkletCode = useMemoBuildBookmarklet(origin);

  function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) onUploadResume(file);
  }

  function handlePortfolioSubmit(e: FormEvent) {
    e.preventDefault();
    if (!portfolioUrl.trim()) return;
    onConnectPortfolio(portfolioUrl.trim(), false);
  }

  async function handlePageSubmit(e: FormEvent) {
    e.preventDefault();
    if (!pageUrlInput.trim()) return;
    setIsIndexingPage(true);
    setPageMessage(null);
    try {
      await onIndexSpecificPage(pageUrlInput.trim());
      setPageUrlInput("");
      setPageMessage("Page indexed and added to portfolio RAG chunks.");
    } finally {
      setIsIndexingPage(false);
    }
  }

  async function handlePrefsSubmit(e: FormEvent) {
    e.preventDefault();
    setIsSavingPrefs(true);
    setPrefsError(null);
    setPrefsMessage(null);

    const parsedSalary = salaryFloor.trim()
      ? Number.parseFloat(salaryFloor.trim())
      : null;
    const parsedNotice = noticeDays.trim()
      ? Number.parseInt(noticeDays.trim(), 10)
      : null;

    const updatedPreferences: ProfileData["preferences"] = {
      target: {
        roles: splitCsv(targetRolesCsv),
        exclude_title_keywords: splitCsv(excludeKeywordsCsv),
        seniority: prefs?.target.seniority ?? [],
        years_experience: prefs?.target.years_experience ?? {
          min: null,
          max: null,
        },
        job_types: prefs?.target.job_types ?? [],
      },
      locations: {
        countries: splitCsv(countriesCsv),
        cities: splitCsv(citiesCsv),
        remote: remoteMode.trim(),
        open_to_relocation: openToRelocation,
      },
      compensation: {
        salary_floor:
          parsedSalary !== null && Number.isFinite(parsedSalary)
            ? parsedSalary
            : null,
        currency: currency.trim(),
        period: prefs?.compensation.period ?? "year",
      },
      work_authorization: prefs?.work_authorization ?? [],
      availability: {
        notice_period_days:
          parsedNotice !== null && Number.isFinite(parsedNotice)
            ? parsedNotice
            : null,
      },
      blacklist: {
        companies: splitCsv(blacklistCompaniesCsv),
        description_keywords: splitCsv(blacklistDescCsv),
      },
    };

    try {
      await onSavePreferences(updatedPreferences);
      setPrefsMessage(
        "Preferences saved to Supabase & preferences.yaml — hard filters will apply on your next match."
      );
    } catch (err) {
      setPrefsError(
        err instanceof Error ? err.message : "Failed to save preferences."
      );
    } finally {
      setIsSavingPrefs(false);
    }
  }

  async function handleCopy(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(""), 1800);
    } catch {
      // Ignore
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-[15px] border border-[#CFC6B4] bg-[#F5F2EB] p-6 dark:border-[#35312A] dark:bg-[#1D1C19]">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-[23px] font-medium text-[#201F1D] text-balance dark:text-[#ECE9E0]">
              Candidate Profile, Dealbreakers &amp; Sources
            </h1>
            <span className="rounded-[3px] border border-[#CFC6B4] bg-[#ECE9E0] px-2.5 py-0.5 font-mono text-[12px] font-medium text-[#454036] dark:border-[#35312A] dark:bg-[#151412] dark:text-[#DBD1C0]">
              {candidateEmail}
            </span>
          </div>
          <p className="mt-1 text-[14px] text-[#625F59] text-pretty dark:text-[#9F9F9C]">
            {statusBanner ||
              "Profile files, dealbreakers, and Job ID history are isolated to this candidate email."}
          </p>
        </div>

        <button
          type="button"
          onClick={onGoToMatcher}
          className="rounded-[3px] bg-[#201F1D] px-4 py-2 text-[14px] font-medium text-[#ECE9E0] transition-colors duration-150 hover:bg-[#3B3833] dark:bg-[#DBD1C0] dark:text-[#201F1D] dark:hover:bg-[#ECE9E0]"
        >
          Go to Matcher
        </button>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        {/* Resume Upload */}
        <div className="space-y-4 rounded-[15px] border border-[#CFC6B4] bg-[#F5F2EB] p-6 dark:border-[#35312A] dark:bg-[#1D1C19]">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-[17px] font-medium text-[#201F1D] text-balance dark:text-[#ECE9E0]">
                Resume &amp; Crafted <code className="font-mono text-[15px]">profile/*</code>
              </h2>
              <p className="mt-1 text-[14px] text-[#454036] text-pretty dark:text-[#DBD1C0]">
                Uploading a resume crafts all 8 YAML files for{" "}
                <span className="font-mono">{candidateEmail}</span> strictly from
                stated facts.
              </p>
            </div>
            {profileData && (
              <span className="rounded-[3px] border border-[#1D5E3A]/40 bg-[#E3EFE7] px-2 py-0.5 text-[11px] font-semibold uppercase text-[#15472B] dark:bg-[#1A3024] dark:text-[#A6D9BA]">
                Active
              </span>
            )}
          </div>

          <label className="flex cursor-pointer flex-col items-center justify-center rounded-[3px] border border-dashed border-[#9F9F9C] bg-[#ECE9E0] px-4 py-7 text-center transition-colors duration-150 hover:bg-[#DBD1C0] dark:border-[#454036] dark:bg-[#151412] dark:hover:bg-[#292621]">
            <span className="text-[14px] font-medium text-[#201F1D] dark:text-[#ECE9E0]">
              {isProcessingResume
                ? "Parsing resume & crafting profile/*..."
                : "Upload or replace resume (.pdf, .md, .txt)"}
            </span>
            <span className="mt-1 text-[12px] text-[#625F59] dark:text-[#9F9F9C]">
              Max 5 MB · Updates isolated profile &amp; vector chunks
            </span>
            <input
              type="file"
              accept=".pdf,.txt,.md,.markdown"
              onChange={handleFileChange}
              disabled={isProcessingResume}
              className="sr-only"
            />
          </label>

          {resumeError && (
            <div
              role="alert"
              className="rounded-[3px] border border-[#8C2D19]/40 bg-[#F4E1DC] px-3 py-2 text-[13px] text-[#661E0F] dark:bg-[#331B16] dark:text-[#E8A99B]"
            >
              {resumeError}
            </div>
          )}
        </div>

        {/* Portfolio URL */}
        <div className="space-y-4 rounded-[15px] border border-[#CFC6B4] bg-[#F5F2EB] p-6 dark:border-[#35312A] dark:bg-[#1D1C19]">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-[17px] font-medium text-[#201F1D] text-balance dark:text-[#ECE9E0]">
                Portfolio Website (RAG)
              </h2>
              <p className="mt-1 text-[14px] text-[#454036] text-pretty dark:text-[#DBD1C0]">
                Crawls public pages and links the pgvector index to{" "}
                <span className="font-mono">{candidateEmail}</span>.
              </p>
            </div>
            {portfolioInfo && (
              <span className="rounded-[3px] border border-[#1D5E3A]/40 bg-[#E3EFE7] px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-[#15472B] dark:bg-[#1A3024] dark:text-[#A6D9BA]">
                {portfolioInfo.chunksStored} chunks
              </span>
            )}
          </div>

          <form
            onSubmit={handlePortfolioSubmit}
            className="flex flex-col gap-2.5 sm:flex-row"
          >
            <input
              type="url"
              required
              placeholder="https://your-portfolio.vercel.app"
              value={portfolioUrl}
              onChange={(e) => setPortfolioUrl(e.target.value)}
              disabled={isIngestingPortfolio}
              className="flex-1 rounded-[3px] border border-[#CFC6B4] bg-[#ECE9E0] px-3.5 py-2 text-[14px] text-[#201F1D] placeholder:text-[#625F59] disabled:cursor-not-allowed disabled:opacity-50 dark:border-[#35312A] dark:bg-[#151412] dark:text-[#ECE9E0]"
            />
            <button
              type="submit"
              disabled={isIngestingPortfolio || ingestQueueBusy}
              className="shrink-0 rounded-[3px] bg-[#201F1D] px-4 py-2 text-[14px] font-medium text-[#ECE9E0] transition-colors duration-150 hover:bg-[#3B3833] disabled:cursor-not-allowed disabled:opacity-50 dark:bg-[#DBD1C0] dark:text-[#201F1D] dark:hover:bg-[#ECE9E0]"
            >
              {isIngestingPortfolio
                ? "Indexing..."
                : portfolioInfo
                  ? "Update URL"
                  : "Connect URL"}
            </button>
          </form>

          {portfolioInfo && (
            <div className="space-y-3 rounded-[3px] border border-[#CFC6B4] bg-[#ECE9E0] p-3.5 text-[13px] dark:border-[#35312A] dark:bg-[#151412]">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-[#201F1D] dark:text-[#ECE9E0]">
                  Connected: {portfolioInfo.normalizedHost}
                </span>
                <button
                  type="button"
                  disabled={isIngestingPortfolio}
                  onClick={() =>
                    onConnectPortfolio(portfolioInfo.normalizedUrl, true)
                  }
                  className="rounded-[3px] border border-[#CFC6B4] bg-transparent px-2.5 py-1 text-[12px] font-medium text-[#454036] transition-colors duration-150 hover:bg-[#DBD1C0] disabled:cursor-not-allowed disabled:opacity-50 dark:border-[#35312A] dark:text-[#DBD1C0] dark:hover:bg-[#292621]"
                >
                  Refresh crawl
                </button>
              </div>

              <form onSubmit={handlePageSubmit} className="flex gap-2">
                <input
                  type="url"
                  placeholder={`https://${portfolioInfo.normalizedHost}/projects`}
                  value={pageUrlInput}
                  onChange={(e) => setPageUrlInput(e.target.value)}
                  disabled={isIndexingPage}
                  className="flex-1 rounded-[3px] border border-[#CFC6B4] bg-[#F5F2EB] px-2.5 py-1.5 text-[13px] text-[#201F1D] placeholder:text-[#625F59] dark:border-[#35312A] dark:bg-[#1D1C19] dark:text-[#ECE9E0]"
                />
                <button
                  type="submit"
                  disabled={isIndexingPage || !pageUrlInput.trim()}
                  className="rounded-[3px] border border-[#CFC6B4] bg-transparent px-3 py-1.5 text-[12px] font-medium text-[#454036] transition-colors duration-150 hover:bg-[#DBD1C0] disabled:cursor-not-allowed disabled:opacity-50 dark:border-[#35312A] dark:text-[#DBD1C0] dark:hover:bg-[#292621]"
                >
                  {isIndexingPage ? "Indexing..." : "+ Index Page"}
                </button>
              </form>
              {pageMessage && (
                <div className="text-[12px] text-[#15472B] dark:text-[#A6D9BA]">
                  {pageMessage}
                </div>
              )}
            </div>
          )}

          {portfolioError && (
            <div
              role="alert"
              className="rounded-[3px] border border-[#8C2D19]/40 bg-[#F4E1DC] px-3 py-2 text-[13px] text-[#661E0F] dark:bg-[#331B16] dark:text-[#E8A99B]"
            >
              {portfolioError}
            </div>
          )}
        </div>
      </div>

      {/* Editable Preferences & Hard Filters Form */}
      <section className="rounded-[15px] border border-[#CFC6B4] bg-[#F5F2EB] p-6 dark:border-[#35312A] dark:bg-[#1D1C19]">
        <div className="mb-4 border-b border-[#CFC6B4] pb-3 dark:border-[#35312A]">
          <h2 className="text-[17px] font-medium text-[#201F1D] text-balance dark:text-[#ECE9E0]">
            Job Preferences &amp; Hard-Filter Dealbreakers
          </h2>
          <p className="mt-0.5 text-[13px] text-[#625F59] text-pretty dark:text-[#9F9F9C]">
            Configure roles, locations, salary floor, notice period, and
            blacklisted companies. Any failing hard filter overrides the JD
            recommendation to Skip.
          </p>
        </div>

        <form onSubmit={handlePrefsSubmit} className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <label className="mb-1 block text-[12px] font-medium text-[#454036] dark:text-[#DBD1C0]">
                Target Roles (comma-separated)
              </label>
              <input
                type="text"
                placeholder="Frontend Engineer, React Developer, UI Engineer"
                value={targetRolesCsv}
                onChange={(e) => setTargetRolesCsv(e.target.value)}
                className="w-full rounded-[3px] border border-[#CFC6B4] bg-[#ECE9E0] px-3 py-2 text-[13px] text-[#201F1D] dark:border-[#35312A] dark:bg-[#151412] dark:text-[#ECE9E0]"
              />
            </div>

            <div>
              <label className="mb-1 block text-[12px] font-medium text-[#454036] dark:text-[#DBD1C0]">
                Exclude Title Keywords (hard reject)
              </label>
              <input
                type="text"
                placeholder="intern, internship, unpaid"
                value={excludeKeywordsCsv}
                onChange={(e) => setExcludeKeywordsCsv(e.target.value)}
                className="w-full rounded-[3px] border border-[#CFC6B4] bg-[#ECE9E0] px-3 py-2 text-[13px] text-[#201F1D] dark:border-[#35312A] dark:bg-[#151412] dark:text-[#ECE9E0]"
              />
            </div>

            <div>
              <label className="mb-1 block text-[12px] font-medium text-[#454036] dark:text-[#DBD1C0]">
                Blacklisted Companies (hard reject)
              </label>
              <input
                type="text"
                placeholder="Acme Corp, Example Inc"
                value={blacklistCompaniesCsv}
                onChange={(e) => setBlacklistCompaniesCsv(e.target.value)}
                className="w-full rounded-[3px] border border-[#CFC6B4] bg-[#ECE9E0] px-3 py-2 text-[13px] text-[#201F1D] dark:border-[#35312A] dark:bg-[#151412] dark:text-[#ECE9E0]"
              />
            </div>

            <div>
              <label className="mb-1 block text-[12px] font-medium text-[#454036] dark:text-[#DBD1C0]">
                Blacklisted Description Keywords (hard reject)
              </label>
              <input
                type="text"
                placeholder="on-call 24/7, unpaid trial"
                value={blacklistDescCsv}
                onChange={(e) => setBlacklistDescCsv(e.target.value)}
                className="w-full rounded-[3px] border border-[#CFC6B4] bg-[#ECE9E0] px-3 py-2 text-[13px] text-[#201F1D] dark:border-[#35312A] dark:bg-[#151412] dark:text-[#ECE9E0]"
              />
            </div>

            <div>
              <label className="mb-1 block text-[12px] font-medium text-[#454036] dark:text-[#DBD1C0]">
                Preferred Countries (comma-separated)
              </label>
              <input
                type="text"
                placeholder="India, United Kingdom, United States"
                value={countriesCsv}
                onChange={(e) => setCountriesCsv(e.target.value)}
                className="w-full rounded-[3px] border border-[#CFC6B4] bg-[#ECE9E0] px-3 py-2 text-[13px] text-[#201F1D] dark:border-[#35312A] dark:bg-[#151412] dark:text-[#ECE9E0]"
              />
            </div>

            <div>
              <label className="mb-1 block text-[12px] font-medium text-[#454036] dark:text-[#DBD1C0]">
                Preferred Cities (comma-separated)
              </label>
              <input
                type="text"
                placeholder="San Francisco, London, Remote"
                value={citiesCsv}
                onChange={(e) => setCitiesCsv(e.target.value)}
                className="w-full rounded-[3px] border border-[#CFC6B4] bg-[#ECE9E0] px-3 py-2 text-[13px] text-[#201F1D] dark:border-[#35312A] dark:bg-[#151412] dark:text-[#ECE9E0]"
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-4">
            <div>
              <label className="mb-1 block text-[12px] font-medium text-[#454036] dark:text-[#DBD1C0]">
                Remote Policy
              </label>
              <select
                value={remoteMode}
                onChange={(e) => setRemoteMode(e.target.value)}
                className="w-full rounded-[3px] border border-[#CFC6B4] bg-[#ECE9E0] px-3 py-2 text-[13px] text-[#201F1D] dark:border-[#35312A] dark:bg-[#151412] dark:text-[#ECE9E0]"
              >
                <option value="">Unspecified</option>
                <option value="allowed">Allowed</option>
                <option value="required">Remote Only</option>
                <option value="hybrid">Hybrid</option>
                <option value="onsite">Onsite</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[12px] font-medium text-[#454036] dark:text-[#DBD1C0]">
                Salary Floor
              </label>
              <input
                type="number"
                placeholder="0"
                value={salaryFloor}
                onChange={(e) => setSalaryFloor(e.target.value)}
                className="w-full rounded-[3px] border border-[#CFC6B4] bg-[#ECE9E0] px-3 py-2 text-[13px] tabular-nums text-[#201F1D] dark:border-[#35312A] dark:bg-[#151412] dark:text-[#ECE9E0]"
              />
            </div>

            <div>
              <label className="mb-1 block text-[12px] font-medium text-[#454036] dark:text-[#DBD1C0]">
                Currency
              </label>
              <input
                type="text"
                placeholder="INR / USD"
                value={currency}
                onChange={(e) => setCurrency(e.target.value)}
                className="w-full rounded-[3px] border border-[#CFC6B4] bg-[#ECE9E0] px-3 py-2 text-[13px] text-[#201F1D] dark:border-[#35312A] dark:bg-[#151412] dark:text-[#ECE9E0]"
              />
            </div>

            <div>
              <label className="mb-1 block text-[12px] font-medium text-[#454036] dark:text-[#DBD1C0]">
                Notice Period (days)
              </label>
              <input
                type="number"
                placeholder="30"
                value={noticeDays}
                onChange={(e) => setNoticeDays(e.target.value)}
                className="w-full rounded-[3px] border border-[#CFC6B4] bg-[#ECE9E0] px-3 py-2 text-[13px] tabular-nums text-[#201F1D] dark:border-[#35312A] dark:bg-[#151412] dark:text-[#ECE9E0]"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] text-[#454036] dark:text-[#DBD1C0]">
              <input
                type="checkbox"
                checked={openToRelocation}
                onChange={(e) => setOpenToRelocation(e.target.checked)}
                className="size-4 accent-[#201F1D]"
              />
              Open to relocation
            </label>

            <button
              type="submit"
              disabled={isSavingPrefs}
              className="rounded-[3px] bg-[#201F1D] px-4 py-2 text-[13px] font-medium text-[#ECE9E0] transition-colors duration-150 hover:bg-[#3B3833] disabled:cursor-not-allowed disabled:opacity-50 dark:bg-[#DBD1C0] dark:text-[#201F1D] dark:hover:bg-[#ECE9E0]"
            >
              {isSavingPrefs ? "Saving..." : "Save Preferences"}
            </button>
          </div>

          {prefsMessage && (
            <div className="rounded-[3px] border border-[#1D5E3A]/40 bg-[#E3EFE7] px-3 py-2 text-[13px] text-[#15472B] dark:bg-[#1A3024] dark:text-[#A6D9BA]">
              {prefsMessage}
            </div>
          )}

          {prefsError && (
            <div
              role="alert"
              className="rounded-[3px] border border-[#8C2D19]/40 bg-[#F4E1DC] px-3 py-2 text-[13px] text-[#661E0F] dark:bg-[#331B16] dark:text-[#E8A99B]"
            >
              {prefsError}
            </div>
          )}
        </form>
      </section>

      {/* Browser Bookmarklet for LinkedIn / Workday / Auth-gated Job Boards */}
      <section className="rounded-[15px] border border-[#CFC6B4] bg-[#F5F2EB] p-6 dark:border-[#35312A] dark:bg-[#1D1C19]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[16px] font-medium text-[#201F1D] text-balance dark:text-[#ECE9E0]">
              1-Click Browser Bookmarklet (LinkedIn / Workday / Logged-In JDs)
            </h2>
            <p className="mt-0.5 text-[13px] text-[#625F59] text-pretty dark:text-[#9F9F9C]">
              Drag the button below to your bookmarks bar (or copy the code into a
              new bookmark&apos;s URL), then click it on any open job posting tab.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <a
              ref={(el) => {
                if (el && bookmarkletCode) {
                  el.setAttribute("href", bookmarkletCode);
                }
              }}
              onClick={(e) => {
                e.preventDefault();
                void handleCopy("bookmarklet", bookmarkletCode);
              }}
              draggable
              className="cursor-grab rounded-[3px] bg-[#201F1D] px-3 py-1.5 text-[12px] font-medium text-[#ECE9E0] transition-colors duration-150 hover:bg-[#3B3833] dark:bg-[#DBD1C0] dark:text-[#201F1D] dark:hover:bg-[#ECE9E0]"
            >
              Send to JD Matcher (Drag me)
            </a>
            <button
              type="button"
              onClick={() => void handleCopy("bookmarklet", bookmarkletCode)}
              className="rounded-[3px] border border-[#CFC6B4] bg-transparent px-3 py-1.5 text-[12px] font-medium text-[#201F1D] transition-colors duration-150 hover:bg-[#DBD1C0] dark:border-[#35312A] dark:text-[#ECE9E0] dark:hover:bg-[#292621]"
            >
              {copiedKey === "bookmarklet"
                ? "Copied Bookmarklet!"
                : "Copy Bookmarklet Code"}
            </button>
          </div>
        </div>
        <pre className="mt-3 overflow-x-auto rounded-[3px] border border-[#CFC6B4] bg-[#ECE9E0] p-3 font-mono text-[11px] text-[#454036] dark:border-[#35312A] dark:bg-[#151412] dark:text-[#DBD1C0]">
          {bookmarkletCode}
        </pre>
      </section>

      {/* Inline Crafted YAML Explorer */}
      {profileYaml && (
        <section className="overflow-hidden rounded-[15px] border border-[#CFC6B4] bg-[#F5F2EB] dark:border-[#35312A] dark:bg-[#1D1C19]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#CFC6B4] bg-[#ECE9E0] px-5 py-3.5 dark:border-[#35312A] dark:bg-[#151412]">
            <div className="flex flex-wrap gap-1.5">
              {PROFILE_FILENAMES.map((filename) => {
                const active = filename === activeFile;
                return (
                  <button
                    key={filename}
                    type="button"
                    onClick={() => setActiveFile(filename)}
                    className={`rounded-[3px] px-2.5 py-1 font-mono text-[12px] transition-colors duration-150 ${
                      active
                        ? "bg-[#201F1D] text-[#ECE9E0] dark:bg-[#DBD1C0] dark:text-[#201F1D]"
                        : "border border-[#CFC6B4] bg-transparent text-[#454036] hover:bg-[#DBD1C0] dark:border-[#35312A] dark:text-[#DBD1C0] dark:hover:bg-[#292621]"
                    }`}
                  >
                    {filename}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() =>
                void handleCopy("yaml", profileYaml[activeFile] ?? "")
              }
              className="rounded-[3px] border border-[#CFC6B4] bg-transparent px-3 py-1 text-[12px] font-medium text-[#454036] transition-colors duration-150 hover:bg-[#DBD1C0] dark:border-[#35312A] dark:text-[#DBD1C0] dark:hover:bg-[#292621]"
            >
              {copiedKey === "yaml" ? "Copied!" : "Copy YAML"}
            </button>
          </div>
          <pre className="max-h-96 overflow-auto p-5 font-mono text-[12px] leading-relaxed text-[#201F1D] dark:text-[#ECE9E0]">
            {profileYaml[activeFile] || "# Empty"}
          </pre>
        </section>
      )}
    </div>
  );
}
