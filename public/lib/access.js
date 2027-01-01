// Group invite code (supabase/13_group_access.sql). The database does the
// enforcing; this only decides whether to show the "enter your code" screen.

import { supabase } from "./supabase.js";
import { APP_URL } from "../config.js";

// true unless the server says this session has not joined. Any error (script
// not run yet, offline) falls through to the normal load, which reports it.
export async function hasGroupAccess() {
  const { data, error } = await supabase.rpc("has_group_access");
  return error ? true : data !== false;
}

// -> "ok" | "wrong" | "wait"
export async function joinGroup(code) {
  const { data, error } = await supabase.rpc("join_group", { code });
  if (error) throw error;
  return data;
}

// Admins only; null when the script hasn't been run.
export async function fetchInviteCode() {
  const { data, error } = await supabase.from("group_invite").select("code").maybeSingle();
  return error || !data ? null : data.code;
}

export async function newInviteCode() {
  const { data, error } = await supabase.rpc("new_invite_code");
  if (error) throw error;
  return data;
}

export const inviteLink = (code) => `${APP_URL}/#join=${encodeURIComponent(code)}`;

// Reads the code from an invite link and removes it from the address bar.
export function takeCodeFromUrl() {
  const m = /^#join=(.+)$/.exec(location.hash);
  if (!m) return "";
  history.replaceState(null, "", location.pathname + location.search);
  try { return decodeURIComponent(m[1]); } catch { return ""; }
}

// When the scheduled reminder job last ran. Admins only; null if it never has.
export async function fetchReminderLastRun() {
  const { data, error } = await supabase.from("reminder_status").select("last_run_at").maybeSingle();
  return error || !data || !data.last_run_at ? null : new Date(data.last_run_at);
}
