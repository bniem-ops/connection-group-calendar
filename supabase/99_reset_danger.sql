-- DANGER: drops every Group Calendar table and all its data.
-- Only use this if you want to start the schema over from scratch.
-- Chat photos are files, so this can't delete them: empty the `chat-photos`
-- bucket first, in the dashboard under Storage.

select cron.unschedule(jobname) from cron.job where jobname in ('send-reminders', 'trim-cron-history');
drop table if exists calendar_links     cascade;
drop table if exists link_codes         cascade;
drop table if exists linked_devices     cascade;
drop table if exists reminder_secret    cascade;
drop table if exists reminder_status    cascade;
drop table if exists invite_failures    cascade;
drop table if exists group_access       cascade;
drop table if exists group_invite       cascade;
drop table if exists event_signups      cascade;
drop table if exists reading_reactions  cascade;
drop table if exists reading_plan_members cascade;
drop table if exists reading_plan_days  cascade;
drop table if exists reading_plans      cascade;
drop table if exists readings           cascade;
drop table if exists message_reactions  cascade;
drop table if exists messages           cascade;
drop table if exists rsvps              cascade;
drop table if exists members            cascade;
drop table if exists notification_log   cascade;
drop table if exists push_subscriptions cascade;
drop table if exists event_exceptions   cascade;
drop table if exists event_reminders    cascade;
drop table if exists events             cascade;
drop table if exists categories         cascade;
drop table if exists admins             cascade;
drop function if exists calendar_link(boolean) cascade;
drop function if exists calendar_feed(text) cascade;
drop function if exists reset_moved_reminders() cascade;
drop function if exists link_device(text, boolean, text) cascade;
drop function if exists merge_person(uuid, uuid) cascade;
drop function if exists on_access_given() cascade;
drop function if exists on_access_removed() cascade;
drop function if exists stop_removed_notifications() cascade;
drop function if exists create_link_code(uuid) cascade;
drop function if exists current_person() cascade;
drop function if exists join_group(text) cascade;
drop function if exists new_invite_code() cascade;
drop function if exists has_group_access() cascade;
drop function if exists is_admin()      cascade;
drop function if exists set_updated_at() cascade;
drop function if exists check_signup_capacity() cascade;
drop function if exists delete_plan_reflections() cascade;
drop function if exists check_message_photo() cascade;
drop function if exists chat_photos_have_room() cascade;
