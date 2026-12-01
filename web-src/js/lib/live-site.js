// Refills every part that follows the admin settings. Loaded only after /site.json reported a change.
import { liveParts } from "../../../server/links.mjs";
export function apply({ site, fork }) {
  const p = liveParts(site, { fork });
  document.querySelectorAll("[data-site]").forEach((e) => { const v = p[e.dataset.site]; if (v != null) e.innerHTML = v; });
}
