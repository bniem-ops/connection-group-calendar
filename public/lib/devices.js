// One person on several devices (supabase/16_devices.sql). Each browser keeps
// its own sign-in; the database says which person that sign-in acts as.

import { supabase } from "./supabase.js";
import { deviceClient, getSession } from "./auth.js";

const WHO_KEY = "gc.person.v1";       // { uid, person } from the last answer
const ASKED_KEY = "gc.adminlink.v1";  // sign-in pairs we've already asked about

// The member id for a session. Falls back to the last known answer when
// offline, and to the sign-in id itself if the script hasn't been run.
export async function personFor(session) {
  const uid = session && session.user ? session.user.id : null;
  if (!uid) return null;
  let known = null;
  try { known = JSON.parse(localStorage.getItem(WHO_KEY)); } catch { /* ignore */ }
  const { data, error } = await supabase.rpc("current_person");
  if (error || !data) return known && known.uid === uid ? known.person : uid;
  try { localStorage.setItem(WHO_KEY, JSON.stringify({ uid, person: data })); } catch { /* ignore */ }
  return data;
}

// A one-time code for linking another device. personId: admins only.
export async function createLinkCode(personId, client = supabase) {
  const { data, error } = await client.rpc("create_link_code", personId ? { for_person: personId } : {});
  if (error) throw error;
  return data;
}

// -> { status: "preview" | "ok" | "same" | "wrong" | "wait", name, moves }
export async function useLinkCode(code, confirm = false, client = supabase) {
  const args = { code, confirm };
  if (confirm) args.push_endpoint = await pushEndpoint();
  const { data, error } = await client.rpc("link_device", args);
  if (error) throw error;
  return data;
}

async function pushEndpoint() {
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg && (await reg.pushManager.getSubscription());
    return sub ? sub.endpoint : null;
  } catch { return null; }
}

// Device codes are 8 letters from G to Z, which an invite code never is.
export const isLinkCode = (text) => /^[G-Z]{8}$/i.test(String(text).replace(/[^A-Za-z0-9]/g, ""));
export const prettyCode = (code) => `${code.slice(0, 4)}-${code.slice(4)}`;

// Everyone in the group, for an admin picking who to help.
export async function fetchPeople() {
  const { data, error } = await supabase
    .from("members").select("user_id, display_name, created_at, last_read_at").order("display_name");
  if (error) throw error;
  return data || [];
}

// Signing in as an admin swaps this browser to the email's own id. If the
// browser was already somebody, returns { from, to, join } so the app can offer
// to make them one person. Null when there's nothing to offer.
export async function adminLinkOffer() {
  const session = await getSession();
  const device = await deviceClient();
  if (!session || !device) return null;
  const pair = `${device.uid}:${session.user.id}`;
  if (localStorage.getItem(ASKED_KEY) === pair) return null;
  const [here, mine] = await Promise.all([device.client.rpc("current_person"), supabase.rpc("current_person")]);
  if (here.error || mine.error || !here.data || here.data === mine.data) return null;
  const { data, error } = await device.client
    .from("members").select("user_id, display_name").in("user_id", [here.data, mine.data]);
  if (error) return null;
  const nameOf = (id) => (data.find((m) => m.user_id === id) || {}).display_name || null;
  const from = nameOf(here.data), to = nameOf(mine.data);
  if (!from) return null;
  return {
    from, to,
    asked: () => { try { localStorage.setItem(ASKED_KEY, pair); } catch { /* ignore */ } },
    // The email sign-in already has a name and history: this browser joins it.
    // Otherwise the email sign-in becomes the person this browser already was.
    join: async () => (to
      ? useLinkCode(await createLinkCode(), true, device.client)
      : useLinkCode(await createLinkCode(null, device.client), true)),
  };
}
