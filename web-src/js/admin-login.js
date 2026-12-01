import { $ } from "./lib/site.js";
const msg = (t, bad) => { $("#al-msg").textContent = t; $("#al-msg").classList.toggle("bad", !!bad); };
const session = () => fetch("/api/admin/session").then((r) => r.json()).then((j) => j.data);
const mins = (s) => `${Math.ceil(s / 60)} minute${s > 60 ? "s" : ""}`;
$("#al-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("#al-go").disabled = true;
  try {
    const s = await session();
    const r = await fetch("/api/admin/login", { method: "POST", headers: { "content-type": "application/json", "x-csrf-token": s.csrf }, body: JSON.stringify({ password: $("#al-pw").value }) });
    const j = await r.json();
    if (j.ok) return location.replace("/admin");
    msg(r.status === 401 ? `Wrong password. ${j.left} ${j.left === 1 ? "try" : "tries"} left.` : r.status === 429 ? `Locked after five wrong tries. Try again in ${mins(j.retry || 60)}.` : j.error, true);
    $("#al-pw").value = "";
    $("#al-pw").focus();
  } catch { msg("The server did not answer.", true); }
  $("#al-go").disabled = false;
});
session().then((s) => { if (!s.enabled) msg("Sign in is off: CLAPPER_ADMIN_PASSWORD is not set on the server.", true); else if (s.lockedFor) msg(`Locked. Try again in ${mins(s.lockedFor)}.`, true); }).catch(() => msg("The server did not answer.", true));
