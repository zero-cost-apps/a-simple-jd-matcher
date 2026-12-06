import { Embeddings, type EmbeddingsParams } from "@langchain/core/embeddings";
import {
  getCloudflareEmbeddingConfig,
  getEmbeddingProvider,
  getOllamaConfig,
  type EmbeddingProvider,
} from "@/lib/config";

export const EXPECTED_EMBEDDING_DIMENSION = 768;
const EMBED_BATCH_SIZE = 16;
const EMBED_TIMEOUT_MS = 30_000;

interface OllamaEmbedResponse {
  embeddings?: unknown;
  error?: string;
}

interface CloudflareEmbedResponse {
  success?: boolean;
  errors?: Array<{ code?: number; message?: string }>;
  result?: {
    data?: unknown;
    shape?: unknown;
  };
}

function validateEmbeddingBatch(
  rawVectors: unknown,
  expectedCount: number,
  providerLabel: string,
  model: string
): number[][] {
  if (!Array.isArray(rawVectors)) {
    throw new Error(
      `${providerLabel} embedding response did not include a vector array.`
    );
  }

  if (rawVectors.length !== expectedCount) {
    throw new Error(
      `${providerLabel} returned ${rawVectors.length} embeddings for ${expectedCount} input(s).`
    );
  }

  const validated: number[][] = [];
  for (const vec of rawVectors) {
    if (
      !Array.isArray(vec) ||
      vec.length !== EXPECTED_EMBEDDING_DIMENSION ||
      vec.some((n) => typeof n !== "number" || !Number.isFinite(n))
    ) {
      const actualDim = Array.isArray(vec) ? vec.length : "non-array";
      throw new Error(
        `Embedding dimension mismatch: expected ${EXPECTED_EMBEDDING_DIMENSION} for model "${model}", received ${actualDim}.`
      );
    }
    validated.push(vec);
  }

  return validated;
}

abstract class BatchedEmbeddingsClient extends Embeddings {
  protected abstract readonly provider: EmbeddingProvider;
  protected abstract readonly model: string;

  protected abstract requestEmbeddings(inputs: string[]): Promise<number[][]>;

  async embedDocuments(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];

    const startedAt = Date.now();
    const totalBatches = Math.ceil(texts.length / EMBED_BATCH_SIZE);
    const allEmbeddings: number[][] = [];
    for (let i = 0; i < texts.length; i += EMBED_BATCH_SIZE) {
      const batch = texts.slice(i, i + EMBED_BATCH_SIZE);
      const batchVectors = await this.requestEmbeddings(batch);
      allEmbeddings.push(...batchVectors);
    }
    console.info("[embeddings] Embedded document chunks", {
      provider: this.provider,
      model: this.model,
      count: texts.length,
      batches: totalBatches,
      dimension: EXPECTED_EMBEDDING_DIMENSION,
      durationMs: Date.now() - startedAt,
    });
    return allEmbeddings;
  }

  async embedQuery(text: string): Promise<number[]> {
    const vectors = await this.requestEmbeddings([text]);
    if (vectors.length !== 1) {
      throw new Error(
        `${this.provider} returned an unexpected number of query embeddings.`
      );
    }
    return vectors[0];
  }
}

/**
 * Local-only embedding client backed by Ollama (http://localhost:11434).
 */
export class OllamaEmbeddingsClient extends BatchedEmbeddingsClient {
  protected readonly provider = "ollama" as const;
  protected readonly model: string;
  private readonly baseUrl: string;

  constructor(params: EmbeddingsParams = {}) {
    super(params);
    const cfg = getOllamaConfig();
    this.baseUrl = cfg.baseUrl;
    this.model = cfg.embedModel;
  }

  protected async requestEmbeddings(inputs: string[]): Promise<number[][]> {
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}/api/embed`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(EMBED_TIMEOUT_MS),
        body: JSON.stringify({
          model: this.model,
          input: inputs,
        }),
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new Error(
        `Could not connect to Ollama at ${this.baseUrl} (${detail}). Ensure Ollama is running locally with model "${this.model}".`
      );
    }

    const payload = (await response.json().catch(() => null)) as OllamaEmbedResponse | null;
    if (!response.ok) {
      throw new Error(
        `Ollama embedding request failed (${response.status}): ${payload?.error ?? response.statusText}`
      );
    }

    return validateEmbeddingBatch(
      payload?.embeddings,
      inputs.length,
      "Ollama",
      this.model
    );
  }
}

/**
 * Hosted embedding client backed by Cloudflare Workers AI REST API
 * (default: @cf/baai/bge-base-en-v1.5, 768 dimensions).
 */
export class CloudflareEmbeddingsClient extends BatchedEmbeddingsClient {
  protected readonly provider = "cloudflare" as const;
  protected readonly model: string;
  private readonly accountId: string;
  private readonly apiToken: string;

  constructor(params: EmbeddingsParams = {}) {
    super(params);
    const cfg = getCloudflareEmbeddingConfig();
    this.accountId = cfg.accountId;
    this.apiToken = cfg.apiToken;
    this.model = cfg.model;
  }

  protected async requestEmbeddings(inputs: string[]): Promise<number[][]> {
    const endpoint = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(this.accountId)}/ai/run/${this.model}`;

    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.apiToken}`,
          "Content-Type": "application/json",
        },
        signal: AbortSignal.timeout(EMBED_TIMEOUT_MS),
        body: JSON.stringify({ text: inputs }),
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new Error(`Could not connect to Cloudflare Workers AI (${detail}).`);
    }

    const payload = (await response.json().catch(() => null)) as CloudflareEmbedResponse | null;
    if (!response.ok || payload?.success === false) {
      const cfError = payload?.errors?.[0]?.message;
      throw new Error(
        `Cloudflare Workers AI embedding request failed (${response.status}): ${cfError ?? response.statusText}`
      );
    }

    return validateEmbeddingBatch(
      payload?.result?.data,
      inputs.length,
      "Cloudflare Workers AI",
      this.model
    );
  }
}

export function createEmbeddingsClient(): Embeddings {
  const provider = getEmbeddingProvider();
  if (provider === "cloudflare") {
    return new CloudflareEmbeddingsClient();
  }
  return new OllamaEmbeddingsClient();
}
