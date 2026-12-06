import * as cheerio from "cheerio";

export interface ExtractedPage {
  sourceUrl: string;
  canonicalUrl: string;
  title: string;
  text: string;
  discoveredLinks: string[];
}

const SKIP_EXTENSIONS = new Set([
  ".pdf",
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".avif",
  ".svg",
  ".ico",
  ".zip",
  ".tar",
  ".gz",
  ".mp4",
  ".webm",
  ".mp3",
  ".wav",
  ".css",
  ".js",
  ".mjs",
  ".json",
  ".xml",
  ".woff",
  ".woff2",
  ".ttf",
  ".eot",
]);

const NON_CONTENT_SELECTORS = [
  "script",
  "style",
  "noscript",
  "svg",
  "iframe",
  "template",
  "nav",
  "footer",
  "header",
  "aside",
  '[role="navigation"]',
  '[role="banner"]',
  '[role="contentinfo"]',
  '[aria-hidden="true"]',
  '[id*="cookie" i]',
  '[class*="cookie" i]',
  '[id*="consent" i]',
  '[class*="consent" i]',
].join(", ");

export function normalizePageUrl(rawUrl: string, baseUrl?: string): string | null {
  try {
    const parsed = baseUrl ? new URL(rawUrl, baseUrl) : new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    if (parsed.username || parsed.password) {
      return null;
    }
    parsed.hash = "";
    // Normalize trailing slash on non-root paths while preserving root "/"
    if (parsed.pathname.length > 1 && parsed.pathname.endsWith("/")) {
      parsed.pathname = parsed.pathname.slice(0, -1);
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function isSupportedCrawlUrl(urlString: string): boolean {
  try {
    const { pathname } = new URL(urlString);
    const lower = pathname.toLowerCase();
    const lastDot = lower.lastIndexOf(".");
    if (lastDot === -1) return true;
    const ext = lower.slice(lastDot);
    return !SKIP_EXTENSIONS.has(ext);
  } catch {
    return false;
  }
}

function cleanText(raw: string): string {
  return raw
    .replace(/\u00a0/g, " ")
    .replace(/[ \t\r\f\v]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function extractPageContent(
  html: string,
  pageUrl: string,
  allowedHost: string
): ExtractedPage {
  const $ = cheerio.load(html);

  const rawTitle =
    $("title").first().text() ||
    $('meta[property="og:title"]').attr("content") ||
    $("h1").first().text() ||
    "";
  const title = cleanText(rawTitle).slice(0, 200);

  let canonicalUrl = pageUrl;
  const canonicalHref = $('link[rel="canonical"]').attr("href");
  if (canonicalHref) {
    const normalizedCanonical = normalizePageUrl(canonicalHref, pageUrl);
    if (normalizedCanonical) {
      try {
        if (new URL(normalizedCanonical).host === allowedHost) {
          canonicalUrl = normalizedCanonical;
        }
      } catch {
        // Keep pageUrl fallback
      }
    }
  }

  // Collect same-host links before stripping nav/header/footer elements
  const linkSet = new Set<string>();
  $("a[href]").each((_, el) => {
    const href = $(el).attr("href")?.trim();
    if (!href) return;
    const normalized = normalizePageUrl(href, pageUrl);
    if (!normalized) return;
    try {
      const parsed = new URL(normalized);
      if (parsed.host === allowedHost && isSupportedCrawlUrl(normalized)) {
        linkSet.add(normalized);
      }
    } catch {
      // Ignore invalid link
    }
  });

  // Remove non-content elements
  $(NON_CONTENT_SELECTORS).remove();

  // Add newlines around block elements so adjacent headings/paragraphs don't merge
  $("h1, h2, h3, h4, h5, h6, p, li, section, article, div, tr, br").each(
    (_, el) => {
      $(el).append("\n");
    }
  );

  const mainCandidate = cleanText($("main, [role='main'], article").text());
  const bodyText = cleanText($("body").text());
  const text = mainCandidate.length >= 100 ? mainCandidate : bodyText;

  return {
    sourceUrl: pageUrl,
    canonicalUrl,
    title: title || allowedHost,
    text,
    discoveredLinks: Array.from(linkSet),
  };
}

export function extractPlainTextContent(
  rawText: string,
  pageUrl: string,
  allowedHost: string
): ExtractedPage {
  const text = cleanText(rawText);

  const headingMatch = rawText.match(/^#\s+(.+)$/m);
  let title = headingMatch ? cleanText(headingMatch[1]).slice(0, 200) : "";
  if (!title) {
    try {
      const seg = new URL(pageUrl).pathname.split("/").filter(Boolean).pop();
      title = seg ?? allowedHost;
    } catch {
      title = allowedHost;
    }
  }

  const linkSet = new Set<string>();
  const linkPattern = /\[[^\]]+\]\(([^)\s]+)\)|https?:\/\/[^\s)>"']+/g;
  for (const match of rawText.matchAll(linkPattern)) {
    const candidate = (match[1] ?? match[0]).trim();
    const normalized = normalizePageUrl(candidate, pageUrl);
    if (!normalized) continue;
    try {
      const parsed = new URL(normalized);
      if (parsed.host === allowedHost && isSupportedCrawlUrl(normalized)) {
        linkSet.add(normalized);
      }
    } catch {
      // Ignore invalid link
    }
  }

  return {
    sourceUrl: pageUrl,
    canonicalUrl: pageUrl,
    title: title || allowedHost,
    text,
    discoveredLinks: Array.from(linkSet),
  };
}

export function isPlainTextOrMarkdown(contentType: string, url: string): boolean {
  if (
    contentType.includes("text/plain") ||
    contentType.includes("text/markdown") ||
    contentType.includes("text/x-markdown")
  ) {
    return true;
  }
  try {
    const pathname = new URL(url).pathname.toLowerCase();
    return (
      pathname.endsWith(".txt") ||
      pathname.endsWith(".md") ||
      pathname.endsWith(".markdown")
    );
  } catch {
    return false;
  }
}

export function extractResponseContent(
  body: string,
  contentType: string,
  pageUrl: string,
  allowedHost: string
): ExtractedPage {
  if (isPlainTextOrMarkdown(contentType, pageUrl)) {
    return extractPlainTextContent(body, pageUrl, allowedHost);
  }
  return extractPageContent(body, pageUrl, allowedHost);
}
