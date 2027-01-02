// Source of the Supabase Edge Function `calendar-feed`. `npm run build:vendor`
// bundles it into supabase/functions/calendar-feed/index.ts, the file to deploy.
//
// Calendar apps fetch it without signing in, so turn JWT verification off. The
// long key in the address is what lets them in; the database checks it. This
// needs no secrets: it can only ask for what that key allows.

import { SUPABASE_ANON_KEY, SUPABASE_URL } from "../public/config.js";
import { buildFeed, keyFrom } from "./calendar-feed-core.mjs";

const headers = {
  "cache-control": "private, no-store",
  "x-robots-tag": "noindex",
  "access-control-allow-origin": "*",   // the app checks the link works before offering it
};
const text = (body, status) => new Response(body, { status, headers });

Deno.serve(async (req) => {
  if (req.method !== "GET" && req.method !== "HEAD") return text("method not allowed", 405);
  const key = keyFrom(req.url);
  if (!key) return text("not found", 404);
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/calendar_feed`, {
      method: "POST",
      headers: { apikey: SUPABASE_ANON_KEY, "content-type": "application/json" },
      body: JSON.stringify({ key }),
    });
    if (!res.ok) throw new Error(`calendar_feed: ${res.status} ${await res.text()}`);
    const data = await res.json();
    if (!data) return text("not found", 404);
    return new Response(buildFeed(data.events), {
      headers: { ...headers, "content-type": "text/calendar; charset=utf-8" },
    });
  } catch (e) {
    console.error(e);
    // Calendar apps keep what they have and try again later.
    return text("try again later", 503);
  }
});
