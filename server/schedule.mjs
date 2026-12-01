// When markets settle. US stocks and ETFs: the 16:00 America/New_York close (21:00 UTC in winter, 20:00 UTC in
// summer), weekdays, NYSE holidays skipped. Crypto: 00:00 UTC every day. Pure functions, no I/O.

const NY = "America/New_York";
export const HOUR = 3600;
export const DAY = 86400;
export const LOCK_BEFORE = HOUR; // staking stops one hour before settle time

// NYSE full-day closures (2026, 2027).
export const NYSE_HOLIDAYS = new Set([
  "2026-01-01", "2026-01-19", "2026-02-16", "2026-04-03", "2026-05-25", "2026-06-19", "2026-07-03", "2026-09-07",
  "2026-11-26", "2026-12-25",
  "2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26", "2027-05-31", "2027-06-18", "2027-07-05", "2027-09-06",
  "2027-11-25", "2027-12-24",
]);

/** Minutes east of UTC for a zone at a given instant (New York: -300 in winter, -240 in summer). */
export function zoneOffsetMinutes(ms, timeZone = NY) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(new Date(ms)).map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return Math.round((asUtc - Math.floor(ms / 1000) * 1000) / 60000);
}

/** Unix seconds of 16:00 New York time on the given calendar date (YYYY-MM-DD). */
export function usCloseFor(date) {
  const [y, m, d] = date.split("-").map(Number);
  const guess = Date.UTC(y, m - 1, d, 21, 0, 0); // 16:00 EST
  const off = zoneOffsetMinutes(guess);
  return Math.floor((Date.UTC(y, m - 1, d, 16, 0, 0) - off * 60000) / 1000);
}

export const isoDate = (sec) => new Date(sec * 1000).toISOString().slice(0, 10);

/** New York calendar date (YYYY-MM-DD) at an instant. */
export function nyDate(sec) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: NY, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(sec * 1000));
}

// NYSE early closes (13:00 New York). Checked on chain: on 2026-11-27 the NVDA feed's last round was 17:57 UTC and
// the next one came on Sunday 01:00 UTC, so a 16:00 market would void as stale. No daily markets on these days.
export const NYSE_EARLY_CLOSES = new Set(["2026-11-27", "2026-12-24", "2027-11-26", "2027-12-23"]);

export function isTradingDay(date) {
  const [y, m, d] = date.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return dow !== 0 && dow !== 6 && !NYSE_HOLIDAYS.has(date) && !NYSE_EARLY_CLOSES.has(date);
}

const addDays = (date, n) => isoDate(Date.UTC(...date.split("-").map((v, i) => (i === 1 ? v - 1 : +v))) / 1000 + n * DAY);

/** Next US close strictly after `now + minLead` seconds, on a trading day. */
export function nextUsClose(now, minLead = 0) {
  let date = nyDate(now);
  for (let i = 0; i < 14; i++, date = addDays(date, 1)) {
    if (!isTradingDay(date)) continue;
    const t = usCloseFor(date);
    if (t > now + minLead) return t;
  }
  throw new Error("no trading day in 14 days");
}

/** Last US close at or before `now`. */
export function prevUsClose(now) {
  let date = nyDate(now);
  for (let i = 0; i < 14; i++, date = addDays(date, -1)) {
    if (!isTradingDay(date)) continue;
    const t = usCloseFor(date);
    if (t <= now) return t;
  }
  throw new Error("no trading day in 14 days");
}

/** Next 00:00 UTC strictly after `now + minLead`. */
export function nextCryptoClose(now, minLead = 0) {
  return (Math.floor((now + minLead) / DAY) + 1) * DAY;
}

/** Friday's US close of the week containing `now` (or the last trading day before it), if still ahead; else next week's. */
export function weekCloseAfter(now, minLead = 0) {
  let t = nextUsClose(now, minLead);
  for (let i = 0; i < 10; i++) {
    const date = nyDate(t);
    const next = nextUsClose(t);
    const dowNext = new Date(next * 1000).getUTCDay();
    const dow = new Date(date + "T12:00:00Z").getUTCDay();
    // last trading day of the week: the next close falls in a later ISO week (Monday or after a weekend)
    if (dowNext <= dow || next - t > 3 * DAY) return t;
    t = next;
  }
  return t;
}

/** Settle time for a feed's daily market. */
export function nextDailySettle(hours, now, minLead = 2 * HOUR) {
  return hours === "24/7" ? nextCryptoClose(now, minLead) : nextUsClose(now, minLead);
}

/** A readable strike near the current price: steps get coarser as the price grows. */
export function niceStep(price) {
  if (price >= 10000) return 100;
  if (price >= 1000) return 10;
  if (price >= 200) return 1;
  if (price >= 50) return 0.5;
  if (price >= 10) return 0.25;
  if (price >= 1) return 0.05;
  return 0.001;
}

export function niceStrike(price, direction = "nearest") {
  const step = niceStep(price);
  const f = direction === "up" ? Math.ceil : direction === "down" ? Math.floor : Math.round;
  return Number((f(price / step) * step).toFixed(6));
}

/** Price (float) -> feed integer with `decimals`, as a bigint. */
export function toFeedUnits(price, decimals = 8) {
  const [i, f = ""] = String(Number(price.toFixed(decimals))).split(".");
  return BigInt(i + f.padEnd(decimals, "0").slice(0, decimals));
}

export const fmtUtc = (sec) => new Date(sec * 1000).toISOString().replace("T", " ").slice(0, 16) + " UTC";
