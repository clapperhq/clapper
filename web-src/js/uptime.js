// The 48 half-hour bars on /status and in the admin, filled from /api/v1/uptime.
import { utc } from "./lib/site.js";
export function upBar(el, u) {
  el.setAttribute("role", "img");
  el.setAttribute("aria-label", u.day.uptime == null ? "Uptime recording has just started" : `Uptime ${(u.day.uptime * 100).toFixed(1)} percent of the recorded part of the last 24 hours`);
  el.innerHTML = u.day.buckets.map((b) => `<i${b.up != null && b.up < 0.5 ? ' class="bad"' : ""} style="--u:${b.up ?? 0}" title="${utc(b.t)}: ${b.up == null ? "no record" : Math.round(b.up * 100) + "%"}"></i>`).join("");
}
export const upNote = (u) => `${u.day.since ? `Recording since ${utc(u.day.since)}.` : "Recording starts now."} One bar is 30 minutes. A minute without a sample counts as down.`;
