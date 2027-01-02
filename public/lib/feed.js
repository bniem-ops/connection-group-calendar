// The calendar people subscribe to from their phone's own calendar app
// (supabase/21_calendar_feed.sql and the calendar-feed function).

import { supabase } from "./supabase.js";
import { SUPABASE_URL } from "../config.js";

// Your private address, made the first time. fresh replaces it and the old one stops.
export async function calendarUrl(fresh = false) {
  const { data, error } = await supabase.rpc("calendar_link", { fresh });
  if (error) throw error;
  return `${SUPABASE_URL}/functions/v1/calendar-feed/${data}.ics`;
}

// Is there really a calendar at that address? False until the function is deployed.
export async function calendarWorks(url) {
  try { return (await fetch(url, { cache: "no-store" })).ok; } catch { return false; }
}

const webcal = (url) => url.replace(/^https:/, "webcal:");
export const appleLink = webcal;
export const googleLink = (url) => `https://www.google.com/calendar/render?cid=${encodeURIComponent(webcal(url))}`;
