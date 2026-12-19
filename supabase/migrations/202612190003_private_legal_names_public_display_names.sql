-- NSC Social: keep legal names private while exposing editable public display names.

begin;

alter table public.social_profiles add column if not exists display_name text;
update public.social_profiles
   set display_name = coalesce(nullif(btrim(display_name), ''), nullif(btrim(username), ''), 'Student')
 where display_name is null or btrim(display_name) = '';
alter table public.social_profiles alter column display_name set default 'Student';
alter table public.social_profiles alter column display_name set not null;

create or replace function public.set_social_public_display_name()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.display_name is null or btrim(new.display_name) = '' then
    new.display_name := coalesce(nullif(btrim(new.username), ''), 'Student');
  end if;
  return new;
end;
$$;

drop trigger if exists social_profiles_display_name_default on public.social_profiles;
create trigger social_profiles_display_name_default
before insert or update of username, display_name on public.social_profiles
for each row execute function public.set_social_public_display_name();

revoke select on table public.social_profiles from anon, authenticated;
grant select (user_id, display_name, username, bio, avatar_url, college_id, batch, verification_status, created_at, updated_at, cover_url)
  on table public.social_profiles to anon, authenticated;

revoke insert on table public.social_profiles from anon, authenticated;
grant insert (user_id, full_name, display_name, username, bio, avatar_url, college_id, batch, verification_status, created_at, updated_at, cover_url)
  on table public.social_profiles to authenticated;

revoke update on table public.social_profiles from anon, authenticated;
grant update (display_name, username, bio, avatar_url, cover_url, updated_at, verification_status)
  on table public.social_profiles to authenticated;

commit;
