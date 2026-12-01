// Site settings (data/site.json), edited in /admin and applied to the next page view. No rebuild, no restart.
import fs from "node:fs";
import path from "node:path";

export const DEFAULTS = { ca: "", xHandle: "clappermarkets", siteUrl: "https://clappermarkets.com", ponsUrl: "", chartUrl: "", telegram: "", repoUrl: "https://github.com/clappermarkets/clapper", securityContact: "", bannerOn: false, bannerText: "", honestyOn: true, honestyNote: "", auditUrl: "", launchAt: null, featured: [] };
function url(v, name, hosts) {
  if (!v) return "";
  let u;
  try { u = new URL(v); } catch { throw new Error(`${name}: not a URL`); }
  if (u.protocol !== "https:" || u.username || u.password) throw new Error(`${name}: use a plain https:// link`);
  if (hosts && !hosts.includes(u.hostname)) throw new Error(`${name}: host must be ${hosts.join(" or ")}`);
  if (u.href.length > 300) throw new Error(`${name}: too long`);
  return u.href;
}
const text = (v) => String(v ?? "").trim();

/** Validates a partial patch. Throws an Error that names the field. Unknown keys are refused. */
export function clean(patch) {
  const o = {};
  for (const [k, raw] of Object.entries(patch || {})) {
    if (!Object.hasOwn(DEFAULTS, k)) throw new Error(`unknown setting ${k.slice(0, 30)}`);
    if (k === "ca") { o.ca = text(raw); if (o.ca && (!/^0x[0-9a-fA-F]{40}$/.test(o.ca) || /^0x0{40}$/.test(o.ca))) throw new Error("Contract address: 0x and 40 hex characters, or empty"); }
    else if (k === "xHandle") { o.xHandle = text(raw).replace(/^@/, ""); if (o.xHandle && !/^\w{1,15}$/.test(o.xHandle)) throw new Error("X handle: 1 to 15 letters, digits or _"); }
    else if (k === "ponsUrl") o.ponsUrl = url(text(raw), "Pons or LOCKEY link");
    else if (k === "chartUrl") o.chartUrl = url(text(raw), "Chart link");
    else if (k === "telegram") o.telegram = url(text(raw), "Telegram", ["t.me", "telegram.me"]);
    else if (k === "repoUrl") o.repoUrl = url(text(raw), "Repository", ["github.com"]);
    else if (k === "siteUrl") { const u = url(text(raw), "Site URL"); if (u && new URL(u).pathname + new URL(u).search + new URL(u).hash !== "/") throw new Error("Site URL: only the address, without a path"); o.siteUrl = u ? new URL(u).origin : DEFAULTS.siteUrl; }
    else if (k === "securityContact") { const v = text(raw); o.securityContact = /^mailto:[^\s@<>"]+@[^\s@<>"]+$/.test(v) ? v : url(v, "Security contact"); }
    else if (k === "bannerOn") o.bannerOn = raw === true;
    else if (k === "bannerText") { o.bannerText = text(raw).replace(/\s+/g, " "); if (o.bannerText.length > 160) throw new Error("Banner: 160 characters at most"); }
    else if (k === "auditUrl") o.auditUrl = url(text(raw), "Audit report");
    else if (k === "honestyOn") o.honestyOn = raw === true;
    else if (k === "honestyNote") { o.honestyNote = text(raw).replace(/\s+/g, " "); if (o.honestyNote.length > 80) throw new Error("Honesty note: 80 characters at most"); }
    else if (k === "launchAt") {
      if (raw === null || raw === "") { o.launchAt = null; continue; }
      const n = Number(raw);
      if (!Number.isInteger(n) || n < 1.7e9 || n > 4e9) throw new Error("Launch time: a UTC date and time, or empty");
      o.launchAt = n;
    } else if (k === "featured") {
      if (!Array.isArray(raw) || raw.length > 12 || raw.some((x) => !Number.isInteger(x) || x < 0)) throw new Error("Featured: at most 12 market ids");
      o.featured = [...new Set(raw)];
    }
  }
  return o;
}

export function createSite(dir) {
  const file = path.join(dir, "site.json");
  let s = { ...DEFAULTS };
  try {
    if (fs.existsSync(file)) { const { updatedAt, ...saved } = JSON.parse(fs.readFileSync(file, "utf8")); s = { ...s, ...clean(saved), updatedAt }; }
  } catch (e) { console.error("data/site.json ignored: " + e.message); }
  return {
    get: () => ({ ...s, featured: [...s.featured] }),
    save(patch) {
      const next = { ...s, ...clean(patch), updatedAt: Math.floor(Date.now() / 1000) };
      if (next.bannerOn && !next.bannerText) throw new Error("Banner: write the text before switching it on");
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(file + ".tmp", JSON.stringify(next, null, 2));
      fs.renameSync(file + ".tmp", file);
      s = next;
      return { ...s };
    },
  };
}
