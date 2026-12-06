export type ChatProvider = "groq" | "huggingface";
export type EmbeddingProvider = "ollama" | "cloudflare";

const PLACEHOLDER_PATTERN = /your[_-]?project|your[_-]?key|placeholder|example/i;

function readEnv(name: string): string {
  return process.env[name]?.trim() ?? "";
}

function assertConfigured(name: string, value: string): string {
  if (!value || PLACEHOLDER_PATTERN.test(value)) {
    throw new Error(
      `Missing or placeholder environment variable ${name}. Please set a valid value in your server environment (.env or .env.local).`
    );
  }
  return value;
}

export function getSupabaseConfig(): { url: string; serviceRoleKey: string } {
  const url = assertConfigured(
    "NEXT_PUBLIC_SUPABASE_URL",
    readEnv("NEXT_PUBLIC_SUPABASE_URL")
  );
  const serviceRoleKey = assertConfigured(
    "SUPABASE_SERVICE_ROLE_KEY",
    readEnv("SUPABASE_SERVICE_ROLE_KEY")
  );

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("NEXT_PUBLIC_SUPABASE_URL must be a valid URL.");
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("NEXT_PUBLIC_SUPABASE_URL must use http or https.");
  }

  if (parsed.pathname !== "/" && parsed.pathname !== "") {
    throw new Error(
      `NEXT_PUBLIC_SUPABASE_URL must be the base project URL (e.g. ${parsed.origin}), without a path like "${parsed.pathname}".`
    );
  }

  return { url: parsed.origin, serviceRoleKey };
}

export function getEmbeddingProvider(): EmbeddingProvider {
  const raw = readEnv("EMBEDDING_PROVIDER").toLowerCase();
  if (raw === "ollama") {
    return "ollama";
  }
  if (raw === "cloudflare" || raw === "cf") {
    return "cloudflare";
  }
  if (raw) {
    throw new Error(
      `Unsupported EMBEDDING_PROVIDER "${raw}". Supported values are "ollama" and "cloudflare".`
    );
  }
  // Use Ollama on localhost by default, and Cloudflare on Vercel deployments.
  return process.env.VERCEL === "1" ? "cloudflare" : "ollama";
}

export function getOllamaConfig(): { baseUrl: string; embedModel: string } {
  const baseUrl = readEnv("OLLAMA_BASE_URL") || "http://localhost:11434";
  const embedModel = readEnv("OLLAMA_EMBED_MODEL") || "nomic-embed-text:latest";
  return {
    baseUrl: baseUrl.replace(/\/+$/, ""),
    embedModel,
  };
}

export function getCloudflareEmbeddingConfig(): {
  accountId: string;
  apiToken: string;
  model: string;
} {
  const accountId = assertConfigured(
    "CLOUDFLARE_ACCOUNT_ID",
    readEnv("CLOUDFLARE_ACCOUNT_ID")
  );
  const apiToken = assertConfigured(
    "CLOUDFLARE_API_TOKEN",
    readEnv("CLOUDFLARE_API_TOKEN")
  );
  const model =
    readEnv("CLOUDFLARE_EMBED_MODEL") || "@cf/baai/bge-base-en-v1.5";
  if (!/^@(?:cf|hf)\/[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(model)) {
    throw new Error(
      `Invalid CLOUDFLARE_EMBED_MODEL "${model}". Expected a Workers AI model ID like "@cf/baai/bge-base-en-v1.5".`
    );
  }
  return { accountId, apiToken, model };
}

export function getChatProvider(): ChatProvider {
  const raw = readEnv("CHAT_PROVIDER").toLowerCase();
  if (!raw || raw === "groq") {
    return "groq";
  }
  if (raw === "huggingface" || raw === "hf") {
    return "huggingface";
  }
  throw new Error(
    `Unsupported CHAT_PROVIDER "${raw}". Supported values are "groq" and "huggingface".`
  );
}

export function getGroqConfig(): { apiKey: string; model: string } {
  const apiKey = assertConfigured("GROQ_API_KEY", readEnv("GROQ_API_KEY"));
  const model = readEnv("GROQ_MODEL") || "llama-3.3-70b-versatile";
  return { apiKey, model };
}

export function getHuggingFaceConfig(): {
  apiKey: string;
  model: string;
  baseUrl: string;
} {
  const token =
    readEnv("HF_TOKEN") || readEnv("HUGGINGFACEHUB_API_TOKEN");
  const apiKey = assertConfigured("HF_TOKEN", token);
  const model = readEnv("HF_MODEL") || "meta-llama/Llama-3.1-8B-Instruct";
  const baseUrl = (
    readEnv("HF_BASE_URL") || "https://router.huggingface.co/v1"
  ).replace(/\/+$/, "");
  return { apiKey, model, baseUrl };
}

export function getMaxCrawlPages(): number {
  const raw = readEnv("MAX_CRAWL_PAGES");
  if (!raw) return 15;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return 15;
  return Math.min(parsed, 50);
}
