-- Connection Group Calendar - an address next to the place name
-- Run after 21_calendar_feed.sql, and BEFORE the app version that uses it goes live.
-- Safe to re-run. If you re-run 21, nothing here needs repeating.
--
-- Where holds the name people know ("Smith household"). The address is separate:
-- Open in Maps uses it, and it stays in the app. Subscribed calendars and
-- reminders only ever show the name.

alter table events           add column if not exists address          text;
-- null = same as the series, unless this date has its own place; '' = no address.
alter table event_exceptions add column if not exists override_address text;

-- ---- keep addresses out of subscribed calendars ----
-- Same as in 21, minus override_address.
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

-- ---- split events that have both in one box ----
-- "12 Oak St, Cary Smith household" -> address "12 Oak St, Cary", place "Smith household".
-- Only when the name ends like a home does (household, house, 's ...). Anything
-- less clear is left as it is. Returns {place, address}, or null.
create or replace function pg_temp.split_place(t text) returns text[]
language plpgsql immutable as $$
declare
  home text := '(household|house|home|residence|family)';
  ours text := '(household|house|home|residence|family|[''’]s?)';
  m text[];
begin
  t := trim(regexp_replace(t, '\s+', ' ', 'g'));
  -- after a ZIP code, in brackets, or after a dash: all of it is the name
  m := regexp_match(t, '^(\d+\S* .*\m\d{5}(?:-\d{4})?)[,;]? [-–—(]? ?([^()\d]*' || ours || ')\)?$', 'i');
  if m is null then m := regexp_match(t, '^(\d+\S* [^()]*[^() ,;]),? ?\(([^()]*' || ours || ')\)$', 'i'); end if;
  if m is null then m := regexp_match(t, '^(\d+\S* .*[^ ,;]),? [-–—] ([^()\d]*' || ours || ')$', 'i'); end if;
  -- after a comma or just a space: the last name only, since a town may come before it
  if m is null then m := regexp_match(t, '^(\d+\S* .*[^ ,;])[,;] ((?:the )?[^ ,]+[''’]s?)$', 'i'); end if;
  if m is null then m := regexp_match(t, '^(\d+\S* .*[^ ,;&])[,;]? ([^ ,]+ ' || home || ')$', 'i'); end if;
  if m is not null then
    if m[1] ~* ' the$' then return array['The ' || m[2], regexp_replace(m[1], '[,;]? the$', '', 'i')]; end if;
    return array[m[2], m[1]];
  end if;
  -- the name first
  m := regexp_match(t, '^([^\d()]*' || ours || ')[,:]? ?[-–—(]? ?(\d+\S* [^()]{4,})\)?$', 'i');
  return case when m is not null then array[m[1], m[3]] end;
end $$;

with places as (
  select location as was, count(*) as uses from (
    select location from events where address is null
    union all select override_location from event_exceptions where override_address is null) l
   where trim(location) <> '' group by 1
),
split as (select was, uses, pg_temp.split_place(was) as s from places),
e as (update events set location = s[1], address = s[2] from split
       where s is not null and location = was and address is null returning 1),
x as (update event_exceptions set override_location = s[1], override_address = s[2] from split
       where s is not null and override_location = was and override_address is null returning 1)
select was as where_was,
       coalesce(s[1], was) as where_now,
       coalesce(s[2], '') as address_now,
       uses as events,
       case when s is not null then 'split' else 'left as it was' end as result
  from split order by s is null, uses desc, was;

-- If a line came out wrong, or was left alone but has a name and an address in it,
-- put the three texts in here and run these by themselves. It fixes every event there.
--   update events set location = 'Smith household', address = '12 Oak St, Cary, NC'
--    where location = 'PASTE where_now HERE';
