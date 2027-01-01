-- Connection Group Calendar - several reading plans, with sign-ups
-- Run after 11_reading_plan.sql and 13_group_access.sql, and BEFORE the app
-- version that uses it goes live. Safe to re-run. Nothing is deleted.
--
-- Adds who has joined each plan, and ties a logged reading to a plan and day.
-- Plans themselves are created in the app (Reading > Plans, as an admin).

create table if not exists reading_plan_members (
  plan_id   uuid not null references reading_plans(id) on delete cascade,
  user_id   uuid not null references members(user_id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (plan_id, user_id)
);

-- kind 'reading' is a logged passage. 'reflection' is something learned from a
-- plan as a whole: it shows in the plan, but never counts as a day read.
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'readings' and column_name = 'plan_id'
  ) then
    alter table readings
      add column plan_id  uuid references reading_plans(id) on delete set null,
      add column plan_day int check (plan_day >= 1),
      add column kind     text not null default 'reading' check (kind in ('reading', 'reflection'));

    -- First run only: readings that match an existing plan's passage for that
    -- date count toward it, and whoever logged them starts out signed up.
    update readings r set plan_id = p.id, plan_day = d.day_index
      from reading_plans p join reading_plan_days d on d.plan_id = p.id
     where p.is_active
       and r.reading_date = p.starts_on + (d.day_index - 1)
       and lower(trim(r.reference)) = lower(trim(d.reference));
    insert into reading_plan_members (plan_id, user_id)
      select distinct plan_id, user_id from readings where plan_id is not null
      on conflict do nothing;
  end if;
end $$;
create index if not exists readings_plan_idx on readings (plan_id) where plan_id is not null;

-- Deleting a plan keeps people's logged readings but not its reflections,
-- which would have nowhere to show.
create or replace function delete_plan_reflections() returns trigger
language plpgsql set search_path = public as $$
begin
  delete from readings where plan_id = old.id and kind = 'reflection';
  return old;
end $$;
drop trigger if exists reading_plans_delete_reflections on reading_plans;
create trigger reading_plans_delete_reflections
  before delete on reading_plans
  for each row execute function delete_plan_reflections();

alter table reading_plan_members enable row level security;

drop policy if exists "group access required" on reading_plan_members;
create policy "group access required" on reading_plan_members as restrictive for all
  using ((select has_group_access())) with check ((select has_group_access()));

drop policy if exists "read plan members" on reading_plan_members;
create policy "read plan members" on reading_plan_members for select
  using (auth.uid() is not null);

-- You sign up (and leave) as yourself; an admin can remove anyone.
drop policy if exists "join plan" on reading_plan_members;
create policy "join plan" on reading_plan_members for insert
  with check (user_id = auth.uid());

drop policy if exists "leave plan" on reading_plan_members;
create policy "leave plan" on reading_plan_members for delete
  using (user_id = auth.uid() or is_admin());

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'reading_plan_members'
  ) then
    execute 'alter publication supabase_realtime add table reading_plan_members';
  end if;
end $$;

-- Shows every plan and how many people are in it (empty if there are none yet).
select p.name, p.starts_on,
       (select count(*) from reading_plan_days d where d.plan_id = p.id)    as days,
       (select count(*) from reading_plan_members m where m.plan_id = p.id) as people
  from reading_plans p order by p.starts_on;
