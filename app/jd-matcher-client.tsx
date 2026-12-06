"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ChangeEvent,
  type FormEvent,
} from "react";
import { AlertDialog } from "@/app/components/alert-dialog";
import { HistoryView } from "@/app/components/history-view";
import {
  MatchResults,
  type ApplicationStatus,
  type SavedJdMatchRecord,
} from "@/app/components/match-results";
import { MatchSkeleton } from "@/app/components/match-skeleton";
import { ProfileSourcesView } from "@/app/components/profile-sources-view";
import { ThemeToggle } from "@/app/components/theme-toggle";
import type { ProfileData, ProfileYamlMap } from "@/lib/profile/types";

type ActiveTab = "matcher" | "profile" | "history";

interface CandidateSummary {
  email: string;
  label: string;
  hasResume: boolean;
  hasPortfolio: boolean;
}

interface PortfolioInfo {
  portfolioId: string;
  normalizedUrl: string;
  normalizedHost: string;
  chunksStored: number;
}

interface ResumeUploadResponse {
  candidateEmail: string;
  profileId: string | null;
  filename: string;
  resumeText: string;
  profileData: ProfileData;
  profileYaml: ProfileYamlMap;
  chunksStored: number;
  supabaseSaved: boolean;
  vectorIndexed: boolean;
  writtenToDisk: boolean;
  warning?: string;
}

interface IngestStatusResponse {
  busy: boolean;
  activeCount: number;
  activeHost: string | null;
}

const ACTIVE_EMAIL_KEY = "jd_matcher_active_email_v2";
const HASH_EVENT = "jd-matcher-tab-change";
const historyKeyForEmail = (email: string) =>
  `jd_matcher_history_v2:${email.trim().toLowerCase()}`;

function subscribeTab(callback: () => void) {
  window.addEventListener("hashchange", callback);
  window.addEventListener(HASH_EVENT, callback);
  return () => {
    window.removeEventListener("hashchange", callback);
    window.removeEventListener(HASH_EVENT, callback);
  };
}

function getTabSnapshot(): ActiveTab {
  const hash = window.location.hash.replace("#", "");
  if (hash === "profile" || hash === "history" || hash === "matcher") {
    return hash;
  }
  return "matcher";
}

function getServerTabSnapshot(): ActiveTab {
  return "matcher";
}

function mergeHistoryLists(
  remote: SavedJdMatchRecord[],
  local: SavedJdMatchRecord[]
): SavedJdMatchRecord[] {
  const byId = new Map<string, SavedJdMatchRecord>();
  for (const item of [...remote, ...local]) {
    if (!item?.matchId) continue;
    if (!byId.has(item.matchId)) {
      byId.set(item.matchId, item);
    }
  }
  return Array.from(byId.values())
    .sort(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    )
    .slice(0, 50);
}

function getInitials(label: string, email: string): string {
  const source = (label || email).trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase() || "JD";
}

export function JdMatcherClient() {
  const [hydrated, setHydrated] = useState(false);
  const activeTab = useSyncExternalStore(
    subscribeTab,
    getTabSnapshot,
    getServerTabSnapshot
  );
  const [candidateMenuOpen, setCandidateMenuOpen] = useState(false);
  const [resetDialogOpen, setResetDialogOpen] = useState(false);
  const [knownCandidates, setKnownCandidates] = useState<CandidateSummary[]>(
    []
  );

  // Active Candidate & Optional PIN Auth
  const [candidateEmail, setCandidateEmail] = useState<string>("");
  const [emailDraft, setEmailDraft] = useState<string>("");
  const [pinDraft, setPinDraft] = useState<string>("");
  const [pinRequiredError, setPinRequiredError] = useState<string | null>(null);
  const [setupMode, setSetupMode] = useState<"resume" | "portfolio">("resume");

  const [profileId, setProfileId] = useState<string | null>(null);
  const [profileData, setProfileData] = useState<ProfileData | null>(null);
  const [profileYaml, setProfileYaml] = useState<ProfileYamlMap | null>(null);
  const [resumeText, setResumeText] = useState<string>("");
  const [portfolioInfo, setPortfolioInfo] = useState<PortfolioInfo | null>(
    null
  );
  const [statusBanner, setStatusBanner] = useState<string | null>(null);

  const [isProcessingResume, setIsProcessingResume] = useState(false);
  const [resumeError, setResumeError] = useState<string | null>(null);
  const [portfolioUrlInput, setPortfolioUrlInput] = useState("");
  const [isIngestingPortfolio, setIsIngestingPortfolio] = useState(false);
  const [ingestQueueBusy, setIngestQueueBusy] = useState(false);
  const [portfolioError, setPortfolioError] = useState<string | null>(null);

  // Matcher state + live SSE pipeline phase
  const [jdInputMode, setJdInputMode] = useState<"url" | "text">("url");
  const [jobIdInput, setJobIdInput] = useState("");
  const [jdUrlInput, setJdUrlInput] = useState("");
  const [jdText, setJdText] = useState("");
  const [pipelinePhase, setPipelinePhase] = useState<
    "idle" | "fetching" | "retrieving" | "matching"
  >("idle");
  const [pipelinePhaseLabel, setPipelinePhaseLabel] = useState<string>("");
  const [fetchedJdInfo, setFetchedJdInfo] = useState<{
    url: string;
    title: string;
    text: string;
  } | null>(null);
  const [showFetchedPreview, setShowFetchedPreview] = useState(false);
  const [urlHandoffNote, setUrlHandoffNote] = useState<string | null>(null);
  const [matchError, setMatchError] = useState<string | null>(null);

  const [activeMatch, setActiveMatch] = useState<SavedJdMatchRecord | null>(
    null
  );
  const [history, setHistory] = useState<SavedJdMatchRecord[]>([]);
  const [historyLoadedForEmail, setHistoryLoadedForEmail] =
    useState<string>("");

  const navigateTo = useCallback((tab: ActiveTab) => {
    setCandidateMenuOpen(false);
    try {
      window.history.replaceState(null, "", `#${tab}`);
      window.dispatchEvent(new Event(HASH_EVENT));
    } catch {
      // Ignore
    }
  }, []);

  const refreshCandidatesList = useCallback(async () => {
    try {
      const res = await fetch("/api/profile?list=true", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json().catch(() => null)) as {
        candidates?: CandidateSummary[];
      } | null;
      if (Array.isArray(data?.candidates)) {
        setKnownCandidates(data.candidates);
      }
    } catch {
      // Ignore
    }
  }, []);

  const checkIngestStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/ingest/status", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json().catch(() => null)) as IngestStatusResponse | null;
      if (data && typeof data.busy === "boolean") {
        setIngestQueueBusy(data.busy);
      }
    } catch {
      // Ignore
    }
  }, []);

  const loadIsolatedCandidateSession = useCallback(
    async (
      rawEmail: string,
      options: { openMatcher?: boolean; pin?: string } = {}
    ) => {
      const normalized = rawEmail.trim().toLowerCase();
      if (!normalized) return;

      setResumeError(null);
      setPortfolioError(null);
      setMatchError(null);
      setPinRequiredError(null);
      setActiveMatch(null);
      setFetchedJdInfo(null);

      // Issue signed HttpOnly session cookie for this email first
      const sessionRes = await fetch("/api/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: normalized,
          pin: options.pin ?? pinDraft,
        }),
      }).catch(() => null);

      if (sessionRes && sessionRes.status === 401) {
        const errPayload = (await sessionRes.json().catch(() => null)) as {
          error?: string;
        } | null;
        setPinRequiredError(
          errPayload?.error || "Enter your access PIN to unlock this profile."
        );
        return;
      }

      setCandidateEmail(normalized);
      setEmailDraft(normalized);

      try {
        localStorage.setItem(ACTIVE_EMAIL_KEY, normalized);
      } catch {
        // Ignore
      }

      try {
        const res = await fetch(
          `/api/profile?email=${encodeURIComponent(normalized)}`,
          { cache: "no-store" }
        );
        const data = (await res.json().catch(() => null)) as {
          found?: boolean;
          requiresPin?: boolean;
          profileId?: string | null;
          resumeText?: string;
          profileData?: ProfileData;
          profileYaml?: ProfileYamlMap;
          portfolio?: PortfolioInfo | null;
          error?: string;
        } | null;

        if (res.status === 401 && data?.requiresPin) {
          setCandidateEmail("");
          setPinRequiredError(
            data.error || "Enter your access PIN to unlock this profile."
          );
          return;
        }

        if (res.ok && data?.found && data.profileData) {
          setProfileId(data.profileId ?? null);
          setProfileData(data.profileData);
          setProfileYaml(data.profileYaml ?? null);
          setResumeText(data.resumeText ?? "");
          setPortfolioInfo(data.portfolio ?? null);
          setStatusBanner(`Loaded isolated workspace for ${normalized}`);
          if (options.openMatcher) navigateTo("matcher");
        } else {
          setProfileId(null);
          setProfileData(null);
          setProfileYaml(null);
          setResumeText("");
          setPortfolioInfo(null);
          setStatusBanner(null);
        }
      } catch {
        // Non-fatal
      }

      let localRecords: SavedJdMatchRecord[] = [];
      try {
        const raw = localStorage.getItem(historyKeyForEmail(normalized));
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            localRecords = parsed as SavedJdMatchRecord[];
          }
        }
      } catch {
        // Ignore
      }

      try {
        const histRes = await fetch(
          `/api/matches?email=${encodeURIComponent(normalized)}`,
          { cache: "no-store" }
        );
        const histData = (await histRes.json().catch(() => null)) as {
          matches?: SavedJdMatchRecord[];
        } | null;
        const remoteRecords = Array.isArray(histData?.matches)
          ? histData.matches
          : [];
        setHistory(mergeHistoryLists(remoteRecords, localRecords));
      } catch {
        setHistory(localRecords);
      } finally {
        setHistoryLoadedForEmail(normalized);
      }
    },
    [navigateTo, pinDraft]
  );

  useEffect(() => {
    let active = true;

    fetch("/api/ingest/status", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: IngestStatusResponse | null) => {
        if (active && data && typeof data.busy === "boolean") {
          setIngestQueueBusy(data.busy);
        }
      })
      .catch(() => undefined);

    fetch("/api/profile?list=true", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { candidates?: CandidateSummary[] } | null) => {
        if (active && Array.isArray(data?.candidates)) {
          setKnownCandidates(data.candidates);
        }
      })
      .catch(() => undefined);

    // Support bookmarklet pre-fill (?jdUrl=...&jdText=...&jobId=...)
    let prefillText = "";
    let prefillUrl = "";
    let prefillJobId = "";
    try {
      const params = new URLSearchParams(window.location.search);
      prefillText = params.get("jdText") || "";
      prefillUrl = params.get("jdUrl") || "";
      prefillJobId = params.get("jobId") || "";
      if (prefillText || prefillUrl || prefillJobId) {
        window.history.replaceState(
          null,
          "",
          window.location.pathname + window.location.hash
        );
      }
    } catch {
      // Ignore
    }

    let savedEmail = "";
    try {
      savedEmail = localStorage.getItem(ACTIVE_EMAIL_KEY) || "";
    } catch {
      // Ignore
    }

    if (savedEmail && active) {
      Promise.resolve()
        .then(() => loadIsolatedCandidateSession(savedEmail))
        .finally(() => {
          if (!active) return;
          if (prefillText) {
            setJdInputMode("text");
            setJdText(prefillText);
            if (prefillUrl) setJdUrlInput(prefillUrl);
          } else if (prefillUrl) {
            setJdInputMode("url");
            setJdUrlInput(prefillUrl);
          }
          if (prefillJobId) setJobIdInput(prefillJobId);
          setHydrated(true);
        });
    } else {
      Promise.resolve().then(() => {
        if (!active) return;
        if (prefillText) {
          setJdInputMode("text");
          setJdText(prefillText);
        } else if (prefillUrl) {
          setJdInputMode("url");
          setJdUrlInput(prefillUrl);
        }
        if (prefillJobId) setJobIdInput(prefillJobId);
        setHydrated(true);
      });
    }

    return () => {
      active = false;
    };
  }, [loadIsolatedCandidateSession]);

  useEffect(() => {
    if (!candidateEmail || historyLoadedForEmail !== candidateEmail) return;
    try {
      localStorage.setItem(
        historyKeyForEmail(candidateEmail),
        JSON.stringify(history.slice(0, 50))
      );
    } catch {
      // Ignore
    }
  }, [candidateEmail, history, historyLoadedForEmail]);

  useEffect(() => {
    if (!ingestQueueBusy || isIngestingPortfolio) return;
    const interval = setInterval(() => {
      void checkIngestStatus();
    }, 3000);
    return () => clearInterval(interval);
  }, [ingestQueueBusy, isIngestingPortfolio, checkIngestStatus]);

  function handleStartNewCandidate() {
    setCandidateMenuOpen(false);
    setCandidateEmail("");
    setEmailDraft("");
    setPinDraft("");
    setPinRequiredError(null);
    setProfileId(null);
    setProfileData(null);
    setProfileYaml(null);
    setResumeText("");
    setPortfolioInfo(null);
    setHistory([]);
    setHistoryLoadedForEmail("");
    setActiveMatch(null);
    setFetchedJdInfo(null);
    setStatusBanner(null);
    void fetch("/api/session", { method: "DELETE" }).catch(() => undefined);
    try {
      localStorage.removeItem(ACTIVE_EMAIL_KEY);
    } catch {
      // Ignore
    }
  }

  function handleResetBrowser() {
    setResetDialogOpen(false);
    setCandidateMenuOpen(false);
    setCandidateEmail("");
    setEmailDraft("");
    setPinDraft("");
    setPinRequiredError(null);
    setSetupMode("resume");
    setProfileId(null);
    setProfileData(null);
    setProfileYaml(null);
    setResumeText("");
    setPortfolioInfo(null);
    setPortfolioUrlInput("");
    setStatusBanner(null);
    setResumeError(null);
    setPortfolioError(null);
    setJdInputMode("url");
    setJobIdInput("");
    setJdUrlInput("");
    setJdText("");
    setFetchedJdInfo(null);
    setShowFetchedPreview(false);
    setUrlHandoffNote(null);
    setMatchError(null);
    setActiveMatch(null);
    setHistory([]);
    setHistoryLoadedForEmail("");

    void fetch("/api/session", { method: "DELETE" }).catch(() => undefined);

    try {
      localStorage.clear();
      sessionStorage.clear();
    } catch {
      // Ignore
    }

    try {
      document.documentElement.classList.remove("dark");
      window.dispatchEvent(new Event("website-theme-change"));
      window.history.replaceState(null, "", window.location.pathname);
      window.dispatchEvent(new Event(HASH_EVENT));
    } catch {
      // Ignore
    }
  }

  async function handleResumeUpload(file: File) {
    setResumeError(null);
    setIsProcessingResume(true);

    const effectiveEmail = (emailDraft || candidateEmail).trim().toLowerCase();

    try {
      const formData = new FormData();
      formData.append("file", file);
      if (effectiveEmail) {
        formData.append("candidateEmail", effectiveEmail);
      }
      if (pinDraft.trim()) {
        formData.append("accessPin", pinDraft.trim());
      }
      if (portfolioInfo?.portfolioId) {
        formData.append("portfolioId", portfolioInfo.portfolioId);
      }

      const res = await fetch("/api/resume", {
        method: "POST",
        body: formData,
      });

      const data = (await res.json().catch(() => null)) as
        | (ResumeUploadResponse & { error?: string })
        | null;

      if (!res.ok || !data?.profileData || !data?.profileYaml) {
        throw new Error(
          data?.error || `Failed to process resume (${res.status}).`
        );
      }

      const resolvedEmail = data.candidateEmail.trim().toLowerCase();
      setCandidateEmail(resolvedEmail);
      setEmailDraft(resolvedEmail);
      try {
        localStorage.setItem(ACTIVE_EMAIL_KEY, resolvedEmail);
      } catch {
        // Ignore
      }

      setProfileId(data.profileId);
      setProfileData(data.profileData);
      setProfileYaml(data.profileYaml);
      setResumeText(data.resumeText);
      setStatusBanner(
        `Crafted all 8 profile/* files for ${resolvedEmail}${
          data.vectorIndexed ? ` · ${data.chunksStored} resume chunks indexed` : ""
        }`
      );

      if (historyLoadedForEmail !== resolvedEmail) {
        const histRes = await fetch(
          `/api/matches?email=${encodeURIComponent(resolvedEmail)}`,
          { cache: "no-store" }
        ).catch(() => null);
        const histData = histRes?.ok
          ? ((await histRes.json().catch(() => null)) as {
              matches?: SavedJdMatchRecord[];
            } | null)
          : null;
        setHistory(Array.isArray(histData?.matches) ? histData.matches : []);
        setHistoryLoadedForEmail(resolvedEmail);
      }

      void refreshCandidatesList();
      navigateTo("matcher");
    } catch (err) {
      setResumeError(
        err instanceof Error ? err.message : "Failed to process resume."
      );
    } finally {
      setIsProcessingResume(false);
    }
  }

  function handleOnboardingFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) void handleResumeUpload(file);
  }

  async function handleLoadDefaultLocalProfile() {
    setResumeError(null);
    setPinRequiredError(null);
    setIsProcessingResume(true);
    try {
      const targetEmail = emailDraft.trim().toLowerCase();
      const res = await fetch(
        targetEmail
          ? `/api/profile?email=${encodeURIComponent(targetEmail)}`
          : "/api/profile",
        { cache: "no-store" }
      );
      const data = (await res.json().catch(() => null)) as {
        found?: boolean;
        requiresPin?: boolean;
        candidateEmail?: string;
        profileData?: ProfileData;
        error?: string;
      } | null;

      if (res.status === 401 && data?.requiresPin && targetEmail) {
        await loadIsolatedCandidateSession(targetEmail, {
          openMatcher: true,
          pin: pinDraft,
        });
        return;
      }

      if (!res.ok || !data?.found || !data.profileData || !data.candidateEmail) {
        throw new Error(
          data?.error ||
            "No existing profile found for that email. Please upload a resume or connect a portfolio."
        );
      }

      await loadIsolatedCandidateSession(data.candidateEmail, {
        openMatcher: true,
        pin: pinDraft,
      });
      void refreshCandidatesList();
    } catch (err) {
      setResumeError(
        err instanceof Error ? err.message : "Failed to load local profile."
      );
    } finally {
      setIsProcessingResume(false);
    }
  }

  async function handleConnectPortfolio(url: string, refresh: boolean) {
    if (ingestQueueBusy) return;
    const effectiveEmail = (emailDraft || candidateEmail).trim().toLowerCase();
    if (!effectiveEmail || !effectiveEmail.includes("@")) {
      setPortfolioError(
        "Enter your Candidate Email ID first so your portfolio stays isolated to your profile."
      );
      return;
    }

    setPortfolioError(null);
    setIsIngestingPortfolio(true);

    try {
      const res = await fetch("/api/ingest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: url.trim(),
          refresh,
          candidateEmail: effectiveEmail,
        }),
      });

      const data = (await res.json().catch(() => null)) as
        | (PortfolioInfo & {
            profileId?: string | null;
            error?: string;
          })
        | null;

      if (res.status === 409) {
        setIngestQueueBusy(true);
      }

      if (!res.ok || !data?.portfolioId) {
        throw new Error(
          data?.error || `Failed to index portfolio (${res.status}).`
        );
      }

      setCandidateEmail(effectiveEmail);
      setEmailDraft(effectiveEmail);
      try {
        localStorage.setItem(ACTIVE_EMAIL_KEY, effectiveEmail);
      } catch {
        // Ignore
      }
      if (data.profileId) setProfileId(data.profileId);
      setPortfolioInfo({
        portfolioId: data.portfolioId,
        normalizedUrl: data.normalizedUrl,
        normalizedHost: data.normalizedHost,
        chunksStored: data.chunksStored,
      });
      setStatusBanner(
        `Connected ${data.normalizedHost} (${data.chunksStored} portfolio chunks) for ${effectiveEmail}`
      );
      void refreshCandidatesList();
      navigateTo("matcher");
    } catch (err) {
      setPortfolioError(
        err instanceof Error ? err.message : "Failed to index portfolio."
      );
    } finally {
      setIsIngestingPortfolio(false);
      void checkIngestStatus();
    }
  }

  async function handleIndexSpecificPage(pageUrl: string) {
    if (!portfolioInfo?.portfolioId) return;
    setPortfolioError(null);
    const res = await fetch("/api/ingest/page", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        portfolioId: portfolioInfo.portfolioId,
        pageUrl,
      }),
    });
    const data = (await res.json().catch(() => null)) as {
      totalChunks?: number;
      error?: string;
    } | null;
    if (!res.ok) {
      const msg = data?.error || "Failed to index page.";
      setPortfolioError(msg);
      throw new Error(msg);
    }
    if (typeof data?.totalChunks === "number") {
      setPortfolioInfo((prev) =>
        prev ? { ...prev, chunksStored: data.totalChunks! } : prev
      );
    }
  }

  async function handleSavePreferences(
    preferences: ProfileData["preferences"]
  ) {
    const res = await fetch("/api/profile", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        candidateEmail,
        preferences,
        profileData,
      }),
    });
    const data = (await res.json().catch(() => null)) as {
      profileData?: ProfileData;
      profileYaml?: ProfileYamlMap;
      error?: string;
    } | null;

    if (!res.ok || !data?.profileData) {
      throw new Error(data?.error || "Failed to save preferences.");
    }

    setProfileData(data.profileData);
    if (data.profileYaml) setProfileYaml(data.profileYaml);
  }

  // SSE Streaming Match Pipeline + Graceful URL->Paste Handoff
  async function handleRunMatch(e: FormEvent) {
    e.preventDefault();
    setMatchError(null);
    setUrlHandoffNote(null);

    const trimmedUrl = jdUrlInput.trim();
    const trimmedText = jdText.trim();

    if (jdInputMode === "url" && !trimmedUrl) {
      setMatchError("Please enter a Job Post URL.");
      return;
    }
    if (jdInputMode === "text" && (!trimmedText || trimmedText.length < 30)) {
      setMatchError(
        "Please paste the Job Description (at least 30 characters)."
      );
      return;
    }

    if (jdInputMode === "url") {
      setFetchedJdInfo(null);
      setShowFetchedPreview(false);
      setPipelinePhase("fetching");
      setPipelinePhaseLabel("1/3 Fetching job description from URL...");
    } else {
      setPipelinePhase("retrieving");
      setPipelinePhaseLabel("1/2 Retrieving portfolio & resume evidence...");
    }

    try {
      const response = await fetch("/api/match", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "text/event-stream",
        },
        body: JSON.stringify({
          stream: true,
          candidateEmail,
          jobId: jobIdInput.trim() || undefined,
          jdText: jdInputMode === "text" ? trimmedText : undefined,
          jdUrl: jdInputMode === "url" ? trimmedUrl : undefined,
          profileId,
          portfolioId: portfolioInfo?.portfolioId ?? null,
          profileData,
          resumeText,
        }),
      });

      const contentType = response.headers.get("content-type") ?? "";
      if (!contentType.includes("text/event-stream")) {
        const json = (await response.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(json?.error || `JD matching failed (${response.status}).`);
      }

      const reader = response.body?.getReader();
      if (!reader) {
        throw new Error("Stream unavailable from match endpoint.");
      }

      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const rawEvents = buffer.split("\n\n");
        buffer = rawEvents.pop() ?? "";

        for (const chunk of rawEvents) {
          const lines = chunk.split("\n");
          let eventName = "message";
          const dataLines: string[] = [];
          for (const line of lines) {
            if (line.startsWith("event:")) {
              eventName = line.slice(6).trim();
            } else if (line.startsWith("data:")) {
              dataLines.push(line.slice(5).trim());
            }
          }
          if (dataLines.length === 0) continue;
          const payload = JSON.parse(dataLines.join("\n")) as Record<
            string,
            unknown
          >;

          if (eventName === "stage") {
            const phase = String(payload.phase ?? "matching");
            if (
              phase === "fetching" ||
              phase === "retrieving" ||
              phase === "matching"
            ) {
              setPipelinePhase(phase);
            }
            if (typeof payload.label === "string") {
              setPipelinePhaseLabel(payload.label);
            }
          } else if (eventName === "jd_fetched") {
            const fetchedUrl = String(payload.url ?? trimmedUrl);
            const fetchedTitle = String(payload.title ?? fetchedUrl);
            const fetchedBody = String(payload.text ?? "");
            setFetchedJdInfo({
              url: fetchedUrl,
              title: fetchedTitle,
              text: fetchedBody,
            });
            if (!jobIdInput.trim() && fetchedUrl) {
              try {
                const seg = new URL(fetchedUrl).pathname
                  .split("/")
                  .filter(Boolean)
                  .pop();
                if (seg && seg.length <= 36) setJobIdInput(seg);
              } catch {
                // Ignore
              }
            }
          } else if (eventName === "done") {
            const record = payload as unknown as SavedJdMatchRecord;
            if (!jobIdInput.trim() && record.jobId) {
              setJobIdInput(record.jobId);
            }
            setActiveMatch(record);
            setHistory((prev) => mergeHistoryLists([record], prev));
          } else if (eventName === "error") {
            const errMsg = String(
              payload.error ?? "Failed to evaluate job description."
            );
            if (payload.isUrlFetchError === true) {
              setJdInputMode("text");
              setUrlHandoffNote(
                `${errMsg} This site may require login or block automated fetches — paste the JD text below (or use the 1-click Bookmarklet from Profile & Sources) to match immediately.`
              );
              return;
            }
            throw new Error(errMsg);
          }
        }
      }
    } catch (err) {
      setMatchError(
        err instanceof Error ? err.message : "Failed to evaluate job description."
      );
    } finally {
      setPipelinePhase("idle");
      setPipelinePhaseLabel("");
    }
  }

  function handleOpenHistoryMatch(item: SavedJdMatchRecord) {
    setActiveMatch(item);
    setJobIdInput(item.jobId);
    setUrlHandoffNote(null);
    if (item.jdUrl) {
      setJdInputMode("url");
      setJdUrlInput(item.jdUrl);
      setFetchedJdInfo({
        url: item.jdUrl,
        title:
          item.analysis.job_summary.title ||
          item.analysis.job_summary.company ||
          item.jdUrl,
        text: item.jdText,
      });
    } else {
      setJdInputMode("text");
      setJdText(item.jdText);
      setFetchedJdInfo(null);
    }
    setMatchError(null);
    navigateTo("matcher");
  }

  async function handleStatusChange(
    matchId: string,
    status: ApplicationStatus
  ) {
    setHistory((prev) =>
      prev.map((item) =>
        item.matchId === matchId
          ? { ...item, applicationStatus: status }
          : item
      )
    );
    if (activeMatch?.matchId === matchId) {
      setActiveMatch((prev) =>
        prev ? { ...prev, applicationStatus: status } : prev
      );
    }

    await fetch("/api/matches", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: matchId,
        email: candidateEmail,
        applicationStatus: status,
      }),
    }).catch(() => undefined);
  }

  async function handleDeleteHistoryItem(item: SavedJdMatchRecord) {
    setHistory((prev) => prev.filter((x) => x.matchId !== item.matchId));
    if (activeMatch?.matchId === item.matchId) {
      setActiveMatch(null);
    }
    if (item.savedToSupabase) {
      await fetch(
        `/api/matches?id=${encodeURIComponent(item.matchId)}&email=${encodeURIComponent(candidateEmail)}`,
        { method: "DELETE" }
      ).catch(() => undefined);
    }
  }

  const historySummary = useMemo(() => {
    if (history.length === 0) return null;
    const scores = history.map((h) => Math.round(h.analysis.overall_score));
    const avgScore = Math.round(
      scores.reduce((acc, s) => acc + s, 0) / scores.length
    );
    const applyCount = history.filter(
      (h) =>
        h.analysis.should_apply === "strong_apply" ||
        h.analysis.should_apply === "apply"
    ).length;
    const best = history.reduce((top, cur) =>
      cur.analysis.overall_score > top.analysis.overall_score ? cur : top
    );
    return {
      total: history.length,
      avgScore,
      applyCount,
      bestJobId: best.jobId,
      bestScore: Math.round(best.analysis.overall_score),
    };
  }, [history]);

  const hasProfileSources = Boolean(profileData || resumeText || portfolioInfo);
  const isRunningPipeline = pipelinePhase !== "idle";

  if (!hydrated) {
    return (
      <div className="mx-auto min-h-dvh w-full max-w-6xl px-6 py-12">
        <MatchSkeleton phaseLabel="Loading workspace..." />
      </div>
    );
  }

  // ONBOARDING VIEW
  if (!candidateEmail || !hasProfileSources) {
    return (
      <div className="min-h-dvh bg-[#ECE9E0] text-[#454036] dark:bg-[#151412] dark:text-[#DBD1C0]">
        <AlertDialog
          open={resetDialogOpen}
          title="Reset all browser data?"
          description="This clears all saved candidate sessions, cached Job ID history, inputs, and theme preferences from this browser."
          confirmLabel="Reset browser"
          onCancel={() => setResetDialogOpen(false)}
          onConfirm={handleResetBrowser}
        />

        <header className="mx-auto flex max-w-6xl items-center justify-between px-4 py-5 sm:px-8">
          <div className="flex items-center gap-2.5">
            <div className="flex size-8 items-center justify-center rounded-[3px] bg-[#201F1D] font-mono text-[12px] font-bold text-[#ECE9E0] dark:bg-[#DBD1C0] dark:text-[#201F1D]">
              JD
            </div>
            <span className="text-[16px] font-semibold text-[#201F1D] dark:text-[#ECE9E0]">
              JD Matcher
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setResetDialogOpen(true)}
              className="rounded-[3px] border border-[#CFC6B4] bg-transparent px-3 py-1.5 text-[12px] font-medium text-[#454036] transition-colors duration-150 hover:bg-[#DBD1C0] dark:border-[#35312A] dark:text-[#DBD1C0] dark:hover:bg-[#292621]"
            >
              Reset
            </button>
            <ThemeToggle />
          </div>
        </header>

        <main className="mx-auto flex w-full max-w-3xl flex-col justify-center px-4 py-8 sm:px-6">
          <div className="mb-8 space-y-3">
            <div className="text-[12px] font-medium uppercase text-[#625F59] dark:text-[#9F9F9C]">
              Candidate Workspace Setup
            </div>
            <h1 className="text-[40px] font-bold leading-[1.08] text-[#201F1D] text-balance sm:text-[56px] dark:text-[#ECE9E0]">
              Evaluate job fit before you apply.
            </h1>
            <p className="max-w-xl text-[16px] leading-relaxed text-[#454036] text-pretty dark:text-[#DBD1C0]">
              Enter your candidate email ID (plus an optional access PIN) and
              attach a resume or portfolio URL. Your crafted profile, signed
              session, and Job ID history remain isolated to your email.
            </p>
          </div>

          <div className="overflow-hidden rounded-[15px] border border-[#CFC6B4] bg-[#F5F2EB] dark:border-[#35312A] dark:bg-[#1D1C19]">
            <div className="border-b border-[#CFC6B4] bg-[#ECE9E0]/70 p-6 dark:border-[#35312A] dark:bg-[#151412]">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="candidate-email-input"
                  className="text-[12px] font-semibold uppercase text-[#454036] dark:text-[#DBD1C0]"
                >
                  Candidate Email ID &amp; Optional PIN
                </label>
                {knownCandidates.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] text-[#625F59] dark:text-[#9F9F9C]">
                      Existing:
                    </span>
                    {knownCandidates.slice(0, 3).map((c) => (
                      <button
                        key={c.email}
                        type="button"
                        onClick={() =>
                          void loadIsolatedCandidateSession(c.email, {
                            openMatcher: true,
                          })
                        }
                        className="rounded-[3px] border border-[#CFC6B4] bg-[#F5F2EB] px-2 py-0.5 font-mono text-[11px] font-medium text-[#201F1D] transition-colors duration-150 hover:bg-[#DBD1C0] dark:border-[#35312A] dark:bg-[#1D1C19] dark:text-[#ECE9E0] dark:hover:bg-[#292621]"
                      >
                        {c.email}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="grid gap-2.5 sm:grid-cols-[1fr_180px]">
                <input
                  id="candidate-email-input"
                  type="email"
                  placeholder="you@example.com (auto-detected from resume)"
                  value={emailDraft}
                  onChange={(e) => setEmailDraft(e.target.value)}
                  className="w-full rounded-[3px] border border-[#CFC6B4] bg-[#F5F2EB] px-3.5 py-2.5 text-[14px] text-[#201F1D] placeholder:text-[#625F59] dark:border-[#35312A] dark:bg-[#1D1C19] dark:text-[#ECE9E0]"
                />
                <input
                  id="candidate-pin-input"
                  type="password"
                  aria-label="Optional access PIN"
                  placeholder="Optional PIN"
                  value={pinDraft}
                  onChange={(e) => setPinDraft(e.target.value)}
                  className="w-full rounded-[3px] border border-[#CFC6B4] bg-[#F5F2EB] px-3.5 py-2.5 text-[14px] text-[#201F1D] placeholder:text-[#625F59] dark:border-[#35312A] dark:bg-[#1D1C19] dark:text-[#ECE9E0]"
                />
              </div>

              {pinRequiredError && (
                <div
                  role="alert"
                  className="mt-2.5 rounded-[3px] border border-[#8C2D19]/40 bg-[#F4E1DC] px-3 py-2 text-[13px] text-[#661E0F] dark:bg-[#331B16] dark:text-[#E8A99B]"
                >
                  {pinRequiredError}
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 border-b border-[#CFC6B4] bg-[#ECE9E0]/40 p-1.5 dark:border-[#35312A] dark:bg-[#151412]/60">
              <button
                type="button"
                onClick={() => setSetupMode("resume")}
                className={`rounded-[3px] py-2 text-[14px] font-medium transition-colors duration-150 ${
                  setupMode === "resume"
                    ? "bg-[#201F1D] text-[#ECE9E0] dark:bg-[#DBD1C0] dark:text-[#201F1D]"
                    : "text-[#625F59] hover:bg-[#DBD1C0]/60 hover:text-[#201F1D] dark:text-[#9F9F9C] dark:hover:bg-[#292621]"
                }`}
              >
                Upload Resume
              </button>
              <button
                type="button"
                onClick={() => setSetupMode("portfolio")}
                className={`rounded-[3px] py-2 text-[14px] font-medium transition-colors duration-150 ${
                  setupMode === "portfolio"
                    ? "bg-[#201F1D] text-[#ECE9E0] dark:bg-[#DBD1C0] dark:text-[#201F1D]"
                    : "text-[#625F59] hover:bg-[#DBD1C0]/60 hover:text-[#201F1D] dark:text-[#9F9F9C] dark:hover:bg-[#292621]"
                }`}
              >
                Connect Portfolio URL
              </button>
            </div>

            <div className="p-6">
              {setupMode === "resume" ? (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[14px] text-[#454036] text-pretty dark:text-[#DBD1C0]">
                      Crafts all 8 <code className="font-mono">profile/*</code>{" "}
                      YAML files strictly from resume facts.
                    </p>
                    {emailDraft.trim().includes("@") && (
                      <button
                        type="button"
                        disabled={isProcessingResume}
                        onClick={() => void handleLoadDefaultLocalProfile()}
                        className="rounded-[3px] border border-[#CFC6B4] bg-transparent px-3 py-1.5 text-[13px] font-medium text-[#201F1D] transition-colors duration-150 hover:bg-[#DBD1C0] disabled:cursor-not-allowed disabled:opacity-50 dark:border-[#35312A] dark:text-[#ECE9E0] dark:hover:bg-[#292621]"
                      >
                        Sign in to existing profile
                      </button>
                    )}
                  </div>

                  <label className="flex cursor-pointer flex-col items-center justify-center rounded-[3px] border border-dashed border-[#9F9F9C] bg-[#ECE9E0] px-4 py-10 text-center transition-colors duration-150 hover:bg-[#DBD1C0] dark:border-[#454036] dark:bg-[#151412] dark:hover:bg-[#292621]">
                    <span className="text-[15px] font-medium text-[#201F1D] dark:text-[#ECE9E0]">
                      {isProcessingResume
                        ? "Parsing resume & crafting profile/*..."
                        : "Select PDF, Markdown, or TXT resume"}
                    </span>
                    <span className="mt-1 text-[13px] text-[#625F59] dark:text-[#9F9F9C]">
                      Max 5 MB · Automatically opens JD Matcher once ready
                    </span>
                    <input
                      type="file"
                      accept=".pdf,.txt,.md,.markdown"
                      onChange={handleOnboardingFileChange}
                      disabled={isProcessingResume}
                      className="sr-only"
                    />
                  </label>

                  {resumeError && (
                    <div
                      role="alert"
                      className="rounded-[3px] border border-[#8C2D19]/40 bg-[#F4E1DC] px-3.5 py-2.5 text-[13px] text-[#661E0F] dark:bg-[#331B16] dark:text-[#E8A99B]"
                    >
                      {resumeError}
                    </div>
                  )}
                </div>
              ) : (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleConnectPortfolio(portfolioUrlInput, false);
                  }}
                  className="space-y-4"
                >
                  <p className="text-[14px] text-[#454036] text-pretty dark:text-[#DBD1C0]">
                    Enter your Candidate Email ID above and your public portfolio
                    URL below to crawl, chunk, and open the matcher.
                  </p>
                  <input
                    type="url"
                    required
                    placeholder="https://your-portfolio.vercel.app"
                    value={portfolioUrlInput}
                    onChange={(e) => setPortfolioUrlInput(e.target.value)}
                    disabled={isIngestingPortfolio}
                    className="w-full rounded-[3px] border border-[#CFC6B4] bg-[#ECE9E0] px-4 py-2.5 text-[14px] text-[#201F1D] placeholder:text-[#625F59] disabled:cursor-not-allowed disabled:opacity-50 dark:border-[#35312A] dark:bg-[#151412] dark:text-[#ECE9E0]"
                  />
                  <button
                    type="submit"
                    disabled={isIngestingPortfolio || ingestQueueBusy}
                    className="w-full rounded-[3px] bg-[#201F1D] px-4 py-2.5 text-[14px] font-medium text-[#ECE9E0] transition-colors duration-150 hover:bg-[#3B3833] disabled:cursor-not-allowed disabled:opacity-50 dark:bg-[#DBD1C0] dark:text-[#201F1D] dark:hover:bg-[#ECE9E0]"
                  >
                    {isIngestingPortfolio
                      ? "Crawling & Indexing Portfolio..."
                      : ingestQueueBusy
                        ? "Queue Busy..."
                        : "Connect Portfolio & Continue"}
                  </button>

                  {portfolioError && (
                    <div
                      role="alert"
                      className="rounded-[3px] border border-[#8C2D19]/40 bg-[#F4E1DC] px-3.5 py-2.5 text-[13px] text-[#661E0F] dark:bg-[#331B16] dark:text-[#E8A99B]"
                    >
                      {portfolioError}
                    </div>
                  )}
                </form>
              )}
            </div>
          </div>
        </main>
      </div>
    );
  }

  // WORKSPACE VIEW
  const displayName = profileData?.personal.full_name || candidateEmail;
  const initials = getInitials(displayName, candidateEmail);

  return (
    <div className="min-h-dvh bg-[#ECE9E0] text-[#454036] dark:bg-[#151412] dark:text-[#DBD1C0]">
      <AlertDialog
        open={resetDialogOpen}
        title="Reset all browser data?"
        description="This clears your active candidate session, cached Job ID history, inputs, and theme preferences from this browser."
        confirmLabel="Reset browser"
        onCancel={() => setResetDialogOpen(false)}
        onConfirm={handleResetBrowser}
      />

      <header className="sticky top-0 z-40 border-b border-[#CFC6B4] bg-[#ECE9E0] dark:border-[#35312A] dark:bg-[#151412]">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-8">
          <div className="flex flex-wrap items-center gap-5">
            <button
              type="button"
              onClick={() => navigateTo("matcher")}
              className="flex items-center gap-2 text-left"
            >
              <div className="flex size-8 items-center justify-center rounded-[3px] bg-[#201F1D] font-mono text-[12px] font-bold text-[#ECE9E0] dark:bg-[#DBD1C0] dark:text-[#201F1D]">
                JD
              </div>
              <span className="hidden text-[15px] font-semibold text-[#201F1D] sm:inline dark:text-[#ECE9E0]">
                JD Matcher
              </span>
            </button>

            <nav aria-label="Primary" className="flex items-center gap-[5px]">
              <button
                type="button"
                onClick={() => navigateTo("matcher")}
                className={`rounded-[3px] px-3 py-1.5 text-[13px] font-medium transition-colors duration-150 ${
                  activeTab === "matcher"
                    ? "bg-[#201F1D] text-[#ECE9E0] dark:bg-[#DBD1C0] dark:text-[#201F1D]"
                    : "text-[#454036] hover:bg-[#DBD1C0] dark:text-[#DBD1C0] dark:hover:bg-[#292621]"
                }`}
              >
                Match JD
              </button>
              <button
                type="button"
                onClick={() => navigateTo("profile")}
                className={`rounded-[3px] px-3 py-1.5 text-[13px] font-medium transition-colors duration-150 ${
                  activeTab === "profile"
                    ? "bg-[#201F1D] text-[#ECE9E0] dark:bg-[#DBD1C0] dark:text-[#201F1D]"
                    : "text-[#454036] hover:bg-[#DBD1C0] dark:text-[#DBD1C0] dark:hover:bg-[#292621]"
                }`}
              >
                Profile &amp; Sources
              </button>
              <button
                type="button"
                onClick={() => navigateTo("history")}
                className={`inline-flex items-center gap-1.5 rounded-[3px] px-3 py-1.5 text-[13px] font-medium transition-colors duration-150 ${
                  activeTab === "history"
                    ? "bg-[#201F1D] text-[#ECE9E0] dark:bg-[#DBD1C0] dark:text-[#201F1D]"
                    : "text-[#454036] hover:bg-[#DBD1C0] dark:text-[#DBD1C0] dark:hover:bg-[#292621]"
                }`}
              >
                <span>History</span>
                <span className="font-mono text-[11px] tabular-nums opacity-80">
                  ({history.length})
                </span>
              </button>
            </nav>
          </div>

          <div className="flex items-center gap-2.5">
            {historySummary && (
              <div className="hidden items-center gap-2.5 rounded-[3px] border border-[#CFC6B4] bg-[#F5F2EB] px-3 py-1 text-[12px] tabular-nums dark:border-[#35312A] dark:bg-[#1D1C19] xl:flex">
                <span>
                  Avg:{" "}
                  <strong className="text-[#201F1D] dark:text-[#ECE9E0]">
                    {historySummary.avgScore}%
                  </strong>
                </span>
                <span className="text-[#9F9F9C]">/</span>
                <span>
                  Apply:{" "}
                  <strong className="text-[#15472B] dark:text-[#A6D9BA]">
                    {historySummary.applyCount}/{historySummary.total}
                  </strong>
                </span>
                <span className="text-[#9F9F9C]">/</span>
                <span>
                  Top:{" "}
                  <strong className="font-mono text-[#201F1D] dark:text-[#ECE9E0]">
                    {historySummary.bestJobId}
                  </strong>{" "}
                  ({historySummary.bestScore}%)
                </span>
              </div>
            )}

            {/* Candidate Switcher */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  void refreshCandidatesList();
                  setCandidateMenuOpen((v) => !v);
                }}
                aria-expanded={candidateMenuOpen}
                aria-haspopup="menu"
                className="flex items-center gap-2 rounded-[3px] border border-[#CFC6B4] bg-[#F5F2EB] px-2.5 py-1 text-[12px] transition-colors duration-150 hover:bg-[#DBD1C0] dark:border-[#35312A] dark:bg-[#1D1C19] dark:hover:bg-[#292621]"
              >
                <span className="flex size-6 items-center justify-center rounded-[3px] bg-[#201F1D] font-mono text-[10px] font-bold text-[#ECE9E0] dark:bg-[#DBD1C0] dark:text-[#201F1D]">
                  {initials}
                </span>
                <span className="hidden max-w-44 truncate font-mono text-[12px] text-[#201F1D] sm:inline dark:text-[#ECE9E0]">
                  {candidateEmail}
                </span>
                <span className="text-[10px] text-[#625F59]">▾</span>
              </button>

              {candidateMenuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 mt-1.5 w-72 overflow-hidden rounded-[3px] border border-[#35312A] bg-[#0F0F10] p-2 text-[#ECE9E0]"
                >
                  <div className="px-2.5 py-1.5 text-[11px] font-semibold uppercase text-[#9F9F9C]">
                    Candidate Workspace
                  </div>

                  <div className="max-h-56 space-y-1 overflow-y-auto">
                    {knownCandidates.map((cand) => {
                      const active = cand.email === candidateEmail;
                      return (
                        <button
                          key={cand.email}
                          role="menuitem"
                          type="button"
                          onClick={() => {
                            setCandidateMenuOpen(false);
                            void loadIsolatedCandidateSession(cand.email);
                          }}
                          className={`flex w-full items-center justify-between rounded-[3px] px-2.5 py-2 text-left text-[12px] transition-colors duration-150 ${
                            active
                              ? "bg-[#DBD1C0] text-[#201F1D]"
                              : "text-[#ECE9E0] hover:bg-[#292621]"
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="truncate font-medium">
                              {cand.label}
                            </div>
                            <div className="truncate font-mono text-[11px] opacity-80">
                              {cand.email}
                            </div>
                          </div>
                          {active && <span className="ml-2 font-bold">✓</span>}
                        </button>
                      );
                    })}
                  </div>

                  <div className="mt-2 border-t border-[#35312A] pt-2">
                    <button
                      role="menuitem"
                      type="button"
                      onClick={handleStartNewCandidate}
                      className="w-full rounded-[3px] bg-[#292621] px-3 py-2 text-left text-[12px] font-medium text-[#ECE9E0] transition-colors duration-150 hover:bg-[#3B3833]"
                    >
                      + Switch / New Candidate Email
                    </button>
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setResetDialogOpen(true)}
              className="rounded-[3px] border border-[#8C2D19]/30 bg-transparent px-3 py-1.5 text-[12px] font-medium text-[#8C2D19] transition-colors duration-150 hover:bg-[#F4E1DC] dark:text-[#E8A99B] dark:hover:bg-[#331B16]"
            >
              Reset
            </button>

            <ThemeToggle />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-8">
        {activeTab === "matcher" && (
          <div className="space-y-6">
            {/* Single Toggle Input Workbench */}
            <section className="rounded-[15px] border border-[#CFC6B4] bg-[#F5F2EB] p-6 dark:border-[#35312A] dark:bg-[#1D1C19]">
              <form onSubmit={handleRunMatch} className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div
                    role="tablist"
                    aria-label="Job description input method"
                    className="inline-flex rounded-[3px] border border-[#CFC6B4] bg-[#ECE9E0] p-1 dark:border-[#35312A] dark:bg-[#151412]"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={jdInputMode === "url"}
                      disabled={isRunningPipeline}
                      onClick={() => {
                        setJdInputMode("url");
                        setUrlHandoffNote(null);
                        setMatchError(null);
                      }}
                      className={`rounded-[3px] px-3.5 py-1.5 text-[13px] font-medium transition-colors duration-150 ${
                        jdInputMode === "url"
                          ? "bg-[#201F1D] text-[#ECE9E0] dark:bg-[#DBD1C0] dark:text-[#201F1D]"
                          : "text-[#454036] hover:bg-[#DBD1C0] dark:text-[#DBD1C0] dark:hover:bg-[#292621]"
                      }`}
                    >
                      Job Post URL
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={jdInputMode === "text"}
                      disabled={isRunningPipeline}
                      onClick={() => {
                        setJdInputMode("text");
                        setFetchedJdInfo(null);
                        setShowFetchedPreview(false);
                        setMatchError(null);
                      }}
                      className={`rounded-[3px] px-3.5 py-1.5 text-[13px] font-medium transition-colors duration-150 ${
                        jdInputMode === "text"
                          ? "bg-[#201F1D] text-[#ECE9E0] dark:bg-[#DBD1C0] dark:text-[#201F1D]"
                          : "text-[#454036] hover:bg-[#DBD1C0] dark:text-[#DBD1C0] dark:hover:bg-[#292621]"
                      }`}
                    >
                      Paste Job Description
                    </button>
                  </div>

                  <div className="flex items-center gap-2">
                    <label
                      htmlFor="job-id-input"
                      className="text-[12px] font-medium text-[#625F59] dark:text-[#9F9F9C]"
                    >
                      Job ID
                    </label>
                    <input
                      id="job-id-input"
                      type="text"
                      placeholder="Optional (e.g. REQ-4821)"
                      value={jobIdInput}
                      onChange={(e) => setJobIdInput(e.target.value)}
                      disabled={isRunningPipeline}
                      className="w-44 rounded-[3px] border border-[#CFC6B4] bg-[#ECE9E0] px-2.5 py-1.5 font-mono text-[12px] text-[#201F1D] placeholder:text-[#625F59] disabled:cursor-not-allowed disabled:opacity-50 dark:border-[#35312A] dark:bg-[#151412] dark:text-[#ECE9E0]"
                    />
                  </div>
                </div>

                {urlHandoffNote && jdInputMode === "text" && (
                  <div
                    role="status"
                    className="rounded-[3px] border border-[#855812]/40 bg-[#F5EBD6] px-3.5 py-2.5 text-[13px] text-[#5C3B09] dark:bg-[#332714] dark:text-[#E8C78E]"
                  >
                    {urlHandoffNote}
                  </div>
                )}

                {jdInputMode === "url" ? (
                  <div className="flex flex-col gap-2.5 sm:flex-row">
                    <label htmlFor="jd-url-input" className="sr-only">
                      Job Post URL
                    </label>
                    <input
                      id="jd-url-input"
                      type="url"
                      required
                      placeholder="https://jobs.lever.co/... or https://boards.greenhouse.io/..."
                      value={jdUrlInput}
                      onChange={(e) => setJdUrlInput(e.target.value)}
                      disabled={isRunningPipeline}
                      className="flex-1 rounded-[3px] border border-[#CFC6B4] bg-[#ECE9E0] px-4 py-2.5 text-[14px] text-[#201F1D] placeholder:text-[#625F59] disabled:cursor-not-allowed disabled:opacity-50 dark:border-[#35312A] dark:bg-[#151412] dark:text-[#ECE9E0]"
                    />
                    <button
                      type="submit"
                      disabled={isRunningPipeline || !jdUrlInput.trim()}
                      className="shrink-0 rounded-[3px] bg-[#201F1D] px-6 py-2.5 text-[14px] font-medium text-[#ECE9E0] transition-colors duration-150 hover:bg-[#3B3833] disabled:cursor-not-allowed disabled:opacity-50 dark:bg-[#DBD1C0] dark:text-[#201F1D] dark:hover:bg-[#ECE9E0]"
                    >
                      {pipelinePhase === "fetching"
                        ? "Fetching JD..."
                        : pipelinePhase === "retrieving"
                          ? "Retrieving Evidence..."
                          : pipelinePhase === "matching"
                            ? "Matching Profile..."
                            : "Fetch & Match Job"}
                    </button>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <label htmlFor="jd-text-input" className="sr-only">
                      Paste Job Description
                    </label>
                    <textarea
                      id="jd-text-input"
                      rows={5}
                      required
                      placeholder="Paste the full Job Description here (title, requirements, skills, experience, location)..."
                      value={jdText}
                      onChange={(e) => setJdText(e.target.value)}
                      disabled={isRunningPipeline}
                      className="w-full rounded-[3px] border border-[#CFC6B4] bg-[#ECE9E0] p-3.5 text-[14px] leading-relaxed text-[#201F1D] placeholder:text-[#625F59] disabled:cursor-not-allowed disabled:opacity-50 dark:border-[#35312A] dark:bg-[#151412] dark:text-[#ECE9E0]"
                    />
                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={isRunningPipeline || !jdText.trim()}
                        className="rounded-[3px] bg-[#201F1D] px-6 py-2.5 text-[14px] font-medium text-[#ECE9E0] transition-colors duration-150 hover:bg-[#3B3833] disabled:cursor-not-allowed disabled:opacity-50 dark:bg-[#DBD1C0] dark:text-[#201F1D] dark:hover:bg-[#ECE9E0]"
                      >
                        {pipelinePhase === "retrieving"
                          ? "Retrieving Evidence..."
                          : pipelinePhase === "matching"
                            ? "Matching Profile..."
                            : "Match Job Description"}
                      </button>
                    </div>
                  </div>
                )}

                {matchError && (
                  <div
                    role="alert"
                    className="rounded-[3px] border border-[#8C2D19]/40 bg-[#F4E1DC] px-3.5 py-2.5 text-[13px] text-[#661E0F] dark:bg-[#331B16] dark:text-[#E8A99B]"
                  >
                    {matchError}
                  </div>
                )}
              </form>

              {fetchedJdInfo && (
                <div className="mt-4 rounded-[3px] border border-[#CFC6B4] bg-[#ECE9E0] px-4 py-3 dark:border-[#35312A] dark:bg-[#151412]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-[13px]">
                      <span className="rounded-[3px] border border-[#1D5E3A]/40 bg-[#E3EFE7] px-1.5 py-0.5 text-[11px] font-semibold text-[#15472B] dark:bg-[#1A3024] dark:text-[#A6D9BA]">
                        Fetched
                      </span>
                      <span className="font-medium text-[#201F1D] dark:text-[#ECE9E0]">
                        {fetchedJdInfo.title}
                      </span>
                      <a
                        href={fetchedJdInfo.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="max-w-xs truncate text-[#454036] underline underline-offset-4 hover:text-[#201F1D] dark:text-[#DBD1C0]"
                      >
                        {fetchedJdInfo.url}
                      </a>
                    </div>

                    <div className="flex items-center gap-3">
                      <span className="font-mono text-[11px] tabular-nums text-[#625F59] dark:text-[#9F9F9C]">
                        {fetchedJdInfo.text.length.toLocaleString()} chars
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowFetchedPreview((v) => !v)}
                        className="text-[12px] font-medium text-[#201F1D] underline underline-offset-4 dark:text-[#ECE9E0]"
                      >
                        {showFetchedPreview ? "Hide JD" : "Preview JD"}
                      </button>
                    </div>
                  </div>

                  {showFetchedPreview && (
                    <pre className="mt-3 max-h-56 w-full overflow-auto whitespace-pre-wrap rounded-[3px] border border-[#CFC6B4] bg-[#F5F2EB] p-3.5 font-sans text-[13px] leading-relaxed text-[#454036] dark:border-[#35312A] dark:bg-[#1D1C19] dark:text-[#DBD1C0]">
                      {fetchedJdInfo.text}
                    </pre>
                  )}
                </div>
              )}
            </section>

            {isRunningPipeline ? (
              <MatchSkeleton
                phaseLabel={
                  pipelinePhaseLabel || "Evaluating JD against your profile..."
                }
              />
            ) : (
              activeMatch && (
                <MatchResults
                  result={activeMatch}
                  onStatusChange={(id, status) =>
                    void handleStatusChange(id, status)
                  }
                />
              )
            )}
          </div>
        )}

        {activeTab === "profile" && (
          <ProfileSourcesView
            key={candidateEmail}
            candidateEmail={candidateEmail}
            profileData={profileData}
            profileYaml={profileYaml}
            portfolioInfo={portfolioInfo}
            isProcessingResume={isProcessingResume}
            isIngestingPortfolio={isIngestingPortfolio}
            ingestQueueBusy={ingestQueueBusy}
            resumeError={resumeError}
            portfolioError={portfolioError}
            statusBanner={statusBanner}
            onUploadResume={(file) => void handleResumeUpload(file)}
            onConnectPortfolio={(url, refresh) =>
              void handleConnectPortfolio(url, refresh)
            }
            onIndexSpecificPage={handleIndexSpecificPage}
            onSavePreferences={handleSavePreferences}
            onGoToMatcher={() => navigateTo("matcher")}
          />
        )}

        {activeTab === "history" && (
          <HistoryView
            candidateEmail={candidateEmail}
            history={history}
            activeMatchId={activeMatch?.matchId ?? null}
            onOpenMatch={handleOpenHistoryMatch}
            onStatusChange={(id, status) => void handleStatusChange(id, status)}
            onDeleteMatch={(item) => void handleDeleteHistoryItem(item)}
            onGoToMatcher={() => navigateTo("matcher")}
          />
        )}
      </main>
    </div>
  );
}
