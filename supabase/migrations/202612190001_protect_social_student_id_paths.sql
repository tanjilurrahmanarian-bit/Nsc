-- NSC Social: protect student ID card storage paths from public profile reads.
-- Applied to the connected Supabase project on 2026-12-19.

begin;

revoke select on table public.social_profiles from anon, authenticated;
grant select (user_id, full_name, username, bio, avatar_url, college_id, batch, verification_status, created_at, updated_at, cover_url)
  on table public.social_profiles to anon, authenticated;

revoke insert on table public.social_profiles from anon, authenticated;
grant insert (user_id, full_name, username, bio, avatar_url, college_id, batch, verification_status, created_at, updated_at, cover_url)
  on table public.social_profiles to authenticated;

revoke update on table public.social_profiles from anon, authenticated;
grant update (full_name, username, bio, avatar_url, cover_url, updated_at, verification_status)
  on table public.social_profiles to authenticated;

create or replace function public.admin_list_social_profiles()
returns table (
  user_id uuid,
  full_name text,
  username text,
  bio text,
  college_id bigint,
  batch text,
  student_id_card_path text,
  verification_status text,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select p.user_id, p.full_name, p.username, p.bio, p.college_id, p.batch,
         p.student_id_card_path, p.verification_status, p.created_at
  from public.social_profiles p
  where coalesce((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin', false)
  order by p.created_at desc;
$$;

revoke all on function public.admin_list_social_profiles() from public, anon;
grant execute on function public.admin_list_social_profiles() to authenticated;

commit;
