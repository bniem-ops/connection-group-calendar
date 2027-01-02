// Chat photos: shrink on the phone, then keep in the private `chat-photos`
// bucket (supabase/20_chat_replies_photos.sql). They are always downloaded with
// the person's own sign-in, never through a shareable link.

import { supabase } from "./supabase.js";

const bucket = () => supabase.storage.from("chat-photos");
const MAX_SIDE = 1600;
const MAX_BYTES = 2 * 1024 * 1024;   // same as the bucket's limit

// File -> { blob, w, h }. Redrawing also drops the location saved in the file.
export async function shrinkPhoto(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const k = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(img.naturalWidth * k));
    c.height = Math.max(1, Math.round(img.naturalHeight * k));
    const g = c.getContext("2d");
    g.fillStyle = "#fff";              // JPEG has no see-through
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    for (const q of [0.8, 0.6, 0.4]) {
      const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", q));
      if (blob && blob.size <= MAX_BYTES) return { blob, w: c.width, h: c.height };
    }
    throw new Error("photo too large");
  } finally { URL.revokeObjectURL(url); }
}

export const newPhotoPath = (personId) => `${personId}/${crypto.randomUUID()}.jpg`;

export async function uploadPhoto(path, blob) {
  // The file never changes, so browsers may keep it. That saves data.
  const { error } = await bucket().upload(path, blob, { contentType: "image/jpeg", cacheControl: "31536000" });
  if (error && String(error.statusCode) !== "409") throw error;   // 409: an earlier try got through
}

export async function deletePhoto(path) {
  const { error } = await bucket().remove([path]);
  if (error) throw error;
}

// path -> { url } once loaded, { wait } while loading.
const held = new Map();
export const heldPhoto = (path) => held.get(path)?.url || null;
export function holdPhoto(path, blob) { held.set(path, { url: URL.createObjectURL(blob) }); }
export function dropPhoto(path) {
  const h = held.get(path);
  if (h && h.url) URL.revokeObjectURL(h.url);
  held.delete(path);
}
export function loadPhoto(path) {
  const h = held.get(path);
  if (h) return h.url ? Promise.resolve(h.url) : h.wait;
  const wait = bucket().download(path).then(({ data, error }) => {
    if (error) throw error;
    holdPhoto(path, data);
    return heldPhoto(path);
  }).catch((e) => { held.delete(path); throw e; });
  held.set(path, { wait });
  return wait;
}
