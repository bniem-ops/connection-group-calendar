-- Connection Group Calendar - wrong codes only slow down whoever enters them
-- Run after 16_devices.sql. Safe to re-run. If you ever re-run 13 or 16, run
-- this one again afterwards: they put the old limit back.
--
-- Before: 30 wrong codes in 10 minutes, from anyone, stopped EVERYONE from
--         joining or linking a device, even with the right code.
-- After:  10 wrong codes in 10 minutes stop only the browser that entered them.
--         Supabase also limits how fast one network can create new sign-ins
--         (Authentication > Rate Limits), so this can't be sidestepped quickly:
--         there are over 4 billion possible codes.

alter table invite_failures add column if not exists user_id uuid;
create index if not exists invite_failures_user_idx on invite_failures (user_id);

-- Same as 16 apart from the limit.
create or replace function join_group(code text) returns text
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return 'wrong'; end if;
  delete from invite_failures where failed_at < now() - interval '10 minutes';
  if (select count(*) from invite_failures where user_id = auth.uid()) >= 10 then return 'wait'; end if;
  if exists (
    select 1 from group_invite g
     where g.code = upper(regexp_replace(coalesce(join_group.code, ''), '[^A-Za-z0-9]', '', 'g'))
  ) then
    insert into group_access (user_id) values (current_person()) on conflict do nothing;
    return 'ok';
  end if;
  insert into invite_failures (user_id) values (auth.uid());
  return 'wrong';
end $$;

-- Same as 16 apart from the limit.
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
  if (select count(*) from invite_failures where user_id = auth.uid()) >= 10 then return jsonb_build_object('status', 'wait'); end if;

  delete from link_codes where expires_at < now();
  select l.person_id, m.display_name into dst, dst_name
    from link_codes l join members m on m.user_id = l.person_id where l.code = clean;
  if dst is null then
    insert into invite_failures (user_id) values (auth.uid());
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

-- Anyone locked out right now can try again.
delete from invite_failures;

select 'Done. Wrong codes now only affect the device that enters them.' as result;
