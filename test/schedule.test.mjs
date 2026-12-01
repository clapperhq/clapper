import { test } from "node:test";
import assert from "node:assert/strict";
import { usCloseFor, nextUsClose, prevUsClose, nextCryptoClose, weekCloseAfter, isTradingDay, niceStrike, toFeedUnits, zoneOffsetMinutes } from "../server/schedule.mjs";
import { plan, nextCryptoWeek } from "../server/keeper.mjs";

const iso = (s) => new Date(s * 1000).toISOString();
const T = (s) => Math.floor(Date.parse(s) / 1000);

test("US close is 21:00 UTC in winter and 20:00 UTC in summer", () => {
  assert.equal(iso(usCloseFor("2026-12-01")), "2026-12-01T21:00:00.000Z");
  assert.equal(iso(usCloseFor("2026-07-15")), "2026-07-15T20:00:00.000Z");
  assert.equal(zoneOffsetMinutes(Date.parse("2026-01-10T12:00:00Z")), -300);
  assert.equal(zoneOffsetMinutes(Date.parse("2026-06-10T12:00:00Z")), -240);
});

test("DST switch days: spring forward 2026-03-08, fall back 2026-11-01", () => {
  assert.equal(iso(usCloseFor("2026-03-06")), "2026-03-06T21:00:00.000Z"); // Friday before: EST
  assert.equal(iso(usCloseFor("2026-03-09")), "2026-03-09T20:00:00.000Z"); // Monday after: EDT
  assert.equal(iso(usCloseFor("2026-10-30")), "2026-10-30T20:00:00.000Z"); // Friday before: EDT
  assert.equal(iso(usCloseFor("2026-11-02")), "2026-11-02T21:00:00.000Z"); // Monday after: EST
  // asking on Sunday 2026-03-08 (the switch day) gives Monday's 20:00 UTC close
  assert.equal(iso(nextUsClose(T("2026-03-08T12:00:00Z"))), "2026-03-09T20:00:00.000Z");
});

test("weekends, NYSE holidays and early closes are skipped", () => {
  assert.equal(isTradingDay("2026-11-28"), false); // Saturday
  assert.equal(isTradingDay("2026-11-26"), false); // Thanksgiving
  assert.equal(isTradingDay("2026-11-27"), false); // early close: feed went silent after 17:57 UTC
  assert.equal(isTradingDay("2026-11-30"), true);
  assert.equal(iso(nextUsClose(T("2026-11-25T22:00:00Z"))), "2026-11-30T21:00:00.000Z");
  assert.equal(iso(prevUsClose(T("2026-11-30T18:00:00Z"))), "2026-11-25T21:00:00.000Z");
  assert.equal(iso(nextUsClose(T("2026-12-24T10:00:00Z"))), "2026-12-28T21:00:00.000Z"); // 24 early, 25 holiday
});

test("minLead pushes to the next session", () => {
  assert.equal(iso(nextUsClose(T("2026-12-01T19:30:00Z"), 2 * 3600)), "2026-12-02T21:00:00.000Z");
  assert.equal(iso(nextUsClose(T("2026-12-01T18:30:00Z"), 2 * 3600)), "2026-12-01T21:00:00.000Z");
});

test("crypto closes at 00:00 UTC; weekly crypto on Monday 00:00 UTC", () => {
  assert.equal(iso(nextCryptoClose(T("2026-12-01T05:00:00Z"))), "2026-12-02T00:00:00.000Z");
  assert.equal(iso(nextCryptoClose(T("2026-12-01T23:30:00Z"), 3600)), "2026-12-03T00:00:00.000Z");
  assert.equal(iso(nextCryptoWeek(T("2026-12-01T05:00:00Z"))), "2026-12-07T00:00:00.000Z");
});

test("weekly US close is the last trading day of the week", () => {
  assert.equal(iso(weekCloseAfter(T("2026-11-30T15:00:00Z"))), "2026-12-04T21:00:00.000Z");
  assert.equal(iso(weekCloseAfter(T("2026-11-23T15:00:00Z"))), "2026-11-25T21:00:00.000Z"); // Thu holiday, Fri early close
  assert.equal(iso(weekCloseAfter(T("2026-12-04T20:30:00Z"), 7200)), "2026-12-11T21:00:00.000Z");
});

test("nice strikes and feed units", () => {
  assert.equal(niceStrike(151.96), 152);
  assert.equal(niceStrike(58903.44), 58900);
  assert.equal(niceStrike(9.1), 9.1);
  assert.equal(niceStrike(80.11), 80);
  assert.equal(niceStrike(80.11, "up"), 80.5);
  assert.equal(toFeedUnits(152, 8), 15200000000n);
  assert.equal(toFeedUnits(9.05, 8), 905000000n);
});

test("keeper plan: daily markets for eligible feeds only, no duplicates", () => {
  const feeds = [
    { symbol: "NVDA", address: "0x379EC4f7C378F34a1B47E4F3cbeBCbAC3E8E9F15", decimals: 8, hours: "us_equities", dailyEligible: true },
    { symbol: "BTC", address: "0xa2c5184bF03d373Dc9dE4876eb4Bce595B460251", decimals: 8, hours: "24/7", dailyEligible: true },
    { symbol: "SPY", address: "0x319724394D3A0e3669269846abE664Cd621f9f6A", decimals: 8, hours: "us_equities", dailyEligible: false },
  ];
  const now = T("2026-12-01T15:00:00Z");
  const specs = plan(now, [], { NVDA: 151.96, BTC: 58903.44, SPY: 733 }, feeds);
  const keys = specs.map((s) => `${s.symbol}:${s.kind}:${iso(s.settleTime)}`);
  assert.deepEqual(keys.sort(), [
    "BTC:0:2026-12-02T00:00:00.000Z", "BTC:1:2026-12-07T00:00:00.000Z", "BTC:2:2026-12-02T00:00:00.000Z",
    "NVDA:0:2026-12-01T21:00:00.000Z", "NVDA:1:2026-12-04T21:00:00.000Z",
  ].sort());
  for (const s of specs) assert.ok(s.lockTime < s.settleTime && s.lockTime > now);
  const nvda = specs.find((s) => s.symbol === "NVDA" && s.kind === 0);
  assert.equal(nvda.a, 15200000000n);
  assert.equal(nvda.lockTime, T("2026-12-01T20:00:00Z"));
  const existing = specs.map((s) => ({ feed: { address: s.feed }, kindId: s.kind, settleTime: s.settleTime }));
  assert.equal(plan(now, existing, { NVDA: 151.96, BTC: 58903.44 }, feeds).length, 0);
});

test("keeper plan in summer uses the 20:00 UTC close", () => {
  const feeds = [{ symbol: "TSLA", address: "0x4A1166a659A55625345e9515b32adECea5547C38", decimals: 8, hours: "us_equities", dailyEligible: true }];
  const specs = plan(T("2026-07-14T12:00:00Z"), [], { TSLA: 400 }, feeds);
  assert.equal(iso(specs.find((s) => s.kind === 0).settleTime), "2026-07-14T20:00:00.000Z");
});
