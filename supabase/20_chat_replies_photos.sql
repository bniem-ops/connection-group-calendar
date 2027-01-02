-- Connection Group Calendar - replies and photos in chat
-- Run after 16_devices.sql, and BEFORE the app version that uses it goes live.
-- Safe to re-run.
--
-- Photos live in a private storage bucket. There is no public address for them:
-- a browser has to be in the group to load one, exactly like a message. The app
-- shrinks each photo first (about 0.3 MB, which also drops the location a phone
-- saves in it), and uploads stop at 900 MB so the free plan's 1 GB is never
-- passed. That's roughly 3,000 photos.

alter table messages add column if not exists reply_to   uuid references messages(id) on delete set null;
alter table messages add column if not exists photo_path text;
alter table messages add column if not exists photo_w    int check (photo_w between 1 and 10000);
alter table messages add column if not exists photo_h    int check (photo_h between 1 and 10000);
create index if not exists messages_reply_idx on messages (reply_to)   where reply_to   is not null;
create index if not exists messages_photo_idx on messages (photo_path) where photo_path is not null;

-- A message can only point at a photo its sender uploaded. Otherwise someone
-- could claim another person's photo and then delete it.
create or replace function check_message_photo() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.photo_path is not null
     and (tg_op = 'INSERT' or new.photo_path is distinct from old.photo_path)
     and split_part(new.photo_path, '/', 1) is distinct from current_person()::text then
    raise exception 'permission denied: not your photo';
  end if;
  return new;
end $$;
drop trigger if exists messages_photo_check on messages;
create trigger messages_photo_check before insert or update of photo_path on messages
  for each row execute function check_message_photo();

-- The bucket: private, JPEG only, 2 MB a photo.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('chat-photos', 'chat-photos', false, 2097152, array['image/jpeg'])
on conflict (id) do update set public = excluded.public,
  file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create or replace function chat_photos_have_room() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(sum((metadata->>'size')::bigint), 0) < 900 * 1024 * 1024
    from storage.objects where bucket_id = 'chat-photos';
$$;

-- Files are named <person id>/<random id>.jpg.
drop policy if exists "group reads chat photos" on storage.objects;
create policy "group reads chat photos" on storage.objects for select
  using (bucket_id = 'chat-photos' and (select public.has_group_access()));

drop policy if exists "add own chat photo" on storage.objects;
create policy "add own chat photo" on storage.objects for insert
  with check (bucket_id = 'chat-photos' and (select public.has_group_access())
    and split_part(name, '/', 1) = (select public.current_person())::text
    and (select public.chat_photos_have_room()));

-- The message decides whose photo it is, because combining two people moves
-- their messages but can't rename files. The folder covers unsent leftovers.
drop policy if exists "delete own chat photo or admin" on storage.objects;
create policy "delete own chat photo or admin" on storage.objects for delete
  using (bucket_id = 'chat-photos' and (select public.has_group_access()) and (
    (select public.is_admin())
    or split_part(name, '/', 1) = (select public.current_person())::text
    or exists (select 1 from public.messages m
                where m.photo_path = objects.name and m.user_id = (select public.current_person()))));

-- How much space photos take. Should say public = false.
select b.id, b.public, count(o.id) as photos,
       pg_size_pretty(coalesce(sum((o.metadata->>'size')::bigint), 0)) as used
  from storage.buckets b left join storage.objects o on o.bucket_id = b.id
 where b.id = 'chat-photos' group by b.id, b.public;
