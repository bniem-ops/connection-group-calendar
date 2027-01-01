// Data access + realtime for the daily scripture reading log (`readings`).

import { supabase } from "./supabase.js";

// Pin the members join to the user_id FK explicitly - cheap insurance against
// the "more than one relationship" ambiguity that bit the chat query.
const COLS =
  "id, user_id, reading_date, reference, note, plan_id, plan_day, kind, created_at, updated_at, " +
  "members!readings_user_id_fkey(display_name)";

// Supabase returns at most 1000 rows per request, and a few people on a few
// plans pass that within months. make() builds a fresh query for each page.
const PAGE = 1000;
async function fetchAll(make) {
  const out = [];
  for (;;) {
    const { data, error } = await make().range(out.length, out.length + PAGE - 1);
    if (error) throw error;
    out.push(...(data || []));
    if (!data || data.length < PAGE) return out;
  }
}

// Whole log, newest day first, oldest entry first within a day. The client
// buckets by reading_date, same as it does for RSVPs.
export async function fetchReadings() {
  const data = await fetchAll(() => supabase
    .from("readings")
    .select(COLS)
    .order("reading_date", { ascending: false })
    .order("created_at", { ascending: true })
    .order("id"));
  return data.map((r) => ({
    ...r,
    display_name: r.members ? r.members.display_name : null,
  }));
}

// row: { user_id, reading_date, reference, note?, plan_id?, plan_day?, kind? }
export async function addReading(row) {
  const { data, error } = await supabase
    .from("readings")
    .insert(row)
    .select("id, user_id, reading_date, reference, note, plan_id, plan_day, kind, created_at")
    .single();
  if (error) throw error;
  return data;
}

// patch: { reference?, note? }
export async function updateReading(id, patch) {
  const { error } = await supabase.from("readings").update(patch).eq("id", id);
  if (error) throw error;
}

export async function deleteReading(id) {
  const { error } = await supabase.from("readings").delete().eq("id", id);
  if (error) throw error;
}

// ---- reading plans ----
// Every plan with its days and who has joined. The date for day N is
// starts_on + (N - 1) - derived on the client (lib/plans.js), never stored.
export async function fetchPlans() {
  const { data, error } = await supabase
    .from("reading_plans")
    .select("id, name, subtitle, starts_on, is_active, " +
      "reading_plan_days(day_index, reference), reading_plan_members(user_id)")
    .order("starts_on", { ascending: true })
    .order("created_at", { ascending: true });
  if (error) throw error;
  return (data || []).map(({ reading_plan_days: days, reading_plan_members: members, ...p }) => ({
    ...p,
    days: (days || []).sort((a, b) => a.day_index - b.day_index),
    people: (members || []).map((m) => m.user_id),
  }));
}

export async function joinPlan(userId, planId) {
  const { error } = await supabase.from("reading_plan_members").insert({ plan_id: planId, user_id: userId });
  if (error && error.code !== "23505") throw error; // ignore "already joined"
}

export async function leavePlan(userId, planId) {
  const { error } = await supabase.from("reading_plan_members").delete().match({ plan_id: planId, user_id: userId });
  if (error) throw error;
}

// Admin only (RLS-enforced). fields: { name, subtitle, starts_on }.
// passages: one reference per day, or null to leave the days alone.
export async function savePlan(id, fields, passages) {
  let planId = id;
  if (id) {
    // .select().single() so a refused edit is an error, not a silent no-op.
    const { error } = await supabase.from("reading_plans").update(fields).eq("id", id).select("id").single();
    if (error) throw error;
  } else {
    const { data, error } = await supabase.from("reading_plans").insert(fields).select("id").single();
    if (error) throw error;
    planId = data.id;
  }
  if (passages) {
    const rows = passages.map((reference, i) => ({ plan_id: planId, day_index: i + 1, reference }));
    const { error } = await supabase.from("reading_plan_days").upsert(rows);
    if (error) {
      if (!id) await supabase.from("reading_plans").delete().eq("id", planId);
      throw error;
    }
    if (id) {
      const { error: e2 } = await supabase.from("reading_plan_days").delete()
        .eq("plan_id", planId).gt("day_index", rows.length);
      if (e2) throw e2;
    }
  }
  return planId;
}

export async function deletePlan(id) {
  const { error } = await supabase.from("reading_plans").delete().eq("id", id).select("id").single();
  if (error) throw error;
}

// ---- emoji reactions (same model as chat's message_reactions) ----
export async function fetchReadingReactions() {
  return fetchAll(() => supabase
    .from("reading_reactions")
    .select("reading_id, user_id, emoji")
    .order("reading_id").order("user_id").order("emoji"));
}

export async function addReadingReaction(userId, readingId, emoji) {
  const { error } = await supabase
    .from("reading_reactions")
    .insert({ reading_id: readingId, user_id: userId, emoji });
  if (error && error.code !== "23505") throw error; // ignore "already reacted"
}

export async function removeReadingReaction(userId, readingId, emoji) {
  const { error } = await supabase
    .from("reading_reactions")
    .delete()
    .match({ reading_id: readingId, user_id: userId, emoji });
  if (error) throw error;
}

// Live changes to the log, its reactions and plan sign-ups. The callback gets the raw
// postgres_changes payload; branch on `p.table`. Returns an unsubscribe fn.
export function subscribeReadings(onChange) {
  const ch = supabase
    .channel("group-readings")
    .on("postgres_changes", { event: "*", schema: "public", table: "readings" },
      (p) => onChange && onChange(p))
    .on("postgres_changes", { event: "*", schema: "public", table: "reading_reactions" },
      (p) => onChange && onChange(p))
    .on("postgres_changes", { event: "*", schema: "public", table: "reading_plan_members" },
      (p) => onChange && onChange(p))
    .subscribe();
  return () => supabase.removeChannel(ch);
}
