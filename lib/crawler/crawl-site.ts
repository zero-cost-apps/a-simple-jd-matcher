import dns from "node:dns/promises";
import net from "node:net";
import * as cheerio from "cheerio";
import { getMaxCrawlPages } from "@/lib/config";
import {
  extractResponseContent,
  isPlainTextOrMarkdown,
  isSupportedCrawlUrl,
  normalizePageUrl,
  type ExtractedPage,
} from "@/lib/crawler/extract-content";

const USER_AGENT = "PortfolioAIChatbotCrawler/1.0 (+local-rag-mvp)";
const REQUEST_TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 5;
const MAX_HTML_BYTES = 2 * 1024 * 1024; // 2 MB
const MAX_META_BYTES = 512 * 1024; // 512 KB for robots.txt / sitemap.xml
const CRAWL_DELAY_MS = 150;

export interface CrawlFailure {
  url: string;
  reason: string;
}

export interface CrawlResult {
  submittedUrl: string;
  normalizedSeedUrl: string;
  normalizedHost: string;
  pagesDiscovered: number;
  pagesCrawled: number;
  pages: ExtractedPage[];
  failures: CrawlFailure[];
}

interface RobotsRules {
  allow: string[];
  disallow: string[];
}

function isBlockedIPv4(ip: string): boolean {
  const parts = ip.split(".").map((part) => Number.parseInt(part, 10));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b, c] = parts;

  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local / metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 (TEST-NET-1)
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 (TEST-NET-2)
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 (TEST-NET-3)
  if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved + 255.255.255.255

  return false;
}

function expandIPv6(ip: string): number[] | null {
  const zoneIdx = ip.indexOf("%");
  const clean = zoneIdx >= 0 ? ip.slice(0, zoneIdx) : ip;
  const halves = clean.split("::");
  if (halves.length > 2) return null;

  const parsePart = (part: string): number[] | null => {
    if (!part) return [];
    const tokens = part.split(":");
    const groups: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i];
      if (token.includes(".")) {
        if (i !== tokens.length - 1) return null;
        const v4 = token.split(".").map((p) => Number.parseInt(p, 10));
        if (v4.length !== 4 || v4.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
          return null;
        }
        groups.push((v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]);
      } else {
        if (!/^[0-9a-fA-F]{1,4}$/.test(token)) return null;
        groups.push(Number.parseInt(token, 16));
      }
    }
    return groups;
  };

  const left = parsePart(halves[0]);
  if (!left) return null;

  if (halves.length === 1) {
    return left.length === 8 ? left : null;
  }

  const right = parsePart(halves[1]);
  if (!right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;

  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

function isBlockedIPv6(ip: string): boolean {
  const groups = expandIPv6(ip);
  if (!groups) return true;

  const isUnspecified = groups.every((g) => g === 0);
  if (isUnspecified) return true;

  const isLoopback = groups.slice(0, 7).every((g) => g === 0) && groups[7] === 1;
  if (isLoopback) return true;

  // ::ffff:0:0/96 IPv4-mapped IPv6
  if (
    groups.slice(0, 5).every((g) => g === 0) &&
    groups[5] === 0xffff
  ) {
    const v4 = [
      (groups[6] >> 8) & 0xff,
      groups[6] & 0xff,
      (groups[7] >> 8) & 0xff,
      groups[7] & 0xff,
    ].join(".");
    return isBlockedIPv4(v4);
  }

  // 64:ff9b::/96 or 64:ff9b:1::/48 (NAT64)
  if (groups[0] === 0x0064 && groups[1] === 0xff9b) return true;

  // 100::/64 (discard)
  if (groups[0] === 0x0100 && groups[1] === 0 && groups[2] === 0 && groups[3] === 0) {
    return true;
  }

  // 2001:db8::/32 (documentation)
  if (groups[0] === 0x2001 && groups[1] === 0x0db8) return true;

  // fc00::/7 (unique local address)
  if ((groups[0] & 0xfe00) === 0xfc00) return true;

  // fe80::/10 (link-local)
  if ((groups[0] & 0xffc0) === 0xfe80) return true;

  // ff00::/8 (multicast)
  if ((groups[0] & 0xff00) === 0xff00) return true;

  return false;
}

function isBlockedIp(ip: string): boolean {
  const kind = net.isIP(ip);
  if (kind === 4) return isBlockedIPv4(ip);
  if (kind === 6) return isBlockedIPv6(ip);
  return true;
}

function isBlockedHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/\.$/, "");
  if (
    lower === "localhost" ||
    lower.endsWith(".localhost") ||
    lower.endsWith(".local") ||
    lower.endsWith(".internal") ||
    lower.endsWith(".localdomain")
  ) {
    return true;
  }
  return false;
}

export async function assertPublicUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("Invalid URL format.");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Only http and https URLs are supported.");
  }

  if (parsed.username || parsed.password) {
    throw new Error("URLs with embedded credentials are not allowed.");
  }

  const hostname = parsed.hostname.replace(/^\[|\]$/g, "");
  if (!hostname || isBlockedHostname(hostname)) {
    throw new Error("Local or internal hostnames are not allowed.");
  }

  if (net.isIP(hostname) !== 0) {
    if (isBlockedIp(hostname)) {
      throw new Error("Private, loopback, link-local, or reserved IP addresses are not allowed.");
    }
    return parsed;
  }

  let records: Array<{ address: string; family: number }>;
  try {
    records = await dns.lookup(hostname, { all: true, verbatim: true });
  } catch {
    throw new Error(`Could not resolve hostname: ${hostname}`);
  }

  if (!records.length) {
    throw new Error(`No DNS records found for hostname: ${hostname}`);
  }

  for (const record of records) {
    if (isBlockedIp(record.address)) {
      throw new Error(
        `Blocked resolved IP address for ${hostname}: private or reserved network ranges are not allowed.`
      );
    }
  }

  return parsed;
}

function isSameDomainOrWwwAlias(a: string, b: string): boolean {
  if (a === b) return true;
  const stripWww = (host: string) => host.replace(/^www\./i, "");
  return stripWww(a) === stripWww(b);
}

async function readBodyWithLimit(response: Response, maxBytes: number): Promise<string> {
  const contentLength = response.headers.get("content-length");
  if (contentLength) {
    const parsed = Number.parseInt(contentLength, 10);
    if (Number.isFinite(parsed) && parsed > maxBytes) {
      throw new Error(`Response exceeded maximum allowed size (${maxBytes} bytes).`);
    }
  }

  if (!response.body) {
    return "";
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    totalBytes += value.byteLength;
    if (totalBytes > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new Error(`Response exceeded maximum allowed size (${maxBytes} bytes).`);
    }
    chunks.push(value);
  }

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return new TextDecoder("utf-8", { fatal: false }).decode(merged);
}

async function safeFetchText(
  initialUrl: string,
  options: {
    allowedHost?: string;
    allowWwwRedirect?: boolean;
    maxBytes: number;
    acceptHeader: string;
  }
): Promise<{ finalUrl: string; contentType: string; status: number; text: string }> {
  let currentUrl = initialUrl;

  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
    const parsed = await assertPublicUrl(currentUrl);

    if (options.allowedHost) {
      const sameHost = options.allowWwwRedirect
        ? isSameDomainOrWwwAlias(parsed.host, options.allowedHost)
        : parsed.host === options.allowedHost;
      if (!sameHost) {
        throw new Error(`Blocked cross-host redirect to ${parsed.host}.`);
      }
    }

    const response = await fetch(parsed.toString(), {
      method: "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      headers: {
        "User-Agent": USER_AGENT,
        Accept: options.acceptHeader,
      },
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) {
        throw new Error(`Redirect (${response.status}) missing Location header.`);
      }
      const nextUrl = normalizePageUrl(location, parsed.toString());
      if (!nextUrl) {
        throw new Error("Redirect target is not a valid http(s) URL.");
      }
      currentUrl = nextUrl;
      continue;
    }

    const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
    const text = await readBodyWithLimit(response, options.maxBytes);
    return {
      finalUrl: parsed.toString(),
      contentType,
      status: response.status,
      text,
    };
  }

  throw new Error(`Exceeded maximum redirects (${MAX_REDIRECTS}).`);
}

function parseRobotsTxt(raw: string): RobotsRules {
  const allow: string[] = [];
  const disallow: string[] = [];
  let activeForWildcard = false;
  let seenDirectiveForBlock = false;

  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) {
      activeForWildcard = false;
      seenDirectiveForBlock = false;
      continue;
    }

    const colonIdx = line.indexOf(":");
    if (colonIdx === -1) continue;
    const key = line.slice(0, colonIdx).trim().toLowerCase();
    const value = line.slice(colonIdx + 1).trim();

    if (key === "user-agent") {
      if (seenDirectiveForBlock) {
        activeForWildcard = false;
        seenDirectiveForBlock = false;
      }
      if (value === "*") {
        activeForWildcard = true;
      }
      continue;
    }

    if (!activeForWildcard) continue;
    seenDirectiveForBlock = true;

    if (key === "disallow" && value) {
      disallow.push(value);
    } else if (key === "allow" && value) {
      allow.push(value);
    }
  }

  return { allow, disallow };
}

function isPathAllowedByRobots(pathname: string, rules: RobotsRules): boolean {
  let bestAllowLen = -1;
  let bestDisallowLen = -1;

  for (const pattern of rules.allow) {
    if (pathname.startsWith(pattern) && pattern.length > bestAllowLen) {
      bestAllowLen = pattern.length;
    }
  }
  for (const pattern of rules.disallow) {
    if (pathname.startsWith(pattern) && pattern.length > bestDisallowLen) {
      bestDisallowLen = pattern.length;
    }
  }

  if (bestDisallowLen === -1) return true;
  return bestAllowLen >= bestDisallowLen;
}

async function fetchRobotsRules(origin: string, host: string): Promise<RobotsRules> {
  try {
    const res = await safeFetchText(`${origin}/robots.txt`, {
      allowedHost: host,
      maxBytes: MAX_META_BYTES,
      acceptHeader: "text/plain,*/*;q=0.8",
    });
    if (res.status >= 200 && res.status < 300) {
      return parseRobotsTxt(res.text);
    }
  } catch {
    // Missing or unreachable robots.txt does not block crawling
  }
  return { allow: [], disallow: [] };
}

async function fetchSitemapUrls(
  origin: string,
  host: string,
  robots: RobotsRules
): Promise<string[]> {
  if (!isPathAllowedByRobots("/sitemap.xml", robots)) {
    return [];
  }
  try {
    const res = await safeFetchText(`${origin}/sitemap.xml`, {
      allowedHost: host,
      maxBytes: MAX_META_BYTES,
      acceptHeader: "application/xml,text/xml,*/*;q=0.8",
    });
    if (res.status < 200 || res.status >= 300) {
      return [];
    }
    const $ = cheerio.load(res.text, { xml: true });
    const urls: string[] = [];
    $("url > loc").each((_, el) => {
      const normalized = normalizePageUrl($(el).text().trim());
      if (!normalized) return;
      try {
        if (new URL(normalized).host === host && isSupportedCrawlUrl(normalized)) {
          urls.push(normalized);
        }
      } catch {
        // Ignore invalid loc
      }
    });
    return urls;
  } catch {
    return [];
  }
}

function isSupportedContentType(contentType: string, url: string): boolean {
  if (
    contentType.includes("text/html") ||
    contentType.includes("application/xhtml+xml") ||
    contentType.includes("text/plain") ||
    contentType.includes("text/markdown") ||
    contentType.includes("text/x-markdown")
  ) {
    return true;
  }
  // Some static CDNs serve .md / .txt without a text/* content-type
  if (!contentType || contentType.includes("application/octet-stream")) {
    return isPlainTextOrMarkdown(contentType, url);
  }
  return false;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function crawlPortfolioSite(submittedUrl: string): Promise<CrawlResult> {
  const trimmed = submittedUrl.trim();
  const normalizedInput = normalizePageUrl(trimmed);
  if (!normalizedInput) {
    throw new Error("Please enter a valid http:// or https:// portfolio URL.");
  }

  const maxPages = getMaxCrawlPages();
  console.info("[crawler] Starting crawl", { url: normalizedInput, maxPages });
  const initialParsed = await assertPublicUrl(normalizedInput);

  // Fetch seed page first (allowing www/apex redirect on the initial URL)
  const seedResponse = await safeFetchText(initialParsed.toString(), {
    allowedHost: initialParsed.host,
    allowWwwRedirect: true,
    maxBytes: MAX_HTML_BYTES,
    acceptHeader: "text/html,application/xhtml+xml,text/markdown,text/plain;q=0.9,*/*;q=0.8",
  });

  if (seedResponse.status >= 400) {
    throw new Error(`Portfolio URL returned HTTP ${seedResponse.status}.`);
  }
  if (!isSupportedContentType(seedResponse.contentType, seedResponse.finalUrl)) {
    throw new Error(
      `Unsupported content type (${seedResponse.contentType || "unknown"}); expected HTML, Markdown, or plain text.`
    );
  }

  const finalSeedUrl = normalizePageUrl(seedResponse.finalUrl) ?? seedResponse.finalUrl;
  const seedParsed = new URL(finalSeedUrl);
  const allowedHost = seedParsed.host;
  const origin = seedParsed.origin;

  const robots = await fetchRobotsRules(origin, allowedHost);
  if (!isPathAllowedByRobots(seedParsed.pathname, robots)) {
    throw new Error("Crawling this URL is disallowed by the site's robots.txt.");
  }

  const seedPage = extractResponseContent(
    seedResponse.text,
    seedResponse.contentType,
    finalSeedUrl,
    allowedHost
  );

  const visited = new Set<string>([finalSeedUrl]);
  const queued = new Set<string>([finalSeedUrl]);
  const queue: string[] = [];

  const enqueue = (candidateUrl: string) => {
    const normalized = normalizePageUrl(candidateUrl);
    if (!normalized || queued.has(normalized)) return;
    try {
      const parsed = new URL(normalized);
      if (parsed.host !== allowedHost) return;
      if (!isSupportedCrawlUrl(normalized)) return;
      if (!isPathAllowedByRobots(parsed.pathname, robots)) return;
      queued.add(normalized);
      queue.push(normalized);
    } catch {
      // Ignore invalid URL
    }
  };

  // Prefer sitemap URLs first, then HTML links discovered on the seed page
  const sitemapUrls = await fetchSitemapUrls(origin, allowedHost, robots);
  for (const url of sitemapUrls) enqueue(url);
  for (const url of seedPage.discoveredLinks) enqueue(url);
  console.info("[crawler] Seed page parsed", {
    url: finalSeedUrl,
    textLength: seedPage.text.length,
    sitemapUrls: sitemapUrls.length,
    discoveredLinks: seedPage.discoveredLinks.length,
  });

  const pages: ExtractedPage[] = [];
  const failures: CrawlFailure[] = [];

  if (seedPage.text.length > 0) {
    pages.push(seedPage);
  } else {
    failures.push({ url: finalSeedUrl, reason: "No readable text found on page." });
  }

  while (queue.length > 0 && visited.size < maxPages) {
    const nextUrl = queue.shift()!;
    if (visited.has(nextUrl)) continue;
    visited.add(nextUrl);

    await delay(CRAWL_DELAY_MS);

    try {
      const res = await safeFetchText(nextUrl, {
        allowedHost,
        allowWwwRedirect: false,
        maxBytes: MAX_HTML_BYTES,
        acceptHeader: "text/html,application/xhtml+xml,text/markdown,text/plain;q=0.9,*/*;q=0.8",
      });

      if (res.status >= 400) {
        failures.push({ url: nextUrl, reason: `HTTP ${res.status}` });
        continue;
      }

      if (!isSupportedContentType(res.contentType, res.finalUrl)) {
        failures.push({
          url: nextUrl,
          reason: `Unsupported content type (${res.contentType || "unknown"})`,
        });
        continue;
      }

      const resolvedUrl = normalizePageUrl(res.finalUrl) ?? nextUrl;
      visited.add(resolvedUrl);

      const extracted = extractResponseContent(
        res.text,
        res.contentType,
        resolvedUrl,
        allowedHost
      );
      for (const link of extracted.discoveredLinks) {
        enqueue(link);
      }

      if (extracted.text.length > 0) {
        pages.push(extracted);
        console.info("[crawler] Crawled page", {
          url: resolvedUrl,
          textLength: extracted.text.length,
          discoveredLinks: extracted.discoveredLinks.length,
        });
      } else {
        failures.push({ url: resolvedUrl, reason: "No readable text found on page." });
        console.warn("[crawler] Empty page skipped", { url: resolvedUrl });
      }
    } catch (err) {
      const reason = err instanceof Error ? err.message : "Failed to fetch page";
      failures.push({
        url: nextUrl,
        reason,
      });
      console.warn("[crawler] Page failed", { url: nextUrl, reason });
    }
  }

  console.info("[crawler] Finished crawl", {
    host: allowedHost,
    pagesDiscovered: queued.size,
    pagesCrawled: visited.size,
    pagesSucceeded: pages.length,
    failures: failures.length,
  });

  return {
    submittedUrl: trimmed,
    normalizedSeedUrl: finalSeedUrl,
    normalizedHost: allowedHost,
    pagesDiscovered: queued.size,
    pagesCrawled: visited.size,
    pages,
    failures,
  };
}

export async function crawlSinglePage(
  rawPageUrl: string,
  expectedHost: string
): Promise<ExtractedPage> {
  const normalized = normalizePageUrl(rawPageUrl.trim());
  if (!normalized) {
    throw new Error("Please enter a valid http:// or https:// page URL.");
  }

  const parsed = await assertPublicUrl(normalized);
  if (!isSameDomainOrWwwAlias(parsed.host, expectedHost)) {
    throw new Error(
      `Page URL host (${parsed.host}) must match this portfolio's domain (${expectedHost}).`
    );
  }

  console.info("[crawler] Fetching single page", {
    url: parsed.toString(),
    expectedHost,
  });

  const res = await safeFetchText(parsed.toString(), {
    allowedHost: expectedHost,
    allowWwwRedirect: true,
    maxBytes: MAX_HTML_BYTES,
    acceptHeader:
      "text/html,application/xhtml+xml,text/markdown,text/plain;q=0.9,*/*;q=0.8",
  });

  if (res.status >= 400) {
    throw new Error(`Page URL returned HTTP ${res.status}.`);
  }

  if (!isSupportedContentType(res.contentType, res.finalUrl)) {
    throw new Error(
      `Unsupported content type (${res.contentType || "unknown"}); expected HTML, Markdown, or plain text.`
    );
  }

  const resolvedUrl = normalizePageUrl(res.finalUrl) ?? parsed.toString();
  const resolvedHost = new URL(resolvedUrl).host;
  const extracted = extractResponseContent(
    res.text,
    res.contentType,
    resolvedUrl,
    resolvedHost
  );

  if (extracted.text.length === 0) {
    throw new Error("No readable text found on that page.");
  }

  console.info("[crawler] Single page extracted", {
    url: resolvedUrl,
    textLength: extracted.text.length,
  });

  return extracted;
}

export async function crawlPublicJobPage(
  rawPageUrl: string
): Promise<ExtractedPage> {
  const normalized = normalizePageUrl(rawPageUrl.trim());
  if (!normalized) {
    throw new Error("Please enter a valid http:// or https:// job posting URL.");
  }

  const parsed = await assertPublicUrl(normalized);
  console.info("[crawler] Fetching JD URL", { url: parsed.toString() });

  const res = await safeFetchText(parsed.toString(), {
    maxBytes: MAX_HTML_BYTES,
    acceptHeader:
      "text/html,application/xhtml+xml,text/markdown,text/plain;q=0.9,*/*;q=0.8",
  });

  if (res.status >= 400) {
    throw new Error(`Job URL returned HTTP ${res.status}.`);
  }

  if (!isSupportedContentType(res.contentType, res.finalUrl)) {
    throw new Error(
      `Unsupported content type (${res.contentType || "unknown"}); expected HTML, Markdown, or plain text.`
    );
  }

  const resolvedUrl = normalizePageUrl(res.finalUrl) ?? parsed.toString();
  const resolvedHost = new URL(resolvedUrl).host;
  const extracted = extractResponseContent(
    res.text,
    res.contentType,
    resolvedUrl,
    resolvedHost
  );

  if (extracted.text.length === 0) {
    throw new Error(
      "Could not extract readable job description text from that URL. Some job boards require login or block bots — try pasting the JD text directly."
    );
  }

  return extracted;
}
