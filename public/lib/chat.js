// Group chat data access + realtime, backed by the `messages` table.

import { supabase } from "./supabase.js";
import { fetchAll } from "./pages.js";
import { deletePhoto } from "./photos.js";

// members(display_name) alone is ambiguous now that message_reactions also
// links messages<->members, so pin the join to the user_id FK explicitly.
// "*" keeps the chat working if the app goes live before the script that adds
// the reply and photo columns (20_chat_replies_photos.sql).
const MSG_COLS = "*, members!messages_user_id_fkey(display_name)";
const named = (m) => ({ ...m, display_name: m.members ? m.members.display_name : null });

// Stored as the text of a photo sent without one, so that notifications and
// phones still on an older version have something to show.
export const PHOTO_BODY = "📷 Photo";

// The newest messages, oldest-first for display. The members() join pulls the
// poster's name in one round trip. upTo (a created_at) reads further back; that
// message itself comes again, so two sent at the same instant are never missed.
export async function fetchMessages(limit = 100, upTo = null) {
  let q = supabase
    .from("messages")
    .select(MSG_COLS)
    .order("created_at", { ascending: false })
    .order("id")
    .limit(limit);
  if (upTo) q = q.lte("created_at", upTo);
  const { data, error } = await q;
  if (error) throw error;
  return (data || []).map(named).reverse();
}

// Particular messages, for quoting ones further back than what's loaded.
export async function fetchMessagesById(ids) {
  const { data, error } = await supabase.from("messages").select(MSG_COLS).in("id", ids.slice(0, 100));
  if (error) throw error;
  return (data || []).map(named);
}

// attach: { eventId, occurrenceDate } | null. extra: { reply_to?, photo_path?, photo_w?, photo_h? }
export async function sendMessage(userId, body, attach, extra = {}) {
  const row = { user_id: userId, body, ...extra };
  if (attach && attach.eventId) {
    row.attached_event_id = attach.eventId;
    row.attached_occurrence_date = attach.occurrenceDate || null;
  }
  const { data, error } = await supabase
    .from("messages")
    .insert(row)
    .select("*")
    .single();
  if (error) throw error;
  return data;
}

// ---- member read-cursor + mute (per person) ----
export async function fetchMe(userId) {
  const { data } = await supabase
    .from("members").select("display_name, last_read_at, chat_muted")
    .eq("user_id", userId).maybeSingle();
  return data || null;
}

export async function markRead(userId) {
  await supabase.from("members").update({ last_read_at: new Date().toISOString() }).eq("user_id", userId);
}

export async function setMuted(userId, muted) {
  await supabase.from("members").update({ chat_muted: !!muted }).eq("user_id", userId);
}

export async function editMessage(id, body) {
  const { error } = await supabase
    .from("messages")
    .update({ body, edited_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw error;
}

export async function removeMessage(id, photoPath) {
  const gone = { deleted_at: new Date().toISOString(), body: "[removed]" };
  if (photoPath) {
    // The photo first: the message is what shows it's yours to delete.
    await deletePhoto(photoPath);
    Object.assign(gone, { photo_path: null, photo_w: null, photo_h: null });
  }
  const { error } = await supabase
    .from("messages")
    .update(gone)
    .eq("id", id);
  if (error) throw error;
}

// ---- reactions ----
export async function fetchReactions(messageIds) {
  // The ids go in the address, which has a length limit.
  const groups = [];
  for (let i = 0; i < messageIds.length; i += 100) groups.push(messageIds.slice(i, i + 100));
  const lists = await Promise.all(groups.map((ids) => fetchAll(() => supabase
    .from("message_reactions")
    .select("message_id, user_id, emoji")
    .in("message_id", ids)
    .order("message_id").order("user_id").order("emoji"))));
  return lists.flat();
}

export async function addReaction(userId, messageId, emoji) {
  const { error } = await supabase
    .from("message_reactions")
    .insert({ message_id: messageId, user_id: userId, emoji });
  if (error && error.code !== "23505") throw error; // ignore "already reacted"
}

export async function removeReaction(userId, messageId, emoji) {
  const { error } = await supabase
    .from("message_reactions")
    .delete()
    .match({ message_id: messageId, user_id: userId, emoji });
  if (error) throw error;
}

// Live message INSERT/UPDATE + reaction INSERT/DELETE. Realtime respects RLS.
// Returns an unsubscribe function.
export function subscribeMessages({ onInsert, onUpdate, onReactionAdd, onReactionDel }) {
  const ch = supabase
    .channel("group-chat")
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages" },
      (p) => onInsert && onInsert(p.new))
    .on("postgres_changes", { event: "UPDATE", schema: "public", table: "messages" },
      (p) => onUpdate && onUpdate(p.new))
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "message_reactions" },
      (p) => onReactionAdd && onReactionAdd(p.new))
    .on("postgres_changes", { event: "DELETE", schema: "public", table: "message_reactions" },
      (p) => onReactionDel && onReactionDel(p.old))
    .subscribe();
  return () => supabase.removeChannel(ch);
}
