// Admin authentication (magic link) + anonymous session for push subscribers.

import { supabase } from "./supabase.js";
import { createClient } from "../vendor/supabase-js.js";
import { APP_URL, SUPABASE_URL, SUPABASE_ANON_KEY } from "../config.js";

// This browser's own anonymous sign-in, kept aside while an admin is signed in
// so that signing out returns to the same person instead of making a new one.
const DEVICE_KEY = "gc.device.v1";
function keepDevice(session) {
  if (!session || !session.user || !session.user.is_anonymous) return;
  const { access_token, refresh_token } = session;
  try { localStorage.setItem(DEVICE_KEY, JSON.stringify({ uid: session.user.id, access_token, refresh_token })); } catch { /* ignore */ }
}
function keptDevice() {
  try { return JSON.parse(localStorage.getItem(DEVICE_KEY)); } catch { return null; }
}

export async function getSession() {
  const { data } = await supabase.auth.getSession();
  keepDevice(data.session);
  return data.session;
}

export function onAuthChange(cb) {
  return supabase.auth.onAuthStateChange((_event, session) => { keepDevice(session); cb(session); });
}

export async function sendMagicLink(email) {
  const redirect = APP_URL && !APP_URL.startsWith("TODO") ? APP_URL : location.origin + location.pathname;
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: { emailRedirectTo: redirect },
  });
  if (error) throw error;
}

export async function signOut() {
  await supabase.auth.signOut({ scope: "local" });   // other devices stay signed in
  const kept = keptDevice();
  if (!kept) return;
  const { error } = await supabase.auth.setSession(kept);
  // Only forget it if the server refused it, not because we're offline.
  if (error && error.status >= 400 && error.status < 500) localStorage.removeItem(DEVICE_KEY);
}

// A second client acting as the kept-aside sign-in, or null if there isn't one.
export async function deviceClient() {
  const kept = keptDevice();
  if (!kept) return null;
  const client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: "gc-device" },
  });
  const { data, error } = await client.auth.setSession(kept);
  if (error || !data.session) return null;
  keepDevice(data.session);   // the refresh token may have been replaced
  return { client, uid: kept.uid };
}

// Anonymous session so a push subscription row can be tied to (and only
// managed by) this device. No-op if already signed in (anon or admin).
export async function ensureAnonSession() {
  const session = await getSession();
  if (session) return session;
  const { data, error } = await supabase.auth.signInAnonymously();
  if (error) throw error;
  return data.session;
}

// Is this session a real (non-anonymous) email login? That plus being on the
// server admin list is what unlocks editing. The server still enforces it.
export function isEmailUser(session) {
  return !!session && !session.user.is_anonymous && !!session.user.email;
}
