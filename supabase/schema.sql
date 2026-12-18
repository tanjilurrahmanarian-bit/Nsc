-- NSC Connect schema
-- Run once in the Supabase SQL Editor.
-- Uses Supabase Auth for admin and Realtime Broadcast/Presence for chat.

begin;
create extension if not exists pgcrypto with schema extensions;

create table if not exists public.verifications (
  id uuid primary key default gen_random_uuid(),
  device_token text unique not null check (length(device_token) between 20 and 100),
  batch text not null check (length(batch) between 1 and 40),
  image_path text,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_at timestamptz not null default now()
);
create table if not exists public.match_queue (
  q uuid primary key, token text not null, batch text not null,
  only_batch boolean not null default false, room uuid, created_at timestamptz not null default now()
);
create index if not exists match_queue_waiting_idx on public.match_queue (created_at) where room is null;
create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(), room uuid not null,
  reason text not null check (length(reason) between 1 and 300),
  last_messages jsonb not null default '[]'::jsonb, created_at timestamptz not null default now()
);

alter table public.verifications enable row level security;
alter table public.match_queue enable row level security;
alter table public.reports enable row level security;

create or replace function public.is_nsc_admin()
returns boolean language sql stable security invoker set search_path = ''
as $$ select coalesce((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin', false); $$;
revoke all on function public.is_nsc_admin() from public;
grant execute on function public.is_nsc_admin() to anon, authenticated;

drop policy if exists "admin manage verifications" on public.verifications;
create policy "admin manage verifications" on public.verifications for all to authenticated
using (public.is_nsc_admin()) with check (public.is_nsc_admin());
drop policy if exists "admin read reports" on public.reports;
create policy "admin read reports" on public.reports for select to authenticated using (public.is_nsc_admin());
drop policy if exists "anyone can submit reports" on public.reports;
create policy "anyone can submit reports" on public.reports for insert to anon, authenticated
with check (length(reason) between 1 and 300 and jsonb_typeof(last_messages) = 'array' and jsonb_array_length(last_messages) <= 6);

revoke all on public.match_queue from anon, authenticated;
revoke all on public.verifications from anon, authenticated;
revoke all on public.reports from anon, authenticated;
grant select, update on public.verifications to authenticated;
grant select on public.reports to authenticated;
grant insert on public.reports to anon, authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('id-cards', 'id-cards', false, 6291456, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = false, file_size_limit = 6291456,
allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

drop policy if exists "anonymous id card upload" on storage.objects;
create policy "anonymous id card upload" on storage.objects for insert to anon, authenticated
with check (bucket_id = 'id-cards' and name ~ '^[0-9a-fA-F-]{36}\.(jpg|png|webp)$');
drop policy if exists "admin view id cards" on storage.objects;
create policy "admin view id cards" on storage.objects for select to authenticated
using (bucket_id = 'id-cards' and public.is_nsc_admin());
drop policy if exists "admin delete id cards" on storage.objects;
create policy "admin delete id cards" on storage.objects for delete to authenticated
using (bucket_id = 'id-cards' and public.is_nsc_admin());

create or replace function public.submit_verification(t text, b text, p text)
returns void language plpgsql security definer set search_path = ''
as $$
declare changed_id uuid;
begin
  if t is null or length(t) < 20 or length(t) > 100 or b is null or length(b) < 1 or length(b) > 40
     or p is null or p !~ '^[0-9a-fA-F-]{36}\.(jpg|png|webp)$' then raise exception 'Invalid verification submission'; end if;
  insert into public.verifications(device_token, batch, image_path, status) values (t,b,p,'pending')
  on conflict (device_token) do update set batch=excluded.batch,image_path=excluded.image_path,status='pending',created_at=now()
  where public.verifications.status='rejected' returning id into changed_id;
  if changed_id is null then raise exception 'A verification request is already pending or approved'; end if;
end; $$;

create or replace function public.get_status(t text)
returns text language sql stable security definer set search_path = ''
as $$ select coalesce((select v.status from public.verifications v where v.device_token=t),'none'); $$;

create or replace function public.join_queue(t text, qid uuid, ob boolean)
returns table(r_room uuid, r_other uuid) language plpgsql security definer set search_path = ''
as $$
declare student_batch text; waiting public.match_queue%rowtype; room_id uuid;
begin
  select v.batch into student_batch from public.verifications v where v.device_token=t and v.status='approved';
  if student_batch is null then raise exception 'Student is not verified'; end if;
  if qid is null then raise exception 'Invalid queue ID'; end if;
  delete from public.match_queue where token=t;
  delete from public.match_queue where created_at < now()-interval '3 minutes';
  select q.* into waiting from public.match_queue q where q.room is null and q.token<>t
    and q.created_at>now()-interval '2 minutes' and (not ob or q.batch=student_batch)
    and (not q.only_batch or q.batch=student_batch) order by q.created_at limit 1 for update skip locked;
  if found then room_id:=gen_random_uuid(); update public.match_queue set room=room_id where q=waiting.q;
    return query select room_id,waiting.q;
  else insert into public.match_queue(q,token,batch,only_batch) values(qid,t,student_batch,coalesce(ob,false));
    return query select null::uuid,null::uuid; end if;
end; $$;

create or replace function public.leave_queue(qid uuid)
returns void language sql security definer set search_path = ''
as $$ delete from public.match_queue where q=qid; $$;

revoke all on function public.submit_verification(text,text,text) from public;
revoke all on function public.get_status(text) from public;
revoke all on function public.join_queue(text,uuid,boolean) from public;
revoke all on function public.leave_queue(uuid) from public;
grant execute on function public.submit_verification(text,text,text) to anon, authenticated;
grant execute on function public.get_status(text) to anon, authenticated;
grant execute on function public.join_queue(text,uuid,boolean) to anon, authenticated;
grant execute on function public.leave_queue(uuid) to anon, authenticated;
commit;

-- After creating the administrator in Supabase Auth, assign server-side metadata:
-- update auth.users set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{"role":"admin"}'::jsonb
-- where email = 'admin@example.com';


-- Anonymous group chat (added 2026-12-18). The live migration is recorded in Supabase.
-- Tables: group_messages (persistent history) and group_reports (admin review).
-- RPCs: get_group_messages, post_group_message, report_group_message.
-- Group reports are readable only by authenticated admins via is_nsc_admin().


-- Persistent anonymous group chat. Run on an existing NSC database if needed.
create table if not exists public.group_messages (
  id uuid primary key default gen_random_uuid(),
  device_token text not null references public.verifications(device_token) on delete cascade,
  author_label text not null check (length(author_label) between 1 and 32),
  content text not null check (length(content) between 1 and 1000),
  reply_to uuid references public.group_messages(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists group_messages_created_idx on public.group_messages(created_at desc);
alter table public.group_messages enable row level security;
revoke all on public.group_messages from anon, authenticated;

create table if not exists public.group_reports (
  id uuid primary key default gen_random_uuid(),
  message_id uuid references public.group_messages(id) on delete set null,
  reason text not null check (length(reason) between 1 and 300),
  message_snapshot text not null check (length(message_snapshot) between 1 and 1000),
  reporter_token text not null,
  created_at timestamptz not null default now()
);
alter table public.group_reports enable row level security;
revoke all on public.group_reports from anon, authenticated;
grant select on public.group_reports to authenticated;
drop policy if exists "admin read group reports" on public.group_reports;
create policy "admin read group reports" on public.group_reports for select to authenticated using (public.is_nsc_admin());

create or replace function public.get_group_messages(t text, lim integer default 60)
returns table(id uuid, author_label text, content text, reply_to uuid, reply_author_label text, reply_content text, created_at timestamptz)
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (select 1 from public.verifications v where v.device_token=t and v.status='approved') then raise exception 'Student is not verified'; end if;
  return query select m.id,m.author_label,m.content,m.reply_to,r.author_label,r.content,m.created_at
    from public.group_messages m left join public.group_messages r on r.id=m.reply_to
    order by m.created_at desc limit greatest(1,least(coalesce(lim,60),100));
end;
$$;

create or replace function public.post_group_message(t text, body text, reply_id uuid default null)
returns table(id uuid, author_label text, content text, reply_to uuid, reply_author_label text, reply_content text, created_at timestamptz)
language plpgsql security definer set search_path = ''
as $$
declare new_id uuid; label text; clean_body text;
begin
  if not exists (select 1 from public.verifications v where v.device_token=t and v.status='approved') then raise exception 'Student is not verified'; end if;
  clean_body := btrim(coalesce(body,''));
  if length(clean_body)<1 or length(clean_body)>1000 then raise exception 'Message must be 1–1000 characters'; end if;
  if reply_id is not null and not exists (select 1 from public.group_messages where group_messages.id=reply_id) then raise exception 'Reply target was not found'; end if;
  label := 'Anonymous #' || upper(right(regexp_replace(t,'[^a-zA-Z0-9]','','g'),4));
  insert into public.group_messages(device_token,author_label,content,reply_to) values(t,label,clean_body,reply_id) returning group_messages.id into new_id;
  return query select m.id,m.author_label,m.content,m.reply_to,r.author_label,r.content,m.created_at
    from public.group_messages m left join public.group_messages r on r.id=m.reply_to where m.id=new_id;
end;
$$;

create or replace function public.report_group_message(t text, mid uuid, why text)
returns void language plpgsql security definer set search_path = ''
as $$
declare snapshot text;
begin
  if not exists (select 1 from public.verifications v where v.device_token=t and v.status='approved') then raise exception 'Student is not verified'; end if;
  if length(btrim(coalesce(why,'')))<1 or length(why)>300 then raise exception 'Invalid report reason'; end if;
  select content into snapshot from public.group_messages where id=mid;
  if snapshot is null then raise exception 'Message not found'; end if;
  insert into public.group_reports(message_id,reason,message_snapshot,reporter_token) values(mid,btrim(why),snapshot,t);
end;
$$;
revoke all on function public.get_group_messages(text,integer) from public;
revoke all on function public.post_group_message(text,text,uuid) from public;
revoke all on function public.report_group_message(text,uuid,text) from public;
grant execute on function public.get_group_messages(text,integer) to anon, authenticated;
grant execute on function public.post_group_message(text,text,uuid) to anon, authenticated;
grant execute on function public.report_group_message(text,uuid,text) to anon, authenticated;

-- Admin-only chat history and identity review.
create table if not exists public.private_chat_messages (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null,
  device_token text not null references public.verifications(device_token) on delete cascade,
  content text not null check (length(content) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index if not exists private_chat_messages_room_idx on public.private_chat_messages(room_id, created_at);
create index if not exists private_chat_messages_created_idx on public.private_chat_messages(created_at desc);
alter table public.private_chat_messages enable row level security;
revoke all on public.private_chat_messages from anon, authenticated;

create or replace function public.save_private_chat_message(t text, rid uuid, body text)
returns void language plpgsql security definer set search_path = ''
as $$
declare clean_body text;
begin
  if not exists (select 1 from public.verifications v where v.device_token=t and v.status='approved') then raise exception 'Student is not verified'; end if;
  if rid is null then raise exception 'Invalid chat room'; end if;
  clean_body := btrim(coalesce(body,''));
  if length(clean_body)<1 or length(clean_body)>1000 then raise exception 'Message must be 1–1000 characters'; end if;
  insert into public.private_chat_messages(room_id,device_token,content) values(rid,t,clean_body);
end;
$$;

create or replace function public.admin_get_chat_logs()
returns table(chat_type text, room_id uuid, message_id uuid, device_token text, author_label text, content text, created_at timestamptz, batch text, image_path text)
language plpgsql security definer set search_path = ''
as $$
begin
  if not coalesce(public.is_nsc_admin(),false) then raise exception 'Admin access required'; end if;
  return query
    select 'Personal'::text, p.room_id, p.id, p.device_token, 'Private participant'::text, p.content, p.created_at, v.batch, v.image_path
    from public.private_chat_messages p left join public.verifications v on v.device_token=p.device_token
    union all
    select 'Group'::text, null::uuid, g.id, g.device_token, g.author_label, g.content, g.created_at, v.batch, v.image_path
    from public.group_messages g left join public.verifications v on v.device_token=g.device_token
    order by created_at desc limit 1000;
end;
$$;
revoke all on function public.save_private_chat_message(text,uuid,text) from public;
grant execute on function public.save_private_chat_message(text,uuid,text) to anon, authenticated;
revoke all on function public.admin_get_chat_logs() from public, anon;
grant execute on function public.admin_get_chat_logs() to authenticated;


-- Current admin logs RPC definition (latest messages, identity details remain private).
create or replace function public.admin_get_chat_logs()
returns table(chat_type text, room_id uuid, message_id uuid, device_token text, author_label text, content text, created_at timestamptz, batch text, image_path text)
language plpgsql security definer set search_path = ''
as $$
begin
  if not coalesce(public.is_nsc_admin(),false) then raise exception 'Admin access required'; end if;
  return query
    select 'Personal'::text, p.room_id, p.id, p.device_token,
      ('Anonymous #' || upper(right(regexp_replace(p.device_token,'[^a-zA-Z0-9]','','g'),4)))::text,
      p.content, p.created_at, v.batch, v.image_path
    from public.private_chat_messages p left join public.verifications v on v.device_token=p.device_token
    union all
    select 'Group'::text, null::uuid, g.id, g.device_token, g.author_label, g.content, g.created_at, v.batch, v.image_path
    from public.group_messages g left join public.verifications v on v.device_token=g.device_token
    order by created_at desc;
end;
$$;
revoke all on function public.admin_get_chat_logs() from public, anon;
grant execute on function public.admin_get_chat_logs() to authenticated;


-- Optional Web Push notifications for anonymous group messages.
-- Browser subscriptions are private; clients can only register/unregister
-- their own device token through the RPCs below.
create table if not exists public.group_push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  device_token text not null,
  endpoint text not null unique,
  subscription jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.group_push_subscriptions enable row level security;
revoke all on public.group_push_subscriptions from anon, authenticated;
create index if not exists group_push_subscriptions_device_token_idx
  on public.group_push_subscriptions(device_token);

create or replace function public.save_group_push_subscription(t text, sub jsonb)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare ep text;
begin
  if not exists (select 1 from public.verifications v where v.device_token=t and v.status='approved') then
    raise exception 'Student is not verified';
  end if;
  ep := sub->>'endpoint';
  if ep is null or length(ep)>2048 or sub->'keys'->>'p256dh' is null or sub->'keys'->>'auth' is null then
    raise exception 'Invalid push subscription';
  end if;
  insert into public.group_push_subscriptions(device_token,endpoint,subscription,updated_at)
  values(t,ep,sub,now())
  on conflict(endpoint) do update set device_token=excluded.device_token,subscription=excluded.subscription,updated_at=now();
  return true;
end;
$$;
revoke all on function public.save_group_push_subscription(text,jsonb) from public;
grant execute on function public.save_group_push_subscription(text,jsonb) to anon, authenticated;

create or replace function public.delete_group_push_subscription(t text, ep text)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  delete from public.group_push_subscriptions where device_token=t and endpoint=ep;
  return true;
end;
$$;
revoke all on function public.delete_group_push_subscription(text,text) from public;
grant execute on function public.delete_group_push_subscription(text,text) to anon, authenticated;

-- The private VAPID key is stored in Supabase Vault and is readable only
-- by the server-side Edge Function service role.
create or replace function public.get_group_push_private_key()
returns text language sql security definer set search_path = ''
as $$
  select decrypted_secret from vault.decrypted_secrets
  where name='group_push_vapid_private_key' limit 1;
$$;
revoke all on function public.get_group_push_private_key() from public, anon, authenticated;
grant execute on function public.get_group_push_private_key() to service_role;
