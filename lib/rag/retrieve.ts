import { Document } from "@langchain/core/documents";
import {
  BaseRetriever,
  type BaseRetrieverInput,
} from "@langchain/core/retrievers";
import { createEmbeddingsClient } from "@/lib/ai/embeddings";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

interface MatchedPortfolioRow {
  chunk_text: string;
  source_url: string;
  page_title: string;
  similarity: number;
}

interface MatchedResumeRow {
  chunk_text: string;
  source_label: string;
  section_title: string;
  similarity: number;
}

export interface PortfolioRetrieverInput extends BaseRetrieverInput {
  portfolioId: string;
  k?: number;
}

export class PortfolioSupabaseRetriever extends BaseRetriever {
  lc_namespace = ["portfolio", "retrievers", "supabase"];

  private readonly portfolioId: string;
  private readonly k: number;

  constructor(fields: PortfolioRetrieverInput) {
    super(fields);
    this.portfolioId = fields.portfolioId;
    this.k = fields.k ?? 6;
  }

  async _getRelevantDocuments(query: string): Promise<Document[]> {
    const embeddings = createEmbeddingsClient();
    const supabase = getSupabaseAdmin();

    const queryEmbedding = await embeddings.embedQuery(query);
    const { data, error } = await supabase.rpc("match_portfolio_chunks", {
      p_portfolio_id: this.portfolioId,
      p_query_embedding: queryEmbedding,
      p_match_count: this.k,
    });

    if (error) {
      throw new Error(`Supabase portfolio vector search failed: ${error.message}`);
    }

    const rows = (data ?? []) as MatchedPortfolioRow[];
    return rows.map(
      (row) =>
        new Document({
          pageContent: row.chunk_text,
          metadata: {
            origin: "portfolio",
            source: row.source_url,
            title: row.page_title,
            similarity: row.similarity,
            portfolioId: this.portfolioId,
          },
        })
    );
  }
}

export interface ResumeRetrieverInput extends BaseRetrieverInput {
  profileId: string;
  k?: number;
}

export class ResumeSupabaseRetriever extends BaseRetriever {
  lc_namespace = ["resume", "retrievers", "supabase"];

  private readonly profileId: string;
  private readonly k: number;

  constructor(fields: ResumeRetrieverInput) {
    super(fields);
    this.profileId = fields.profileId;
    this.k = fields.k ?? 8;
  }

  async _getRelevantDocuments(query: string): Promise<Document[]> {
    const embeddings = createEmbeddingsClient();
    const supabase = getSupabaseAdmin();

    const queryEmbedding = await embeddings.embedQuery(query);
    const { data, error } = await supabase.rpc("match_resume_chunks", {
      p_profile_id: this.profileId,
      p_query_embedding: queryEmbedding,
      p_match_count: this.k,
    });

    if (error) {
      throw new Error(`Supabase resume vector search failed: ${error.message}`);
    }

    const rows = (data ?? []) as MatchedResumeRow[];
    return rows.map(
      (row) =>
        new Document({
          pageContent: row.chunk_text,
          metadata: {
            origin: "resume",
            source: row.source_label,
            title: row.section_title || "Resume",
            similarity: row.similarity,
            profileId: this.profileId,
          },
        })
    );
  }
}

export interface RetrievedEvidenceItem {
  origin: "resume" | "portfolio";
  title: string;
  source: string;
  similarity: number | null;
  excerpt: string;
}

export async function retrieveEvidenceForJd(
  jdText: string,
  options: {
    profileId?: string | null;
    portfolioId?: string | null;
  }
): Promise<{ evidence: RetrievedEvidenceItem[]; warnings: string[] }> {
  const query = jdText.slice(0, 3500);
  const evidence: RetrievedEvidenceItem[] = [];
  const warnings: string[] = [];

  if (options.profileId) {
    try {
      const resumeRetriever = new ResumeSupabaseRetriever({
        profileId: options.profileId,
        k: 8,
      });
      const docs = await resumeRetriever.invoke(query);
      for (const doc of docs) {
        evidence.push({
          origin: "resume",
          title: String(doc.metadata.title ?? "Resume"),
          source: String(doc.metadata.source ?? "resume"),
          similarity:
            typeof doc.metadata.similarity === "number"
              ? doc.metadata.similarity
              : null,
          excerpt: doc.pageContent,
        });
      }
    } catch (err) {
      warnings.push(
        `Resume vector retrieval skipped (${err instanceof Error ? err.message : String(err)}).`
      );
    }
  }

  if (options.portfolioId) {
    try {
      const portfolioRetriever = new PortfolioSupabaseRetriever({
        portfolioId: options.portfolioId,
        k: 8,
      });
      const docs = await portfolioRetriever.invoke(query);
      for (const doc of docs) {
        evidence.push({
          origin: "portfolio",
          title: String(doc.metadata.title ?? "Portfolio page"),
          source: String(doc.metadata.source ?? ""),
          similarity:
            typeof doc.metadata.similarity === "number"
              ? doc.metadata.similarity
              : null,
          excerpt: doc.pageContent,
        });
      }
    } catch (err) {
      // Fallback: read raw chunks from portfolio_chunks without embedding query if embedding service is down
      try {
        const supabase = getSupabaseAdmin();
        const { data } = await supabase
          .from("portfolio_chunks")
          .select("chunk_text, source_url, page_title")
          .eq("portfolio_id", options.portfolioId)
          .limit(8);

        if (Array.isArray(data) && data.length > 0) {
          for (const row of data) {
            evidence.push({
              origin: "portfolio",
              title: String(row.page_title || "Portfolio page"),
              source: String(row.source_url || ""),
              similarity: null,
              excerpt: String(row.chunk_text || ""),
            });
          }
          warnings.push(
            "Portfolio chunks loaded directly (embedding query unavailable)."
          );
        } else {
          warnings.push(
            `Portfolio retrieval failed (${err instanceof Error ? err.message : String(err)}).`
          );
        }
      } catch {
        warnings.push(
          `Portfolio retrieval failed (${err instanceof Error ? err.message : String(err)}).`
        );
      }
    }
  }

  return { evidence, warnings };
}
