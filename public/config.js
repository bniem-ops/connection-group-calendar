// ---------------------------------------------------------------------------
// Group Calendar configuration.
// Everything in here is safe to commit and ship to the browser.
// Fill in the four TODO values, commit, and the app + reminder job both use them.
// ---------------------------------------------------------------------------

// Supabase project URL, e.g. "https://abcdefgh.supabase.co"
// Supabase dashboard > Project Settings > API > Project URL
export const SUPABASE_URL = "https://lrsekqkvxrxxotpxdaym.supabase.co";

// Supabase publishable key (sb_publishable_..., NOT the secret one). It replaced
// the old "anon" key and is meant to be public.
// Supabase dashboard > Project Settings > API Keys
export const SUPABASE_ANON_KEY = "sb_publishable_yXHcvSIIi7a1ZnUZ0Qj1DA_Kl0HuDH5";

// VAPID public key for Web Push. Run `npm run gen:vapid` and paste the
// "Public key" it prints here.
export const VAPID_PUBLIC_KEY = "BGoHxE9HONx-MZE-jnNfNhpO6GpcQScCS9Va5ARZPMQM0L-gyurdWYFg6-WzzRIg5U1jOs6XRCwYJ6Nw5k-Lneg";

// The single timezone the whole group's events are expressed in.
// IANA name, e.g. "America/New_York", "America/Chicago", "Europe/London".
export const GROUP_TIMEZONE = "America/New_York";

// The deployed URL of this app, no trailing slash. Used for notification
// deep links. e.g. "https://bniem-ops.github.io/connection-group-calendar"
export const APP_URL = "https://bniem-ops.github.io/connection-group-calendar";

// Shown in the sign-in dialog as a hint only. The real enforcement is the
// `admins` table + RLS in Supabase - editing this list changes nothing on the
// server.
export const ADMIN_EMAILS = [
  "brentcniemerski@gmail.com",
  "ebniemerski@gmail.com",
];

// The category your regular meetings use. The header ("Tuesdays 6:45 PM") is read
// from the upcoming events in it, so it can't fall out of date.
export const MEETING_CATEGORY = "Weekly C-Group";

// The translation readings open in on bible.com. To change it, open any chapter
// there in the one you want and copy both parts from the address:
// bible.com/bible/59/GEN.1.ESV is id 59, name "ESV". (NIV is 111, NLT is 116.)
export const BIBLE_VERSION = { id: 59, name: "ESV" };

// Reminder offsets (minutes before start) pre-filled on a new event.
export const DEFAULT_REMINDER_OFFSETS = [1440, 60];
