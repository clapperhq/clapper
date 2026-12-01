// The BUILT / NOT BUILT YET / NOT DONE YET cards (data/status.json), edited in /admin.
import fs from "node:fs";
import path from "node:path";

export const DEFAULT_BOARD = {
  built: [
    { t: "Both contracts, running on a mainnet fork", href: "/docs#abi" },
    { t: "20 Chainlink feeds checked on chain 4663", href: "/api/v1/feeds" },
    { t: "Keeper that opens and settles markets", href: "/status" },
    { t: "Settlements anyone can recompute", href: "/verify" },
    { t: "CLI and SDK", href: "/docs/cli" },
  ],
  notBuilt: [{ t: "Earnings night markets", href: "" }, { t: "Wallets other than browser extensions", href: "" }, { t: "The package on the npm registry", href: "/docs/cli" }],
  notDone: [{ t: "Outside audit", href: "" }, { t: "Mainnet deploy", href: "/api/v1/contracts" }, { t: "Source verified on Blockscout", href: "" }, { t: "$CLAPPER launch, then buy and burn", href: "" }],
};

export function cleanBoard(b) {
  const o = {};
  for (const k of Object.keys(b || {})) if (!Object.hasOwn(DEFAULT_BOARD, k)) throw new Error(`unknown card ${k.slice(0, 20)}`);
  for (const k of Object.keys(DEFAULT_BOARD)) {
    if (!Array.isArray(b?.[k]) || b[k].length > 8) throw new Error("Status cards: at most 8 lines each");
    o[k] = b[k].map((x) => {
      const t = String(x?.t ?? "").trim().replace(/\s+/g, " "), href = String(x?.href ?? "").trim();
      if (!t || t.length > 90) throw new Error("Status cards: 1 to 90 characters a line");
      if (href && !/^\/(?![/\\])[\w\-./#?=&]*$/.test(href) && !/^https:\/\/[^\s"<>]{3,280}$/.test(href)) throw new Error("Status cards: a link is /path or https://");
      return { t, href };
    });
  }
  return o;
}

export function createBoard(dir) {
  const file = path.join(dir, "status.json");
  let b = structuredClone(DEFAULT_BOARD);
  try { if (fs.existsSync(file)) b = cleanBoard(JSON.parse(fs.readFileSync(file, "utf8"))); } catch (e) { console.error("data/status.json ignored: " + e.message); }
  return {
    get: () => structuredClone(b),
    save(next) {
      const v = cleanBoard(next);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(file + ".tmp", JSON.stringify(v, null, 2));
      fs.renameSync(file + ".tmp", file);
      b = v;
      return structuredClone(b);
    },
  };
}
