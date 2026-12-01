// Admin login: scrypt compare, 5 tries then a 15 minute lockout per client, httpOnly SameSite=Strict session cookie, and
// a CSRF token on every POST (the login POST has its own, tied to a pre-session cookie). Sessions live in memory.
import { createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const kdf = promisify(scrypt);
const COST = { N: 16384, r: 8, p: 1 };
const id = () => randomBytes(32).toString("base64url");
const sha = (s) => createHash("sha256").update(s).digest("hex");
const same = (a, b) => timingSafeEqual(Buffer.from(sha(String(a ?? ""))), Buffer.from(sha(String(b ?? ""))));
export const cookies = (req) => Object.fromEntries((req.headers.cookie || "").split(/;\s*/).filter((c) => c.includes("=")).map((c) => [c.slice(0, c.indexOf("=")), c.slice(c.indexOf("=") + 1)]));

export async function createAuth({ password, now = Date.now, tries = 5, lockMs = 15 * 60e3, sessionMs = 8 * 3600e3, idleMs = 2 * 3600e3, trustProxy = false } = {}) {
  const enabled = typeof password === "string" && password.length >= 12;
  const salt = randomBytes(16), secret = randomBytes(32);
  const stored = enabled ? await kdf(password, salt, 32, COST) : null;
  const sessions = new Map(); // sha256(token) -> { csrf, born, seen }
  const fails = new Map(); // client -> { n, first, until }

  const client = (req) => (trustProxy && String(req.headers["x-forwarded-for"] || "").split(",").pop().trim()) || req.socket?.remoteAddress || "?";
  const secure = (req) => trustProxy && req.headers["x-forwarded-proto"] === "https";
  const cookie = (req, name, value, maxAge) => `${name}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${Math.floor(maxAge / 1000)}${secure(req) ? "; Secure" : ""}`;
  const preToken = (nonce) => createHmac("sha256", secret).update("login:" + nonce).digest("base64url");

  function session(req) {
    const t = cookies(req).clapper_admin, key = t && sha(t), s = key && sessions.get(key);
    if (!s) return null;
    if (now() - s.born > sessionMs || now() - s.seen > idleMs) { sessions.delete(key); return null; }
    s.seen = now();
    return s;
  }
  const lockedFor = (req) => { const f = fails.get(client(req)); return f && f.until > now() ? Math.ceil((f.until - now()) / 1000) : 0; };

  /** Token a logged-out page needs for the login POST. Sets the pre-session cookie through `setCookie`. */
  function pre(req, setCookie) {
    let nonce = cookies(req).clapper_pre;
    if (!/^[\w-]{43}$/.test(nonce || "")) { nonce = id(); setCookie(cookie(req, "clapper_pre", nonce, 3600e3)); }
    return preToken(nonce);
  }
  /** Browsers send Origin on every POST. A missing Origin (curl) still needs the token. */
  function originOk(req) {
    const o = req.headers.origin;
    if (!o) return true;
    try { return new URL(o).host === req.headers.host; } catch { return false; }
  }
  const csrfOk = (req, s) => originOk(req) && !!req.headers["x-csrf-token"] && same(req.headers["x-csrf-token"], s.csrf);
  function preOk(req) {
    const nonce = cookies(req).clapper_pre;
    return originOk(req) && !!nonce && !!req.headers["x-csrf-token"] && same(req.headers["x-csrf-token"], preToken(nonce));
  }

  /** The attempt is counted before the hash runs, so parallel guesses cannot pass the limit. */
  async function login(req, guess, setCookie) {
    if (!enabled) return { status: 503, error: "admin login is off: set CLAPPER_ADMIN_PASSWORD (12 characters or more) in .env" };
    if (!preOk(req)) return { status: 403, error: "missing or wrong CSRF token, reload the page" };
    const who = client(req), t = now();
    for (const [k, f] of fails) if (f.until <= t && t - f.first > lockMs) fails.delete(k);
    const f = fails.get(who) || { n: 0, first: t, until: 0 };
    if (f.until > t) return { status: 429, error: "locked", retry: Math.ceil((f.until - t) / 1000) };
    if (f.until) { f.n = 0; f.first = t; f.until = 0; }
    f.n++;
    if (f.n >= tries) f.until = t + lockMs;
    fails.set(who, f);
    const key = await kdf(String(guess ?? "").slice(0, 256), salt, 32, COST);
    if (!timingSafeEqual(key, stored)) return f.until ? { status: 429, error: "locked", retry: Math.ceil(lockMs / 1000) } : { status: 401, error: "wrong password", left: tries - f.n };
    fails.delete(who);
    const token = id(), s = { csrf: id(), born: t, seen: t };
    if (sessions.size >= 20) sessions.delete(sessions.keys().next().value);
    sessions.set(sha(token), s);
    setCookie(cookie(req, "clapper_admin", token, sessionMs));
    setCookie(cookie(req, "clapper_pre", "", 0));
    return { status: 200, csrf: s.csrf };
  }
  function logout(req, setCookie) {
    const t = cookies(req).clapper_admin;
    if (t) sessions.delete(sha(t));
    setCookie(cookie(req, "clapper_admin", "", 0));
  }
  return { enabled, session, login, logout, pre, csrfOk, lockedFor, client };
}
