// The parts of every page that follow the admin settings. Pure, and shared: the server fills them into the HTML, the
// browser fills them again when /site.json reports a change.
const ENT = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ENT[c]);
export const EXPLORER = "https://robinhoodchain.blockscout.com";
const utc = (t) => new Date(t * 1000).toISOString().replace("T", " ").slice(0, 16) + " UTC";
const link = (h, t, cls = "") => `<a${cls ? ` class="${cls}"` : ""} href="${esc(h)}" rel="noopener">${esc(t)}</a>`;
const SOON = `<span class="pill">Coming soon</span>`;

// Drawn here on a 16 grid, hairline strokes like the rail icons.
const ICON = {
  X: `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.6 2.5h2.7l8.1 11h-2.7zM13 2.5 8.9 7.1M3 13.5l4.2-4.7"/></svg>`,
  GitHub: `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 14v-2.3c-2.4-.5-3.6-2-3.6-4.2 0-1 .4-1.9 1-2.6-.2-.8-.2-1.6.1-2.4.9 0 1.7.4 2.4 1a7 7 0 0 1 4.2 0c.7-.6 1.5-1 2.4-1 .3.8.3 1.6.1 2.4.6.7 1 1.6 1 2.6 0 2.2-1.2 3.7-3.6 4.2V14M6 12.6c-1.5.4-2.4-.1-3-1.3"/></svg>`,
};
const icon = (name, href, label) => (href ? `<a class="icb" href="${esc(href)}" rel="noopener" aria-label="${esc(label)}" title="${esc(label)}">${ICON[name]}</a>`
  : `<span class="icb off" role="img" aria-label="${name}: soon">${ICON[name]}<em>Soon</em></span>`);
/** The X and GitHub buttons, side by side. An empty setting is a quiet chip, never a link. */
export const socials = (s) => icon("X", s.xHandle && "https://x.com/" + s.xHandle, `Clapper on X, @${s.xHandle}`) + icon("GitHub", s.repoUrl, "Clapper source on GitHub");

/** The line under the hero buttons. Network and audit are facts, so the admin can add to it but not reword it. */
export const honesty = (s, fork) => [esc(fork ? "Running on a mainnet fork until launch" : "Live on Robinhood Chain, chain 4663"), s.auditUrl ? link(s.auditUrl, "audit report") : "not audited", s.repoUrl ? link(s.repoUrl, "source") : `<a href="/source/ClapperMarkets.sol">source</a>`, ...(s.honestyNote ? [esc(s.honestyNote)] : [])].join(` <span aria-hidden="true">&middot;</span> `);

/** Name of the element each live part is wrapped in. */
export const LIVE = { banner: "div", bar: "div", honesty: "div", elsewhere: "div", socials: "span", ca: "span", repo: "span" };

export function liveParts(s, { fork = true, now = Date.now() / 1000 } = {}) {
  const ca = s.ca ? `<code class="ca">${esc(s.ca)}</code>` : SOON;
  const out = (u, t) => (u ? link(u, t, "lb-btn") : `<span class="lb-soon">${t}: soon</span>`);
  return {
    banner: s.bannerOn && s.bannerText ? `<div class="notice" role="region" aria-label="Announcement"><div class="wrap">${esc(s.bannerText)}</div></div>` : "",
    bar: `<div class="launchbar" role="region" aria-label="Token"><div class="wrap"><span class="lb-ca"><b>$CLAPPER</b> ${ca}</span>`
      + (s.ca ? `<button class="lb-btn" type="button" data-copy="${esc(s.ca)}">Copy</button>` + link(`${EXPLORER}/token/${s.ca}`, "Explorer", "lb-btn") + out(s.ponsUrl, "Buy on Pons") + out(s.chartUrl, "Chart") : "")
      + (!s.ca && s.launchAt > now ? `<span class="lb-when">Launch ${utc(s.launchAt)}</span>` : "")
      + (fork ? `<span class="lb-fork">Running on a mainnet fork until launch</span>` : "") + `</div></div>`,
    elsewhere: [
      s.xHandle ? link("https://x.com/" + s.xHandle, "X @" + s.xHandle) : `<span class="soft">X: soon</span>`,
      s.telegram ? link(s.telegram, "Telegram") : "",
      s.repoUrl ? link(s.repoUrl, "Repository") : `<span class="soft">GitHub: soon</span>`,
      `<a href="/verify">Verify a settlement</a>`, `<a href="/LICENSE.txt">MIT license</a>`, `<a href="/.well-known/security.txt">security.txt</a>`,
    ].filter(Boolean).join(""),
    socials: socials(s),
    ca,
    honesty: s.honestyOn ? `<p class="honesty mono">${honesty(s, fork)}</p>` : "",
    repo: s.repoUrl ? link(s.repoUrl, "Source repository") : `The repository is not public yet. ${SOON}`,
  };
}
