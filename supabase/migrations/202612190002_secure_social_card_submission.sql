-- NSC Social: secure student ID submission and status lookup.
-- Student ID storage paths remain private and are never selected by public profile queries.

begin;

create or replace function public.submit_my_social_student_card(p_path text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  changed boolean := false;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  if p_path is null or left(p_path, length(auth.uid()::text) + 1) <> auth.uid()::text || '/' then
    raise exception 'Invalid student card path';
  end if;
  update public.social_profiles
     set student_id_card_path = p_path,
         updated_at = now()
   where user_id = auth.uid();
  changed := found;
  return changed;
end;
$$;

create or replace function public.get_my_social_card_status()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select p.student_id_card_path is not null
    from public.social_profiles p
    where p.user_id = auth.uid()
  ), false);
$$;

revoke all on function public.submit_my_social_student_card(text) from public, anon;
grant execute on function public.submit_my_social_student_card(text) to authenticated;
revoke all on function public.get_my_social_card_status() from public, anon;
grant execute on function public.get_my_social_card_status() to authenticated;

commit;
