-- ============================================================================
-- THREADFORM — initial schema (Supabase PostgreSQL)
--
-- Apply in Supabase: SQL Editor -> paste this file -> Run, or
--   supabase db push   (with the Supabase CLI)
-- Idempotent: safe to run more than once.
--
-- Security model
--   * All writes go through the FastAPI backend using the server-side
--     service_role key (which bypasses RLS). No service key reaches a browser.
--   * Row Level Security is ON for every table. Public (anon/authenticated)
--     clients only get read access to public catalogue data and update access
--     to their own profile. Internal tables (jobs, votes, AI usage) have no
--     client policies, so they are readable only through the API.
--   * Storage buckets are public-read; uploads happen from the backend only.
-- ============================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Profiles (contributors). id is also the auth.users id for signed-in users.
-- ---------------------------------------------------------------------------
create table if not exists public.profiles (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid unique references auth.users (id) on delete set null,
  guest_key     text unique,
  display_name  text not null check (char_length(display_name) between 1 and 60),
  handle        text unique,
  location      text,
  discipline    text,
  bio           text,
  avatar_url    text,
  role          text not null default 'contributor' check (role in ('contributor', 'curator', 'admin')),
  created_at    timestamptz not null default now(),
  check (user_id is not null or guest_key is not null)
);

-- ---------------------------------------------------------------------------
-- Sketches
-- ---------------------------------------------------------------------------
create table if not exists public.sketches (
  id                uuid primary key default gen_random_uuid(),
  contributor_id    uuid not null references public.profiles (id) on delete restrict,
  contributor_name  text not null,
  title             text not null check (char_length(title) between 1 and 80),
  description       text not null default '' check (char_length(description) <= 280),
  category          text not null check (category in ('outerwear', 'dresses', 'knitwear', 'tailoring', 'bottoms', 'accessories')),
  image_path        text not null,
  image_url         text not null default '',
  mime_type         text check (mime_type in ('image/png', 'image/jpeg', 'image/webp')),
  width             integer,
  height            integer,
  file_size         integer check (file_size is null or file_size <= 5242880),
  tags              jsonb not null default '[]'::jsonb,
  base_likes        integer not null default 0 check (base_likes >= 0),
  analysis          jsonb,
  analysis_mode     text check (analysis_mode in ('live', 'mock')),
  owner_key         text not null,
  created_at        timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Fusion jobs and their sketch links
-- ---------------------------------------------------------------------------
create table if not exists public.fusion_jobs (
  id                  uuid primary key default gen_random_uuid(),
  type                text not null default 'fusion' check (type in ('fusion', 'sketch-analysis', 'garment-generation')),
  status              text not null default 'queued'
                      check (status in ('queued', 'analysing', 'designing', 'generating_artwork', 'processing_3d', 'uploading', 'completed', 'failed')),
  stage               text,
  progress            integer not null default 0 check (progress between 0 and 100),
  contributor_id      uuid references public.profiles (id) on delete set null,
  actor_key           text not null,
  input_sketch_ids    jsonb not null default '[]'::jsonb,
  prompt              text check (prompt is null or char_length(prompt) <= 600),
  garment_id          uuid,
  message             text,
  error               text,
  idempotency_key     text,
  mode                text check (mode in ('live', 'mock')),
  design              jsonb,
  blueprint           jsonb,
  analyses            jsonb,
  artwork_panels      jsonb not null default '[]'::jsonb,
  model_metadata      jsonb,
  estimated_cost_usd  numeric(10, 6) not null default 0,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  started_at          timestamptz,
  completed_at        timestamptz
);

create table if not exists public.fusion_job_sketches (
  job_id    uuid not null references public.fusion_jobs (id) on delete cascade,
  sketch_id uuid not null references public.sketches (id) on delete cascade,
  position  integer not null default 0,
  primary key (job_id, sketch_id)
);

-- ---------------------------------------------------------------------------
-- Garments, contributor credits and votes
-- ---------------------------------------------------------------------------
create table if not exists public.garments (
  id                     uuid primary key default gen_random_uuid(),
  job_id                 uuid references public.fusion_jobs (id) on delete set null,
  name                   text not null,
  category               text not null default '',
  style                  text,
  subtitle               text not null default '',
  design_description     text not null default '',
  blueprint              jsonb,
  palette                jsonb not null default '[]'::jsonb,
  materials              jsonb not null default '[]'::jsonb,
  artwork                jsonb not null default '{}'::jsonb,
  template               text check (template in ('tshirt', 'hoodie', 'jacket')),
  model_path             text,
  model_url              text not null,
  preview_image_url      text,
  concept_image_url      text,
  model_is_sample        boolean not null default false,
  generation_mode        text not null default 'ai' check (generation_mode in ('ai', 'mock', 'sample')),
  contributing_sketch_ids jsonb not null default '[]'::jsonb,
  year                   text not null default '',
  status                 text not null default 'concept' check (status in ('concept', 'sample')),
  tags                   jsonb not null default '[]'::jsonb,
  created_at             timestamptz not null default now()
);

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'fusion_jobs_garment_id_fkey'
  ) then
    alter table public.fusion_jobs
      add constraint fusion_jobs_garment_id_fkey
      foreign key (garment_id) references public.garments (id) on delete set null;
  end if;
end $$;

create table if not exists public.garment_contributors (
  garment_id     uuid not null references public.garments (id) on delete cascade,
  contributor_id uuid not null references public.profiles (id) on delete cascade,
  sketch_id      uuid not null references public.sketches (id) on delete cascade,
  attribution    text not null default '',
  primary key (garment_id, contributor_id, sketch_id)
);

create table if not exists public.votes (
  id          uuid primary key default gen_random_uuid(),
  sketch_id   uuid not null references public.sketches (id) on delete cascade,
  voter_key   text not null check (char_length(voter_key) between 8 and 80),
  created_at  timestamptz not null default now(),
  unique (sketch_id, voter_key)
);

-- ---------------------------------------------------------------------------
-- AI usage / cost estimation log (written by the backend only)
-- ---------------------------------------------------------------------------
create table if not exists public.ai_usage (
  id                  uuid primary key default gen_random_uuid(),
  job_id              uuid references public.fusion_jobs (id) on delete set null,
  provider            text not null,
  model               text not null,
  operation           text not null,
  input_tokens        integer,
  output_tokens       integer,
  images              integer not null default 0,
  estimated_cost_usd  numeric(10, 6) not null default 0,
  created_at          timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Indexes
-- ---------------------------------------------------------------------------
create index if not exists idx_sketches_category_created on public.sketches (category, created_at desc);
create index if not exists idx_sketches_contributor on public.sketches (contributor_id);
create index if not exists idx_sketches_owner_created on public.sketches (owner_key, created_at desc);
create index if not exists idx_fusion_jobs_actor_created on public.fusion_jobs (actor_key, created_at desc);
create index if not exists idx_fusion_jobs_idempotency on public.fusion_jobs (idempotency_key);
create index if not exists idx_fusion_jobs_status on public.fusion_jobs (status);
create index if not exists idx_votes_sketch on public.votes (sketch_id);
create index if not exists idx_votes_voter on public.votes (voter_key);
create index if not exists idx_garment_contributors_garment on public.garment_contributors (garment_id);
create index if not exists idx_ai_usage_job on public.ai_usage (job_id);

-- ---------------------------------------------------------------------------
-- updated_at trigger for fusion_jobs
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_fusion_jobs_updated_at on public.fusion_jobs;
create trigger trg_fusion_jobs_updated_at
  before update on public.fusion_jobs
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.sketches enable row level security;
alter table public.fusion_jobs enable row level security;
alter table public.fusion_job_sketches enable row level security;
alter table public.garments enable row level security;
alter table public.garment_contributors enable row level security;
alter table public.votes enable row level security;
alter table public.ai_usage enable row level security;

-- Public catalogue reads
drop policy if exists "Public read profiles" on public.profiles;
create policy "Public read profiles" on public.profiles
  for select using (true);

drop policy if exists "Users update own profile" on public.profiles;
create policy "Users update own profile" on public.profiles
  for update using (auth.uid() = id) with check (auth.uid() = id);

drop policy if exists "Public read sketches" on public.sketches;
create policy "Public read sketches" on public.sketches
  for select using (true);

drop policy if exists "Public read garments" on public.garments;
create policy "Public read garments" on public.garments
  for select using (true);

drop policy if exists "Public read garment contributors" on public.garment_contributors;
create policy "Public read garment contributors" on public.garment_contributors
  for select using (true);

drop policy if exists "Public read fusion job sketches" on public.fusion_job_sketches;
create policy "Public read fusion job sketches" on public.fusion_job_sketches
  for select using (true);

-- A signed-in user may read only their own generation jobs.
drop policy if exists "Users read own jobs" on public.fusion_jobs;
create policy "Users read own jobs" on public.fusion_jobs
  for select using (auth.uid() = contributor_id);

-- No client policies for votes or ai_usage: server-side access only.
-- No insert/update/delete policies for sketches, jobs, garments, credits:
-- every mutation goes through the FastAPI backend (service_role).

-- ---------------------------------------------------------------------------
-- Storage buckets (public read; writes via the backend service key only)
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('sketches', 'sketches', true)
on conflict (id) do nothing;

insert into storage.buckets (id, name, public)
values ('garments', 'garments', true)
on conflict (id) do nothing;

drop policy if exists "Public read sketch files" on storage.objects;
create policy "Public read sketch files" on storage.objects
  for select using (bucket_id = 'sketches');

drop policy if exists "Public read garment files" on storage.objects;
create policy "Public read garment files" on storage.objects
  for select using (bucket_id = 'garments');
