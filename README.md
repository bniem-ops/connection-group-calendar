# Group Calendar

An installable shared calendar (PWA) for a small group. Members open it to see
what's coming up; a few admins add and edit events; anyone can opt in to push
reminders before events.

- **Frontend:** plain HTML/CSS/JS in `public/`, no build step. Deployed to GitHub Pages.
- **Backend:** Supabase (Postgres + Auth + Row Level Security).
- **Reminders:** standard Web Push, sent by a Supabase Edge Function every 5 minutes (`supabase/14_reminder_schedule.sql`).

No app store, no Firebase, no server to run. Target cost: $0.

---

## What's already done

- Full frontend: month grid, category filter toggles, event detail, admin sign-in,
  event editor with recurrence + per-event reminders, category manager, push opt-in/out.
- Service worker: offline shell + push handling.
- Database schema + RLS policies + seed data (`supabase/*.sql`).
- Reminder sender + GitHub Actions workflows (deploy + cron).
- Icons generated (`public/icons/`).
- **VAPID keys generated** — public key is already in `public/config.js`; the
  private key is in `SECRETS.local.txt` (gitignored — keep it safe).

## What you need to do (about 30–40 min)

Work top to bottom. Nothing here needs code changes except editing `public/config.js`.

### 1. Create the Supabase project
1. supabase.com → New project. Pick a region near the group. Save the DB password.
2. Project Settings → API. Copy **Project URL** and the **publishable** key (`sb_publishable_…`).
3. Authentication → Providers → **enable "Anonymous sign-ins"**.
4. Authentication → URL Configuration → add your future Pages URL (see step 4) and
   `http://localhost:8080` to **Redirect URLs**.

### 2. Run the SQL
Supabase → SQL Editor → New query. Run these files in order (paste contents, Run):
1. `supabase/01_schema.sql`
2. `supabase/02_policies.sql`
3. `supabase/03_seed.sql` — **edit the four admin emails first** (or add real ones
   later with `insert into admins (email) values ('someone@example.com');`).

### 3. Fill in `public/config.js`
Set these four values and save:
- `SUPABASE_URL` — from step 1
- `SUPABASE_ANON_KEY` — the publishable key from step 1
- `GROUP_TIMEZONE` — e.g. `"America/Chicago"` (all event times are in this zone)
- `APP_URL` — your Pages URL from step 4, no trailing slash

`VAPID_PUBLIC_KEY` and `ADMIN_EMAILS` are already set (adjust the email list to match
what you seeded — it's only a UI hint).

### 4. Put it on GitHub + enable Pages
```
cd group-calendar
git add -A && git commit -m "Configure for my project"
# create an empty repo on github.com, then:
git remote add origin https://github.com/<you>/group-calendar.git
git push -u origin main
```
Then on GitHub: **Settings → Pages → Source: GitHub Actions**. The "Deploy to GitHub
Pages" workflow runs on every push. Your URL will be
`https://<you>.github.io/group-calendar` — put that in `config.js` `APP_URL` and in
Supabase Redirect URLs (steps 1 & 3), commit, push again.

> Free GitHub Pages requires a **public** repo. The code and the Supabase *anon*
> key are safe to be public (RLS protects the data). If you want a private repo,
> deploy `public/` to Cloudflare Pages or Netlify instead — the app doesn't care.

### 5. Add the reminder job secrets
GitHub repo → Settings → Secrets and variables → Actions → New repository secret.
Add three (values are in `SECRETS.local.txt`):
- `SUPABASE_SECRET_KEY` — Supabase → Project Settings → API Keys → **secret** key (`sb_secret_…`, never share it)
- `VAPID_PRIVATE_KEY`
- `VAPID_SUBJECT` — `mailto:youremail@example.com`

These let you run the "Send reminders" workflow by hand as a backup. The regular
schedule runs in Supabase; see step 13.

### 6. Try it
- Open your Pages URL. Tap your picture (top right) → **Admin sign in**, enter a seeded admin email, click the link
  in your inbox. Add an event.
- Tap the bell, or your picture → **Event reminders**, to opt in (on iPhone: Share → Add to Home Screen first, open
  from the icon, then opt in).
- Install: browser menu → Install / Add to Home Screen. Share the plain URL with
  the group — they don't sign in.

### 7. (Optional) Push notifications for chat messages
The reminder cron can't do chat (15-min delay). Instead an Edge Function fires on
each new message. One-time setup:

```
npx supabase login
npx supabase link --project-ref <your-project-ref>
npx supabase functions deploy notify-message --no-verify-jwt
npx supabase secrets set \
  VAPID_PUBLIC_KEY=<public>  VAPID_PRIVATE_KEY=<private>  VAPID_SUBJECT=mailto:you@example.com \
  WEBHOOK_SECRET=<random string>  APP_URL=https://bniem-ops.github.io/connection-group-calendar
```
`VAPID_*` are the same values as the reminder job (`SECRETS.local.txt`).
`SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` are injected automatically.

Then fill the same `WEBHOOK_SECRET` (and, for another project, the address) into `supabase/06_chat_push.sql`
and run it (adds the `notify_chat` column + the trigger). Anyone who has tapped
**Event reminders** now also gets a push per message; the chat has a bell
toggle to opt out of just chat.

### 8. (Optional) Daily scripture log
Run `supabase/07_reactions.sql`, `supabase/08_chat_attach.sql`, then
`supabase/09_scripture.sql`. The last one adds a `readings` table; open a day on
the calendar and a **Scripture** block lets anyone log what they read (passage +
an optional note), visible to the whole group and live-updating.

### 9. (Optional) Let everyone add events
Run `supabase/10_open_events.sql`. It flips events from admin-only writes to:
anyone (no login) can add events and edit/delete **their own**; admins can still
edit/delete **anything**. The calendar stays publicly readable and categories
stay admin-only. Existing events (created_by = null) become admin-only to edit —
see the comment at the bottom of the file to reassign them.

### 10. (Optional) Sign-up sheet (snack, meal train, ...)
Run `supabase/12_signup_sheet.sql` (needs `04_rsvps.sql` first). Adds a
per-event rotation sheet, separate from RSVPs: claiming a slot doesn't answer
"are you coming," and each occurrence caps at a configurable number of slots
(2 by default). Turn it on for an event in the composer ("Sign-up sheet"
checkbox + a label like "Snack" and a slot count); it then shows on that
event's detail page, plus a quick-glance nudge ("Needs a Snack — Sep 23 →")
in the mobile day view and the desktop left rail whenever an upcoming week is
open. Admins can also assign a name directly (no app account needed) — see
the SQL file's header for the back-fill snippet if you already have a
schedule worked out.

### 11. Group invite code
Run `supabase/13_group_access.sql` after every other numbered script, once the
app is deployed. New devices must then enter the invite code (or open the invite
link) before they can read anything; people already using the app keep access.
The script's result shows the code. Admins can also copy the link or change the
code from **Admin** (behind your picture, top right) in the app.

To remove someone, change the code, then delete their row from `group_access`. Run
`supabase/19_removed_members.sql` once (after `16_devices.sql`) so that this also stops
chat messages and reminders on their devices. Its result lists everyone who has access.

### 12. Reading plans + reactions
Run `supabase/11_reading_plan.sql` (needs `09_scripture.sql` first), then
`supabase/15_reading_plans.sql` (needs `13_group_access.sql`; run it before
deploying the app version that uses it). Any number of plans can run at once.
Under **Reading → Plans**:

- Admins add and edit plans (type a line per day, or fill in a whole book).
- Anyone in the group can join. Each joined plan's passage shows under **Today**.
- Each plan has a **What we're learning** feed for posts about a day or the whole plan.
- Each day's passage links to bible.com, which opens the Bible app if it's installed
  and the browser if not. The translation is `BIBLE_VERSION` in `public/config.js`.
  A chapter range opens at its first chapter. Lines that aren't a passage get no link.
- A plan hides a week after its last day (`HIDE_AFTER_DAYS` in `public/lib/plans.js`).
  Nothing is deleted, and admins can still open it under "Hidden plans".

### 13. Scheduled reminders
Edge Functions → Deploy a new function → via editor, named `send-reminders`.
Paste `supabase/functions/send-reminders/index.ts`, deploy, and turn off JWT
verification. It uses the `VAPID_*` secrets from step 7. Then run
`supabase/14_reminder_schedule.sql`. **Admin** in the app shows when it last ran.

### 14. One person on several devices
Run `supabase/16_devices.sql` after every earlier script, before deploying the app
version that uses it. Re-run it after re-running any earlier script.

- **Add a device:** on one already in use, tap your picture → **Add another device**.
  Enter the code on the new one. Codes work once, for 15 minutes.
- **Combine duplicates:** same steps. Show the code on the device whose name you want
  to keep, and enter it on the other. Everything moves over; this can't be undone.
- **Lost the only device, or can't get at the old one:** an admin opens **Admin → Help
  someone add a device**, picks the person, and sends them the code (good for a day).
- **Admins:** signing in by email where you already have a name offers to join the two.
  Linking never makes a device an admin; that still takes the email sign-in.

### 15. Wrong codes only slow down whoever enters them
Run `supabase/17_join_limit.sql` after `16_devices.sql`, at any time. Before it, 30 wrong
codes from anyone stopped the whole group from joining for 10 minutes. Re-run it after
re-running 13 or 16.

### 16. Category colors you can tell apart
Run `supabase/18_category_colors.sql` at any time. It only changes categories still on
their original color; change any of them later in the app under Admin > Categories.

### 17. Replies and photos in chat
Run `supabase/20_chat_replies_photos.sql` after `16_devices.sql`, before deploying the app
version that uses it. It creates a private `chat-photos` storage bucket that only people in
the group can read. The app shrinks photos before sending, and uploads stop at 900 MB to
stay inside the free plan's 1 GB. The script's result shows how much is used, so re-run it
to check. Deleting a message deletes its photo.

### 18. Calendar subscriptions and single-date changes
Do all three before deploying the app version that uses them:

1. Run `supabase/21_calendar_feed.sql` (needs `16_devices.sql`).
2. Edge Functions → Deploy a new function → via editor, named `calendar-feed`. Paste
   `supabase/functions/calendar-feed/index.ts`, deploy, and turn off JWT verification.
   It needs no secrets.
3. Edge Functions → `send-reminders` → replace its code with the current
   `supabase/functions/send-reminders/index.ts` and deploy. The older version would
   remind people at the old time when a date moves.

**Single dates:** open a date of a repeating event, tap Edit, then **Just this date**.
Editing **Every date** lists the dates that differ, each with a way to put it back.

**Subscribing:** tap your picture → **Show these events in my own calendar**. Everyone
gets their own private link. It stops when they make a new one, or when their row is
removed from `group_access`. Calendar apps choose how often to check: iPhones follow their
Fetch New Data setting, and Google can take up to a day.

### 19. Addresses for Open in Maps
Run `supabase/22_place_address.sql` after `21_calendar_feed.sql`, just before deploying the
app version that uses it. No function needs redeploying. Events get an **Address** next to
**Where**: people see the name, and **Open in Maps** uses the address. Places used before
are offered while adding an event. Addresses stay out of reminders and subscribed calendars.

The script also splits events that had an address and a household name together in
**Where**. Its result lists every place before and after; the end of the file has a line
for fixing any that came out wrong.

---

## Local development

```
npm install
npm run serve        # http://localhost:8080  (localhost allows service workers + push)
```
You still need a real Supabase project and a filled-in `config.js`. To test the
reminder sender locally, copy `.env.example` to `.env.local`, fill it, then:
```
node --env-file=.env.local scripts/send-reminders.mjs
```

## Handy commands

| Command | What it does |
|---|---|
| `npm run serve` | Serve `public/` locally |
| `npm test` | Date and invite-code tests (no Supabase project needed) |
| `npm run build:vendor` | Rebuild `public/vendor/` after upgrading supabase-js or rrule |
| `npm run gen:vapid` | Regenerate VAPID keys (writes `SECRETS.local.txt`) |
| `npm run gen:icons` | Rebuild PNG icons from `public/icons/icon.svg` |
| `npm run send:reminders` | Run the reminder job once (needs env vars) |

## Project layout

```
public/                 the app (this is what GitHub Pages serves)
  index.html            markup + dialogs
  app.js                wiring / state
  config.js             <-- the only file you edit to configure
  sw.js                 service worker (offline + push)
  lib/                  supabase, tz, recurrence, events, pages, auth, push, calendar,
                        ui (icons, sheets, toasts, ask/confirm)
  fonts/                bundled typefaces + licence
  icons/
supabase/               SQL to run once, in numeric order
scripts/                node scripts (VAPID, icons, reminder sender, dev server)
.github/workflows/       deploy-pages.yml, reminders.yml
docs/architecture.md     design decisions, data model, known limits
docs/multiple-groups-plan.md  plan for supporting several groups (not scheduled)
```

When you change `app.js` or `styles.css`, raise the build number in both `sw.js`
(`BUILD`) and `index.html` (`?v=`), so installed phones never mix old and new
files. `npm test` fails if the two don't match.

## Known limitations (v1)

See `docs/architecture.md` for the full list. The main ones:
- **iPhone push** needs the app added to the Home Screen and permission granted;
  delivery is best-effort.
- **Reminders go out within about 5 minutes** of their set time.
- **Changing one date** covers its title, day, time, place, address and note. Category, reminders,
  RSVP and sign-up settings belong to the whole series.
