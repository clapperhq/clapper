// The help panel. Loaded after idle (lib/site.js). The key and the model call stay on the server: this file only posts a
// question to /api/assistant and prints the stream. Answers are built as DOM nodes, never as HTML.
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const here = location.pathname;
const ASK = [
  [/^\/$/, ["What is Clapper?", "How is a market settled?", "What does it cost?", "Is this live on mainnet?"]],
  [/^\/market/, ["How are the odds made?", "When does staking stop?", "What happens if one side is empty?", "Which markets close next?"]],
  [/^\/create/, ["What can I ask in a market?", "How long can a market run?", "Which feeds can I use?"]],
  [/^\/portfolio/, ["How do I claim?", "When do I get a refund?", "Does claiming cost a fee?"]],
  [/^\/docs\/cli/, ["How do I install the CLI?", "Does stake send a transaction?", "Show me the SDK in five lines"]],
  [/^\/(docs|verify)/, ["How do I verify a settlement?", "Where are the contract addresses?", "How do I call the API with curl?"]],
  [/^\/status/, ["What is the keeper doing?", "What was the last settlement?", "What is not done yet?"]],
  [/./, ["How does it work?", "What is the fee?", "When is a market void?", "Is there an audit?"]],
];
const picks = ASK.find(([r]) => r.test(here))[1];

// ---------------------------------------------------------------- markdown-lite: paragraphs, lists, code, bold, links
const safe = (h) => (/^\/(?![/\\])[\w\-./#?=&%]*$/.test(h) || /^https:\/\/(robinhoodchain\.blockscout\.com|x\.com|t\.me|github\.com)\//.test(h) ? h : null);
export function inline(text, into) {
  for (const t of text.split(/(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)\s]+\))/)) {
    if (!t) continue;
    const link = t.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/), href = link && safe(link[2]);
    if (/^`[^`]+`$/.test(t)) into.append(el("code", { textContent: t.slice(1, -1) }));
    else if (/^\*\*[^*]+\*\*$/.test(t)) into.append(el("strong", { textContent: t.slice(2, -2) }));
    else if (href) into.append(el("a", { href, textContent: link[1], rel: "noopener" }));
    else into.append(link ? link[1] : t);
  }
  return into;
}
export function render(text, into) {
  into.replaceChildren();
  text.split(/```/).forEach((part, i) => {
    if (i % 2) {
      const code = part.replace(/^[\w-]*\n/, "").trimEnd(), b = el("button", { type: "button", className: "ai-copy", textContent: "Copy" });
      b.onclick = () => navigator.clipboard.writeText(code).then(() => { b.textContent = "Copied"; setTimeout(() => (b.textContent = "Copy"), 1500); }, () => (b.textContent = "Could not copy"));
      return into.append(el("div", { className: "ai-code" }, el("pre", { textContent: code, tabIndex: 0 }), b));
    }
    let list = null, para = null;
    for (const line of part.split("\n")) {
      const li = line.match(/^\s*(?:([-*])|(\d+)\.)\s+(.*)$/);
      if (li) { para = null; if (!list || list.tagName !== (li[1] ? "UL" : "OL")) into.append((list = el(li[1] ? "ul" : "ol"))); list.append(inline(li[3], el("li"))); continue; }
      list = null;
      if (!line.trim()) { para = null; continue; }
      if (para) { para.append(" "); inline(line.trim(), para); } else into.append((para = inline(line.replace(/^#+\s*/, "").trim(), el("p"))));
    }
  });
}

// ---------------------------------------------------------------- the bubble and the panel
const icon = (d) => { const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"); s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("aria-hidden", "true"); const p = document.createElementNS(s.namespaceURI, "path"); p.setAttribute("d", d); s.append(p); return s; };
const bubble = el("button", { type: "button", className: "ai-bubble", id: "ai-open" }, icon("M4 5h16v11H11l-5 4v-4H4zM8 10.5h8"));
bubble.setAttribute("aria-label", "Ask about Clapper");
bubble.setAttribute("aria-haspopup", "dialog");
bubble.setAttribute("aria-expanded", "false");
const log = el("div", { className: "ai-log", tabIndex: 0 });
log.setAttribute("aria-label", "Conversation");
const input = el("textarea", { id: "ai-q", rows: 1, maxLength: 1500, placeholder: "Ask about this site" });
input.setAttribute("aria-label", "Your question");
const send = el("button", { type: "submit", className: "btn", textContent: "Ask" });
const form = el("form", { className: "ai-form" }, input, send);
const close = el("button", { type: "button", className: "ai-x" }, icon("M6 6l12 12M18 6L6 18"));
close.setAttribute("aria-label", "Close");
const say = el("p", { className: "vh" });
say.setAttribute("aria-live", "polite");
const panel = el("section", { className: "ai-panel", hidden: true },
  el("div", { className: "ai-head" }, el("h2", { id: "ai-h", textContent: "Ask about Clapper" }), close),
  log, form, el("p", { className: "ai-foot", textContent: "AI answers can be wrong · powered by Claude Haiku" }), say);
panel.setAttribute("role", "dialog"); panel.setAttribute("aria-modal", "true"); panel.setAttribute("aria-labelledby", "ai-h");
document.body.append(bubble, panel);

let session = "", ac = null;
const first = el("div", { className: "ai-first" }, el("p", { textContent: "I answer from this site's docs and its live API. I do not give advice on what to stake." }));
for (const q of picks) { const b = el("button", { type: "button", className: "chip", textContent: q }); b.onclick = () => ask(q); first.append(b); }
log.append(first);

function open() {
  panel.hidden = false;
  bubble.setAttribute("aria-expanded", "true");
  document.documentElement.classList.add("ai-on");
  input.focus({ preventScroll: true });
}
function shut() {
  panel.hidden = true;
  bubble.setAttribute("aria-expanded", "false");
  document.documentElement.classList.remove("ai-on");
  bubble.focus({ preventScroll: true });
}
bubble.onclick = () => (panel.hidden ? open() : shut());
close.onclick = shut;
panel.addEventListener("keydown", (e) => {
  e.stopPropagation(); // the page's own shortcuts stay quiet while the panel has the keyboard
  if (e.key === "Escape") return shut();
  if (e.key !== "Tab") return;
  const f = [...panel.querySelectorAll("button:not([disabled]),textarea,a[href],[tabindex='0']")].filter((x) => x.offsetParent), a = f[0], z = f.at(-1);
  if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); } else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
});
const grow = () => { input.style.height = "auto"; input.style.height = Math.min(120, input.scrollHeight + 2) + "px"; };
input.addEventListener("input", grow);
input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } });
form.addEventListener("submit", (e) => { e.preventDefault(); if (ac) return ac.abort(); ask(input.value); });

async function ask(text) {
  const q = text.trim();
  if (!q || ac) return;
  ac = new AbortController();
  first.remove();
  input.value = ""; grow();
  const out = el("div", { className: "ai-a" }, el("span", { className: "ai-dots" }, el("i"), el("i"), el("i")));
  log.append(el("div", { className: "ai-q", textContent: q }), out);
  log.scrollTop = log.scrollHeight;
  send.textContent = "Stop";
  say.textContent = "Answering";
  let answer = "", note = "", due = false;
  const paint = () => {
    if (due) return;
    due = true;
    requestAnimationFrame(() => { due = false; const end = log.scrollHeight - log.scrollTop - log.clientHeight < 60; render(answer, out); if (end) log.scrollTop = log.scrollHeight; });
  };
  try {
    const r = await fetch("/api/assistant", { method: "POST", signal: ac.signal, headers: { "content-type": "application/json" }, body: JSON.stringify({ question: q, session, page: here }) });
    if (!/event-stream/.test(r.headers.get("content-type") || "")) note = (await r.json()).error || "The assistant did not answer.";
    else {
      const rd = r.body.pipeThrough(new TextDecoderStream()).getReader();
      for (let buf = ""; ;) {
        const { value, done } = await rd.read();
        if (done) break;
        buf += value;
        for (let i; (i = buf.indexOf("\n\n")) >= 0; buf = buf.slice(i + 2)) {
          const m = buf.slice(0, i).match(/^event: (\w+)\ndata: (.*)$/s);
          if (!m) continue;
          const d = JSON.parse(m[2]);
          if (m[1] === "start") session = d.session;
          if (m[1] === "delta") { answer += d.t; paint(); }
          if (m[1] === "error") note = d.error;
          if (m[1] === "done" && d.left <= 5) note = d.left ? `${d.left} question${d.left === 1 ? "" : "s"} left today.` : "That was your last question today. The [docs](/docs) stay open.";
        }
      }
    }
  } catch (e) { note = e.name === "AbortError" ? "Stopped." : "The assistant could not be reached. The [docs](/docs) are open."; }
  ac = null;
  requestAnimationFrame(() => {
    render(answer, out);
    if (note) out.append(inline(note, el("p", { className: "soft" })));
    if (!answer && !note) out.append(el("p", { className: "soft", textContent: "No answer came back. Ask again." }));
    out.dataset.done = "1";
    log.scrollTop = log.scrollHeight;
    say.textContent = out.textContent;
  });
  send.textContent = "Ask";
  if (!panel.hidden && document.activeElement === document.body) input.focus({ preventScroll: true });
}
