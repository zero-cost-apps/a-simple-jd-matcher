-- Simple JD Matcher — Supabase pgvector schema
-- Verified embedding dimension for nomic-embed-text:latest / @cf/baai/bge-base-en-v1.5: 768

create extension if not exists vector;

-- 1. Portfolio websites & chunks (reused from a-simple-rag)
create table if not exists public.portfolios (
  id uuid primary key default gen_random_uuid(),
  submitted_url text not null,
  normalized_url text not null unique,
  normalized_host text not null,
  crawl_status text not null default 'pending',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.portfolios
  add column if not exists updated_at timestamptz not null default now();

create table if not exists public.portfolio_chunks (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null references public.portfolios(id) on delete cascade,
  source_url text not null,
  page_title text not null default '',
  chunk_text text not null,
  embedding vector(768) not null,
  created_at timestamptz not null default now()
);

create index if not exists portfolio_chunks_portfolio_id_idx
  on public.portfolio_chunks (portfolio_id);

create index if not exists portfolio_chunks_embedding_hnsw_idx
  on public.portfolio_chunks using hnsw (embedding vector_cosine_ops);

-- 2. Candidate profiles & resume chunks (isolated by candidate_email)
create table if not exists public.candidate_profiles (
  id uuid primary key default gen_random_uuid(),
  candidate_email text not null default '',
  access_pin_hash text not null default '',
  label text not null default '',
  resume_filename text not null default '',
  resume_text text not null default '',
  portfolio_id uuid references public.portfolios(id) on delete set null,
  profile_data jsonb not null default '{}'::jsonb,
  profile_yaml jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.candidate_profiles
  add column if not exists candidate_email text not null default '',
  add column if not exists access_pin_hash text not null default '';

create index if not exists candidate_profiles_email_idx
  on public.candidate_profiles (candidate_email, updated_at desc);

create table if not exists public.resume_chunks (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.candidate_profiles(id) on delete cascade,
  candidate_email text not null default '',
  source_label text not null default 'resume',
  section_title text not null default '',
  chunk_text text not null,
  embedding vector(768) not null,
  created_at timestamptz not null default now()
);

alter table public.resume_chunks
  add column if not exists candidate_email text not null default '';

create index if not exists resume_chunks_profile_id_idx
  on public.resume_chunks (profile_id);

create index if not exists resume_chunks_email_idx
  on public.resume_chunks (candidate_email);

create index if not exists resume_chunks_embedding_hnsw_idx
  on public.resume_chunks using hnsw (embedding vector_cosine_ops);

-- 3. JD match runs (isolated by candidate_email)
create table if not exists public.jd_matches (
  id uuid primary key default gen_random_uuid(),
  candidate_email text not null default '',
  profile_id uuid references public.candidate_profiles(id) on delete set null,
  portfolio_id uuid references public.portfolios(id) on delete set null,
  job_id text not null default '',
  jd_url text,
  jd_title text,
  company text not null default '',
  overall_score int not null default 0,
  should_apply text not null default '',
  application_status text not null default 'evaluated',
  notes text not null default '',
  jd_text text not null,
  result jsonb not null,
  hard_filters jsonb not null default '[]'::jsonb,
  retrieved_evidence jsonb not null default '[]'::jsonb,
  warnings jsonb not null default '[]'::jsonb,
  model_used text not null default '',
  created_at timestamptz not null default now()
);

alter table public.jd_matches
  add column if not exists candidate_email text not null default '',
  add column if not exists job_id text not null default '',
  add column if not exists company text not null default '',
  add column if not exists overall_score int not null default 0,
  add column if not exists should_apply text not null default '',
  add column if not exists application_status text not null default 'evaluated',
  add column if not exists notes text not null default '',
  add column if not exists hard_filters jsonb not null default '[]'::jsonb,
  add column if not exists retrieved_evidence jsonb not null default '[]'::jsonb,
  add column if not exists warnings jsonb not null default '[]'::jsonb,
  add column if not exists model_used text not null default '';

create index if not exists jd_matches_created_at_idx
  on public.jd_matches (created_at desc);

create index if not exists jd_matches_email_created_idx
  on public.jd_matches (candidate_email, created_at desc);

-- Lock down direct client/anon access; server routes use SUPABASE_SERVICE_ROLE_KEY.
alter table public.portfolios enable row level security;
alter table public.portfolio_chunks enable row level security;
alter table public.candidate_profiles enable row level security;
alter table public.resume_chunks enable row level security;
alter table public.jd_matches enable row level security;

create or replace function public.match_portfolio_chunks(
  p_portfolio_id uuid,
  p_query_embedding vector(768),
  p_match_count int default 5
)
returns table (
  chunk_text text,
  source_url text,
  page_title text,
  similarity float
)
language sql
stable
as $$
  select
    pc.chunk_text,
    pc.source_url,
    pc.page_title,
    1 - (pc.embedding <=> p_query_embedding) as similarity
  from public.portfolio_chunks pc
  where pc.portfolio_id = p_portfolio_id
  order by pc.embedding <=> p_query_embedding asc
  limit greatest(1, least(coalesce(p_match_count, 5), 20));
$$;

create or replace function public.match_resume_chunks(
  p_profile_id uuid,
  p_query_embedding vector(768),
  p_match_count int default 8
)
returns table (
  chunk_text text,
  source_label text,
  section_title text,
  similarity float
)
language sql
stable
as $$
  select
    rc.chunk_text,
    rc.source_label,
    rc.section_title,
    1 - (rc.embedding <=> p_query_embedding) as similarity
  from public.resume_chunks rc
  where rc.profile_id = p_profile_id
  order by rc.embedding <=> p_query_embedding asc
  limit greatest(1, least(coalesce(p_match_count, 8), 25));
$$;
