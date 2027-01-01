-- Connection Group Calendar - run event reminders from Supabase
-- Run after 13_group_access.sql and after deploying the Edge Function
-- `send-reminders` with JWT verification turned OFF. Safe to re-run.
--
-- Calls the function every 5 minutes. Replaces the GitHub Actions schedule,
-- which started hours apart and switches off after 60 quiet days.

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Shared secret between this schedule and the function. Generated here, so
-- there is nothing to copy. No policies: app users can't read it.
create table if not exists reminder_secret (
  id     boolean primary key default true check (id),
  secret text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
);
alter table reminder_secret enable row level security;
insert into reminder_secret default values on conflict do nothing;

-- Last successful run, shown to admins in the app.
create table if not exists reminder_status (
  id          boolean primary key default true check (id),
  last_run_at timestamptz
);
alter table reminder_status enable row level security;
insert into reminder_status default values on conflict do nothing;

drop policy if exists "admins read reminder status" on reminder_status;
create policy "admins read reminder status" on reminder_status for select using (is_admin());

grant select on reminder_secret to service_role;
grant select, update on reminder_status to service_role;
grant select on reminder_status to authenticated;

-- Scheduling the same name again replaces the job.
select cron.schedule('send-reminders', '*/5 * * * *', $job$
  select net.http_post(
    url     := 'https://lrsekqkvxrxxotpxdaym.supabase.co/functions/v1/send-reminders',
    headers := jsonb_build_object('Content-Type', 'application/json',
                                  'x-reminder-secret', (select secret from public.reminder_secret)),
    body    := '{}'::jsonb,
    timeout_milliseconds := 30000
  );
$job$);

-- Supabase keeps a row per run forever; keep two weeks.
select cron.schedule('trim-cron-history', '0 9 * * *', $job$
  delete from cron.job_run_details where end_time < now() - interval '14 days';
$job$);

select jobname, schedule, active from cron.job order by jobname;
