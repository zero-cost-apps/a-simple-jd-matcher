# JD & Resume Matcher

A Next.js + Supabase pgvector + LangChain RAG application focused on **Job Description (JD) matching** using uploaded resumes, strictly grounded `profile/*` YAML templates, editable job preferences, and crawled portfolio websites.

## Features

1. **Email-Isolated Workspaces & Signed Sessions (`/api/session`, `/api/profile`)**:
   - Candidate profiles, crafted YAML files, vector chunks, and Job ID history are isolated per `candidate_email` with HMAC-signed `HttpOnly` session cookies and optional access PIN protection.
2. **Resume Upload & Strict Profile Crafter (`POST /api/resume`)**:
   - Parses `.pdf`, `.md`, or `.txt` resumes (`unpdf`).
   - Crafts all 8 `profile/*` schemas (`personal.yaml`, `experience.yaml`, `skills.yaml`, `education.yaml`, `projects.yaml`, `certifications.yaml`, `preferences.yaml`, `answers.yaml`) strictly from resume facts without inventing missing fields.
3. **Editable Dealbreakers & Hard Filters (`PATCH /api/profile`)**:
   - Configure target roles, excluded keywords, blacklisted companies, locations, remote policy, salary floor, and notice period directly in **Profile & Sources**.
4. **Portfolio URL Crawler & RAG (`POST /api/ingest`, `POST /api/ingest/page`)**:
   - Reuses the SSRF-safe crawler, HTML/Markdown extractor, text splitter, and pgvector embeddings pipeline from `a-simple-rag`.
5. **Hybrid Deterministic + LLM JD Matcher & Apply Kit (`POST /api/match`)**:
   - Single-toggle input (`Job Post URL` | `Paste Job Description`) with SSE live pipeline streaming and automatic URL-to-Paste fallback when job boards block automated fetches.
   - Combines deterministic skill-rubric & experience calculations with hard-filter overrides and generates an **Apply Kit** (tailored summary, bullet rewrites, outreach note, and grounded FAQ answers).
6. **Job ID History, Pipeline Tracking & Comparison (`GET/PATCH/DELETE /api/matches`)**:
   - Track application stages (`Evaluated`, `Applied`, `Interviewing`, `Offer`, `Rejected`, `Skipped`), compare up to 3 Job IDs side-by-side, or send logged-in JDs using the 1-click browser bookmarklet.

## Production Setup

1. Copy `.env.example` to `.env` (or configure secrets in your hosting provider like Vercel):
   - Set `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SESSION_SECRET` (32+ random bytes), and `GROQ_API_KEY` (or `HF_TOKEN`).
   - For hosted embeddings (Vercel), set `EMBEDDING_PROVIDER=cloudflare`, `CLOUDFLARE_ACCOUNT_ID`, and `CLOUDFLARE_API_TOKEN`.
   - Keep `ALLOW_PUBLIC_CANDIDATE_LIST=false` in production.
2. Run [`supabase/schema.sql`](./supabase/schema.sql) in your Supabase SQL Editor.
3. Verify health at `GET /api/health` after deploying.

## Local Development

```bash
npm install
npm run dev
```
