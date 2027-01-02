-- Connection Group Calendar - no notifications after someone is removed
-- Run after 16_devices.sql. Safe to re-run. Works with the app as it is: nothing
-- to deploy, and re-running an earlier script doesn't undo it.
--
-- Before: removing someone's group_access row stopped them opening the app, but
--         their phone kept getting chat messages and event reminders.
-- After:  both stop on every device they have. If they join again, they start
--         again. Nothing they posted is deleted.

-- Turns off every subscription whose owner can no longer get in. Same rule as
-- has_group_access(), for any person: a group_access row, or an admin email on
-- one of their sign-ins.
create or replace function stop_removed_notifications() returns void
language sql security definer set search_path = public as $$
  update push_subscriptions s set active = false
    from (select p.id, coalesce(l.person_id, p.user_id) as person
            from push_subscriptions p left join linked_devices l on l.user_id = p.user_id) o
   where o.id = s.id and s.active
     and not exists (select 1 from group_access g where g.user_id = o.person)
     and not exists (
       select 1 from auth.users u join admins a on lower(a.email) = lower(u.email::text)
        where u.id = o.person
           or u.id in (select d.user_id from linked_devices d where d.person_id = o.person));
$$;
revoke all on function stop_removed_notifications() from public;
do $$
begin
  -- Supabase grants new functions to these roles by name as well.
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on function stop_removed_notifications() from anon, authenticated;
  end if;
end $$;

create or replace function on_access_removed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform stop_removed_notifications();
  return null;
end $$;

create or replace function on_access_given() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update push_subscriptions set active = true
   where not active
     and (user_id = new.user_id
       or user_id in (select user_id from linked_devices where person_id = new.user_id));
  return null;
end $$;

drop trigger if exists group_access_removed on group_access;
create trigger group_access_removed after delete on group_access
  for each statement execute function on_access_removed();

drop trigger if exists admins_removed on admins;
create trigger admins_removed after delete or update on admins
  for each statement execute function on_access_removed();

drop trigger if exists group_access_given on group_access;
create trigger group_access_given after insert on group_access
  for each row execute function on_access_given();

-- People who were removed before this script existed.
select stop_removed_notifications();

-- To remove someone: change the invite code in the app (Admin), find them below,
-- then run:  delete from group_access where user_id = '<their user_id>';
select coalesce(m.display_name, '(no name yet)') as has_access, a.user_id,
       (select count(*) from push_subscriptions s where s.user_id = a.user_id and s.active) as devices_notified
  from group_access a left join members m using (user_id)
 order by 1;
