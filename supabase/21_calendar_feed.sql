-- Connection Group Calendar - change one date, and a calendar people can subscribe to
-- Run after 16_devices.sql, and BEFORE the app version that uses it goes live.
-- Safe to re-run: links people already added keep working.

-- ---- changing one date of a repeating event ----
-- On a 'modified' row, null means "same as the rest of the series" and '' means
-- "nothing here on this date". The two times go together: if override_starts_at
-- is set, a null override_ends_at means no end time.
alter table event_exceptions add column if not exists override_description text;

-- A date that moves needs its reminders again, at the new time. Without this the
-- "1 day before" that already went out for the old time would block the new one.
create or replace function reset_moved_reminders() returns trigger
language plpgsql security definer set search_path = public as $$
declare x event_exceptions;
begin
  if tg_op = 'UPDATE' and old.status = new.status
     and old.override_starts_at is not distinct from new.override_starts_at then return null; end if;
  if tg_op = 'INSERT' and new.override_starts_at is null then return null; end if;
  if tg_op = 'DELETE' then
    if old.override_starts_at is null then return null; end if;
    x := old;
  else
    x := new;
  end if;
  delete from notification_log where event_id = x.event_id and occurrence_date = x.occurrence_date;
  return null;
end $$;
drop trigger if exists event_exceptions_reset_reminders on event_exceptions;
create trigger event_exceptions_reset_reminders
  after insert or update or delete on event_exceptions
  for each row execute function reset_moved_reminders();

-- ---- calendar links ----
-- Calendar apps can't sign in, so each person gets a long random link instead.
-- It shows only what's on the calendar (title, time, place, note): no
-- RSVPs, sign-ups or chat. It stops working when the person is removed from the
-- group or makes a new link.
create table if not exists calendar_links (
  token      text primary key,
  person_id  uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index if not exists calendar_links_person_idx on calendar_links (person_id);
alter table calendar_links enable row level security;   -- no policies: only the functions below use it

-- Your link's key, made the first time you ask. fresh = true replaces it.
-- Links follow a person who was combined with another one (see 16_devices.sql).
create or replace function calendar_link(fresh boolean default false) returns text
language plpgsql security definer set search_path = public as $$
declare
  me uuid := current_person();
  t  text;
begin
  if me is null or not has_group_access() then raise exception 'permission denied'; end if;
  -- An admin gets in by email alone, but the link needs this row.
  insert into group_access (user_id)
    select id from auth.users where id = me on conflict do nothing;
  if fresh then
    delete from calendar_links c
     where coalesce((select person_id from linked_devices d where d.user_id = c.person_id), c.person_id) = me;
  end if;
  select c.token into t from calendar_links c
   where coalesce((select person_id from linked_devices d where d.user_id = c.person_id), c.person_id) = me
   order by c.created_at desc limit 1;
  if t is null then
    t := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
    insert into calendar_links (token, person_id) values (t, me);
  end if;
  return t;
end $$;

-- What the calendar-feed function turns into a calendar file. Null for a key
-- that doesn't exist, or whose owner is no longer in the group.
create or replace function calendar_feed(key text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'events', coalesce((select jsonb_agg(jsonb_build_object(
        'id', e.id, 'title', e.title, 'description', e.description, 'location', e.location,
        'starts_at', e.starts_at, 'ends_at', e.ends_at, 'all_day', e.all_day,
        'rrule', e.rrule, 'recurrence_end', e.recurrence_end, 'updated_at', e.updated_at,
        'exceptions', coalesce((select jsonb_agg(to_jsonb(x) - 'override_address') from event_exceptions x where x.event_id = e.id), '[]')
      ) order by e.starts_at, e.id) from events e), '[]'))
   where exists (
     select 1 from calendar_links c
       join group_access a
         on a.user_id = coalesce((select person_id from linked_devices d where d.user_id = c.person_id), c.person_id)
      where c.token = calendar_feed.key);
$$;

revoke all on function calendar_link(boolean) from public;
grant execute on function calendar_link(boolean) to authenticated;
revoke all on function calendar_feed(text) from public;
grant execute on function calendar_feed(text) to anon, authenticated;

select 'Done. Next: deploy the calendar-feed function (README, "Calendar subscriptions and single-date changes").' as result;
