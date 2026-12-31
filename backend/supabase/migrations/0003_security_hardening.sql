-- ============================================================================
-- THREADFORM — security hardening for Supabase (run after 0001 and 0002)
--
-- Fixes:
--   1. Non-admin clients could update their own profiles.role through the
--      "Users update own profile" policy and grant themselves admin.
--   2. Public profile reads exposed guest_key and user_id, which could be used
--      to impersonate an anonymous guest through the legacy X-Guest-Id header.
--   3. Public sketch reads exposed owner_key and internal analysis/paths.
--   4. Storage object listing policies let anonymous clients enumerate every
--      object in the public buckets. Public buckets still serve known URLs, but
--      listing is removed. Use private buckets + signed URLs for private work.
--   5. Explicitly revoke client access to internal tables (defence in depth).
--
-- All writes continue to go through the FastAPI backend using the server-side
-- service_role key. Run in the Supabase SQL editor; idempotent.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Protect privileged profile fields from self-service updates.
-- ---------------------------------------------------------------------------
create or replace function public.protect_profile_fields()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- The backend uses the service_role key; legitimate admin/role changes go
  -- through it. Browser clients are anon or authenticated.
  if auth.role() = 'service_role' or current_user in ('postgres', 'supabase_admin') then
    return new;
  end if;

  if new.id is distinct from old.id
     or new.user_id is distinct from old.user_id
     or new.guest_key is distinct from old.guest_key
     or new.role is distinct from old.role
     or new.created_at is distinct from old.created_at then
    raise exception 'Only the server can change protected profile fields'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_protect_profile_fields on public.profiles;
create trigger trg_protect_profile_fields
  before update on public.profiles
  for each row execute function public.protect_profile_fields();

-- ---------------------------------------------------------------------------
-- 2. Column-level privileges for browser (anon / authenticated) roles.
--    RLS is row-level only; without these grants PostgREST returns every
--    column of a readable row.
-- ---------------------------------------------------------------------------
revoke all on public.profiles from anon, authenticated;
grant select (id, display_name, handle, location, discipline, bio, avatar_url, role, created_at)
  on public.profiles to anon, authenticated;
grant update (display_name, handle, location, discipline, bio, avatar_url)
  on public.profiles to authenticated;

revoke all on public.sketches from anon, authenticated;
grant select (
  id, contributor_id, contributor_name, title, description, category,
  image_url, mime_type, width, height, file_size, tags, base_likes, created_at
) on public.sketches to anon, authenticated;

revoke all on public.garments from anon, authenticated;
grant select (
  id, name, category, style, subtitle, design_description, blueprint, palette,
  materials, artwork, template, model_url, preview_image_url, concept_image_url,
  model_is_sample, generation_mode, contributing_sketch_ids, year, status, tags,
  created_at
) on public.garments to anon, authenticated;

revoke all on public.garment_contributors from anon, authenticated;
grant select (garment_id, contributor_id, sketch_id, attribution)
  on public.garment_contributors to anon, authenticated;

revoke all on public.fusion_job_sketches from anon, authenticated;
grant select (job_id, sketch_id, position) on public.fusion_job_sketches to anon, authenticated;

-- Internal tables: server-side service_role only.
revoke all on public.fusion_jobs from anon, authenticated;
revoke all on public.votes from anon, authenticated;
revoke all on public.ai_usage from anon, authenticated;
revoke all on public.collaboration_sessions from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Storage: remove anonymous object listing. Known public-bucket URLs
--    still work for catalogue assets; private work needs a private bucket and
--    signed URLs (tracked in the security audit report).
-- ---------------------------------------------------------------------------
drop policy if exists "Public read sketch files" on storage.objects;
drop policy if exists "Public read garment files" on storage.objects;

-- ---------------------------------------------------------------------------
-- 4. Ensure collaboration_sessions keeps RLS enabled.
-- ---------------------------------------------------------------------------
alter table public.collaboration_sessions enable row level security;

-- ---------------------------------------------------------------------------
-- 5. Server role privileges. RLS does not replace table grants: the backend
--    uses the service_role key, so grant it full access to the public schema.
-- ---------------------------------------------------------------------------
grant usage on schema public to service_role;
grant all privileges on all tables in schema public to service_role;
grant all privileges on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;
