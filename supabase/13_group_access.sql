-- Connection Group Calendar - group invite code
-- Run after 12_signup_sheet.sql, and only once the app version that asks for
-- a code is live (older versions would just look empty to new people).
-- Safe to re-run: the code and the list of who has access are kept.
--
-- Before: anyone with the app's address could read events, names and chat.
-- After:  a device must enter the group's invite code once. People who already
--         use the app (have set a name or turned on reminders) keep access.

create table if not exists group_invite (
  id   boolean primary key default true check (id),   -- only ever one row
  code text not null
);
create table if not exists group_access (
  user_id   uuid primary key references auth.users(id) on delete cascade,
  joined_at timestamptz not null default now()
);
create table if not exists invite_failures (
  failed_at timestamptz not null default now()
);

alter table group_invite    enable row level security;
alter table group_access    enable row level security;
alter table invite_failures enable row level security;   -- no policies: nobody

drop policy if exists "admins read invite" on group_invite;
create policy "admins read invite" on group_invite for select using (is_admin());

drop policy if exists "admins manage access" on group_access;
create policy "admins manage access" on group_access for all
  using (is_admin()) with check (is_admin());

-- First run only: make a code and let current users in. Not repeated, so
-- re-running can't let back in someone you removed.
do $$
begin
  if not exists (select 1 from group_invite) then
    insert into group_access (user_id)
      select u.id from auth.users u
       where u.id in (select user_id from members)
          or u.id in (select user_id from push_subscriptions)
      on conflict do nothing;
    insert into group_invite (code)
      values (upper(substr(md5(gen_random_uuid()::text), 1, 8)));
  end if;
end $$;

create or replace function has_group_access() returns boolean
language sql stable security definer set search_path = public as $$
  select is_admin() or exists (select 1 from group_access where user_id = auth.uid());
$$;

-- Returns 'ok', 'wrong', or 'wait' (too many wrong codes in 10 minutes).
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
    insert into group_access (user_id) values (auth.uid()) on conflict do nothing;
    return 'ok';
  end if;
  insert into invite_failures default values;
  return 'wrong';
end $$;

-- Replaces the code. People who already joined keep their access.
create or replace function new_invite_code() returns text
language plpgsql security definer set search_path = public as $$
declare c text := upper(substr(md5(gen_random_uuid()::text), 1, 8));
begin
  if not is_admin() then raise exception 'permission denied'; end if;
  update group_invite set code = c where id;
  return c;
end $$;

-- A restrictive policy is ANDed with the existing ones, so every current rule
-- still applies and group access is required on top.
do $$
declare t text;
begin
  foreach t in array array[
    'categories','events','event_reminders','event_exceptions','push_subscriptions',
    'members','rsvps','messages','message_reactions','readings','reading_plans',
    'reading_plan_days','reading_reactions','event_signups'
  ] loop
    if to_regclass('public.' || t) is null then
      raise exception 'Table % is missing - run the earlier numbered scripts first.', t;
    end if;
    execute format('drop policy if exists "group access required" on %I', t);
    execute format(
      'create policy "group access required" on %I as restrictive for all
         using ((select has_group_access())) with check ((select has_group_access()))', t);
  end loop;
end $$;

-- Deleted chat messages used to keep their text. Clear the old ones; the app
-- now clears it at the moment of deleting.
update messages set body = '[removed]' where deleted_at is not null and body <> '[removed]';

-- Shows the invite code and who was let in. To remove someone: change the code
-- in the app (Admin), then delete their row from group_access.
select (select code from group_invite) as invite_code,
       coalesce(m.display_name, '(no name yet)') as has_access, a.user_id
  from group_access a left join members m using (user_id)
 order by 2;
