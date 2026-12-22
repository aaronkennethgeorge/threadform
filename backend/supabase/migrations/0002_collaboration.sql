-- ============================================================================
-- THREADFORM — collaborative fashion design sessions (Supabase PostgreSQL)
--
-- Apply after 0001_init.sql. Idempotent: safe to run more than once.
-- Session state is stored as a JSON document so the FastAPI backend can manage
-- participants, submissions, review decisions and the combined blueprint in
-- one consistent record.
-- ============================================================================

create table if not exists public.collaboration_sessions (
  code        text primary key check (char_length(code) between 4 and 12),
  owner_key   text not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  data        jsonb not null default '{}'::jsonb
);

create index if not exists idx_collaboration_sessions_updated on public.collaboration_sessions (updated_at desc);

alter table public.collaboration_sessions enable row level security;
-- No client policies: sessions are read and changed only through the FastAPI
-- backend using the server-side service_role key.
