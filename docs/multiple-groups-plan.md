# Plan: more than one connection group

| | |
|---|---|
| **Authored** | January 1, 2027, by Claude for Brent |
| **Status** | Not scheduled. Nothing here has been built. |
| **Written against** | `main` at commit `786c9bf`, SQL scripts 01 to 16 |

**The short version.** Today the app holds exactly one group: everyone who gets in sees
the same calendar, chat and people. Supporting more means recording which group every
row belongs to, rewriting the database rules around that, and teaching the app and both
notification senders which group they are working for. The database rules are the
riskiest part, because a mistake there shows one group's chat to another.

**Before you start,** go through [Check what changed](#check-what-changed). Steps and
reasoning should age well. Table names, limits and prices may not.

## Do you need this?

For **one** other group, a separate copy of the app is probably less work: a second
repository, its own Supabase project, its own `config.js`, and the scripts run again.
Groups are then separated completely, with no new rules to get wrong. The costs are that
every update has to be applied twice, nobody can switch between groups in one app, and
Supabase's free plan allows two active projects (as of the authored date).

Build what follows if there will be three or more groups, if people need to be in two
at once, or if applying updates twice becomes a nuisance.

## What "done" looks like

- Each group has its own calendar, categories, reading plans, chat, invite code and admins.
- Nobody can read or change anything in a group they aren't in, even by calling the
  database directly instead of using the app.
- Group admins can add an admin and remove a member in the app, without a script.
- Notifications only reach people in the group they are about.
- The current group keeps its data, and nobody in it has to join again.

**Left out on purpose:** prayer requests (the app is for logistics, not a replacement for
talking to each other), paid backups, groups in different time zones, public sign-up for
new groups, and a church-wide admin screen.

## How it works on the authored date

| Area | On January 1, 2027 | Why it blocks a second group |
|---|---|---|
| Data | No table records a group | All rows land in one shared pool |
| Getting in | `group_invite` can hold only one row. `group_access` lists people, not which group | One code, one door |
| Access rule | `has_group_access()` takes no group | It answers "in or out", not "in which group" |
| Admins | `admins` is a list of emails, and `is_admin()` takes no group | An admin would control every group |
| Reminders | `scripts/reminders-core.mjs` sends each reminder to every active subscription | Group A would be reminded about group B's events |
| Chat pushes | `notify-message` sends to every active subscription except the sender's and muted people's | Group B would get group A's messages on their lock screens |
| App | The header text, app name and time zone are fixed in the code. Saved data on the phone uses one shared key | No notion of a current group |

With one group, `supabase/19_removed_members.sql` (added just after this plan) turns off
a removed person's notifications altogether. That is too blunt for someone who is still
in another group, so step 4 replaces it with a check per group.

## Recommended design

**1. A `groups` table, and a `group_id` on every group-owned row.** That includes child
rows such as RSVPs and reactions, even though their event or message already implies the
group. Every rule can then ask the same question, and it can be tested the same way.

**2. Links that can't cross groups.** Use foreign keys on the pair, for example
`(group_id, event_id)` pointing at `events (group_id, id)`. An RSVP in group A for an
event in group B then can't exist, whatever the rules or the app get wrong.

**3. People stay global; membership is per group.** Keep `members` as the person and
their name, so existing links to it survive. Turn `group_access` into `group_members`
(group, person, joined, removed, last read, chat muted). This allows one person in
several groups from the start, which would be painful to add later.

**4. Admins stay tied to an email sign-in, now per group.** Members have no password, and
a device code lets someone act as another person. Today those codes never carry admin
rights, which is worth keeping. So `admins` becomes `(group_id, email)`.

**5. Removing someone marks them removed.** Deleting the row would be simpler, but their
name would disappear from old messages and RSVPs.

### Tables

| Gets a `group_id` | Stays per person or system-wide |
|---|---|
| `categories`, `events`, `event_reminders`, `event_exceptions`, `rsvps`, `event_signups` | `members` |
| `messages`, `message_reactions` | `push_subscriptions` (the senders look up membership) |
| `reading_plans`, `reading_plan_days`, `reading_plan_members`, `readings`, `reading_reactions` | `linked_devices`, `link_codes`, `invite_failures` |
| `admins`, `group_invite`, `group_members` (was `group_access`) | `notification_log`, `reminder_secret`, `reminder_status` |

Any table added after the authored date needs a place in this list too.

## Steps

Steps 1 to 3 belong together. Don't let a second group in before step 6 passes.

### 1. Add groups to the database

Write this as the next free numbered script, in one transaction, so a failure changes
nothing.

- Create `groups` (id, name, subtitle, meeting category, created) with the current group
  as its first row. The header text and meeting category move here from the code.
- Add `group_id` to the tables above, fill it with the current group, then make it required.
- Add the pair foreign keys, including the optional links: an event's category, a
  message's attached event, and a reading's plan. When an optional target is deleted,
  clear only that link, not `group_id`.
- Fill a missing `group_id` with a trigger: from the parent row, or from the person's
  only group. This keeps phones still running the old app version working. Refuse any
  change to `group_id` after a row is created.
- Move `last_read_at` and `chat_muted` from `members` to `group_members`. Keep the old
  columns until old app versions are gone.
- Index `group_id` on the large tables.

Done when row counts match before and after, and the current app version still works.

### 2. Rewrite the access rules

- Replace `has_group_access()` with a check for one group, which also requires that the
  person hasn't been removed. Use it in the "group access required" rule on every table.
- Replace `is_admin()` with `is_admin(group_id)`, then **drop the version with no group**.
  Any rule that was missed then fails loudly instead of making someone an admin everywhere.
- Let people see names only for those who share a group with them, including removed people.
- Keep "you" as `current_person()`, not `auth.uid()`. See script 16.
- Scripts 13, 16 and 17 replace each other's functions when re-run. Say in the new
  script's header that re-running any of them undoes this one.

### 3. Update joining, device linking and admin tools

- `join_group` finds the group from the code and returns it. Codes must be unique across
  groups. Keep the wrong-code limit per device, as in script 17.
- **Device codes need care.** Today an admin can make a code for anybody and so act as
  them. With groups, an admin of A could make one for someone who is also in B, and read
  B. Allow it only when that admin runs every group the person is in. Everyone else
  makes their own code on a device they already use.
- `merge_person` must combine memberships. If either copy was removed from a group, keep
  it removed, or linking a device becomes a way back in.
- Add `add_admin`, `remove_admin` and `remove_member`, each checking the caller is an
  admin of that group. Refuse to remove a group's last admin.
- `remove_member` should also change the invite code. A removed person can otherwise come
  back with the old code from a new browser, which looks like a new person.
- Add `create_group(name, admin_email)`, run by hand from the SQL editor. It creates the
  group, its invite code, its first admin and the starter categories.

### 4. Fix both notification senders

- Reminders: send each event only to current members of that event's group.
- Chat: send only to current members of the message's group, using that group's mute setting.
- Remove the triggers from script 19, which these checks replace.
- Put the group in the notification's link, so tapping it opens the right group.
- Read all rows in pages. Supabase returns at most 1,000 rows per request without any
  warning, and the reminder job reads whole tables. With several groups it would quietly
  skip reminders.

Deploy these before the second group exists. The reminder function is generated: change
`scripts/`, then run `npm run build:vendor`.

### 5. Update the app

- Keep a current group. Ask for that group's rows in every query: the rules allow all of
  a person's groups, so without this, two groups would show mixed together.
- Keep the saved calendar and category filters separately for each group, and clear them
  when access is lost.
- Show the group's name and details in the header, from `groups`.
- Add a group switcher, shown only to people in more than one group.
- In **Admin**, add "Add an admin" (by email) and "Remove from group". Ask the database
  whether someone is an admin, instead of reading the `admins` list as the app does now.
- Ignore live updates for other groups. Supabase applies access rules to live inserts and
  edits but not to deletes, which reach everyone with only the row's id. For reactions
  that id includes the person's id and the emoji, though no name or message text. If that
  is too much, switch those updates to a private channel per group.

### 6. Prove the groups are separate

Extend the existing tests, which run the real SQL files in a throwaway database
(`test/devices.test.mjs` is the model). Use two groups, plus one person in both.

- For **every** table, a member and an admin of A try to read, add, change and delete in
  B. All must fail. Read the table list from the database, so a new table without rules
  fails the test.
- A row in A can't point at anything in B, or be moved to B.
- A removed member loses access on every linked device and gets no notifications.
- An admin of A can't use a device code to reach B.
- Reminders and chat pushes for A reach nobody who is only in B.
- The migration, run on a filled-in single group, loses nothing.

Then try it with two browsers against a separate Supabase project, not the live one.

### 7. Get Supabase ready for a room full of people

- **Joining on church Wi-Fi.** New sign-ins are limited to 30 an hour per network, and
  everyone on the Wi-Fi counts as one network. Raise it under Authentication > Rate Limits
  to more than the largest group expected to join at once.
- **Admin sign-in emails.** Supabase's built-in email only delivers to people on your own
  Supabase team, and sends 2 an hour. Admins from other groups won't get their link until
  you set up your own email provider (custom SMTP). Check whether that was already done.
- **Pausing.** A free project can be paused after a week without activity. Decide
  whether that matters once other groups depend on it.

### 8. Try it with one other group

1. Deploy in this order: database script, both notification functions, then the app.
2. Check the current group first: same events, chat history, names and admins.
3. Create the second group and have its leader join, sign in as admin and share the code.
4. Have a few people join on church Wi-Fi at the same time.
5. Run it for about four weeks. Ask what confused them, and check that nobody saw or was
   notified about the other group.
6. Fix what they found before inviting a third group.

If anything leaks between groups, change the second group's code and remove its members
while you fix it. The current group can carry on.

## Decisions to make then

| Question | Suggested answer |
|---|---|
| Can someone be in two groups? | Yes. Design for it now, even if few people use it |
| Who can create a group? | Only the app's owner, by script, until there are many |
| Can the app's owner read every group's chat in the app? | No. Anyone with the Supabase login still can, so tell other groups that |
| What about church-wide events? | Copy them into each group at first. Shared events are a separate project |

## Check what changed

Everything here was true on **January 1, 2027**. Recheck it first.

**In this repository**

- [ ] Pull request #7 was open, not merged. It adds `supabase/17_join_limit.sql`, reading
      in pages (`public/lib/pages.js`) and a `MEETING_CATEGORY` setting. This plan assumes
      all three exist.
- [ ] Are there scripts after 17, or new tables? Add them to the table list above.
- [ ] Chat photos, chat replies, editing one date of a repeating event, and a calendar
      people can subscribe to were planned but not built. If they exist now, photo storage
      needs group rules, and each group needs its own calendar link.
- [ ] Does the live database match the scripts? This plan was written from the files, not
      from the live project.

**At Supabase**

| Fact on the authored date | Source |
|---|---|
| 30 anonymous sign-ins an hour per network; 2 built-in emails an hour | [Auth rate limits](https://supabase.com/docs/guides/auth/rate-limits) |
| Built-in email only reaches your Supabase team; 30 an hour to start with your own provider | [Custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp) |
| Free plan: two active projects, 500 MB database, 200 live connections at once, pausing after a week of inactivity. Pro: from $25 a month | [Pricing](https://supabase.com/pricing) |
| Access rules don't apply to live delete events | [Postgres Changes](https://supabase.com/docs/guides/realtime/postgres-changes) |

The live-connection limit is the one to watch for a whole church: each open copy of the
app uses one, so about 200 people could have it open at once on the free plan.
