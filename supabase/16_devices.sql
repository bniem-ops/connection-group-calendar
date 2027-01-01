-- Connection Group Calendar - one person, several devices
-- Run after every earlier numbered script, and BEFORE the app version that uses
-- it goes live. Safe to re-run. If you ever re-run an earlier script, run this
-- one again afterwards: they put back rules that only know about one device.
--
-- Each browser has its own sign-in id (auth.uid()). Until now that id WAS the
-- person. Now a browser can be linked to a person who already exists, using a
-- short one-time code shown on a device they already use. No email involved.
-- Running this changes nobody's data; that only happens when someone links.

-- A browser with no row here is its own person.
create table if not exists linked_devices (
  user_id   uuid primary key references auth.users(id) on delete cascade,  -- the browser
  person_id uuid not null,                                                 -- who it acts as (members.user_id)
  linked_at timestamptz not null default now(),
  check (user_id <> person_id)
);
create index if not exists linked_devices_person_idx on linked_devices (person_id);

create table if not exists link_codes (
  person_id  uuid primary key,          -- one live code per person
  code       text not null unique,
  expires_at timestamptz not null
);

alter table linked_devices enable row level security;   -- no policies: only the
alter table link_codes     enable row level security;   -- functions below use them

-- Who the caller is, whichever device they are on.
create or replace function current_person() returns uuid
language sql stable security definer set search_path = public as $$
  select coalesce((select person_id from linked_devices where user_id = auth.uid()), auth.uid());
$$;

-- Same rule as 13, per person: removing someone's group_access row now shuts
-- out every device they have.
create or replace function has_group_access() returns boolean
language sql stable security definer set search_path = public as $$
  select is_admin() or exists (select 1 from group_access where user_id = current_person());
$$;

-- Same as 13, except access goes to the person.
create or replace function join_group(code text) returns text
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return 'wrong'; end if;
  delete from invite_failures where failed_at < now() - interval '10 minutes';
  if (select count(*) from invite_failures) >= 30 then return 'wait'; end if;
  if exists (
    select 1 from group_invite g
     where g.code = upper(regexp_replace(coalesce(join_group.code, ''), '[^A-Za-z0-9]', '', 'g'))
  ) then
    insert into group_access (user_id) values (current_person()) on conflict do nothing;
    return 'ok';
  end if;
  insert into invite_failures default values;
  return 'wrong';
end $$;

-- Makes a code that links another device to you. An admin can make one for
-- somebody else, e.g. when they have lost their only device; that one lasts a
-- day so it can be texted. Codes are 8 letters from G to Z, so they can never
-- be mistaken for an invite code (0-9, A-F).
create or replace function create_link_code(for_person uuid default null) returns text
language plpgsql security definer set search_path = public as $$
declare
  me uuid := current_person();
  p  uuid := coalesce(for_person, me);
  c  text := translate(upper(substr(md5(gen_random_uuid()::text), 1, 8)),
                       '0123456789ABCDEF', 'GHJKMNPQRSTVWXYZ');
begin
  if me is null or not has_group_access() or (p <> me and not is_admin()) then
    raise exception 'permission denied';
  end if;
  if not exists (select 1 from members where user_id = p) then
    raise exception 'That person has no name in the group yet.';
  end if;
  -- An admin gets in by email alone, but their other devices need this row.
  insert into group_access (user_id)
    select id from auth.users where id = p on conflict do nothing;
  insert into link_codes (person_id, code, expires_at)
    values (p, c, now() + case when p = me then interval '15 minutes' else interval '1 day' end)
    on conflict (person_id) do update set code = excluded.code, expires_at = excluded.expires_at;
  return c;
end $$;

-- Moves everything one person did to another and removes the first. Where both
-- answered the same thing, the newer RSVP wins and doubles are dropped.
-- Any new table that references members must be added here: deleting the
-- leftover member would otherwise delete its rows (test/devices.test.mjs checks).
create or replace function merge_person(src uuid, dst uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  insert into members (user_id, display_name, created_at, last_read_at, chat_muted)
    select dst, display_name, created_at, last_read_at, chat_muted from members where user_id = src
    on conflict (user_id) do update set
      created_at   = least(members.created_at, excluded.created_at),
      last_read_at = greatest(members.last_read_at, excluded.last_read_at);

  delete from rsvps a using rsvps b
   where a.event_id = b.event_id and a.occurrence_date = b.occurrence_date
     and ((a.user_id = src and b.user_id = dst and a.updated_at <= b.updated_at)
       or (a.user_id = dst and b.user_id = src and a.updated_at <  b.updated_at));
  update rsvps set user_id = dst where user_id = src;

  update event_signups b set note = a.note from event_signups a
   where a.user_id = src and b.user_id = dst and b.note is null and a.note is not null
     and a.event_id = b.event_id and a.occurrence_date = b.occurrence_date;
  delete from event_signups a using event_signups b
   where a.user_id = src and b.user_id = dst
     and a.event_id = b.event_id and a.occurrence_date = b.occurrence_date;
  update event_signups set user_id = dst where user_id = src;

  delete from message_reactions a using message_reactions b
   where a.user_id = src and b.user_id = dst and a.message_id = b.message_id and a.emoji = b.emoji;
  update message_reactions set user_id = dst where user_id = src;

  delete from reading_reactions a using reading_reactions b
   where a.user_id = src and b.user_id = dst and a.reading_id = b.reading_id and a.emoji = b.emoji;
  update reading_reactions set user_id = dst where user_id = src;

  delete from reading_plan_members a using reading_plan_members b
   where a.user_id = src and b.user_id = dst and a.plan_id = b.plan_id;
  update reading_plan_members set user_id = dst where user_id = src;

  update messages           set user_id    = dst where user_id    = src;
  update readings           set user_id    = dst where user_id    = src;
  update events             set created_by = dst where created_by = src;
  update push_subscriptions set user_id    = dst where user_id    = src;

  delete from link_codes   where person_id = src;
  delete from group_access where user_id   = src;
  delete from members      where user_id   = src;
  update linked_devices set person_id = dst where person_id = src;
  insert into linked_devices (user_id, person_id)
    select id, dst from auth.users where id = src
    on conflict (user_id) do update set person_id = excluded.person_id;
end $$;
revoke all on function merge_person(uuid, uuid) from public;
do $$
begin
  -- Supabase grants new functions to these roles by name as well.
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on function merge_person(uuid, uuid) from anon, authenticated;
  end if;
end $$;

-- Uses a code on the calling device. Without confirm it only reports what would
-- happen: {status, name, moves}, where moves is the name whose activity would be
-- folded in. Statuses: preview, ok, same (already that person), wrong, wait.
--
-- If this browser is its own person, that person is merged into the code's one.
-- If it was only linked to somebody, just this browser moves, so a code typed
-- on the wrong device can be put right without mixing two people together.
create or replace function link_device(code text, confirm boolean default false, push_endpoint text default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  clean text := upper(regexp_replace(coalesce(link_device.code, ''), '[^A-Za-z]', '', 'g'));
  me    uuid := auth.uid();
  src   uuid;
  dst   uuid;
  dst_name text;
begin
  if me is null then return jsonb_build_object('status', 'wrong'); end if;
  -- One link at a time, so two devices can't merge into each other at once.
  perform pg_advisory_xact_lock(hashtext('link_device'));
  delete from invite_failures where failed_at < now() - interval '10 minutes';
  if (select count(*) from invite_failures) >= 30 then return jsonb_build_object('status', 'wait'); end if;

  delete from link_codes where expires_at < now();
  select l.person_id, m.display_name into dst, dst_name
    from link_codes l join members m on m.user_id = l.person_id where l.code = clean;
  if dst is null then
    insert into invite_failures default values;
    return jsonb_build_object('status', 'wrong');
  end if;

  src := current_person();
  if src = dst then return jsonb_build_object('status', 'same', 'name', dst_name); end if;
  if not confirm then
    return jsonb_build_object('status', 'preview', 'name', dst_name,
      'moves', (select display_name from members where user_id = src and src = me));
  end if;

  delete from link_codes where person_id = dst;
  if src = me then
    perform merge_person(src, dst);
  else
    update linked_devices set person_id = dst, linked_at = now() where user_id = me;
  end if;
  update push_subscriptions set user_id = dst where endpoint = push_endpoint and user_id = src;
  return jsonb_build_object('status', 'ok', 'name', dst_name);
end $$;

-- Every "is this yours?" rule now asks about the person instead of the browser.
-- Only that one expression changes; each rule otherwise stays as it was.
do $$
declare
  p record;
  old_expr constant text := 'auth.uid()';
  new_expr constant text := '( SELECT public.current_person())';
begin
  for p in
    select tablename, policyname, qual, with_check from pg_policies
     where schemaname = 'public'
       and (strpos(qual, old_expr) > 0 or strpos(with_check, old_expr) > 0)
  loop
    execute format('alter policy %I on public.%I', p.policyname, p.tablename)
      || coalesce(' using ('      || replace(p.qual,       old_expr, new_expr) || ')', '')
      || coalesce(' with check (' || replace(p.with_check, old_expr, new_expr) || ')', '');
  end loop;
end $$;

-- People who show up under the same name more than once. See README step 14 for
-- how to combine them. (Empty means none.)
select display_name, count(*) as times, min(created_at)::date as first_joined, max(created_at)::date as last_joined
  from members group by display_name having count(*) > 1 order by 1;
