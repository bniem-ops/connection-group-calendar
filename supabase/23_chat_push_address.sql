-- Connection Group Calendar - point chat notifications at the right address
-- Run after 06_chat_push.sql. Safe to re-run. Nothing to deploy, no keys to paste.
--
-- Before: the trigger from 06 called an address that doesn't exist ("Could not
--         resolve hostname"), so no chat message ever notified anyone.
-- After:  it calls this project. Only the address changes; the secret already
--         saved in the trigger stays as it is.
--
-- Ends with a test call that carries no message, so nobody gets a notification.

do $$
declare
  good constant text := 'https://lrsekqkvxrxxotpxdaym.supabase.co/functions/v1/notify-message';
  fn  oid;
  def text;
  key text;
begin
  select tgfoid into fn from pg_trigger
   where tgrelid = 'public.messages'::regclass and tgname = 'on_message_created';
  if fn is null then raise exception 'The chat trigger is missing. Nothing was changed.'; end if;

  def := pg_get_functiondef(fn);
  key := substring(def from $re$'x-webhook-secret'\s*,\s*'([^']+)'$re$);
  if key is null or def !~ $re$url\s*:=\s*'[^']*'$re$ then
    raise exception 'The chat trigger looks different than expected. Nothing was changed.';
  end if;

  execute regexp_replace(def, $re$url\s*:=\s*'[^']*'$re$, format('url := %L', good));
  perform net.http_post(
    url := good, body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-webhook-secret', key),
    timeout_milliseconds := 30000);
end $$;

select 'Address fixed' as done;

-- Wait 10 seconds, then run this on its own. 200 {"skipped":true} means the
-- function accepted the call; 403 forbidden means the two secrets don't match.
--   select status_code, coalesce(content, error_msg) as reply from net._http_response
--    where coalesce(content, '') !~ '^\{"sent":\d+\}$' order by created desc limit 1;
