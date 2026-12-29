// The scripted walk (launch checklist, Phase 4): a real browser opens every
// way in, as a stranger and as a signed-in account, and every admin board.
//
//   npm run walk
//
// Nothing here touches the live site, the live API or the live database. The
// pages are served from this checkout under their real hostnames, and the API
// (api.nexpoint.co.uk) and the database (Supabase) are stubbed in this file.
// A request to either that no stub knows is a failure, so a page that starts
// calling something new is noticed here. The one thing fetched from the
// network is the pinned supabase-js build the boards load from the CDN.
//
//   WALK_ADMIN_DIR=/path/to/engine/app npm run walk   walks the boards from
//       the engine's source instead of this repo's deploy copy, to prove a
//       change before the admin sync.
//   WALK_BROWSER=/path/to/chrome   uses that browser.
//   WALK_ONLY=boards (or public)   runs one half; WALK_ONLY=sign runs the
//       consultancy sign-up page alone, WALK_ONLY=terms every terms screen (plan 078).
//   WALK_PARTS=walkWall,walkBoard   runs only the parts named (the function
//       names in this file), for a quick look at one journey while writing a
//       step. A run for a merge is the whole walk.
//   WALK_SHOTS=/some/folder   also saves a desktop and a phone picture of each
//       terms screen there, in the real fonts (the one case that fetches them),
//       for reading the screens before a switch. Use with WALK_ONLY=terms.
//       With WALK_PARTS=walkWallShots it takes the blurred wall, the home
//       page and the old addresses instead (plan 110).
//   WALK_TERMS_DIR=/path/to/docs/terms   puts the real documents in those pictures.
//   WALK_ORIGIN=cloudflare-pages   serves the pages the way Cloudflare Pages
//       will (plan 053) instead of the way GitHub Pages does: .html
//       addresses redirect, unknown ones get 404.html, and the hub
//       subdomains go through the subdomain router's mapping.
import { chromium } from "playwright-core";
import { readFileSync, existsSync, statSync, readdirSync } from "node:fs";
import { join, dirname, resolve, extname, sep } from "node:path";
import { homedir } from "node:os";

const ROOT = resolve(dirname(new URL(import.meta.url).pathname), "..");
const ADMIN_DIR = process.env.WALK_ADMIN_DIR ? resolve(process.env.WALK_ADMIN_DIR) : join(ROOT, "admin");
const ONLY = process.env.WALK_ONLY || "";
const SHOTS = process.env.WALK_SHOTS || "";
const ORIGIN = process.env.WALK_ORIGIN || "github-pages";
if (!["github-pages", "cloudflare-pages"].includes(ORIGIN)) {
  console.error(`walk: WALK_ORIGIN must be github-pages or cloudflare-pages, not ${ORIGIN}`);
  process.exit(2);
}

const APEX = "https://nexpoint.co.uk";
const PRINT = "https://printhub.nexpoint.co.uk";
const MILL = "https://millhub.nexpoint.co.uk";
const OPPS = "https://opportunities.nexpoint.co.uk";
const FOLDERS = {
  "nexpoint.co.uk": "",
  "printhub.nexpoint.co.uk": "printhub",
  "millhub.nexpoint.co.uk": "millhub",
  "opportunities.nexpoint.co.uk": "opportunities",
};
const API_HOST = "api.nexpoint.co.uk";
const DB_HOST = "synywukadvjpjjxjylwk.supabase.co";
const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg", ".svg": "image/svg+xml", ".webp": "image/webp", ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8", ".xml": "application/xml", ".woff2": "font/woff2", ".mp4": "video/mp4",
};

// ---------------------------------------------------------------- results
const results = [];
let area = "";
const check = (name, ok, detail = "") => {
  results.push({ area, name, ok: !!ok, detail: ok ? "" : String(detail || "") });
};
/* One step of a walk. A step that throws (a timeout, a missing element) is a
   failed check with the reason, and the walk carries on to the next. */
async function step(name, fn) {
  try {
    const out = await fn();
    check(name, out !== false, out === false ? "the expectation was false" : "");
  } catch (e) {
    check(name, false, String(e && e.message ? e.message : e).split("\n")[0].slice(0, 300));
  }
}
/* The one row a write carried: a write of two rows, or of none, fails. */
const oneRow = (w) => {
  const rows = [].concat(w.body);
  if (rows.length !== 1) throw new Error(`the write carried ${rows.length} rows, want 1`);
  return rows[0];
};
const sortedKeys = (o) => (o && typeof o === "object" && !Array.isArray(o)
  ? Object.fromEntries(Object.keys(o).sort().map((k) => [k, sortedKeys(o[k])])) : o);
const eq = (got, want, what) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
  return true;
};
const has = (text, part, what) => {
  if (!String(text || "").includes(part)) throw new Error(`${what}: ${JSON.stringify(String(text || "").slice(0, 160))} does not include ${JSON.stringify(part)}`);
  return true;
};
/* The trap field: no person can reach it, and no browser fills it on its
   own. On 29 October 2026 Chrome filled the old company_url trap from a
   saved address when a real person accepted an autofill suggestion, and the
   worker dropped the registration. So the trap carries nothing autofill
   reads as a website, company or organisation field, no label, and one
   autocomplete token, one-time-code, which browsers honour and never fill
   from an address. */
const AUTOFILL_WORDS = /url|web|site|compan|organi[sz]|business|firm|name|mail|tel|fax|phone|address|street|city|town|post|zip|country|region|state|province|county|locality|org|first|last|surname|user|login|card|cvc|cvv|csc|otp/i;
async function trapUnreachable(trap) {
  const a = await trap.evaluate((n) => ({
    right: n.getBoundingClientRect().right, tab: n.tabIndex, hidden: n.getAttribute("aria-hidden"),
    autocomplete: n.getAttribute("autocomplete"), labels: n.labels ? n.labels.length : 0,
    name: n.getAttribute("name") || "", id: n.id || "", placeholder: n.getAttribute("placeholder") || "", label: n.getAttribute("aria-label") || "",
  }));
  if (!(a.right < 0 && a.tab === -1 && a.hidden === "true")) throw new Error("the trap is reachable: " + JSON.stringify(a));
  if (a.autocomplete !== "one-time-code" || a.labels) throw new Error("a browser may fill the trap: " + JSON.stringify(a));
  for (const k of ["name", "id", "placeholder", "label"]) if (AUTOFILL_WORDS.test(a[k])) throw new Error(`the trap's ${k} reads as a field autofill fills: ` + JSON.stringify(a));
  return true;
}

// ---------------------------------------------------------------- the people
/* Meets the live password rule (plan 093, 14 November 2026): 8 or more,
   with a lower-case letter, a capital, a number and a symbol. */
const PASSWORD = "Walk-password-1";
const USER = {
  id: "00000000-0000-4000-8000-000000000001", name: "Walk Tester", company: "ZZ Walk Test Ltd",
  email: "walk@example.com", town: "Leeds", country: "United Kingdom", region: "Europe",
  email_confirmed: true, confirmed: true,
};
const ADMIN_EMAIL = "willlawrie@nexpoint.co.uk";
const MFA_CODE = "123456";
const now = () => Math.floor(Date.now() / 1000);
const b64u = (v) => Buffer.from(typeof v === "string" ? v : JSON.stringify(v)).toString("base64url");
const FACTOR = { id: "factor-1", factor_type: "totp", status: "verified", friendly_name: "NexPoint admin",
  created_at: "2026-10-01T14:00:00Z", updated_at: "2026-10-01T14:00:00Z" };
const adminUser = (factors = [FACTOR]) => ({
  id: "00000000-0000-4000-8000-0000000000aa", aud: "authenticated", role: "authenticated", email: ADMIN_EMAIL,
  email_confirmed_at: "2026-09-01T09:00:00Z", app_metadata: { provider: "email" }, user_metadata: {},
  created_at: "2026-09-01T09:00:00Z", updated_at: "2026-09-01T09:00:00Z", factors,
});
/* A session the pinned client will accept: it reads the level from the
   token's own payload and never checks the signature. */
const adminSession = (aal, factors) => {
  const t = now();
  const token = [b64u({ alg: "HS256", typ: "JWT" }), b64u({
    sub: adminUser().id, email: ADMIN_EMAIL, role: "authenticated", aud: "authenticated", aal,
    amr: [{ method: "password", timestamp: t }].concat(aal === "aal2" ? [{ method: "totp", timestamp: t }] : []),
    session_id: "walk-session", iat: t, exp: t + 3600,
  }), b64u("walk-signature")].join(".");
  return { access_token: token, token_type: "bearer", expires_in: 3600, expires_at: t + 3600,
    refresh_token: "walk-refresh", user: adminUser(factors) };
};

// ---------------------------------------------------------------- the world
/* One per scenario: who is signed in, what the API and the database answer,
   and a record of everything the pages asked for. */
function newWorld(over = {}) {
  return Object.assign({
    user: null,          // the signed-in hub account, or null for a stranger
    summary: null,       // GET /account/summary for that account
    api: {},             // "METHOD /path" -> (world, req) => [status, body]; a scenario's own answers
    calls: [],           // every API call: { method, path, query, body, location }, the last the one the page named (plan 111)
    rows: {},            // database table -> rows
    reads: [],           // database reads: { table }
    writes: [],          // database writes: { method, table, body }
    strays: [],          // requests no stub knew
    missing: [],         // files a page asked for that are not in the checkout
    copies: [],          // Web3Forms copies of the homepage form
    factors: undefined,  // the operator's second factors (undefined: one verified)
    dialog: "accept",    // how a prompt or a confirm is answered
    terms: undefined,    // what /auth/me says the account holds; undefined: an answer with no `terms`
  }, over);
}

const EMPTY_SUMMARY = {
  signed_in: true, email_confirmed: true, org: null, site: null,
  listings: [], requests: [], offers: [], introductions: [],
  orders_logged_this_month: [], fees_owed: [], open_strikes: [],
  declarations: { current: null, history: [], lines: [] }, evidence_counts: {}, statements: [],
  score: null, hubs_used: [], relationships: [],
  // Projects task 356: the Membership section's field; null hides the section
  membership: null,
};

/* The terms files are hard-wrapped at about 95 characters, so a paragraph, an
   aside in italics and a list item each arrive on more than one line. The
   reader must join them: on 6 October 2026 the live terms page showed every
   source line as its own paragraph, with the aside's asterisks visible. */
const WRAPPED_TERMS = "# Walk terms\n\n*Version 1.0 · effective 19 October 2026.*\n*Accepted at registration, and again on your next action after a new\nversion takes effect.*\n\n" +
  "The walk's stand-in text, written\nto be read rather than litigated. It wraps\nonto three lines.\n\n" +
  "## 1. A heading\n\n- one item that\n  wraps\n- two\n\n---\n\n**A title on its own line**\nRef [REQ-0001] · [hub] · [date]\n\nA last paragraph.";
const WRAPPED_HTML = {
  paragraphs: ["Version 1.0 · effective 19 October 2026. Accepted at registration, and again on your next action after a new version takes effect.",
    "The walk's stand-in text, written to be read rather than litigated. It wraps onto three lines.",
    "A title on its own line", "Ref [REQ-0001] · [hub] · [date]", "A last paragraph."],
  italics: ["Version 1.0 · effective 19 October 2026.", "Accepted at registration, and again on your next action after a new version takes effect."],
  items: ["one item that wraps", "two"],
  bold: ["A title on its own line"],
  rules: 1,
};
const readRendered = (root) => ({
  paragraphs: [...root.querySelectorAll("p")].map((p) => p.textContent.trim()),
  italics: [...root.querySelectorAll("em")].map((e) => e.textContent.trim()),
  items: [...root.querySelectorAll("li")].map((e) => e.textContent.trim()),
  bold: [...root.querySelectorAll("p > strong:only-child")].map((e) => e.textContent.trim()),
  rules: root.querySelectorAll("hr").length,
});

/* The consultancy sign-up link (sign/), as the worker's /signup/* routes
   describe it: one state shape for both. A ready link carries the agreement
   the client signs: the Introduction Agreement, a blank line, then the
   Master Terms under its own "# " title, with the signer's fields left as "[completed when you sign]". The
   walk's stand-in has every construct the real text uses (headings at three
   levels, bold clause numbers, the fee table, bullets, a list followed
   straight on by a clause) and two hostile values a client field could
   carry, which must arrive as text. */
const SIGN_TOKEN = "e".repeat(64);
const SIGN_FILLER = Array.from({ length: 24 }, (_, i) =>
  `**9.${i + 1}** A stand-in clause, long enough that the agreement runs past the panel and has to be scrolled to be read to its end.`).join("\n\n");
const SIGN_AGREEMENT_TEXT = "# Introduction Agreement\n\nVersion 2.3, October 2026\n\n## Parties\n\n" +
  "Client: Midlands 3D Printing & Co <Ltd>\n\nAddress: 1 <img src=x onerror=\"window.__npPwned=1\"> Road, Stone\n\n" +
  "## 2. Fees\n\n### 2.1 Upfront Search and Engagement Fee\n\n**2.1.1** Amount: £5,000 (GBP)\n\n" +
  "**2.2.3** The applicable fee rates are:\n\n| Year after first order | NexPoint fee as a percentage of Net Revenue |\n|---|---|\n" +
  "| Year 1 | 6% |\n| Year 2 | 5% |\n| After Year 5 | 0% |\n\n" +
  "**2.3** **Alternative or Additional Fees** - Not applicable.\n\n" +
  "**3.** **Reporting** - Within 14 days the Client must provide a statement showing:\n\n" +
  "- (a) each sale or transaction involving the Introduced Party;\n- (b) the relevant invoice dates, per-unit sales price and Net Revenue;\n" +
  "**4.** **Invoicing** - NexPoint will issue quarterly invoices.\n\n" +
  "## Signature\n\nName: [completed when you sign]\n\nPosition: [completed when you sign]\n\nDate: [completed when you sign]\n\n" +
  "# Master Terms of Business and Introduction Agreement\n\nVersion 2.3, October 2026\n\n## 1. Parties\n\n" +
  "**1.1** A clause <script>window.__npPwned=2</script> with a script in it, and a lone * asterisk.\n\n" + SIGN_FILLER + "\n";
const SIGN_AGREEMENT = { version: "2.3", text: SIGN_AGREEMENT_TEXT, hash: "a".repeat(64) };
/* What the panel must show for that text. */
const SIGN_RENDERED = {
  h2: ["Introduction Agreement", "Master Terms of Business and Introduction Agreement"],
  h3: ["Parties", "2. Fees", "Signature", "1. Parties"],
  h4: ["2.1 Upfront Search and Engagement Fee"],
  head: ["Year after first order", "NexPoint fee as a percentage of Net Revenue"],
  rows: [["Year 1", "6%"], ["Year 2", "5%"], ["After Year 5", "0%"]],
  items: ["(a) each sale or transaction involving the Introduced Party;", "(b) the relevant invoice dates, per-unit sales price and Net Revenue;"],
  rules: 0,
  divided: [false, true],
  pending: 3,
};
/* Where the invoice goes unless the signer says otherwise: the accounts
   address NexPoint put on the link, or the signer's own (spec section 2b). */
const SIGN_INVOICE_DEFAULT = "accounts@midlands3d.example";
const signupState = (status, over = {}) => Object.assign({
  status, company: "Midlands 3D Printing & Co <Ltd>", signer_name: "Jo Bloggs",
  fee: { amount: 5000, currency: "GBP", display: "£5,000" },
  service: "Finding UK clinics for your insoles",
  signed_at: null, paid_at: null, invoice: null,
}, status === "ready" ? { agreement: SIGN_AGREEMENT, invoice_email_default: SIGN_INVOICE_DEFAULT } : {}, over);
const SIGN_BANK_GBP = { "Account name": "NexPoint Global Limited", "Sort code": "00-00-00", "Account number": "00000000" };
const signupInvoice = (over = {}) => Object.assign({ number: "INV-1011", amount_display: "£5,000", due_date: "2026-11-18",
  pay_url: "https://in.xero.com/walk-invoice", pay_by_bank: true, bank: SIGN_BANK_GBP }, over);
const signupLink = (w, req) => (w.signup && req.body && req.body.token === w.signup.token ? w.signup : null);

/* The worker's answers, as the pages meet them. Keyed by method and path. */
const API = {
  "GET /auth/me": (w) => (w.user ? [200, Object.assign({ ok: true, signed_in: true, member: w.user, closed: !!w.closed },
    w.terms === undefined ? {} : { terms: w.terms })] : [200, { ok: true, signed_in: false }]),
  /* Plan 069: the holder closes and reopens from the account page. A closed
     scenario sets w.closed = { at }; w.host says whether the account hosts
     (the dialog's words); w.live is the live-relationship count. A scenario
     with closeRoutes: false stands for a worker without the routes, whose
     profile answer carries no `closed` key. */
  "POST /account/close": (w, req) => {
    if (!w.user) return [401, { error: "sign in required" }];
    if (w.closed) return [409, { error: "already_closed" }];
    const typed = String((req.body || {}).confirm_name || "").trim().toLowerCase();
    if (typed !== w.user.company.toLowerCase()) return [422, { error: "name_mismatch" }];
    if ((req.body || {}).current_password !== PASSWORD) return [400, { error: "current_password_wrong" }];
    w.closed = { at: "2026-10-22T09:00:00Z" };
    return [200, { ok: true, closed_at: w.closed.at, host: !!w.host, relationships_live: w.live || 0 }];
  },
  "POST /account/reopen": (w) => {
    if (!w.user) return [401, { error: "sign in required" }];
    if (!w.closed) return [409, { error: "not_closed" }];
    w.closed = null;
    return [200, { ok: true, paused: false }];
  },
  "POST /auth/login": (w, req) => {
    if (req.body && req.body.email === USER.email && req.body.password === PASSWORD) { w.user = USER; return [200, { ok: true, member: USER }]; }
    return [401, { error: "invalid_credentials" }];
  },
  "POST /auth/logout": (w) => { w.user = null; return [200, { ok: true }]; },
  "POST /auth/register": () => [200, { ok: true }],
  // plan 073 (D7): the door's read of a portal invitation; a link with no live one
  "POST /auth/portal-invite": () => [404, { error: "not_found" }],
  // the site map's two lookups (plan 046): a place for a search, a place for a pin
  "GET /geocode/search": () => [200, { ok: true, point: { lat: 53.8, lng: -1.55 } }],
  "GET /geocode/reverse": () => [200, { ok: true, town: "Leeds", country: "United Kingdom", region: "uk" }],
  "POST /auth/resend-confirmation": () => [200, { ok: true }],
  "POST /auth/reset-request": () => [200, { ok: true }],
  "POST /auth/confirm": (w) => { w.user = USER; return [200, { ok: true, email: USER.email, member: USER }]; },
  // plan 078: three documents; the two retired layers answer 422, as the worker does
  "GET /terms/current": (w, req) => (["introduction", "opportunity"].includes(req.query.layer)
    ? [422, { error: "unknown layer" }]
    : [200, { ok: true, id: 12, layer: req.query.layer || "platform", version: "1.0",
      title: "NexPoint terms (walk)", body_md: WRAPPED_TERMS }]),
  "POST /terms/platform/accept": () => [200, { ok: true }],
  "POST /requests": () => [200, { ok: true }],
  "GET /account/summary": (w) => {
    if (!w.user) return [401, { error: "unauthenticated" }];
    const s = w.summary || EMPTY_SUMMARY;
    if (!w.closed) return [200, Object.assign({}, s, { closed: null })];
    return [200, Object.assign({}, s, {
      closed: { at: w.closed.at, by_you: true, host_was: !!w.host, relationships_live: w.live || 0,
        retention_until: w.retentionUntil === undefined ? "2032-10-22" : w.retentionUntil, reopen: true },
      site: Object.assign({}, s.site || {}, { closed: true, removed: true }),
    })];
  },
  /* Plan 113: a clinic says whether it has ordered. A question once answered
     is no longer sent, and answering it again is a 409. */
  "POST /introductions/order-check": (w, req) => {
    const open = (w.summary && w.summary.order_questions) || [], b = req.body || {};
    if (!open.some((q) => q.introduction_id === b.introduction_id)) return [409, { error: "already answered" }];
    w.summary = Object.assign({}, w.summary, { order_questions: open.filter((q) => q.introduction_id !== b.introduction_id) });
    return [200, { ok: true, answer: b.answer, ask_again: b.answer === "not_yet" }];
  },
  // the account's logo (plan 055, decision 25): none until a scenario says otherwise
  "GET /account/logo": (w) => (w.user ? [200, { ok: true, url: w.logo || null, expires_in: 60 }] : [401, { error: "sign in required" }]),
  "GET /opportunities/briefs": () => [200, { ok: true, briefs: [] }],
  "GET /vocab": () => [200, { ok: true, items: [] }],
  "GET /attributes": () => [200, { ok: true, attributes: [] }],
  "GET /listings/mine": () => [200, { ok: true, listing: null }],
  "GET /host/application": () => [200, { ok: true, application: null }],
  // the search is a POST that needs the Seeker Agreement held (plan 078); no site by default
  "POST /listings/search": () => [200, { ok: true, search_id: 1, matches: [], no_match: true,
    seeker_point: null, region: null, region_unknown: true, terms_version: 12 }],
  // the account page's people sections (plan 052, wave 3): the user, the users, the invitations
  "GET /account/profile": (w) => (w.user ? [200, { ok: true, profile: w.profile || { name: w.user.name, email: w.user.email,
    phone: null, town: w.user.town, country: w.user.country, region: null, role: "owner", pending_email: null },
    account: w.closeRoutes === false ? { name: w.user.company, website: null }
      : { id: "org-walk", name: w.user.company, website: null, closed: w.closed || null, host: !!w.host } }]
    : [401, { error: "sign in required" }]),
  "GET /account/users": (w) => (w.user ? [200, { ok: true, users: w.users || [{ user_id: w.user.id, name: w.user.name,
    email: w.user.email, role: "owner", confirmed: true, joined_at: "2026-10-01T09:00:00Z", you: true }] }] : [401, { error: "sign in required" }]),
  "GET /account/invites": (w) => (w.user ? [200, { ok: true, invites: w.invites || [] }] : [401, { error: "sign in required" }]),
  /* Plan 111: the account's locations. An ordinary account by default: its
     own account only, nothing to add, so the pages draw no tabs. */
  "GET /locations": (w) => (w.user ? [200, w.locations || { main: "00000000-0000-4000-8000-000000000001", can_add: false, free_left: 0,
    locations: [{ org_id: "00000000-0000-4000-8000-000000000001", label: "Main", town: w.user.town || null, country: w.user.country || null,
      listing_status: "none", membership: "none", unpaid: false, hidden: false, is_main: true }] }] : [401, { error: "sign in required" }]),
  /* The consultancy sign-up page (sign/): one link, kept on world.signup as
     { token, state, raised }. Accepting moves a ready link to signed, as the
     worker's /signup/accept does, refusing what it refuses; the next look
     after that finds the invoice raised (world.signup.raised), as the
     worker's own invoicing would. Any other token is the one bad-link answer. */
  "POST /signup/view": (w, req) => {
    const s = signupLink(w, req);
    if (!s) return [400, { error: "link_invalid" }];
    if (s.state.status === "signed" && s.raised) s.state = s.raised;
    return [200, { ok: true, state: s.state }];
  },
  "POST /signup/accept": (w, req) => {
    const s = signupLink(w, req);
    if (!s) return [400, { error: "link_invalid" }];
    if (s.state.status !== "ready") return [409, { error: "already_signed", state: s.state }];
    const b = req.body || {};
    if (b.agreement_hash !== s.state.agreement.hash) return [409, { error: "agreement_changed", state: s.state }];
    const name = String(b.signer_name || "").trim();
    const position = String(b.signer_position || "").trim();
    if (!name) return [422, { error: "signer_name required" }];
    if (!position) return [422, { error: "signer_position required" }];
    if (b.agree !== true) return [422, { error: "agreement not accepted" }];
    const invoiceEmail = String(b.invoice_email || "").trim().toLowerCase();
    if (!invoiceEmail) return [422, { error: "invoice_email required" }];
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(invoiceEmail)) return [422, { error: "invalid invoice_email" }];
    const po = String(b.purchase_order || "").trim();
    if (po.length > 50) return [422, { error: "purchase_order too long" }];
    s.state = signupState("signed", { signed_at: "2026-10-19T10:00:00Z", signed_name: name, signed_position: position,
      invoice_email: invoiceEmail, purchase_order: po || null });
    return [200, { ok: true, state: s.state }];
  },
};

// ---------------------------------------------------------------- routing
function cors(request) {
  const h = request.headers();
  return {
    "access-control-allow-origin": h.origin || "*",
    "access-control-allow-credentials": "true",
    "access-control-allow-methods": "GET,POST,PATCH,PUT,DELETE,HEAD,OPTIONS",
    "access-control-allow-headers": h["access-control-request-headers"] || "*",
    "access-control-expose-headers": "content-range",
    vary: "origin",
  };
}
const jsonBody = (request) => {
  try { return JSON.parse(request.postData() || "null"); } catch { return null; }
};

async function answerApi(world, route, request, url) {
  if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors(request) });
  const key = `${request.method()} ${url.pathname}`;
  const req = { method: request.method(), path: url.pathname, query: Object.fromEntries(url.searchParams), body: jsonBody(request),
    origin: request.headers().origin || "", location: request.headers()["x-nexpoint-location"] || "" };
  world.calls.push(req);
  /* Plan 052 item 1: /auth/me can fail at the network (meFailures, counted
     down) or never answer at all (meHang). */
  if (key === "GET /auth/me" && world.meFailures > 0) { world.meFailures--; return route.abort("failed"); }
  if (key === "GET /auth/me" && world.meHang) return;
  /* An answer that comes late (world.meDelay, ms), as the live one does: the
     page has painted by then, so a header drawn twice shows its slide. */
  if (key === "GET /auth/me" && world.meDelay) await new Promise((r) => setTimeout(r, world.meDelay));
  /* A route named in world.dropOnce fails at the network the first time it is asked. */
  if (world.dropOnce && world.dropOnce.has(key)) { world.dropOnce.delete(key); return route.abort("failed"); }
  /* A route named in world.hang is never answered (the vocabulary, in the account walk). */
  if (world.hang && world.hang.has(key)) return;
  /* A path with an id in it is matched by its shape. */
  const shaped = key.replace(/\/\d+(\/|$)/g, "/:id$1");
  const fn = world.api[key] || world.api[shaped] || API[key] || API[shaped];
  if (!fn) {
    world.strays.push(`API ${key}`);
    return route.fulfill({ status: 404, headers: cors(request), contentType: "application/json", body: JSON.stringify({ error: "http_404" }) });
  }
  const [status, body] = await fn(world, req);
  return route.fulfill({ status, headers: cors(request), contentType: "application/json", body: JSON.stringify(body) });
}

async function answerDb(world, route, request, url) {
  const headers = cors(request);
  const method = request.method();
  if (method === "OPTIONS") return route.fulfill({ status: 204, headers });
  const send = (status, body, extra = {}) => route.fulfill({
    status, headers: Object.assign({}, headers, extra), contentType: "application/json",
    body: body === undefined ? "" : JSON.stringify(body),
  });
  const p = url.pathname;
  const body = jsonBody(request);

  // --- the sign-in service
  if (p === "/auth/v1/token") {
    if (url.searchParams.get("grant_type") === "refresh_token") return send(200, adminSession(world.aal || "aal2", world.factors));
    if (body && body.email === ADMIN_EMAIL && body.password === PASSWORD) { world.aal = "aal1"; return send(200, adminSession("aal1", world.factors)); }
    return send(400, { code: 400, error_code: "invalid_credentials", msg: "Invalid login credentials" });
  }
  if (p === "/auth/v1/user") return send(200, adminUser(world.factors));
  /* Setting up a second factor: the QR and the key to type by hand. */
  if (p === "/auth/v1/factors" && method === "POST") return send(200, { id: "factor-new", type: "totp", friendly_name: "NexPoint admin",
    totp: { qr_code: "<svg xmlns='http://www.w3.org/2000/svg' width='10' height='10'></svg>", secret: "WALKSECRET", uri: "otpauth://totp/walk" } });
  if (p === "/auth/v1/logout") return send(204);
  if (/^\/auth\/v1\/factors\/[^/]+\/challenge$/.test(p)) return send(200, { id: "challenge-1", type: "totp", expires_at: now() + 300 });
  if (/^\/auth\/v1\/factors\/[^/]+\/verify$/.test(p)) {
    if (body && body.code === MFA_CODE) { world.aal = "aal2"; return send(200, adminSession("aal2", world.factors)); }
    return send(422, { code: 422, error_code: "mfa_verification_failed", msg: "Invalid TOTP code entered" });
  }

  // --- the tables
  const table = (p.match(/^\/rest\/v1\/([^/]+)$/) || [])[1];
  const rpc = (p.match(/^\/rest\/v1\/rpc\/([^/]+)$/) || [])[1];
  if (rpc) { world.reads.push({ table: "rpc:" + rpc, body }); return send(200, []); }
  if (table) {
    if (method === "GET" || method === "HEAD") {
      world.reads.push({ table });
      const rows = FILTERED.has(table) ? postgrest(world.rows[table] || [], url.searchParams) : (world.rows[table] || []);
      const range = rows.length ? `0-${rows.length - 1}/${rows.length}` : "*/0";
      if ((request.headers().accept || "").includes("vnd.pgrst.object+json")) {
        if (rows.length === 1) return send(200, rows[0], { "content-range": range });
        return send(406, { code: "PGRST116", details: `The result contains ${rows.length} rows`, hint: null,
          message: "JSON object requested, multiple (or no) rows returned" });
      }
      /* A paged read asks for a range; a short page ends it. */
      const from = Number((request.headers().range || "").split("-")[0]) || Number(url.searchParams.get("offset")) || 0;
      return method === "HEAD" ? send(200, undefined, { "content-range": range }) : send(200, rows.slice(from), { "content-range": range });
    }
    world.writes.push({ method, table, body });
    const back = (request.headers().prefer || "").includes("return=representation")
      ? (Array.isArray(body) ? body : [body]).map((r, i) => Object.assign({ id: 9000 + i }, r)) : undefined;
    return send(method === "POST" ? 201 : 200, back === undefined ? undefined : back);
  }
  world.strays.push(`DB ${method} ${p}`);
  return send(404, { message: "the walk has no stub for this" });
}

/* The tables whose reads the new pages filter (plan 072): the Inbox reads
   our open tasks (done_at is null) and the ones done in the last 14 days,
   and the cards still set aside (restored_at is null);
   System reads the Inbox's failed-run cards and a job's newest run that did
   work. For these the stub answers as PostgREST would: the filters, the
   order and the limit. Every other table answers its rows as given. */
const FILTERED = new Set(["crm_tasks", "crm_inbox_dismissals", "inbox", "engine_runs"]);
const NOT_FILTERS = new Set(["select", "order", "limit", "offset", "on_conflict", "columns"]);
function postgrest(rows, params) {
  const unquote = (v) => v.replace(/^"(.*)"$/, "$1");
  const test = (cell, expr) => {
    if (expr.startsWith("not.")) return !test(cell, expr.slice(4));
    const dot = expr.indexOf("."), op = expr.slice(0, dot), arg = expr.slice(dot + 1);
    const v = cell == null ? null : String(cell);
    if (op === "is") return arg === "null" ? cell == null : String(cell) === arg;
    if (op === "in") return v != null && arg.replace(/^\(|\)$/g, "").split(",").map(unquote).includes(v);
    if (v == null) return false;
    return { eq: v === arg, neq: v !== arg, gt: v > arg, gte: v >= arg, lt: v < arg, lte: v <= arg }[op] ?? true;
  };
  let out = rows.filter((r) => [...params].every(([k, expr]) => NOT_FILTERS.has(k) || test(r[k], expr)));
  const order = params.get("order");
  if (order) {
    const [col, dir] = order.split(",")[0].split(".");
    out = out.slice().sort((a, b) => (a[col] > b[col] ? 1 : a[col] < b[col] ? -1 : 0) * (dir === "desc" ? -1 : 1));
  }
  if (params.get("limit")) out = out.slice(0, Number(params.get("limit")));
  return out;
}

function serveFile(world, route, url) {
  if (ORIGIN === "cloudflare-pages") return servePages(world, route, url);
  const folder = FOLDERS[url.hostname];
  let rel = decodeURIComponent(url.pathname);
  let base = join(ROOT, folder);
  if (url.hostname === "nexpoint.co.uk" && (rel === "/admin" || rel.startsWith("/admin/"))) { base = ADMIN_DIR; rel = rel.slice("/admin".length) || "/"; }
  let file = resolve(join(base, rel));
  if (file !== base && !file.startsWith(base + sep)) return route.fulfill({ status: 403, body: "outside the site" });
  if (existsSync(file) && statSync(file).isDirectory()) {
    /* GitHub Pages sends a folder path without its slash to the slash. */
    if (!url.pathname.endsWith("/")) return route.fulfill({ status: 301, headers: { location: url.origin + url.pathname + "/" + url.search } });
    file = join(file, "index.html");
  }
  if (!existsSync(file)) {
    if (!/favicon\.ico$/.test(file)) world.missing.push(url.href);
    return route.fulfill({ status: 404, contentType: "text/plain", body: "not found" });
  }
  return route.fulfill({ status: 200, contentType: MIME[extname(file)] || "application/octet-stream",
    headers: { "access-control-allow-origin": "*" }, body: readFileSync(file) });
}

/* WALK_ORIGIN=cloudflare-pages (plan 053): answer the way Cloudflare Pages
   will. /x.html is a 308 to /x and /x/index.html a 308 to /x/, query kept;
   /x serves x.html; a folder without its slash is a 308 to the slash; a file
   asked for with a trailing slash is a 308 to drop it; anything missing gets
   the site's 404.html with status 404. `path` is the address on the apex,
   still URL-encoded; the answer is { file }, { redirect } or { missing }. */
function pagesAnswer(path) {
  if (path.endsWith("/index.html")) return { redirect: path.slice(0, -"index.html".length) };
  if (path.endsWith(".html")) return { redirect: path.slice(0, -".html".length) };
  if (path === "/admin") return { redirect: "/admin/" };
  let rel = decodeURIComponent(path);
  let base = ROOT;
  if (rel.startsWith("/admin/")) { base = ADMIN_DIR; rel = rel.slice("/admin".length); }
  const file = resolve(join(base, rel));
  if (file !== base && !file.startsWith(base + sep)) return { missing: true };
  const isFile = (f) => existsSync(f) && statSync(f).isFile();
  if (rel.endsWith("/")) {
    if (isFile(join(file, "index.html"))) return { file: join(file, "index.html") };
    if (file !== base && isFile(file + ".html")) return { redirect: path.replace(/\/+$/, "") };
    return { missing: true };
  }
  if (isFile(file)) return { file };
  if (isFile(file + ".html")) return { file: file + ".html" };
  if (isFile(join(file, "index.html"))) return { redirect: path + "/" };
  return { missing: true };
}

/* A redirect the walk answers is not routed again: Playwright sends the
   browser's next hop to the real network, which here is the live site (seen
   on 20 Oct: the live pages' Cloudflare email script turned up as a missing
   file). So a page load gets a stub that moves to the target itself, which
   the walk does route, keeping the hash as a real redirect would; any other
   request gets the target's answer straight away. */
function pagesRedirect(world, route, target, hops) {
  if (route.request().isNavigationRequest()) {
    return route.fulfill({ status: 200, contentType: MIME[".html"],
      body: `<!doctype html><script>location.replace(${JSON.stringify(target)} + location.hash)</script>` });
  }
  return servePages(world, route, new URL(target), hops + 1);
}

function servePages(world, route, url, hops = 0) {
  if (hops > 4) {
    world.missing.push(`${url.href} (more than four redirects)`);
    return route.fulfill({ status: 508, contentType: "text/plain", body: "too many redirects" });
  }
  const folder = FOLDERS[url.hostname];
  let path = url.pathname;
  if (folder) {
    /* The subdomain router's mapping, exactly as
       ~/Documents/Claude/Projects/Nexpoint/_system/subdomain-router/worker.js
       does it (plan 053 A1): a trailing index.html goes, any other .html goes,
       and the hub's folder goes in front. Keep the two in step. */
    if (path.endsWith("/index.html")) path = path.slice(0, -"index.html".length);
    else if (path.endsWith(".html")) path = path.slice(0, -".html".length);
    path = `/${folder}${path}`;
  }
  const answer = pagesAnswer(path);
  if (answer.redirect) {
    if (!folder) return pagesRedirect(world, route, url.origin + answer.redirect + url.search, hops);
    /* The router turns the origin's redirect into a 302 on the subdomain, and
       answers 502 rather than redirect an address to itself. */
    const back = answer.redirect.replace(new RegExp(`^/${folder}(?=[/?#]|$)`), "") || "/";
    const target = `${url.origin}${back}${url.search}`;
    if (target === url.origin + url.pathname + url.search) {
      world.missing.push(`${url.href} (the router would redirect it to itself)`);
      return route.fulfill({ status: 502, contentType: "text/plain", body: "redirect to itself" });
    }
    return pagesRedirect(world, route, target, hops);
  }
  if (answer.missing) {
    if (!/favicon\.ico$/.test(path)) world.missing.push(url.href);
    return route.fulfill({ status: 404, contentType: MIME[".html"], body: readFileSync(join(ROOT, "404.html")) });
  }
  return route.fulfill({ status: 200, contentType: MIME[extname(answer.file)] || "application/octet-stream",
    headers: { "access-control-allow-origin": "*" }, body: readFileSync(answer.file) });
}

const TURNSTILE = `window.turnstile = {
  render: function (box, o) { setTimeout(function () { o.callback("walk-turnstile-token"); }, 0); return "walk-widget"; },
  remove: function () {}, reset: function () {} };`;

async function routeAll(context, world) {
  await context.route("**/*", async (route) => {
    const request = route.request();
    let url;
    try { url = new URL(request.url()); } catch { return route.abort(); }
    if (url.protocol === "data:" || url.protocol === "blob:" || url.protocol === "about:") return route.continue();
    const host = url.hostname;
    if (host in FOLDERS) return serveFile(world, route, url);
    if (host === API_HOST) return answerApi(world, route, request, url);
    if (host === DB_HOST) return answerDb(world, route, request, url);
    /* The pinned supabase-js build: the real file, so its integrity check holds. */
    if (host === "cdn.jsdelivr.net") return route.continue();
    if (SHOTS && (host === "fonts.googleapis.com" || host === "fonts.gstatic.com")) return route.continue();
    if (host === "fonts.googleapis.com") return route.fulfill({ status: 200, contentType: "text/css", body: "" });
    if (host === "challenges.cloudflare.com") return route.fulfill({ status: 200, contentType: "text/javascript", body: TURNSTILE });
    /* The sign-up page signs on the page itself (19 Oct 2026): DocuSign is out,
       so anything it asks of a DocuSign host is a failure. */
    if (/(^|\.)docusign\.(com|net)$/.test(host)) { world.strays.push(`DocuSign ${request.method()} ${host}${url.pathname}`); return route.abort(); }
    if (host === "api.web3forms.com") {
      if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors(request) });
      world.copies.push(jsonBody(request));
      return route.fulfill({ status: 200, headers: cors(request), contentType: "application/json", body: JSON.stringify({ success: true }) });
    }
    /* Anything else (fonts, the visitor-tracking script) gets an empty answer.
       A write to somewhere the walk does not know is a failure. */
    if (request.method() !== "GET" && request.method() !== "HEAD" && request.method() !== "OPTIONS") world.strays.push(`${request.method()} ${url.origin}${url.pathname}`);
    return route.fulfill({ status: 204, body: "" });
  });
}

// ---------------------------------------------------------------- a visit
let browser;
async function visit(world, { seedAdmin = false } = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  context.setDefaultTimeout(8000);
  await routeAll(context, world);
  /* The Opportunities Board's Coming soon sign (1 December 2026): the walk's
     board parts walk the board itself, as Will and Chris see it on the
     private link, so the browser holds what that link leaves behind. A world
     with boardSoon walks the sign a visitor sees (walkBoardSoon). */
  if (!world.boardSoon) {
    await context.addInitScript(() => {
      try { if (location.hostname === "opportunities.nexpoint.co.uk") localStorage.setItem("np-board-preview", "1"); } catch (e) {}
    });
  }
  if (seedAdmin) {
    await context.addInitScript(([key, value]) => {
      try { if (location.hostname === "nexpoint.co.uk") localStorage.setItem(key, value); } catch (e) {}
    }, [`sb-${DB_HOST.split(".")[0]}-auth-token`, JSON.stringify(adminSession("aal2"))]);
    world.aal = "aal2";
  }
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push("page error: " + e.message));
  /* The browser logs a line of its own for every refused response, and the
     walk makes the API refuse on purpose. A file that is missing and a call
     no stub knows are both caught by name below, so that line is left out. */
  page.on("console", (m) => {
    if (m.type() === "error" && !/^Failed to load resource: the server responded with a status of/.test(m.text())) errors.push("console: " + m.text());
  });
  page.on("dialog", (d) => {
    world.dialogs = (world.dialogs || []).concat(d.message());
    (world.dialog === "dismiss" ? d.dismiss() : d.accept(world.dialogAnswer || "walk reason")).catch(() => {});
  });
  return { context, page, errors };
}
/* The checks every page ends with: nothing threw, nothing asked for a file
   that is not there, and nothing reached past the stubs. */
function clean(world, errors, what) {
  check(`${what}: no script errors`, errors.length === 0, errors.slice(0, 3).join(" | "));
  check(`${what}: every file it asked for exists`, world.missing.length === 0, world.missing.slice(0, 3).join(", "));
  check(`${what}: nothing reached past the stubs`, world.strays.length === 0, [...new Set(world.strays)].slice(0, 4).join(", "));
}
/* Wait for something the walk itself can see (a recorded call), not the page. */
async function until(fn, what, ms = 5000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (fn()) return true; await new Promise((r) => setTimeout(r, 50)); }
  throw new Error(`timed out waiting for ${what}`);
}
const apiCalls = (world, key) => world.calls.filter((c) => `${c.method} ${c.path}` === key);
const settled = (page) => page.waitForLoadState("networkidle").catch(() => {});

// ================================================================ close and reopen (plan 069)
/* A host or seeker closes its own account from the settings page, behind the
   account's name typed and the current password; the account page then shows
   the closed notice with the date the records may go, keeps only what still
   applies, and offers Reopen; the hub forms show a notice in place of the
   form; a worker without the routes shows no Closing section. */
async function walkClose() {
  area = "Closing and reopening the account (plan 069)";
  const hostSummary = () => Object.assign({}, EMPTY_SUMMARY, {
    org: { id: "org-walk", name: USER.company, role: "owner", host_print: "approved", host_mill: "none" },
    site: { org_id: "org-walk", name: USER.company, town: "Leeds", country: "United Kingdom", host_print: "approved", host_mill: "none",
      sub_status: "active", founding: false, paused: false, removed: false, verified: true },
    listings: [{ hub: "print", status: "live", live: { revision_id: 2, approved_at: "2026-10-01T09:00:00Z", summary: "PA12" }, pending: null }],
    statements: [{ quarter: "2026-Q3", status: "issued", issued_at: "2026-10-23", invoiced_at: null, paid_at: null, lines: [], totals: {} }],
    declarations: { current: null, history: [], lines: [], due_state: "none", items: [] },
  });
  const seekerSummary = () => Object.assign({}, EMPTY_SUMMARY, {
    org: { id: "org-walk", name: USER.company, role: "owner", host_print: "none", host_mill: "none" },
    site: { org_id: "org-walk", name: USER.company, town: "Leeds", country: "United Kingdom", host_print: "none", host_mill: "none",
      sub_status: "none", founding: false, paused: false, removed: false, verified: false },
    requests: [{ id: 5, ref: "PS-0005", hub: "print", material: "pa12_nylon12", quantity: 500, cadence: "recurring", status: "closed",
      created_at: "2026-10-01T09:00:00Z", no_match: false, picks: [] }],
    declarations: { current: null, history: [], lines: [], due_state: "none", items: [] },
  });
  const worldFor = (over) => newWorld(Object.assign({ user: USER, users: [{ user_id: USER.id, name: USER.name, email: USER.email,
    role: "owner", confirmed: true, joined_at: "2026-10-01T09:00:00Z", you: true }] }, over));

  // a host closes, sees the closed page, and reopens
  {
    const world = worldFor({ host: true, live: 1, summary: hostSummary() });
    const { context, page, errors } = await visit(world);
    await page.goto(`${APEX}/hub/account/settings/`);
    await step("the Closing section shows for an open account, after Users", async () => {
      await page.waitForSelector("#closing:not([hidden])");
      has(await page.textContent("#closing"), "Closing your account", "the section");
      return eq(await page.locator('#closing [data-act="close-open"]').count(), 1, "the Close this account button");
    });
    await step("the dialog says the host text, and its Close button waits for the name", async () => {
      await page.click('[data-act="close-open"]');
      await page.waitForSelector("#closeOverlay.open");
      const t = await page.textContent("#closeText");
      has(t, "ends your Host Agreement now", "the host text");
      has(t, "six years after the last invoice", "the retention line");
      eq(await page.getAttribute("#closeGo", "disabled") !== null, true, "disabled before the name");
      await page.fill("#closeName", "zz walk test ltd");
      return eq(await page.getAttribute("#closeGo", "disabled"), null, "enabled once the name matches, case ignored");
    });
    await step("a wrong password shows the worker's words and closes nothing", async () => {
      await page.fill("#closePassword", "not-it");
      await page.click("#closeGo");
      await page.waitForSelector("#closeMsg:not([hidden])");
      has(await page.textContent("#closeMsg"), "That password is not right.", "the message");
      return eq(!!world.closed, false, "the account closed");
    });
    await step("the right pair posts the typed name and the password, and the page moves to the account page", async () => {
      await page.fill("#closePassword", PASSWORD);
      await page.click("#closeGo");
      await page.waitForURL((u) => u.pathname === "/hub/account/");
      const b = apiCalls(world, "POST /account/close").pop().body;
      eq(b, { confirm_name: "zz walk test ltd", current_password: PASSWORD }, "the body");
      return eq(!!world.closed, true, "the account");
    });
    await step("the closed account page shows the notice with the retention date, keeps declarations and fees for a host, and offers Reopen", async () => {
      await page.waitForSelector("#acctClosed");
      const t = await page.textContent("#acctClosed");
      has(t, "You closed this account on 22 Oct 2026", "the notice");
      has(t, "Host Agreement has ended", "the host line");
      has(t, "22 Oct 2032", "the retention date");
      await page.waitForSelector("#declarations:not([hidden])");
      await page.waitForSelector("#fees:not([hidden])");
      eq(await page.locator("#goHub:not([hidden])").count(), 0, "the hub door");
      eq(await page.locator("#waiting:not([hidden]), #introductions:not([hidden])").count(), 0, "sections that no longer apply");
      has(await page.textContent("#profile"), "Closed", "the profile card");
      return eq(await page.locator('#acctClosed [data-act="reopen"]').count(), 1, "the Reopen button");
    });
    await step("Reopen posts, and the page is open again", async () => {
      await page.click('#acctClosed [data-act="reopen"]');
      await page.waitForSelector("#waiting:not([hidden])");
      eq(apiCalls(world, "POST /account/reopen").length, 1, "reopen posts");
      eq(world.closed, null, "the account");
      return eq(await page.locator("#acctClosed").count(), 0, "the closed notice");
    });
    clean(world, errors, "closing as a host");
    await context.close();
  }

  // a seeker's dialog and closed page
  {
    // the closing day: the engine has not stamped retention_until yet
    const world = worldFor({ host: false, summary: seekerSummary(), retentionUntil: null });
    const { context, page, errors } = await visit(world);
    await page.goto(`${APEX}/hub/account/settings/`);
    await step("the dialog says the seeker text for an account that does not host", async () => {
      await page.waitForSelector("#closing:not([hidden])");
      await page.click('[data-act="close-open"]');
      await page.waitForSelector("#closeOverlay.open");
      const t = await page.textContent("#closeText");
      has(t, "Your open requests close", "the seeker text");
      has(t, "Introductions already made stay on record", "the record line");
      eq(/quarter|confirm the order/i.test(t), false, "a quarterly question on a seeker's dialog");
      return eq(/Host Agreement/.test(t), false, "the host text on a seeker's dialog");
    });
    await step("a closed seeker's account page asks it for nothing and shows nothing of a host's", async () => {
      world.closed = { at: "2026-10-22T09:00:00Z" };
      await page.goto(`${APEX}/hub/account/`);
      await page.waitForSelector("#acctClosed");
      has(await page.textContent("#acctClosed"), "Your requests are closed", "the seeker line");
      has(await page.textContent("#acctClosed"), "or for six years from closure if there was none", "the rule, before the date is stamped");
      eq(await page.locator("#waiting:not([hidden])").count(), 0, "Waiting on you");
      return eq(await page.locator("#declarations:not([hidden]), #fees:not([hidden]), #introductions:not([hidden])").count(), 0, "a host's sections");
    });
    await step("the settings page in closed mode shows This account is closed, You, and Reopen, and hides Logo and Users", async () => {
      await page.goto(`${APEX}/hub/account/settings/`);
      await page.waitForSelector("#closing:not([hidden])");
      await page.waitForSelector("#you:not([hidden])");
      has(await page.textContent("#closing"), "This account is closed", "the section");
      eq(await page.locator("#logo:not([hidden]), #users:not([hidden])").count(), 0, "Logo and Users");
      return eq(await page.locator('#closing [data-act="reopen"]').count(), 1, "the Reopen button");
    });
    await step("Reopen from the settings page posts and goes to the account page", async () => {
      await page.click('#closing [data-act="reopen"]');
      await page.waitForURL((u) => u.pathname === "/hub/account/");
      return eq(apiCalls(world, "POST /account/reopen").length, 1, "reopen posts");
    });
    clean(world, errors, "closing as a seeker");
    await context.close();
  }

  // the hub forms refuse a closed account with a notice, not a form
  {
    const world = worldFor({ host: false, closed: { at: "2026-10-22T09:00:00Z" }, summary: seekerSummary() });
    world.api["GET /listings/mine"] = () => [200, { ok: true, listing: null, status: "none" }];
    const { context, page, errors } = await visit(world);
    await step("Find shows the closed notice in place of the form", async () => {
      await page.goto(`${PRINT}/find.html`);
      await page.waitForSelector("body[data-np-closed]");
      await page.waitForSelector("#findMount .acct-closed-notice");
      has(await page.textContent("#findMount"), "This account is closed", "the notice");
      return eq(await page.locator("#findForm").count(), 0, "the form");
    });
    await step("the listing form shows the closed notice in place of the form", async () => {
      await page.goto(`${PRINT}/offer.html`);
      await page.waitForSelector("#hostAppBody .acct-closed-notice");
      has(await page.textContent("#hostAppBody"), "to list capacity", "the notice");
      return eq(await page.locator("#listingForm").count(), 0, "the form");
    });
    clean(world, errors, "the hub forms for a closed account");
    await context.close();
  }

  // a worker without the routes: the profile answer carries no `closed` key
  {
    const world = worldFor({ closeRoutes: false });
    const { context, page, errors } = await visit(world);
    await page.goto(`${APEX}/hub/account/settings/`);
    await step("a worker without the close routes shows no Closing section", async () => {
      await page.waitForSelector("#users:not([hidden])");
      await settled(page);
      return eq(await page.locator("#closing:not([hidden])").count(), 0, "the Closing section");
    });
    clean(world, errors, "the settings page before the worker deploys");
    await context.close();
  }
}

// ================================================================ the film tags (plan 088)
/* The films are not played: the walk sets the film's clock and tells the page
   the time moved, which is all the tags listen to. */
const filmAt = (page, t) => page.evaluate((t) => {
  const v = document.querySelector("video[data-film-tags]");
  Object.defineProperty(v, "currentTime", { configurable: true, get: () => t, set() {} });
  v.dispatchEvent(new Event("timeupdate"));
}, t);
const filmTagsNow = (page) => page.evaluate(() => {
  /* where a tag settles, not where its short rise has got to */
  document.getAnimations().forEach((a) => { if (a.animationName === "np-film-tag-in") a.finish(); });
  const f = document.querySelector("video[data-film-tags]").closest(".film__frame").getBoundingClientRect();
  return { frame: { top: f.top, bottom: f.bottom, left: f.left, right: f.right },
    strip: (() => { const b = document.querySelector(".film-tags"); return b ? b.getBoundingClientRect().height : 0; })(),
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    tags: [...document.querySelectorAll(".film-tag")].map((a) => {
      const r = a.getBoundingClientRect(), s = getComputedStyle(a);
      return { label: a.firstChild.textContent, href: a.getAttribute("href"), over: !!a.closest(".film__frame"), top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height, animation: s.animationName };
    }) };
});
async function walkFilmTags() {
  area = "The film tags (plan 088)";
  /* The Global Portal film left with its page (plan 110, D12). */
  const FILMS = [["home", `${APEX}/`], ["print", `${PRINT}/`], ["mill", `${MILL}/`], ["opportunities", `${OPPS}/`]];
  for (const [key, url] of FILMS) {
    /* The hub pages are behind the wall; the home page is not. */
    const world = newWorld(key === "home" ? {} : { user: USER });
    const { context, page, errors } = await visit(world);
    await page.goto(url);
    await settled(page);
    const film = await page.evaluate((key) => window.NP_FILM_TAGS[key], key);
    await step(`${key}, on a computer: no tag before its moment, then the right one, above the controls and inside the picture`, async () => {
      await filmAt(page, 0);
      eq((await filmTagsNow(page)).tags.length, 0, "tags at the start");
      for (const t of film.tags) {
        await filmAt(page, t.from + 0.05);
        const now = await filmTagsNow(page);
        const it = now.tags.find((x) => x.label === t.label);
        if (!it) throw new Error(`"${t.label}" is not up at ${t.from}: ${JSON.stringify(now.tags.map((x) => x.label))}`);
        eq(it.href, t.href, "the link");
        eq(it.over, true, "in the picture");
        if (!(it.bottom <= now.frame.bottom - 60 && it.right <= now.frame.right && it.top >= now.frame.top)) throw new Error(`"${t.label}" sits at ${JSON.stringify(it)} in ${JSON.stringify(now.frame)}`);
        if (t.to !== undefined) { await filmAt(page, t.to + 0.01); if ((await filmTagsNow(page)).tags.some((x) => x.label === t.label && x.href === t.href && !film.tags.some((o) => o !== t && o.label === t.label && t.to >= o.from && (o.to === undefined || t.to < o.to)))) throw new Error(`"${t.label}" is still up after ${t.to}`); }
      }
      await filmAt(page, film.length);
      eq((await filmTagsNow(page)).tags.length > 0, true, "the last tag holds to the end");
      await filmAt(page, 0);
      eq((await filmTagsNow(page)).tags.length, 0, "scrubbed back, the tag is gone");
    });
    await step(`${key}, on a phone: the tags sit in a strip under the film, at thumb size, and the page does not jump or run wide`, async () => {
      await page.setViewportSize({ width: 375, height: 812 });
      /* the hub pages' films rise into place as they come on screen */
      await page.evaluate(() => document.querySelector("video[data-film-tags]").scrollIntoView({ block: "center" }));
      await page.waitForTimeout(900);
      await filmAt(page, 0);
      const quiet = await filmTagsNow(page);
      for (const t of film.tags) {
        await filmAt(page, t.from + 0.05);
        const now = await filmTagsNow(page);
        const it = now.tags.find((x) => x.label === t.label);
        if (!it) throw new Error(`"${t.label}" is not up at ${t.from}`);
        eq(it.over, false, "in the picture");
        if (it.top < now.frame.bottom) throw new Error(`"${t.label}" overlaps the film: ${it.top} against ${now.frame.bottom}`);
        if (it.height < 44 || it.left < 0 || it.right > 375) throw new Error(`"${t.label}" is ${it.height} tall from ${it.left} to ${it.right}`);
        eq(now.overflow, quiet.overflow, "sideways overflow a tag adds");
        eq(Math.round(now.strip), Math.round(quiet.strip), "the strip's height with a tag and without");
        eq(Math.round(now.frame.bottom), Math.round(quiet.frame.bottom), "the film does not move");
      }
      await filmAt(page, film.length);
    });
    clean(world, errors, key);
    await context.close();
  }

  /* The one tag kept from an account already signed in ("Create your
     account", `strangers`) was the Global Portal film's, and left with it
     (plan 110). No film carries such a tag now; the rule stays in
     assets/film-tags.js for the next one. */
  await step("no film's tags ask anyone to create an account", async () => {
    const world = newWorld();
    const { context, page } = await visit(world);
    await page.goto(`${APEX}/`);
    const all = await page.evaluate(() => Object.values(window.NP_FILM_TAGS).flatMap((f) => f.tags));
    await context.close();
    return eq(all.filter((t) => t.strangers || /create/i.test(t.label)).length, 0, "tags for strangers");
  });

  const world = newWorld();
  const { context, page, errors } = await visit(world);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`${APEX}/`);
  await settled(page);
  await step("with reduced motion the tag simply appears, and pressing it pauses the film before it leaves", async () => {
    const t = (await page.evaluate(() => window.NP_FILM_TAGS.home.tags))[0];
    await filmAt(page, t.from + 0.05);
    const now = await filmTagsNow(page);
    eq(now.tags.map((x) => [x.label, x.animation]), [[t.label, "none"]], "the tag and its animation");
    await page.evaluate(() => { window.__paused = 0; document.querySelector("video[data-film-tags]").pause = () => { window.__paused++; }; });
    await page.click(".film-tag");
    eq(await page.evaluate(() => window.__paused), 1, "pauses");
    eq(new URL(page.url()).hash, t.href, "where it went");
  });
  clean(world, errors, "reduced motion");
  await context.close();
}

// ================================================================ the public pages
/* Plan 110 (15 December 2026): the Global Portal page is gone. Its address
   forwards with what it asked for, so old emails and links still land, and a
   return address is followed only to a NexPoint page over https. The home
   page opens the boxes the door used to. The desk form and the Education list
   that lived on the door are walked where they are now: Talk to the desk on a
   hub page, and the Education list the account page opens. */
async function walkOldAddresses() {
  area = "The old addresses forward (plan 110)";
  {
    const world = newWorld();
    const { context, page, errors } = await visit(world);
    /* A real page there, so a navigation would land (the catch-all's 204
       would leave the browser where it was and hide one). */
    let foreign = 0;
    await context.route("https://evil.example/**", (route) => { foreign++; return route.fulfill({ status: 200, contentType: "text/html", body: "<p>elsewhere</p>" }); });
    const navs = [];
    page.on("request", (r) => { if (r.isNavigationRequest() && r.frame() === page.mainFrame()) navs.push(r.url()); });
    const forwards = async (from, want, what) => {
      navs.length = 0;
      await page.goto(from);
      await until(() => navs.length >= 2, `the forward from ${from}`);
      await settled(page);
      return eq(navs[1], want, what);
    };
    await step("the old Global Portal address goes to the home page", async () => {
      await forwards(`${APEX}/hub/`, `${APEX}/`, "where it went");
      return eq(await page.locator("h1.hero__title").count(), 1, "the home page's headline");
    });
    await step("the old address is noindex, with its canonical at the home page, and loads no account module", async () => {
      const html = readFileSync(join(ROOT, "hub", "index.html"), "utf8");
      has(html, '<meta name="robots" content="noindex">', "the robots line");
      has(html, '<link rel="canonical" href="https://nexpoint.co.uk/">', "the canonical");
      return eq(/hub-account\.js|portal\.js|portal\.css/.test(html.replace(/<!--[\s\S]*?-->/g, "")), false, "the account module or the portal files");
    });
    await step("?signin=1 goes to the home page with its sign-in box open, once, and the mark leaves the address", async () => {
      await forwards(`${APEX}/hub/?signin=1`, `${APEX}/?signin=1`, "where it went");
      await page.waitForSelector("#npAccountOverlay.open #signTitle");
      eq((await page.textContent("#signTitle")).trim(), "Welcome back", "the heading");
      eq(await page.isVisible("#signCreate"), false, "Create your NexPoint account beside Sign in");
      await page.waitForFunction(() => !location.search.includes("signin"));
      await page.keyboard.press("Escape");
      await page.waitForFunction(() => !document.getElementById("npAccountOverlay").classList.contains("open"));
      await page.waitForTimeout(400);
      return eq(await page.isVisible("#npAccountOverlay.open"), false, "the box, closed and not opened again");
    });
    await step("?join=1 goes to the home page with Create your NexPoint account open", async () => {
      await forwards(`${APEX}/hub/?join=1`, `${APEX}/?join=1`, "where it went");
      await page.waitForSelector('#npAccountOverlay.open form[data-np-step="1"]');
      await page.keyboard.press("Escape");
      return true;
    });
    await step("?join=<invitation> goes to the home page with the token, which reads the invitation there", async () => {
      await forwards(`${APEX}/hub/?join=${JOIN_TOKEN}`, `${APEX}/?join=${JOIN_TOKEN}`, "where it went");
      await until(() => apiCalls(world, "POST /auth/portal-invite").length === 1, "the invitation being read");
      eq(apiCalls(world, "POST /auth/portal-invite")[0].body, { token: JOIN_TOKEN }, "the read");
      await page.waitForSelector('#npAccountOverlay.open form[data-np-step="1"]');
      await page.keyboard.press("Escape");
      return true;
    });
    await step("?signin=1 with a return goes to that page with its sign-in box open there", async () => {
      await forwards(`${APEX}/hub/?signin=1&return=${encodeURIComponent(`${PRINT}/find.html`)}`, `${PRINT}/find.html?signin=1`, "where it went");
      await page.waitForSelector("#npAccountOverlay.open #signTitle");
      eq((await page.textContent("#signTitle")).trim(), "Sign in or create your NexPoint account", "the wall's heading");
      await page.waitForFunction(() => !location.search.includes("signin"));
      return eq(page.url(), `${PRINT}/find.html`, "the address once the box is open");
    });
    for (const ret of ["https://evil.example/phish", "javascript:alert(document.cookie)", "data:text/html,<script>alert(1)</script>",
      "http://printhub.nexpoint.co.uk/find.html", "//evil.example/x", "https://nexpoint.co.uk.evil.example/", "https://nexpoint.co.uk@evil.example/"]) {
      await step(`a hostile return (${ret.slice(0, 40)}) is not followed: the home page's sign-in box instead`, async () => {
        await forwards(`${APEX}/hub/?signin=1&return=${encodeURIComponent(ret)}`, `${APEX}/?signin=1`, "where it went");
        await page.waitForSelector("#npAccountOverlay.open #signTitle");
        eq(foreign, 0, "requests to the other site");
        await page.keyboard.press("Escape");
        return true;
      });
    }
    await step("the older /portal/ address goes to the home page", async () =>
      forwards(`${APEX}/portal/`, `${APEX}/`, "where it went"));
    clean(world, errors, "the old addresses");
    await context.close();
  }

  area = "The sign-in box on the home page (plan 110)";
  {
    const world = newWorld();
    const { context, page, errors } = await visit(world);
    await page.goto(`${APEX}/`);
    await settled(page);
    await step("the home page reads no hub data for a stranger", async () =>
      eq([...new Set(world.calls.map((c) => `${c.method} ${c.path}`))], ["GET /auth/me"], "API calls on load"));
    await step("Sign in opens the account module's box over the home page, as it was: Welcome back, one button", async () => {
      await page.click("[data-np-account-slot] [data-np-signin]");
      await page.waitForSelector("#npAccountOverlay.open #signTitle");
      eq(page.url(), `${APEX}/`, "the address");
      eq((await page.textContent("#signTitle")).trim(), "Welcome back", "the heading");
      eq(await page.isVisible("#signCreate"), false, "Create your NexPoint account beside Sign in");
      await page.keyboard.press("Escape");
      await page.waitForFunction(() => !document.getElementById("npAccountOverlay").classList.contains("open"));
      return true;
    });
    /* Plan 104 (R7-25): a card that took the form's place ("Check your inbox."
       here) used to stay in the box until the page was reloaded. The box draws
       its form afresh each time it opens, with the address typed kept, so the
       eye still works. Plan 110: the reset carries the page it was asked from. */
    await step("the sign-in box gets its form back each time it opens, with the eye still working (plan 104)", async () => {
      await page.click("[data-np-account-slot] [data-np-signin]");
      await page.waitForSelector("#npAccountOverlay.open #sEmail");
      await page.fill("#sEmail", USER.email);
      await page.fill("#sPass", "left-behind");
      await page.click('#signContent a:has-text("Forgotten your password?")');
      await page.waitForSelector("#npAccountContent .success");
      has(await page.textContent("#npAccountContent"), "Check your inbox.", "the card");
      eq(apiCalls(world, "POST /auth/reset-request").map((c) => c.body), [{ email: USER.email, return_to: `${APEX}/` }], "the reset asked for, with the page");
      await page.click("#npAccountContent .success button");
      await page.waitForFunction(() => !document.getElementById("npAccountOverlay").classList.contains("open"));
      await page.click("[data-np-account-slot] [data-np-signin]");
      await page.waitForSelector("#npAccountOverlay.open #sEmail");
      eq(await page.locator("#signContent form").count(), 1, "forms in the box");
      eq([await page.locator("#sEmail").count(), await page.locator("#sPass").count()], [1, 1], "the email and password boxes");
      eq(await page.inputValue("#sEmail"), USER.email, "the email typed");
      eq(await page.inputValue("#sPass"), "", "the password box");
      eq((await page.textContent("#npAccountContent")).includes("Check your inbox."), false, "the old card still in the box");
      await page.click("#signContent .np-eye__btn");
      eq(await page.getAttribute("#sPass", "type"), "text", "the password box after one press of the eye");
      await page.click("#signContent .np-eye__btn");
      await page.keyboard.press("Escape");
      return true;
    });
    await step("signing in on the home page stays on the home page, with the name in the header", async () => {
      await page.click("[data-np-account-slot] [data-np-signin]");
      await page.waitForSelector("#npAccountOverlay.open #sEmail");
      await page.fill("#sEmail", USER.email);
      await page.fill("#sPass", PASSWORD);
      await page.click("#signContent button[type=submit]");
      await page.waitForSelector(".np-chip__name");
      eq(page.url(), `${APEX}/`, "the address");
      return has(await page.textContent(".np-chip__name"), "Walk Tester", "the chip");
    });
    clean(world, errors, "the home page's box");
    await context.close();
  }

  area = "Talk to the desk and the Education list (moved from the old door, plan 110)";
  {
    const world = newWorld({ user: USER });
    const { context, page, errors } = await visit(world);
    await page.goto(`${PRINT}/`);
    await page.waitForSelector("body[data-np-open]");
    const openDesk = async () => {
      await page.locator('button:has-text("Talk to the desk")').first().click();
      await page.waitForSelector("#npAccountOverlay.open [data-np-send]");
      await page.fill("#gNotes", "The scripted walk. Please ignore.");
    };
    await step("Talk to the desk on a hub page opens the desk box with the account's details, and sends one message", async () => {
      await openDesk();
      eq((await page.textContent("#npAccountContent h2")).trim(), "Talk to the desk", "the heading");
      eq((await page.textContent("#npAccountContent .ref")).trim(), "3D PRINT HUB", "the reference");
      has(await page.textContent("#npAccountContent .np-confirm"), USER.email, "the account's details");
      await page.click("#npAccountContent [data-np-send]");
      await page.waitForSelector("#npAccountContent .success");
      has(await page.textContent("#npAccountContent .success"), "Message sent.", "the success card");
      const sent = apiCalls(world, "POST /requests");
      eq(sent.length, 1, "requests sent");
      const b = sent[0].body;
      eq([b.side, b.brief_ref], ["request_intro", "3D PRINT HUB"], "the request");
      has(b.payload.notes, "scripted walk", "the message");
      await page.click("#npAccountContent .success button");
      await page.waitForFunction(() => !document.getElementById("npAccountOverlay").classList.contains("open"));
    });
    await step("a message the worker refuses says so and gives the button back", async () => {
      world.api["POST /requests"] = () => [500, { error: "server_error" }];
      await openDesk();
      await page.click("#npAccountContent [data-np-send]");
      await page.waitForSelector("#npAccountContent [data-np-gate-err]:visible");
      has(await page.textContent("#npAccountContent [data-np-gate-err]"), "That did not send.", "the failure line");
      eq(await page.isDisabled("#npAccountContent [data-np-send]"), false, "the button is disabled");
      delete world.api["POST /requests"];
      await page.keyboard.press("Escape");
      await page.waitForFunction(() => !document.getElementById("npAccountOverlay").classList.contains("open"));
    });
    clean(world, errors, "Talk to the desk on a hub page");
    await context.close();
  }
  {
    const world = newWorld({ user: USER });
    const { context, page, errors } = await visit(world);
    await page.goto(`${APEX}/hub/account/`);
    await page.waitForSelector("body[data-np-open]");
    await step("the Education tile on the account page opens the list, which sends name and email, nothing else", async () => {
      await page.click('#education [data-act="education"]');
      await page.waitForSelector("#introOverlay.open form");
      await trapUnreachable(page.locator('#introContent [name="np_check"]'));
      await page.fill("#eName", "Walk Tester");
      await page.fill("#eEmail", "walk@example.com");
      await page.click("#introContent button[type=submit]");
      await page.waitForSelector("#introContent .success");
      has(await page.textContent("#introContent .success"), "You're on the list.", "the success card");
      const b = apiCalls(world, "POST /requests").pop().body;
      eq([b.hub, b.side, b.contact_name, b.email, b.company, b.company_url], ["education", "join_list", "Walk Tester", "walk@example.com", "", ""], "the request body");
    });
    clean(world, errors, "the Education list");
    await context.close();
  }
}

async function walkRegister() {
  area = "Create an account (validation)";
  const world = newWorld();
  const { context, page, errors } = await visit(world);
  await page.goto(`${APEX}/`);
  await page.click("[data-np-account-slot] [data-np-join]");
  await page.waitForSelector('form[data-np-step="1"]');
  const onStep = async (n) => (await page.locator(`form[data-np-step="${n}"]`).count()) === 1;
  const submit = () => page.click("#npAccountContent button[type=submit]");

  await step("an empty form does not move on", async () => { await submit(); return (await onStep(1)) && (await page.locator("#qName:invalid").count()) === 1; });
  await step("a bad email does not move on", async () => {
    await page.fill("#qName", "Walk Tester"); await page.fill("#qCompany", "ZZ Walk Test Ltd");
    await page.fill("#qEmail", "not-an-email");
    await submit();
    return (await onStep(1)) && (await page.locator("#qEmail:invalid").count()) === 1;
  });
  /* Plan 093 (14 November 2026): no password is typed before the address is
     confirmed. It is chosen on the page the confirmation link opens. */
  await step("the form asks for no password (plan 093)", async () => {
    await page.fill("#qEmail", "walk@example.com");
    eq(await page.locator("#qPass").count(), 0, "the old password box");
    eq(await page.locator('#npAccountContent input[type="password"]').count(), 0, "password boxes on the form");
    eq(await page.locator("#npAccountContent .np-eye__btn").count(), 0, "show-password eyes on the form");
    return has(await page.textContent('#npAccountContent button[type=submit]'), "Continue", "the button");
  });
  await step("a complete first step moves on to where the site is", async () => {
    await page.fill("#qWebsite", "example.com");
    await submit();
    await page.waitForSelector('form[data-np-step="2"]');
    eq(await page.locator("#qMap").count(), 1, "the site map");
    return has(await page.textContent("#npAccountContent h2"), "Where is this site?", "step two");
  });
  await step("a place search fills town, country and region, which stay editable (plan 046)", async () => {
    await page.waitForSelector("#qMap .leaflet-container, #qMap.leaflet-container");
    await page.fill("#qPlace", "Leeds");
    await page.click("#qPlaceFind");
    await page.waitForFunction(() => document.querySelector("#qTown") && document.querySelector("#qTown").value === "Leeds");
    eq(apiCalls(world, "GET /geocode/search").pop().query.q, "Leeds", "the search asked for");
    eq(apiCalls(world, "GET /geocode/reverse").length, 1, "reverse lookups after a search");
    eq([await page.inputValue("#qTown"), await page.inputValue("#qCountry"), await page.inputValue("#qRegion")],
      ["Leeds", "United Kingdom", "UK"], "the three fields");
    eq(await page.locator("#qMap .leaflet-marker-icon").count(), 1, "the pin");
    await page.fill("#qTown", "Bradford");
    return (await page.inputValue("#qTown")) === "Bradford";
  });
  await step("a pin on the map fills the fields too, and a place the worker cannot name says so (plan 046)", async () => {
    await page.click("#qMap", { position: { x: 120, y: 90 } });
    await page.waitForFunction(() => document.querySelector("#qTown") && document.querySelector("#qTown").value === "Leeds");
    eq(apiCalls(world, "GET /geocode/reverse").length, 2, "reverse lookups after a pin");
    world.api["GET /geocode/search"] = () => [200, { ok: true, point: null }];
    await page.fill("#qPlace", "Nowhere in particular");
    await page.keyboard.press("Enter");
    await page.waitForSelector("#qMapNote:not([hidden])");
    eq(apiCalls(world, "POST /auth/register").length, 0, "registrations sent by Enter in the search box");
    delete world.api["GET /geocode/search"];
    has(await page.textContent("#qMapNote"), "could not place that", "the note");
    // a pin the worker cannot name is a miss too, and the fields are left alone
    world.api["GET /geocode/reverse"] = () => [200, { ok: true, town: null, country: null, region: null }];
    await page.fill("#qTown", "Keep me");
    await page.click("#qMap", { position: { x: 60, y: 60 } });
    await page.waitForFunction(() => document.querySelectorAll('#qMapNote:not([hidden])').length === 1);
    delete world.api["GET /geocode/reverse"];
    return (await page.inputValue("#qTown")) === "Keep me";
  });
  await step("the terms and the security check arrive, and unlock the button", async () => {
    await page.waitForSelector("#qTerms");
    await page.waitForSelector('form[data-np-step="2"] button[type=submit]:not([disabled])');
    eq(apiCalls(world, "GET /terms/current")[0].query.layer, "platform", "the terms layer asked for");
    has(await page.textContent("#npTermsBlock"), "I accept the Platform Terms, version 1.0", "the tick's words");
    eq(await page.getAttribute("#npTermsBlock a.np-terms-dl", "href"), "https://api.nexpoint.co.uk/terms/platform/1.0.pdf", "Download a copy");
    has(await page.textContent("#npTermsBlock a.np-terms-dl"), "Download a copy", "the link's words");
  });
  await step("the register form has a trap field no person can reach and no browser fills (29 October 2026)", async () => {
    const trap = page.locator('form[data-np-step="2"] [name="np_check"]');
    eq(await trap.count(), 1, "trap fields");
    return trapUnreachable(trap);
  });
  await step("no country, or no tick on the terms, sends nothing", async () => {
    await page.fill("#qCountry", "");
    await submit();
    eq(apiCalls(world, "POST /auth/register").length, 0, "registrations sent without a country");
    await page.fill("#qCountry", "United Kingdom");
    await submit();
    eq(apiCalls(world, "POST /auth/register").length, 0, "registrations sent without the tick");
    return (await page.locator("#qTerms:invalid").count()) === 1;
  });
  await step("a complete form registers once, with the terms version and the check's token", async () => {
    await page.fill("#qTown", "Leeds");
    await page.check("#qTerms");
    await submit();
    await page.waitForSelector("#npAccountContent .success");
    const sent = apiCalls(world, "POST /auth/register");
    eq(sent.length, 1, "registrations sent");
    const b = sent[0].body;
    eq([b.name, b.company, b.email, b.website, b.country, b.town, b.terms_version_id, b.turnstile_token, b.company_url],
      ["Walk Tester", "ZZ Walk Test Ltd", "walk@example.com", "example.com", "United Kingdom", "Leeds", 12, "walk-turnstile-token", ""], "the register body");
    eq("password" in b, false, "a password on the register body");
  });
  await step("it says check your inbox, and signs nobody in", async () => {
    has(await page.textContent("#npAccountContent .success"), "Check your inbox", "the card");
    has(await page.textContent("#npAccountContent .success"), "walk@example.com", "the card");
    has(await page.textContent("#npAccountContent .success"), "Open it, choose your password, and your account is ready.", "where the password is chosen");
    await page.click("#npAccountContent [data-np-done]");
    return has(await page.textContent("[data-np-account-slot]"), "Sign in", "the header slot");
  });
  await step("an address that already has an account is told to sign in", async () => {
    world.api["POST /auth/register"] = () => [409, { error: "account_exists" }];
    await page.click("[data-np-account-slot] [data-np-join]");
    await page.waitForSelector('form[data-np-step="1"]');
    await submit();
    await page.waitForSelector("#qTerms");
    await page.check("#qTerms");
    await page.waitForSelector('form[data-np-step="2"] button[type=submit]:not([disabled])');
    await submit();
    await page.waitForSelector("#npAccountContent .np-sign-error:visible");
    return has(await page.textContent("#npAccountContent form .np-sign-error"), "already an account", "the refusal");
  });
  /* Each refusal the registrant can put right is named, and anything else
     carries the server's reason for the desk. The form is still on step 2
     from the step above, so each case just submits again. (No password is
     typed here since plan 093, so there is no refused password to name.) */
  const refusedWith = async (status, body, needle, label) => {
    world.api["POST /auth/register"] = () => [status, body];
    await page.waitForSelector('form[data-np-step="2"] button[type=submit]:not([disabled])');
    await submit();
    await page.waitForFunction((n) => (document.querySelector("#npAccountContent form .np-sign-error") || {}).textContent?.includes(n), needle);
    return has(await page.textContent("#npAccountContent form .np-sign-error"), needle, label);
  };
  await step("an address the sign-in service refuses is named", () =>
    refusedWith(422, { error: "email_invalid" }, "could not use that email address", "the refusal"));
  await step("terms that changed under the form ask for a refresh", () =>
    refusedWith(422, { error: "invalid terms_version_id" }, "Platform Terms have just been updated", "the refusal"));
  await step("any other refusal carries the server's reason", () =>
    refusedWith(502, { error: "organisation store failed (500)" }, 'quoting "organisation store failed (500)"', "the refusal"));
  await step("what a bot puts in the register form's trap field reaches the worker as company_url", async () => {
    delete world.api["POST /auth/register"];
    const before = apiCalls(world, "POST /auth/register").length;
    await page.locator('form[data-np-step="2"] [name="np_check"]').evaluate((n) => { n.value = "https://spam.example"; });
    await page.waitForSelector('form[data-np-step="2"] button[type=submit]:not([disabled])');
    await submit();
    await until(() => apiCalls(world, "POST /auth/register").length === before + 1, "the registration");
    eq(apiCalls(world, "POST /auth/register").pop().body.company_url, "https://spam.example", "the posted trap value");
  });
  clean(world, errors, "the register form");
  await context.close();

  /* Audit of 14 November 2026, item 8 (plan 093). The worker never sends two
     confirmation emails to one address inside two minutes, and the card
     appears the moment registration has sent one: a press on Resend then
     said a new link was on its way when nothing had gone, and the button
     left the card. It now waits the two minutes out, and ten seconds more
     because the worker's clock starts a moment later, counting down, and
     stays. The clock is the walk's, so the wait takes no time. */
  area = "Create an account (the Resend button on Check your inbox)";
  {
    const world = newWorld();
    const { context, page, errors } = await visit(world);
    const resend = "#npAccountContent [data-np-resend]";
    const label = async () => (await page.textContent(resend)).trim();
    await page.clock.install();
    await page.goto(`${APEX}/`);
    await page.click("[data-np-account-slot] [data-np-join]");
    await page.waitForSelector('form[data-np-step="1"]');
    await page.fill("#qName", "Walk Tester"); await page.fill("#qCompany", "ZZ Walk Test Ltd"); await page.fill("#qEmail", "walk@example.com");
    await page.click("#npAccountContent button[type=submit]");
    await page.waitForSelector('form[data-np-step="2"]');
    await page.fill("#qCountry", "United Kingdom");
    await page.waitForSelector("#qTerms");
    await page.check("#qTerms");
    await page.waitForSelector('form[data-np-step="2"] button[type=submit]:not([disabled])');
    /* From here time moves only when the walk moves it. */
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
    await page.click("#npAccountContent button[type=submit]");
    await page.waitForSelector("#npAccountContent .success");
    await step("the Resend button starts disabled, counting down from 2:10", async () => {
      eq(await label(), "Resend the email in 2:10", "the button");
      eq(await page.isDisabled(resend), true, "the button is disabled");
      await page.clock.runFor(61000);
      eq(await label(), "Resend the email in 1:09", "the button a minute on");
      await page.clock.runFor(59000);
      eq(await label(), "Resend the email in 0:10", "the button at the worker's two minutes");
      eq(await page.isDisabled(resend), true, "the button is disabled at two minutes");
      return eq(apiCalls(world, "POST /auth/resend-confirmation").length, 0, "resends sent");
    });
    await step("after 2:10 it can be pressed", async () => {
      await page.clock.runFor(10000);
      eq(await label(), "Resend the email", "the button");
      return eq(await page.isDisabled(resend), false, "the button is disabled");
    });
    await step("a press sends once, says so, and the button stays, counting down again", async () => {
      await page.click(resend);
      await page.waitForSelector("#npAccountContent [data-np-resend-note]");
      eq(apiCalls(world, "POST /auth/resend-confirmation").map((c) => c.body), [{ email: "walk@example.com" }], "the resend");
      has(await page.textContent("#npAccountContent [data-np-resend-note]"),
        "If that address still needs confirming, a new link is on its way. It can take a minute to arrive, and it may be in your junk folder.", "the line");
      eq(await page.locator(resend).count(), 1, "Resend buttons on the card");
      eq(await label(), "Resend the email in 2:10", "the button");
      return eq(await page.isDisabled(resend), true, "the button is disabled");
    });
    await step("a send that never left the device says so, and gives the button back at once", async () => {
      await page.clock.runFor(130000);
      world.dropOnce = new Set(["POST /auth/resend-confirmation"]);
      await page.click(resend);
      await page.waitForFunction(() => /That did not send/.test((document.querySelector("#npAccountContent [data-np-resend-note]") || {}).textContent || ""));
      has(await page.textContent("#npAccountContent [data-np-resend-note]"), "That did not send. Check your connection and try again.", "the line");
      eq(await page.locator("#npAccountContent [data-np-resend-note]").count(), 1, "lines on the card");
      eq(await label(), "Resend the email", "the button");
      return eq(await page.isDisabled(resend), false, "the button is disabled");
    });
    await step("closing the card stops the countdown, and nothing throws afterwards", async () => {
      await page.click(resend);
      await page.waitForFunction((sel) => /in 2:10/.test(document.querySelector(sel).textContent), resend);
      await page.click("#npAccountContent [data-np-done]");
      await page.clock.runFor(140000);
      return eq(await label(), "Resend the email in 2:10", "the button, left where it was");
    });
    /* The browser logs a line of its own for the send the walk dropped on
       purpose; anything the page itself threw still counts. */
    clean(world, errors.filter((e) => !/net::ERR_FAILED/.test(e)), "the Check your inbox card");
    await context.close();
  }
}

/* Plan 073 (D7): NexPoint's invitation email opens the door with ?join=. The
   form opens filled from the invitation and editable, the registration
   carries the token, and an invitation that has run out says one line over
   the ordinary form; nothing blocks the sign-up. */
const JOIN_TOKEN = "c".repeat(64);
async function walkJoin() {
  area = "Create an account from a portal invitation (on the home page since plan 110)";
  const world = newWorld();
  world.api["POST /auth/portal-invite"] = () => [200, { ok: true, company_name: "ZZ Invited Lab Ltd", email: "invited@example.com" }];
  const { context, page, errors } = await visit(world);
  const submit = () => page.click("#npAccountContent button[type=submit]");
  const toStepTwo = async () => {
    await page.fill("#qName", "Walk Tester");
    await submit();
    await page.waitForSelector('form[data-np-step="2"]');
    await page.fill("#qCountry", "United Kingdom");
    await page.waitForSelector("#qTerms");
    await page.check("#qTerms");
    await page.waitForSelector('form[data-np-step="2"] button[type=submit]:not([disabled])');
  };
  await page.goto(`${APEX}/?join=${JOIN_TOKEN}`);
  await step("the link opens Create account filled from the invitation", async () => {
    await page.waitForSelector('form[data-np-step="1"]');
    eq(apiCalls(world, "POST /auth/portal-invite").map((c) => c.body), [{ token: JOIN_TOKEN }], "the door's read");
    eq([await page.inputValue("#qCompany"), await page.inputValue("#qEmail")],
      ["ZZ Invited Lab Ltd", "invited@example.com"], "the two fields");
    eq(new URL(page.url()).searchParams.get("join"), null, "the token left in the address bar");
    return (await page.locator("[data-np-join-note]").count()) === 0;
  });
  await step("both fields stay editable, and the registration carries the token with what was typed", async () => {
    await page.fill("#qCompany", "ZZ Invited Lab (Leeds) Ltd");
    await toStepTwo();
    await submit();
    await page.waitForSelector("#npAccountContent .success");
    const b = apiCalls(world, "POST /auth/register").pop().body;
    eq([b.company, b.email, b.portal_invite], ["ZZ Invited Lab (Leeds) Ltd", "invited@example.com", JOIN_TOKEN], "the register body");
  });
  await step("an invitation that ran out while the form was open is dropped, and the next press registers", async () => {
    await page.goto(`${APEX}/?join=${JOIN_TOKEN}`);
    await page.waitForSelector('form[data-np-step="1"]');
    await toStepTwo();
    world.api["POST /auth/register"] = (w, req) => (req.body.portal_invite ? [422, { error: "invite_not_valid" }] : [200, { ok: true }]);
    await submit();
    await page.waitForFunction(() => (document.querySelector("#npAccountContent form .np-sign-error") || {}).textContent?.includes("expired"));
    has(await page.textContent("#npAccountContent form .np-sign-error"), "This invitation has expired. Ask NexPoint for a new one", "the line");
    await page.waitForSelector('form[data-np-step="2"] button[type=submit]:not([disabled])');
    await submit();
    await page.waitForSelector("#npAccountContent .success");
    const sent = apiCalls(world, "POST /auth/register").slice(-2).map((c) => c.body.portal_invite);
    eq(sent, [JOIN_TOKEN, undefined], "the token on the two presses");
    delete world.api["POST /auth/register"];
  });
  for (const [what, status, error] of [["an expired", 410, "invite_expired"], ["a used", 409, "invite_used"]]) {
    await step(`${what} invitation says one line over the ordinary form`, async () => {
      world.api["POST /auth/portal-invite"] = () => [status, { error }];
      await page.goto(`${APEX}/?join=${JOIN_TOKEN}`);
      await page.waitForSelector("[data-np-join-note]");
      has(await page.textContent("[data-np-join-note]"), "This invitation has expired. Ask NexPoint for a new one, or create your account below.", "the line");
      eq([await page.inputValue("#qCompany"), await page.inputValue("#qEmail")], ["", ""], "the two fields");
      await page.fill("#qCompany", "ZZ Walk Test Ltd");
      await page.fill("#qEmail", "walk@example.com");
      await toStepTwo();
      await page.fill('form[data-np-step="2"] #qTown', "Leeds");
      const before = apiCalls(world, "POST /auth/register").length;
      await submit();
      await page.waitForSelector("#npAccountContent .success");
      const sent = apiCalls(world, "POST /auth/register");
      eq(sent.length, before + 1, "registrations sent");
      return !("portal_invite" in sent.pop().body);
    });
  }
  await step("a form the visitor has started is never wiped by the invitation's answer", async () => {
    let release;
    const held = new Promise((r) => { release = r; });
    world.api["POST /auth/portal-invite"] = () => [200, { ok: true, company_name: "ZZ Invited Lab Ltd", email: "invited@example.com" }];
    await page.route("**/auth/portal-invite", async (route) => { await held; await route.fallback(); });
    await page.goto(`${APEX}/?join=${JOIN_TOKEN}`);
    await page.click("[data-np-account-slot] [data-np-join]");
    await page.waitForSelector('form[data-np-step="1"]');
    await page.fill("#qName", "Typed Before The Answer");
    release();
    await page.waitForFunction(() => !location.search.includes("join="));
    await page.unroute("**/auth/portal-invite");
    return (await page.inputValue("#qName")) === "Typed Before The Answer";
  });
  await step("a link that is not a token opens the ordinary form without asking", async () => {
    const before = apiCalls(world, "POST /auth/portal-invite").length;
    await page.goto(`${APEX}/?join=not-a-token`);
    await page.waitForSelector('form[data-np-step="1"]');
    eq(apiCalls(world, "POST /auth/portal-invite").length, before, "reads of the invitation");
    return (await page.locator("[data-np-join-note]").count()) === 0;
  });
  clean(world, errors, "the invitation door");
  await context.close();
}

/* Premade host accounts (1 December 2026): an invitation whose account
   NexPoint has already made opens a box asking only for a password and the
   Platform Terms tick; the claim signs the lab in, and the page goes to the
   hub's listing form. A slip in the password is caught on the page, before
   the invitation is spent. */
async function walkJoinReady() {
  area = "A ready account from a portal invitation";
  const world = newWorld();
  world.api["POST /auth/portal-invite"] = () => [200, { ok: true, company_name: "ZZ Ready Lab Ltd",
    email: "ready@example.com", ready: true, logo_url: null }];
  world.api["POST /auth/portal-invite/claim"] = (w) => { w.user = USER;
    return [200, { ok: true, member: USER, return_to: `${PRINT}/offer.html` }]; };
  const { context, page, errors } = await visit(world);
  await page.goto(`${PRINT}/offer.html?join=${JOIN_TOKEN}`);
  /* Plan 110: the worker's link opens the invitation's own offer page, which
     is walled; the invitation's box opens there over the blurred page, and
     the wall's sign-in form never opens over it or in its place. */
  await step("the link opens the password box on the offer page, not Create account and not the wall's sign-in form", async () => {
    await page.waitForSelector("form[data-np-claim]");
    eq(new URL(page.url()).origin + new URL(page.url()).pathname, `${PRINT}/offer.html`, "the page");
    eq(await page.evaluate(() => document.body.hasAttribute("data-np-walled")), true, "the page walled behind the box");
    eq(await page.locator("#npAccountOverlay #signTitle").count(), 0, "the wall's sign-in form");
    has(await page.textContent("#npAccountContent"), "Your account is ready.", "the heading");
    has(await page.textContent("#npAccountContent"), "ZZ Ready Lab Ltd", "the company");
    eq(await page.inputValue("#qClaimEmail"), "ready@example.com", "the address");
    eq(await page.locator('form[data-np-step="1"]').count(), 0, "the Create account form");
    return (await page.locator("#qClaimPass").getAttribute("autocomplete")) === "new-password";
  });
  await step("a password that breaks the rules is stopped on the page, and nothing is sent", async () => {
    await page.waitForSelector("#qClaimTerms");
    await page.check("#qClaimTerms");
    await page.fill("#qClaimPass", "alllowercase1!");
    await page.click("form[data-np-claim] button[type=submit]");
    has(await page.textContent("form[data-np-claim] .np-sign-error"), "Add a capital letter.", "the line");
    return apiCalls(world, "POST /auth/portal-invite/claim").length === 0;
  });
  await step("the terms must be ticked", async () => {
    await page.uncheck("#qClaimTerms");
    await page.fill("#qClaimPass", "Shells-2026!");
    await page.click("form[data-np-claim] button[type=submit]");
    has(await page.textContent("form[data-np-claim] .np-sign-error"), "Tick to accept the Platform Terms.", "the line");
    return apiCalls(world, "POST /auth/portal-invite/claim").length === 0;
  });
  await step("a good password signs the lab in and opens the listing form", async () => {
    await page.check("#qClaimTerms");
    await page.click("form[data-np-claim] button[type=submit]");
    // joined=1 has the form open with its "Last step" line (GOS Labs, 10 Dec 2026).
    await page.waitForURL(`${PRINT}/offer.html?joined=1`);
    const b = apiCalls(world, "POST /auth/portal-invite/claim").pop().body;
    eq([b.token, b.password, !!b.terms_version_id], [JOIN_TOKEN, "Shells-2026!", true], "the claim body");
    await page.waitForSelector("body[data-np-open]");
    await page.waitForSelector("#hostAppBody .lform-joined");
    has(await page.textContent("#hostAppBody .lform-joined"), "Last step: fill in this form.", "the line at the top of the form");
    return true;
  });
  await step("a password the sign-in service turns down is chosen again on the session, and the lab goes on", async () => {
    world.user = null;
    world.api["POST /auth/portal-invite/claim"] = () => [422, { error: "weak_password", confirmed: true,
      member: USER, return_to: `${PRINT}/offer.html` }];
    world.api["POST /auth/reset-confirm"] = (w) => { w.user = USER; return [200, { ok: true }]; };
    await page.goto(`${PRINT}/offer.html?join=${JOIN_TOKEN}`);
    await page.waitForSelector("#qClaimTerms");
    await page.check("#qClaimTerms");
    await page.fill("#qClaimPass", "Shells-2026!");
    await page.click("form[data-np-claim] button[type=submit]");
    await page.waitForFunction(() => (document.querySelector("form[data-np-claim] .np-sign-error") || {}).textContent?.includes("not accepted"));
    await page.fill("#qClaimPass", "Other-Shells-2026!");
    await page.click("form[data-np-claim] button[type=submit]");
    await page.waitForURL(`${PRINT}/offer.html?joined=1`);
    eq(apiCalls(world, "POST /auth/reset-confirm").pop().body, { password: "Other-Shells-2026!" }, "the second password");
    delete world.api["POST /auth/reset-confirm"];
    return true;
  });
  await step("a used invitation says to sign in", async () => {
    world.user = null;
    world.api["POST /auth/portal-invite/claim"] = () => [409, { error: "invite_used" }];
    await page.goto(`${PRINT}/offer.html?join=${JOIN_TOKEN}`);
    await page.waitForSelector("#qClaimTerms");
    await page.check("#qClaimTerms");
    await page.fill("#qClaimPass", "Shells-2026!");
    await page.click("form[data-np-claim] button[type=submit]");
    await page.waitForFunction(() => (document.querySelector("form[data-np-claim] .np-sign-error") || {}).textContent?.includes("already been used"));
    return true;
  });
  await step("an invitation from before accounts were made still opens Create account", async () => {
    world.api["POST /auth/portal-invite"] = () => [200, { ok: true, company_name: "ZZ Invited Lab Ltd", email: "invited@example.com", ready: false }];
    await page.goto(`${PRINT}/offer.html?join=${JOIN_TOKEN}`);
    await page.waitForSelector('form[data-np-step="1"]');
    return (await page.inputValue("#qCompany")) === "ZZ Invited Lab Ltd";
  });
  await step("the wall's 20 second timer never opens anything over the invitation's box", async () => {
    world.api["POST /auth/portal-invite"] = () => [200, { ok: true, company_name: "ZZ Ready Lab Ltd",
      email: "ready@example.com", ready: true, logo_url: null }];
    world.user = null;
    await page.clock.install();
    await page.goto(`${PRINT}/offer.html?join=${JOIN_TOKEN}`);
    await page.waitForSelector("form[data-np-claim]");
    await page.clock.runFor(25000);
    await page.waitForTimeout(200);
    eq(await page.locator("form[data-np-claim]").count(), 1, "the invitation's box");
    return eq(await page.locator("#npAccountOverlay #signTitle").count(), 0, "the wall's sign-in form");
  });
  await step("an old invitation link (/hub/?join=) goes to the home page and opens the same box there", async () => {
    await page.goto(`${APEX}/hub/?join=${JOIN_TOKEN}`);
    await page.waitForSelector("form[data-np-claim]");
    return eq(new URL(page.url()).origin + new URL(page.url()).pathname, `${APEX}/`, "the page");
  });
  clean(world, errors, "the ready-account box");
  await context.close();
}

async function walkJoinSignedIn() {
  area = "A portal invitation opened while signed in to another account";
  const world = newWorld({ user: USER });
  world.api["POST /auth/portal-invite"] = () => [200, { ok: true, company_name: "ZZ Ready Lab Ltd",
    email: "ready@example.com", ready: true, logo_url: null }];
  const { context, page, errors } = await visit(world);
  await step("the page says whose invitation it is and who is signed in, and signs nobody out", async () => {
    await page.goto(`${PRINT}/offer.html?join=${JOIN_TOKEN}`);
    await page.waitForSelector("[data-np-switch]");
    const text = await page.textContent("#npAccountContent");
    has(text, "You are signed in to another account.", "the heading");
    has(text, "ZZ Ready Lab Ltd", "the company");
    has(text, "ready@example.com", "the invitation's address");
    has(text, "walk@example.com", "the signed-in address");
    eq(new URL(page.url()).searchParams.get("join"), null, "the token left the address bar");
    return apiCalls(world, "POST /auth/logout").length === 0;
  });
  await step("Stay signed in closes the box and keeps the account", async () => {
    await page.click("[data-np-stay]");
    await page.waitForFunction(() => !document.getElementById("npAccountOverlay").classList.contains("open"));
    eq(apiCalls(world, "POST /auth/logout").length, 0, "sign-outs sent");
    return /Sign out/.test(await page.textContent("[data-np-account-slot]"));
  });
  await step("Sign out and continue signs out and opens the password box", async () => {
    await page.goto(`${PRINT}/offer.html?join=${JOIN_TOKEN}`);
    await page.waitForSelector("[data-np-switch]");
    await page.click("[data-np-switch]");
    await page.waitForSelector("form[data-np-claim]");
    eq(await page.inputValue("#qClaimEmail"), "ready@example.com", "the address");
    return apiCalls(world, "POST /auth/logout").length === 1;
  });
  await step("an invitation for the address already signed in leaves the page alone", async () => {
    world.user = USER;
    world.api["POST /auth/portal-invite"] = () => [200, { ok: true, company_name: "ZZ Walk Test Ltd",
      email: USER.email, ready: true, logo_url: null }];
    await page.goto(`${PRINT}/offer.html?join=${JOIN_TOKEN}`);
    await page.waitForFunction(() => !new URLSearchParams(location.search).get("join"));
    await settled(page);
    eq(await page.locator("[data-np-switch], form[data-np-claim]").count(), 0, "a box");
    return true;
  });
  clean(world, errors, "the signed-in invitation");
  await context.close();
}

const WALLED = [
  ["the 3D Print Hub", `${PRINT}/`], ["3D Print Hub: find", `${PRINT}/find.html`], ["3D Print Hub: offer", `${PRINT}/offer.html`],
  ["the Mill Hub", `${MILL}/`], ["Mill Hub: find", `${MILL}/find.html`], ["Mill Hub: offer", `${MILL}/offer.html`],
  /* The Opportunities Board left this list on 1 December 2026: its Coming soon
     sign is for everyone, so it walls nobody (walkBoardSoon). */
  ["the account page", `${APEX}/hub/account/`],
  ["the account settings page", `${APEX}/hub/account/settings/`],
];
/* The blurred wall covers the declaration page too (plan 110). */
const WALL_PAGES = WALLED.concat([["the declaration page", `${APEX}/hub/account/declare/`]]);
const AREA_OF = (url) => (url.startsWith(PRINT) ? "the 3D Print Hub" : url.startsWith(MILL) ? "the Mill Hub"
  : url.startsWith(OPPS) ? "the Opportunities Board" : "your account page");
/* What a signed-in page asks the API for once it is open, the proof that its
   data arrives after the sign-in and not before. */
const PAGE_DATA = (url) => (url.includes("/declare/") ? "GET /account/summary"
  : url.includes("/settings/") ? "GET /account/profile"
  : url.startsWith(`${APEX}/hub/account/`) ? "GET /account/summary"
  : /\/find\.html$/.test(url) ? "GET /vocab"
  : /\/offer\.html$/.test(url) ? "GET /listings/mine"
  : null); // a hub's own page has no page module: nothing to load once open
/* The wall, as the page holds it: the body walled and not open, the box a
   child of <body> and reachable, every other child inert, hidden from
   assistive technology and blurred, and no close button. */
async function wallState(page) {
  return page.evaluate(() => {
    const b = document.body, ov = document.getElementById("npAccountOverlay");
    const shell = [...b.children].filter((n) => n !== ov && n.tagName !== "SCRIPT");
    const seen = shell.filter((n) => getComputedStyle(n).display !== "none");
    const close = ov && ov.querySelector(".close");
    return {
      walled: b.hasAttribute("data-np-walled"), open: b.hasAttribute("data-np-open"), visible: getComputedStyle(b).visibility,
      boxOnBody: !!ov && ov.parentElement === b && ov.classList.contains("open"),
      boxReachable: !!ov && !ov.closest("[inert]") && ov.getAttribute("aria-hidden") !== "true",
      shellOut: shell.length > 0 && shell.every((n) => n.inert && n.getAttribute("aria-hidden") === "true"),
      blurred: seen.length > 0 && seen.every((n) => /blur\(/.test(getComputedStyle(n).filter)),
      closeShown: !!close && getComputedStyle(close).display !== "none",
    };
  });
}

/* Plan 110 (15 December 2026): a walled page never sends a stranger away.
   It stays on its own address and shows its shell, blurred and out of reach,
   with the account module's sign-in box over it: "Sign in or create your
   NexPoint account", the page named, Create your NexPoint account beside Sign
   in, and Go to the home page as the way out. The box cannot be closed, and
   the keyboard stays inside it. The page asks the API for nothing but who is
   signed in, so no data reaches a stranger. Signing in lifts the wall where
   the visitor stands, and the page loads its data then, without a reload. */
async function walkWall() {
  area = "The blurred wall (a stranger, plan 110)";
  for (const [name, url] of WALL_PAGES) {
    const world = newWorld();
    const { context, page, errors } = await visit(world);
    await step(`${name} keeps a stranger on its own address, blurred and out of reach behind the sign-in box`, async () => {
      await page.goto(url);
      await page.waitForSelector("#npAccountOverlay.open #signTitle");
      eq(page.url(), url, "the address");
      const s = await wallState(page);
      eq([s.walled, s.open, s.visible, s.boxOnBody, s.boxReachable, s.shellOut, s.blurred, s.closeShown],
        [true, false, "visible", true, true, true, true, false],
        "walled, open, shown, the box on <body>, the box reachable, the shell inert and hidden, the shell blurred, a close button");
      eq((await page.textContent("#signTitle")).trim(), "Sign in or create your NexPoint account", "the heading");
      eq((await page.textContent("#signLead")).trim(), `You need a NexPoint account to use ${AREA_OF(url)}. ` +
        "Sign in, or create your account in about two minutes, and you come straight back here.", "the line");
      eq((await page.textContent("#signCreate")).trim(), "Create your NexPoint account", "the second button");
      return eq(await page.$eval("#npAccountOverlay [data-np-home]", (a) => [a.textContent.trim(), a.href]),
        ["Go to the home page", `${APEX}/`], "the way out");
    });
    await step(`${name}: Escape and a click beside the box leave it open, and the keyboard stays inside it`, async () => {
      await page.keyboard.press("Escape");
      await page.mouse.click(4, 450);
      await page.waitForTimeout(150);
      eq(await page.isVisible("#npAccountOverlay.open"), true, "the box");
      const inside = [];
      for (let i = 0; i < 14; i++) {
        await page.keyboard.press(i < 9 ? "Tab" : "Shift+Tab");
        inside.push(await page.evaluate(() => !!document.activeElement && !!document.activeElement.closest("#npAccountOverlay")));
      }
      return eq(inside.every(Boolean), true, "focus inside the box after each Tab and Shift+Tab");
    });
    await step(`${name} asked the API for nothing but who is signed in and read nothing from the database: no data reaches a stranger`, async () => {
      await settled(page);
      await page.waitForTimeout(400);
      eq([...new Set(world.calls.map((c) => `${c.method} ${c.path}`))], ["GET /auth/me"], "API calls");
      eq(world.reads.length, 0, "database reads");
      return eq(await page.evaluate((e) => document.body.innerText.includes(e), USER.email), false, "the account's address on the page");
    });
    await step(`${name} at phone width: the box fits the screen and the page stays blurred`, async () => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(250);
      const r = await page.$eval("#npAccountOverlay .modal", (m) => {
        const b = m.getBoundingClientRect();
        return [b.left >= -0.5, b.right <= window.innerWidth + 0.5, b.width > 200];
      });
      eq(r, [true, true, true], "the box inside the screen, and not squashed");
      const s = await wallState(page);
      return eq([s.walled, s.blurred, s.boxOnBody, s.shellOut], [true, true, true, true], "still walled");
    });
    clean(world, errors, name);
    await context.close();
  }

  /* Signing in on each walled page: the wall lifts where the visitor stands,
     with no reload, and only then does the page ask for its data. */
  area = "Signing in on a walled page (plan 110)";
  for (const [name, url] of WALL_PAGES) {
    const world = newWorld();
    const { context, page, errors } = await visit(world);
    await page.goto(url);
    await page.waitForSelector("#npAccountOverlay.open #sEmail");
    const data = PAGE_DATA(url);
    await step(`${name}: the right password opens the page where it stands${data ? ", and its data arrives only then" : ""}`, async () => {
      await settled(page);
      if (data) eq(apiCalls(world, data).length, 0, `${data} before signing in`);
      await page.evaluate(() => { window.__walkSamePage = 1; });
      await page.fill("#sEmail", USER.email);
      await page.fill("#sPass", PASSWORD);
      await page.click("#signContent button[type=submit]");
      await page.waitForSelector("body[data-np-open]");
      if (data) {
        await until(() => apiCalls(world, data).length > 0, `${data} after signing in`);
        const login = world.calls.findIndex((c) => c.method === "POST" && c.path === "/auth/login");
        const first = world.calls.findIndex((c) => `${c.method} ${c.path}` === data);
        eq(login >= 0 && first > login, true, "the data asked for after the sign-in");
      }
      eq(page.url(), url, "the address");
      eq(await page.evaluate(() => window.__walkSamePage), 1, "the same page, not reloaded");
      const s = await wallState(page);
      eq([s.walled, s.open, s.boxOnBody], [false, true, false], "walled, open, the box open");
      eq(await page.evaluate(() => [...document.body.children].some((n) => n.inert || n.hasAttribute("data-np-shell"))), false, "anything still inert");
      eq(await page.evaluate(() => [...document.body.children].some((n) => /blur\(/.test(getComputedStyle(n).filter))), false, "anything still blurred");
      return has(await page.textContent(".np-chip__name"), "Walk Tester", "the chip");
    });
    clean(world, errors, `${name}, signed in`);
    await context.close();
  }

  /* Plan 102 (R7-04): the second button is the way in for a first-time
     visitor. Since plan 110 the questionnaire opens in the same box, the page
     still blurred behind it, and Sign in instead goes back. */
  area = "The wall's two buttons (plan 110)";
  {
    const world = newWorld();
    const { context, page, errors } = await visit(world);
    await page.goto(`${MILL}/find.html`);
    await page.waitForSelector("#npAccountOverlay.open #signCreate");
    await step("the two buttons sit in one row, the same height: Sign in solid, Create your NexPoint account outlined", async () => {
      const row = await page.$$eval("#signContent .modal-actions button", (els) => els.map((b) => {
        const r = b.getBoundingClientRect();
        return { words: b.textContent.trim(), type: b.type, cls: b.className, top: Math.round(r.top), height: Math.round(r.height) };
      }));
      eq(row.map((b) => b.words), ["Sign in", "Create your NexPoint account"], "the buttons");
      eq(row.map((b) => b.type), ["submit", "button"], "the button types");
      eq(row.map((b) => b.cls), ["btn btn-primary", "btn btn-outline"], "the button classes");
      eq(row[0].height, row[1].height, "the heights");
      return eq(row[0].top, row[1].top, "side by side");
    });
    await step("Create your NexPoint account opens the questionnaire in the box, the page still blurred, and Sign in instead goes back", async () => {
      await page.click("#signCreate");
      await page.waitForSelector('#npAccountOverlay.open form[data-np-step="1"]');
      eq((await wallState(page)).walled, true, "the page walled");
      await page.keyboard.press("Escape");
      eq(await page.isVisible('#npAccountOverlay.open form[data-np-step="1"]'), true, "the questionnaire after Escape");
      await page.click("#npAccountOverlay [data-np-to-signin]");
      await page.waitForSelector("#npAccountOverlay.open #signTitle");
      return eq((await page.textContent("#signTitle")).trim(), "Sign in or create your NexPoint account", "the heading");
    });
    /* Code review (plan 110): the box on the wall has no close, so an address
       that already has an account is given the way to sign in right there. */
    await step("on the wall, an address that already has an account gets a Sign in instead link, with the address carried over", async () => {
      world.api["POST /auth/register"] = () => [409, { error: "account_exists" }];
      await page.click("#signCreate");
      await page.waitForSelector('form[data-np-step="1"]');
      await page.fill("#qName", "Walk Tester"); await page.fill("#qCompany", "ZZ Walk Test Ltd"); await page.fill("#qEmail", USER.email);
      await page.click("#npAccountContent button[type=submit]");
      await page.waitForSelector('form[data-np-step="2"]');
      await page.fill("#qCountry", "United Kingdom");
      await page.waitForSelector("#qTerms");
      await page.check("#qTerms");
      await page.waitForSelector('form[data-np-step="2"] button[type=submit]:not([disabled])');
      await page.click("#npAccountContent button[type=submit]");
      await page.waitForSelector("#npAccountContent .np-sign-error:visible");
      const line = (await page.textContent("#npAccountContent .np-sign-error")).trim();
      eq(line, "There's already an account for that email. Sign in instead", "the refusal");
      eq(line.includes("Close this"), false, "a close the wall does not have");
      await page.click('#npAccountContent .np-sign-error a:has-text("Sign in instead")');
      await page.waitForSelector("#npAccountOverlay.open #sEmail");
      delete world.api["POST /auth/register"];
      return eq(await page.inputValue("#sEmail"), USER.email, "the address in the sign-in box");
    });
    clean(world, errors, "the wall's two buttons");
    await context.close();
  }

  area = "Signing in at the wall";
  const world = newWorld();
  const { context, page, errors } = await visit(world);
  await page.goto(`${PRINT}/find.html`);
  await page.waitForSelector("#npAccountOverlay.open #sPass");
  await step("the sign-in box has the eye too (plan 046)", async () => {
    await page.fill("#sPass", "peek-at-me");
    await page.click("#signContent .np-eye__btn");
    eq(await page.getAttribute("#sPass", "type"), "text", "after one press");
    await page.click("#signContent .np-eye__btn");
    return (await page.getAttribute("#sPass", "type")) === "password";
  });
  await step("a wrong password says so and stays on the page, still walled", async () => {
    await page.fill("#sEmail", USER.email); await page.fill("#sPass", "wrong-password");
    await page.click("#signContent button[type=submit]");
    await page.waitForSelector("#signContent .np-sign-error:visible");
    has(await page.textContent("#signContent .np-sign-error"), "don't match", "the refusal");
    eq((await wallState(page)).walled, true, "the page walled");
    return eq(page.url(), `${PRINT}/find.html`, "the address");
  });
  /* Audit of 11 November 2026, finding 10a-01: the worker answers
     email_unconfirmed (403) to the right password on an address not yet
     confirmed, and the box used to say the password was wrong. */
  await step("an address not yet confirmed is told to confirm first, and can send itself a link", async () => {
    world.api["POST /auth/login"] = () => [403, { error: "email_unconfirmed" }];
    await page.fill("#sPass", PASSWORD);
    await page.click("#signContent button[type=submit]");
    await page.waitForFunction(() => /Confirm your email first/.test((document.querySelector("#signContent .np-sign-error") || {}).textContent || ""));
    eq((await page.textContent("#signContent .np-sign-error")).includes("don't match"), false, "the wrong-password words");
    eq((await page.textContent("#signContent .np-sign-resend button")).trim(), "Send a new confirmation link", "the button");
    await page.click("#signContent .np-sign-resend button");
    await page.waitForSelector("#signContent .np-sign-resend [role=status]:visible");
    has(await page.textContent("#signContent .np-sign-resend"), "If that address still needs confirming, a link is on its way. If one was sent in the last two minutes, use that one.", "the line after");
    eq(apiCalls(world, "POST /auth/resend-confirmation").map((c) => c.body.email), [USER.email], "the resend");
    eq(await page.locator("#signContent .np-sign-resend button").count(), 0, "the button, once used");
    return eq(await page.locator("#signContent form").count(), 1, "the sign-in form, still there");
  });
  await step("a wrong password after that clears the offer of a link", async () => {
    delete world.api["POST /auth/login"];
    await page.fill("#sPass", "wrong-password");
    await page.click("#signContent button[type=submit]");
    await page.waitForFunction(() => /don't match/.test((document.querySelector("#signContent .np-sign-error") || {}).textContent || ""));
    return eq(await page.locator("#signContent .np-sign-resend").count(), 0, "the offer");
  });
  await step("Forgotten your password? on the wall asks with the page's address, and Go to sign in comes back to the form", async () => {
    await page.click('#signContent a:has-text("Forgotten your password?")');
    await page.waitForSelector("#npAccountContent .success");
    eq(apiCalls(world, "POST /auth/reset-request").pop().body, { email: USER.email, return_to: `${PRINT}/find.html` }, "the reset asked for");
    eq((await page.textContent("#npAccountContent .success button")).trim(), "Go to sign in", "the button");
    await page.click("#npAccountContent .success button");
    await page.waitForSelector("#npAccountOverlay.open #sEmail");
    eq(await page.inputValue("#sEmail"), USER.email, "the address kept");
    return eq((await wallState(page)).walled, true, "the page walled");
  });
  await step("the right password opens the page it is on", async () => {
    await page.fill("#sPass", PASSWORD);
    await page.click("#signContent button[type=submit]");
    await page.waitForSelector("body[data-np-open]");
    await page.waitForSelector("#findForm");
    eq(page.url(), `${PRINT}/find.html`, "the address");
    await page.waitForSelector(".np-chip");
    return has(await page.textContent(".np-chip__name"), "Walk Tester", "the chip");
  });
  await step("signing out puts the wall back on the same page, and nothing of the account stays", async () => {
    await page.click(".np-chip__out");
    await page.waitForSelector("#npAccountOverlay.open #signTitle");
    eq(apiCalls(world, "POST /auth/logout").length, 1, "sign-outs sent");
    eq(page.url(), `${PRINT}/find.html`, "the address");
    eq((await wallState(page)).walled, true, "the page walled");
    return eq(await page.locator("#findForm").count(), 0, "the find form");
  });
  clean(world, errors, "the sign-in round trip");
  await context.close();
}

/* WALK_SHOTS (plan 110): pictures of the blurred wall and the pages around it,
   on a computer and a phone, for reading by eye before the switch. Nothing is
   checked here that the parts above do not check; without WALK_SHOTS it does
   nothing. */
async function walkWallShots() {
  if (!SHOTS) return;
  area = "Pictures of the wall (plan 110, WALK_SHOTS)";
  const SIZES = [["desktop", { width: 1280, height: 900 }], ["phone", { width: 390, height: 844 }]];
  const picture = async (page, name) => {
    await page.waitForTimeout(900);
    await page.screenshot({ path: join(SHOTS, `${name}.png`) });
    return true;
  };
  const PAGES = [
    ["home-signed-out", `${APEX}/`, null], ["home-signed-in", `${APEX}/`, USER],
    ["print-hub-signed-out", `${PRINT}/`, null], ["print-find-signed-out", `${PRINT}/find.html`, null],
    ["mill-hub-signed-out", `${MILL}/`, null], ["account-page-signed-out", `${APEX}/hub/account/`, null],
  ];
  for (const [name, url, user] of PAGES) {
    for (const [size, viewport] of SIZES) {
      const world = newWorld(user ? { user } : {});
      const { context, page } = await visit(world);
      await page.setViewportSize(viewport);
      await page.goto(url);
      if (url === `${APEX}/`) { await settled(page); if (user) await page.waitForSelector(".np-chip"); }
      else await page.waitForSelector("#npAccountOverlay.open #signTitle");
      await step(`picture: ${name}, ${size}`, () => picture(page, `${name}-${size}`));
      await context.close();
    }
  }
  for (const [size, viewport] of SIZES) {
    const world = newWorld();
    const { context, page } = await visit(world);
    await page.setViewportSize(viewport);
    await page.goto(`${PRINT}/`);
    await page.waitForSelector("#npAccountOverlay.open #sEmail");
    await page.fill("#sEmail", USER.email); await page.fill("#sPass", PASSWORD);
    await page.click("#signContent button[type=submit]");
    await page.waitForSelector("body[data-np-open]");
    await step(`picture: the 3D Print Hub just after signing in, ${size}`, () => picture(page, `print-hub-just-signed-in-${size}`));
    await context.close();
  }
  for (const [name, from] of [["old-address-plain", `${APEX}/hub/`], ["old-address-signin", `${APEX}/hub/?signin=1`],
    ["old-address-signin-return-print-find", `${APEX}/hub/?signin=1&return=${encodeURIComponent(`${PRINT}/find.html`)}`],
    ["old-address-hostile-return", `${APEX}/hub/?signin=1&return=${encodeURIComponent("https://evil.example/")}`]]) {
    const world = newWorld();
    const { context, page } = await visit(world);
    await page.goto(from);
    await page.waitForFunction(() => !/\/hub\/(index\.html)?$/.test(location.pathname));
    await settled(page);
    if (/signin/.test(from)) await page.waitForSelector("#npAccountOverlay.open #signTitle");
    const landed = page.url().replace(/^https:\/\//, "").replace(/[^a-z0-9]+/gi, "-").replace(/-+$/, "");
    await step(`picture: ${name}, landed on ${page.url()}`, () => picture(page, `${name}--landed-${landed}`));
    await context.close();
  }
}

/* Plan 052 item 1, kept since plan 110: a dropped or unsure /auth/me is asked
   again, never read as signed out on its first miss. What changed is where a
   second miss goes: no longer to a door on another page (which then had to
   send the visitor back, and once looped: the np_back marker stopped that),
   but to the wall's sign-in box on the page itself, so nothing can loop. */
async function walkWallUnsure() {
  area = "An unsure /auth/me on a walled page (plan 052 item 1; plan 110)";
  for (const [what, over] of [
    ["a network failure", { meFailures: 1 }],
    ["an unsure answer (signed_in null)", { api: { "GET /auth/me": (w) => {
      w.meAsked = (w.meAsked || 0) + 1;
      return w.meAsked === 1 ? [200, { signed_in: null, retry: true }] : [200, { ok: true, signed_in: true, member: w.user }];
    } } }],
  ]) {
    const world = newWorld(Object.assign({ user: USER }, over));
    const { context, page } = await visit(world);
    await step(`a first /auth/me ${what} then success keeps the page`, async () => {
      await page.goto(`${PRINT}/find.html`);
      await page.waitForSelector("body[data-np-open]");
      eq(page.url(), `${PRINT}/find.html`, "the page");
      eq(apiCalls(world, "GET /auth/me").length, 2, "times /auth/me was asked");
    });
    await context.close();
  }
  /* Audit of 11 November 2026, finding 10a-02: the worker answers signed_in
     true with member null when its one read of the profile fails. That is a
     signed-in visitor, asked about once more, never a stranger. */
  {
    const world = newWorld({ user: USER, api: { "GET /auth/me": (w) => {
      w.meAsked = (w.meAsked || 0) + 1;
      return w.meAsked === 1 ? [200, { signed_in: true, confirmed: true, member: null, closed: false }]
        : [200, { ok: true, signed_in: true, member: w.user }];
    } } });
    const { context, page } = await visit(world);
    await step("a first /auth/me that is signed in with no account beside it is asked again, and the name arrives", async () => {
      await page.goto(`${PRINT}/find.html`);
      await page.waitForSelector("body[data-np-open]");
      eq(page.url(), `${PRINT}/find.html`, "the page");
      eq(apiCalls(world, "GET /auth/me").length, 2, "times /auth/me was asked");
      return has(await page.textContent(".np-chip__name"), "Walk Tester", "the chip");
    });
    await context.close();
  }
  {
    const world = newWorld({ user: USER, api: { "GET /auth/me": () => [200, { signed_in: true, confirmed: true, member: null, closed: false }] } });
    const { context, page, errors } = await visit(world);
    await step("signed in with no account twice running keeps the page, and is never walled", async () => {
      await page.goto(`${PRINT}/find.html`);
      await page.waitForSelector("body[data-np-open]");
      await page.waitForSelector("#findForm, #findSubmit");
      eq(page.url(), `${PRINT}/find.html`, "the page");
      eq((await wallState(page)).walled, false, "the page walled");
      return eq((await page.textContent(".np-chip__name")).trim(), "Your account", "the chip, with no name to show");
    });
    clean(world, errors, "signed in with no account");
    await context.close();
  }
  {
    const world = newWorld({ user: USER, meFailures: 2 });
    const { context, page } = await visit(world);
    await step("two network failures in a row show the wall's box on the page itself, and signing in there opens it", async () => {
      await page.goto(`${PRINT}/find.html`);
      await page.waitForSelector("#npAccountOverlay.open #sEmail");
      eq([page.url(), apiCalls(world, "GET /auth/me").length], [`${PRINT}/find.html`, 2], "the page, and the asks (both failed)");
      await page.fill("#sEmail", USER.email);
      await page.fill("#sPass", PASSWORD);
      await page.click("#signContent button[type=submit]");
      await page.waitForSelector("#findForm");
      return eq(page.url(), `${PRINT}/find.html`, "the page");
    });
    await context.close();
  }
  {
    /* The page can never tell: it asks twice, shows the box, and stays. */
    const world = newWorld({ user: USER, api: { "GET /auth/me": () => [200, { signed_in: null, retry: true }] } });
    const { context, page } = await visit(world);
    await step("a page that never tells asks twice, shows the box, and goes nowhere", async () => {
      await page.goto(`${PRINT}/find.html`);
      await page.waitForSelector("#npAccountOverlay.open #signTitle");
      await page.waitForTimeout(3000);
      eq(apiCalls(world, "GET /auth/me").length, 2, "times /auth/me was asked");
      return eq(page.url(), `${PRINT}/find.html`, "where the visitor is");
    });
    await context.close();
  }
  {
    /* Review, round 1: with the wall timer gone once the module is in, a
       hanging /auth/me must not leave the page blank for ever. The fetch
       gives up after 8 s, asks once more after 1.5 s, then the wall's box. */
    const world = newWorld({ user: USER, meHang: true });
    const { context, page } = await visit(world);
    await step("a hanging /auth/me gives up at 8 s, asks again, then the wall's box on the same page", async () => {
      await page.clock.install();
      await page.goto(`${PRINT}/find.html`);
      const fromPage = () => world.calls.filter((c) => c.path === "/auth/me" && c.origin === PRINT).length;
      await until(() => fromPage() === 1, "the account module asking");
      await page.clock.runFor(7000);
      await page.waitForTimeout(200);
      eq([new URL(page.url()).hostname, fromPage()], ["printhub.nexpoint.co.uk", 1], "at 7 s: the page, asked once");
      await page.clock.runFor(3000);
      await until(() => fromPage() === 2, "the second ask");
      await page.clock.runFor(9000);
      await page.waitForSelector("#npAccountOverlay.open #signTitle");
      eq(page.url(), `${PRINT}/find.html`, "the page");
      eq(fromPage(), 2, "times the page asked");
    });
    await context.close();
  }
  {
    /* The wall timer: with no account module after 20 seconds (not 10), the
       page blurs its shell and asks for the module once more. It never leaves. */
    const world = newWorld({ user: USER });
    const { context, page } = await visit(world);
    let asked = 0;
    await context.route("https://nexpoint.co.uk/assets/hub-account.js*", (route) => { asked++; return route.fulfill({ status: 404, body: "" }); });
    await step("with no account module the wall waits 20 seconds, not 10, then blurs the page and asks for the module again, on the same page", async () => {
      await page.clock.install();
      await page.goto(`${PRINT}/find.html`);
      await page.clock.runFor(15000);
      await page.waitForTimeout(200);
      eq([new URL(page.url()).hostname, asked, await page.evaluate(() => document.body.hasAttribute("data-np-walled"))],
        ["printhub.nexpoint.co.uk", 1, false], "at 15 s: the page, the module asked for once, not walled");
      await page.clock.runFor(6000);
      await until(() => asked === 2, "the module asked for again");
      eq(await page.evaluate(() => document.body.hasAttribute("data-np-walled")), true, "walled at 21 s");
      return eq(page.url(), `${PRINT}/find.html`, "the page");
    });
    /* Code review (plan 110): with no module there is no sign-in form, so the
       page's own timer puts up a box that needs nothing else loaded. */
    await step("with no account module the page says the sign-in box is slow, and offers Reload the page and Go to the home page", async () => {
      await page.waitForSelector("#npWallFallback");
      const got = await page.evaluate(() => {
        const box = document.getElementById("npWallFallback");
        return { onBody: box.parentElement === document.body, visible: getComputedStyle(box).visibility === "visible" && box.getBoundingClientRect().height > 0,
          blurred: /blur\(/.test(getComputedStyle(box).filter), title: box.querySelector("h2").textContent.trim(),
          ways: [...box.querySelectorAll("button, a")].map((n) => [n.textContent.trim(), n.getAttribute("href")]) };
      });
      eq([got.onBody, got.visible, got.blurred], [true, true, false], "on <body>, shown, blurred");
      eq(got.title, "The sign-in box is slow to load", "the heading");
      return eq(got.ways, [["Reload the page", null], ["Go to the home page", "https://nexpoint.co.uk/"]], "the ways on");
    });
    await context.close();
  }
  {
    /* The module arriving on the second ask takes the stand-in box away and
       opens the sign-in box in its place. */
    const world = newWorld();
    const { context, page } = await visit(world);
    let asked = 0;
    await context.route("https://nexpoint.co.uk/assets/hub-account.js*", (route) => {
      asked++;
      return asked === 1 ? route.fulfill({ status: 404, body: "" }) : route.fallback();
    });
    await step("a module that arrives on the second ask takes the stand-in box away and opens the sign-in box", async () => {
      await page.clock.install();
      await page.goto(`${PRINT}/find.html`);
      await page.clock.runFor(21000);
      await until(() => asked === 2, "the module asked for again");
      await page.waitForSelector("#npAccountOverlay.open #signTitle");
      eq(await page.locator("#npWallFallback").count(), 0, "the stand-in box");
      return eq((await page.textContent("#signTitle")).trim(), "Sign in or create your NexPoint account", "the heading");
    });
    /* Code review (plan 110): the page's own modules wait for the late
       module's answer, so signing in still starts them. */
    await step("signing in there still starts the page's own modules, which load its data", async () => {
      await page.clock.resume();
      eq(apiCalls(world, "GET /vocab").length, 0, "vocabulary reads before signing in");
      await page.fill("#sEmail", USER.email);
      await page.fill("#sPass", PASSWORD);
      await page.click("#signContent button[type=submit]");
      await page.waitForSelector("body[data-np-open]");
      await until(() => apiCalls(world, "GET /vocab").length > 0, "the vocabulary read after signing in");
      return eq(page.url(), `${PRINT}/find.html`, "the page");
    });
    await context.close();
  }
}

// ================================================================ a request that never answers
/* Audit of 11 November 2026, finding 10a-03: only /auth/me had a time limit,
   so a worker that took a request and never answered left a loading line or
   an undrawn form on screen for as long as the browser waited. The shared
   call, the vocabulary loader and the standalone pages now give up, and the
   page says what it already says for a dropped connection. The clock is the
   page's, driven from here, so no step waits the real seconds. */
async function walkWaits() {
  area = "A request that never answers (audit of 11 November 2026)";
  {
    const world = newWorld({ user: USER, hang: new Set(["GET /vocab", "GET /attributes"]) });
    const { context, page } = await visit(world);
    await step("a vocabulary that never answers is given up at 8 s, and the find form is drawn on its own lists", async () => {
      await page.clock.install();
      await page.goto(`${PRINT}/find.html`);
      await page.waitForSelector("body[data-np-open]");
      await until(() => apiCalls(world, "GET /vocab").length >= 5, "the vocabulary being asked for");
      await page.clock.runFor(7000);
      await page.waitForTimeout(200);
      eq(await page.locator("#findForm").count(), 0, "the form at 7 s");
      await page.clock.runFor(2000);
      await page.waitForSelector("#findForm");
    });
    await context.close();
  }
  {
    const world = newWorld({ user: USER, hang: new Set(["GET /account/summary"]) });
    const { context, page } = await visit(world);
    await step("an account summary that never answers is given up at 20 s, and the page says it did not load", async () => {
      await page.clock.install();
      await page.goto(`${APEX}/hub/account/`);
      await page.waitForSelector("body[data-np-open]");
      await until(() => apiCalls(world, "GET /account/summary").length === 1, "the summary being asked for");
      await page.clock.runFor(19000);
      await page.waitForTimeout(200);
      eq(await page.isVisible("#acctError"), false, "the line at 19 s");
      await page.clock.runFor(2000);
      await page.waitForSelector("#acctError:not([hidden])");
      return has(await page.textContent("#acctError"), "That did not load. Check your connection and try again", "the line");
    });
    await context.close();
  }
  {
    const world = newWorld({ hang: new Set(["POST /auth/confirm"]) });
    const { context, page } = await visit(world);
    await step("a confirmation whose answer never comes is given up at 20 s, and the button comes back with the reason", async () => {
      await page.clock.install();
      await page.goto(`${APEX}/hub/confirm.html?t=walk-token&type=signup`);
      await page.waitForSelector("#setBtn");
      await page.fill("#pass1", PASSWORD); await page.fill("#pass2", PASSWORD);
      await page.click("#setBtn");
      await until(() => apiCalls(world, "POST /auth/confirm").length === 1, "the link being posted");
      has(await page.textContent("#setBtn"), "Confirming…", "the button while it waits");
      eq(await page.isDisabled("#setBtn"), true, "the button while it waits");
      await page.clock.runFor(21000);
      await page.waitForSelector("#formErr:visible");
      has(await page.textContent("#formErr"), "That did not send. Check your connection and try again.", "the reason");
      has(await page.textContent("#setBtn"), "Confirm and sign in", "the button afterwards");
      return eq(await page.isDisabled("#setBtn"), false, "the button afterwards");
    });
    await context.close();
  }
  {
    const world = newWorld({ hang: new Set(["POST /auth/login"]) });
    const { context, page } = await visit(world);
    await step("a sign-in that never answers is given up at 20 s, and the button comes back with the reason", async () => {
      await page.clock.install();
      await page.goto(`${APEX}/?signin=1`);
      await page.waitForSelector("#npAccountOverlay.open #sEmail");
      await page.fill("#sEmail", USER.email); await page.fill("#sPass", PASSWORD);
      await page.click("#signContent button[type=submit]");
      await until(() => apiCalls(world, "POST /auth/login").length === 1, "the sign-in being sent");
      eq(await page.isDisabled("#signContent button[type=submit]"), true, "the button while it waits");
      await page.clock.runFor(21000);
      await page.waitForSelector("#signContent .np-sign-error:visible");
      has(await page.textContent("#signContent .np-sign-error"), "That did not send. Check your connection and try again.", "the reason");
      return eq(await page.isDisabled("#signContent button[type=submit]"), false, "the button afterwards");
    });
    await context.close();
  }
}

async function walkSignedIn() {
  area = "The hub pages (a signed-in account)";
  /* The home page carries the same chip since plan 110 (the door it stood beside is gone). */
  const pages = [["the home page", `${APEX}/`]].concat(WALLED.filter(([n]) => n !== "the account page"));
  for (const [name, url] of pages) {
    const world = newWorld({ user: USER });
    const { context, page, errors } = await visit(world);
    await step(`${name} opens for an account, with the chip`, async () => {
      await page.goto(url);
      if (url !== `${APEX}/`) await page.waitForSelector("body[data-np-open]");
      await page.waitForSelector(".np-chip");
      has(await page.textContent(".np-chip__name"), "Walk Tester", "the chip's name");
      has(await page.textContent("[data-np-account-slot]"), "Sign out", "the chip's sign out");
      if (/Signed in/.test(await page.textContent("[data-np-account-slot]"))) throw new Error('the chip still says "Signed in"');
      // The Opportunities Board has its own header with no Talk to the desk
      // button; everywhere else the chip sits right of it (plan 046).
      eq(await page.evaluate(() => {
        if (!/Talk to the desk/.test(document.querySelector("header").textContent)) return true;
        const slot = document.querySelector("[data-np-account-slot]");
        const before = slot && slot.previousElementSibling;
        return !!(before && /Talk to the desk/.test(before.textContent));
      }), true, "the chip sits right of Talk to the desk");
      await settled(page);
      const heading = (await page.locator("h1").first().textContent()) || "";
      if (!heading.trim()) throw new Error("the page has no headline");
    });
    await step(`${name} at phone width: the header fits and Sign out is on screen`, async () => {
      await page.setViewportSize({ width: 375, height: 740 });
      await page.waitForTimeout(150);
      const m = await page.evaluate(() => {
        const nav = document.querySelector("header .nav") || document.querySelector("header .navbar__inner"); // the home page names its row navbar__inner
        const out = document.querySelector(".np-chip__out").getBoundingClientRect();
        const name = document.querySelector(".np-chip__name").getBoundingClientRect();
        return { navScroll: nav.scrollWidth, navClient: nav.clientWidth, inner: window.innerWidth,
          outRight: Math.round(out.right), outWidth: Math.round(out.width), nameRight: Math.round(name.right), nameWidth: Math.round(name.width) };
      });
      if (m.navScroll > m.navClient) throw new Error(`the header's row overflows: ${m.navScroll}px of content in ${m.navClient}px`);
      if (!m.nameWidth || m.nameRight > m.inner) throw new Error(`the name ends at ${m.nameRight}px in a ${m.inner}px window`);
      if (!m.outWidth || m.outRight > m.inner) throw new Error(`Sign out ends at ${m.outRight}px in a ${m.inner}px window`);
    });
    clean(world, errors, name);
    await context.close();
  }
}

/* The seeker's shortlist and its map (plan 052, items 23 and 24; plan 055,
   decision 15; plan 067, D7 and Q3/Q4): the seeker accepts the introduction
   Seeker Agreement before any name shows, the best three cards are
   named, a map with the seeker's town and every ranked site's town, two
   sites in one town sharing one numbered pin, a fourth site on the map only
   (a pin with no name and no Choose), and one pick, on the map or a card,
   sent in one call that goes straight to the site. */
const MATCH_CARD = (id, town, lat, lng, lead, km, shortlist, company) => ({
  listing_id: id, town, country: "United Kingdom", point: lat === null ? null : { lat, lng },
  machines: [{ name: "HP MJF 5200", materials: ["pa12_nylon12"], count: 1, lead_time_days: lead, monthly_capacity: 600, min_order: null }],
  materials: ["pa12_nylon12"], processes: ["mjf"], services: [], min_lead_time_days: lead,
  verified: true, distance_km: km, meets_lead_time: true, no_match_flag: false, shortlist,
  named: shortlist, ...(company ? { company } : {}),
});
const MATCHES = [
  MATCH_CARD("listing-a", "Leeds", 53.8, -1.55, 3, 5, true, "Acme Orthotics"),
  MATCH_CARD("listing-b", "Leeds", 53.8, -1.55, 6, 5, true, "Bravo Labs"),
  MATCH_CARD("listing-c", "Bristol", 51.45, -2.59, 4, 270, true, "Charlie Print"),
  MATCH_CARD("listing-d", "Glasgow", 55.86, -4.25, 2, 300, false),
];

async function walkFindMap() {
  area = "Finding capacity: the terms, the three by name, and the map";
  const world = newWorld({ user: USER });
  world.api["POST /listings/search"] = () => [200, { ok: true, search_id: 77, matches: MATCHES, no_match: false,
    seeker_point: { lat: 53.8, lng: -1.55 }, region: "uk", region_unknown: false, terms_version: 12 }];
  world.api["POST /seeker-requests"] = () => [200, { ok: true, request_id: 501, ref: "PS-0501",
    introduction: { id: 900, ref: "INTRO-0900", stage: "awaiting_acceptance" }, offer_sent: true }];
  const { context, page, errors } = await visit(world);
  await page.goto(`${PRINT}/find.html`);
  await page.waitForSelector("body[data-np-open]");
  await page.waitForSelector("#findForm");

  await step("the cadence question comes before the quantity", async () => {
    const order = await page.evaluate(() => {
      const cadence = document.getElementById("fCadence"), qty = document.getElementById("fQuantity");
      return !!(cadence && qty && (cadence.compareDocumentPosition(qty) & Node.DOCUMENT_POSITION_FOLLOWING));
    });
    eq(order, true, "Is this a one off? sits above How many");
    return has(await page.textContent("#fCadenceLabel"), "one off", "the cadence question");
  });
  await step("A first search opens the Seeker Agreement: no search, no card, before the tick", async () => {
    has(await page.textContent("#findSubmit"), "Find the sites that fit", "the button");
    await page.click(deviceBox("rigid"));
    await page.fill("#fMaterial", "PA12"); await page.press("#fMaterial", "Enter");
    await page.fill("#fQuantity", "200");
    await page.fill("#fMaxLead", "10");
    await page.click("#findSubmit");
    await page.waitForSelector("#stepTerms:not([hidden]) #searchTick");
    has(await page.textContent("#stepTerms h2"), "Before we show you who fits", "the gate's heading");
    has(await page.textContent("#stepTerms"), "I accept the Seeker Agreement, version 1.0", "the tick's words");
    eq(await page.locator("#step2:not([hidden])").count(), 0, "step 2 stays hidden");
    eq(await page.locator("#capGrid .cap").count(), 0, "no card before the tick");
    eq(apiCalls(world, "POST /listings/search").length, 0, "no search before the tick");
    eq(apiCalls(world, "GET /terms/current").at(-1).query.layer, "seeker", "the document fetched");
    await page.click("#searchAccept");
    has(await page.textContent("#searchTermsErr"), "Read the Seeker Agreement and tick to accept it.", "refused until ticked");
    /* The ask can still be corrected while the gate is open: the search must
       run on what the form says at Accept, not on what it said at Find. */
    await page.fill("#fQuantity", "250");
    return eq(apiCalls(world, "POST /listings/search").length, 0, "still no search");
  });
  await step("the tick and Accept post the search with the terms version and the ask as the form now says it, and show the three by name", async () => {
    await page.check("#searchTick");
    await page.click("#searchAccept");
    await page.waitForSelector("#step2:not([hidden]) #capGrid .cap");
    eq(await page.locator("#stepTerms:not([hidden])").count(), 0, "the gate closes");
    const body = apiCalls(world, "POST /listings/search")[0].body;
    eq([body.hub, body.town, body.country, body.max_lead_time_days, body.quantity, body.terms_version_id],
      ["print", "Leeds", "United Kingdom", 10, 250, 12], "the search's hub, town, country, lead time, the corrected quantity and terms version");
    eq(body.device_type, "rigid", "the box chosen rides with the search");
    eq(body.material, "pa12_nylon12", "the first material is `material`, as the vocabulary names it");
    eq(Array.isArray(body.materials) && body.materials[0], "pa12_nylon12", "`materials` carries the list");
    eq(await page.locator("#capGrid .cap").count(), 3, "cards");
    eq(await page.locator('#capGrid [data-card="listing-d"]').count(), 0, "the fourth card");
    const names = await page.$$eval("#capGrid .cap h3", (els) => els.map((e) => e.textContent.trim()));
    eq(names, ["Acme Orthotics", "Bravo Labs", "Charlie Print"], "the three are named");
    has(await page.textContent('#capGrid [data-card="listing-a"]'), "Leeds, United Kingdom", "the town line beneath the name");
    has(await page.textContent("#matchIntro"), "The three sites that fit best, by name.", "the intro");
    return has(await page.textContent("#matchIntro"), "One more site on the map", "the intro counts the fourth");
  });
  await step("the three cards carry Fits your request", async () => {
    eq(await page.locator("#capGrid .cap .badge-best").count(), 3, "tags");
    has(await page.textContent("#capGrid .cap .badge-best"), "Fits your request", "the tag's words");
    return has(await page.textContent('#capGrid [data-card="listing-a"] dl'), "HP MJF 5200, 600 pairs a month", "the machine's monthly capacity");
  });
  await step("the map shows the seeker's town and every ranked site, two Leeds sites on one pin, the fourth outlined", async () => {
    await page.waitForSelector("#matchMap:not([hidden]) .leaflet-container, #matchMap.leaflet-container");
    const pins = await page.$$eval("#matchMap .np-pin", (els) => els.map((e) => ({ text: e.textContent.trim(), cls: e.className })));
    eq(pins.length, 4, "pins (You, Leeds, Bristol, Glasgow)");
    eq(pins.filter((p) => /np-pin--you/.test(p.cls)).map((p) => p.text), ["You"], "the seeker's pin");
    eq(pins.filter((p) => /np-pin--group/.test(p.cls)).map((p) => p.text), ["2"], "the Leeds pin shows how many");
    eq(pins.filter((p) => !/np-pin--(you|group)/.test(p.cls)).map((p) => p.text), ["3", "4"], "Bristol's pin is Site 3, Glasgow's Site 4");
    eq(pins.filter((p) => /np-pin--best/.test(p.cls)).map((p) => p.text), ["2", "3"], "the best three are the filled pins");
    eq(pins.filter((p) => /np-pin--more/.test(p.cls)).map((p) => p.text), ["4"], "the fourth is outlined");
    const titles = await page.$$eval("#matchMap .leaflet-marker-icon", (els) => els.map((e) => e.getAttribute("title")));
    has(titles.join(" | "), "2 sites in Leeds, United Kingdom", "the Leeds pin's name");
  });
  await step("the map opens on the seeker's town and the three best, close in, and a named site's pin is titled by its company (plan 106)", async () => {
    const inView = (sel) => page.evaluate((s) => {
      const map = document.getElementById("matchMap").getBoundingClientRect();
      return [...document.querySelectorAll(s)].map((e) => { const r = e.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2;
        return x >= map.left && x <= map.right && y >= map.top && y <= map.bottom; });
    }, sel);
    eq(await inView("#matchMap .np-pin--you, #matchMap .np-pin--best"), [true, true, true], "You and the pins of the three best, inside the map");
    eq(await inView("#matchMap .np-pin--more"), [false], "the fourth site's pin, which is drawn but outside the first view");
    const titles = await page.$$eval("#matchMap .leaflet-marker-icon", (els) => els.map((e) => e.getAttribute("title")));
    has(titles.join(" | "), "Charlie Print, Bristol, United Kingdom", "a named site's pin title");
    has(titles.join(" | "), "Site 4, Glasgow, United Kingdom", "a site beyond the three keeps its rank (C9)");
    await page.click("#matchMap .np-pin--best:not(.np-pin--group)");
    await page.waitForSelector("#matchMap .np-pop .np-pop__head--named");
    eq(await page.textContent("#matchMap .np-pop .np-pop__who b"), "Charlie Print", "the pin card leads with the company");
    eq(await page.textContent("#matchMap .np-pop .np-pop__at"), "Bristol, United Kingdom", "the town and country beneath");
    eq(await page.textContent("#matchMap .np-pop .np-pop__logo"), "CP", "its initials, where the worker sent no logo");
    eq((await page.textContent("#matchMap .np-pop [data-choose]")).trim(), "Choose Charlie Print", "the button");
    await page.click("#matchMap .leaflet-popup-close-button");
    await page.waitForSelector("#matchMap .np-pop", { state: "detached" });
  });
  await step("the Glasgow pin is a town and a rank: no name, no Choose, and the three-best-fits line; no card appears", async () => {
    /* outside the first view (plan 106): zoom out, as a person would, until it shows */
    for (let n = 0; n < 6; n++) {
      const seen = await page.evaluate(() => { const m = document.getElementById("matchMap").getBoundingClientRect(), r = document.querySelector("#matchMap .np-pin--more").getBoundingClientRect();
        return r.left > m.left + 20 && r.right < m.right - 20 && r.top > m.top + 20 && r.bottom < m.bottom - 20; });
      if (seen) break;
      await page.click("#matchMap .leaflet-control-zoom-out");
      await page.waitForTimeout(400);
    }
    await page.click("#matchMap .np-pin--more");
    await page.waitForSelector("#matchMap .np-pop");
    const pop = await page.textContent("#matchMap .np-pop");
    has(pop, "Site 4", "its rank");
    has(pop, "Glasgow", "its town");
    has(pop, "Only the three best fits are named and can be picked. Change your ask to see others, or tell the desk.", "the note");
    eq(await page.locator("#matchMap .np-pop [data-choose]").count(), 0, "no Choose on a pin beyond the three");
    for (const leak of ["listing-", "HP MJF", "Ltd", "Acme", "Bravo", "Charlie"]) if (pop.includes(leak)) throw new Error(`the popup shows ${leak}`);
    await page.waitForTimeout(150);
    eq(await page.locator('#capGrid [data-card="listing-d"]').count(), 0, "no fourth card");
    eq(await page.locator("#capGrid .cap").count(), 3, "the three cards stay");
    /* closed, and gone (Leaflet fades a popup out), before the next step opens another */
    await page.click("#matchMap .leaflet-popup-close-button");
    await page.waitForSelector("#matchMap .np-pop", { state: "detached" });
  });
  await step("the shared pin opens a short list of the two named sites, and Choose ticks that card", async () => {
    await page.click("#matchMap .np-pin--group");
    await page.waitForSelector("#matchMap .np-pop");
    const pop = await page.textContent("#matchMap .np-pop");
    has(pop, "2 sites in Leeds, United Kingdom", "the list's head");
    has(pop, "Bravo Labs · Lead time 6 days", "the second Leeds site, by its company (plan 106, C9)");
    has(pop, "Choose Bravo Labs", "its button");
    for (const leak of ["listing-", "HP MJF", "Ltd"]) if (pop.includes(leak)) throw new Error(`the list shows ${leak}`);
    eq(await page.locator("#matchMap .np-pop [data-choose]").count(), 2, "Choose buttons");
    await page.click('#matchMap .np-pop [data-choose="listing-b"]');
    eq(await page.isChecked("#pick-listing-b"), true, "card 2 ticked");
    eq(await page.locator("#matchMap .np-pin.is-on").count(), 1, "lit pins");
    return has(await page.textContent("#pickCount"), "Site 2 picked", "the bar");
  });
  await step("one pick only: ticking another card moves the pick", async () => {
    await page.click('#capGrid [data-card="listing-c"] .cap__tick');
    eq(await page.isChecked("#pick-listing-c"), true, "card 3 ticked");
    eq(await page.isChecked("#pick-listing-b"), false, "card 2 unticked");
    eq(await page.locator("#capGrid input[data-pick]:checked").count(), 1, "ticks");
    const lit = await page.$$eval("#matchMap .np-pin.is-on", (els) => els.map((e) => e.textContent.trim()));
    return eq(lit, ["3"], "the lit pin");
  });
  /* Plan 104 (R7-20): the worker refuses a pick of a company the account
     already has an offer waiting with or an introduction to, and an eleventh
     request in 24 hours. Each refusal has its own words, and the first two
     take the seeker back to the card. The stub is put back for the step
     that sends the request for good. */
  await step("a repeat pick and an eleventh request in a day are each refused in words, and nothing else changes (plan 104)", async () => {
    const sendsFor = world.api["POST /seeker-requests"];
    const refusedWith = async (answer, starts) => {
      world.api["POST /seeker-requests"] = () => answer;
      const before = apiCalls(world, "POST /seeker-requests").length;
      await page.click("#requestSubmit");
      await until(() => apiCalls(world, "POST /seeker-requests").length === before + 1, "the request");
      await page.waitForFunction((t) => (document.getElementById("requestErr").textContent || "").startsWith(t), starts);
      return (await page.textContent("#requestErr")).trim();
    };
    try {
      await page.click("#pickContinue");
      await page.waitForSelector("#step3:not([hidden]) #requestSubmit");
      eq(await refusedWith([409, { error: "already_introduced", listing_id: "listing-c", waiting: true, ref: "INTRO-0007" }], "You have already asked"),
        "You have already asked this company, and it has not answered yet. You will hear by email when it does. Pick another site, or search again.",
        "the words for an offer still waiting");
      eq(await page.evaluate(() => document.activeElement && document.activeElement.id), "pick-listing-c", "the focus");
      eq(await refusedWith([409, { error: "already_introduced", listing_id: "listing-c", waiting: false, ref: "INTRO-0007" }], "You already have"),
        "You already have an introduction with this company (INTRO-0007). Its details are in the introduction email we sent you. Pick another site, or search again.",
        "the words for an introduction already made");
      eq(await refusedWith([429, { error: "too_many_picks_today", limit: 10 }], "Your account has sent"),
        "Your account has sent 10 requests in the last 24 hours, which is the most allowed in a day. Try again tomorrow, or email hello@nexpoint.co.uk.",
        "the words for the daily limit");
      eq(await page.locator("#step3Body .success").count(), 0, "a success card after a refusal");
    } finally {
      world.api["POST /seeker-requests"] = sendsFor;
    }
  });
  await step("the request names the site picked and goes to it in one call, and the success card names it", async () => {
    await page.click("#pickContinue");
    await page.waitForSelector("#step3:not([hidden]) #requestSubmit");
    const summary = await page.textContent("#pickSummary");
    has(summary, "The site you picked: Site 3, Charlie Print, Bristol, United Kingdom.", "the summary names the site");
    has(summary, "Your request goes straight to this site. It sees your company's name with your request. Contact details are exchanged only once it accepts.", "the summary's hint tells the seeker its company's name is shown (plan 106, D12)");
    eq(await page.locator("#introTermsBlock").count(), 0, "no second terms block");
    has(await page.textContent("#requestSubmit"), "Send my request to Charlie Print", "the button names the site");
    await page.click("#requestSubmit");
    await page.waitForSelector("#step3Body .success");
    const body = apiCalls(world, "POST /seeker-requests")[0].body;
    eq([body.search_id, body.listing_id], [77, "listing-c"], "the request's search and listing");
    eq(typeof body.client_key, "string", "a client key rides with it");
    eq(apiCalls(world, "POST /seeker-requests/picks").length, 0, "the retired picks route is never called");
    const success = await page.textContent("#step3Body .success");
    has(success, "Sent. Your request has gone to Charlie Print, who have 14 days to answer. We tell you as soon as they do.", "the success card");
    for (const leak of ["listing-", "HP MJF"]) if (success.includes(leak)) throw new Error(`the success card shows ${leak}`);
    return has(await page.getAttribute("#step3Body .success a.btn", "href"), "/hub/account/", "the account button");
  });
  await step("nothing passing the hard filters: the pool is the closest fits, not the nearest, and the three best are still named", async () => {
    /* Plan 067, Q1: the fallback pool is every listing, flagged, ranked by the
       same weighted score; the page must not call it "the nearest". */
    world.api["POST /listings/search"] = () => [200, { ok: true, search_id: 78, no_match: true, terms_version: 12,
      matches: MATCHES.map((c) => ({ ...c, no_match_flag: true })),
      seeker_point: { lat: 53.8, lng: -1.55 }, region: "uk", region_unknown: false }];
    await page.click("#findSubmit");
    await page.waitForSelector("#stepTerms:not([hidden]) #searchTick");
    await page.check("#searchTick");
    await page.click("#searchAccept");
    await page.waitForSelector("#step2:not([hidden]) #capGrid .cap");
    const intro = await page.textContent("#matchIntro");
    has(intro, "Nothing fits your ask exactly. These are the closest fits we have, wherever they are; the three best are named.", "the intro");
    has(intro, "One more site on the map", "the intro still counts the fourth");
    if (intro.includes("nearest")) throw new Error("the intro still says nearest");
    const note = await page.textContent("#noMatch");
    has(note, "No exact match yet. These are the closest fits we have; pick one you would still like to meet, or tell the desk and we will route it by hand.", "the no-match note");
    if (note.includes("nearest")) throw new Error("the note still says nearest");
    const names = await page.$$eval("#capGrid .cap h3", (els) => els.map((e) => e.textContent.trim()));
    return eq(names, ["Acme Orthotics", "Bravo Labs", "Charlie Print"], "the three best of the pool are named");
  });
  await step("at phone width the map and the cards fit the screen", async () => {
    await page.setViewportSize({ width: 375, height: 740 });
    await page.waitForTimeout(150);
    const m = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, inner: window.innerWidth,
      map: Math.round(document.getElementById("matchMap").getBoundingClientRect().right) }));
    if (m.map > m.inner) throw new Error(`the map ends at ${m.map}px in a ${m.inner}px window`);
    /* Scrolled under the header: its pixels show the header, not the zoom buttons. */
    const stack = await page.evaluate(() => {
      const map = document.getElementById("matchMap");
      window.scrollTo(0, map.getBoundingClientRect().top + window.scrollY - 20);
      return { isolated: getComputedStyle(map).isolation, header: getComputedStyle(document.querySelector("header")).zIndex, mapTop: map.getBoundingClientRect().top };
    });
    eq([stack.isolated, stack.header], ["isolate", "50"], "the map keeps its layers to itself, below the header");
  });
  clean(world, errors, "the find map");
  await context.close();
}

/* The easier search (Will, 17 December 2026): three questions up front with
   the optional ones on show under "More detail", the place read from the account, the
   ask in a strip above the results with Edit and an order for the three
   cards, a close material named as close, and "Email me when one joins"
   when the worker says nobody fits the ask in full. */
async function walkFindEasier() {
  area = "Finding capacity: the shorter form, the strip, the order and the email";
  const world = newWorld({ user: USER, terms: TERMS_STATE({ seeker: HELD(TERMS_ID.seeker) }) });
  world.api["GET /terms/current"] = docTerms;
  const CLOSE = Object.assign({}, MATCHES[1], { materials_close: [{ material: "pa12_nylon12", close_to: "pa12_tough" }] });
  /* The worker's word on each card, as it sends it: nobody fits in full, or
     (first: true) the first card does. An older worker sends no word at all. */
  const cards = (first, types) => [MATCHES[0], CLOSE, MATCHES[2], MATCHES[3]].map((c, i) => {
    if (first === undefined) return c;
    const fits = first === true && i === 0;
    return Object.assign({}, c, { fits_in_full: fits, only_type: (types && types[i]) || null,
      materials_matched: fits ? ["pa12_tough"] : [] }, fits ? { materials: ["pa12_tough"] } : {});
  });
  const answer = ({ types, ...over }) => () => [200, Object.assign({ ok: true, search_id: 91, no_match: false, terms_version: 12,
    matches: cards(over.fits_in_full, types),
    seeker_point: { lat: 53.8, lng: -1.55 }, region: "uk", region_unknown: false }, over)];
  const short = (id) => page.$$eval(`#capGrid [data-card="${id}"] .cap__why li.cap__why-late`, (els) => els.map((li) => li.lastChild.textContent));
  const stamps = () => page.$$eval("#capGrid .cap", (els) => els.map((e) => {
    const b = e.querySelector(".badge-best, .badge-close"); return b ? b.textContent : ""; }));
  world.api["POST /listings/search"] = answer({ fits_in_full: false });
  world.api["POST /listings/search/alert"] = () => [200, { ok: true, already: false, email: USER.email, until: "2027-06-15" }];
  world.api["GET /listings/search/ask"] = (w, req) => (req.query.id === "91"
    ? [200, { ok: true, hub: "print", ask: { device_type: "soft", materials: ["tpu"], process: null, quantity: 40,
      cadence: "recurring", max_lead_time_days: 7, needed_by: null, town: "Bristol", country: "United Kingdom", services: [] } }]
    : [404, { error: "search_not_found" }]);
  const { context, page, errors } = await visit(world);
  const activeId = () => page.evaluate(() => document.activeElement && document.activeElement.id);
  const names = () => page.$$eval("#capGrid .cap h3", (els) => els.map((e) => e.textContent.trim()));
  const searches = () => apiCalls(world, "POST /listings/search");
  const search = async () => {
    const before = searches().length;
    await page.click("#findSubmit");
    await until(() => searches().length > before, "the search");
    await page.waitForSelector("#step2:not([hidden]) #capGrid .cap");
  };
  const snap = async (name) => {
    if (!SHOTS) return;
    await page.evaluate(() => document.fonts && document.fonts.ready);
    await page.screenshot({ path: join(SHOTS, `find-easier-${name}.png`), fullPage: true });
  };
  await page.goto(`${PRINT}/find.html`);
  await page.waitForSelector("body[data-np-open]");
  await page.waitForSelector("#findForm");

  await step("three numbered questions come first, and the optional ones follow on show, with no button to open them", async () => {
    eq(await page.$$eval("#findForm .find-n", (els) => els.map((e) => e.textContent)), ["1", "2", "3"], "the numbers");
    eq(await page.$$eval("#findForm .find-n", (els) => els.map((e) => e.parentElement.id)),
      ["fDeviceLabel", "fCadenceLabel", "fLeadModeLabel"], "what, how many, by when");
    eq(await page.$eval("#findMore", (m) => m.hidden), false, "the extra detail is not hidden (Will, 17 December 2026)");
    eq(await page.$eval("#findMore", (m) => ["fMaterial", "fProcess", "fBatch", "fBatchEvery", "fServices", "fNotes"].every((id) => !!m.querySelector("#" + id))),
      true, "material, process, batch, services and notes are the optional ones");
    for (const id of ["fMaterial", "fProcess", "fServices", "fNotes"]) eq(await page.isVisible("#" + id), true, `${id} on screen as the page opens`);
    eq(await page.locator("#findMoreToggle, .find-more-toggle").count(), 0, "no button opens or shuts them");
    eq((await page.textContent("#findMoreTitle")).trim(), "More detail", "the heading over them");
    eq(await page.getAttribute("#findMore", "aria-labelledby"), "findMoreTitle", "the group is named by its heading");
    has(await page.textContent(".find-more-bar .np-hint"), "Material, process, services and notes. All optional.", "what they are");
    eq(await page.$eval("#findMoreTitle", (t) => !!(t.compareDocumentPosition(document.getElementById("fLeadModeLabel")) & Node.DOCUMENT_POSITION_PRECEDING)),
      true, "they come after the three numbered questions");
    has(await page.textContent(".flow-step .hint"), "Three things: what you need made, how many, and by when. The rest is optional.", "the panel hint");
    await snap("1-form");
  });
  await step("the place comes from the account as one line, and Change brings the two boxes back", async () => {
    has(await page.textContent("#fPlaceLine"), "Distance measured from Leeds, United Kingdom", "the line");
    eq(await page.$$eval("#fTownField, #fCountryField", (els) => els.map((e) => e.hidden)), [true, true], "the two boxes are hidden");
    eq([await page.inputValue("#fTown"), await page.inputValue("#fCountry")], ["Leeds", "United Kingdom"], "and still filled in");
  });
  await step("a material is typed straight into the form, and the search carries it with the three answers", async () => {
    await page.fill("#fMaterial", "PA12 Tough"); await page.press("#fMaterial", "Enter");
    has(await page.textContent(".ta:has(#fMaterial) .ta-chips"), "PA12 Tough", "the chip");
    await page.click(deviceBox("rigid"));
    await page.fill("#fQuantity", "50");
    await page.fill("#fMaxLead", "7");
    await search();
    const body = searches().at(-1).body;
    eq([body.device_type, body.materials, body.quantity, body.max_lead_time_days, body.town, body.country],
      ["rigid", ["pa12_tough"], 50, 7, "Leeds", "United Kingdom"], "the search carries the material and the account's place");
  });
  await step("the strip above the results says the ask back, in the seeker's words", async () => {
    eq(await page.$$eval("#askStrip .ask-chip", (els) => els.map((e) => e.lastChild.textContent)),
      ["Rigid shell", "PA12 Tough", "50 pairs, one off", "Within 7 days", "Leeds, United Kingdom"], "the chips");
    eq(await page.$$eval("#askStrip .ask-strip__label", (els) => els.map((e) => e.textContent)), ["You asked for"], "the one label");
    eq(await page.locator("#askStrip button").count(), 1, "one button on the strip: Edit");
    await snap("2-results");
  });
  await step("a close material is named as close, on the site that makes it, and never as the material asked for", async () => {
    const line = await page.$eval('#capGrid [data-card="listing-b"] .cap__why li.cap__why-close', (li) => li.lastChild.textContent);
    eq(line, "Makes PA12, a close match for PA12 Tough", "the line");
    eq(await page.locator('#capGrid [data-card="listing-a"] .cap__why li.cap__why-close').count(), 0, "a site the worker sent no close material for");
    eq(await short("listing-a"), ["Does not list PA12 Tough"], "a site with neither the material nor a close one says so");
    eq(await short("listing-b"), [], "the close site is not also told it is missing");
    const all = await page.textContent("#capGrid");
    if (/Makes PA12 Tough/.test(all)) throw new Error("a card says it makes the material asked for");
  });
  // No "Show first" (Will, 17 December 2026): "I think best fit is all we
  // need". The three stand in the worker's order and nothing reorders them.
  await step("the three cards stand in the worker's order, best fit first, and nothing on the page reorders them", async () => {
    eq(await names(), ["Acme Orthotics", "Bravo Labs", "Charlie Print"], "best fit");
    await page.click('#capGrid [data-card="listing-b"] .cap__tick');
    eq(await page.locator("#step2 .sort-chip, #step2 [data-sort]").count(), 0, "no order buttons");
    if (/Show first|Nearest|Ships soonest/.test(await page.textContent("#step2"))) throw new Error("the results still offer another order");
    eq(await page.locator('#capGrid [data-card="listing-d"]').count(), 0, "the fourth site gets no card");
    eq(await page.locator("#capGrid .cap").count(), 3, "cards");
    return eq(searches().length, 1, "searches");
  });
  await step("Edit goes back to the form with everything still filled in, and the results stay", async () => {
    await page.click("#askEdit");
    eq(await activeId(), "fDevice-rigid", "the cursor lands on the first question");
    eq([await page.inputValue("#fQuantity"), await page.inputValue("#fMaxLead")], ["50", "7"], "the numbers");
    eq(await page.isChecked("#fDevice-rigid"), true, "the box");
    return eq(await page.locator("#capGrid .cap").count(), 3, "the cards are still there");
  });
  await step("nobody fits in full: Email me when one joins is one press, and says where the email will go", async () => {
    has(await page.textContent("#alertBox"), "None of these fits your request in full. We can email you when a site that does joins the 3D Print Hub.", "the offer");
    eq(await stamps(), ["Close fit", "Close fit", "Close fit"], "the stamps agree with the box: no card says Fits your request");
    eq((await page.textContent("#step2 h2")).trim(), "The closest sites", "and so does the heading");
    eq((await page.textContent("#alertAsk")).trim(), "Email me when one joins", "the button");
    await page.click("#alertAsk");
    await page.waitForSelector("#alertBox.is-done");
    eq(apiCalls(world, "POST /listings/search/alert").map((c) => c.body), [{ search_id: 91 }], "the one call, naming the search");
    const done = await page.textContent("#alertBox");
    has(done, "We are watching for one.", "the answer");
    has(done, `If a site that fits this request in full joins the 3D Print Hub before 15 June 2027, we will email ${USER.email}, once.`, "until when, the address the worker sent back, and that it is one email");
    has(done, "You can still pick one of these now.", "the cards are still good");
    eq(await page.locator("#alertAsk").count(), 0, "the button is gone");
    await snap("3-emailed");
  });
  await step("a site that fits in full, or a worker that says nothing either way, draws no box", async () => {
    world.api["POST /listings/search"] = answer({ fits_in_full: true });
    await search();
    eq(await page.isVisible("#alertBox"), false, "the box when one fits in full");
    eq(await stamps(), ["Fits your request", "Close fit", "Close fit"], "only the site that fits in full carries the green stamp");
    eq((await page.textContent("#step2 h2")).trim(), "The sites that fit", "the heading, with one that fits");
    eq(await page.$eval('#capGrid [data-card="listing-a"] .cap__why li.cap__why-ok', (li) => li.lastChild.textContent), "Makes PA12 Tough", "and its card says it makes the material");
    eq(await short("listing-a"), [], "nothing short on it");
    eq(await names(), ["Acme Orthotics", "Bravo Labs", "Charlie Print"], "a new search stands in the worker's order");
    world.api["POST /listings/search"] = answer({});
    await search();
    eq(await stamps(), ["Fits your request", "Fits your request", "Fits your request"], "an older worker's cards are stamped as they were");
    eq(await page.locator("#capGrid .cap__why li.cap__why-late").count(), 0, "and say nothing of what is missing: that is the newer worker's word");
    return eq(await page.isVisible("#alertBox"), false, "the box when the worker is an older one");
  });
  await step("both types asked for: a site making one says which, under its Close fit stamp", async () => {
    world.api["POST /listings/search"] = answer({ fits_in_full: true, types: [null, "rigid", "soft"] });
    await page.click(deviceBox("soft"));
    await search();
    eq(searches().at(-1).body.device_type, "both", "the ask");
    has((await short("listing-b")).join(" | "), "Makes rigid shells, not soft insoles", "the site making rigid only");
    has((await short("listing-c")).join(" | "), "Makes soft insoles, not rigid shells", "the site making soft only");
    eq(await short("listing-a"), [], "the site that fits in full has nothing short");
    eq(await stamps(), ["Fits your request", "Close fit", "Close fit"], "the stamps");
    await page.click(deviceBox("soft"));
  });
  await step("an email that cannot be set up says so in words and keeps the button", async () => {
    world.api["POST /listings/search"] = answer({ fits_in_full: false });
    world.api["POST /listings/search/alert"] = () => [503, { error: "alerts_not_ready" }];
    await search();
    await page.click("#alertAsk");
    await page.waitForSelector("#alertBox .alert-ask__err");
    has(await page.textContent("#alertBox .alert-ask__err"), "We could not set that up just now. Press the button again in a minute.", "the words");
    eq(await page.locator("#alertBox.is-done").count(), 0, "not shown as done");
    return eq((await page.textContent("#alertAsk")).trim(), "Email me when one joins", "the button is back");
  });
  await step("with nothing found at all, the offer stands by itself", async () => {
    world.api["POST /listings/search"] = answer({ fits_in_full: false, matches: [], no_match: true });
    const before = searches().length;
    await page.click("#findSubmit");
    await until(() => searches().length > before, "the search");
    await page.waitForSelector("#alertBox:not([hidden]) #alertAsk");
    const words = await page.textContent("#alertBox");
    has(words, "We can email you when a site that does joins the 3D Print Hub.", "the offer");
    if (words.includes("None of these")) throw new Error("the box speaks of cards that are not there");
    return eq(await page.locator("#askStrip .sort-chip").count(), 0, "no order buttons");
  });
  await step("at phone width the form, the strip and the box fit the screen", async () => {
    world.api["POST /listings/search"] = answer({ fits_in_full: false });
    await search();
    await page.setViewportSize({ width: 375, height: 740 });
    await page.waitForTimeout(150);
    const m = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, inner: window.innerWidth,
      right: ["askStrip", "alertBox", "findForm"].map((id) => Math.round(document.getElementById(id).getBoundingClientRect().right)) }));
    if (m.scroll > m.inner) throw new Error(`the page is ${m.scroll}px wide in a ${m.inner}px window`);
    for (const r of m.right) if (r > m.inner) throw new Error(`a piece ends at ${r}px in a ${m.inner}px window`);
    await snap("4-phone");
    await page.setViewportSize({ width: 1280, height: 900 });
  });
  await step("back from the email: ?again= fills the form from that search, says so, and runs it", async () => {
    world.api["POST /listings/search"] = answer({ fits_in_full: true });
    const before = searches().length;
    await page.goto(`${PRINT}/find.html?again=91`);
    await until(() => searches().length > before, "the search run again");
    await page.waitForSelector("#step2:not([hidden]) #capGrid .cap");
    eq(apiCalls(world, "GET /listings/search/ask").at(-1).query.id, "91", "the search asked for");
    eq([await page.isChecked("#fDevice-soft"), await page.isChecked("#fDevice-rigid")], [true, false], "the boxes");
    eq([await page.isChecked("#fCadence-recurring"), await page.inputValue("#fQuantity"), await page.inputValue("#fMaxLead")], [true, "40", "7"], "recurring, how many and the lead time");
    has(await page.textContent(".ta:has(#fMaterial) .ta-chips"), "TPU", "the material");
    eq(await page.isVisible("#fMaterial"), true, "the material box is on show");
    has(await page.textContent("#fPlaceLine"), "Distance measured from Bristol, United Kingdom", "the place it was searched from");
    has(await page.textContent("#findAgain"), "This is the request you asked us to watch. We are running it again now.", "the note");
    const body = searches().at(-1).body;
    eq([body.device_type, body.materials, body.quantity, body.cadence, body.max_lead_time_days, body.town, body.country],
      ["soft", ["tpu"], 40, "recurring", 7, "Bristol", "United Kingdom"], "the search posted");
    return eq(await page.$$eval("#askStrip .ask-chip", (els) => els.map((e) => e.lastChild.textContent)),
      ["Soft insole", "TPU", "40 pairs a month", "Within 7 days", "Bristol, United Kingdom"], "the strip");
  });
  await step("a search that is not this account's leaves the form as it was and runs nothing", async () => {
    const before = searches().length;
    await page.goto(`${PRINT}/find.html?again=92`);
    await page.waitForSelector("#findForm");
    await until(() => apiCalls(world, "GET /listings/search/ask").at(-1).query.id === "92", "the read");
    await page.waitForTimeout(300);
    eq(searches().length, before, "searches");
    eq(await page.isVisible("#findAgain"), false, "the note");
    eq(await page.inputValue("#fQuantity"), "", "the form is blank");
    return has(await page.textContent("#fPlaceLine"), "Distance measured from Leeds, United Kingdom", "the account's own place");
  });
  clean(world, errors, "the easier search");
  await context.close();
}

/* The picture boxes (plan 080): rigid or soft decides who can appear, on
   both hubs, and material and process are optional extras. A third box, Not
   sure, opens two short questions, and what the seeker uses today decides the
   type searched (both, with no answer); a recurring ask says how its batches
   arrive (the demo calls, December 2026). The vocabulary
   stub answers nothing, so this runs on vocab.js's seed. A box is clicked on
   its picture, as a person does: the radio itself is one invisible pixel. */
function deviceBox(type) { return `.device-card:has(#fDevice-${type})`; }
async function openFindForm(page, url) {
  await page.goto(url);
  await page.waitForSelector("body[data-np-open]");
  await page.waitForSelector("#findForm");
  await page.fill("#fQuantity", "200");
}
/* What the material field offers right now. The wait lets a blur's delayed
   close finish first, or it would shut the list this click opens. */
async function offered(page) {
  await page.waitForTimeout(150);
  await page.click("#fMaterial");
  await page.waitForSelector(".ta:has(#fMaterial) .ta-list:not([hidden])");
  const items = await page.$$eval(".ta:has(#fMaterial) .ta-list .ta-item", (els) => els.map((e) => e.textContent.trim()));
  await page.keyboard.press("Escape");
  return items;
}
/* Find, the tick, Accept: the body of the search that ran. */
async function searchAsked(page, world) {
  const before = apiCalls(world, "POST /listings/search").length;
  await page.click("#findSubmit");
  await page.waitForSelector("#stepTerms:not([hidden]) #searchTick");
  await page.check("#searchTick");
  await page.click("#searchAccept");
  await until(() => apiCalls(world, "POST /listings/search").length > before, "the search");
  await page.waitForSelector("#step2:not([hidden])");
  return apiCalls(world, "POST /listings/search").pop().body;
}

/* In the window from top to bottom, and clear of the sticky header. */
async function onScreen(page, selector, what) {
  await page.waitForTimeout(900); /* portal.css scrolls smoothly: measure where the page lands. */
  const m = await page.$eval(selector, (n) => {
    const r = n.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom, head: document.querySelector("header").getBoundingClientRect().bottom, high: window.innerHeight };
  });
  if (m.top < m.head || m.bottom > m.high) throw new Error(`${what} is off screen: ${Math.round(m.top)}px to ${Math.round(m.bottom)}px, header to ${Math.round(m.head)}px, window ${m.high}px`);
}

async function walkFindDevice() {
  area = "Finding capacity: rigid or soft in two picture boxes, and a guide for a seeker who is not sure";
  const world = newWorld({ user: USER });
  const { context, page, errors } = await visit(world);
  const activeId = () => page.evaluate(() => document.activeElement && document.activeElement.id);
  const litBoxes = () => page.$$eval("#fDevice .device-card.is-on input", (els) => els.map((e) => e.value));
  /* The guide (Will, 17 December 2026): "Not sure" opens a small window that
     asks a few questions one at a time and then ticks the box that fits. */
  const guideOpen = () => page.$eval("#npGuideOverlay", (o) => o.classList.contains("open"));
  const guideSaid = () => page.$$eval("#npGuideLog .np-guide__msg", (els) => els.map((e) => e.textContent));
  const guideOffers = () => page.$$eval("#npGuideFoot .np-guide__answer", (els) => els.map((e) => e.textContent));
  const guideAnswer = (value) => page.click(`#npGuideFoot [data-guide="answer"][data-value="${value}"]`);
  const guidePick = () => page.textContent("#npGuideResult .np-guide__pick");
  const openGuide = async () => {
    await page.click("#fDeviceGuide");
    await page.waitForSelector("#npGuideOverlay.open #npGuideFoot .np-guide__answer");
  };
  const useGuide = async () => {
    await page.click("#npGuideUse");
    await page.waitForSelector("#npGuideOverlay:not(.open)", { state: "attached" });
  };
  /* WALK_SHOTS: a picture of the form's panel as it stands, for reading by eye. */
  const snap = async (name) => {
    if (!SHOTS) return;
    await page.evaluate(() => document.fonts && document.fonts.ready);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: join(SHOTS, `find-${name}.png`), fullPage: true });
  };
  const LINES = [
    "A firm shell that supports the foot, like polypropylene or nylon. It can still flex a little.",
    "A cushioning insole that gives under the foot, like EVA or TPU.",
    "Answer a few quick questions and we work out which.",
  ];

  /* The landing card's words are Chris's own on both hubs: the 3D Print Hub's
     since 9 November 2026 (his Word document of that day, website commit
     f01f7a3), the Mill Hub's since 16 December 2026 (his Mill Hub document;
     until then they were plan 080's, with "cells"). Neither leads with the
     material, which is what plan 080 changed. */
  const CARD = {
    print: "Tell us what you need. We show you the sites that fit and introduce you. Feel free to explore.",
    mill: "Tell us what you need. We show you the sites that fit and introduce you. Feel free to explore.",
  };
  for (const [hub, key, origin, site] of [["3D Print Hub", "print", PRINT, "site"], ["Mill Hub", "mill", MILL, "cell"]]) {
    await openFindForm(page, `${origin}/find.html`);
    await step(`${hub}: the three boxes come first, nothing chosen, each with its picture, its name and a line of plain words`, async () => {
      await page.waitForFunction(() => [...document.querySelectorAll(".device-card img")].every((i) => i.complete));
      const boxes = await page.$$eval("#fDevice .device-card", (els) => els.map((c) => {
        const tick = c.querySelector('input[type="checkbox"]');
        return { value: tick ? tick.value : c.id, checked: tick ? tick.checked : null, tag: c.tagName,
          title: c.querySelector(".device-card__t").textContent, line: c.querySelector(".device-card__d").textContent, words: c.textContent,
          mark: c.querySelector(".guide-mark") ? c.querySelector(".guide-mark").textContent : "",
          pics: [...c.querySelectorAll("img")].map((i) => i.getAttribute("src")),
          widths: [...c.querySelectorAll("img")].map((i) => i.naturalWidth) };
      }));
      eq(boxes.map((b) => b.value), ["rigid", "soft", "fDeviceGuide"], "two tick boxes and the guide's box");
      eq(boxes.map((b) => [b.tag, b.checked]), [["LABEL", false], ["LABEL", false], ["BUTTON", null]], "nothing chosen to begin with, and the third is a button, not a tick");
      eq(boxes.map((b) => b.title), ["Rigid shell", "Soft insole", "Not sure"], "the names");
      eq(boxes.map((b) => b.line), LINES, "the line under each name");
      eq(boxes.map((b) => b.words), boxes.map((b) => b.mark + b.title + b.line), "no other words in a box");
      eq(boxes[0].pics, ["assets/img/insole-rigid-three-quarter.webp"], "the rigid picture");
      eq(boxes[1].pics, ["assets/img/insole-soft-full-foot.webp"], "the soft picture");
      eq([boxes[2].pics, boxes[2].mark], [[], "?"], "not sure shows a question mark, not the two insoles (Will, 17 December 2026)");
      for (const b of boxes) if (!b.widths.every((w) => w > 0)) throw new Error(`a ${b.value} picture did not load: ${b.widths}`);
      has(await page.textContent("#fDeviceLabel"), "What do you need made?", "the question");
      eq(await page.$eval("#findForm .form-grid .field", (f) => !!f.querySelector("#fDevice")), true, "the boxes are the first field");
      const hints = await page.$eval("#fDevice", (g) => [...g.closest(".field").querySelectorAll(".np-hint")].map((h) => h.textContent));
      eq(hints, ["Choose one or both. If you cannot say which, press Not sure and answer a few quick questions.",
        "Need something else, such as an AFO or a socket? Tell the desk and we will route it by hand."], "the two hints");
      eq(await page.$$eval("#fBatchField, #fBatchEveryField", (els) => els.map((e) => e.hidden)),
        [true, true], "the extra questions stay shut until they are needed");
      eq(await page.locator("#fFileField, #fTodayField, #fToday, #fFile").count(), 0, "none of the guide's questions is inside the form");
      eq(await page.$eval("#fGuideLine", (l) => l.hidden), true, "no line from the guide before it is used");
      await snap(`${key}-desktop-start`);
      eq(await page.getAttribute("#fDevice", "role"), "group", "the group's role");
      return eq(await page.getAttribute("#fDevice", "aria-labelledby"), "fDeviceLabel", "the group's name");
    });
    await step(`${hub}: a box's words keep their own case, not the label capitals`, async () => {
      /* textContent hides capitals, and portal.css capitalises any label in a .field. */
      const styles = await page.$$eval(".device-card__t, .device-card__d", (els) => els.map((e) => {
        const s = getComputedStyle(e); return [s.textTransform, s.letterSpacing];
      }));
      eq(styles.length, 6, "the name and the line in each of the three boxes");
      for (const s of styles) eq(s, ["none", "normal"], "the computed text-transform and letter-spacing");
    });
    await step(`${hub}: the material is optional, in the hub's own words`, async () => {
      has(await page.textContent('label[for="fMaterial"]'), "Material (optional)", "the label");
      has(await page.$eval("#fMaterial", (i) => i.closest(".field").querySelector(".np-hint").textContent),
        `Know the material you want? Name it and we put the ${site}s that make it first. If it is not on the list, type it in.`, "the hint");
      has(await page.getAttribute("#fNotes", "placeholder"), "Three-quarter or full foot, tolerances, finishing, the deadline behind the deadline", "the notes");
      has(await page.textContent(".flow-step .hint"),
        "Three things: what you need made, how many, and by when.", "the panel hint");
      has(await page.textContent("#findGateHint"), `Nothing goes to any ${site} until you pick one.`, "the promise by the button, said once");
      return has(await page.textContent("#step2 .hint"),
        "Ranked in order: the material you named, then how near it is, then whether it can ship in time. The three that fit best are named. Pick one.", "the results hint");
    });
    await step(`${hub}: the boxes are smaller than the two were: three in a row, no wider than 720 pixels in all`, async () => {
      const m = await page.evaluate(() => {
        const cards = [...document.querySelectorAll(".device-card")].map((c) => c.getBoundingClientRect());
        return { row: cards.every((c) => Math.round(c.top) === Math.round(cards[0].top)), wide: Math.round(document.getElementById("fDevice").getBoundingClientRect().width),
          card: Math.round(cards[0].width), same: cards.every((c) => Math.round(c.width) === Math.round(cards[0].width)) };
      });
      eq([m.row, m.same], [true, true], "three in one row, all one width");
      if (m.wide > 720 || m.card > 240) throw new Error(`the boxes are ${m.wide}px in all and ${m.card}px each`);
    });
    await step(`${hub}: at phone width rigid and soft stay side by side, not sure runs beneath them, and nothing runs off the screen`, async () => {
      await page.setViewportSize({ width: 375, height: 740 });
      await page.waitForTimeout(150);
      await snap(`${key}-phone-start`);
      const under = await page.evaluate(() => {
        const [a, b, c] = [...document.querySelectorAll(".device-card")].map((x) => x.getBoundingClientRect());
        return c.top >= a.bottom && Math.round(c.left) === Math.round(a.left) && Math.round(c.right) === Math.round(b.right);
      });
      eq(under, true, "not sure beneath the two, the full width");
      const m = await page.evaluate(() => {
        const [a, b] = [...document.querySelectorAll(".device-card")].map((c) => c.getBoundingClientRect());
        const small = [...document.querySelectorAll(".field input, .field select, .field textarea")]
          .filter((f) => f.type !== "checkbox" && parseFloat(getComputedStyle(f).fontSize) < 16).map((f) => f.id);
        return { scroll: document.documentElement.scrollWidth, inner: window.innerWidth, small, beside: Math.round(a.top) === Math.round(b.top) && b.left >= a.right };
      });
      await page.setViewportSize({ width: 1280, height: 900 });
      if (m.scroll > m.inner) throw new Error(`the page is ${m.scroll}px wide in a ${m.inner}px window`);
      /* Under 16px an iPhone zooms in on the tap and the page stays cut off. */
      eq(m.small, [], "fields too small for an iPhone not to zoom");
      return eq(m.beside, true, "the boxes side by side");
    });
    await step(`${hub}: Find with nothing chosen asks for it, with no terms gate and no search`, async () => {
      await page.click("#findSubmit");
      has(await page.textContent("#findErr"), "Choose what you need made.", "the message");
      eq(await page.locator("#stepTerms:not([hidden])").count(), 0, "the gate");
      eq(await activeId(), "fDevice-rigid", "the focus lands on the first box");
      await onScreen(page, "#findErr", "the message on a desktop");
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.setViewportSize({ width: 375, height: 740 });
      await page.click("#findSubmit");
      await onScreen(page, "#findErr", "the message on a phone");
      await onScreen(page, "#fDevice", "the boxes on a phone");
      await page.setViewportSize({ width: 1280, height: 900 });
      return eq(apiCalls(world, "POST /listings/search").filter((c) => c.body.hub === key).length, 0, "searches");
    });
    await step(`${hub}: a box and no material opens the gate, and the search goes on the type alone`, async () => {
      await page.click(deviceBox("soft"));
      eq(await litBoxes(), ["soft"], "the box lit");
      const body = await searchAsked(page, world);
      return eq([body.hub, body.device_type, body.material, body.materials], [key, "soft", null, []], "the search's hub, type, material and materials");
    });
    await step(`${hub}: no ${site} offers the type: a plain message and the route to the desk`, async () => {
      has(await page.textContent("#noMatch"), `No ${site}s on the ${hub} make this yet. Tell the desk what you need and we will route it by hand.`, "the message");
      return eq(await page.locator("#noMatchDesk").count(), 1, "the desk's button");
    });
    await step(`${hub}: the landing card says what the find form now asks`, async () => {
      await page.goto(`${origin}/`);
      const card = (await page.textContent('.hero-choice a[href="find.html"] p')).trim();
      eq(card, CARD[key], "the card");
      return eq(/\bmaterial\b/i.test(card), false, "the card leads with the material");
    });
  }

  await step("3D Print Hub: Rigid narrows the list, and TPU typed and entered is still TPU (Chris's exception)", async () => {
    await openFindForm(page, `${PRINT}/find.html`);
    eq(await offered(page), ["PA11", "PA12", "PA12 Tough", "TPU", "Polyprop", "Resin SLA", "PETG", "Carbon-Filled Nylon"], "the list before a box is chosen");
    await page.click(deviceBox("rigid"));
    eq(await offered(page), ["PA11", "PA12", "PA12 Tough", "Polyprop", "PETG", "Carbon-Filled Nylon"], "the rigid list");
    await page.fill("#fMaterial", "TPU"); await page.press("#fMaterial", "Enter");
    has(await page.textContent(".ta:has(#fMaterial) .ta-chips"), "TPU", "the chip");
    const body = await searchAsked(page, world);
    return eq([body.device_type, body.material, body.materials], ["rigid", "tpu", ["tpu"]], "the search");
  });
  await step("3D Print Hub: both boxes on is a search for both, and the list offers every material", async () => {
    await openFindForm(page, `${PRINT}/find.html`);
    await page.click(deviceBox("rigid"));
    await page.click(deviceBox("soft"));
    eq(await litBoxes(), ["rigid", "soft"], "both boxes lit");
    eq((await offered(page)).length, 8, "every material offered");
    const body = await searchAsked(page, world);
    return eq([body.device_type, body.material, body.materials], ["both", null, []], "the search");
  });
  await step("3D Print Hub: a box turned off again narrows the list back, and the search follows", async () => {
    await openFindForm(page, `${PRINT}/find.html`);
    await page.click(deviceBox("rigid"));
    await page.click(deviceBox("soft"));
    await page.click(deviceBox("rigid"));
    eq(await litBoxes(), ["soft"], "the box still lit");
    eq(await offered(page), ["TPU", "Resin SLA"], "the soft list");
    const body = await searchAsked(page, world);
    return eq(body.device_type, "soft", "the search");
  });
  await step("3D Print Hub: both boxes turned off again asks for a choice, and offers every material", async () => {
    await openFindForm(page, `${PRINT}/find.html`);
    await page.click(deviceBox("rigid"));
    await page.click(deviceBox("rigid"));
    eq(await litBoxes(), [], "no box lit");
    eq((await offered(page)).length, 8, "every material offered");
    await page.click("#findSubmit");
    return has(await page.textContent("#findErr"), "Choose what you need made.", "the message");
  });
  await step("3D Print Hub: TPU typed and left in the field, with no Enter, still counts", async () => {
    await openFindForm(page, `${PRINT}/find.html`);
    await page.click(deviceBox("rigid"));
    await page.fill("#fMaterial", "TPU");
    const body = await searchAsked(page, world);
    return eq([body.device_type, body.material, body.materials], ["rigid", "tpu", ["tpu"]], "the search");
  });
  await step("3D Print Hub: Soft and PA12 typed is the vocabulary's PA12, and a soft list offers the soft two", async () => {
    await openFindForm(page, `${PRINT}/find.html`);
    await page.click(deviceBox("soft"));
    eq(await offered(page), ["TPU", "Resin SLA"], "the soft list");
    await page.fill("#fMaterial", "PA12");
    const body = await searchAsked(page, world);
    return eq([body.device_type, body.materials], ["soft", ["pa12_nylon12"]], "the search");
  });
  await step("3D Print Hub: a seeker's own words stay as typed, a repeat counts once, and a chip survives a change of box", async () => {
    await openFindForm(page, `${PRINT}/find.html`);
    await page.click(deviceBox("soft"));
    await page.waitForTimeout(150);
    await page.click("#fMaterial");
    await page.click('.ta:has(#fMaterial) .ta-item:has-text("TPU")');
    await page.click(deviceBox("rigid"));
    has(await page.textContent(".ta:has(#fMaterial) .ta-chips"), "TPU", "the chip after the change of box");
    await page.fill("#fMaterial", "nylon 12 blend"); await page.press("#fMaterial", "Enter");
    await page.fill("#fMaterial", "tpu");
    const body = await searchAsked(page, world);
    return eq(body.materials, ["tpu", "nylon 12 blend"], "the materials");
  });
  for (const [hub, key, origin, verb] of [["3D Print Hub", "print", PRINT, "print"], ["Mill Hub", "mill", MILL, "mill"]]) {
    await step(`${hub}: Not sure opens the guide in a small window; left early it changes nothing and sends nothing`, async () => {
      await openFindForm(page, `${origin}/find.html`);
      await page.click(deviceBox("rigid"));
      await openGuide();
      eq(await litBoxes(), ["rigid"], "a box already ticked stays until the guide is used");
      eq([await page.getAttribute("#npGuideOverlay .modal", "role"), await page.getAttribute("#npGuideOverlay .modal", "aria-modal")], ["dialog", "true"], "a window of its own");
      has(await page.textContent("#npGuideTitle"), "Not sure which?", "its heading");
      eq(await page.textContent(".np-guide__head p"), "A few quick questions and we work it out. Your answers go in your request's notes.", "what it is, and where the answers go");
      eq(await guideSaid(), ["Guide: What do you use today?"], "the first question");
      eq(await guideOffers(), ["A hard device, like polypropylene or carbon", "A soft insole, like EVA or foam", "Both", "Nothing yet, or something else"], "its four answers");
      eq(await page.locator('#npGuideFoot [data-guide="back"]').count(), 0, "nothing to change yet");
      await page.keyboard.press("Escape");
      eq(await guideOpen(), false, "Escape shuts it");
      eq(await activeId(), "fDeviceGuide", "and the cursor is back on the box");
      eq(await litBoxes(), ["rigid"], "the form as it was");
      eq(await page.$eval("#fGuideLine", (l) => l.hidden), true, "no line from the guide");
      const body = await searchAsked(page, world);
      return eq([body.hub, body.device_type, body.notes_own], [key, "rigid", null], "the search is the seeker's own box, with no words of the guide's");
    });
    for (const [choice, label, type, lit, title, button, why, note, pics] of [
      ["hard", "A hard device, like polypropylene or carbon", "rigid", ["rigid"], "Rigid shell", "Use rigid shell", "You use a hard device today.",
        "Today we use a hard device, like polypropylene or carbon.", ["assets/img/insole-rigid-three-quarter.webp"]],
      ["soft", "A soft insole, like EVA or foam", "soft", ["soft"], "Soft insole", "Use soft insole", "You use a soft insole today.",
        "Today we use a soft insole, like EVA or foam.", ["assets/img/insole-soft-full-foot.webp"]],
      ["both", "Both", "both", ["rigid", "soft"], "Rigid shell and soft insole", "Use both", "You use both today.",
        "Today we use both hard and soft devices.", ["assets/img/insole-rigid-three-quarter.webp", "assets/img/insole-soft-full-foot.webp"]],
    ]) {
      await step(`${hub}: the guide and "${choice}" today: it says what fits and why, ticks it on one press, and the search carries the seeker's own words`, async () => {
        await openFindForm(page, `${origin}/find.html`);
        await openGuide();
        await guideAnswer(choice);
        eq(await guideSaid(), ["Guide: What do you use today?", `You: ${label}`, `Guide: Do you have a file ready to ${verb}?`],
          "the conversation so far: what they use today settles the type, and the file question is in the hub's own verb");
        eq(await guideOffers(), ["Yes, I have a file", "No, I need design help", "Not yet"], "its three answers");
        eq((await page.textContent('#npGuideFoot [data-guide="back"]')).trim(), "Change my last answer", "a way back");
        await guideAnswer("have_file");
        await page.waitForSelector("#npGuideResult");
        eq([await page.textContent("#npGuideResult .np-guide__label"), await guidePick()], ["We recommend", title],
          "the card's label and what it names (Will, 17 December 2026: \"We recommend\")");
        /* Will, 17 December 2026: everything in the card centred, the button
           centred, and the two links beneath it. */
        const lay = await page.evaluate(() => {
          const box = (s) => document.querySelector(s).getBoundingClientRect();
          const mid = (b) => b.left + b.width / 2;
          const card = box("#npGuideResult"), foot = box("#npGuideFoot"), use = box("#npGuideUse");
          const again = box('#npGuideFoot [data-guide="again"]'), back = box('#npGuideFoot [data-guide="back"]');
          const off = (b, of) => Math.abs(Math.round(mid(b) - mid(of)));
          return { align: getComputedStyle(document.querySelector("#npGuideResult")).textAlign,
            card: ["#npGuideResult .np-guide__pics", "#npGuideResult .np-guide__label", "#npGuideResult .np-guide__pick", "#npGuideResult .np-guide__why"]
              .map((s) => off(box(s), card)),
            use: off(use, foot), under: again.top >= use.bottom && back.top >= use.bottom,
            links: off({ left: again.left, width: back.right - again.left }, foot), order: again.left < back.left,
            quiet: ["again", "back"].map((k) => {
              const c = getComputedStyle(document.querySelector(`#npGuideFoot [data-guide="${k}"]`));
              return [c.textDecorationLine, c.borderTopStyle, c.borderTopWidth, c.color !== getComputedStyle(document.getElementById("npGuideUse")).backgroundColor];
            }) };
        });
        eq(lay.align, "center", "the card's words centred");
        if (lay.card.some((d) => d > 1)) throw new Error(`the card's picture, label, name and reason sit ${lay.card.join(", ")}px off its middle`);
        if (lay.use > 1 || lay.links > 1) throw new Error(`the button is ${lay.use}px and the two links ${lay.links}px off the middle of the window`);
        eq([lay.under, lay.order], [true, true], "Start again and Change my last answer sit beneath the button, in that order");
        eq(lay.quiet, [["none", "solid", "1px", true], ["none", "solid", "1px", true]],
          "each of the two is a box of its own, not underlined, and quieter than the button (Will, 17 December 2026)");
        eq(await page.textContent("#npGuideResult .np-guide__why"), why, "and why, in the seeker's own answer");
        eq(await page.$$eval("#npGuideResult img", (els) => els.map((i) => i.getAttribute("src"))), pics, "its picture");
        eq(await page.locator("#npGuideResult .np-guide__extra").count(), 0, "no design help unless it was asked for");
        eq((await page.textContent("#npGuideUse")).trim(), button, "the button, by name");
        eq(await litBoxes(), [], "nothing is ticked until the button is pressed");
        if (choice === "hard") {
          await snap(`${key}-desktop-guide-result`);
          /* On a phone the window fits the screen: nothing in it runs past the edge. */
          await page.setViewportSize({ width: 375, height: 740 });
          await page.waitForTimeout(150);
          await snap(`${key}-phone-guide-result`);
          const wide = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, inner: window.innerWidth,
            out: [...document.querySelectorAll("#npGuideOverlay .modal, #npGuideOverlay .modal *")].filter((c) => c.getBoundingClientRect().right > window.innerWidth).length }));
          await page.setViewportSize({ width: 1280, height: 900 });
          if (wide.scroll > wide.inner || wide.out) throw new Error(`on a phone the page is ${wide.scroll}px wide in a ${wide.inner}px window, ${wide.out} parts of the guide past the edge`);
        }
        await useGuide();
        eq(await litBoxes(), lit, "the box ticked for them");
        eq(await page.$eval("#fGuideLine", (l) => l.hidden), false, "a line under the boxes");
        has(await page.textContent("#fGuideLine"), `Chosen with the guide: ${title.toLowerCase()}. ${why}`, "which says what was chosen and why");
        const body = await searchAsked(page, world);
        eq([body.device_type, body.services], [type, []], "the type searched, and no service asked for");
        return eq(body.notes_own, `We were not sure whether we needed a rigid shell or a soft insole. ${note} We have a file ready to ${verb}.`, "what the site is shown");
      });
    }
    await step(`${hub}: somebody new to this is asked what it is for, and "No, I need design help" asks for Design/CAD`, async () => {
      await openFindForm(page, `${origin}/find.html`);
      await openGuide();
      await guideAnswer("other");
      eq(await guideSaid(), ["Guide: What do you use today?", "You: Nothing yet, or something else", "Guide: What should the device mainly do?"],
        "the second question, asked only when the first settles nothing");
      eq(await guideOffers(), ["Support the foot and control how it moves", "Cushion the foot and take pressure off", "Both, it depends on the case", "I cannot say yet"], "its four answers");
      await guideAnswer("cannot_say");
      await guideAnswer("need_design");
      await page.waitForSelector("#npGuideResult");
      eq(await guidePick(), "Rigid shell and soft insole", "both, when they cannot say");
      eq(await page.textContent("#npGuideResult .np-guide__why"), `You cannot say yet, so we search for both. You can ask the ${key === "mill" ? "cell" : "site"} you pick.`,
        "and why, promising nothing on the site's behalf");
      eq((await page.textContent("#npGuideUse")).trim(), "Use both", "the button ticks; it does not search");
      has(await page.textContent("#npGuideResult .np-guide__extra"), "Design help goes on your request too.", "the design help, said before it is added");
      eq(await page.isChecked("#service-design_cad"), false, "the chip is not lit until the button is pressed");
      await useGuide();
      eq(await litBoxes(), ["rigid", "soft"], "both boxes ticked");
      eq(await page.isChecked("#service-design_cad"), true, "the Design/CAD chip lit");
      eq(await page.$eval("#service-design_cad", (b) => b.closest(".pick").classList.contains("is-on")), true, "and shown lit");
      await page.fill("#fNotes", "Full foot, size 4 to 12");
      await snap(`${key}-desktop-guide-used`);
      const body = await searchAsked(page, world);
      eq([body.device_type, body.services], ["both", ["design_cad"]], "the type and the services");
      eq(body.notes_own, "We were not sure whether we needed a rigid shell or a soft insole. Today we use something else, or this is new to us. We cannot say yet which we need. We need design help.\n\nFull foot, size 4 to 12", "what the site is shown");
      return has(body.notes, "\n\nFull foot, size 4 to 12\n\nVolume: 200 pairs, one off.", "the desk's copy ends as it always did");
    });
    await step(`${hub}: Change my last answer and Start again work, and each purpose leads where it says`, async () => {
      await openFindForm(page, `${origin}/find.html`);
      await openGuide();
      await guideAnswer("other");
      await guideAnswer("support");
      await page.click('#npGuideFoot [data-guide="back"]');
      eq((await guideSaid()).slice(-1), ["Guide: What should the device mainly do?"], "back at the question just answered");
      await guideAnswer("cushion");
      await guideAnswer("not_yet");
      eq(await guidePick(), "Soft insole", "cushioning is a soft insole");
      await page.click('#npGuideFoot [data-guide="again"]');
      eq(await guideSaid(), ["Guide: What do you use today?"], "Start again is the first question, nothing answered");
      await guideAnswer("other");
      await guideAnswer("depends");
      await guideAnswer("not_yet");
      eq(await guidePick(), "Rigid shell and soft insole", "depends on the case is both");
      eq(await page.textContent("#npGuideResult .np-guide__why"), "You said it depends on the case.", "said back, not told what they need");
      await page.click('#npGuideFoot [data-guide="back"]');
      await page.click('#npGuideFoot [data-guide="back"]');
      await guideAnswer("support");
      await guideAnswer("not_yet");
      eq(await guidePick(), "Rigid shell", "support is a rigid shell");
      await useGuide();
      const body = await searchAsked(page, world);
      return eq([body.device_type, body.services, body.notes_own], ["rigid", [],
        "We were not sure whether we needed a rigid shell or a soft insole. Today we use something else, or this is new to us. We want it mainly to support the foot and control how it moves."],
      "the answers that stood at the end are the ones sent, and Not yet adds no sentence");
    });
    await step(`${hub}: a box changed by hand after the guide is the seeker's own choice, and a chip ticked by hand stays`, async () => {
      await openFindForm(page, `${origin}/find.html`);
      await openGuide();
      await guideAnswer("hard");
      await guideAnswer("need_design");
      await useGuide();
      eq([await litBoxes(), await page.isChecked("#service-design_cad")], [["rigid"], true], "rigid ticked and the chip lit by the guide");
      await page.click(deviceBox("soft"));
      eq(await litBoxes(), ["rigid", "soft"], "soft added by hand");
      eq(await page.$eval("#fGuideLine", (l) => l.hidden), true, "the guide's line stands down");
      eq(await page.isChecked("#service-design_cad"), false, "and the chip it lit is put back");
      await page.click(".pick:has(#service-design_cad)");
      await openGuide();
      await guideAnswer("soft");
      await guideAnswer("have_file");
      await useGuide();
      eq(await litBoxes(), ["soft"], "the guide's new answer replaces the boxes");
      eq(await page.isChecked("#service-design_cad"), true, "a chip ticked by hand stays");
      await page.click(deviceBox("soft"));
      await page.click(deviceBox("rigid"));
      const body = await searchAsked(page, world);
      return eq([body.device_type, body.notes_own, body.notes], ["rigid", null, "Volume: 200 pairs, one off."], "nothing of the guide's is sent once the choice is the seeker's own");
    });
    await step(`${hub}: a recurring ask says how its batches arrive, and the lead time is per batch`, async () => {
      await openFindForm(page, `${origin}/find.html`);
      await page.click(deviceBox("rigid"));
      has(await page.textContent("#fMaxLeadLabel"), "Lead time (days)", "the lead time's label for a one off");
      await page.click(".pick:has(#fCadence-recurring)");
      eq(await page.$$eval("#fBatchField, #fBatchEveryField", (els) => els.map((e) => e.hidden)), [false, false], "the batch fields open");
      has(await page.textContent("#fMaxLeadLabel"), "Lead time per batch (days)", "the lead time's label");
      await page.click(".pick:has(#fLeadMode-needed_by)");
      has(await page.textContent("#fNeededByLabel"), "First batch needed by", "the date's label");
      await page.click(".pick:has(#fLeadMode-max_lead)");
      await page.fill("#fBatch", "50");
      await page.selectOption("#fBatchEvery", "weekly");
      await page.fill("#fMaxLead", "7");
      await snap(`${key}-desktop-recurring`);
      const body = await searchAsked(page, world);
      eq([body.cadence, body.quantity, body.max_lead_time_days], ["recurring", 200, 7], "the search's cadence, volume and lead time");
      eq(body.notes_own, "We order in batches of about 50 pairs, every week.", "what the site is shown");
      return eq(body.notes, "We order in batches of about 50 pairs, every week.\n\nVolume: 200 pairs per month, recurring.", "what the desk reads");
    });
    await step(`${hub}: a batch alone, how often alone, a bad batch, and a batch left behind on a one off`, async () => {
      await openFindForm(page, `${origin}/find.html`);
      await page.click(deviceBox("rigid"));
      await page.click(".pick:has(#fCadence-recurring)");
      await page.fill("#fBatch", "1");
      let body = await searchAsked(page, world);
      eq(body.notes_own, "We order in batches of about 1 pair.", "a batch alone, of one");
      await openFindForm(page, `${origin}/find.html`);
      await page.click(deviceBox("rigid"));
      await page.click(".pick:has(#fCadence-recurring)");
      await page.selectOption("#fBatchEvery", "daily");
      body = await searchAsked(page, world);
      eq(body.notes_own, "We order every day.", "how often alone");
      await openFindForm(page, `${origin}/find.html`);
      await page.click(deviceBox("rigid"));
      await page.click(".pick:has(#fCadence-recurring)");
      await page.fill("#fBatch", "0");
      await page.click("#findSubmit");
      has(await page.textContent("#findErr"), "Give the batch size as a whole number.", "the message for a bad batch");
      eq(await activeId(), "fBatch", "the focus lands on the batch");
      await page.fill("#fBatch", "25");
      await page.click(".pick:has(#fCadence-one_off)");
      eq(await page.$$eval("#fBatchField, #fBatchEveryField", (els) => els.map((e) => e.hidden)), [true, true], "the batch fields shut");
      body = await searchAsked(page, world);
      return eq([body.cadence, body.notes_own, body.notes], ["one_off", null, "Volume: 200 pairs, one off."], "a hidden batch is not sent");
    });
    await step(`${hub}: something that is not an insole goes to the desk, and nothing is searched`, async () => {
      await openFindForm(page, `${origin}/find.html`);
      const before = apiCalls(world, "POST /listings/search").length;
      await page.click("#fDeviceOther");
      await page.waitForSelector("[data-np-send]", { state: "visible" });
      has(await page.textContent('label[for="gNotes"]'), "What do you need made?", "the desk form asks for the device");
      has(await page.textContent("[data-np-send]"), "Tell the desk what you need", "the button");
      return eq(apiCalls(world, "POST /listings/search").length, before, "searches");
    });
  }

  await step("3D Print Hub: the material list follows what the guide chose, as it follows a box", async () => {
    await openFindForm(page, `${PRINT}/find.html`);
    eq((await offered(page)).length, 8, "every material before anything is chosen");
    for (const [choice, list] of [["hard", ["PA11", "PA12", "PA12 Tough", "Polyprop", "PETG", "Carbon-Filled Nylon"]], ["soft", ["TPU", "Resin SLA"]]]) {
      await openGuide();
      await guideAnswer(choice);
      await guideAnswer("not_yet");
      await useGuide();
      eq(await offered(page), list, `the list after "${choice}"`);
    }
    await openGuide();
    await guideAnswer("both");
    await guideAnswer("not_yet");
    await useGuide();
    return eq((await offered(page)).length, 8, "every material for both");
  });
  await step("3D Print Hub: Tab reaches each box, the space bar turns a tick box on and off, and the guide works from the keyboard alone", async () => {
    await openFindForm(page, `${PRINT}/find.html`);
    await page.evaluate(() => { const f = document.getElementById("findForm"); f.tabIndex = -1; f.focus(); });
    await page.keyboard.press("Tab");
    eq(await activeId(), "fDevice-rigid", "Tab lands on the first box");
    eq(await litBoxes(), [], "Tab alone chooses nothing");
    await page.keyboard.press("Space");
    eq(await litBoxes(), ["rigid"], "the first box lit");
    await page.keyboard.press("Tab");
    eq(await activeId(), "fDevice-soft", "Tab moves to the second box");
    await page.keyboard.press("Space");
    eq(await litBoxes(), ["rigid", "soft"], "both boxes lit");
    await page.keyboard.press("Space");
    eq(await litBoxes(), ["rigid"], "the second box off again");
    await page.keyboard.press("Tab");
    eq(await activeId(), "fDeviceGuide", "Tab moves to the third box");
    await page.keyboard.press("Enter");
    await page.waitForSelector("#npGuideOverlay.open");
    eq(await page.evaluate(() => document.activeElement.textContent), "A hard device, like polypropylene or carbon", "the guide opens with the cursor on its first answer");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    eq(await page.evaluate(() => document.activeElement.textContent), "Yes, I have a file", "an answer moves the cursor to the next question's first answer");
    await page.keyboard.press("Enter");
    eq(await page.evaluate(() => document.activeElement.id), "npGuideUse", "and at the end to the button");
    await page.keyboard.press("Enter");
    await page.waitForSelector("#npGuideOverlay:not(.open)", { state: "attached" });
    eq(await activeId(), "fDeviceGuide", "the cursor comes back to the box");
    return eq(await litBoxes(), ["soft"], "soft ticked by the guide, and the first box off");
  });
  await step("Mill Hub: the four corrected materials, Soft offers EVA and PU, and no list offers a metal", async () => {
    await openFindForm(page, `${MILL}/find.html`);
    eq(await offered(page), ["EVA", "PU", "PP", "Carbon fibre"], "the list before a box is chosen");
    await page.click(deviceBox("soft"));
    eq(await offered(page), ["EVA", "PU"], "the soft list");
    await page.click(deviceBox("soft"));
    await page.click(deviceBox("rigid"));
    eq(await offered(page), ["PP", "Carbon fibre"], "the rigid list");
    for (const metal of ["aluminium", "titanium", "stainless"]) {
      await page.fill("#fMaterial", metal);
      const items = await page.$$eval(".ta:has(#fMaterial) .ta-list .ta-item:not(:has(.ta-item__free))", (els) => els.map((e) => e.textContent.trim()));
      eq(items, [], `what the list offers for ${metal}`);
    }
    await page.fill("#fMaterial", "pp");
    const body = await searchAsked(page, world);
    return eq([body.hub, body.device_type, body.material], ["mill", "rigid", "pp_sheet"], "PP typed is the Mill Hub's term");
  });
  clean(world, errors, "the two boxes");
  await context.close();
}

/* The host's "where you ship" picker (plan 055, decision 17): the world map
   above the region chips on both offer pages, a click on a region ticking
   its chip, the chips still the truth, Worldwide and Own country only as
   pills on the card and nowhere else. The vocabulary stub answers nothing,
   so this also proves the picker on the seed regions. */
async function walkOfferMap() {
  area = "Offering capacity: where you ship";
  for (const [hub, url] of [["3D Print Hub", `${PRINT}/offer.html`], ["Mill Hub", `${MILL}/offer.html`]]) {
    const world = newWorld({ user: USER });
    const { context, page, errors } = await visit(world);
    await page.goto(url);
    await page.waitForSelector("body[data-np-open]");
    await page.waitForSelector("#listingForm");
    const region = (term) => `#shipsTo input[data-region="${term}"]`;
    const lit = (term) => page.$eval(region(term), (b) => b.closest(".pick").classList.contains("is-on"));
    const onMap = (term) => page.$eval(`#shipsToMap g[data-region="${term}"]`, (g) => g.hasAttribute("data-on"));

    await step(`${hub}: the picker card sits above the chips, with its two pills and no second button`, async () => {
      await page.waitForSelector('#shipsToMap svg[data-mode="pick"]');
      const order = await page.evaluate(() => {
        const map = document.getElementById("shipsToMap"), chips = document.getElementById("shipsTo");
        return map.parentElement === chips.parentElement && !!(map.compareDocumentPosition(chips) & Node.DOCUMENT_POSITION_FOLLOWING);
      });
      eq(order, true, "the card comes first in the section");
      eq(await page.locator("#shipsTo input[data-region]").count(), 12, "the region chips (North America in three since 0117)");
      eq(await page.$$eval("#shipsToMap .wm-pill", (els) => els.map((e) => e.textContent.trim())), ["Worldwide", "Own country only"], "the pills");
      eq(await page.locator("#shipsToOwn").count(), 0, "the old Own country only button");
      return eq(await page.locator("#shipsTo input[data-region]:checked").count(), 0, "nothing ticked yet");
    });
    await step(`${hub}: a click on Europe ticks its chip, a second click unticks it`, async () => {
      await page.dispatchEvent('#shipsToMap g[data-region="europe"] path.wm-hit', "click");
      eq(await page.isChecked(region("europe")), true, "the Europe chip");
      eq(await lit("europe"), true, "the chip lights");
      eq(await onMap("europe"), true, "the region lights");
      await page.dispatchEvent('#shipsToMap g[data-region="europe"] path.wm-hit', "click");
      eq(await page.isChecked(region("europe")), false, "the Europe chip after the second click");
      eq(await lit("europe"), false, "the chip goes out");
      return eq(await onMap("europe"), false, "the region goes out");
    });
    await step(`${hub}: a chip ticked by hand lights its region, and Worldwide ticks everything`, async () => {
      await page.click(`${region("asia")} + span`);
      eq(await page.isChecked(region("asia")), true, "the Asia chip");
      eq(await onMap("asia"), true, "Asia on the map");
      await page.click('#shipsToMap .wm-pill:has-text("Worldwide")');
      eq(await page.locator("#shipsTo input[data-region]:checked").count(), 12, "every chip ticked");
      eq(await page.$eval('#shipsToMap .wm-pill:has-text("Worldwide")', (e) => e.classList.contains("is-on")), true, "the pill lit");
      await page.click(`${region("africa")} + span`);
      eq(await page.isChecked(region("africa")), false, "Africa unticked");
      eq(await page.isChecked(region("worldwide")), false, "Worldwide unticked with it");
      return eq(await page.$eval('#shipsToMap .wm-pill:has-text("Worldwide")', (e) => e.classList.contains("is-on")), false, "the pill goes out");
    });
    await step(`${hub}: Own country only leaves the account's own region ticked`, async () => {
      await page.click('#shipsToMap .wm-pill:has-text("Own country only")');
      const on = await page.$$eval("#shipsTo input[data-region]:checked", (els) => els.map((e) => e.getAttribute("data-region")));
      eq(on, ["uk"], "the chips ticked for United Kingdom");
      eq(await onMap("uk"), true, "the UK lit on the map");
      return eq(await onMap("europe"), false, "Europe not lit");
    });
    clean(world, errors, `${hub}: the ship picker`);
    await context.close();
  }
}

/* Canada and the USA apart, and the state or province (GOS Labs, 10 December
   2026): North America was one choice, so a lab could not ship within Canada
   alone, and London could be in any of many places. The map now has Canada,
   the USA, and Mexico and Central America as three regions, and the form asks
   for the province or state in Canada and the USA, and sends it. */
async function walkOfferPlace() {
  area = "Offering capacity: Canada, the USA and the state or province";
  const MINE_NONE = { ok: true, listing: null, live: null, pending: null, status: "none", host_terms_accepted_version_id: null,
    membership: { billed: false, period: null, rate: null }, pending_changes: [] };
  const world = newWorld({ user: USER });
  world.api["GET /listings/mine"] = () => [200, MINE_NONE];
  world.api["POST /listings"] = () => [200, { ok: true, listing_id: "listing-1", revision_id: 1, revision_no: 1, status: "pending", geocoded: true }];
  const { context, page, errors } = await visit(world);
  await page.goto(`${PRINT}/offer.html`);
  await page.waitForSelector("body[data-np-open]");
  await page.waitForSelector("#listingForm");
  const country = async (words) => { await page.fill("#siteCountry", words); await page.press("#siteCountry", "Enter"); };
  const shown = () => page.$eval("#siteStateField", (e) => !e.hidden);
  const region = (term) => `#shipsTo input[data-region="${term}"]`;
  const posted = () => apiCalls(world, "POST /listings");

  await step("the map has Canada, the USA, and Mexico and Central America, and North America is gone", async () => {
    await page.waitForSelector('#shipsToMap svg[data-mode="pick"]');
    for (const term of ["canada", "usa", "mexico_central_america"]) {
      eq(await page.locator(`#shipsToMap g[data-region="${term}"] path.wm-hit`).count(), 1, `the ${term} hit area`);
      eq(await page.locator(region(term)).count(), 1, `the ${term} chip`);
    }
    eq(await page.locator('#shipsToMap g[data-region="north_america"]').count(), 0, "a North America region");
    return eq(await page.locator(region("north_america")).count(), 0, "a North America chip");
  });
  await step("a click on Canada ticks Canada alone, and the USA is a choice of its own", async () => {
    await page.dispatchEvent('#shipsToMap g[data-region="canada"] path.wm-hit', "click");
    eq(await page.isChecked(region("canada")), true, "the Canada chip");
    eq(await page.isChecked(region("usa")), false, "the USA chip");
    if (SHOTS) await (await page.$("#shipsToMap")).screenshot({ path: join(SHOTS, "offer-ship-map-canada.png") });
    await page.dispatchEvent('#shipsToMap g[data-region="usa"] path.wm-hit', "click");
    return eq(await page.isChecked(region("usa")), true, "the USA chip after its own click");
  });
  await step("no state box for the United Kingdom", async () => {
    await country("United Kingdom");
    return eq(await shown(), false, "the box shown");
  });
  await step("Canada asks for the province or territory, from a list of thirteen", async () => {
    await country("Canada");
    eq(await shown(), true, "the box shown");
    eq((await page.textContent("#siteStateLabel")).trim(), "Province or territory", "the label");
    eq(await page.locator("#siteState option").count(), 14, "Choose one and the thirteen");
    return eq(await page.locator('#siteState option:has-text("Ontario")').count(), 1, "Ontario on the list");
  });
  await step("the United States asks for the state instead", async () => {
    await page.fill("#siteCountry", "");
    await country("United States");
    eq((await page.textContent("#siteStateLabel")).trim(), "State", "the label");
    return eq(await page.locator("#siteState option").count(), 52, "Choose one, the fifty and DC");
  });
  await step("sending from Canada with no province says so and posts nothing", async () => {
    await page.fill("#siteCountry", "");
    await country("Canada");
    await page.fill("#siteTown", "London");
    await page.fill("#m-1-machine", "Formlabs Fuse 1+"); await page.press("#m-1-machine", "Enter");
    await page.fill("#m-1-materials", "PA12"); await page.press("#m-1-materials", "Enter");
    await page.fill("#m-1-lead", "5");
    await page.fill("#m-1-capacity", "400");
    await page.waitForSelector("#hostTick");
    await page.check("#hostTick");
    await page.click('#hostMembership input[value="monthly"] + span');
    await page.click("#listingSubmit");
    await page.waitForSelector("#listingErr:not([style*='display: none'])");
    has(await page.textContent("#listingErr"), "Which province or territory is the site in?", "the error line");
    return eq(posted().length, 0, "posts");
  });
  await step("with Ontario chosen, the listing goes with it, and ships to Canada and the USA", async () => {
    await page.selectOption("#siteState", "Ontario");
    /* WALK_SHOTS: the place and the map as a lab sees them, for reading by eye. */
    if (SHOTS) {
      const place = await page.$("#siteStateField");
      await place.evaluate((e) => e.closest(".lsec").scrollIntoView());
      await (await place.evaluateHandle((e) => e.closest(".lsec"))).asElement().screenshot({ path: join(SHOTS, "offer-place.png") });
      await (await page.$("#shipsToMap")).screenshot({ path: join(SHOTS, "offer-ship-map.png") });
    }
    await page.click("#listingSubmit");
    await until(() => posted().length > 0, "the POST");
    const body = posted()[0].body;
    eq([body.address.town, body.address.state, body.address.country], ["London", "Ontario", "Canada"], "the place sent");
    return eq([...body.ships_to].sort(), ["canada", "usa"], "the regions sent");
  });
  clean(world, errors, "Canada, the USA and the state");
  await context.close();
}

/* The printer boxes (GOS Labs, 10 December 2026): Jeff did not see that a box
   was for one printer and the next went in a box of its own, his Formlabs
   Fuse 1+ showed FDM/FFF, and the quality box gave no example. Each box is
   now numbered under a line saying how the boxes work, the process follows
   the printer until the lab sets it, and the quality box has an example. */
async function walkOfferPrinters() {
  area = "Offering capacity: one box for each printer";
  const world = newWorld({ user: USER });
  const { context, page, errors } = await visit(world);
  await page.goto(`${PRINT}/offer.html`);
  await page.waitForSelector("body[data-np-open]");
  await page.waitForSelector("#listingForm");
  const title = (n) => page.$eval(`[data-mrow="${n}"] .mrow__n`, (e) => e.textContent.replace(/\s+/g, " ").trim());
  const pick = async (id, words) => { await page.fill(id, words); await page.press(id, "Enter"); };

  await step("the first box is Printer 1, under a line on how the boxes work, with a plain Add another printer", async () => {
    eq(await title(1), "Printer 1", "the first box's title");
    const hint = await page.textContent("#listingForm .lform-rows-hint");
    eq(/One box for each kind of printer/.test(hint) && /Add another printer/.test(hint), true, "the line above the boxes");
    eq(await page.textContent('label[for="m-1-machine"]'), "Make and model", "the name field's label");
    return eq((await page.textContent("#addMachineRow")).replace("add_circle", "").trim(), "Add another printer", "the button");
  });
  await step("a Formlabs Fuse 1+ fills in SLS, and a Prusa XL in its place changes it to FDM/FFF", async () => {
    await pick("#m-1-machine", "Formlabs Fuse 1+");
    eq(await page.inputValue("#m-1-process"), "SLS", "the process for the Fuse 1+");
    await page.fill("#m-1-machine", "");
    await pick("#m-1-machine", "Prusa XL");
    return eq(await page.inputValue("#m-1-process"), "FDM/FFF", "the process for the Prusa XL");
  });
  await step("a second box is Printer 2, and a process the lab chose itself is never changed", async () => {
    await page.click("#addMachineRow");
    eq(await title(2), "Printer 2", "the second box's title");
    await pick("#m-2-process", "SLA");
    await pick("#m-2-machine", "HP MJF 4200");
    return eq(await page.inputValue("#m-2-process"), "SLA", "the lab's own process");
  });
  await step("removing the first box renumbers the one left as Printer 1", async () => {
    await page.click("#m-1-remove");
    return eq(await title(2), "Printer 1", "the box left");
  });
  await step("the quality box gives an example", async () => {
    eq(/ISO 9001/.test(await page.getAttribute("#qualityNotes", "placeholder")), true, "the example");
    return eq(/Any standards you hold/.test(await page.textContent('label[for="qualityNotes"]')), true, "the hint");
  });
  clean(world, errors, "the printer boxes");
  await context.close();
}

/* The membership beside the Host Agreement, the name line, and an edit as a
   change (plan 068, D4, D6, D7 of the register of 20 Oct 2026): a first
   listing chooses yearly or monthly before the tick; a billed site is told
   nothing more is to choose; an edit saves and says what went live and what
   waits (a mixed save waiting in full, P1); a pending edit shows the change
   table. The 3D Print Hub page carries all of it; the Mill Hub loads the same
   module, and walkOfferMap proves both pages render the form. */
async function walkOfferCommit() {
  area = "Offering capacity: the membership, the name, and an edit as a change";
  const MINE_NONE = { ok: true, listing: null, live: null, pending: null, status: "none", host_terms_accepted_version_id: null,
    membership: { billed: false, period: null, rate: null }, pending_changes: [] };
  const LIVE_REV = { id: 2, listing_id: "listing-1", revision_no: 2, status: "approved", address_line: "1 Works Road", town: "Leeds",
    postcode: "LS1 1AA", country: "United Kingdom", lat: 53.8, lng: -1.55, geocoded_at: "2026-10-01T09:00:00Z", ships_to: ["uk"],
    services: [], quality_notes: "ISO 13485", billing_period: "annual", attributes: {}, materials_all: ["pa12_nylon12"],
    processes_all: ["mjf"], min_lead_time_days: 5, submitted_at: "2026-10-01T09:00:00Z",
    machines: [{ revision_id: 2, position: 0, name: "HP MJF 5200", materials: ["pa12_nylon12"], count: 2, lead_time_days: 5,
      notes: null, attributes: { monthly_capacity: 400 } }] };
  const MINE_LIVE = { ok: true, listing: { id: "listing-1", hub: "print", status: "live" }, live: LIVE_REV, pending: null,
    status: "live", host_terms_accepted_version_id: 12, membership: { billed: true, period: "annual", rate: 1000 }, pending_changes: [] };
  const open = async (mine) => {
    const world = newWorld({ user: USER });
    world.api["GET /listings/mine"] = () => [200, mine];
    const { context, page, errors } = await visit(world);
    await page.goto(`${PRINT}/offer.html`);
    await page.waitForSelector("body[data-np-open]");
    await page.waitForSelector("#listingForm");
    return { world, context, page, errors };
  };
  const fillFirst = async (page) => {
    await page.fill("#siteTown", "Leeds");
    await page.fill("#siteCountry", "United Kingdom"); await page.press("#siteCountry", "Enter");
    await page.click('#shipsTo input[data-region="uk"] + span');
    await page.fill("#m-1-machine", "HP MJF 5200"); await page.press("#m-1-machine", "Enter");
    await page.fill("#m-1-materials", "PA12"); await page.press("#m-1-materials", "Enter");
    await page.fill("#m-1-lead", "5");
    await page.fill("#m-1-capacity", "400");
    await page.waitForSelector("#hostTick");
    await page.check("#hostTick");
  };
  const posted = (world) => apiCalls(world, "POST /listings");

  // 1. a first listing
  {
    const { world, context, page, errors } = await open(MINE_NONE);
    await step("the membership panel sits beside the Host Agreement, before it, with Yearly and Monthly and neither ticked", async () => {
      await page.waitForSelector("#hostCommit #hostMembership");
      await page.waitForSelector("#hostCommit #hostTermsBlock .terms-scroll");
      const order = await page.evaluate(() => {
        const box = document.getElementById("hostCommit"), m = document.getElementById("hostMembership"), t = document.getElementById("hostTermsBlock");
        return m.parentElement === box && t.parentElement === box && !!(m.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_FOLLOWING);
      });
      eq(order, true, "the membership first, the terms beside it, both in #hostCommit");
      eq(await page.locator('#hostMembership input[name="billing"]').count(), 2, "the two choices");
      eq(await page.locator('#hostMembership input[name="billing"]:checked').count(), 0, "nothing ticked yet");
      const panel = await page.textContent("#hostMembership");
      has(panel, "£1,000 a year", "the yearly price"); has(panel, "£100 a month", "the monthly price");
      has(panel, "invoiced in pounds", "the currency");
      return has(panel, "covers hosting on both the 3D Print Hub and the Mill Hub", "one fee, both hubs");
    });
    await step("a lab that found the form by itself, on a worker that says nothing of how to pay, reads the form as it was", async () => {
      eq(await page.$$eval("#hostMembership .pick > span", (els) => els.map((e) => e.textContent.trim())),
        ["Yearly: £1,000 a year", "Monthly: £100 a month"], "the two choices");
      has(await page.textContent("#hostMembership"), "Choose one. Nothing is charged until we approve your listing.", "the line under the choices");
      has(await page.textContent("#hostAppBody"), "nothing appears until we have approved it", "the intro line");
      return eq((await page.textContent("#listingSubmit")).trim(), "Send your listing for review", "the button");
    });
    await step("the Site name says it is shown to seekers who have accepted the Seeker Agreement", async () =>
      has(await page.textContent("#listingForm"), "shown to seekers who have accepted the Seeker Agreement", "the name line"));
    await step("a first listing shows the Host Agreement with Download a copy and the tick", async () => {
      await page.waitForSelector("#hostTick");
      has(await page.textContent("#hostTermsBlock"), "I accept the Host Agreement, version 1.0", "the tick's words");
      eq(await page.getAttribute("#hostTermsBlock a.np-terms-dl", "href"), "https://api.nexpoint.co.uk/terms/host/1.0.pdf", "Download a copy");
      eq(apiCalls(world, "GET /terms/current").at(-1).query.layer, "host", "the document read");
    });
    await step("submitting without a choice says Choose yearly or monthly hosting. and posts nothing", async () => {
      await fillFirst(page);
      await page.click("#listingSubmit");
      await page.waitForSelector("#listingErr:not([style*='display: none'])");
      has(await page.textContent("#listingErr"), "Choose yearly or monthly hosting.", "the error line");
      return eq(posted(world).length, 0, "posts");
    });
    await step("choosing Monthly sends billing_period monthly and the page says thank you", async () => {
      world.api["POST /listings"] = () => [200, { ok: true, listing_id: "listing-1", revision_id: 1, revision_no: 1, status: "pending", geocoded: true }];
      await page.click('#hostMembership input[value="monthly"] + span');
      eq(await page.$eval('#hostMembership input[value="monthly"]', (b) => b.closest(".pick").classList.contains("is-on")), true, "the pill lights");
      await page.click("#listingSubmit");
      await until(() => posted(world).length > 0, "the POST");
      eq(posted(world)[0].body.billing_period, "monthly", "the period sent");
      await page.waitForSelector("#hostAppBody .success");
      return has(await page.textContent("#hostAppBody"), "Nothing is listed until we have checked it", "the thank-you");
    });
    clean(world, errors, "the first listing's form");
    await context.close();
  }

  // 2. a billed site (a Mill host listing on the 3D Print Hub)
  {
    const { world, context, page, errors } = await open({ ...MINE_NONE, membership: { billed: true, period: "monthly", rate: 100 } });
    await step("a billed site is told its membership covers both hubs, with nothing to choose", async () => {
      await page.waitForSelector("#hostMembership");
      const panel = await page.textContent("#hostMembership");
      has(panel, "covers both", "one fee"); has(panel, "nothing more to choose", "nothing to choose");
      has(panel, "£100 a month", "the membership it has");
      return eq(await page.locator('#hostMembership input[name="billing"]').count(), 0, "no radios");
    });
    await step("its submission carries no billing_period", async () => {
      world.api["POST /listings"] = () => [200, { ok: true, listing_id: "listing-2", revision_id: 1, revision_no: 1, status: "pending", geocoded: true }];
      await fillFirst(page);
      await page.click("#listingSubmit");
      await until(() => posted(world).length > 0, "the POST");
      return eq("billing_period" in posted(world)[0].body, false, "billing_period in the body");
    });
    clean(world, errors, "the billed site's form");
    await context.close();
  }

  // 3. an edit made only of a lead time: live on save
  {
    const { world, context, page, errors } = await open(MINE_LIVE);
    await step("editing a live listing: the intro says what goes live on save, the button says Save changes, the membership is a statement", async () => {
      has(await page.textContent("#hostAppBody"), "goes live when you save it", "the intro line");
      eq((await page.textContent("#listingSubmit")).trim(), "Save changes", "the button");
      const panel = await page.textContent("#hostMembership");
      has(panel, "Your membership", "the heading"); has(panel, "yearly, £1,000 a year", "the membership on record");
      has(panel, "To change how you pay", "the route to change it");
      eq(await page.locator('#hostMembership input[name="billing"]').count(), 0, "no radios on an edit");
      has(await page.textContent("#hostTermsBlock"), "Your Host Agreement v1.0 still applies. Read it · Download a copy", "the held line");
      eq(await page.getAttribute("#hostTermsBlock a.np-terms-dl", "href"), "https://api.nexpoint.co.uk/terms/host/1.0.pdf", "Download a copy");
      has(await page.getAttribute('#hostTermsBlock a[target="_blank"]', "href"), "/hub/terms/", "Read it");
      return eq(await page.locator("#hostTick").count(), 0, "a tick for an account holding the version");
    });
    await step("a lead time saved alone is Live now, and the page says everything is live", async () => {
      world.api["POST /listings"] = () => [200, { ok: true, listing_id: "listing-1", revision_id: 3, live_revision_id: 3, revision_no: 3, status: "live", geocoded: true,
        live_now: [{ field: "lead_time_days", machine: "HP MJF 5200", before: 5, after: 4, review: false }], waiting: [] }];
      await page.fill("#m-1-lead", "4");
      await page.click("#listingSubmit");
      await until(() => posted(world).length > 0, "the POST");
      const body = posted(world)[0].body;
      eq(body.machines[0].lead_time_days, 4, "the lead time sent");
      eq("billing_period" in body, false, "no period on an edit");
      await page.waitForSelector("#hostAppBody .success");
      const text = await page.textContent("#hostAppBody");
      has(text, "Saved.", "the heading"); has(text, "Live now", "the live list");
      has(text, "Lead time on HP MJF 5200: now 4 days (was 5)", "the line");
      has(text, "Everything you changed is live.", "the sentence");
      return eq(text.includes("Waiting for review"), false, "no waiting list");
    });
    clean(world, errors, "the edit that went live");
    await context.close();
  }

  // 4. an edit that mixes a lead time with a new machine: waits in full (P1)
  {
    const { world, context, page, errors } = await open(MINE_LIVE);
    await step("a lead time saved with a new printer waits in full: every line under Waiting for review, nothing Live now", async () => {
      world.api["POST /listings"] = () => [200, { ok: true, listing_id: "listing-1", revision_id: 3, live_revision_id: 2, revision_no: 3, status: "pending", geocoded: true,
        live_now: [], waiting: [{ field: "lead_time_days", machine: "HP MJF 5200", before: 5, after: 4, review: false },
          { field: "machine_added", machine: "Form 4", before: null, after: { name: "Form 4", materials: ["resin_sla"] }, review: true }] }];
      await page.fill("#m-1-lead", "4");
      await page.click("#addMachineRow");
      await page.fill("#m-2-machine", "Form 4"); await page.press("#m-2-machine", "Enter");
      await page.fill("#m-2-materials", "Resin SLA"); await page.press("#m-2-materials", "Enter");
      await page.fill("#m-2-lead", "3");
      await page.fill("#m-2-capacity", "50");
      await page.click("#listingSubmit");
      await until(() => posted(world).length > 0, "the POST");
      eq(posted(world)[0].body.machines.length, 2, "two machines sent");
      await page.waitForSelector("#hostAppBody .success .ldiff");
      const text = await page.textContent("#hostAppBody");
      has(text, "Waiting for review", "the waiting heading");
      const rows = await page.$$eval("#hostAppBody .ldiff tbody tr", (trs) => trs.map((tr) => [...tr.querySelectorAll("td")].map((td) => td.textContent.trim())));
      eq(rows, [["Lead time on HP MJF 5200", "5 days", "4 days"], ["New printer", "none", "Form 4"]], "the table: the lead time waits too, and the new printer");
      has(text, "holds back the other changes saved with it", "why the whole update waits");
      return eq(text.includes("Live now"), false, "nothing live now");
    });
    clean(world, errors, "the mixed save");
    await context.close();
  }

  // 5. a pending edit, on return
  {
    const pending = { ...LIVE_REV, id: 3, revision_no: 3, status: "pending", town: "Bradford" };
    const world = newWorld({ user: USER });
    world.api["GET /listings/mine"] = () => [200, { ...MINE_LIVE, pending, status: "live_pending_edit",
      pending_changes: [{ field: "town", before: "Leeds", after: "Bradford", review: true }] }];
    const { context, page, errors } = await visit(world);
    await page.goto(`${PRINT}/offer.html`);
    await page.waitForSelector("body[data-np-open]");
    await step("a pending edit shows the change table, Town from Leeds to Bradford, and not the whole pending revision again", async () => {
      await page.waitForSelector("#hostAppBody .ldiff");
      const text = await page.textContent("#hostAppBody");
      has(text, "Under review. Your listing stays as it is until we have approved these changes", "the lock line");
      has(text, "Live now", "the live summary"); has(text, "Waiting for review", "the waiting heading");
      const cells = await page.$$eval("#hostAppBody .ldiff tbody tr:first-child td", (els) => els.map((e) => e.textContent.trim()));
      eq(cells, ["Town", "Leeds", "Bradford"], "the row");
      return eq(text.split("1 Works Road").length - 1, 1, "the address printed once, under Live now");
    });
    clean(world, errors, "the pending edit");
    await context.close();
  }

  // 6. words typed and not clicked (plan 095; audit of 14 November 2026)
  {
    const { world, context, page, errors } = await open(MINE_LIVE);
    world.api["POST /listings"] = () => [200, { ok: true, listing_id: "listing-1", revision_id: 3, live_revision_id: 2, revision_no: 3, status: "pending", geocoded: true,
      live_now: [], waiting: [] }];
    await step("the certifications box is a fixed list, so it does not invite typing", async () => {
      await page.waitForSelector("#attr-certifications");
      return eq(await page.getAttribute("#attr-certifications", "placeholder"), "Select from the list", "the placeholder");
    });
    await step("a certification typed that is not on the list is refused in words, and nothing is posted", async () => {
      await page.fill("#attr-certifications", "ISO 14001");
      await page.click("#listingSubmit");
      await page.waitForSelector("#listingErr:not([style*='display: none'])");
      eq((await page.textContent("#listingErr")).trim(),
        '"ISO 14001" is not on the certifications list. Choose from the list, or clear the box and name it under Quality systems and standards.', "the error line");
      eq(await page.inputValue("#attr-certifications"), "ISO 14001", "the words stay in the box");
      return eq(posted(world).length, 0, "posts");
    });
    await step("a certification typed that is on the list becomes a chip when the box is left", async () => {
      await page.fill("#attr-certifications", "iso 9001");
      await page.click("#siteTown");
      await page.waitForFunction(() => /ISO 9001/.test(document.getElementById("attr-certifications").closest(".field").textContent));
      return eq(await page.inputValue("#attr-certifications"), "", "the box is empty again");
    });
    await step("the Quality section has a box for professional qualifications, after Certifications, with its example", async () => {
      const ids = await page.$$eval("#listingForm .lsec input[id^='attr-']", (els) => els.map((e) => e.id));
      eq(ids, ["attr-certifications", "attr-professional_qualifications"], "the two boxes, in order");
      const label = await page.textContent('label[for="attr-professional_qualifications"]');
      has(label, "Professional qualifications (optional)", "the label"); has(label, "such as C.Ped. (C)", "the example");
      eq(await page.getAttribute("#attr-professional_qualifications", "maxlength"), "500", "the worker's limit");
      await page.fill("#attr-professional_qualifications", "C.Ped. (C)");
      if (SHOTS) await page.locator(".lsec:has(#attr-professional_qualifications)").screenshot({ path: join(SHOTS, "offer-qualifications.png") });
    });
    await step("a material typed and not clicked is sent with the listing: no Enter, straight to the send button", async () => {
      await page.fill("#m-1-materials", "TPU 95A");
      await page.click("#listingSubmit");
      await until(() => posted(world).length > 0, "the POST");
      const body = posted(world)[0].body;
      eq(body.machines[0].materials, ["pa12_nylon12", "TPU 95A"], "the materials sent");
      eq(body.attributes.professional_qualifications, "C.Ped. (C)", "the qualifications sent");
      return eq(body.attributes.certifications, ["ISO 9001"], "the certifications sent");
    });
    clean(world, errors, "the form with words typed and not clicked");
    await context.close();
  }

  // 7. a first listing sent back for changes (plan 102, R7-02)
  {
    /* Decline with a note is the desk's only way to ask a host to change a
       listing that is waiting. The engine's decline clears the pointer, so
       the host opened an empty form under "not approved this time". The
       worker now hands back the host's own declined revision, and the page
       says what the email says and refills the form from it. */
    const world = newWorld({ user: USER });
    world.api["GET /listings/mine"] = () => [200, { ...MINE_NONE, listing: { id: "listing-1", hub: "print", status: "declined" },
      status: "declined", declined: { ...LIVE_REV, id: 4, revision_no: 1, status: "declined" }, host_terms_accepted_version_id: 12 }];
    const { context, page, errors } = await visit(world);
    await page.goto(`${PRINT}/offer.html`);
    await page.waitForSelector("body[data-np-open]");
    await step("a first listing sent back says Changes needed, and who has the email (plan 102)", async () => {
      await page.waitForSelector("#listingDeclinedNotice");
      const notice = await page.textContent("#listingDeclinedNotice");
      has(notice, "Changes needed. We have looked at your listing", "the notice");
      has(notice, "the person who created your account", "who has the email");
      eq(notice.trim(), "Changes needed. We have looked at your listing and it needs a few changes before it can go live. " +
        "We have emailed what to change to the person who created your account. " +
        "Change your listing and send it back to us. Nothing is listed in the meantime. " +
        "If you cannot find the email, write to hello@nexpoint.co.uk.", "the notice in full");
      return eq(await page.getAttribute("#listingDeclinedNotice a", "href"), "mailto:hello@nexpoint.co.uk", "the address is a link");
    });
    await step("it shows what was sent, under What you sent us, and none of the old words (plan 102)", async () => {
      const text = await page.textContent("#hostAppBody");
      has(text, "What you sent us", "the heading"); has(text, "1 Works Road", "the address"); has(text, "HP MJF 5200", "the machine");
      eq(text.includes("not approved"), false, "the old not approved line");
      eq(text.includes("Edit and resubmit"), false, "the old button");
      return eq((await page.textContent("#listingDeclinedEdit")).trim(), "Change your listing and send it back", "the button");
    });
    await step("the button opens the form filled with what was sent: address, town, machine and the yearly choice (plan 102)", async () => {
      await page.click("#listingDeclinedEdit");
      await page.waitForSelector("#listingForm");
      eq(await page.inputValue("#siteAddress1"), "1 Works Road", "the address line");
      eq(await page.inputValue("#siteTown"), "Leeds", "the town");
      eq(await page.inputValue("#m-1-machine"), "HP MJF 5200", "the first machine's name");
      return eq(await page.isChecked('#hostMembership input[name="billing"][value="annual"]'), true, "Yearly is chosen");
    });
    clean(world, errors, "the listing sent back for changes");
    await context.close();
  }

  // 8. a lab NexPoint invited (Will, 3 December 2026)
  /* Its account was made for it, so its first listing goes live and is
     invoiced when it is sent, with no review wait. The worker says which lab
     that is (`invited`), how each choice is paid (`pay_methods`), and on the
     send that it has gone live (`auto_approve`) and how to pay (`pay`). The
     form then turns into the pay step (Will, 7 December 2026): no waiting
     words, one button to the card page for a monthly lab; for a yearly one
     (8 December 2026) no bank details, only that its invoice is being
     emailed. The page asks every 10 seconds, for 5 minutes, whether the
     listing is live and, on a visit with no send behind it, how to pay. */
  area = "Offering capacity: a lab NexPoint invited goes live and pays";
  const PAY_METHODS = { annual: "bank", monthly: "card" };
  const MINE_INVITED = { ...MINE_NONE, invited: true, going_live: false, membership: { ...MINE_NONE.membership, pay_methods: PAY_METHODS } };
  const SENT_REV = { ...LIVE_REV, id: 1, revision_no: 1, status: "pending", billing_period: "monthly" };
  const MINE_GOING = { ...MINE_INVITED, listing: { id: "listing-1", hub: "print", status: "pending" }, pending: SENT_REV, status: "pending",
    going_live: true, host_terms_accepted_version_id: 12 };
  const MINE_NOW_LIVE = { ...MINE_LIVE, invited: true, going_live: false, membership: { billed: true, period: "monthly", rate: 100, pay_methods: PAY_METHODS } };
  const CARD_URL = "https://buy.stripe.com/test_walk?client_reference_id=org-41";
  const SENT_LINE = "Thank you. Your listing goes live on the 3D Print Hub straight away.";
  const LIVE_LINE = "Thank you. Your listing is live on the 3D Print Hub.";
  const EMAILED = "Your invoice for £1,000 is being emailed to you. You can also pay it from your account page: choose View invoice and pay.";
  const invoiceOf = (pay) => ({ number: "INV-0042", pay });
  const asked = (world) => apiCalls(world, "GET /listings/mine").length;
  /* The page's own clock, so the walk moves the 10 seconds and the 5 minutes. */
  const openInvited = async (mine) => {
    const world = newWorld({ user: USER });
    world.api["GET /listings/mine"] = () => [200, mine];
    const { context, page, errors } = await visit(world);
    await page.clock.install();
    await page.goto(`${PRINT}/offer.html`);
    await page.waitForSelector("body[data-np-open]");
    return { world, context, page, errors };
  };
  const heading = async (page) => (await page.textContent("#goingLiveHead")).trim();
  const note = async (page) => (await page.textContent("#goingLiveNote")).trim();
  /* WALK_SHOTS: a picture of the panel as it stands, for reading by eye. */
  const snap = async (page, name) => {
    if (!SHOTS) return;
    await page.evaluate(() => document.fonts && document.fonts.ready);
    await page.screenshot({ path: join(SHOTS, `invited-${name}.png`) });
  };
  /* One ask of the page: time moves 10 seconds and the answer lands. */
  const oneAsk = async (world, page) => {
    const before = asked(world);
    await page.clock.runFor(10000);
    await until(() => asked(world) > before, "the page asking whether the listing is live");
    await settled(page);
  };

  // 8a. monthly, by card: sent, going live, then live
  {
    const { world, context, page, errors } = await openInvited(MINE_INVITED);
    await page.waitForSelector("#listingForm");
    await step("an invited lab reads how each choice is paid, that the listing goes live when sent, and Send your listing and go live", async () => {
      eq(await page.$$eval("#hostMembership .pick > span", (els) => els.map((e) => e.textContent.trim())),
        ["Yearly: £1,000 a year, paid by bank transfer", "Monthly: £100 a month, paid by card"], "the two choices");
      has(await page.textContent("#hostMembership"), "Choose one. Your listing goes live when you send this form, and you pay your first invoice on the next step.", "the line under the choices");
      const text = await page.textContent("#hostAppBody");
      has(text, "NexPoint invited you to host, so your listing goes live when you send this form. You pay your first invoice on the next step.", "the intro line");
      eq(text.includes("your first invoice is raised"), false, "the old words about the invoice being raised");
      eq(text.includes("nothing appears until we have approved it"), false, "the review line");
      eq(text.includes("Nothing is charged until we approve"), false, "the old line under the choices");
      eq((await page.textContent("[data-review-line]")).trim(), "Tell us about your lab and machines.", "the line under the heading leaves out the review");
      eq(await page.evaluate(() => {
        const box = document.getElementById("hostMembership").getBoundingClientRect();
        return [...document.querySelectorAll("#hostMembership .pick")].every((p) => p.getBoundingClientRect().right <= box.right);
      }), true, "the two choices stay inside the membership panel");
      return eq((await page.textContent("#listingSubmit")).trim(), "Send your listing and go live", "the button");
    });
    await step("sending it turns the form into the pay step: Pay your first invoice, the one card button and the way to the account page", async () => {
      world.api["POST /listings"] = () => [200, { ok: true, listing_id: "listing-1", revision_id: 1, revision_no: 1, status: "pending", geocoded: true,
        auto_approve: true, pay: { method: "card", card_url: CARD_URL } }];
      world.api["GET /listings/mine"] = () => [200, MINE_GOING];
      await fillFirst(page);
      await page.click('#hostMembership input[value="monthly"] + span');
      /* From here time moves only when the walk moves it. */
      await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
      await page.click("#listingSubmit");
      await until(() => posted(world).length > 0, "the POST");
      eq(posted(world)[0].body.billing_period, "monthly", "the period sent");
      await page.waitForSelector("#goingLive");
      eq(await heading(page), "Pay your first invoice", "the heading");
      eq(await note(page), SENT_LINE, "the line under it");
      const text = await page.textContent("#goingLive");
      for (const gone of ["going live", "This page will say", "on its way", "approved"]) eq(text.includes(gone), false, `the waiting words "${gone}"`);
      has(text, "How to pay", "the heading over the way to pay");
      eq(text.includes("Nothing is listed until we have checked it"), false, "the review thank-you");
      has(text, "Your membership is £100 a month, paid by card.", "how it is paid");
      const card = page.locator("#goingLivePay a");
      eq(await card.count(), 1, "links in How to pay");
      eq((await card.textContent()).trim(), "Set up your monthly card payment", "the card button");
      eq(await card.getAttribute("id"), "goingLiveCard", "the card button's id");
      eq(await card.getAttribute("href"), CARD_URL, "where it goes");
      eq(await card.getAttribute("target"), null, "it opens in this tab, so no pay step is left open behind the card page");
      eq((await page.textContent("#goingLiveCardNote")).trim(), "Card payments are taken securely by Stripe. Outside the UK, the card page may show this in your own currency; we receive £100.", "the quiet line under the button");
      eq(await page.evaluate(() => {
        const b = document.getElementById("goingLiveCard").getBoundingClientRect(), n = document.getElementById("goingLiveCardNote").getBoundingClientRect();
        return n.top >= b.bottom;
      }), true, "the quiet line sits under the button");
      eq(text.split("Stripe").length - 1, 1, "times the panel names who takes the card");
      eq((await page.textContent("#goingLiveAccount")).trim(), "Open your account page", "the account button");
      eq(await page.evaluate(() => {
        const head = document.querySelector("header").getBoundingClientRect();
        return document.querySelector("#goingLive .ok").getBoundingClientRect().top >= head.bottom;
      }), true, "the tick sits clear of the page's bar after the send");
      eq(await page.evaluate(() => {
        const card = document.getElementById("goingLivePay").getBoundingClientRect();
        const pay = document.getElementById("goingLiveCard").getBoundingClientRect();
        const acct = document.getElementById("goingLiveAccount").getBoundingClientRect();
        return Math.abs(acct.left - card.left) <= 1 && Math.abs(acct.right - card.right) <= 1 && pay.left > card.left && pay.right < card.right;
      }), true, "the account button is the How to pay card's width and the card button sits inside it");
      await snap(page, "card-going");
      return eq(await page.getAttribute("#goingLiveAccount", "href"), "https://nexpoint.co.uk/hub/account/", "where the account button goes");
    });
    await step("ten seconds on it asks once, for the listing and its invoice, and the pay step stands as it was", async () => {
      const before = asked(world);
      await oneAsk(world, page);
      eq(asked(world), before + 1, "asks in ten seconds");
      eq(apiCalls(world, "GET /listings/mine").pop().query, { hub: "print", invoice: "1" }, "what it asks for");
      eq(await note(page), SENT_LINE, "the line under the heading");
      return eq(await heading(page), "Pay your first invoice", "the heading");
    });
    await step("when the listing is live the line says so, the heading and the card button stay, and the page stops asking", async () => {
      world.api["GET /listings/mine"] = () => [200, { ...MINE_NOW_LIVE, invoice: invoiceOf({ method: "card", card_url: CARD_URL }) }];
      await oneAsk(world, page);
      await page.waitForSelector(`#goingLiveNote:text-is("${LIVE_LINE}")`);
      eq(await heading(page), "Pay your first invoice", "the heading");
      eq(await page.locator("#goingLivePay a").count(), 1, "the card button is still there");
      await snap(page, "card-live");
      const before = asked(world);
      await page.clock.runFor(60000);
      await settled(page);
      return eq(asked(world), before, "asks after it is live");
    });
    clean(world, errors, "the invited lab's monthly send");
    await context.close();
  }

  // 8b. yearly, by bank transfer (Will, 8 December 2026): no bank details and
  // no reference, only that the invoice is being emailed; then the five minutes
  {
    const { world, context, page, errors } = await openInvited(MINE_INVITED);
    await page.waitForSelector("#listingForm");
    await step("a yearly send says the invoice is being emailed, with no bank details and no reference", async () => {
      world.api["POST /listings"] = () => [200, { ok: true, listing_id: "listing-1", revision_id: 1, revision_no: 1, status: "pending", geocoded: true,
        auto_approve: true, pay: { method: "bank", bank: SIGN_BANK_GBP, reference: "" } }];
      world.api["GET /listings/mine"] = () => [200, MINE_GOING];
      await fillFirst(page);
      await page.click('#hostMembership input[value="annual"] + span');
      await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
      await page.click("#listingSubmit");
      await until(() => posted(world).length > 0, "the POST");
      eq(posted(world)[0].body.billing_period, "annual", "the period sent");
      await page.waitForSelector("#goingLive");
      eq(await heading(page), "Pay your first invoice", "the heading");
      eq(await note(page), SENT_LINE, "the line under it");
      eq((await page.textContent("#goingLiveEmailed")).trim(), EMAILED, "what the lab is told");
      const how = await page.textContent("#goingLivePay");
      for (const gone of ["bank transfer", "Reference", "Sort code", "Account number", ...Object.values(SIGN_BANK_GBP)]) {
        eq(how.includes(gone), false, `How to pay names "${gone}"`);
      }
      eq(await page.locator("#goingLiveBank, #goingLiveRef").count(), 0, "the account and the reference");
      eq(await page.locator("#goingLivePay a").count(), 0, "links in How to pay");
      await snap(page, "bank-going");
      return eq((await page.textContent("#goingLiveAccount")).trim(), "Open your account page", "the account button");
    });
    await step("after five minutes of asking every ten seconds with no live listing it stops and keeps the same words", async () => {
      const before = asked(world);
      for (let i = 0; i < 30; i += 1) {
        eq(await note(page), SENT_LINE, `the line under the heading before ask ${i + 1}`);
        await oneAsk(world, page);
      }
      await page.waitForSelector('#goingLiveNote:text-is("This is taking longer than usual. We will email you as soon as it is live.")');
      eq(asked(world), before + 30, "asks in five minutes");
      eq(await heading(page), "Pay your first invoice", "the heading");
      eq((await page.textContent("#goingLiveEmailed")).trim(), EMAILED, "what the lab is told");
      await page.clock.runFor(60000);
      await settled(page);
      return eq(asked(world), before + 30, "asks after the five minutes");
    });
    clean(world, errors, "the invited lab's yearly send");
    await context.close();
  }

  // 8b2. yearly: the listing goes live, whether or not the invoice has its number
  {
    const { world, context, page, errors } = await openInvited(MINE_INVITED);
    await page.waitForSelector("#listingForm");
    world.api["POST /listings"] = () => [200, { ok: true, listing_id: "listing-1", revision_id: 1, revision_no: 1, status: "pending", geocoded: true,
      auto_approve: true, pay: { method: "bank", bank: SIGN_BANK_GBP, reference: "" } }];
    world.api["GET /listings/mine"] = () => [200, MINE_GOING];
    await fillFirst(page);
    await page.click('#hostMembership input[value="annual"] + span');
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
    await page.click("#listingSubmit");
    await page.waitForSelector("#goingLive");
    await step("a listing that goes live says so, keeps the same words and stops asking: there is no number to wait for", async () => {
      world.api["GET /listings/mine"] = () => [200, { ...MINE_NOW_LIVE, invoice: null }];
      await oneAsk(world, page);
      await page.waitForSelector(`#goingLiveNote:text-is("${LIVE_LINE}")`);
      eq((await page.textContent("#goingLiveEmailed")).trim(), EMAILED, "what the lab is told");
      eq(await page.locator("#goingLiveRef").count(), 0, "the reference");
      await snap(page, "bank-live");
      const before = asked(world);
      await page.clock.runFor(60000);
      await settled(page);
      return eq(asked(world), before, "asks after it is live");
    });
    clean(world, errors, "the invited lab's yearly send, then live");
    await context.close();
  }

  // 8c. back on the page while it is being made live
  {
    const { world, context, page, errors } = await openInvited(MINE_GOING);
    await step("an invited lab back on the page before the listing is live reads the pay step, never Under review", async () => {
      await page.waitForSelector("#goingLive");
      eq(await heading(page), "Pay your first invoice", "the heading");
      const text = await page.textContent("#hostAppBody");
      eq(text.includes("Under review"), false, "Under review");
      has(text, "Your first invoice will show here in about a minute, with how to pay it.", "where the way to pay will be");
      has(text, "What you sent us", "the record of what was sent"); has(text, "1 Works Road", "the address");
      eq(await page.locator("#goingLivePay").count(), 0, "a How to pay block with nothing to put in it");
      return eq(await page.locator("#listingLockNotice").count(), 0, "the lock notice");
    });
    await step("once the invoice has its number the way to pay is drawn in, here the card button, and the listing going live ends the asking", async () => {
      await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
      world.api["GET /listings/mine"] = () => [200, { ...MINE_GOING, invoice: invoiceOf({ method: "card", card_url: CARD_URL }) }];
      await oneAsk(world, page);
      await page.waitForSelector("#goingLiveCard");
      eq(await page.getAttribute("#goingLiveCard", "href"), CARD_URL, "where the card button goes");
      eq(await page.locator("#goingLiveSoon").count(), 0, "the line that said the invoice would show");
      eq(await page.getAttribute("#goingLiveAccount", "class"), "btn btn-outline", "the account button steps back for the card button");
      world.api["GET /listings/mine"] = () => [200, { ...MINE_NOW_LIVE, invoice: invoiceOf({ method: "card", card_url: CARD_URL }) }];
      await oneAsk(world, page);
      await page.waitForSelector(`#goingLiveNote:text-is("${LIVE_LINE}")`);
      const before = asked(world);
      await page.clock.runFor(60000);
      await settled(page);
      return eq(asked(world), before, "asks after it is live and the invoice is shown");
    });
    clean(world, errors, "the invited lab's return");
    await context.close();
  }

  // 8f. paid from a date (monthly): nothing is taken today; the button asks for the card page and goes there
  {
    const DATED = { ...MINE_INVITED, paid_from: "2027-03-01" };
    const SETUP_PAY = { method: "card_setup", paid_from: "2027-03-01", done: false };
    const START = "Your membership starts on 1 March 2027. Nothing is taken today: your card is charged £100 on 1 March 2027, then each month.";
    const { world, context, page, errors } = await openInvited(DATED);
    await page.waitForSelector("#listingForm");
    let checkout = 0;
    await context.route("https://checkout.stripe.com/**", (route) => { checkout++; return route.fulfill({ status: 200, contentType: "text/html", body: "<p>checkout</p>" }); });
    await step("with a date the form says the membership starts on 1 March 2027 and nothing is charged before then", async () => {
      has(await page.textContent("#hostMembership"), "Choose one. Your listing goes live when you send this form. Your membership starts on 1 March 2027 and nothing is charged before then.", "the line under the choices");
      const text = await page.textContent("#hostAppBody");
      has(text, "NexPoint invited you to host, so your listing goes live when you send this form. Your membership starts on 1 March 2027.", "the intro line");
      return eq(text.includes("pay your first invoice on the next step"), false, "the old words");
    });
    await step("a monthly send shows the card step: heading, the words, one button, the Stripe line once", async () => {
      world.api["POST /listings"] = () => [200, { ok: true, listing_id: "listing-1", revision_id: 1, revision_no: 1, status: "pending", geocoded: true,
        auto_approve: true, pay: SETUP_PAY }];
      world.api["GET /listings/mine"] = () => [200, { ...MINE_GOING, paid_from: "2027-03-01", pay: SETUP_PAY }];
      await fillFirst(page);
      await page.click('#hostMembership input[value="monthly"] + span');
      await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
      await page.click("#listingSubmit");
      await page.waitForSelector("#goingLive");
      eq(await heading(page), "Set up your monthly card payment", "the heading");
      eq(await note(page), SENT_LINE, "the line under it");
      const how = await page.textContent("#goingLivePay");
      has(how, START, "the words");
      has(how, "Card payments are taken securely by Stripe.", "the quiet line");
      has(how, "Outside the UK, the card page may show this in your own currency; we receive £100.", "the line for a lab outside the UK");
      eq((how.match(/Stripe/g) || []).length, 1, "Stripe named");
      eq((await page.textContent("#goingLiveSetup")).trim(), "Set up your monthly card payment", "the button");
      eq(await page.locator("#goingLivePay button").count(), 1, "buttons");
      eq(await page.locator("#goingLiveSoon").count(), 0, "an invoice line");
      return eq((await page.textContent("#goingLiveAccount")).trim(), "Open your account page", "the account button");
    });
    await step("the button asks POST /account/card-setup and the page goes to the checkout address", async () => {
      world.api["POST /account/card-setup"] = () => [200, { ok: true, url: "https://checkout.stripe.com/c/pay/cs_walk" }];
      await page.click("#goingLiveSetup");
      await until(() => apiCalls(world, "POST /account/card-setup").length === 1, "the card-setup ask");
      await page.waitForURL("https://checkout.stripe.com/c/pay/cs_walk");
      return eq(checkout >= 1, true, "the checkout page was asked for");
    });
    clean(world, errors, "the dated monthly send");
    await context.close();
  }
  {
    const SETUP_PAY = { method: "card_setup", paid_from: "2027-03-01", done: false };
    const { world, context, page, errors } = await openInvited({ ...MINE_GOING, paid_from: "2027-03-01", pay: SETUP_PAY });
    await step("an address that is not the checkout page's is not followed, and the lab is told to use the account page", async () => {
      await page.waitForSelector("#goingLiveSetup");
      world.api["POST /account/card-setup"] = () => [200, { ok: true, url: "https://elsewhere.example/https://checkout.stripe.com/x" }];
      await page.click("#goingLiveSetup");
      await page.waitForSelector('#goingLiveSetupMsg:text-is("That did not work. Open your account page and try again from there.")');
      eq(new URL(page.url()).origin, new URL(PRINT).origin, "where the page is");
      return eq(await page.isDisabled("#goingLiveSetup"), false, "the button comes back");
    });
    await step("already set up shows the done line and no button", async () => {
      world.api["POST /account/card-setup"] = () => [409, { error: "already_set_up" }];
      await page.click("#goingLiveSetup");
      await page.waitForSelector("#goingLiveSetupDone");
      eq((await page.textContent("#goingLiveSetupDone")).trim(), "Your card is set up. Your first payment of £100 is taken on 1 March 2027.", "the line");
      return eq(await page.locator("#goingLiveSetup").count(), 0, "the button");
    });
    clean(world, errors, "the dated monthly step, refused and done");
    await context.close();
  }
  {
    const DONE = { method: "card_setup", paid_from: "2027-03-01", done: true };
    const { world, context, page, errors } = await openInvited({ ...MINE_GOING, paid_from: "2027-03-01", pay: DONE });
    await step("a card already set up reads the done line, no button, and the poll asks only whether the listing is live", async () => {
      await page.waitForSelector("#goingLiveSetupDone");
      eq(await page.locator("#goingLiveSetup").count(), 0, "the button");
      eq(await page.locator("#goingLiveSoon").count(), 0, "an invoice line");
      world.api["GET /listings/mine"] = () => [200, { ...MINE_NOW_LIVE, paid_from: "2027-03-01", pay: DONE }];
      await oneAsk(world, page);
      await page.waitForSelector(`#goingLiveNote:text-is("${LIVE_LINE}")`);
      const before = asked(world);
      await page.clock.runFor(60000);
      await settled(page);
      return eq(asked(world), before, "asks after it is live");
    });
    clean(world, errors, "the dated monthly step, done");
    await context.close();
  }

  // 8g. paid from a date (yearly): the invoice is due on that day
  {
    const { world, context, page, errors } = await openInvited({ ...MINE_INVITED, paid_from: "2027-03-01" });
    await page.waitForSelector("#listingForm");
    await step("a yearly send says the invoice is due by 1 March 2027, when the membership starts", async () => {
      world.api["POST /listings"] = () => [200, { ok: true, listing_id: "listing-1", revision_id: 1, revision_no: 1, status: "pending", geocoded: true,
        auto_approve: true, pay: { method: "bank", bank: SIGN_BANK_GBP, reference: "", pay_by: "2027-03-01" } }];
      world.api["GET /listings/mine"] = () => [200, MINE_GOING];
      await fillFirst(page);
      await page.click('#hostMembership input[value="annual"] + span');
      await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
      await page.click("#listingSubmit");
      await page.waitForSelector("#goingLive");
      eq(await heading(page), "Pay your first invoice", "the heading");
      eq((await page.textContent("#goingLiveEmailed")).trim(), "Your invoice for £1,000 is being emailed to you. It is due by 1 March 2027, when your membership starts. You can also pay it from your account page: choose View invoice and pay.", "what the lab is told");
      return eq(await page.locator("#goingLivePay button, #goingLivePay a").count(), 0, "buttons and links in How to pay");
    });
    clean(world, errors, "the dated yearly send");
    await context.close();
  }

  // 8d. a card address that is not the card payment page's, and monthly by bank transfer
  {
    const { world, context, page, errors } = await openInvited({ ...MINE_NONE, membership: { ...MINE_NONE.membership, pay_methods: { annual: "bank", monthly: "bank" } } });
    await page.waitForSelector("#listingForm");
    await step("with no card link set up, monthly reads paid by bank transfer, and a lab that was not invited still sends for review", async () => {
      eq(await page.$$eval("#hostMembership .pick > span", (els) => els.map((e) => e.textContent.trim())),
        ["Yearly: £1,000 a year, paid by bank transfer", "Monthly: £100 a month, paid by bank transfer"], "the two choices");
      has(await page.textContent("#hostMembership"), "Choose one. Nothing is charged until we approve your listing.", "the line under the choices");
      eq((await page.textContent("[data-review-line]")).trim(), "Tell us about your lab and machines. Every listing is reviewed personally by NexPoint before it goes live.", "the line under the heading keeps the review");
      return eq((await page.textContent("#listingSubmit")).trim(), "Send your listing for review", "the button");
    });
    await step("a card address on another site draws no link, and names nobody", async () => {
      world.api["POST /listings"] = () => [200, { ok: true, listing_id: "listing-1", revision_id: 1, revision_no: 1, status: "pending", geocoded: true,
        auto_approve: true, pay: { method: "card", card_url: "https://buy.stripe.com.elsewhere.example/subscribe" } }];
      world.api["GET /listings/mine"] = () => [200, MINE_GOING];
      await fillFirst(page);
      await page.click('#hostMembership input[value="monthly"] + span');
      await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
      await page.click("#listingSubmit");
      await page.waitForSelector("#goingLive");
      eq(await page.locator("#goingLivePay a").count(), 0, "links in How to pay");
      eq((await page.textContent("#goingLivePay")).includes("Stripe"), false, "the quiet line, with no button to sit under");
      return has(await page.textContent("#goingLivePay"), "Open your account page and choose View invoice and pay.", "the line in its place");
    });
    clean(world, errors, "the send with a card address that is not the card payment page's");
    await context.close();
  }

  // 8e. the automatic approval refused: the listing waits for a person after all
  {
    /* The worker sets going_live as soon as the send is answered, so an
       answer without it, for a listing that is not live, is real. The page
       must not sit on "going live" and then promise an email saying so. */
    const { world, context, page, errors } = await openInvited(MINE_INVITED);
    await page.waitForSelector("#listingForm");
    world.api["POST /listings"] = () => [200, { ok: true, listing_id: "listing-1", revision_id: 1, revision_no: 1, status: "pending", geocoded: true,
      auto_approve: true, pay: { method: "bank", bank: SIGN_BANK_GBP, reference: "" } }];
    world.api["GET /listings/mine"] = () => [200, MINE_GOING];
    await fillFirst(page);
    await page.click('#hostMembership input[value="annual"] + span');
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
    await page.click("#listingSubmit");
    await page.waitForSelector("#goingLive");
    await step("while the worker still says going live, the pay step stays", async () => {
      await oneAsk(world, page);
      return eq(await heading(page), "Pay your first invoice", "the heading");
    });
    await step("when the answer no longer says going live and the listing is not live, the page becomes the ordinary Under review face and stops asking", async () => {
      world.api["GET /listings/mine"] = () => [200, { ...MINE_GOING, going_live: false }];
      await oneAsk(world, page);
      await page.waitForSelector("#listingLockNotice");
      const text = await page.textContent("#hostAppBody");
      has(text, "Under review. NexPoint checks every listing personally; you can edit again once it is approved.", "the lock line");
      has(text, "What you sent us", "the record of what was sent"); has(text, "1 Works Road", "the address");
      eq(await page.locator("#goingLive").count(), 0, "the pay step");
      eq(text.includes("Pay your first invoice"), false, "Pay your first invoice");
      eq(text.includes("is live"), false, "a word that the listing is live");
      eq(text.includes("We will email you as soon as it is live"), false, "the promise of an email saying it is live");
      eq(await page.locator("#goingLiveBank").count(), 0, "the account to pay, with nothing yet to pay");
      const before = asked(world);
      await page.clock.runFor(60000);
      await settled(page);
      return eq(asked(world), before, "asks after the face changed");
    });
    clean(world, errors, "the automatic approval refused");
    await context.close();
  }
}

async function walkAccount() {
  area = "The account page";
  const soon = new Date(Date.now() + 3 * 864e5).toISOString();
  const world = newWorld({
    user: USER,
    summary: Object.assign({}, EMPTY_SUMMARY, {
      org: { id: 41, name: "ZZ Walk Test Ltd", role: "owner", sub_status: "trial", founding: true, host_print: "approved", host_mill: "none", fee_exempt_note: null },
      site: { org_id: 41, name: "ZZ Walk Test Ltd", town: "Leeds", country: "United Kingdom", host_print: "approved", host_mill: "none",
        sub_status: "trial", founding: true, paused: false, removed: false, verified: true },
      introductions: [{ id: 7, ref: "INT-0007", hub: "print", stage: "awaiting_acceptance", seeker_request_id: 3, accepted_a_at: null,
        accepted_b_at: null, acceptance_expires_at: soon, declined_at: null, created_at: new Date().toISOString(), role: "provider",
        introduced_at: null, counterpart: null }],
      offers: [{ introduction_id: 7, ref: "INT-0007", hub: "print", acceptance_expires_at: soon,
        request: { material: "pa12_nylon12", process: "fdm_fff", quantity: 40, cadence: "one_off", town: "Bristol", country: "United Kingdom" } }],
      // Plan 052, item 4: PS-/MS- codes are the worker's and the desk's; the seeker sees INTRO- only.
      // Plan 055, decision 8: one list, newest first, so the requests are dated before the offer.
      requests: [
        { id: 3, ref: "PS-0046", hub: "print", material: "pa12_nylon12", quantity: 500, cadence: "recurring", status: "picked",
          created_at: "2026-10-01T09:00:00Z", no_match: false,
          picks: [{ introduction_id: 8, ref: "INTRO-0008", stage: "proposed", card: { company: "Acme Orthotics", town: "Leeds", country: "United Kingdom", materials: ["pa12_nylon12"], services: ["finishing_dyeing"],
            machines: [{ name: "HP MJF 5200", materials: ["pa12_nylon12"], count: 2, lead_time_days: 5 }] } },
            { introduction_id: 9, ref: "INTRO-0009", stage: "introduced", card: { town: "Derby", country: "United Kingdom", materials: ["pa12_nylon12"] } },
            { introduction_id: 10, ref: "INTRO-0010", stage: "awaiting_acceptance", card: { town: "Hull", country: "United Kingdom", materials: ["pa12_nylon12"] } }] },
        { id: 4, ref: "MS-0047", hub: "mill", material: "pa12_nylon12", quantity: 200, cadence: "once", status: "open",
          created_at: "2026-10-02T09:00:00Z", no_match: false, picks: [] },
        // Plan 052, item 3: a hand-routed request still carries no_match; its pick must show.
        { id: 5, ref: "PS-0048", hub: "print", material: "pa12_nylon12", quantity: 60, cadence: "once", status: "open",
          created_at: "2026-10-03T09:00:00Z", no_match: true,
          picks: [{ introduction_id: 11, ref: "INTRO-0011", stage: "awaiting_acceptance", card: { town: "Exeter", country: "United Kingdom", materials: ["pa12_nylon12"] } }] },
      ],
      hubs_used: ["print"],
    }),
  });
  const { context, page, errors } = await visit(world);
  await page.goto(`${APEX}/hub/account/`);
  await step("the account page opens and reads one summary", async () => {
    await page.waitForSelector("body[data-np-open]");
    await page.waitForSelector("#profile:not([hidden])");
    has(await page.textContent("#profile"), "ZZ Walk Test Ltd", "the profile section");
    eq(apiCalls(world, "GET /account/summary").length, 1, "summary reads");
  });
  await step("a request is known by INTRO- once it has one, and the page never shows REQ- or the PS- code", async () => {
    await page.waitForSelector("#introductions:not([hidden])");
    const text = await page.textContent("#introductions");
    has(text, "INTRO-0008", "the introduced pick");
    for (const gone of ["REQ-", "PS-0046", "MS-0047"])
      if (text.includes(gone)) throw new Error(`the account page still shows ${gone}`);
  });
  await step("a request flagged no_match still shows the pick put forward by hand (plan 052, item 3)", async () => {
    await page.waitForSelector("#introductions:not([hidden])");
    const text = await page.textContent("#introductions");
    has(text, "INTRO-0011", "the hand-routed pick");
    if (text.includes("No match yet")) throw new Error("a request with a pick still says No match yet");
  });
  await step("facts lines read as English: no underscore in a request card or an offer line (plan 052, item 10)", async () => {
    await page.waitForSelector("#introductions:not([hidden])");
    const lines = await page.$$eval("#introductions .acct-card .hint, #introductions .acct-row__meta span", (els) => els.map((e) => e.textContent));
    const facts = lines.filter((t) => /Recurring|One off|Once|PA12/.test(t));
    if (facts.length < 3) throw new Error(`expected the facts lines to render, saw ${JSON.stringify(lines)}`);
    for (const t of lines) if (t.includes("_")) throw new Error(`a facts line shows a raw term: ${t}`);
    has(facts.join(" | "), "One off", "the offer's cadence");
  });
  await step("the picks block reads in words: labelled materials, services and machines, no underscore, no [object Object]", async () => {
    await page.waitForSelector("#introductions:not([hidden])");
    await page.evaluate(() => document.querySelectorAll("#introductions details").forEach((d) => { d.open = true; }));
    const blocks = await page.$$eval("#introductions .acct-pick", (els) => els.map((e) => e.textContent));
    const block = blocks.find((b) => b.includes("INTRO-0008")) || "";
    for (const bad of ["_", "[object Object]"]) if (blocks.join(" ").includes(bad)) throw new Error(`the picks block shows ${bad}: ${blocks.join(" | ")}`);
    has(block, "HP MJF 5200", "the machine name");
    has(block, "PA12", "the labelled material");
    has(block, "Services", "the services row");
    /* plan 067: the seeker saw the site's name at the search, so its pick is named */
    has(block, "Acme Orthotics", "the site's name on the pick");
    const text = await page.textContent("#introductions");
    has(text, "The site you picked", "the picks heading");
    if (text.includes("What we put forward")) throw new Error("the account page still says What we put forward");
  });
  await step("the progress bar has four steps, filled when done, ringed when waited on, green once introduced, the same for both sides (plan 052, items 12-14)", async () => {
    await page.waitForSelector("#introductions:not([hidden])");
    const chains = await page.$$eval("#introductions .status-chain", (ols) => ols.map((ol) => ({
      labels: [...ol.children].map((li) => li.textContent),
      classes: [...ol.children].map((li) => li.className.trim()),
      inDetails: !!ol.closest("details") })));
    const want = ["Requested", "Approved by NexPoint", "Awaiting provider", "Introduced"];
    if (chains.length !== 5) throw new Error(`expected 5 chains, saw ${chains.length}`);
    for (const c of chains) {
      eq(JSON.stringify(c.labels), JSON.stringify(want), "the step labels");
      eq(c.inDetails, false, "the chain is collapsed");
    }
    const by = (cls) => chains.filter((c) => JSON.stringify(c.classes) === JSON.stringify(cls));
    // proposed (seeker), awaiting_acceptance (seeker pick and provider row), introduced (seeker)
    eq(by(["is-done", "is-current", "", ""]).length, 1, "a proposed chain");
    eq(by(["is-done", "is-done", "is-current", ""]).length, 3, "the awaiting_acceptance chains, seeker and provider alike, and the hand-routed pick");
    eq(by(["is-done", "is-done", "is-done", "is-done is-green"]).length, 1, "the introduced chain");
    const text = await page.textContent("#introductions");
    for (const gone of ["In progress", "Accepted"]) if (text.includes(gone)) throw new Error(`the page still says ${gone}`);
  });
  await step("one Introductions list, newest first, with no What you asked for or Asked of you headings (plan 055, decision 8)", async () => {
    await page.waitForSelector("#introductions:not([hidden])");
    has(await page.textContent("#introductions .hint"), "Once both sides have accepted, the introduction arrives in your inbox, and is listed below.", "the hint");
    const subs = await page.$$eval("#introductions .acct-sub", (els) => els.map((e) => e.textContent.trim()));
    for (const gone of ["What you asked for", "Asked of you", "Everything else"]) if (subs.includes(gone)) throw new Error(`the sub-heading ${gone} is still there`);
    const order = await page.$$eval("#introductions > .acct-card, #introductions > .acct-row", (els) => els.map((e) => e.id || e.querySelector("h3").textContent.trim()));
    eq(order[0], "intro-7", "the newest item (the offer, dated today)");
    has(order[1], "INTRO-0011", "the next newest (the request of 3 October)");
    eq(order.length, 4, "items in the list");
  });
  await step("the account is on both sides, so each card carries a side tag: You asked, or Asked of you", async () => {
    const tags = await page.$$eval("#introductions .acct-tag", (els) => els.map((e) => e.textContent.trim()));
    eq(tags.filter((x) => x === "Asked of you").length, 1, "Asked of you tags");
    eq(tags.filter((x) => x === "You asked").length, 3, "You asked tags");
    eq(await page.$eval("#intro-7 .acct-tag", (e) => e.textContent.trim()), "Asked of you", "the offer's tag");
  });
  await step("an offer waiting on the provider shows, with a way to have the email sent again", async () => {
    await page.waitForSelector("#introductions:not([hidden])");
    has(await page.textContent("#introductions"), "INT-0007", "the introductions section");
    has(await page.textContent('[data-act="intro-resend"][data-intro="7"]'), "Send the email again", "the button");
    return (await page.locator('[data-act="intro-resend"][data-intro="7"]').count()) === 1;
  });
  await step("Waiting on you heads the reading column beside the rail and names the one open action, Answer 1 introduction, lit (plan 055, decision 10)", async () => {
    await page.waitForSelector("#waiting:not([hidden])");
    eq(await page.evaluate(() => document.getElementById("profile").previousElementSibling.id), "goHub", "the banner sits beside the Go to the home page button");
    eq(await page.evaluate(() => document.querySelector(".acct-main .acct-section:not([hidden])").id), "waiting", "the first section of the reading column");
    has(await page.textContent("#waiting .hint"), "What needs your answer.", "the hint");
    const acts = await page.$$eval("#waiting .acct-action", (els) => els.map((e) => ({ text: e.textContent.replace(/\s+/g, " ").trim(), top: e.classList.contains("is-top"), href: e.getAttribute("href") })));
    eq(acts.length, 1, "actions");
    has(acts[0].text, "Answer 1 introduction", "the action");
    eq(acts[0].top, true, "the top action is lit");
    eq(acts[0].href, "#intro-7", "where it goes");
  });
  await step("the Answer action scrolls to the offer's row and marks it", async () => {
    await page.click("#waiting .acct-action.is-top");
    await page.waitForSelector("#intro-7.is-attention");
    // the page scrolls smoothly, so the row arrives over a few frames
    await page.waitForFunction(() => { const r = document.getElementById("intro-7").getBoundingClientRect(); return r.top >= 0 && r.top < innerHeight; });
    eq(new URL(page.url()).hash, "#intro-7", "the address");
  });
  await step("the page's own links: a dot on Waiting on you, Account settings last, and no You or Users (plan 055)", async () => {
    const links = await page.$$eval("#acctNav a", (els) => els.map((e) => ({ text: e.textContent.trim(), href: e.getAttribute("href"), dot: !!e.querySelector(".acct-nav__dot") })));
    eq(links.map((l) => l.text), ["Your site", "Waiting on you", "Introductions", "Declarations", "Fees and standing", "Education", "Account settings"], "the links");
    eq(links.filter((l) => l.dot).map((l) => l.text), ["Waiting on you"], "the dotted link");
    eq(new URL(links.at(-1).href, page.url()).pathname, "/hub/account/settings/", "where Account settings goes");
  });
  await step("the Education tile says it is coming soon and offers the waitlist (Jeff Lewis, 10 December 2026)", async () => {
    eq((await page.textContent('#education [data-act="education"] .go')).trim(), "Coming soon: join the waitlist", "the button");
    if (SHOTS) await page.locator("#education").screenshot({ path: join(SHOTS, "account-education.png") });
  });
  await step("the banner offers Edit account or add users, to the settings page, and no picture buttons", async () => {
    has(await page.textContent("#profile a.acct-edit"), "Edit account or add users", "the link");
    eq(new URL(await page.getAttribute("#profile a.acct-edit", "href"), page.url()).pathname, "/hub/account/settings/", "where it goes");
    eq(await page.locator('#profile [data-act^="avatar"], #profile [data-act^="logo"]').count(), 0, "picture buttons on the banner");
  });
  await step("the Edit account link sits under the logo, lined up with its left edge", async () => {
    const pic = await page.locator("#acctPic").boundingBox();
    const btn = await page.locator("#profile a.acct-edit").boundingBox();
    eq(Math.round(btn.x), Math.round(pic.x), "the link's left edge");
    eq(btn.y >= pic.y + pic.height, true, "the link is below the logo");
  });
  await step("a resend the email provider refused says so, and gives the button back", async () => {
    world.api["POST /introductions/:id/resend"] = () => [502, { error: "send_failed" }];
    await page.click('[data-act="intro-resend"][data-intro="7"]');
    await page.waitForSelector("#introMsg-7:not([hidden])");
    has(await page.textContent("#introMsg-7"), "We could not send that just now.", "the message");
    eq(await page.isDisabled('[data-act="intro-resend"][data-intro="7"]'), false, "the button is disabled");
  });
  await step("a resend that worked says Sent again", async () => {
    world.api["POST /introductions/:id/resend"] = () => [200, { ok: true }];
    await page.click('[data-act="intro-resend"][data-intro="7"]');
    await page.waitForFunction(() => /Sent again/.test(document.getElementById("introMsg-7").textContent));
    eq(apiCalls(world, "POST /introductions/7/resend").length, 2, "resends sent");
  });
  clean(world, errors, "the account page");
  await context.close();

  area = "The account page (a closed introduction and a slow vocabulary)";
  {
    const closed = (id, ref, stage, role) => ({ id, ref, hub: "print", stage, seeker_request_id: 3, accepted_a_at: null, accepted_b_at: null,
      acceptance_expires_at: null, declined_at: null, created_at: new Date().toISOString(), role, introduced_at: null, counterpart: null });
    const world = newWorld({
      user: USER,
      hang: new Set(["GET /vocab", "GET /attributes"]),
      summary: Object.assign({}, EMPTY_SUMMARY, {
        org: { id: 41, name: "ZZ Walk Test Ltd", role: "owner", sub_status: "trial", founding: true, host_print: "approved", host_mill: "none", fee_exempt_note: null },
        site: { org_id: 41, name: "ZZ Walk Test Ltd", town: "Leeds", country: "United Kingdom", host_print: "approved", host_mill: "none",
          sub_status: "trial", founding: true, paused: false, removed: false, verified: true },
        introductions: [closed(21, "INT-0021", "dead", "provider"), closed(22, "INT-0022", "mystery_stage", "provider")],
        requests: [{ id: 3, ref: "PS-0050", hub: "print", material: "pa12_nylon12", quantity: 10, cadence: "once", status: "picked",
          created_at: new Date().toISOString(), no_match: false,
          picks: [{ introduction_id: 23, ref: "INTRO-0023", stage: "dead", card: { town: "Leeds", country: "United Kingdom", materials: ["pa12_nylon12"] } }] }],
        hubs_used: ["print"],
      }),
    });
    const { context, page, errors } = await visit(world);
    const t0 = Date.now();
    await page.goto(`${APEX}/hub/account/`);
    await step("with the vocabulary never answering, the account page still draws within a few seconds", async () => {
      await page.waitForSelector("#introductions .acct-card", { timeout: 6000 });
      const ms = Date.now() - t0;
      if (ms > 6000) throw new Error(`the page took ${ms} ms to draw`);
      has(await page.textContent("#introductions"), "INTRO-0023", "the request card");
      eq(apiCalls(world, "GET /vocab").filter((c) => c.query.hub === "mill").length, 0, "Mill vocabulary reads by a Print-only account");
    });
    await step("a closed introduction reads Closed: three steps done, the last a stop step, never Introduced (plan 052 review)", async () => {
      const chains = await page.$$eval("#introductions .status-chain", (ols) => ols.map((ol) => ({
        labels: [...ol.children].map((li) => li.textContent), classes: [...ol.children].map((li) => li.className.trim()) })));
      const closedChains = chains.filter((c) => c.labels[3] === "Closed");
      eq(closedChains.length, 2, "the closed chains (a provider row and a seeker pick)");
      for (const c of closedChains) eq(JSON.stringify(c.classes), JSON.stringify(["is-done", "is-done", "is-done", "is-stop"]), "a closed chain's classes");
      /* plan 106: a hub row is the introduction card, whose status is a line of its own; a stage the page does not know has none */
      const rows = await page.$$eval("#introductions .acct-row__meta", (els) => els.map((e) => ({ ref: e.querySelector("b").textContent, line: (e.querySelector(":scope > span") || { textContent: "" }).textContent })));
      const line = (ref) => (rows.find((r) => r.ref.includes(ref)) || { line: null }).line;
      eq(line("INT-0021"), "Closed.", "the closed provider row");
      eq(line("INT-0022"), "", "an unknown stage's line");
    });
    clean(world, errors, "the closed-introduction page");
    await context.close();
  }

  area = "The account page (an account that has done nothing yet)";
  {
    const world = newWorld({ user: USER, summary: Object.assign({}, EMPTY_SUMMARY) });
    const { context, page, errors } = await visit(world);
    await page.goto(`${APEX}/hub/account/`);
    await step("the page opens with Go to the home page under the title, and no More of the network (plan 110)", async () => {
      await page.waitForSelector("body[data-np-open]");
      await page.waitForSelector("#profile:not([hidden])");
      has(await page.textContent("#goHub"), "Go to the home page", "the button");
      eq(new URL(await page.getAttribute("#goHub", "href"), page.url()).href, `${APEX}/`, "where it goes");
      eq(await page.locator("#more").count(), 0, "More of the network sections");
      eq(apiCalls(world, "GET /opportunities/briefs").length, 0, "briefs reads");
    });
    await step("Waiting on you is its one open action, List your site or ask a hub, lit, and it leaves the page for the home page (plan 046, plan 055, plan 110)", async () => {
      await page.waitForSelector("#waiting:not([hidden])");
      eq(await page.evaluate(() => document.getElementById("profile").previousElementSibling.id), "goHub", "the banner sits beside the Go to the home page button");
      eq(await page.evaluate(() => document.querySelector(".acct-main .acct-section:not([hidden])").id), "waiting", "the first section of the reading column");
      eq(await page.locator("#acctNeeds").count(), 0, "the old Next step block");
      const links = await page.locator("#waiting .acct-action").all();
      eq(links.length, 1, "actions");
      has(await links[0].textContent(), "List your site, or ask a hub for what you need", "the action");
      eq(await links[0].getAttribute("class"), "acct-action is-top", "the one action is the lit one");
      eq(new URL(await links[0].getAttribute("href"), page.url()).href, `${APEX}/`, "where the line goes");
      has(await links[0].textContent(), "arrow_forward", "the trailing arrow");
      has(await page.textContent("#introductions"), "No introductions yet. Ask a hub for what you need, or list your site, and they appear here.", "the empty list");
    });
    clean(world, errors, "the new account's page");
    await context.close();
  }

  area = "The account page (nothing waiting)";
  {
    // Plan 055, decision 10: Waiting on you is never empty. A host with its
    // listing live and nothing due reads one line; a seeker with a request in
    // and nothing to answer reads the other.
    const host = newWorld({ user: USER, summary: Object.assign({}, EMPTY_SUMMARY, {
      org: { id: 41, name: "ZZ Walk Test Ltd", role: "owner", sub_status: "trial", host_print: "approved", host_mill: "none" },
      site: { org_id: 41, name: "ZZ Walk Test Ltd", town: "Leeds", country: "United Kingdom", host_print: "approved", host_mill: "none", verified: true },
      listings: [{ hub: "print", status: "live", live: { approved_at: "2026-10-01T09:00:00Z" } }],
      relationships: [{ introduction_id: 42, ref: "INTRO-0042", hub: "print", since: "2026-11-03T10:00:00Z", first_order_at: null },
        { introduction_id: 43, ref: "INTRO-0043", hub: "print", since: "2026-09-03T10:00:00Z", first_order_at: "2026-10-01" },
        { introduction_id: 44, ref: "INTRO-0044", hub: "opportunities", since: "2026-09-03T10:00:00Z", first_order_at: "2026-10-01" },
        { introduction_id: 45, ref: "INTRO-0045", hub: "opportunities", since: "2026-09-03T10:00:00Z", first_order_at: null }],
      open_strikes: [{ opened_at: "2026-11-16T09:00:00Z", cure_by: "2026-11-30", notes: "15 days after the month closed" }],
      hubs_used: ["print"],
    }) });
    const seeker = newWorld({ user: USER, summary: Object.assign({}, EMPTY_SUMMARY, {
      org: { id: 41, name: "ZZ Walk Test Ltd", role: "owner", sub_status: "none", host_print: "none", host_mill: "none" },
      requests: [{ id: 3, ref: "PS-0050", hub: "print", material: "pa12_nylon12", quantity: 10, cadence: "once", status: "open",
        created_at: "2026-10-03T09:00:00Z", no_match: false, picks: [] }],
      hubs_used: ["print"],
    }) });
    for (const [who, world, line] of [["a host", host, "Nothing waiting on you. Your listing is live; introductions appear below as they arrive."],
      ["a seeker", seeker, "Nothing waiting on you. Ask a hub for what you need when you are ready."]]) {
      const { context, page, errors } = await visit(world);
      await page.goto(`${APEX}/hub/account/`);
      await step(`${who} with nothing due reads the never-empty line, and the nav carries no dot`, async () => {
        await page.waitForSelector("#waiting:not([hidden])");
        eq((await page.textContent("#waiting .acct-quiet")).trim(), line, "the line");
        eq(await page.locator("#waiting .acct-action").count(), 0, "actions");
        eq(await page.locator("#acctNav .acct-nav__dot").count(), 0, "dots");
      });
      /* Plan 106: "Introduced customers" has gone (each introduction's fee year
         and first order are on its own card), and a host is never shown a
         strike (D27), whatever the worker still sends. Its score stays. */
      if (who === "a host") await step("a host's Fees and standing has its statements and its score, and no list of introduced customers or of strikes (plan 106)", async () => {
        await page.waitForSelector("#fees:not([hidden])");
        const subs = await page.$$eval("#fees .acct-sub", (els) => els.map((e) => e.textContent.trim()));
        eq(subs, ["Statements"], "the sub-headings");
        const text = await page.textContent("#fees");
        has(text, "Follow-through: not scored yet.", "the score line");
        has(text, "Fees appear here once a statement is issued.", "the empty statements");
        for (const gone of ["Introduced customers", "INTRO-0042", "The five fee years", "Relationship since"]) eq(text.includes(gone), false, `"${gone}"`);
        eq(/strike/i.test(await page.evaluate(() => document.body.innerText)), false, "the word strike anywhere on the page");
      });
      clean(world, errors, `${who}'s quiet page`);
      await context.close();
    }
  }

  area = "The account page (what waits on a host)";
  {
    const soon = new Date(Date.now() + 3 * 864e5).toISOString();
    const world = newWorld({ user: USER, summary: Object.assign({}, EMPTY_SUMMARY, {
      org: { id: 41, name: "ZZ Walk Test Ltd", role: "owner", sub_status: "trial", host_print: "approved", host_mill: "none" },
      site: { org_id: 41, name: "ZZ Walk Test Ltd", town: "Leeds", country: "United Kingdom", host_print: "approved", host_mill: "none", verified: true },
      introductions: [{ id: 7, ref: "INTRO-0007", hub: "print", stage: "awaiting_acceptance", seeker_request_id: 3, accepted_a_at: null,
        accepted_b_at: null, acceptance_expires_at: soon, declined_at: null, created_at: new Date().toISOString(), role: "provider", introduced_at: null }],
      offers: [{ introduction_id: 7, ref: "INTRO-0007", hub: "print", acceptance_expires_at: soon,
        request: { material: "pa12_nylon12", quantity: 40, cadence: "one_off", town: "Bristol", country: "United Kingdom" } }],
      declarations: { due_state: "none", history: [] },
      hubs_used: ["print"],
    }) });
    const { context, page, errors } = await visit(world);
    await page.goto(`${APEX}/hub/account/`);
    await step("Waiting on you lists the open action, lit, and nothing on the page asks anyone to confirm an order (plan 078)", async () => {
      await page.waitForSelector("#waiting:not([hidden])");
      const acts = await page.$$eval("#waiting .acct-action", (els) => els.map((e) => ({ text: e.querySelector("span:nth-child(2)").textContent.trim(), top: e.classList.contains("is-top") })));
      eq(acts.map((a) => a.text), ["Answer 1 introduction"], "the actions");
      eq(acts.map((a) => a.top), [true], "the top one is lit");
      eq(await page.locator('[data-act="line-confirm"], [data-act="line-query"], [data-act="waiting-confirm"]').count(), 0, "a confirm control");
      eq(/\bConfirm\b|to confirm/.test(await page.textContent(".acct-main")), false, "the word on the page");
      eq(await page.locator("#orders").count(), 0, "the old orders section");
      eq(await page.$$eval("#acctNav a", (els) => els.filter((e) => e.querySelector(".acct-nav__dot")).map((e) => e.textContent.trim())), ["Waiting on you"], "the dotted link");
    });
    clean(world, errors, "the page with an introduction to answer");
    await context.close();
  }

  area = "The account page (a listing that is not showing, plan 095)";
  {
    // The audit of 14 November 2026: a paused host read "Live since" with a
    // green dot, and a host hidden for an unpaid membership invoice was told
    // to email and "we will put it back". The page now tells the two apart.
    const hostWith = (site, extra) => newWorld({ user: USER, summary: Object.assign({}, EMPTY_SUMMARY, {
      org: { id: 41, name: "ZZ Walk Test Ltd", role: "owner", sub_status: "active", host_print: "approved", host_mill: "none" },
      site: Object.assign({ org_id: 41, name: "ZZ Walk Test Ltd", town: "Leeds", country: "United Kingdom", host_print: "approved", host_mill: "none",
        sub_status: "active", verified: true }, site),
      listings: [{ hub: "print", status: "live", live: { approved_at: "2026-10-01T09:00:00Z" } }],
      hubs_used: ["print"],
    }, extra || {}) });
    const payUrl = "https://api.nexpoint.co.uk/membership/pay/" + "ab".repeat(32);
    const invoice = { number: "INV-0042", amount_text: "£1,000", due_on: "2026-11-18", pay_url: payUrl };
    const PAUSED = "NexPoint has paused your listing, so nobody searching the hubs can see it. Email hello@nexpoint.co.uk and we will tell you why and what happens next.";
    const notShown = async (page) => {
      const row = await page.textContent("#profile .acct-list");
      eq(row.includes("Live since"), false, "the listing row reads Live since");
      has(row, "Approved 1 Oct 2026. Hidden from search for now.", "the listing row");
      eq(await page.locator("#profile .acct-dot.is-live").count(), 0, "green dots");
    };

    {
      const world = hostWith({ paused: true, paused_by_desk: true, hidden_unpaid: false });
      const { context, page, errors } = await visit(world);
      await page.goto(`${APEX}/hub/account/`);
      await step("a host NexPoint has paused reads the paused words, and its listing does not read as live", async () => {
        await page.waitForSelector("#profile .acct-notice");
        eq((await page.textContent("#profile .acct-notice")).trim(), PAUSED, "the notice");
        eq(await page.getAttribute("#profile .acct-notice a", "href"), "mailto:hello@nexpoint.co.uk", "the address is a link");
        eq(await page.locator("#profile a", { hasText: "View invoice and pay" }).count(), 0, "View invoice and pay buttons");
        eq((await page.textContent("#profile")).includes("we will put it back"), false, "the old advice");
        await notShown(page);
      });
      clean(world, errors, "the paused host's page");
      await context.close();
    }
    {
      const world = hostWith({ paused: true, paused_by_desk: false, hidden_unpaid: true, sub_status: "hidden" }, { membership_invoice: invoice });
      world.summary.org.sub_status = "hidden";
      const { context, page, errors } = await visit(world);
      await page.goto(`${APEX}/hub/account/`);
      await step("a host hidden for an unpaid membership invoice reads the red notice, and View invoice and pay goes to the link the worker sent", async () => {
        await page.waitForSelector("#profile .acct-notice");
        eq((await page.textContent("#profile .acct-notice")).trim(),
          "Your listing is hidden from the hubs because membership invoice INV-0042 for £1,000 is unpaid. Nothing has been deleted, and your listing comes back once the payment reaches us.", "the notice");
        const pay = page.locator("#profile a", { hasText: "View invoice and pay" });
        eq(await pay.count(), 1, "View invoice and pay buttons");
        eq(await page.locator("#profile a", { hasText: "Pay the invoice" }).count(), 0, "buttons with the old label");
        eq(await pay.getAttribute("href"), payUrl, "where the button goes");
        eq(await pay.getAttribute("target"), "_blank", "the button opens a new tab");
        has(await page.textContent("#profile"), "Paid already? A payment can take a few working days to reach us.", "the line under the button");
        eq((await page.textContent("#profile")).includes("we will put it back"), false, "the old advice");
        await notShown(page);
      });
      clean(world, errors, "the unpaid host's page");
      await context.close();
    }
    {
      // Follow-up of 14 November: a pay link that is not on the API address the
      // page talks to draws no button, though its path and token look right.
      const world = hostWith({ paused: true, paused_by_desk: false, hidden_unpaid: true, sub_status: "hidden" },
        { membership_invoice: { ...invoice, pay_url: "https://elsewhere.example/membership/pay/" + "ab".repeat(32) } });
      world.summary.org.sub_status = "hidden";
      const { context, page, errors } = await visit(world);
      await page.goto(`${APEX}/hub/account/`);
      await step("a pay link on another address draws no View invoice and pay button", async () => {
        await page.waitForSelector("#profile .acct-notice");
        has(await page.textContent("#profile .acct-notice"), "membership invoice INV-0042 for £1,000 is unpaid", "the notice");
        eq(await page.locator("#profile a", { hasText: "View invoice and pay" }).count(), 0, "View invoice and pay buttons");
      });
      clean(world, errors, "the unpaid host's page with a pay link elsewhere");
      await context.close();
    }
    {
      // A worker from before plan 095: paused is true for either reason, and
      // there are no new keys. The page works the pause out from what it has.
      const world = hostWith({ paused: true });
      const { context, page, errors } = await visit(world);
      await page.goto(`${APEX}/hub/account/`);
      await step("with a worker from before plan 095 (paused, no new keys), the paused words still show", async () => {
        await page.waitForSelector("#profile .acct-notice");
        eq((await page.textContent("#profile .acct-notice")).trim(), PAUSED, "the notice");
        await notShown(page);
      });
      clean(world, errors, "the paused host's page on an old worker");
      await context.close();
    }
    {
      const world = hostWith({ paused: false, paused_by_desk: false, hidden_unpaid: false });
      const { context, page, errors } = await visit(world);
      await page.goto(`${APEX}/hub/account/`);
      await step("a host with nothing wrong reads no notice, and its listing reads Live since", async () => {
        await page.waitForSelector("#profile .acct-list");
        eq(await page.locator("#profile .acct-notice").count(), 0, "notices");
        has(await page.textContent("#profile .acct-list"), "Live since 1 Oct 2026", "the listing row");
        eq(await page.locator("#profile .acct-dot.is-live").count(), 1, "green dots");
      });
      clean(world, errors, "the live host's page");
      await context.close();
    }
    // An invoice that is simply due (Will, 7 December 2026): one button,
    // "View invoice and pay", for every host, and nothing beside it. How the
    // invoice is paid, the account to pay and the reference are on the
    // invoice's own page, which the button opens.
    const NOT_SAID = ["is due by", "was due on", "waiting to be paid", "Paid monthly by card", "by bank transfer", "Stripe",
      "Sort code", "Account number", "payment reference", "Paid already?", "INV-0042", "£100", "£1,000"];
    const oneButton = async (page) => {
      await page.waitForSelector("#profile .acct-list");
      const pay = page.locator("#profile a", { hasText: "View invoice and pay" });
      eq(await pay.count(), 1, "View invoice and pay buttons");
      eq((await pay.textContent()).trim(), "View invoice and pay", "the button's words");
      eq(await pay.getAttribute("href"), payUrl, "where the button goes");
      eq(await pay.getAttribute("target"), "_blank", "the button opens a new tab");
      const text = await page.textContent("#profile");
      for (const gone of NOT_SAID) eq(text.includes(gone), false, `"${gone}" beside the button`);
      for (const old of ["Pay the invoice", "View the invoice and pay"]) eq(await page.locator("#profile a", { hasText: old }).count(), 0, `buttons reading ${old}`);
      eq(await page.locator("#profile .acct-notice").count(), 0, "red notices for an invoice that is only due");
      eq(await page.locator("#profile dl.lread").count(), 0, "bank accounts on the account page");
      eq(await page.locator('#profile a[href*="stripe"]').count(), 0, "links to the card payment page on the account page");
      has(await page.textContent("#profile .acct-list"), "Live since 1 Oct 2026", "the listing row");
    };
    {
      const world = hostWith({ paused: false, paused_by_desk: false, hidden_unpaid: false }, { membership_invoice: { ...invoice, amount_text: "£100",
        due_on: "2099-12-01", period: "monthly", pay: { method: "card", card_url: "https://buy.stripe.com/test_walk?client_reference_id=org-41" } } });
      const { context, page, errors } = await visit(world);
      await page.goto(`${APEX}/hub/account/`);
      await step("a live host with a monthly invoice due reads one button, View invoice and pay, and nothing about how it is paid", () => oneButton(page));
      clean(world, errors, "the host paying monthly by card");
      await context.close();
    }
    {
      const world = hostWith({ paused: false, paused_by_desk: false, hidden_unpaid: false }, { membership_invoice: { ...invoice,
        due_on: "2099-12-01", period: "annual", pay: { method: "bank", bank: SIGN_BANK_GBP, reference: "INV-0042" } } });
      const { context, page, errors } = await visit(world);
      await page.goto(`${APEX}/hub/account/`);
      await step("a live host with a yearly invoice due reads the same one button, with no account to pay and no reference", () => oneButton(page));
      clean(world, errors, "the host paying yearly by bank transfer");
      await context.close();
    }
    {
      // Overdue but not yet hidden: still only the button.
      const world = hostWith({ paused: false, paused_by_desk: false, hidden_unpaid: false }, { membership_invoice: { ...invoice, due_on: "2026-11-18", period: "annual" } });
      const { context, page, errors } = await visit(world);
      await page.goto(`${APEX}/hub/account/`);
      await step("a live host whose invoice is past its date reads the same one button until the listing is hidden", () => oneButton(page));
      clean(world, errors, "the host with an invoice past its date");
      await context.close();
    }
    // Back from the card page (Will, 7 December 2026: a lab that has paid
    // is not offered the button again). The card page returns the lab with
    // ?paid=card, a moment before the worker has heard of the payment.
    const JUST_PAID = "Thank you. Your card payment is being recorded, which can take a minute.";
    const summaries = (world) => apiCalls(world, "GET /account/summary").length;
    const backFromCard = async () => {
      const world = hostWith({ paused: false, paused_by_desk: false, hidden_unpaid: false }, { membership_invoice: { ...invoice, amount_text: "£100",
        due_on: "2099-12-01", period: "monthly" } });
      const { context, page, errors } = await visit(world);
      await page.clock.install();
      await page.goto(`${APEX}/hub/account/?paid=card`);
      await page.waitForSelector("#acctJustPaid");
      await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
      return { world, context, page, errors };
    };
    const askAgain = async (world, page) => {
      const before = summaries(world);
      await page.clock.runFor(5000);
      await until(() => summaries(world) > before, "the page asking whether the invoice is still owed");
      await settled(page);
    };
    {
      const { world, context, page, errors } = await backFromCard();
      await step("a lab just back from the card page is thanked and not offered the button, and the line goes once the worker has the payment", async () => {
        eq((await page.textContent("#acctJustPaid")).trim(), JUST_PAID, "the line");
        eq(await page.locator("#profile a", { hasText: "View invoice and pay" }).count(), 0, "View invoice and pay buttons");
        await askAgain(world, page);
        eq(await page.locator("#acctJustPaid").count(), 1, "the line while the invoice is still owed");
        world.summary.membership_invoice = null;
        await askAgain(world, page);
        await page.clock.runFor(100);
        await page.waitForSelector("#acctJustPaid", { state: "detached" });
        await page.waitForSelector("#profile .acct-list");
        eq(await page.locator("#profile a", { hasText: "View invoice and pay" }).count(), 0, "View invoice and pay buttons once it is paid");
        has(await page.textContent("#profile .acct-list"), "Live since 1 Oct 2026", "the listing row");
        const before = summaries(world);
        await page.clock.runFor(60000);
        await settled(page);
        return eq(summaries(world), before, "asks after the payment is in");
      });
      clean(world, errors, "the host back from the card page");
      await context.close();
    }
    {
      const { world, context, page, errors } = await backFromCard();
      await step("when no payment is heard of within a minute the button comes back, so an invoice that is owed can still be paid", async () => {
        for (let i = 0; i < 12; i += 1) {
          eq(await page.locator("#profile a", { hasText: "View invoice and pay" }).count(), 0, `View invoice and pay buttons before ask ${i + 1}`);
          await askAgain(world, page);
        }
        await page.clock.runFor(100);
        await page.waitForSelector("#profile a:has-text('View invoice and pay')");
        eq(await page.locator("#acctJustPaid").count(), 0, "the thank-you line");
        const before = summaries(world);
        await page.clock.runFor(60000);
        await settled(page);
        return eq(summaries(world), before, "asks after the minute");
      });
      clean(world, errors, "the host back from the card page with no payment heard of");
      await context.close();
    }
    // Paid from a date (monthly, a saved card): the account page's card set-up notice.
    const CARD_START = "Your membership starts on 1 March 2027. Nothing is taken today: your card is charged £100 on 1 March 2027, then each month.";
    const CARD_DONE = "Your card is set up. Your first payment of £100 is taken on 1 March 2027.";
    const withCard = (card_setup) => hostWith({ paused: false, paused_by_desk: false, hidden_unpaid: false }, { card_setup });
    {
      const world = withCard({ paid_from: "2027-03-01", done: false, settable: true });
      const { context, page, errors } = await visit(world);
      let checkout = 0;
      await context.route("https://checkout.stripe.com/**", (route) => { checkout++; return route.fulfill({ status: 200, contentType: "text/html", body: "<p>checkout</p>" }); });
      await page.goto(`${APEX}/hub/account/`);
      await step("a lab whose card is not set up reads when its membership starts, with one button and no invoice button", async () => {
        await page.waitForSelector("#acctCardStart");
        eq((await page.textContent("#acctCardStart")).trim(), CARD_START, "the words");
        eq((await page.textContent("#acctCardSetup")).trim(), "Set up your monthly card payment", "the button");
        eq(await page.locator("#profile button", { hasText: "Set up your monthly card payment" }).count(), 1, "buttons");
        eq(await page.locator("#profile a", { hasText: "View invoice and pay" }).count(), 0, "View invoice and pay buttons");
        eq((await page.textContent("#profile")).includes("Stripe"), false, "Stripe named");
      });
      await step("the button asks POST /account/card-setup and the page goes to the checkout address", async () => {
        world.api["POST /account/card-setup"] = () => [200, { ok: true, url: "https://checkout.stripe.com/c/pay/cs_walk" }];
        await page.click("#acctCardSetup");
        await until(() => apiCalls(world, "POST /account/card-setup").length === 1, "the ask");
        await page.waitForURL("https://checkout.stripe.com/c/pay/cs_walk");
        eq(checkout >= 1, true, "the checkout page was asked for");
      });
      clean(world, errors, "the host whose card is not set up");
      await context.close();
    }
    {
      const world = withCard({ paid_from: "2027-03-01", done: false, settable: true });
      const { context, page, errors } = await visit(world);
      await page.goto(`${APEX}/hub/account/`);
      await step("an address that is not the checkout page's is not followed, and the lab is told what to do", async () => {
        await page.waitForSelector("#acctCardSetup");
        world.api["POST /account/card-setup"] = () => [200, { ok: true, url: "https://evil.example/https://checkout.stripe.com/x" }];
        await page.click("#acctCardSetup");
        await page.waitForSelector('#acctCardMsg:text-is("That did not work. Open your account page and try again from there.")');
        eq(new URL(page.url()).origin, APEX, "where the page is");
        eq(await page.isDisabled("#acctCardSetup"), false, "the button comes back");
        world.api["POST /account/card-setup"] = () => [502, { error: "card_setup_failed" }];
        await page.click("#acctCardSetup");
        await page.waitForSelector('#acctCardMsg:text-is("That did not work. Open your account page and try again from there.")');
      });
      clean(world, errors, "the host refused a card page");
      await context.close();
    }
    {
      const world = withCard({ paid_from: "2027-03-01", done: true, settable: false });
      const { context, page, errors } = await visit(world);
      await page.goto(`${APEX}/hub/account/`);
      await step("a lab whose card is set up reads when its first payment is taken, with no button", async () => {
        await page.waitForSelector("#acctCardDone");
        eq((await page.textContent("#acctCardDone")).trim(), CARD_DONE, "the words");
        eq(await page.locator("#profile #acctCardSetup").count(), 0, "set-up buttons");
      });
      clean(world, errors, "the host with its card set up");
      await context.close();
    }
    {
      const world = withCard({ paid_from: "2027-03-01", done: false, settable: false });
      const { context, page, errors } = await visit(world);
      await page.goto(`${APEX}/hub/account/`);
      await step("a lab that can no longer set up a card reads that its first invoice comes on the day, with no button", async () => {
        await page.waitForSelector("#acctCardLater");
        eq((await page.textContent("#acctCardLater")).trim(), "Your membership starts on 1 March 2027. On that day we email you your first invoice, with a button that sets up your monthly card payment.", "the words");
        eq(await page.locator("#profile #acctCardSetup").count(), 0, "set-up buttons");
      });
      clean(world, errors, "the host too late for a card");
      await context.close();
    }
    {
      const world = withCard(null);
      const { context, page, errors } = await visit(world);
      await page.goto(`${APEX}/hub/account/`);
      await step("with no card_setup in the answer the page is today's: no card line, no button", async () => {
        await page.waitForSelector("#profile .acct-list");
        eq(await page.locator('#profile [id^="acctCard"]').count(), 0, "card lines");
      });
      clean(world, errors, "the host with no card set-up");
      await context.close();
    }
    {
      const world = withCard({ paid_from: "2027-03-01", done: false, settable: true });
      const { context, page, errors } = await visit(world);
      await page.clock.install();
      await page.goto(`${APEX}/hub/account/?card=setup`);
      await page.waitForSelector("#acctCardJust");
      await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
      await step("back from the card page the lab is thanked and not offered the button, and the line gives way once the card is recorded", async () => {
        eq((await page.textContent("#acctCardJust")).trim(), "Thank you. Your card is being recorded, which can take a minute.", "the line");
        eq(await page.locator("#acctCardSetup").count(), 0, "set-up buttons");
        await askAgain(world, page);
        eq(await page.locator("#acctCardJust").count(), 1, "the line while the card is not recorded");
        world.summary.card_setup = { paid_from: "2027-03-01", done: true, settable: false };
        await askAgain(world, page);
        await page.clock.runFor(100);
        await page.waitForSelector("#acctCardDone");
        eq((await page.textContent("#acctCardDone")).trim(), CARD_DONE, "the words");
        const before = summaries(world);
        await page.clock.runFor(60000);
        await settled(page);
        eq(summaries(world), before, "asks after the card is recorded");
      });
      clean(world, errors, "the host back from the card set-up");
      await context.close();
    }
  }

  area = "The account page (a first listing sent back for changes, plan 102)";
  {
    // R7-02: the decline leaves the hub's host state at applied, so the badge
    // read "Host application in review" and the row "Not listed" while the
    // email said to change the listing and send it back.
    const sentBack = (status) => newWorld({ user: USER, summary: Object.assign({}, EMPTY_SUMMARY, {
      org: { id: 41, name: "ZZ Walk Test Ltd", role: "owner", sub_status: "active", host_print: "applied", host_mill: "none" },
      site: { org_id: 41, name: "ZZ Walk Test Ltd", town: "Leeds", country: "United Kingdom", host_print: "applied", host_mill: "none",
        sub_status: "active", verified: false },
      listings: [{ hub: "print", status, live: null, pending: null }],
      hubs_used: ["print"],
    }) });
    {
      const world = sentBack("declined");
      const { context, page, errors } = await visit(world);
      await page.goto(`${APEX}/hub/account/`);
      await step("a first listing sent back reads Listing changes needed, the row says so, and the link reads Change your listing", async () => {
        await page.waitForSelector("#profile .acct-list");
        const text = await page.textContent("#profile");
        has(text, "Listing changes needed · 3D Print Hub", "the badge");
        has(text, "Changes needed. We have emailed what to change.", "the listing row");
        eq(text.includes("Host application in review"), false, "the old badge");
        eq(text.includes("Not listed"), false, "the old row");
        const link = page.locator("#profile .acct-row__actions a");
        eq(await link.count(), 1, "links on the row");
        eq((await link.textContent()).trim(), "Change your listing", "the link's words");
        eq(await link.getAttribute("href"), "https://printhub.nexpoint.co.uk/offer.html", "where the link goes");
        eq(await page.locator("#profile .acct-dot.is-live").count(), 0, "green dots");
        return eq(await page.locator("#profile .acct-dot.is-pending").count(), 0, "amber dots");
      });
      clean(world, errors, "the account page of a listing sent back");
      await context.close();
    }
    {
      const world = sentBack("pending");
      const { context, page, errors } = await visit(world);
      await page.goto(`${APEX}/hub/account/`);
      await step("a first listing that is waiting still reads Host application in review", async () => {
        await page.waitForSelector("#profile .acct-list");
        const text = await page.textContent("#profile");
        has(text, "Host application in review · 3D Print Hub", "the badge");
        eq(text.includes("Listing changes needed"), false, "the sent-back badge");
        eq(text.includes("Change your listing"), false, "the sent-back link");
        return has(text, "Pending review since", "the listing row");
      });
      clean(world, errors, "the account page of a listing that is waiting");
      await context.close();
    }
  }

  area = "The account page (the introduction email that did not go, plan 095)";
  {
    // The worker's summary says whether the email that gives both sides each
    // other's details went. Only the host's route can send it again.
    const INBOX = "The introduction is in your inbox; reply to all to carry on.";
    const hostRow = (release) => {
      const intro = { id: 12, ref: "INTRO-0012", hub: "print", stage: "introduced", seeker_request_id: 3, accepted_a_at: "2026-11-10T09:00:00Z",
        accepted_b_at: "2026-11-10T10:00:00Z", acceptance_expires_at: null, declined_at: null, created_at: "2026-11-09T09:00:00Z", role: "provider",
        introduced_at: "2026-11-10T10:00:00Z" };
      if (release !== undefined) intro.release = release;
      return newWorld({ user: USER, summary: Object.assign({}, EMPTY_SUMMARY, {
        org: { id: 41, name: "ZZ Walk Test Ltd", role: "owner", sub_status: "active", host_print: "approved", host_mill: "none" },
        site: { org_id: 41, name: "ZZ Walk Test Ltd", town: "Leeds", country: "United Kingdom", host_print: "approved", host_mill: "none", verified: true },
        introductions: [intro],
        hubs_used: ["print"],
      }) });
    };
    {
      const world = hostRow("failed");
      world.api["POST /introductions/:id/resend"] = () => [200, { ok: true }];
      const { context, page, errors } = await visit(world);
      await page.goto(`${APEX}/hub/account/`);
      const button = '#intro-12 [data-act="intro-resend"][data-intro="12"]';
      await step("a host whose introduction email did not go is told so, and offered Send the introduction email again", async () => {
        await page.waitForSelector("#intro-12");
        const row = await page.textContent("#intro-12");
        eq(row.includes("is in your inbox"), false, "the row says the email is in the inbox");
        has(row, "The email that gives you both each other's details did not go. Send it again with the button here, or email hello@nexpoint.co.uk and we will send it by hand.", "the row");
        eq(await page.locator(button).count(), 1, "buttons");
        eq((await page.textContent(button)).trim(), "Send the introduction email again", "the button");
      });
      await step("pressed again too soon after an attempt that did not go, it says so and never says Sent (follow-up of 14 November)", async () => {
        world.api["POST /introductions/:id/resend"] = () => [429, { error: "too_soon" }];
        await page.click(button);
        await page.waitForSelector("#introMsg-12:not([hidden])");
        eq((await page.textContent("#introMsg-12")).trim(), "We tried a moment ago. Try again in two minutes.", "the message");
        eq(await page.isDisabled(button), false, "the button is disabled");
        world.api["POST /introductions/:id/resend"] = () => [200, { ok: true }];
      });
      await step("pressing it posts the resend for that introduction and says Sent again", async () => {
        // What the worker says once the email has gone.
        world.summary.introductions[0].release = "sent";
        await page.click(button);
        await page.waitForFunction(() => /Sent again/.test(document.getElementById("introMsg-12").textContent));
        eq(apiCalls(world, "POST /introductions/12/resend").length, 2, "resends sent");
        eq(await page.isDisabled(button), true, "the button is spent");
      });
      await step("then the account is read again, and the row stops saying the email did not go (follow-up of 14 November)", async () => {
        await until(() => apiCalls(world, "GET /account/summary").length >= 2, "the second summary read");
        await page.waitForFunction(() => /is in your inbox/.test((document.getElementById("intro-12") || {}).textContent || ""));
        const row = await page.textContent("#intro-12");
        eq(row.includes("did not go"), false, "the row still says did not go");
        eq(await page.locator(button).count(), 0, "buttons");
      });
      clean(world, errors, "the host's page with an email that did not go");
      await context.close();
    }
    for (const [what, release] of [["went", "sent"], ["is not reported (a worker from before plan 095)", undefined]]) {
      const world = hostRow(release);
      const { context, page, errors } = await visit(world);
      await page.goto(`${APEX}/hub/account/`);
      await step(`a host whose introduction email ${what} reads the inbox line as before, with no button`, async () => {
        await page.waitForSelector("#intro-12");
        has(await page.textContent("#intro-12"), INBOX, "the row");
        eq(await page.locator('#intro-12 [data-act="intro-resend"]').count(), 0, "buttons");
      });
      clean(world, errors, `the host's page with an email that ${what}`);
      await context.close();
    }
    {
      const world = hostRow("waiting");
      const { context, page, errors } = await visit(world);
      await page.goto(`${APEX}/hub/account/`);
      await step("a host whose introduction email is still on its way reads that, with no button", async () => {
        await page.waitForSelector("#intro-12");
        const row = await page.textContent("#intro-12");
        has(row, "The introduction email is on its way.", "the row");
        eq(row.includes("is in your inbox"), false, "the row says the email is in the inbox");
        eq(await page.locator('#intro-12 [data-act="intro-resend"]').count(), 0, "buttons");
      });
      clean(world, errors, "the host's page with an email on its way");
      await context.close();
    }
    {
      // The seeker's side (decision D5): told the truth, with no button.
      const world = newWorld({ user: USER, summary: Object.assign({}, EMPTY_SUMMARY, {
        org: { id: 41, name: "ZZ Walk Test Ltd", role: "owner", sub_status: "none", host_print: "none", host_mill: "none" },
        introductions: [{ id: 9, ref: "INTRO-0009", hub: "print", stage: "introduced", seeker_request_id: 3, accepted_a_at: "2026-11-10T09:00:00Z",
          accepted_b_at: "2026-11-10T10:00:00Z", acceptance_expires_at: null, declined_at: null, created_at: "2026-11-09T09:00:00Z", role: "seeker",
          introduced_at: "2026-11-10T10:00:00Z", release: "failed" }],
        requests: [{ id: 3, ref: "PS-0050", hub: "print", material: "pa12_nylon12", quantity: 10, cadence: "once", status: "picked",
          created_at: "2026-11-09T09:00:00Z", no_match: false,
          picks: [{ introduction_id: 9, ref: "INTRO-0009", stage: "introduced", card: { town: "Derby", country: "United Kingdom", materials: ["pa12_nylon12"] } }] }],
        hubs_used: ["print"],
      }) });
      const { context, page, errors } = await visit(world);
      await page.goto(`${APEX}/hub/account/`);
      await step("the seeker of an introduction whose email did not go is told NexPoint will send it, and has no button", async () => {
        await page.waitForSelector("#introductions .acct-pick");
        const text = await page.textContent("#introductions");
        has(text, "The email with each other's details has not gone yet. NexPoint has been told and will send it.", "the pick");
        eq(text.includes("is in your inbox"), false, "the page says the email is in the inbox");
        eq(await page.locator('#introductions [data-act="intro-resend"]').count(), 0, "buttons");
      });
      clean(world, errors, "the seeker's page with an email that did not go");
      await context.close();
    }
    {
      // Follow-up of 14 November: "unrecorded" is no attempt on the log at all,
      // so nothing says NexPoint was told. The host can still send it again;
      // the seeker keeps the line it read before, with no such claim.
      const world = hostRow("unrecorded");
      const { context, page, errors } = await visit(world);
      await page.goto(`${APEX}/hub/account/`);
      await step("a host whose introduction email has no record of a send is offered Send the introduction email again", async () => {
        await page.waitForSelector("#intro-12");
        eq(await page.locator('#intro-12 [data-act="intro-resend"][data-kind="release"]').count(), 1, "buttons");
        eq((await page.textContent("#intro-12")).includes("is in your inbox"), false, "the row says the email is in the inbox");
      });
      clean(world, errors, "the host's page with an email that has no record");
      await context.close();
    }
    {
      const world = newWorld({ user: USER, summary: Object.assign({}, EMPTY_SUMMARY, {
        org: { id: 41, name: "ZZ Walk Test Ltd", role: "owner", sub_status: "none", host_print: "none", host_mill: "none" },
        introductions: [{ id: 9, ref: "INTRO-0009", hub: "print", stage: "introduced", seeker_request_id: 3, accepted_a_at: "2026-11-10T09:00:00Z",
          accepted_b_at: "2026-11-10T10:00:00Z", acceptance_expires_at: null, declined_at: null, created_at: "2026-11-09T09:00:00Z", role: "seeker",
          introduced_at: "2026-11-10T10:00:00Z", release: "unrecorded" }],
        requests: [{ id: 3, ref: "PS-0050", hub: "print", material: "pa12_nylon12", quantity: 10, cadence: "once", status: "picked",
          created_at: "2026-11-09T09:00:00Z", no_match: false,
          picks: [{ introduction_id: 9, ref: "INTRO-0009", stage: "introduced", card: { town: "Derby", country: "United Kingdom", materials: ["pa12_nylon12"] } }] }],
        hubs_used: ["print"],
      }) });
      const { context, page, errors } = await visit(world);
      await page.goto(`${APEX}/hub/account/`);
      await step("the seeker of an introduction with no record of a send keeps its earlier line, and is never told NexPoint has been told", async () => {
        await page.waitForSelector("#introductions .acct-pick");
        const text = await page.textContent("#introductions");
        has(text, INBOX, "the pick");
        eq(text.includes("NexPoint has been told"), false, "the page says NexPoint has been told");
        eq(await page.locator('#introductions [data-act="intro-resend"]').count(), 0, "buttons");
      });
      clean(world, errors, "the seeker's page with an email that has no record");
      await context.close();
    }
  }
}

/* The account's logo (plan 055, decision 25; once the profile picture of plan
   052 task 3.5): added, changed and removed on the settings page, and shown
   where the monogram was on both pages. The settings page crops to a square
   and sends a JPEG; the worker answers a signed link, here a data: URL so the
   logo really draws without reaching past the stubs. */
const PIXEL_PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const PIXEL_URL = `data:image/png;base64,${PIXEL_PNG}`;
/* Complete your profile (Will, 15 December 2026; the GOS Labs call of 10
   December): a host's logo, its site on the map and a colleague, each ticked
   from what the page reads, and the card gone once all three are done. */
async function walkProfileSetup() {
  area = "The account page (Complete your profile)";
  const reads = (page, selector) => page.evaluate((s) => {
    const n = document.querySelector(s);
    return n ? n.textContent.replace(/\s+/g, " ").trim() : "";
  }, selector);
  const bothSizes = async (page, name, selector) => {
    if (!SHOTS) return;
    for (const [size, viewport] of [["desktop", { width: 1280, height: 900 }], ["phone", { width: 375, height: 760 }]]) {
      await page.setViewportSize(viewport);
      await page.evaluate(() => document.fonts && document.fonts.ready);
      if (selector) await page.locator(selector).first().evaluate((n) => n.scrollIntoView({ block: "start" })).catch(() => {});
      await page.waitForTimeout(900);
      await page.screenshot({ path: join(SHOTS, `${name}-${size}.png`) });
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.waitForTimeout(200);
  };
  const HOST_SUMMARY = (site) => Object.assign({}, EMPTY_SUMMARY, {
    org: { id: 41, name: "ZZ Walk Test Ltd", role: "owner", sub_status: "active", founding: false, host_print: "approved", host_mill: "none", fee_exempt_note: null },
    site: Object.assign({ org_id: 41, name: "ZZ Walk Test Ltd", town: "Leeds", country: "United Kingdom", host_print: "approved", host_mill: "none",
      sub_status: "active", founding: false, paused: false, removed: false, verified: true, on_map: true }, site),
    listings: [{ hub: "print", status: "live", live: { approved_at: "2026-12-01T09:00:00Z" } }],
    hubs_used: ["print"],
  });
  const rows = (page) => page.$$eval("#acctSetup .acct-setup__item", (els) => els.map((e) => ({
    title: e.querySelector("b").textContent, done: e.classList.contains("is-done"),
    link: e.querySelector("a") ? [e.querySelector("a").textContent, e.querySelector("a").getAttribute("href")] : null })));
  {
    const world = newWorld({ user: USER, summary: HOST_SUMMARY({ on_map: false }) });
    const { context, page, errors } = await visit(world);
    await page.goto(`${APEX}/hub/account/`);
    await step("a new host is shown what is left: its logo, its site on the map and a colleague, each with the way to do it", async () => {
      await page.waitForSelector("#acctSetup:not([hidden])");
      eq(await reads(page, "#acctSetup h3"), "Complete your profile", "the heading");
      eq(await reads(page, "#acctSetup .acct-setup__count"), "0 of 3 done", "the count");
      eq(await rows(page), [
        { title: "Your logo", done: false, link: ["Add your logo", "settings/#logo"] },
        { title: "Your site on the map", done: false, link: ["Add your location", "https://printhub.nexpoint.co.uk/offer.html"] },
        { title: "A colleague on the account", done: false, link: ["Add a colleague", "settings/#users"] },
      ], "the three lines");
      await bothSizes(page, "account-setup");
    });
    clean(world, errors, "Complete your profile, nothing done");
    await context.close();
  }
  {
    const world = newWorld({ user: USER, summary: HOST_SUMMARY({}), invites: [{ id: 3, email: "orders@example.com",
      created_at: "2026-12-14T09:00:00Z", expires_at: "2026-12-21T09:00:00Z" }] });
    const { context, page, errors } = await visit(world);
    await page.goto(`${APEX}/hub/account/`);
    await step("what is done is ticked: a site on the map, and a colleague invited", async () => {
      await page.waitForSelector("#acctSetup:not([hidden])");
      eq(await reads(page, "#acctSetup .acct-setup__count"), "2 of 3 done", "the count");
      eq((await rows(page)).map((r) => [r.title, r.done]), [["Your logo", false], ["Your site on the map", true], ["A colleague on the account", true]], "the ticks");
    });
    clean(world, errors, "Complete your profile, two done");
    await context.close();
  }
  {
    const world = newWorld({ user: USER, summary: HOST_SUMMARY({}), logo: PIXEL_URL, users: [
      { user_id: USER.id, name: USER.name, email: USER.email, role: "owner", confirmed: true, joined_at: "2026-10-01T09:00:00Z", you: true },
      { user_id: "u-2", name: "ZZ Colleague", email: "colleague@example.com", role: "member", confirmed: true, joined_at: "2026-12-10T09:00:00Z", you: false }] });
    const { context, page, errors } = await visit(world);
    await page.goto(`${APEX}/hub/account/`);
    await step("a host with all three done is shown no card", async () => {
      await page.waitForSelector("#profile:not([hidden])");
      await until(() => apiCalls(world, "GET /account/invites").length === 1, "the invites read");
      await page.waitForTimeout(150);
      eq(await page.isHidden("#acctSetup"), true, "the card");
    });
    clean(world, errors, "Complete your profile, all done");
    await context.close();
  }
  {
    const world = newWorld({ user: USER, summary: Object.assign(HOST_SUMMARY({}), {
      org: { id: 41, name: "ZZ Walk Test Ltd", role: "owner", sub_status: "none", host_print: "applied", host_mill: "none" },
      site: { org_id: 41, name: "ZZ Walk Test Ltd", town: "Leeds", country: "United Kingdom", host_print: "applied", host_mill: "none", on_map: false },
      listings: [{ hub: "print", status: "pending", pending: { submitted_at: "2026-12-14T09:00:00Z" } }] }) });
    const { context, page, errors } = await visit(world);
    await page.goto(`${APEX}/hub/account/`);
    await step("a lab still in review, or a buyer, is shown no card", async () => {
      await page.waitForSelector("#profile:not([hidden])");
      await page.waitForTimeout(150);
      eq(await page.isHidden("#acctSetup"), true, "the card");
      eq(apiCalls(world, "GET /account/users").length, 0, "users read for the card");
    });
    clean(world, errors, "Complete your profile, in review");
    await context.close();
  }
}

/* The Membership section (Projects task 356, Will, 15 December 2026): a host
   sees its plan, how it pays, when it starts or next falls due, and every
   membership invoice, newest first, with View invoice and pay on an unpaid
   one only. It sits after Fees and standing and links across to it; changing
   the plan or cancelling is through the desk. */
async function walkMembership() {
  area = "The account page (Membership)";
  const PAY = "https://api.nexpoint.co.uk/membership/pay/" + "cd".repeat(32);
  const text = (page, selector) => page.evaluate((sel) => {
    const n = document.querySelector(sel);
    return n ? n.textContent.replace(/\s+/g, " ").trim() : "";
  }, selector);
  const rowsOf = (page) => page.$$eval("#membership .acct-row", (els) => els.map((e) => ({
    title: e.querySelector(".acct-row__meta b").textContent.trim(),
    meta: e.querySelector(".acct-row__meta > span").textContent.trim(),
    pill: e.querySelector(".acct-pill") ? e.querySelector(".acct-pill").textContent.trim() : "",
    amount: e.querySelector(".acct-amount") ? e.querySelector(".acct-amount").textContent.trim() : "",
    pay: e.querySelector("a.btn") ? [e.querySelector("a.btn").textContent.trim(), e.querySelector("a.btn").getAttribute("href"),
      e.querySelector("a.btn").getAttribute("target")] : null })));
  const navLinks = (page) => page.$$eval("#acctNav a", (els) => els.map((e) => e.textContent.trim()));
  const host = (membership, over = {}) => newWorld({ user: USER, summary: Object.assign({}, EMPTY_SUMMARY, {
    org: { id: 41, name: "ZZ Walk Test Ltd", role: "owner", sub_status: "active", host_print: "approved", host_mill: "none" },
    site: { org_id: 41, name: "ZZ Walk Test Ltd", town: "Leeds", country: "United Kingdom", host_print: "approved", host_mill: "none",
      sub_status: "active", verified: true, on_map: true },
    listings: [{ hub: "print", status: "live", live: { approved_at: "2026-10-01T09:00:00Z" } }],
    hubs_used: ["print"], membership,
  }, over) });

  {
    const world = host({ period: "monthly", amount_text: "£100", method: "card", status: "up_to_date", starts_on: null,
      next_payment_on: "2026-12-16", renews_on: null, card_saved: true, invoices: [
        { number: "INV-0040", period: "monthly", period_start: "2026-12-01", period_end: "2027-01-01", amount_text: "£100",
          state: "card", paid_on: null, due_on: "2026-12-30", card_on: "2026-12-16", pay_url: null },
        { number: "INV-0031", period: "monthly", period_start: "2026-11-01", period_end: "2026-12-01", amount_text: "£100",
          state: "paid", paid_on: "2026-11-01", due_on: "2026-11-15", card_on: null, pay_url: null },
      ] });
    const { context, page, errors } = await visit(world);
    await page.goto(`${APEX}/hub/account/`);
    await step("a monthly card lab sees its plan, its next charge, a paid month and the month the card takes, with nothing to pay", async () => {
      await page.waitForSelector("#membership:not([hidden])");
      eq(await text(page, "#membership h2"), "Membership", "the heading");
      eq(await text(page, "#membership .hint"), "£100 a month, paid by card.", "the plan line");
      has(await text(page, "#membership"), "Your next payment of £100 is taken by card on or about 16 December 2026.", "the next charge");
      eq(await rowsOf(page), [
        { title: "December 2026", meta: "Invoice INV-0040 · taken by card on 16 December 2026", pill: "Taken by card", amount: "£100", pay: null },
        { title: "November 2026", meta: "Invoice INV-0031 · paid 1 November 2026", pill: "Paid", amount: "£100", pay: null },
      ], "the invoices, newest first");
      eq(await page.locator("#membership a", { hasText: "View invoice and pay" }).count(), 0, "pay buttons");
    });
    await step("the section sits after Fees and standing, in the page and in the rail, and links across to it", async () => {
      eq(await page.evaluate(() => { const f = document.getElementById("fees"); return !!f && f.nextElementSibling === document.getElementById("membership"); }),
        true, "Membership straight after Fees and standing");
      const links = await navLinks(page);
      eq(links.indexOf("Membership"), links.indexOf("Fees and standing") + 1, "the rail's order");
      eq(await page.getAttribute("#membership a[href='#fees']", "href"), "#fees", "the link to Fees and standing");
      eq(await page.$$eval("#acctNav a", (els) => els.filter((e) => e.querySelector(".acct-nav__dot")).map((e) => e.textContent.trim())), [],
        "dotted links with nothing owed");
    });
    await step("changing the plan or cancelling is one quiet line, and its link opens Talk to the desk", async () => {
      has(await text(page, "#membership"), "To move between monthly and yearly, or to cancel, talk to the desk.", "the line");
      await page.click("#membership [data-act='desk']");
      // signed in, the header's Talk to the desk opens the account's message box; this link opens the same
      await page.waitForSelector("#npAccountOverlay.open #npAccountContent h2");
      eq(await text(page, "#npAccountContent h2"), "Talk to the desk", "the box that opens");
      has(await text(page, "#npAccountContent"), "Your message goes to the NexPoint desk", "the box's line");
      eq(new URL(page.url()).hash, "", "the page's address is left alone");
      await page.keyboard.press("Escape");
    });
    // Change your card (task 356, line #660): Stripe's own page, for the account's own card.
    let portal = 0;
    await context.route("https://billing.stripe.com/**", (route) => { portal++; return route.fulfill({ status: 200, contentType: "text/html", body: "<p>portal</p>" }); });
    await step("a monthly lab whose card is saved is offered Change your card; a refusal says to talk to the desk, and the page stays", async () => {
      await page.waitForSelector("#membership:not([hidden])");
      eq((await page.textContent("#membership [data-act='card-change']")).trim(), "Change your card", "the button");
      world.api["POST /account/card-change"] = () => [502, { error: "card_change_failed" }];
      await page.click("#membership [data-act='card-change']");
      await page.waitForFunction(() => document.getElementById("memberCardMsg").textContent.trim() !== "");
      eq(await text(page, "#memberCardMsg"), "That did not work. Talk to the desk and we will change it for you.", "the line");
      eq(new URL(page.url()).pathname, "/hub/account/", "the page");
      eq(await page.isEnabled("#membership [data-act='card-change']"), true, "the button, ready again");
      eq(await text(page, "#membership [data-act='card-change']"), "Change your card", "the button's words");
      eq(apiCalls(world, "POST /account/card-change").length, 1, "calls");
      eq(JSON.stringify(apiCalls(world, "POST /account/card-change")[0].body || {}), "{}", "what the page sends (never a customer)");
    });
    await step("an address that is not Stripe's billing page is never followed", async () => {
      world.api["POST /account/card-change"] = () => [200, { ok: true, url: "https://elsewhere.example/https://billing.stripe.com/p/x" }];
      await page.click("#membership [data-act='card-change']");
      await until(() => apiCalls(world, "POST /account/card-change").length === 2, "the second call");
      await page.waitForFunction(() => document.getElementById("memberCardMsg").textContent.trim() !== ""
        && !document.querySelector("#membership [data-act='card-change']").disabled);
      eq(await text(page, "#memberCardMsg"), "That did not work. Talk to the desk and we will change it for you.", "the line");
      eq(new URL(page.url()).pathname, "/hub/account/", "the page");
      eq(portal, 0, "visits to Stripe");
    });
    await step("Change your card goes to Stripe's billing page the worker answers", async () => {
      world.api["POST /account/card-change"] = () => [200, { ok: true, url: "https://billing.stripe.com/p/session/walk_1" }];
      await page.click("#membership [data-act='card-change']");
      await page.waitForURL("https://billing.stripe.com/p/session/walk_1");
      eq(portal, 1, "visits to Stripe");
    });
    clean(world, errors, "a monthly card lab's Membership");
    await context.close();
  }
  {
    const world = host({ period: "annual", amount_text: "£1,000", method: "invoice", status: "due", starts_on: null,
      next_payment_on: null, renews_on: "2027-12-01", card_saved: false, invoices: [
        { number: "INV-0042", period: "annual", period_start: "2026-12-01", period_end: "2027-12-01", amount_text: "£1,000",
          state: "due", paid_on: null, due_on: "2026-12-15", card_on: null, pay_url: PAY },
        { number: "INV-0010", period: "annual", period_start: "2025-12-01", period_end: "2026-12-01", amount_text: "£1,000",
          state: "paid", paid_on: "2025-12-05", due_on: "2025-12-15", card_on: null, pay_url: null },
      ] }, { membership_invoice: { number: "INV-0042", amount_text: "£1,000", due_on: "2026-12-15", pay_url: PAY, period: "annual" } });
    const { context, page, errors } = await visit(world);
    await page.goto(`${APEX}/hub/account/`);
    await step("a yearly lab with one unpaid invoice sees Due by and View invoice and pay on that invoice alone, to the existing pay route", async () => {
      await page.waitForSelector("#membership:not([hidden])");
      eq(await text(page, "#membership .hint"), "£1,000 a year, paid by invoice.", "the plan line");
      has(await text(page, "#membership"), "Your membership renews on 1 December 2027, when the invoice for the next year comes.", "the renewal");
      eq(await rowsOf(page), [
        { title: "1 December 2026 to 30 November 2027", meta: "Invoice INV-0042 · due by 15 December 2026", pill: "Due by 15 Dec", amount: "£1,000",
          pay: ["View invoice and pay", PAY, "_blank"] },
        { title: "1 December 2025 to 30 November 2026", meta: "Invoice INV-0010 · paid 5 December 2025", pill: "Paid", amount: "£1,000", pay: null },
      ], "the invoices");
      eq(await page.$$eval("#acctNav a", (els) => els.filter((e) => e.querySelector(".acct-nav__dot")).map((e) => e.textContent.trim())),
        ["Membership"], "the dotted link");
      eq(await page.locator("#membership [data-act='card-change']").count(), 0, "Change your card for a lab paying by invoice");
    });
    await step("an overdue invoice reads Overdue, and a pay link off the API's own address is never drawn", async () => {
      world.summary.membership = Object.assign({}, world.summary.membership, { status: "overdue", invoices: [
        Object.assign({}, world.summary.membership.invoices[0], { state: "overdue", due_on: "2026-12-10" }),
        Object.assign({}, world.summary.membership.invoices[0], { number: "INV-0043", state: "due",
          pay_url: "https://elsewhere.example/membership/pay/" + "cd".repeat(32) })] });
      await page.reload();
      await page.waitForSelector("#membership:not([hidden])");
      const rows = await rowsOf(page);
      eq([rows[0].meta, rows[0].pill, rows[0].pay && rows[0].pay[1]], ["Invoice INV-0042 · was due by 10 December 2026", "Overdue", PAY], "the overdue row");
      eq(rows[1].pay, null, "a button to another address");
    });
    clean(world, errors, "a yearly lab's Membership");
    await context.close();
  }
  {
    const world = host({ period: "monthly", amount_text: "£100", method: "card", status: "not_started", starts_on: "2027-03-01",
      next_payment_on: null, renews_on: null, card_saved: false, invoices: [] }, {
      org: { id: 41, name: "ZZ Walk Test Ltd", role: "owner", sub_status: "none", host_print: "applied", host_mill: "none" },
      site: { org_id: 41, name: "ZZ Walk Test Ltd", town: "Leeds", country: "United Kingdom", host_print: "applied", host_mill: "none", on_map: true },
      listings: [{ hub: "print", status: "pending", pending: { submitted_at: "2026-12-14T09:00:00Z" } }] });
    const { context, page, errors } = await visit(world);
    await page.goto(`${APEX}/hub/account/`);
    await step("a lab not billed yet sees its plan and the day it starts, with nothing owed and nothing to pay", async () => {
      await page.waitForSelector("#membership:not([hidden])");
      eq(await text(page, "#membership .hint"), "£100 a month, paid by card.", "the plan line");
      has(await text(page, "#membership"), "Your membership starts on 1 March 2027. Nothing is owed until then.", "the start");
      has(await text(page, "#membership .acct-empty"), "Your membership invoices appear here once the first one is raised.", "the empty list");
      eq(await page.locator("#membership a.btn").count(), 0, "pay buttons");
      // Fees and standing is not on this page yet, so nothing links to it
      eq(await page.isHidden("#fees"), true, "Fees and standing");
      eq(await page.locator("#membership a[href='#fees']").count(), 0, "links to a hidden section");
      eq(await page.locator("#membership [data-act='card-change']").count(), 0, "Change your card with no card saved");
    });
    clean(world, errors, "a lab not billed yet");
    await context.close();
  }
  {
    const world = newWorld({ user: USER, summary: Object.assign({}, EMPTY_SUMMARY, {
      org: { id: 52, name: "ZZ Buyer Ltd", role: "owner", sub_status: "none", host_print: "none", host_mill: "none" },
      site: { org_id: 52, name: "ZZ Buyer Ltd", town: "Bristol", country: "United Kingdom", host_print: "none", host_mill: "none" },
    }) });
    const { context, page, errors } = await visit(world);
    await page.goto(`${APEX}/hub/account/`);
    await step("an account that is not a host has no Membership section, and no link to one", async () => {
      await page.waitForSelector("#profile:not([hidden])");
      await page.waitForSelector("#acctNav:not([hidden])");
      eq(await page.isHidden("#membership"), true, "the section");
      eq((await navLinks(page)).includes("Membership"), false, "a Membership link in the rail");
    });
    clean(world, errors, "a buyer's page");
    await context.close();
  }
}

async function walkLogo() {
  area = "The account settings page: the logo";
  const world = newWorld({ user: USER });
  const { context, page, errors } = await visit(world);
  await page.goto(`${APEX}/hub/account/settings/`);
  await step("the settings page opens with its heading, its lede and the way back, and no dashboard or map script", async () => {
    await page.waitForSelector("body[data-np-open]");
    has(await page.textContent("h1"), "Account settings", "the heading");
    has(await page.textContent(".acct-head p"), "The account's logo, your own details, and who signs in.", "the lede");
    eq(new URL(await page.getAttribute("#backToAccount", "href"), page.url()).pathname, "/hub/account/", "where Back to your account goes");
    eq(await page.$$eval("script[src]", (els) => els.map((e) => e.getAttribute("src")).filter((s) => /dashboard|leaflet|match-map/.test(s))), [], "scripts the page has no use for");
  });
  await step("with no logo the Logo card shows the monogram and offers Add a logo", async () => {
    await page.waitForSelector("#logo:not([hidden])");
    await until(() => apiCalls(world, "GET /account/logo").length === 1, "the logo read");
    has(await page.textContent("#logo .hint"), "Shown on your account for everyone who signs in to it.", "the hint");
    eq((await page.textContent("#logo .acct-mono")).trim(), "ZW", "the monogram");
    eq(await page.locator("#logo img.acct-mono").count(), 0, "logos");
    has(await page.textContent('[data-act="logo-pick"]'), "Add a logo", "the button");
    return await page.isHidden('[data-act="logo-remove"]');
  });
  await step("a file the worker refuses says so, and the monogram stays", async () => {
    world.api["POST /account/logo"] = () => [400, { error: "not_an_image" }];
    await page.setInputFiles("#logoFile", { name: "logo.png", mimeType: "image/png", buffer: Buffer.from(PIXEL_PNG, "base64") });
    await page.waitForSelector("#logoMsg:not([hidden])");
    has(await page.textContent("#logoMsg"), "Choose a PNG or JPEG picture.", "the message");
    return (await page.locator("#logo img.acct-mono").count()) === 0;
  });
  await step("a logo chosen is sent once, squared as a JPEG, and replaces the monogram", async () => {
    world.api["POST /account/logo"] = (w) => { w.logo = PIXEL_URL; return [200, { ok: true, url: PIXEL_URL, expires_in: 60 }]; };
    await page.setInputFiles("#logoFile", { name: "logo.png", mimeType: "image/png", buffer: Buffer.from(PIXEL_PNG, "base64") });
    await page.waitForSelector("#logo img.acct-mono");
    const sent = apiCalls(world, "POST /account/logo");
    eq(sent.length, 2, "uploads (the refused one and this one)");
    has(String(sent[1].body && sent[1].body.image).slice(0, 23), "data:image/jpeg;base64,", "what was sent");
    eq(await page.getAttribute("#logo img.acct-mono", "src"), PIXEL_URL, "the logo shown");
    eq(await page.evaluate(() => document.querySelector("#logo img.acct-mono").naturalWidth), 1, "the logo drew");
    has(await page.textContent('[data-act="logo-pick"]'), "Change logo", "the button");
    return await page.isVisible('[data-act="logo-remove"]');
  });
  await step("Remove logo asks the worker once and puts the monogram back", async () => {
    world.api["POST /account/logo/remove"] = (w) => { w.logo = null; return [200, { ok: true }]; };
    await page.click('[data-act="logo-remove"]');
    await page.waitForSelector("#logo span.acct-mono");
    eq(apiCalls(world, "POST /account/logo/remove").length, 1, "removes");
    eq((await page.textContent("#logo .acct-mono")).trim(), "ZW", "the monogram");
    has(await page.textContent('[data-act="logo-pick"]'), "Add a logo", "the button");
    return await page.isHidden('[data-act="logo-remove"]');
  });
  clean(world, errors, "the logo");
  await context.close();

  area = "The account page: a logo already there";
  {
    const world = newWorld({ user: USER, logo: PIXEL_URL, summary: Object.assign({}, EMPTY_SUMMARY) });
    const { context, page, errors } = await visit(world);
    await page.goto(`${APEX}/hub/account/`);
    await step("the account page opens with the logo where the monogram was, read once, and only the settings link beside it", async () => {
      await page.waitForSelector("#profile img.acct-mono");
      eq(await page.getAttribute("#profile img.acct-mono", "src"), PIXEL_URL, "the logo shown");
      eq(apiCalls(world, "GET /account/logo").length, 1, "logo reads");
      eq(apiCalls(world, "GET /account/avatar").length, 0, "reads of the old picture route");
      eq(await page.locator("#profile input[type=file]").count(), 0, "file inputs on the banner");
    });
    await step("the settings page shows the same logo and offers Change logo", async () => {
      await page.goto(`${APEX}/hub/account/settings/`);
      await page.waitForSelector("#logo img.acct-mono");
      eq(await page.getAttribute("#logo img.acct-mono", "src"), PIXEL_URL, "the logo shown");
      return has(await page.textContent('[data-act="logo-pick"]'), "Change logo", "the button");
    });
    clean(world, errors, "the pages with a logo");
    await context.close();
  }
}

/* Plan 052 wave 2: a provider answers an introduction on its account page
   (items 21, 22), through the session routes the worker already has, and an
   introduced row says the introduction is in the inbox rather than showing
   the other side's details (item 26). */
async function walkAccountAnswers() {
  area = "The account page (answering an introduction)";
  const soon = new Date(Date.now() + 3 * 864e5).toISOString();
  const intro = (id, over) => Object.assign({ id, ref: `INTRO-000${id}`, hub: "print", stage: "awaiting_acceptance",
    seeker_request_id: id, accepted_a_at: null, accepted_b_at: "2026-10-08T09:00:00Z", acceptance_expires_at: soon,
    declined_at: null, created_at: "2026-10-08T09:00:00Z", role: "provider", seller: true, introduced_at: null }, over);
  // Plan 055, decision 7: the worker sends an offer for every provider introduction, whatever its stage.
  const offer = (id) => ({ introduction_id: id, ref: `INTRO-000${id}`, hub: "print", acceptance_expires_at: id === 8 ? null : soon,
    request: { material: "pa12_nylon12", process: "mjf", quantity: 40, cadence: "one_off", max_lead_time_days: 10, needed_by: "2026-11-03",
      services: ["finishing_dyeing"], notes: "Pairs, boxed per patient.\n\nVolume: 40 units, one off.", notes_own: "Pairs, boxed per patient.",
      town: "Bristol", country: "United Kingdom", point: { lat: 51.45, lng: -2.59 } },
    site: { town: "Leeds", country: "United Kingdom", point: { lat: 53.8, lng: -1.55 } } });
  /* The third argument is merged over the site (plan 104: a paused or hidden listing). */
  const summary = (intros, offers, site = {}) => Object.assign({}, EMPTY_SUMMARY, {
    org: { id: 41, name: "ZZ Walk Test Ltd", role: "owner", sub_status: "trial", founding: true, host_print: "approved", host_mill: "none", fee_exempt_note: null },
    site: Object.assign({ org_id: 41, name: "ZZ Walk Test Ltd", town: "Leeds", country: "United Kingdom", host_print: "approved", host_mill: "none",
      sub_status: "trial", founding: true, paused: false, removed: false, verified: true }, site),
    introductions: intros, offers, hubs_used: ["print"],
  });
  const world = newWorld({
    user: USER,
    terms: TERMS_STATE({ host: HELD(32) }),
    summary: summary([intro(7), intro(9), intro(8, { stage: "introduced", accepted_a_at: "2026-10-07T10:00:00Z",
      introduced_at: "2026-10-07T10:00:00Z", acceptance_expires_at: null })], [offer(7), offer(9), offer(8)]),
  });
  world.api["POST /introductions/accept"] = (w) => {
    w.summary = summary([intro(7, { stage: "introduced", accepted_a_at: "2026-10-08T12:00:00Z",
      introduced_at: "2026-10-08T12:00:00Z", acceptance_expires_at: null }), intro(9)], [offer(7), offer(9)]);
    return [200, { ok: true, stage: "introduced", ref: "INTRO-0007" }];
  };
  world.api["POST /introductions/decline"] = () => [200, { ok: true, stage: "declined", ref: "INTRO-0009" }];
  const { context, page, errors } = await visit(world);
  await page.goto(`${APEX}/hub/account/`);

  await step("an open offer shows Accept and Decline, and no longer says to answer from the email", async () => {
    await page.waitForSelector("#introductions:not([hidden])");
    eq(await page.locator('[data-act="intro-accept-open"][data-intro="7"]').count(), 1, "accept buttons for 7");
    eq(await page.locator('[data-act="intro-decline-open"][data-intro="7"]').count(), 1, "decline buttons for 7");
    eq(await page.locator('[data-act="intro-accept-open"][data-intro="8"]').count(), 0, "accept buttons on an introduced row");
    eq((await page.textContent("#introductions")).includes("Answer from the email"), false, "the old line");
  });
  await step("an open offer carries the pair map: the request's town and your site, two pins, nothing to choose (plan 052, item 24)", async () => {
    await page.waitForSelector("#pairMap-7:not([hidden]) .np-pin");
    const pins = await page.$$eval("#pairMap-7 .np-pin", (els) => els.map((e) => ({ text: e.textContent.trim(), cls: e.className })));
    eq(pins.filter((p) => /np-pin--you/.test(p.cls)).map((p) => p.text), ["You"], "the provider's pin");
    eq(pins.filter((p) => /np-pin--ask/.test(p.cls)).map((p) => p.text), ["Request"], "the request's pin");
    const titles = await page.$$eval("#pairMap-7 .leaflet-marker-icon", (els) => els.map((e) => e.getAttribute("title") || ""));
    has(titles.join(" | "), "Leeds", "the site's town in a pin title");
    /* plan 106: the Request pin opens the need box, and says so; the request's town is in the box */
    has(titles.join(" | "), "Show what they need", "the Request pin's title");
    eq(await page.locator("#pairMap-7 [data-choose]").count(), 0, "Choose buttons on the pair map");
    eq(await page.locator("#introductions .acct-tag").count(), 0, "side tags on an account that is only asked");
  });
  await step("the need box is open on the Request pin: what they need, row by row, inside the map, with its own cross and only the seeker's own notes (plan 055, decision 7; plan 106)", async () => {
    await page.waitForSelector("#pairMap-7 .leaflet-popup .np-need");
    const need = await page.$eval("#pairMap-7 .leaflet-popup .np-need", (e) => ({
      head: e.querySelector(".np-need__head").textContent, where: e.querySelector(".np-need__where").textContent,
      rows: [...e.querySelectorAll("dt")].map((dt) => [dt.textContent, dt.nextElementSibling.textContent]),
      notes: (e.querySelector(".np-need__notes") || {}).textContent || "" }));
    eq(need.head, "What they need", "the box's title");
    eq(need.where, "Bristol, United Kingdom", "the request's town");
    eq(need.rows.map((r) => r[0]), ["Material", "Process", "Quantity", "Cadence", "Lead time", "Needed by", "Services"], "the rows");
    const by = Object.fromEntries(need.rows);
    eq(by.Quantity, "40 units", "the quantity");
    eq(by.Cadence, "One off", "the cadence");
    eq(by["Lead time"], "within 10 days", "the lead time");
    eq(by["Needed by"], "3 Nov 2026", "the date");
    for (const v of Object.values(by)) if (v.includes("_")) throw new Error(`a raw term in the box: ${v}`);
    eq(need.notes, "NotesPairs, boxed per patient.", "the notes: what the seeker typed, and nothing the form composed");
    eq(await page.locator("#pairMap-7 .leaflet-popup-close-button").count(), 0, "Leaflet's own close buttons");
    eq(await page.locator("#pairMap-7 .np-need [data-np-need-close]").count(), 1, "the box's own cross (plan 106)");
    const map = await page.locator("#pairMap-7").boundingBox();
    const pop = await page.locator("#pairMap-7 .leaflet-popup").boundingBox();
    if (pop.y < map.y || pop.y + pop.height > map.y + map.height || pop.x < map.x || pop.x + pop.width > map.x + map.width)
      throw new Error(`the box (${Math.round(pop.x)},${Math.round(pop.y)} ${Math.round(pop.width)}x${Math.round(pop.height)}) clips the map (${Math.round(map.x)},${Math.round(map.y)} ${Math.round(map.width)}x${Math.round(map.height)})`);
  });
  await step("an introduced row's map is folded away, and Show map opens it with the need box (plan 055, decision 7; plan 106)", async () => {
    await page.waitForSelector("#mapFold-8:not([hidden])");
    eq(await page.locator("#mapOpen-8:not([hidden])").count(), 0, "the open map before it is asked for");
    await page.click('#mapFold-8 [data-act="map-toggle"]');
    await page.waitForSelector("#mapOpen-8:not([hidden]) #pairMap-8 .leaflet-popup .np-need");
    const pins = await page.$$eval("#pairMap-8 .np-pin", (els) => els.map((e) => e.textContent.trim()));
    eq(pins.sort(), ["Request", "You"], "the pins");
    has(await page.textContent("#pairMap-8 .np-need"), "What they need", "the box");
  });
  await step("an introduced row says the introduction is in the inbox, with its INTRO ref, and no address", async () => {
    const text = await page.textContent("#introductions");
    has(text, "The introduction is in your inbox", "the inbox line");
    has(text, "INTRO-0008", "the ref");
    eq(/@/.test(text.replace(/introductions@nexpoint\.co\.uk/g, "")), false, "an email address on the page");
    eq(await page.locator("#introductions a[href^='mailto:']").count(), 0, "mail links");
  });
  await step("a host holding the version answers with no terms box, and the body is the introduction alone (plan 078)", async () => {
    await page.click('[data-act="intro-accept-open"][data-intro="7"]');
    await page.waitForSelector("#introAnswer-7:not([hidden])");
    await settled(page);
    eq(await page.locator("#introAnswer-7 .terms-scroll, #introAnswer-7 [data-np-terms-tick]").count(), 0, "a terms box");
    eq((await page.textContent("#introTerms-7")).trim(), "", "the box's text");
    await page.click('[data-act="intro-accept-send"][data-intro="7"]');
    await until(() => apiCalls(world, "POST /introductions/accept").length === 1, "the accept post");
    eq(apiCalls(world, "POST /introductions/accept")[0].body, { introduction_id: 7 }, "the body");
    eq(apiCalls(world, "GET /terms/current").length, 0, "terms read");
    await page.waitForFunction(() => document.querySelectorAll('[data-act="intro-accept-open"][data-intro="7"]').length === 0, null, { timeout: 5000 });
    has(await page.textContent("#introductions"), "The introduction is in your inbox", "the inbox line after accepting");
    /* plan 106: the answer is a notice that fills the page; with no company from the worker it names nobody */
    await page.waitForSelector("#approved:not([hidden]) .approved__box");
    has(await page.textContent("#approved"), "Introduction approved", "the notice");
    has(await page.textContent("#approved"), "You have both been introduced.", "the notice with no company named");
    has(await page.textContent("#approved"), "Walk, please declare this introduction's orders on your account page each month", "the small print with no company named");
    await page.click('#approved [data-act="approved-close"]');
    await page.waitForSelector("#approved", { state: "hidden" });
  });
  await step("Decline opens a reason box; sending it posts the introduction and the reason", async () => {
    await page.click('[data-act="intro-decline-open"][data-intro="9"]');
    await page.waitForSelector("#introDecline-9:not([hidden])");
    await page.fill("#introReason-9", "No capacity that month");
    await page.click('[data-act="intro-decline-send"][data-intro="9"]');
    await until(() => apiCalls(world, "POST /introductions/decline").length === 1, "the decline post");
    eq(apiCalls(world, "POST /introductions/decline")[0].body, { introduction_id: 9, reason: "No capacity that month" }, "the body");
  });
  clean(world, errors, "answering on the account page");
  await context.close();

  /* Plan 104 (R7-18): a host whose listing is paused by the desk, or hidden
     for an unpaid membership invoice, may not answer an open offer (the
     worker refuses, by design). The page used to draw Accept and Decline all
     the same. It now draws no button the worker would refuse, and says when
     the offer can be answered. */
  const introduced8 = intro(8, { stage: "introduced", accepted_a_at: "2026-10-07T10:00:00Z",
    introduced_at: "2026-10-07T10:00:00Z", acceptance_expires_at: null });
  const heldButtons = async (page) => [
    await page.locator('#intro-7 [data-act="intro-accept-open"]').count(),
    await page.locator('#intro-7 [data-act="intro-decline-open"]').count(),
    await page.locator('#intro-7 [data-act="intro-resend"]').count(),
  ];
  {
    const world = newWorld({ user: USER, terms: TERMS_STATE({ host: HELD(32) }),
      summary: summary([intro(7), introduced8], [offer(7), offer(8)], { paused: true, paused_by_desk: true, hidden_unpaid: false }) });
    const { context, page, errors } = await visit(world);
    await step("a host paused by the desk is offered no Accept, Decline or Send the email again, and the row says when it can answer (plan 104)", async () => {
      await page.goto(`${APEX}/hub/account/`);
      await page.waitForSelector("#intro-7");
      eq(await heldButtons(page), [0, 0, 0], "Accept, Decline and Send the email again in the row");
      has(await page.textContent("#intro-7"), "You can answer this introduction once your listing is back on the hubs.", "the row");
      const waiting = await page.textContent("#waiting");
      has(waiting, "1 introduction is waiting for your answer. You can answer it once your listing is back on the hubs.", "Waiting on you");
      eq(waiting.includes("Answer 1 introduction"), false, "the Answer action");
      return eq(apiCalls(world, "POST /introductions/accept").length, 0, "accepts sent");
    });
    clean(world, errors, "the account page of a paused host with an offer waiting");
    await context.close();
  }
  {
    const world = newWorld({ user: USER, terms: TERMS_STATE({ host: HELD(32) }),
      summary: summary([introduced8], [offer(8)], { paused: true, paused_by_desk: true, hidden_unpaid: false }) });
    const { context, page, errors } = await visit(world);
    await step("a paused host with nothing waiting is not told its listing is live (plan 104)", async () => {
      await page.goto(`${APEX}/hub/account/`);
      await page.waitForSelector("#intro-8");
      const waiting = await page.textContent("#waiting");
      has(waiting, "Nothing waiting on you. Your listing is not showing on the hubs for now.", "Waiting on you");
      return eq(waiting.includes("Your listing is live"), false, "the live line");
    });
    clean(world, errors, "the account page of a paused host with nothing waiting");
    await context.close();
  }
  {
    const world = newWorld({ user: USER, terms: TERMS_STATE({ host: HELD(32) }),
      summary: summary([intro(7)], [offer(7)], { paused: true, paused_by_desk: false, hidden_unpaid: true, sub_status: "hidden" }) });
    const { context, page, errors } = await visit(world);
    await step("a host hidden for an unpaid membership invoice is offered no buttons either, with the same sentence (plan 104)", async () => {
      await page.goto(`${APEX}/hub/account/`);
      await page.waitForSelector("#intro-7");
      eq(await heldButtons(page), [0, 0, 0], "Accept, Decline and Send the email again in the row");
      return has(await page.textContent("#intro-7"), "You can answer this introduction once your listing is back on the hubs.", "the row");
    });
    clean(world, errors, "the account page of a host hidden for an unpaid invoice");
    await context.close();
  }

  area = "The account page (sent to one introduction)";
  {
    // Plan 055, decision 19: the offer email links to /hub/account/#intro-<id>,
    // and the old accept page sends its ?intro= there too.
    const world = newWorld({ user: USER, summary: summary([intro(7), intro(9), intro(8, { stage: "introduced", accepted_a_at: "2026-10-07T10:00:00Z",
      introduced_at: "2026-10-07T10:00:00Z", acceptance_expires_at: null })], [offer(7), offer(9), offer(8)]) });
    const { context, page, errors } = await visit(world);
    await step("#intro-<id> in the address scrolls to that row and marks it, and no other", async () => {
      await page.goto(`${APEX}/hub/account/#intro-9`);
      await page.waitForSelector("#intro-9.is-attention");
      eq(await page.locator("#introductions .acct-row.is-attention").count(), 1, "marked rows");
      // the page scrolls smoothly, so the row arrives over a few frames
      await page.waitForFunction(() => { const r = document.getElementById("intro-9").getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; });
      const style = await page.$eval("#intro-9", (e) => getComputedStyle(e).boxShadow);
      if (style === "none") throw new Error("the marked row has no outline");
    });
    await step("a change of hash moves the mark", async () => {
      await page.evaluate(() => { location.hash = "#intro-8"; });
      await page.waitForSelector("#intro-8.is-attention");
      eq(await page.locator("#intro-9.is-attention").count(), 0, "the old mark");
    });
    await step("the old accept page sends ?intro= to the account page's row, and nothing else to the account page", async () => {
      await page.goto(`${APEX}/hub/accept.html?intro=7&token=old`);
      await page.waitForURL((u) => u.origin === APEX && u.pathname === "/hub/account/" && u.hash === "#intro-7");
      await page.waitForSelector("#intro-7.is-attention");
      await page.goto(`${APEX}/hub/accept.html`);
      await page.waitForURL((u) => u.origin === APEX && u.pathname === "/hub/account/" && u.hash === "");
      eq(apiCalls(world, "GET /introductions/preview").length, 0, "reads of the old preview route");
    });
    await step("a stranger sent to one introduction signs in on that page and lands on it (plan 110)", async () => {
      await context.close();
      const w2 = newWorld({ summary: world.summary });
      const v2 = await visit(w2);
      await v2.page.goto(`${APEX}/hub/account/#intro-9`);
      await v2.page.waitForSelector("#npAccountOverlay.open #sEmail");
      eq(v2.page.url(), `${APEX}/hub/account/#intro-9`, "the address, with its hash");
      eq(apiCalls(w2, "GET /account/summary").length, 0, "summary reads before signing in");
      await v2.page.fill("#sEmail", USER.email); await v2.page.fill("#sPass", PASSWORD);
      await v2.page.click("#signContent button[type=submit]");
      await v2.page.waitForSelector("#intro-9.is-attention");
      eq(v2.page.url(), `${APEX}/hub/account/#intro-9`, "the address after signing in");
      await v2.context.close();
    });
    check("the deep link: no script errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  }
}

/* "Have you ordered from [Lab]?" (plan 113; Will, 21 December 2026): when a
   lab has declared nothing for an introduction, its clinic is asked one
   question in Waiting on you, and answers it with one press. The engine says
   when, the worker which questions are open (order_questions) and what is
   recorded; this walks what the clinic sees and presses. */
async function walkOrderQuestion() {
  area = "The account page (have you ordered from them?)";
  const HOME = "00000000-0000-4000-8000-000000000001", SECOND = "00000000-0000-4000-8000-000000000002";
  const SENT = "POST /introductions/order-check";
  const THANKS = "Thank you. That is all we need.";
  const FAILED = "That did not save. Try again, or email hello@nexpoint.co.uk.";
  const question = (id, over) => Object.assign({ introduction_id: id, ref: `INTRO-00${id}`, lab: "Bright Labs",
    introduced_at: "2027-01-20T10:00:00Z" }, over);
  const introduced = (q) => ({ id: q.introduction_id, ref: q.ref, hub: "print", stage: "introduced", seeker_request_id: null,
    accepted_a_at: q.introduced_at, accepted_b_at: q.introduced_at, acceptance_expires_at: null, declined_at: null,
    created_at: q.introduced_at, role: "seeker", seller: false, introduced_at: q.introduced_at });
  const account = (host, id = HOME) => ({
    org: { id, name: "ZZ Walk Test Ltd", role: "owner", sub_status: "trial", founding: true, host_print: host, host_mill: "none", fee_exempt_note: null },
    site: { org_id: id, name: "ZZ Walk Test Ltd", town: "Leeds", country: "United Kingdom", host_print: host, host_mill: "none",
      sub_status: "trial", founding: true, paused: false, removed: false, verified: host === "approved" },
  });
  const clinic = (questions, over) => Object.assign({}, EMPTY_SUMMARY, account("none"),
    { introductions: questions.map(introduced), hubs_used: ["print"], order_questions: questions }, over);
  /* The same clinic, also a host with an introduction to answer, so Waiting on you holds an action of its own. */
  const both = (questions, over) => {
    const offered = { id: 7, ref: "INTRO-0007", hub: "print", stage: "awaiting_acceptance", seeker_request_id: 7, accepted_a_at: null,
      accepted_b_at: "2027-02-08T09:00:00Z", acceptance_expires_at: new Date(Date.now() + 3 * 864e5).toISOString(), declined_at: null,
      created_at: "2027-02-08T09:00:00Z", role: "provider", seller: true, introduced_at: null };
    return clinic(questions, Object.assign(account("approved"), { introductions: questions.map(introduced).concat([offered]) }, over));
  };
  const box = (id) => `#ask-${id}`;
  const button = (id, answer) => `${box(id)} [data-act="order-answer"][data-answer="${answer}"]`;
  const said = (page, id) => page.$eval(`${box(id)} [role=status]`, (n) => n.textContent.trim());
  const done = (page, id) => page.waitForSelector(`${box(id)}.is-done`);
  const stopped = (page, id) => page.$$eval(`${box(id)} button`, (bs) => bs.map((b) => b.disabled));
  const dot = (page) => page.locator('.acct-nav a[href="#waiting"] .acct-nav__dot').count();
  const open = async (world, address = `${APEX}/hub/account/`) => {
    const v = await visit(world);
    await v.page.goto(address);
    return v;
  };
  /* The summary read again, as a tab chosen, a location renamed or a declaration sent reads it. */
  const readAgain = async (page, world, how = () => page.evaluate(() => document.dispatchEvent(new CustomEvent("npaccount:change")))) => {
    const before = apiCalls(world, "GET /account/summary").length;
    await how();
    await until(() => apiCalls(world, "GET /account/summary").length > before, "the summary read again");
    await page.waitForFunction(() => document.getElementById("acctLoading").hidden);
  };

  {
    const world = newWorld({ user: USER, summary: both([question(42)]) });
    const { context, page, errors } = await open(world);
    await step("one open question is a box in Waiting on you, above the action, in the design's own words, with three buttons and nothing to fill in", async () => {
      await page.waitForSelector(box(42));
      eq(await page.$$eval("#waiting > .acct-ask, #waiting .acct-action", (els) => els.map((e) => e.id || e.querySelector("span:nth-child(2)").textContent)),
        ["ask-42", "Answer 1 introduction"], "the order");
      eq(await page.$$eval(`${box(42)} > *`, (els) => els.map((e) => e.innerText.replace(/\s+/g, " ").trim()).filter(Boolean)),
        ["Have you ordered from Bright Labs?", "Introduced on 20 January, ref INTRO-0042", "Yes, we ordered Not yet No",
          "We never ask what you paid. We may tell Bright Labs what you answered."], "the box");
      eq(await page.$$eval(`${box(42)} button`, (bs) => bs.map((b) => [b.dataset.answer, b.textContent.trim(), b.disabled])),
        [["ordered", "Yes, we ordered", false], ["not_yet", "Not yet", false], ["no", "No", false]], "the buttons");
      eq(await page.locator("#waiting input, #waiting select, #waiting textarea").count(), 0, "boxes to fill in");
      return eq(/portal|seeker|—/i.test(await page.textContent("#waiting")), false, "a word a clinic is never shown");
    });
    await step("the open question is the lit one, not the action under it, and the rail's Waiting on you has its dot", async () => {
      eq(await page.locator("#waiting .acct-action.is-top").count(), 0, "lit actions");
      return eq(await dot(page), 1, "dots");
    });
    await step("Yes, we ordered posts the answer once, however often anything is pressed, and the box says thank you", async () => {
      let answer;
      const wait = new Promise((r) => { answer = r; });
      world.api[SENT] = async () => { await wait; return [200, { ok: true, answer: "ordered", ask_again: false }]; };
      await page.evaluate(() => {
        const [yes, notYet, no] = document.querySelectorAll("#ask-42 button");
        window.__said = document.querySelector("#ask-42 [role=status]");
        yes.click(); notYet.click(); no.click(); yes.click();
      });
      await until(() => apiCalls(world, SENT).length === 1, "the answer sent");
      eq(await stopped(page, 42), [true, true, true], "the buttons while it is on its way");
      await page.evaluate(() => document.querySelectorAll("#ask-42 button").forEach((b) => b.click()));
      answer();
      await done(page, 42);
      eq(apiCalls(world, SENT).map((c) => c.body), [{ introduction_id: 42, answer: "ordered" }], "what was sent");
      eq(await said(page, 42), THANKS, "the box");
      return eq(await page.evaluate(() => window.__said.isConnected && window.__said.textContent), THANKS,
        "the status line that was already on the page, which is how a screen reader hears it");
    });
    await step("once answered, the buttons and the note go, the action below is lit, and only that action still counts", async () => {
      eq(await page.locator(`${box(42)} button`).count(), 0, "buttons");
      eq((await page.textContent(box(42))).includes("We never ask"), false, "the note");
      eq(await page.locator("#waiting .acct-action.is-top").count(), 1, "lit actions");
      return eq(await dot(page), 1, "the dot, for the action");
    });
    clean(world, errors, "one question above an action");
    await context.close();
  }

  {
    const world = newWorld({ user: USER, summary: clinic([question(42)]) });
    const { context, page, errors } = await open(world);
    await step("with a question open, Nothing waiting on you is not said", async () => {
      await page.waitForSelector(box(42));
      return eq((await page.textContent("#waiting")).includes("Nothing waiting on you"), false, "the quiet line");
    });
    await step("the first Not yet says we may ask once more, and the rail's dot goes", async () => {
      await page.click(button(42, "not_yet"));
      await done(page, 42);
      eq(apiCalls(world, SENT).map((c) => c.body), [{ introduction_id: 42, answer: "not_yet" }], "what was sent");
      eq(await said(page, 42), "Thank you. We may ask once more.", "the box");
      return eq(await dot(page), 0, "dots");
    });
    await step("the page drawn again keeps the thank-you, and does not bring the question back even when the read is behind the answer", async () => {
      await readAgain(page, world);
      eq(await said(page, 42), "Thank you. We may ask once more.", "after a read without the question");
      eq(await dot(page), 0, "dots");
      world.summary = clinic([question(42)]);
      await readAgain(page, world);
      eq(await said(page, 42), "Thank you. We may ask once more.", "after a read that still has it");
      return eq([await page.locator("#waiting .acct-ask").count(), await page.locator(`${box(42)} button`).count(), await dot(page)], [1, 0, 0], "boxes, buttons, dots");
    });
    await step("the next visit has neither the question nor the thank-you", async () => {
      world.summary = clinic([], { introductions: [introduced(question(42))] });
      await page.reload();
      await page.waitForSelector("#waiting .acct-quiet");
      eq(await page.locator("#waiting .acct-ask").count(), 0, "boxes");
      return has(await page.textContent("#waiting .acct-quiet"), "Nothing waiting on you. Ask a hub for what you need when you are ready.", "the quiet line");
    });
    clean(world, errors, "Not yet");
    await context.close();
  }

  for (const [name, answer, reply, words] of [
    ["No is the end of it", "no", [200, { ok: true, answer: "no", ask_again: false }], THANKS],
    ["the second Not yet is the end of it too", "not_yet", [200, { ok: true, answer: "not_yet", ask_again: false }], THANKS],
    ["a question a colleague answered first says so", "ordered", [409, { error: "already answered" }], "This has been answered already. Thank you."],
  ]) {
    const world = newWorld({ user: USER, summary: clinic([question(42)]) });
    world.api[SENT] = () => reply;
    const { context, page, errors } = await open(world);
    await step(name, async () => {
      await page.click(button(42, answer));
      await done(page, 42);
      eq(await page.locator(`${box(42)} button`).count(), 0, "buttons");
      return eq(await said(page, 42), words, "the box");
    });
    clean(world, errors, "an answer");
    await context.close();
  }

  {
    const world = newWorld({ user: USER, summary: clinic([question(42)]) });
    const { context, page, errors } = await open(world);
    await step("any other failure says it did not save, and the buttons work again", async () => {
      await page.waitForSelector(box(42));
      const replies = [[502, { error: "the answer was not saved" }], [503, { error: "order_checks_not_ready" }], [403, { error: "not yours to answer" }],
        [404, { error: "no question on this introduction" }], [422, { error: "introduction_id required" }]];
      for (const [n, reply] of replies.entries()) {
        world.api[SENT] = () => reply;
        await page.click(button(42, "ordered"));
        await until(() => apiCalls(world, SENT).length === n + 1, `the answer refused with ${reply[0]}`);
        await page.waitForFunction(() => [...document.querySelectorAll("#ask-42 button")].every((b) => !b.disabled));
        eq([await said(page, 42), await page.locator(`${box(42)} .is-bad`).count()], [FAILED, 1], `the box after ${reply[0]}`);
      }
      delete world.api[SENT];
      world.dropOnce = new Set([SENT]);
      await page.click(button(42, "no"));
      await page.waitForFunction(() => [...document.querySelectorAll("#ask-42 button")].every((b) => !b.disabled));
      eq(await said(page, 42), FAILED, "the box after a dropped connection");
      eq(await page.$$eval(`${box(42)} button`, (bs) => bs.map((b) => b.textContent.trim())), ["Yes, we ordered", "Not yet", "No"], "the buttons");
      return eq(await dot(page), 1, "the dot: it still waits");
    });
    await step("the page drawn again keeps the reason, and the next press is taken", async () => {
      await readAgain(page, world);
      eq(await said(page, 42), FAILED, "the reason");
      await page.click(button(42, "ordered"));
      await done(page, 42);
      return eq(await said(page, 42), THANKS, "the box");
    });
    clean(world, errors.filter((e) => !/net::ERR_FAILED/.test(e)), "an answer that did not save");
    await context.close();
  }

  {
    const world = newWorld({ user: USER, summary: clinic([question(42)]) });
    const { context, page, errors } = await open(world);
    await step("by keyboard: the place is kept when the page is drawn again, when an answer fails, and when the buttons go", async () => {
      await page.waitForSelector(box(42));
      const at = () => page.evaluate(() => { const a = document.activeElement; return a.id || a.dataset.answer || a.tagName; });
      await page.focus(button(42, "not_yet"));
      await readAgain(page, world);
      eq(await at(), "not_yet", "after the page is drawn again");
      world.api[SENT] = () => [502, { error: "the answer was not saved" }];
      await page.keyboard.press("Enter");
      await page.waitForSelector(`${box(42)} .is-bad`);
      eq(await at(), "not_yet", "after a failure");
      delete world.api[SENT];
      await page.keyboard.press("Enter");
      await done(page, 42);
      eq(await at(), "ask-42", "after the thank-you");
      await page.keyboard.press("Tab");
      return eq(await page.evaluate(() => !!(document.getElementById("ask-42").compareDocumentPosition(document.activeElement) & Node.DOCUMENT_POSITION_FOLLOWING)),
        true, "the next Tab goes on from the box, not from the top of the page");
    });
    clean(world, errors, "answering by keyboard");
    await context.close();
  }

  {
    const world = newWorld({ user: USER, summary: clinic([question(42)]) });
    const { context, page, errors } = await open(world);
    await step("a page drawn again while an answer is on its way keeps the buttons stopped, and still says thank you", async () => {
      let answer;
      const wait = new Promise((r) => { answer = r; });
      world.api[SENT] = async () => { await wait; return [200, { ok: true, answer: "ordered", ask_again: false }]; };
      await page.click(button(42, "ordered"));
      await until(() => apiCalls(world, SENT).length === 1, "the answer sent");
      /* another action arrives with this read, so the section really is drawn afresh */
      world.summary = both([question(42)]);
      await readAgain(page, world);
      eq(await page.locator("#waiting .acct-action").count(), 1, "the new action");
      eq(await stopped(page, 42), [true, true, true], "the buttons");
      world.summary = both([]);
      await readAgain(page, world);
      answer();
      await done(page, 42);
      eq(await said(page, 42), THANKS, "the box");
      return eq(apiCalls(world, SENT).length, 1, "answers sent");
    });
    clean(world, errors, "a page drawn again");
    await context.close();
  }

  {
    const world = newWorld({ user: USER, summary: clinic([question(42)]) });
    const { context, page, errors } = await open(world);
    await step("a sign-in that lapsed: the first press says it did not save, and the next asks for the password and then sends the answer", async () => {
      await page.waitForSelector(box(42));
      world.user = null;
      world.api[SENT] = (w, req) => (w.user ? API[SENT](w, req) : [401, { error: "sign in required" }]);
      await page.click(button(42, "ordered"));
      await page.waitForSelector(`${box(42)} .is-bad`);
      await page.click(button(42, "ordered"));
      await page.waitForSelector("#npAccountOverlay.open #sEmail");
      await page.fill("#sEmail", USER.email); await page.fill("#sPass", PASSWORD);
      await page.click("#signContent button[type=submit]");
      await done(page, 42);
      return eq(await said(page, 42), THANKS, "the box");
    });
    clean(world, errors, "a lapsed sign-in");
    await context.close();
  }

  {
    const LONG = "Orthopädietechnik-Manufakturgesellschaft Süddeutschland & Partner <b>GmbH</b> · Garmisch-Partenkirchen";
    const world = newWorld({ user: USER, summary: clinic([question(57, { lab: LONG, introduced_at: "2027-02-01T10:00:00Z" }), question(42), question(44)]) });
    const { context, page, errors } = await open(world);
    await page.setViewportSize({ width: 390, height: 844 });
    await step("several questions are one box each, the oldest introduction first, and answering one leaves the others", async () => {
      await page.waitForSelector(box(57));
      const order = () => page.$$eval("#waiting .acct-ask", (els) => els.map((e) => e.id));
      eq(await order(), ["ask-42", "ask-44", "ask-57"], "the boxes");
      await page.click(button(44, "no"));
      await done(page, 44);
      eq(await order(), ["ask-42", "ask-44", "ask-57"], "the boxes after an answer");
      await readAgain(page, world);
      eq(await order(), ["ask-42", "ask-44", "ask-57"], "the boxes drawn again, the thank-you in its place");
      eq(apiCalls(world, SENT).map((c) => c.body), [{ introduction_id: 44, answer: "no" }], "what was sent");
      eq([await stopped(page, 42), await stopped(page, 57)], [[false, false, false], [false, false, false]], "the other buttons");
      return eq(await dot(page), 1, "the dot");
    });
    await step("a lab's name is shown as it was typed, never as markup, and a long one wraps on a phone", async () => {
      eq(await page.textContent(`${box(57)} h3`), `Have you ordered from ${LONG}?`, "the question");
      eq(await page.locator(`${box(57)} b`).count(), 0, "markup from the name");
      const wide = await page.evaluate(() => {
        const b = document.getElementById("ask-57").getBoundingClientRect();
        return [...document.querySelectorAll("#ask-57, #ask-57 *")].filter((n) => {
          const r = n.getBoundingClientRect();
          return r.right > b.right + 0.5 || n.scrollWidth > n.clientWidth + 1;
        }).map((n) => n.tagName + "." + n.className).concat(document.documentElement.scrollWidth > innerWidth + 1 ? ["the page"] : []);
      });
      return eq(wide, [], "what runs past the box or the screen");
    });
    clean(world, errors, "several questions on a phone");
    await context.close();
  }

  {
    /* Two locations under one sign-in (plan 111): the question is the second's. */
    const at = (id, label, main) => ({ org_id: id, label, town: "Leeds", country: "United Kingdom", listing_status: "none", membership: "none",
      unpaid: false, hidden: false, is_main: main });
    const world = newWorld({ user: USER, locations: { main: HOME, can_add: false, free_left: 0, locations: [at(HOME, "Main", true), at(SECOND, "York", false)] } });
    let asked = [question(42), question(44)];
    world.api["GET /account/summary"] = (w, req) => (w.user
      ? [200, req.location === SECOND ? clinic(asked, Object.assign(account("none", SECOND), { introductions: [question(42), question(44)].map(introduced) }))
        : clinic([question(57)])] : [401, { error: "sign in required" }]);
    let answer;
    const wait = new Promise((r) => { answer = r; });
    world.api[SENT] = async (w, req) => {
      asked = asked.filter((q) => q.introduction_id !== req.body.introduction_id);
      if (req.body.introduction_id === 44) await wait;
      return [200, { ok: true, answer: req.body.answer, ask_again: false }];
    };
    const { context, page, errors } = await open(world, `${APEX}/hub/account/?location=${SECOND}`);
    const boxes = () => page.$$eval("#waiting .acct-ask", (els) => els.map((e) => e.id));
    const tab = (id) => readAgain(page, world, () => page.click(`[data-np-loc="${id}"]`));
    await step("another location chosen: the first one's thank-you stays behind, and so does an answer that was still on its way", async () => {
      await page.waitForSelector(box(42));
      eq(await boxes(), ["ask-42", "ask-44"], "York's questions");
      await page.click(button(42, "ordered"));
      await done(page, 42);
      await page.click(button(44, "no"));
      await until(() => apiCalls(world, SENT).length === 2, "the second answer sent");
      await tab(HOME);
      eq(await boxes(), ["ask-57"], "the main account's questions");
      answer();
      await page.waitForTimeout(200);
      eq(await boxes(), ["ask-57"], "the main account's questions once York's answer is in");
      eq(await stopped(page, 57), [false, false, false], "its buttons");
      return eq(await dot(page), 1, "its dot");
    });
    await step("back on that location, neither question is asked again", async () => {
      await tab(SECOND);
      eq(await page.locator("#waiting .acct-ask button").count(), 0, "buttons");
      return eq(await dot(page), 0, "dots");
    });
    clean(world, errors, "questions on two locations");
    await context.close();
  }

  area = "The account page (sent to the question by email)";
  /* The email's button goes to #waiting, with ?location= for one location of a
     company. The section is drawn after the page loads, so the browser's own
     jump finds nothing: the page goes there itself, once. On a phone the box
     is below the first screen. */
  const inView = (page) => page.waitForFunction(() => {
    const n = document.getElementById("ask-42"), head = document.querySelector("header");
    if (!n || document.body.hasAttribute("data-np-walled")) return false;
    const r = n.getBoundingClientRect();
    return r.top >= head.getBoundingClientRect().bottom && r.bottom <= innerHeight;
  });
  for (const [who, stranger, address, place] of [
    ["somebody already signed in", false, `${APEX}/hub/account/#waiting`, ""],
    ["a stranger who signs in on the page", true, `${APEX}/hub/account/#waiting`, ""],
    ["somebody already signed in, for one location of a company", false, `${APEX}/hub/account/?location=${SECOND}#waiting`, SECOND],
    ["a stranger, for one location of a company", true, `${APEX}/hub/account/?location=${SECOND}#waiting`, SECOND],
  ]) {
    const world = newWorld({ user: stranger ? null : USER, summary: clinic([question(42)]) });
    if (place) {
      world.locations = { main: HOME, can_add: false, free_left: 0, locations: [HOME, SECOND].map((id) => ({ org_id: id, label: id === HOME ? "Main" : "York",
        town: "Leeds", country: "United Kingdom", listing_status: "none", membership: "none", unpaid: false, hidden: false, is_main: id === HOME })) };
    }
    const { context, page, errors } = await visit(world);
    await page.setViewportSize({ width: 390, height: 700 });
    await step(`${who} ends on the box, at the same address`, async () => {
      await page.goto(address);
      if (stranger) {
        await page.waitForSelector("#npAccountOverlay.open #sEmail");
        eq(apiCalls(world, "GET /account/summary").length, 0, "summary reads before signing in");
        await page.fill("#sEmail", USER.email); await page.fill("#sPass", PASSWORD);
        await page.click("#signContent button[type=submit]");
      }
      await inView(page);
      eq(await page.evaluate(() => window.scrollY > 0), true, "the page has moved to it");
      eq(page.url(), address, "the address");
      return eq([...new Set(apiCalls(world, "GET /account/summary").map((c) => c.location))], [place], "the location whose page was read");
    });
    await step(`${who} is not taken back to it when the page is drawn again`, async () => {
      await page.waitForTimeout(700);
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
      await readAgain(page, world);
      await page.waitForTimeout(400);
      return eq(await page.evaluate(() => window.scrollY), 0, "the scroll position");
    });
    clean(world, errors, who);
    await context.close();
  }

  /* Some browsers hold the reader's place by themselves and some do not. These
     steps are walked as one that does not, so the page has to. */
  const noAnchor = (page) => page.addStyleTag({ content: "html,body{overflow-anchor:none}" });
  /* Where a reader who has not moved sees it: how far the page is scrolled, and the top of the section and of the box. */
  const rests = async (page) => {
    await page.waitForTimeout(700);
    return page.evaluate(() => [Math.round(window.scrollY), ...["waiting", "ask-42"].map((id) => Math.round(document.getElementById(id).getBoundingClientRect().top))]);
  };
  {
    const world = newWorld({ user: USER, summary: clinic([question(42)]) });
    const { context, page, errors } = await visit(world);
    await page.setViewportSize({ width: 390, height: 700 });
    await page.goto(`${APEX}/hub/account/#waiting`);
    await noAnchor(page);
    await inView(page);
    const place = await rests(page);
    await step("a reader who stays on the box finds it in the same place when the page is drawn again", async () => {
      await readAgain(page, world);
      eq(await rests(page), place, "scrolled, the section and the box");
      await readAgain(page, world);
      return eq(await rests(page), place, "scrolled, the section and the box, a second time");
    });
    await step("and in the same place after signing in again to answer it", async () => {
      world.user = null;
      world.api[SENT] = (w, req) => (w.user ? API[SENT](w, req) : [401, { error: "sign in required" }]);
      await page.click(button(42, "ordered"));
      await page.waitForSelector(`${box(42)} .is-bad`);
      await page.click(button(42, "ordered"));
      await page.waitForSelector("#npAccountOverlay.open #sEmail");
      await page.fill("#sEmail", USER.email); await page.fill("#sPass", PASSWORD);
      await page.click("#signContent button[type=submit]");
      await done(page, 42);
      return eq(await rests(page), place, "scrolled, the section and the box");
    });
    clean(world, errors, "a reader who stays on the box");
    await context.close();
  }

  {
    /* Complete your profile is drawn above it, once three reads of its own are in. */
    const world = newWorld({ user: USER, summary: both([question(42)]) });
    let setUp;
    const wait = new Promise((r) => { setUp = r; });
    world.api["GET /account/users"] = async (w, req) => { await wait; return API["GET /account/users"](w, req); };
    const { context, page, errors } = await visit(world);
    await page.setViewportSize({ width: 390, height: 700 });
    await step("a panel that is drawn above the box a moment later does not push it off the screen", async () => {
      await page.goto(`${APEX}/hub/account/#waiting`);
      await noAnchor(page);
      await inView(page);
      eq(await page.locator("#acctSetup").isHidden(), true, "Complete your profile still to come");
      setUp();
      await page.waitForSelector("#acctSetup:not([hidden])");
      await page.waitForTimeout(700);
      const [box, head, tall] = await page.evaluate(() => [document.getElementById("ask-42").getBoundingClientRect().top,
        document.querySelector("header").getBoundingClientRect().bottom, innerHeight]);
      return eq([box >= head, box < tall / 2], [true, true], `the box at ${Math.round(box)} on a screen ${tall} tall`);
    });
    await step("nor does it when the page is drawn again under a reader who has not moved", async () => {
      const place = await rests(page);
      await readAgain(page, world);
      await page.waitForSelector("#acctSetup:not([hidden])");
      return eq(await rests(page), place, "scrolled, the section and the box");
    });
    await step("and it does not fetch a reader back who has moved on", async () => {
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
      await readAgain(page, world);
      await page.waitForSelector("#acctSetup:not([hidden])");
      await page.waitForTimeout(400);
      return eq(await page.evaluate(() => window.scrollY), 0, "the scroll position");
    });
    clean(world, errors, "a panel drawn later");
    await context.close();
  }

  area = "The account page (nothing to ask)";
  {
    const seen = async (summary, over) => {
      const world = newWorld(Object.assign({ user: USER, summary }, over));
      const { context, page, errors } = await open(world);
      await page.waitForSelector("#profile:not([hidden])");
      const got = await page.$eval("#waiting", (n) => ({ html: n.innerHTML, hidden: n.hidden }));
      await context.close();
      if (errors.length) throw new Error(errors[0]);
      return got;
    };
    const without = (s) => { const t = Object.assign({}, s); delete t.order_questions; return t; };
    await step("with no question there is no box, and Waiting on you is the same whether the worker sends an empty list or no field at all", async () => {
      for (const s of [both([]), clinic([], { introductions: [introduced(question(42))] }), Object.assign({}, EMPTY_SUMMARY, account("approved"))]) {
        const old = await seen(without(s)), now = await seen(Object.assign({}, s, { order_questions: [] }));
        eq(now, old, "the section");
        eq(/acct-ask|order-answer/.test(old.html), false, "a box");
      }
      return true;
    });
    await step("a host whose listing is paused is never told Nothing waiting on you beside a question", async () => {
      const paused = account("approved");
      Object.assign(paused.site, { paused: true, paused_by_desk: true });
      const s = await seen(clinic([question(42)], paused));
      eq(s.html.includes("ask-42"), true, "the box");
      return eq(s.html.includes("Nothing waiting on you"), false, "the quiet line");
    });
    await step("a closed account is asked nothing", async () => {
      const s = await seen(clinic([question(42)]), { closed: { at: "2027-02-20T09:00:00Z" } });
      return eq(s, { html: "", hidden: true }, "the section");
    });
  }
}

/* What was asked, in words, on the account page (plan 080): first in a
   request's facts and an offer's line, and the need box's first row. With no
   material named, this is all that says what the search was for. */
async function walkAccountDevice() {
  area = "The account page: rigid or soft, in words";
  const soon = new Date(Date.now() + 5 * 86400000).toISOString();
  const world = newWorld({ user: USER, summary: Object.assign({}, EMPTY_SUMMARY, {
    org: { id: 41, name: "ZZ Walk Test Ltd", role: "owner", sub_status: "trial", founding: true, host_print: "approved", host_mill: "none", fee_exempt_note: null },
    site: { org_id: 41, name: "ZZ Walk Test Ltd", town: "Leeds", country: "United Kingdom", host_print: "approved", host_mill: "none",
      sub_status: "trial", founding: true, paused: false, removed: false, verified: true },
    introductions: [{ id: 7, ref: "INTRO-0007", hub: "print", stage: "awaiting_acceptance", seeker_request_id: 3, accepted_a_at: null, accepted_b_at: null,
      acceptance_expires_at: soon, declined_at: null, created_at: "2026-10-08T09:00:00Z", role: "provider", introduced_at: null }],
    offers: [{ introduction_id: 7, ref: "INTRO-0007", hub: "print", acceptance_expires_at: soon,
      request: { device_type: "soft", material: null, quantity: 40, cadence: "one_off", town: "Bristol", country: "United Kingdom", point: { lat: 51.45, lng: -2.59 } },
      site: { town: "Leeds", country: "United Kingdom", point: { lat: 53.8, lng: -1.55 } } }],
    requests: [{ id: 3, ref: "PS-0046", hub: "print", device_type: "rigid", material: null, quantity: 500, cadence: "recurring", status: "open",
      created_at: "2026-10-01T09:00:00Z", no_match: false, picks: [] }],
    hubs_used: ["print"],
  }) });
  const { context, page, errors } = await visit(world);
  await page.goto(`${APEX}/hub/account/`);
  await step("a request and an offer with no material say what was asked, the words first", async () => {
    await page.waitForSelector("#introductions:not([hidden])");
    const lines = await page.$$eval("#introductions .acct-card .hint, #introductions .acct-row__meta span", (els) => els.map((e) => e.textContent));
    has(lines.join(" | "), "Rigid shell · 500 · Recurring", "the request's facts");
    return has(lines.join(" | "), "Soft insole · 40 · One off", "the offer's line");
  });
  await step("the need box's first row is Product, and a blank material has no row", async () => {
    await page.waitForSelector("#pairMap-7 .leaflet-popup .np-need");
    const rows = await page.$$eval("#pairMap-7 .leaflet-popup .np-need dt", (els) => els.map((dt) => [dt.textContent, dt.nextElementSibling.textContent]));
    eq(rows[0], ["Product", "Soft insole"], "the first row");
    return eq(rows.some((r) => r[0] === "Material"), false, "a Material row");
  });
  clean(world, errors, "the account page's words");
  await context.close();
}

// ================================================================ the board's Coming soon sign (1 December 2026)
/* Will, 1 December 2026: the board is not ready, so a visitor sees Coming soon,
   signed in or not; the door on the home page says so and links nowhere (the
   Global Portal's door left with its page, plan 110); no hub page's bars or footer name it. Will and Chris open it on
   a private link, held on the page only as a hash, so the walk sees a wrong
   secret leave the sign up and ?preview=off take the remembered link away. */
async function walkBoardSoon() {
  area = "The Opportunities Board's Coming soon sign";
  const soonShown = (page) => page.evaluate(() => ({
    mode: document.documentElement.getAttribute("data-board"),
    soon: !!document.querySelector(".board-soon") && getComputedStyle(document.querySelector(".board-soon")).display !== "none",
    board: getComputedStyle(document.getElementById("briefs")).display !== "none",
    hero: getComputedStyle(document.querySelector("section.hero:not(.board-soon)")).display !== "none",
  }));
  for (const [who, over] of [["a stranger", {}], ["a signed-in account", { user: USER }]]) {
    const world = newWorld(Object.assign({ boardSoon: true }, over));
    world.api["GET /opportunities/briefs"] = () => [200, { ok: true, briefs: [] }];
    const { context, page, errors } = await visit(world);
    await step(`${who} stays on the board's address and sees Coming soon, not the board`, async () => {
      await page.goto(`${OPPS}/`);
      await page.waitForSelector("body[data-np-open]");
      await settled(page);
      eq(new URL(page.url()).origin, OPPS, "the address");
      eq(await soonShown(page), { mode: "soon", soon: true, board: false, hero: false }, "what shows");
      has(await page.textContent(".board-soon h1"), "The Opportunities Board opens soon.", "the heading");
      eq(await page.$$eval(".board-soon .hero-ctas a", (els) => els.map((a) => [a.textContent.trim(), a.getAttribute("href")])), [
        ["Enter the 3D Print Hub", "https://printhub.nexpoint.co.uk/"], ["Enter the Mill Hub", "https://millhub.nexpoint.co.uk/"],
        ["Go to the home page", "https://nexpoint.co.uk/"]], "the ways on");
      eq(await page.evaluate(() => [...document.querySelectorAll("header a, .hub-switch a, footer a")]
        .filter((a) => a.offsetParent !== null && /Opportunities/.test(a.textContent)).map((a) => a.textContent.trim())), [], "the board's own links shown");
    });
    await step(`${who}: the sign reads nothing from the API but who is signed in`, async () =>
      eq([...new Set(world.calls.map((c) => `${c.method} ${c.path}`))].filter((k) => k !== "GET /auth/me"), [], "other API calls"));
    clean(world, errors, `the sign, for ${who}`);
    await context.close();
  }
  {
    const world = newWorld({ boardSoon: true });
    const { context, page, errors } = await visit(world);
    await step("a wrong secret on the private link leaves the sign up", async () => {
      await page.goto(`${OPPS}/?preview=not-the-secret`);
      await page.waitForSelector("body[data-np-open]");
      await page.waitForTimeout(300);
      eq((await soonShown(page)).mode, "soon", "the mode");
      eq(await page.evaluate(() => localStorage.getItem("np-board-preview")), null, "remembered");
    });
    await step("a browser that holds the link sees the board, as a stranger it is locked, and ?preview=off forgets it", async () => {
      await page.evaluate(() => localStorage.setItem("np-board-preview", "1"));
      await page.goto(`${OPPS}/`);
      await page.waitForSelector("body[data-np-open]");
      eq(await soonShown(page), { mode: "open", soon: false, board: true, hero: true }, "what shows");
      eq(await page.isVisible("#wall"), true, "the board's own sign-in panel");
      await page.goto(`${OPPS}/?preview=off`);
      await page.waitForURL(`${OPPS}/`);
      await page.waitForSelector("body[data-np-open]");
      eq((await soonShown(page)).mode, "soon", "the mode after off");
      eq(await page.evaluate(() => localStorage.getItem("np-board-preview")), null, "remembered after off");
    });
    clean(world, errors, "the private link");
    await context.close();
  }
  {
    const world = newWorld();
    const { context, page, errors } = await visit(world);
    for (const [where, url] of [["the home page", `${APEX}/`]]) {
      await step(`${where}: the board's door says Coming soon and links nowhere`, async () => {
        await page.goto(url);
        const door = await page.evaluate(() => {
          const h = [...document.querySelectorAll(".door h3")].find((e) => e.textContent.trim() === "Opportunities Board");
          const d = h && h.closest(".door");
          return d && { tag: d.tagName, soon: d.classList.contains("door--soon"), status: d.querySelector(".door__media span").textContent.trim(), links: d.querySelectorAll("a").length };
        });
        eq(door, { tag: "DIV", soon: true, status: "Coming soon", links: 0 }, "the door");
        eq(await page.$$eval('a[href^="https://opportunities.nexpoint.co.uk"]', (els) => els.length), 0, "links to the board");
      });
    }
    clean(world, errors, "the board's door");
    await context.close();
  }
  /* Will, 1 December 2026: the four doors on the home page were the Global
     Portal's, word for word and to the same places; since plan 110 they are
     the only ones, and are held to those words here. Both Coming soon doors
     carry a button and are not links. */
  {
    const world = newWorld();
    const { context, page, errors } = await visit(world);
    const doors = async (url) => {
      await page.goto(url);
      return page.$$eval(".doors .door", (els) => els.map((d) => ({
        tag: d.tagName, href: d.getAttribute("href"), title: d.querySelector("h3").textContent.trim(),
        words: [...d.querySelectorAll(".door__body > p")].map((p) => p.textContent.replace(/\s+/g, " ").trim()),
        status: d.querySelector(".door__media span").textContent.trim(),
        action: ((d.querySelector(".go") || d.querySelector("button")) || { textContent: "" }).textContent.replace(/arrow_forward/, "").trim(),
      })));
    };
    await step("the home page's four doors: the words, buttons and places they had beside the Global Portal's", async () => {
      const home = await doors(`${APEX}/`);
      eq(home.map((d) => [d.title, d.tag, d.href, d.status, d.action]), [
        ["3D Print Hub", "A", "https://printhub.nexpoint.co.uk/", "Live", "Explore the 3D Print Hub"],
        ["Mill Hub", "A", "https://millhub.nexpoint.co.uk/", "Live", "Explore the Mill Hub"],
        ["Opportunities Board", "DIV", null, "Coming soon", "Register your interest"],
        ["Education", "DIV", null, "Coming soon", "Put me on the list"]], "the home page's doors");
    });
    const sends = [
      ["the home page", `${APEX}/`, "Register your interest", { name: "#lName", company: "#lCompany", email: "#lEmail", notes: "#lNotes" }, "#listContent", "Thank you, we have it."],
      ["the home page", `${APEX}/`, "Put me on the list", { name: "#lName", email: "#lEmail" }, "#listContent", "You\u2019re on the list."],
    ];
    for (const [where, url, button, f, box, done] of sends) {
      await step(`${where}: ${button} opens its form and sends what the worker files`, async () => {
        await page.goto(url);
        /* on a wide screen a door opens when it is pointed at or reached with the keyboard (home
           page draft of 7 December 2026). The keyboard's way is the steady one here: a click
           scrolls the page, and a door that slides out from under the pointer shuts again. */
        await page.focus(`.doors button:has-text("${button}")`);
        await page.click(`.doors button:has-text("${button}")`);
        await page.waitForSelector(`${box} form`);
        await trapUnreachable(page.locator(`${box} [name="np_check"]`));
        await page.fill(f.name, "Walk Tester");
        if (f.company) await page.fill(f.company, "ZZ Walk Test Ltd");
        await page.fill(f.email, "walk@example.com");
        if (f.notes) await page.fill(f.notes, "A scanning app");
        await page.click(`${box} button[type=submit]`);
        await page.waitForFunction(([b, t]) => (document.querySelector(b) || {}).textContent.includes(t), [box, done]);
        const b = apiCalls(world, "POST /requests").pop().body;
        if (button === "Put me on the list")
          eq([b.hub, b.side, b.contact_name, b.email, b.company, b.brief_ref, b.company_url], ["education", "join_list", "Walk Tester", "walk@example.com", "", "", ""], "the request body");
        else
          eq([b.hub, b.side, b.contact_name, b.company, b.email, b.brief_ref, b.payload, b.company_url],
            ["opportunities", "request_intro", "Walk Tester", "ZZ Walk Test Ltd", "walk@example.com", "", { source: "Opportunities Board interest", notes: "A scanning app" }, ""], "the request body");
      });
    }
    await step("the home page: a refused request says so and gives the button back", async () => {
      world.api["POST /requests"] = () => [500, { error: "server_error" }];
      await page.goto(`${APEX}/`);
      await page.focus('.doors button:has-text("Put me on the list")');
      await page.click('.doors button:has-text("Put me on the list")');
      await page.fill("#lName", "Walk Tester");
      await page.fill("#lEmail", "walk@example.com");
      await page.click("#listContent button[type=submit]");
      await page.waitForSelector("#listContent .list-error");
      has(await page.textContent("#listContent .list-error"), "That did not go through.", "the failure line");
      eq(await page.isDisabled("#listContent button[type=submit]"), false, "the button is disabled");
      delete world.api["POST /requests"];
    });
    clean(world, errors, "the Coming soon doors' buttons");
    await context.close();
  }
}

// ================================================================ the Opportunities Board (plan 070)
/* The three documents, each with words of its own, so a page drawing the wrong
   one is seen. The ids are the worker's check: what a tick sends is what it read. */
const TERMS_ID = { platform: 11, host: 32, seeker: 33 };
const DOC_WORDS = { platform: "Platform words of the walk.", host: "Host words of the walk.", seeker: "Seeker words of the walk." };
const DOC_FILE = { platform: "01-platform-terms.md", host: "02-host-agreement.md", seeker: "03-seeker-agreement.md" };
const docBody = (layer) => (process.env.WALK_TERMS_DIR
  ? `${readFileSync(join(process.env.WALK_TERMS_DIR, DOC_FILE[layer]), "utf8")}\n\n${DOC_WORDS[layer]}\n`
  : `# The walk's ${layer} document\n\n*Version 2.0.*\n\n${DOC_WORDS[layer]}\nIt wraps.\n`);
const docTerms = (w, req) => (TERMS_ID[req.query.layer]
  ? (w.termsDown ? [500, { error: "http_500" }]
    : [200, { ok: true, id: TERMS_ID[req.query.layer], layer: req.query.layer, version: "2.0", effective_at: "2026-11-04",
      title: "Walk", body_md: docBody(req.query.layer) }])
  : [422, { error: "unknown layer" }]);
const HELD = (id, version = "2.0") => ({ id, version, accepted: true });
const TERMS_STATE = (over = {}) => Object.assign({
  platform: HELD(TERMS_ID.platform), host: { id: TERMS_ID.host, version: "2.0", accepted: false },
  seeker: { id: TERMS_ID.seeker, version: "2.0", accepted: false } }, over);
const BRIEF = (n, over) => Object.assign({ id: `nx-${n}`, ref: `BRIEF NX-${n}`, cat: "distribution", dir: "OFFERING",
  title: `ZZ Walk opportunity ${n}`, sum: "A scanning app that wants UK clinics. It sells by subscription.",
  regions: ["UK"], tags: ["Scanning"], detail: "<p>Detail.</p>", fit: "Clinics with a scanner.",
  signals: [["Stage", "Trading"]], locked: [["Company", "Shared on introduction"]],
  naming: "anonymised", owner_name: null, kind: "introduction", code_terms: null }, over);
const BRIEFS = [
  BRIEF(2620),
  BRIEF(2621, { naming: "named", owner_name: "Acme Orthotics" }),
  BRIEF(2622, { kind: "discount_code", code_terms: "10% off the first order" }),
  BRIEF(2625, { dir: "SEEKING", title: "ZZ Walk: scanners wanted" }),
  BRIEF(2626, { dir: "TWO-WAY", title: "ZZ Walk: a two-way card" }),
];

async function walkBoard() {
  area = "The Opportunities Board (plan 070)";
  const boardWorld = (over) => {
    const w = newWorld(Object.assign({ user: USER }, over));
    w.api["GET /opportunities/briefs"] = () => [200, { ok: true, briefs: BRIEFS }];
    w.terms = w.terms === undefined ? TERMS_STATE() : w.terms;
    w.api["GET /terms/current"] = docTerms;
    w.api["POST /opportunities/code"] = () => [200, { ok: true, code: "WALK10", code_terms: "10% off the first order" }];
    return w;
  };
  const open = async (page) => {
    await page.goto(`${OPPS}/`);
    await page.waitForSelector("body[data-np-open]");
    await page.waitForFunction(() => document.querySelectorAll("#grid .op").length === 5, null, { timeout: 8000 });
  };
  const card = (n) => `#grid .op[data-ref="BRIEF NX-${n}"]`;
  const termsReads = (w) => apiCalls(w, "GET /terms/current").length;

  const world = boardWorld();
  const { context, page, errors } = await visit(world);
  await step("a named company is named on its card, an anonymous one is not, and a discount code says so without the code", async () => {
    await open(page);
    // the fact's icon is a ligature, so its word leads the text
    eq(await page.$eval(`${card(2621)} .op__owner`, (e) => e.lastChild.textContent.trim()), "Acme Orthotics", "the named card's company");
    eq(await page.locator(`${card(2620)} .op__owner`).count(), 0, "a company on the anonymous card");
    eq((await page.textContent(`${card(2622)} .code-chip`)).trim(), "Discount code", "the code card's chip");
    has(await page.textContent(`${card(2622)} .op__cta`), "See the code", "the code card's call to action");
    has(await page.textContent(`${card(2622)} .op__hook`), "10% off the first order", "what the code gives");
    eq((await page.textContent("#grid")).includes("WALK10"), false, "the code on the board");
  });
  await step("Request an introduction on an offering card shows the Seeker Agreement, and the button waits for the tick", async () => {
    await page.click(card(2620));
    await page.click('#briefContent [data-id="nx-2620"]');
    await page.waitForSelector("[data-np-terms] .terms-scroll");
    const text = await page.textContent("[data-np-terms]");
    has(text, DOC_WORDS.seeker, "the Seeker Agreement");
    eq(text.includes(DOC_WORDS.host), false, "the Host Agreement on an offering card");
    has(text, "I accept the Seeker Agreement, version 2.0", "the tick's label");
    eq(await page.getAttribute("[data-np-terms] a.np-terms-dl", "href"), "https://api.nexpoint.co.uk/terms/seeker/2.0.pdf", "Download a copy");
    eq(await page.isDisabled("[data-np-send]"), true, "the button before the tick");
    eq((await page.textContent("[data-np-send]")).trim(), "Request the introduction", "the button");
    eq(apiCalls(world, "POST /requests").length, 0, "requests sent unticked");
  });
  await step("ticked, the request carries the opportunity's reference, the terms version and the member's own words", async () => {
    // the owner reads these words without the asker's name, and the box says so
    has(await page.textContent("label[for=gNotes]"), "before it knows who you are", "the notes label");
    await page.fill("#gNotes", "Two clinics in Bath, 60 pairs a month.");
    await page.check("[data-np-terms] [data-np-terms-tick]");
    await page.click("[data-np-send]");
    await until(() => apiCalls(world, "POST /requests").length === 1, "the request");
    const b = apiCalls(world, "POST /requests")[0].body;
    eq([b.hub, b.side, b.brief_ref, b.terms_version_id], ["opportunities", "request_intro", "NX-2620", TERMS_ID.seeker], "the request");
    has(b.payload.notes, "Two clinics in Bath", "the member's words, where the worker reads them");
    await page.waitForFunction(() => /If it agrees, we introduce you both by email/.test(document.body.textContent));
    has(await page.textContent("[data-np-done]"), "Back to the board", "the way back");
  });
  await step("Post an opportunity asks what it is and how to be named; an offer draws the Host Agreement, and the button waits for the tick", async () => {
    world.terms = TERMS_STATE();
    await open(page);
    await page.click('#post button.btn-primary');
    await page.check('#formContent input[name="direction"][value="Offering New Opportunities"]');
    await page.waitForSelector("#formContent [data-post-terms] .terms-scroll");
    const text = await page.textContent("#formContent");
    has(text, DOC_WORDS.host, "the Host Agreement");
    has(text, "I accept the Host Agreement, version 2.0", "the tick's label");
    eq(await page.isChecked('#formContent input[name="naming"][value="anonymised"]'), true, "anonymous by default");
    eq(await page.isDisabled('#formContent button[type="submit"]'), true, "the button before the tick");
    eq((await page.textContent('#formContent button[type="submit"]')).trim(), "Post the opportunity", "the button");
  });
  await step("the post form has a trap field no person can reach and no browser fills (29 October 2026)", async () => {
    const trap = page.locator('#formContent form [name="np_check"]');
    eq(await trap.count(), 1, "trap fields");
    return trapUnreachable(trap);
  });
  await step("a named post carries its naming and the terms version", async () => {
    await page.check('#formContent input[name="naming"][value="named"]');
    await page.fill('#formContent textarea[name="fit"]', "Spare MJF capacity, 400 parts a month.");
    await page.check("#formContent [data-np-terms-tick]");
    await page.click('#formContent button[type="submit"]');
    await until(() => apiCalls(world, "POST /requests").length === 2, "the post");
    const b = apiCalls(world, "POST /requests")[1].body;
    eq([b.hub, b.side, b.payload.naming, b.payload.direction, b.terms_version_id],
      ["opportunities", "list_opportunity", "named", "Offering New Opportunities", TERMS_ID.host], "the post");
    await page.waitForSelector("#formContent .success");
    has(await page.textContent("#formContent .success"), "We read every post.", "the success line");
  });
  await step("a post whose trap field a bot filled is dropped on the page: the success card, and nothing sent", async () => {
    await open(page);
    await page.click('#post button.btn-primary');
    await page.check('#formContent input[name="direction"][value="Offering New Opportunities"]');
    await page.waitForSelector("#formContent [data-post-terms] .terms-scroll");
    await page.locator('#formContent form [name="np_check"]').evaluate((n) => { n.value = "https://spam.example"; });
    await page.fill('#formContent textarea[name="fit"]', "Spare MJF capacity, 400 parts a month.");
    await page.check("#formContent [data-np-terms-tick]");
    await page.click('#formContent button[type="submit"]');
    await page.waitForSelector("#formContent .success");
    eq(apiCalls(world, "POST /requests").length, 2, "requests sent");
  });
  await step("a discount code shows on the click, with no terms on screen and none read, in one call that names only the opportunity", async () => {
    const reads = termsReads(world);
    await open(page);
    await page.click(card(2622));
    eq((await page.textContent("#briefContent")).includes("Shared in a personal introduction only"), false,
      "the introduction's locked box on a code card");
    has(await page.textContent("#briefContent"), "Show the code when you are ready to use it. It is for your site's own purchases.", "the code note");
    eq((await page.textContent("body")).includes("WALK10"), false, "the code before the click");
    await page.click('#briefContent [data-id="nx-2622"]');
    await page.waitForSelector("#formContent [data-code]");
    eq((await page.textContent("#formContent [data-code]")).trim(), "WALK10", "the code");
    has(await page.textContent("#formContent"), "It is for your site's own purchases.", "the line under the code");
    eq(await page.locator("#formContent .terms-scroll, #formContent [data-np-terms-tick]").count(), 0, "terms on screen");
    eq(/quarter/i.test(await page.textContent("#formContent")), false, "a sentence about reports");
    eq(termsReads(world), reads, "terms read for the code");
    eq(apiCalls(world, "POST /opportunities/code").map((c) => c.body), [{ id: "nx-2622" }], "the reveal");
  });
  /* Jeff Lewis (GOS Labs), 10 December 2026: a message to the desk says it was sent
     and that the answer comes by email; there is no live chat. */
  await step("Talk to the desk asks for a message, sends it, and says the reply comes by email", async () => {
    await open(page);
    const before = apiCalls(world, "POST /requests").length;
    await page.click('button[onclick="talkToDesk()"]');
    await page.waitForSelector("[data-np-send]", { state: "visible" });
    has(await page.textContent('label[for="gNotes"]'), "Your message", "the box asks for the message");
    await page.fill("#gNotes", "A question about the listing form.");
    await page.click("[data-np-send]");
    await until(() => apiCalls(world, "POST /requests").length === before + 1, "the message");
    has(apiCalls(world, "POST /requests").slice(-1)[0].body.payload.notes, "A question about the listing form.", "the words sent");
    await page.waitForFunction(() => /Message sent\./.test(document.body.textContent));
    has(await page.textContent(".success"), "We'll reply by email", "the reply comes by email");
    if (SHOTS) await page.locator(".success").screenshot({ path: join(SHOTS, "desk-message-sent.png") });
  });
  clean(world, errors, "the Opportunities Board");
  await context.close();

  {
    const world = boardWorld({ terms: TERMS_STATE({ seeker: HELD(TERMS_ID.seeker, "1.9") }) });
    let first = true;
    world.api["POST /requests"] = () => {
      if (first) { first = false; return [422, { error: "stale_terms", layer: "seeker" }]; }
      return [200, { ok: true }];
    };
    const { context, page, errors } = await visit(world);
    await step("a version that moved on under a held request comes back unticked, naming the document the worker named, and the second send goes", async () => {
      await open(page);
      await page.click(card(2621));
      await page.click('#briefContent [data-id="nx-2621"]');
      await page.waitForFunction(() => { const b = document.querySelector("[data-np-send]"); return b && !b.disabled; });
      eq(await page.locator("[data-np-terms] .terms-scroll").count(), 0, "terms while the page believes the account holds them");
      await page.click("[data-np-send]");
      await page.waitForFunction(() => /The Seeker Agreement has been updated/.test((document.querySelector("[data-np-terms]") || {}).textContent || ""));
      eq(await page.isChecked("[data-np-terms] [data-np-terms-tick]"), false, "the tick after the refusal");
      eq(await page.isDisabled("[data-np-send]"), true, "the button after the refusal");
      await page.check("[data-np-terms] [data-np-terms-tick]");
      await page.click("[data-np-send]");
      await until(() => apiCalls(world, "POST /requests").length === 2, "the second send");
      eq(apiCalls(world, "POST /requests")[1].body.terms_version_id, TERMS_ID.seeker, "the version the second send carries");
    });
    clean(world, errors, "terms that moved on");
    await context.close();
  }

  {
    const world = boardWorld({ termsDown: true });
    const { context, page, errors } = await visit(world);
    await step("when a document cannot be read, the line says so and neither a request nor a post can be sent; a code still shows", async () => {
      await open(page);
      await page.click(card(2620));
      await page.click('#briefContent [data-id="nx-2620"]');
      await page.waitForFunction(() => /We could not load the Seeker Agreement/.test(document.body.textContent));
      eq(await page.isDisabled("[data-np-send]"), true, "the button");
      await open(page);
      await page.click('#post button.btn-primary');
      await page.check('#formContent input[name="direction"][value="Both"]');
      await page.waitForFunction(() => /We could not load the Host Agreement/.test(document.getElementById("formContent").textContent));
      eq(await page.isDisabled('#formContent button[type="submit"]'), true, "the post button");
      eq(apiCalls(world, "POST /requests").length, 0, "requests sent");
      await open(page);
      await page.click(card(2622));
      await page.click('#briefContent [data-id="nx-2622"]');
      await page.waitForSelector("#formContent [data-code]");
    });
    clean(world, errors, "terms not live");
    await context.close();
  }

  {
    const world = boardWorld();
    const { context, page, errors } = await visit(world);
    await step("an account module cached from before plan 078 asks for a refresh and sends nothing", async () => {
      await open(page);
      await page.evaluate(() => { delete window.NPAccount.termsFor; });
      await page.click(card(2620));
      await page.click('#briefContent [data-id="nx-2620"]');
      await page.waitForFunction(() => /Refresh the page/.test((document.getElementById("formContent") || {}).textContent || ""));
      eq(termsReads(world), 0, "terms read");
      eq(apiCalls(world, "POST /requests").length, 0, "requests sent");
    });
    await step("the same stale module meets a post with the refresh notice, and a code needs nothing from it", async () => {
      await open(page);
      await page.evaluate(() => { delete window.NPAccount.termsFor; });
      await page.click('#post button.btn-primary');
      await page.waitForFunction(() => /Refresh the page/.test((document.getElementById("formContent") || {}).textContent || ""));
      eq([termsReads(world), apiCalls(world, "POST /requests").length], [0, 0], "terms read and requests");
      await open(page);
      await page.evaluate(() => { delete window.NPAccount.termsFor; });
      await page.click(card(2622));
      await page.click('#briefContent [data-id="nx-2622"]');
      await page.waitForSelector("#formContent [data-code]");
    });
    clean(world, errors, "a stale account module");
    await context.close();
  }
}

/* Plan 070 on the account page: the owner of an opportunity answers an
   introduction, with the Host Agreement in front of it only when it sells and
   holds no current version (plan 078), and is told what the company asking said
   and where it is; the company that asked sees whose
   answer it waits on; a company that sold through an accepted board
   introduction sees Declarations without being a host. */
async function walkAccountBoard() {
  area = "The account page (an introduction on the Opportunities Board, plan 070)";
  const soon = new Date(Date.now() + 3 * 864e5).toISOString();
  const intro = (id, over) => Object.assign({ id, ref: `INTRO-00${id}`, hub: "opportunities", stage: "awaiting_acceptance",
    seeker_request_id: id, accepted_a_at: null, accepted_b_at: null, acceptance_expires_at: soon, declined_at: null,
    created_at: "2026-10-20T09:00:00Z", introduced_at: null, ask: null, fee_model: "recurring" }, over);
  const introduced = (i) => Object.assign({}, i, { stage: "introduced", accepted_a_at: "2026-10-22T10:00:00Z",
    introduced_at: "2026-10-22T10:00:00Z", acceptance_expires_at: null });
  const ASKED = intro(21, { role: "provider", asked: true, seller: true,
    opportunity: { ref: "NX-2620", title: "UK clinics for a scanning app" },
    ask: { what_they_said: "We run six clinics in Bristol.", from_request: true, town: "Bristol", country: "United Kingdom" } });
  const ASKING = intro(22, { role: "seeker", asked: false, seller: false,
    opportunity: { ref: "NX-2621", title: "Insole capacity wanted" } });
  // a second offer to the owner, on a SEEKING opportunity: the owner buys
  const ASKED_TOO = intro(23, { role: "provider", asked: true, seller: false,
    opportunity: { ref: "NX-2623", title: "Scanners wanted" },
    ask: { what_they_said: "We make scanners.", from_request: false, town: "Leeds", country: "United Kingdom" } });
  // sold on a success fee: nothing is ever declared on it
  const SUCCESS = introduced(intro(24, { role: "seeker", asked: false, seller: true, fee_model: "success_fee",
    opportunity: { ref: "NX-2624", title: "A clinic group for sale" } }));
  const summary = (intros) => Object.assign({}, EMPTY_SUMMARY, {
    org: { id: 41, name: "ZZ Walk Test Ltd", role: "owner", sub_status: "trial", founding: true, host_print: "none", host_mill: "none", fee_exempt_note: null },
    site: { org_id: 41, name: "ZZ Walk Test Ltd", town: "Leeds", country: "United Kingdom", host_print: "none", host_mill: "none",
      sub_status: "trial", founding: true, paused: false, removed: false, verified: true },
    introductions: intros,
  });
  const world = newWorld({ user: USER, terms: TERMS_STATE(), summary: summary([ASKED, ASKING, ASKED_TOO, SUCCESS]) });
  world.api["GET /terms/current"] = docTerms;
  world.api["POST /introductions/accept"] = (w, req) => {
    const id = req.body.introduction_id;
    w.summary = summary(w.summary.introductions.map((i) => (i.id === id ? introduced(i) : i)));
    return [200, { ok: true, stage: "introduced", ref: `INTRO-00${id}` }];
  };
  const { context, page, errors } = await visit(world);
  await page.goto(`${APEX}/hub/account/`);

  await step("the owner's row names the opportunity and what the company asking said, and where it is, and no more", async () => {
    await page.waitForSelector("#intro-21");
    const text = await page.textContent("#intro-21");
    has(text, "Opportunity NX-2620, UK clinics for a scanning app", "the opportunity");
    has(text, "What they said: We run six clinics in Bristol. · Bristol, United Kingdom", "what they said");
    has(text, "Waiting for your answer.", "the owner's line");
    has(text, "Opportunities Board", "the board's pill");
    eq(await page.locator('[data-act="intro-accept-open"][data-intro="21"]').count(), 1, "Accept on the owner's row");
  });
  await step("the company that asked sees whose answer it waits on, and cannot answer", async () => {
    const text = await page.textContent("#intro-22");
    has(text, "With the company behind the opportunity.", "the asker's line");
    has(text, "Opportunity NX-2621, Insole capacity wanted", "the opportunity");
    eq(await page.locator('[data-act="intro-accept-open"][data-intro="22"]').count(), 0, "Accept on the asker's row");
  });
  await step("no Declarations for a company that has sold nothing through the board, or only on a success fee", async () =>
    eq(await page.locator("#declarations:not([hidden])").count(), 0, "a Declarations section"));
  await step("a seller holding no Host Agreement meets it at Accept, and the decline box speaks of the company that asked", async () => {
    await page.click('[data-act="intro-accept-open"][data-intro="21"]');
    await page.waitForSelector("#introTerms-21 .terms-scroll");
    const text = await page.textContent("#introAnswer-21");
    has(text, DOC_WORDS.host, "the Host Agreement");
    has(text, "I accept the Host Agreement, version 2.0", "the tick's label");
    has(text, "the other company is told only that you said no, never why", "the board's hint");
    eq(await page.getAttribute("#introTerms-21 a.np-terms-dl", "href"), "https://api.nexpoint.co.uk/terms/host/2.0.pdf", "Download a copy");
    await page.click('[data-act="intro-accept-send"][data-intro="21"]');
    await page.waitForSelector("#introMsg-21:not([hidden])");
    has(await page.textContent("#introMsg-21"), "Read the Host Agreement and tick to accept it.", "the message unticked");
    eq(apiCalls(world, "POST /introductions/accept").length, 0, "accepts sent unticked");
    has(await page.textContent("#introDecline-21"), "not to the other company", "the decline box");
  });
  await step("an introduction the desk started shows its summary as what they are looking for, not their words", async () => {
    has(await page.textContent("#intro-23"), "What they are looking for: We make scanners.", "the desk's summary");
    eq((await page.textContent("#intro-23")).includes("What they said"), false, "their words on a desk introduction");
  });
  await step("a board owner that is not the seller is asked nothing, and its answer redraws the page; the seller's tick comes back", async () => {
    await page.click('[data-act="intro-accept-open"][data-intro="23"]');
    await page.waitForSelector("#introAnswer-23:not([hidden])");
    await settled(page);
    eq(await page.locator("#introTerms-23 .terms-scroll, #introTerms-23 [data-np-terms-tick]").count(), 0, "terms for the side that buys");
    await page.click('[data-act="intro-accept-send"][data-intro="23"]');
    await until(() => apiCalls(world, "POST /introductions/accept").length === 1, "the accept of 23");
    eq(apiCalls(world, "POST /introductions/accept")[0].body, { introduction_id: 23 }, "the buyer's body");
    await page.waitForFunction(() => document.querySelectorAll('[data-act="intro-accept-open"][data-intro="23"]').length === 0);
    await page.click('[data-act="intro-accept-open"][data-intro="21"]');
    await page.waitForSelector("#introTerms-21 [data-np-terms-tick]");
    has(await page.textContent("#introTerms-21"), DOC_WORDS.host, "the Host Agreement after the redraw");
  });
  await step("ticked, Accept sends the Host Agreement's version; the row becomes introduced; Declarations show for the seller", async () => {
    await page.check("#introTerms-21 [data-np-terms-tick]");
    await page.click('[data-act="intro-accept-send"][data-intro="21"]');
    await until(() => apiCalls(world, "POST /introductions/accept").length === 2, "the accept of 21");
    eq(apiCalls(world, "POST /introductions/accept")[1].body, { introduction_id: 21, terms_version_id: TERMS_ID.host }, "the body");
    await page.waitForSelector("#declarations:not([hidden])");
    has(await page.textContent("#declarations"), "for what you sell through accepted introductions", "the seller's line");
    has(await page.textContent("#declarations"), "Your declaration is the record.", "the declarations line");
  });
  clean(world, errors, "the account page's board introductions");
  await context.close();

  {
    const world = newWorld({ user: USER, terms: TERMS_STATE(), summary: summary([ASKED]) });
    world.api["GET /terms/current"] = docTerms;
    world.api["POST /introductions/accept"] = () => [422, { error: "stale_terms", layer: "host" }];
    const { context, page, errors } = await visit(world);
    await step("an account module cached from before plan 078 draws no box; the worker's refusal asks the seller to refresh", async () => {
      await page.goto(`${APEX}/hub/account/`);
      await page.waitForSelector("#intro-21");
      await page.evaluate(() => { delete window.NPAccount.termsFor; delete window.NPAccount.termsBlock; });
      await page.click('[data-act="intro-accept-open"][data-intro="21"]');
      await page.click('[data-act="intro-accept-send"][data-intro="21"]');
      await page.waitForFunction(() => /Refresh it, then answer/.test(document.getElementById("introMsg-21").textContent));
    });
    clean(world, errors, "the account page with a stale module");
    await context.close();
  }
}

/* Plan 078: every terms screen under Terms 2.0. Three documents, each accepted
   once by the account: a dated copy beside every tick, nothing in front of an
   account already holding the version, and nobody asked to confirm an order.
   The numbers in the steps are the plan's test numbers. */
/* Terms Version 3 (Chris's briefing, 3 December 2026): the Host and Seeker acceptance screens
   show four points with the version beside them and a link to the full text and its PDF, not
   the whole document in a scrolling box. A version with no points written for it (2.0 in the
   part above) still gets the whole document, so a new version is never shown under old points. */
async function walkTermsSummary() {
  area = "Terms Version 3: the four points";
  const V3 = "3";
  const docTerms3 = (w, req) => (TERMS_ID[req.query.layer]
    ? [200, { ok: true, id: TERMS_ID[req.query.layer], layer: req.query.layer, version: V3, effective_at: "2026-12-08",
      title: "Walk", body_md: docBody(req.query.layer) }]
    : [422, { error: "unknown layer" }]);
  const state3 = (over = {}) => Object.assign({
    platform: HELD(TERMS_ID.platform, V3), host: { id: TERMS_ID.host, version: V3, accepted: false },
    seeker: { id: TERMS_ID.seeker, version: V3, accepted: false } }, over);
  const world3 = (over) => {
    const w = newWorld(Object.assign({ user: USER, terms: state3() }, over));
    w.api["GET /terms/current"] = docTerms3;
    w.api["POST /listings/search"] = () => [200, { ok: true, search_id: 77, matches: MATCHES, no_match: false,
      seeker_point: { lat: 53.8, lng: -1.55 }, region: "uk", region_unknown: false }];
    w.api["GET /opportunities/briefs"] = () => [200, { ok: true, briefs: BRIEFS }];
    return w;
  };
  const points = async (page, box, layer, name, first) => {
    await page.waitForSelector(`${box} [data-np-terms-summary="${layer}"]`);
    const text = await page.textContent(box);
    has(text, `The ${name} in short`, "the heading");
    has(text, "Version 3", "the version beside the points");
    has(text, first, "the first point");
    eq(await page.locator(`${box} [data-np-terms-summary="${layer}"] ol li`).count(), 4, "points");
    eq(await page.locator(`${box} .terms-scroll`).count(), 0, "a scrolling box");
    eq(text.includes(DOC_WORDS[layer]), false, "the whole document on screen");
    has(text, `These points are a summary. What you accept is the full ${name}`, "the summary line");
    eq(await page.getAttribute(`${box} .np-terms-summary-note a[target=_blank]`, "href"),
      `https://nexpoint.co.uk/hub/terms/#${layer}`, "Read the full text");
    has(await page.textContent(`${box} .np-terms-summary-note a[target=_blank]`), `Read the full ${name}`, "the link's words");
    eq(await page.getAttribute(`${box} a.np-terms-dl`, "href"), `https://api.nexpoint.co.uk/terms/${layer}/3.pdf`, "Download a copy");
    has(text, `I accept the ${name}, version 3`, "the tick");
    if (SHOTS) {
      await page.evaluate(() => document.fonts && document.fonts.ready);
      await page.locator(box).first().evaluate((n) => n.scrollIntoView({ block: "center" }));
      await page.waitForTimeout(500);
      await page.locator(box).first().screenshot({ path: join(SHOTS, `v3-points-${layer}-${box.replace(/[^a-z]/gi, "")}.png`) });
    }
  };

  {
    const world = world3();
    const { context, page, errors } = await visit(world);
    await step("the find form: the Seeker Agreement as four points and a link to the full text, and the tick still searches", async () => {
      await page.goto(`${PRINT}/find.html`);
      await page.waitForSelector("body[data-np-open]");
      await page.waitForSelector("#findForm");
      await page.click(deviceBox("rigid"));
      await page.fill("#fQuantity", "200");
      await page.click("#findSubmit");
      await page.waitForSelector("#stepTerms:not([hidden]) #searchTick");
      await points(page, "#stepTerms", "seeker", "Seeker Agreement", "It costs you nothing.");
      has(await page.textContent("#stepTerms"), "Keep to the rules.", "the fourth point");
      await page.check("#searchTick");
      await page.click("#searchAccept");
      await page.waitForSelector("#step2:not([hidden]) #capGrid .cap");
      eq(apiCalls(world, "POST /listings/search")[0].body.terms_version_id, TERMS_ID.seeker, "the version sent");
    });
    clean(world, errors, "the find form on Version 3");
    await context.close();
  }
  {
    const world = world3();
    const { context, page, errors } = await visit(world);
    await step("the board: a request on a SEEKING card draws the Host Agreement as four points (the shared block)", async () => {
      await page.goto(`${OPPS}/`);
      await page.waitForSelector("body[data-np-open]");
      await page.waitForFunction(() => document.querySelectorAll("#grid .op").length === 5, null, { timeout: 8000 });
      await page.click('#grid .op[data-ref="BRIEF NX-2625"]');
      await page.click('#briefContent [data-id="nx-2625"]');
      await points(page, "[data-np-terms]", "host", "Host Agreement", "What it costs.");
      has(await page.textContent("[data-np-terms]"), "Where the risk sits.", "the fourth point");
    });
    clean(world, errors, "the board on Version 3");
    await context.close();
  }
  {
    const world = world3();
    world.api["GET /listings/mine"] = () => [200, { ok: true, listing: { id: "listing-1", hub: "print", status: "live" },
      live: { id: 2, listing_id: "listing-1", revision_no: 2, status: "approved", address_line: "1 Works Road", town: "Leeds",
        postcode: "LS1 1AA", country: "United Kingdom", lat: 53.8, lng: -1.55, geocoded_at: "2026-10-01T09:00:00Z", ships_to: ["uk"],
        services: [], quality_notes: "ISO 13485", billing_period: "annual", attributes: {}, materials_all: ["pa12_nylon12"],
        processes_all: ["mjf"], min_lead_time_days: 5, submitted_at: "2026-10-01T09:00:00Z",
        machines: [{ revision_id: 2, position: 0, name: "HP MJF 5200", materials: ["pa12_nylon12"], count: 2, lead_time_days: 5,
          notes: null, attributes: { monthly_capacity: 400 } }] },
      pending: null, status: "live", host_terms_accepted_version_id: null,
      membership: { billed: true, period: "annual", rate: 1000 }, pending_changes: [] }];
    world.api["POST /listings"] = () => [200, { ok: true, listing_id: "listing-1", revision_id: 3, live_revision_id: 3, revision_no: 3,
      status: "live", geocoded: true, live_now: [{ field: "lead_time_days", machine: "HP MJF 5200", before: 5, after: 4, review: false }], waiting: [] }];
    const { context, page, errors } = await visit(world);
    await step("the listing form: the Host Agreement as four points, and the tick sends the version", async () => {
      await page.goto(`${PRINT}/offer.html`);
      await page.waitForSelector("#listingForm");
      await page.waitForSelector("#hostTermsBlock #hostTick");
      await points(page, "#hostTermsBlock", "host", "Host Agreement", "What it costs.");
      has(await page.textContent("#hostTermsBlock"), "A subscription of £1,000 a year or £100 a month", "the figures, to a signed-in host");
      await page.fill("#m-1-lead", "4");
      await page.check("#hostTick");
      await page.click("#listingSubmit");
      await until(() => apiCalls(world, "POST /listings").length === 1, "the save");
      eq(apiCalls(world, "POST /listings")[0].body.terms_version_id, TERMS_ID.host, "the version");
    });
    clean(world, errors, "the listing form on Version 3");
    await context.close();
  }
}

async function walkTerms() {
  area = "Terms 2.0 (plan 078)";
  const SEARCH_OK = () => [200, { ok: true, search_id: 77, matches: MATCHES, no_match: false,
    seeker_point: { lat: 53.8, lng: -1.55 }, region: "uk", region_unknown: false }];
  const termsWorld = (over) => {
    const w = newWorld(Object.assign({ user: USER, terms: TERMS_STATE() }, over));
    w.api["GET /terms/current"] = docTerms;
    w.api["POST /listings/search"] = SEARCH_OK;
    return w;
  };
  const openFind = async (page, origin = PRINT) => {
    await page.goto(`${origin}/find.html`);
    await page.waitForSelector("body[data-np-open]");
    await page.waitForSelector("#findForm");
    await page.click(deviceBox("rigid"));
    await page.fill("#fQuantity", "200");
  };
  const searches = (w) => apiCalls(w, "POST /listings/search");
  const noSideways = async (page, what) => eq(await page.evaluate(() =>
    document.documentElement.scrollWidth <= window.innerWidth + 1), true, `${what} scrolling sideways`);
  const phone = (page) => page.setViewportSize({ width: 375, height: 760 });
  const shot = async (page, name, selector) => {
    if (!SHOTS) return;
    for (const [size, viewport] of [["desktop", { width: 1280, height: 900 }], ["phone", { width: 375, height: 760 }]]) {
      await page.setViewportSize(viewport);
      await page.evaluate(() => document.fonts && document.fonts.ready);
      if (selector) await page.locator(selector).first().evaluate((n) => n.scrollIntoView({ block: "start" })).catch(() => {});
      await page.waitForTimeout(700);
      await page.screenshot({ path: join(SHOTS, `${name}-${size}.png`) });
    }
    await page.setViewportSize({ width: 1280, height: 900 });
  };

  /* ── the find page ── */
  for (const [hub, origin, noun] of [["print", PRINT, "sites"], ["mill", MILL, "cells"]]) {
    const world = termsWorld();
    const { context, page, errors } = await visit(world);
    await step(`42 ${hub}: a first search shows the Seeker Agreement with its words and a copy; unticked is refused; ticked searches`, async () => {
      await openFind(page, origin);
      has(await page.textContent(".lede"), `We show you the three ${noun} that fit best, by name. Pick one and your request goes straight to it.`, "the lede");
      await page.click("#findSubmit");
      await page.waitForSelector("#stepTerms:not([hidden]) #searchTick");
      const text = await page.textContent("#stepTerms");
      has(text, DOC_WORDS.seeker, "the Seeker Agreement");
      has(text, `Read this once and we show you the three ${noun} that fit best, by name. You will not be asked again unless these words change.`, "the hint");
      has(text, "I accept the Seeker Agreement, version 2.0", "the tick");
      await onScreen(page, "#stepTerms h2", "the gate's heading");
      await shot(page, `seeker-gate-${hub}`, "#stepTerms");
      eq((await page.textContent("#searchAccept")).trim(), "Accept and continue", "the button");
      eq(await page.getAttribute("#stepTerms a.np-terms-dl", "href"), "https://api.nexpoint.co.uk/terms/seeker/2.0.pdf", "Download a copy");
      has(await page.textContent("#stepTerms a.np-terms-dl"), "Download a copy", "the link's words");
      await page.click("#searchAccept");
      has(await page.textContent("#searchTermsErr"), "Read the Seeker Agreement and tick to accept it.", "the refusal");
      eq(searches(world).length, 0, "searches unticked");
      await page.check("#searchTick");
      await page.click("#searchAccept");
      await page.waitForSelector("#step2:not([hidden]) #capGrid .cap");
      eq(searches(world)[0].body.terms_version_id, TERMS_ID.seeker, "the version sent");
      eq(await page.locator("#stepTerms:not([hidden])").count(), 0, "the gate after the tick");
    });
    await step(`43 ${hub}: a second search goes straight to the results, with no gate on screen and no version in the body`, async () => {
      const reads = apiCalls(world, "GET /terms/current").length;
      await page.fill("#fQuantity", "300");
      await page.click("#findSubmit");
      await until(() => searches(world).length === 2, "the second search");
      await page.waitForSelector("#step2:not([hidden]) #capGrid .cap");
      eq(await page.locator("#stepTerms:not([hidden])").count(), 0, "the gate");
      eq("terms_version_id" in searches(world)[1].body, false, "a version in the body");
      eq(searches(world)[1].body.quantity, 300, "the ask as it now stands");
      eq(apiCalls(world, "GET /terms/current").length, reads, "terms read again");
      await shot(page, `second-search-${hub}`, "#step2");
    });
    clean(world, errors, `the find page on the ${hub} hub`);
    await context.close();
  }
  {
    const world = termsWorld({ terms: TERMS_STATE({ seeker: HELD(TERMS_ID.seeker) }) });
    const { context, page, errors } = await visit(world);
    await step("43 a returning seeker meets no gate, and the steps on screen close up: the form's own button shows the wait", async () => {
      await openFind(page);
      world.hang = new Set(["POST /listings/search"]);
      await page.click("#findSubmit");
      await page.waitForFunction(() => /Looking/.test(document.getElementById("findSubmit").textContent));
      eq(await page.isDisabled("#findSubmit"), true, "the button while it waits");
      eq(await page.evaluate(() => getComputedStyle(document.getElementById("stepTerms")).display), "none", "the terms step takes no number");
      world.hang = null;
    });
    await step("45 an error on a search with the gate hidden is shown where the seeker can see it", async () => {
      world.api["POST /listings/search"] = () => [500, { error: "search store failed" }];
      await openFind(page);
      await page.click("#findSubmit");
      await page.waitForSelector("#findErr:visible");
      has(await page.textContent("#findErr"), "We could not run that search just now", "the message");
      eq(await page.locator("#stepTerms:not([hidden])").count(), 0, "the gate");
      eq((await page.textContent("#findSubmit")).trim(), "Find the sites that fit", "the button, back to itself");
      eq(await page.isDisabled("#findSubmit"), false, "the button, free again");
    });
    await step("a failed terms read at the worker reads as a failed search, and asks for no tick", async () => {
      world.api["POST /listings/search"] = () => [502, { error: "terms read failed", layer: "seeker" }];
      await openFind(page);
      await page.click("#findSubmit");
      await page.waitForSelector("#findErr:visible");
      has(await page.textContent("#findErr"), "We could not run that search just now", "the message");
      eq(await page.locator("#stepTerms:not([hidden])").count(), 0, "the gate");
    });
    await step("44 stale_terms on a search opens the gate with the moved-on line, and the tick then searches", async () => {
      world.api["POST /listings/search"] = () => [422, { error: "stale_terms", layer: "seeker" }];
      await openFind(page);
      await page.click("#findSubmit");
      await page.waitForSelector("#stepTerms:not([hidden]) #searchTick");
      await page.waitForFunction(() => /The Seeker Agreement has been updated\. Read it again and tick to accept\./.test(document.getElementById("searchTermsErr").textContent));
      world.api["POST /listings/search"] = SEARCH_OK;
      await page.check("#searchTick");
      await page.click("#searchAccept");
      await page.waitForSelector("#step2:not([hidden]) #capGrid .cap");
      eq(searches(world).at(-1).body.terms_version_id, TERMS_ID.seeker, "the version the tick sends");
    });
    clean(world, errors, "a returning seeker");
    await context.close();
  }
  {
    const world = termsWorld();
    world.api["GET /terms/current"] = (w, req) => (req.query.layer === "seeker" ? [500, { error: "http_500" }] : docTerms(w, req));
    const { context, page, errors } = await visit(world);
    await step("a Seeker Agreement that cannot be read says so, and nothing is searched", async () => {
      await openFind(page);
      await page.click("#findSubmit");
      await page.waitForFunction(() => /We could not load the Seeker Agreement\. Refresh and try again\./.test(document.getElementById("searchTermsBlock").textContent));
      await page.click("#searchAccept");
      eq(searches(world).length, 0, "searches");
    });
    clean(world, errors, "a Seeker Agreement that cannot be read");
    await context.close();
  }
  {
    const world = termsWorld();
    const { context, page, errors } = await visit(world);
    await step("56 the stale module: a new find page with an old hub-account.js still searches, through the gate each time", async () => {
      await page.goto(`${PRINT}/find.html`);
      await page.waitForSelector("#findForm");
      await page.evaluate(() => { for (const k of ["termsFor", "noteAccepted", "termsPdfUrl", "termsBlock", "termsMoved"]) delete window.NPAccount[k]; });
      await page.click(deviceBox("rigid"));
      await page.fill("#fQuantity", "200");
      for (const n of [1, 2]) {
        await page.click("#findSubmit");
        await page.waitForSelector("#stepTerms:not([hidden]) #searchTick");
        eq(await page.getAttribute("#stepTerms a.np-terms-dl", "href"), "https://api.nexpoint.co.uk/terms/seeker/2.0.pdf", "Download a copy without the module");
        await page.check("#searchTick");
        await page.click("#searchAccept");
        await page.waitForSelector("#step2:not([hidden]) #capGrid .cap");
        eq([searches(world).length, searches(world)[n - 1].body.terms_version_id], [n, TERMS_ID.seeker], "the search and its version");
      }
    });
    clean(world, errors, "the stale module on the find page");
    await context.close();
  }
  {
    const world = termsWorld({ terms: null });
    const { context, page, errors } = await visit(world);
    await step("a failed read of what the account holds (terms: null) shows the gate, and the worker writes no second row", async () => {
      await openFind(page);
      await page.click("#findSubmit");
      await page.waitForSelector("#stepTerms:not([hidden]) #searchTick");
      eq(await page.locator("#npTermsGate").count(), 0, "the Platform gate");
    });
    clean(world, errors, "terms: null on the find page");
    await context.close();
  }

  /* ── no pop-up for a new version of the Platform Terms ──
     Will, 12 November 2026: the Platform Terms are accepted when an account is
     made or joined, and nowhere else. An account that holds an older version
     is not stopped by a pop-up on any page, and nothing reads the document or
     sends an acceptance by itself. */
  for (const [what, address, ready] of [
    ["the account page", `${APEX}/hub/account/`, "body[data-np-open]"],
    ["the main site", `${APEX}/`, null],
  ]) {
    const world = termsWorld({ terms: TERMS_STATE({ platform: { id: 10, version: "1.9", accepted: false } }), summary: EMPTY_SUMMARY });
    const { context, page, errors } = await visit(world);
    await step(`an account holding an older Platform version sees no pop-up on ${what}`, async () => {
      await page.goto(address);
      if (ready) await page.waitForSelector(ready);
      await page.waitForFunction(() => window.NPAccount && NPAccount.ready);
      await page.evaluate(() => NPAccount.ready);
      await settled(page);
      await page.waitForTimeout(300);
      eq(await page.locator("#npTermsGate").count(), 0, "the pop-up");
      eq(await page.evaluate(() => document.documentElement.style.overflow), "", "the page still scrolls");
      eq(apiCalls(world, "GET /terms/current").filter((c) => c.query.layer === "platform").length, 0, "reads of the Platform Terms");
      eq(apiCalls(world, "POST /terms/platform/accept").length, 0, "accepts sent");
    });
    clean(world, errors, `no Platform pop-up on ${what}`);
    await context.close();
  }
  {
    const world = termsWorld({ user: null, terms: TERMS_STATE({ platform: { id: 10, version: "1.9", accepted: false } }) });
    const { context, page, errors } = await visit(world);
    await step("signing in with an older Platform version opens no pop-up either", async () => {
      await page.goto(`${APEX}/`);
      await page.waitForFunction(() => window.NPAccount && NPAccount.ready);
      await page.evaluate(() => NPAccount.ready);
      await page.evaluate(([e, p]) => NPAccount.signIn(e, p), [USER.email, PASSWORD]);
      await until(() => apiCalls(world, "GET /auth/me").length > 1, "the terms read after the sign-in");
      await settled(page);
      await page.waitForTimeout(300);
      eq(await page.locator("#npTermsGate").count(), 0, "the pop-up");
      eq(apiCalls(world, "POST /terms/platform/accept").length, 0, "accepts sent");
    });
    clean(world, errors, "no Platform pop-up after a sign-in");
    await context.close();
  }

  /* ── the listing form ── */
  {
    const world = newWorld({ user: USER });
    world.api["GET /listings/mine"] = () => [200, { ok: true, listing: { id: "listing-1", hub: "print", status: "live" },
      live: { id: 2, listing_id: "listing-1", revision_no: 2, status: "approved", address_line: "1 Works Road", town: "Leeds",
        postcode: "LS1 1AA", country: "United Kingdom", lat: 53.8, lng: -1.55, geocoded_at: "2026-10-01T09:00:00Z", ships_to: ["uk"],
        services: [], quality_notes: "ISO 13485", billing_period: "annual", attributes: {}, materials_all: ["pa12_nylon12"],
        processes_all: ["mjf"], min_lead_time_days: 5, submitted_at: "2026-10-01T09:00:00Z",
        machines: [{ revision_id: 2, position: 0, name: "HP MJF 5200", materials: ["pa12_nylon12"], count: 2, lead_time_days: 5,
          notes: null, attributes: { monthly_capacity: 400 } }] },
      pending: null, status: "live", host_terms_accepted_version_id: TERMS_ID.host,
      membership: { billed: true, period: "annual", rate: 1000 }, pending_changes: [] }];
    world.api["GET /terms/current"] = docTerms;
    let refuse = true;
    world.api["POST /listings"] = () => {
      if (refuse) { refuse = false; return [422, { error: "stale_terms", layer: "host" }]; }
      return [200, { ok: true, listing_id: "listing-1", revision_id: 3, live_revision_id: 3, revision_no: 3, status: "live", geocoded: true,
        live_now: [{ field: "lead_time_days", machine: "HP MJF 5200", before: 5, after: 4, review: false }], waiting: [] }];
    };
    const { context, page, errors } = await visit(world);
    await step("47 an edit by a host whose agreement moved on is refused, the block redraws with the tick, and what was typed stays", async () => {
      await page.goto(`${PRINT}/offer.html`);
      await page.waitForSelector("#listingForm");
      await page.waitForFunction(() => /still applies/.test(document.getElementById("hostTermsBlock").textContent));
      await shot(page, "listing-held", "#hostCommit");
      await page.fill("#m-1-lead", "4");
      await page.click("#listingSubmit");
      await page.waitForSelector("#hostTick");
      await shot(page, "listing-tick", "#hostCommit");
      has(await page.textContent("#listingErr"), "The Host Agreement has been updated. Read it again and tick to accept.", "the reason");
      eq(await page.inputValue("#m-1-lead"), "4", "what was typed");
      await page.click("#listingSubmit");
      has(await page.textContent("#listingErr"), "Read the Host Agreement and tick to accept it.", "still refused unticked");
      eq(apiCalls(world, "POST /listings").length, 1, "posts unticked");
      await page.check("#hostTick");
      await page.click("#listingSubmit");
      await until(() => apiCalls(world, "POST /listings").length === 2, "the second save");
      eq(apiCalls(world, "POST /listings")[1].body.terms_version_id, TERMS_ID.host, "the version");
    });
    clean(world, errors, "a listing edit whose agreement moved on");
    await context.close();
  }

  /* ── the board ── */
  const openBoard = async (page) => {
    await page.goto(`${OPPS}/`);
    await page.waitForSelector("body[data-np-open]");
    await page.waitForFunction(() => document.querySelectorAll("#grid .op").length === 5, null, { timeout: 8000 });
  };
  const boardWorld = (over) => {
    const w = termsWorld(over);
    w.api["GET /opportunities/briefs"] = () => [200, { ok: true, briefs: BRIEFS }];
    return w;
  };
  const card = (n) => `#grid .op[data-ref="BRIEF NX-${n}"]`;
  {
    /* A closed account signs in but is served no cards (plan 069). The board says so and
       where to reopen, rather than standing empty (Will, 9 November 2026). */
    const world = boardWorld({ closed: { at: "2026-10-22T09:00:00Z" } });
    world.api["GET /opportunities/briefs"] = (w) => (w.closed ? [403, { error: "account_closed" }] : [200, { ok: true, briefs: BRIEFS }]);
    const { context, page } = await visit(world);
    await step("a closed account meets a line saying so and the way to reopen, not an empty board", async () => {
      await page.goto(`${OPPS}/`);
      await page.waitForSelector("body[data-np-open]");
      await page.waitForSelector("#boardClosed:not([hidden])", { timeout: 8000 });
      has(await page.textContent("#boardClosed"), "This account is closed.", "the line");
      eq(await page.getAttribute("#boardClosed a", "href"), "https://nexpoint.co.uk/hub/account/", "the way to reopen");
      eq(await page.locator("#grid .op").count(), 0, "cards");
      return eq(await page.isVisible("#filters"), false, "the filters");
    });
    await step("an open account never sees that line", async () => {
      world.closed = null;
      await page.goto(`${OPPS}/`);
      await page.waitForFunction(() => document.querySelectorAll("#grid .op").length === 5, null, { timeout: 8000 });
      return eq(await page.isHidden("#boardClosed"), true, "the line");
    });
    await context.close();
  }
  {
    /* Audit of 11 November 2026, findings 10b-04 and 10b-03. A board that could not be read
       used to stand empty under "0 opportunities live": it now says so and offers the read
       again, an empty board says something else, and the count shows only once it is known.
       The page loads no script from an outside network, and signing out still clears the
       old session its storage may hold. */
    const world = boardWorld({ briefsDown: true });
    world.api["GET /opportunities/briefs"] = (w) => (w.briefsDown ? [502, { error: "briefs unavailable" }]
      : [200, { ok: true, briefs: w.briefsNone ? [] : BRIEFS }]);
    const { context, page, errors } = await visit(world);
    await step("a board that could not be read says so, shows no count and no filters", async () => {
      await page.goto(`${OPPS}/`);
      await page.waitForSelector("body[data-np-open]");
      await page.waitForSelector("#boardFailed:not([hidden])", { timeout: 8000 });
      has(await page.textContent("#boardFailed"), "The board did not load. Try again, or email hello@nexpoint.co.uk.", "the line");
      eq((await page.textContent("#boardRetry")).trim(), "Load the board again", "the button");
      eq(await page.isVisible("#statLive"), false, "the live count");
      eq(await page.isVisible("#boardEmpty"), false, "the empty-board line");
      eq(await page.locator("#grid .op").count(), 0, "cards");
      return eq(await page.isVisible("#filters"), false, "the filters");
    });
    await step("the button reads the board again, and the cards, the count and the filters arrive", async () => {
      world.briefsDown = false;
      await page.click("#boardRetry");
      await page.waitForFunction(() => document.querySelectorAll("#grid .op").length === 5, null, { timeout: 8000 });
      eq(await page.isVisible("#boardFailed"), false, "the line");
      eq(await page.isVisible("#statLive"), true, "the live count");
      eq((await page.textContent("#statLiveCount")).trim(), "5", "the number");
      return eq(await page.isVisible("#filters"), true, "the filters");
    });
    await step("a board with nothing on it says that instead, with no count and no button", async () => {
      world.briefsNone = true;
      await page.goto(`${OPPS}/`);
      await page.waitForSelector("#boardEmpty:not([hidden])", { timeout: 8000 });
      has(await page.textContent("#boardEmpty"), "No opportunities are on the board just now. We verify each one before it goes on the board.", "the line");
      eq(await page.isVisible("#boardFailed"), false, "the could-not-load line");
      eq(await page.isVisible("#statLive"), false, "the live count");
      return eq(await page.isVisible("#filters"), false, "the filters");
    });
    await step("the page loads no script from an outside network, and Sign out clears the old session's storage", async () => {
      eq(await page.locator('script[src*="jsdelivr"], script[src*="supabase"]').count(), 0, "outside script tags");
      const key = `sb-${DB_HOST.split(".")[0]}-auth-token`;
      await page.evaluate((k) => localStorage.setItem(k, "{}"), key);
      /* While the Coming soon sign is up (1 December 2026) the wall is down, so
         signing out reloads the board, locked, instead of moving to the door.
         When the sign comes down, put back the wait for the door at APEX/hub/. */
      const reloaded = page.waitForEvent("load");
      await page.click('#memberStrip button[onclick="signOut()"]');
      await reloaded;
      eq(new URL(page.url()).origin, OPPS, "still on the board after signing out");
      eq(apiCalls(world, "POST /auth/logout").length, 1, "sign-outs sent to the hub account");
      await page.goto(`${OPPS}/assets/nexpoint-logo.png`);
      return eq(await page.evaluate((k) => localStorage.getItem(k), key), null, "the old session's key");
    });
    clean(world, errors, "the board's read");
    await context.close();
  }
  const openPost = async (page) => {
    await openBoard(page);
    await page.click("#post button.btn-primary");
    await page.waitForSelector('#formContent input[name="direction"]');
  };
  const chooseDirection = async (page, value, words) => {
    await page.check(`input[name="direction"][value="${value}"]`);
    await page.waitForFunction((w) => document.querySelector("[data-post-terms]").textContent.includes(w), words);
  };
  {
    const world = boardWorld();
    const { context, page, errors } = await visit(world);
    await step("48 a post asks what it is before any document: nothing chosen shows none, and the button waits", async () => {
      await openPost(page);
      await page.waitForFunction(() => /Choose what this post is/.test(document.querySelector("[data-post-terms]").textContent));
      await settled(page);
      eq(await page.locator('input[name="direction"]:checked').count(), 0, "a choice made for them");
      eq(await page.locator("#formContent .terms-scroll, #formContent [data-np-terms-tick]").count(), 0, "a document before the choice");
      eq(await page.isDisabled('#formContent button[type="submit"]'), true, "the button");
      eq(apiCalls(world, "GET /terms/current").length, 0, "documents read");
      await shot(page, "post-choose", "#formContent");
    });
    await step("48 what a post says it is draws its document: seeking the Seeker Agreement, offering and both the Host Agreement", async () => {
      await chooseDirection(page, "Offering New Opportunities", DOC_WORDS.host);
      await chooseDirection(page, "Seeking New Opportunities", DOC_WORDS.seeker);
      eq((await page.textContent("[data-post-terms]")).includes(DOC_WORDS.host), false, "the Host Agreement on a seeking post");
      eq(await page.isDisabled('#formContent button[type="submit"]'), true, "the button before the tick");
      await shot(page, "post-seeking", "#formContent");
      await chooseDirection(page, "Both", DOC_WORDS.host);
    });
    await step("48 a seeking post sends the Seeker Agreement's version and says what it is", async () => {
      await chooseDirection(page, "Seeking New Opportunities", DOC_WORDS.seeker);
      await page.fill('#formContent textarea[name="fit"]', "Looking for a lab in Bath.");
      await page.check("#formContent [data-np-terms-tick]");
      await page.click('#formContent button[type="submit"]');
      await until(() => apiCalls(world, "POST /requests").length === 1, "the post");
      const b = apiCalls(world, "POST /requests")[0].body;
      eq([b.payload.direction, b.terms_version_id], ["Seeking New Opportunities", TERMS_ID.seeker], "the post");
      await page.waitForSelector("#formContent .success");
    });
    await step("49 a request on a SEEKING card draws the Host Agreement, and on a two-way card the Seeker Agreement", async () => {
      await openBoard(page);
      await page.click(card(2625));
      await page.click('#briefContent [data-id="nx-2625"]');
      await page.waitForSelector("[data-np-terms] .terms-scroll");
      has(await page.textContent("[data-np-terms]"), DOC_WORDS.host, "SEEKING");
      await shot(page, "request-host-agreement", "#npAccountContent");
      await openBoard(page);
      await page.click(card(2626));
      await page.click('#briefContent [data-id="nx-2626"]');
      await page.waitForSelector("[data-np-terms] .terms-scroll");
      has(await page.textContent("[data-np-terms]"), DOC_WORDS.seeker, "TWO-WAY");
    });
    clean(world, errors, "the board's documents");
    await context.close();
  }
  {
    const world = boardWorld({ terms: TERMS_STATE({ host: HELD(TERMS_ID.host), seeker: HELD(TERMS_ID.seeker) }) });
    const { context, page, errors } = await visit(world);
    await step("48 a post by an account holding the agreement shows the held line, no tick, and sends no version", async () => {
      await openPost(page);
      await page.check('input[name="direction"][value="Offering New Opportunities"]');
      await page.waitForFunction(() => /still applies/.test(document.querySelector("[data-post-terms]").textContent));
      has(await page.textContent("[data-post-terms]"), "Your Host Agreement v2.0 still applies. Read it · Download a copy", "the held line");
      await shot(page, "post-held", "[data-post-terms]");
      eq(await page.locator("#formContent [data-np-terms-tick], #formContent .terms-scroll").count(), 0, "a tick");
      await page.check('input[name="direction"][value="Seeking New Opportunities"]');
      await page.waitForFunction(() => document.querySelector("[data-post-terms]").textContent.trim() === "");
      eq(await page.isDisabled('#formContent button[type="submit"]'), false, "the button");
      await page.fill('#formContent textarea[name="fit"]', "Looking for a lab in Bath.");
      await page.click('#formContent button[type="submit"]');
      await until(() => apiCalls(world, "POST /requests").length === 1, "the post");
      eq("terms_version_id" in apiCalls(world, "POST /requests")[0].body, false, "a version in the body");
    });
    await step("49 a request by an account holding its document shows no terms box and sends no version", async () => {
      await openBoard(page);
      await page.click(card(2620));
      await page.click('#briefContent [data-id="nx-2620"]');
      await page.waitForFunction(() => { const b = document.querySelector("[data-np-send]"); return b && !b.disabled; });
      eq(await page.locator("[data-np-terms] .terms-scroll, [data-np-terms] [data-np-terms-tick]").count(), 0, "a tick");
      eq((await page.textContent("[data-np-terms]")).trim(), "", "the seeker's box");
      await page.click("[data-np-send]");
      await until(() => apiCalls(world, "POST /requests").length === 2, "the request");
      eq("terms_version_id" in apiCalls(world, "POST /requests")[1].body, false, "a version in the body");
    });
    clean(world, errors, "an account holding both agreements");
    await context.close();
  }
  {
    const world = boardWorld();
    const { context, page, errors } = await visit(world);
    await step("a request accepted once needs no tick on the next: the page remembers without a reload", async () => {
      await openBoard(page);
      await page.click(card(2620));
      await page.click('#briefContent [data-id="nx-2620"]');
      await page.waitForSelector("[data-np-terms] [data-np-terms-tick]");
      await page.check("[data-np-terms] [data-np-terms-tick]");
      await page.click("[data-np-send]");
      await until(() => apiCalls(world, "POST /requests").length === 1, "the first request");
      await page.waitForSelector("[data-np-done]");
      await page.click("[data-np-done]");
      await page.evaluate(() => closeAll());
      await page.click(card(2621));
      await page.click('#briefContent [data-id="nx-2621"]');
      await page.waitForFunction(() => { const b = document.querySelector("[data-np-send]"); return b && !b.disabled; });
      eq(await page.locator("[data-np-terms] [data-np-terms-tick]").count(), 0, "a second tick");
    });
    clean(world, errors, "two requests on one page");
    await context.close();
  }
  {
    const world = boardWorld({ closed: { at: "2026-10-22T09:00:00Z" }, terms: null });
    const { context, page, errors } = await visit(world);
    await step("a closed account on the board is shown no document and no tick, and told where Reopen lives", async () => {
      await openBoard(page);
      await page.click(card(2620));
      await page.click('#briefContent [data-id="nx-2620"]');
      await page.waitForFunction(() => /This account is closed/.test(document.querySelector("[data-np-terms]").textContent));
      eq(await page.locator("[data-np-terms] .terms-scroll, [data-np-terms] [data-np-terms-tick]").count(), 0, "a document");
      eq(await page.isDisabled("[data-np-send]"), true, "the button");
      eq(apiCalls(world, "GET /terms/current").length, 0, "documents read");
    });
    clean(world, errors, "a closed account on the board");
    await context.close();
  }
  {
    const world = boardWorld();
    let fail = true;
    world.api["POST /opportunities/code"] = () => {
      if (fail) { fail = false; return [500, { error: "http_500" }]; }
      return [200, { ok: true, code: "WALK10", code_terms: "10% off the first order" }];
    };
    const { context, page, errors } = await visit(world);
    await step("a code that fails to show says so and offers the button again, and the second click shows it", async () => {
      await openBoard(page);
      await page.click(card(2622));
      await page.click('#briefContent [data-id="nx-2622"]');
      await page.waitForFunction(() => /That did not work/.test(document.getElementById("codeErr").textContent));
      await page.click('#codeActs [data-id="nx-2622"]');
      await page.waitForSelector("#formContent [data-code]");
      eq(await page.locator("#codeWait").count(), 0, "the waiting line");
    });
    clean(world, errors, "a code that fails once");
    await context.close();
  }

  /* ── the account page ── */
  const soon = new Date(Date.now() + 3 * 864e5).toISOString();
  const answerIntro = { id: 7, ref: "INTRO-0007", hub: "print", stage: "awaiting_acceptance", seeker_request_id: 3, accepted_a_at: null,
    accepted_b_at: null, acceptance_expires_at: soon, declined_at: null, created_at: new Date().toISOString(), role: "provider", seller: true, introduced_at: null };
  const hostOrg = {
    org: { id: 41, name: "ZZ Walk Test Ltd", role: "owner", sub_status: "trial", host_print: "approved", host_mill: "none" },
    site: { org_id: 41, name: "ZZ Walk Test Ltd", town: "Leeds", country: "United Kingdom", host_print: "approved", host_mill: "none", verified: true },
    hubs_used: ["print"],
  };
  {
    const world = termsWorld({ summary: Object.assign({}, EMPTY_SUMMARY, hostOrg, { introductions: [answerIntro],
      offers: [{ introduction_id: 7, ref: "INTRO-0007", hub: "print", acceptance_expires_at: soon,
        request: { material: "pa12_nylon12", quantity: 40, cadence: "one_off", town: "Bristol", country: "United Kingdom" } }] }) });
    world.api["POST /introductions/accept"] = (w, req) => {
      if (w.answerStale) { w.answerStale = false; return [422, { error: "stale_terms", layer: "host" }]; }
      w.summary = Object.assign({}, w.summary, { introductions: [Object.assign({}, answerIntro, { stage: "introduced", introduced_at: new Date().toISOString(), acceptance_expires_at: null })] });
      return [200, { ok: true, stage: "introduced", ref: "INTRO-0007" }];
    };
    const { context, page, errors } = await visit(world);
    await step("52 answering when the host holds nothing: the Host Agreement shows, unticked is refused, and declining asks for nothing", async () => {
      await page.goto(`${APEX}/hub/account/`);
      await page.waitForSelector('[data-act="intro-accept-open"][data-intro="7"]');
      await page.click('[data-act="intro-accept-open"][data-intro="7"]');
      await page.waitForSelector("#introTerms-7 [data-np-terms-tick]");
      const text = await page.textContent("#introTerms-7");
      has(text, DOC_WORDS.host, "the document");
      has(text, "I accept the Host Agreement, version 2.0", "the tick");
      has(text, "Download a copy", "the copy");
      await shot(page, "answer-host-agreement", "#introAnswer-7");
      await page.click('[data-act="intro-accept-send"][data-intro="7"]');
      has(await page.textContent("#introMsg-7"), "Read the Host Agreement and tick to accept it.", "the refusal");
      eq(apiCalls(world, "POST /introductions/accept").length, 0, "accepts unticked");
    });
    await step("52 a version that moved on redraws the block with the reason; the tick then sends the id", async () => {
      world.answerStale = true;
      await page.check("#introTerms-7 [data-np-terms-tick]");
      await page.click('[data-act="intro-accept-send"][data-intro="7"]');
      await page.waitForFunction(() => /The Host Agreement has been updated/.test(document.getElementById("introTerms-7").textContent));
      eq(await page.isChecked("#introTerms-7 [data-np-terms-tick]"), false, "the tick");
      await page.check("#introTerms-7 [data-np-terms-tick]");
      await page.click('[data-act="intro-accept-send"][data-intro="7"]');
      await until(() => apiCalls(world, "POST /introductions/accept").length === 2, "the second send");
      eq(apiCalls(world, "POST /introductions/accept")[1].body, { introduction_id: 7, terms_version_id: TERMS_ID.host }, "the body");
      await page.waitForFunction(() => document.querySelectorAll('[data-act="intro-accept-open"][data-intro="7"]').length === 0);
    });
    clean(world, errors, "answering while holding nothing");
    await context.close();
  }
  {
    const decl = { due_state: "due", period_open: "2026-10", hub: "print", history: [], items: [{ introduction_id: 7, ref: "INTRO-0007", seeker_town: "Bristol", seeker_country: "United Kingdom" }] };
    const world = termsWorld({ summary: Object.assign({}, EMPTY_SUMMARY, hostOrg, { declarations: decl }) });
    world.api["POST /declarations"] = () => [200, { ok: true }];
    const { context, page, errors } = await visit(world);
    /* Plan 098: an untouched form is not a nil return. The row is answered
       first, then the Host Agreement, then a month with no orders asks once
       more; only the confirm press sends it. */
    await step("31 a declaration by a seller holding nothing shows the Host Agreement; an untouched form sends nothing; a nil return is asked once more, and the tick goes with it", async () => {
      await page.goto(`${APEX}/hub/account/`);
      await page.waitForSelector("#declTerms [data-np-terms-tick]");
      has(await page.textContent("#declTerms"), DOC_WORDS.host, "the document");
      has(await page.textContent("#declarations .acct-card"), "One line per introduction. Enter what came through, or tick Nothing where no orders came through. Every introduction needs one or the other.", "the hint");
      // Plan 104 (R7-16): what to do about a currency the form does not offer.
      has(await page.textContent("#declarations .acct-card"), "If you invoiced in any currency that is not on the list, convert the amount and declare it in US dollars. Any question, email hello@nexpoint.co.uk.", "the line about another currency");
      await shot(page, "declaration-host-agreement", "#declTerms");
      await page.click('[data-act="decl-submit"]');
      await page.waitForFunction(() => /Answer INTRO-0007/.test(document.getElementById("declMsg-2026-10").textContent));
      eq(await page.textContent("#declMsg-2026-10"), "Answer INTRO-0007: enter a value, or tick Nothing if no orders came through.", "the blank row's words");
      eq(await page.evaluate(() => document.activeElement && document.activeElement.id), "decl-2026-10-7-value", "the focus");
      eq(apiCalls(world, "POST /declarations").length, 0, "declarations from an untouched form");
      await page.check("#decl-2026-10-7-nothing");
      await page.click('[data-act="decl-submit"]');
      await page.waitForFunction(() => /tick to accept it/.test(document.getElementById("declMsg-2026-10").textContent));
      eq(apiCalls(world, "POST /declarations").length, 0, "declarations unticked");
      await page.check("#declTerms [data-np-terms-tick]");
      await page.click('[data-act="decl-submit"]');
      await page.waitForSelector("#declNil-2026-10:not([hidden])");
      eq(await page.textContent("#declMsg-2026-10"), "You are declaring that no orders came through any of your 3D Print Hub introductions in October 2026. Your declaration is the record. Confirm it, or go back and enter what came through.", "the question");
      eq((await page.textContent('#declNil-2026-10 [data-act="decl-nil-confirm"]')).trim(), "Confirm no orders on the 3D Print Hub in October 2026", "the confirm button");
      eq((await page.textContent('#declNil-2026-10 [data-act="decl-nil-back"]')).trim(), "Go back to the form", "the way back");
      eq(await page.isVisible("#declSubmit-2026-10"), false, "the Send button while the question shows");
      eq(apiCalls(world, "POST /declarations").length, 0, "declarations before the nil return is confirmed");
      await shot(page, "declaration-nil-question", "#declarations");
      await page.click('[data-act="decl-nil-confirm"]');
      await until(() => apiCalls(world, "POST /declarations").length === 1, "the declaration");
      const sent = apiCalls(world, "POST /declarations")[0].body;
      eq(sent.terms_version_id, TERMS_ID.host, "the version");
      eq(sent.nothing_this_month, true, "the nil flag");
      eq(sent.lines, [], "the lines");
      eq(sent.nothing_for, [7], "the introductions ticked Nothing");
      await page.waitForFunction(() => /^Sent\./.test(document.getElementById("declMsg-2026-10").textContent));
      eq(await page.textContent("#declMsg-2026-10"), "Sent. No orders declared on the 3D Print Hub for October 2026.", "the words after a nil return");
    });
    clean(world, errors, "a declaration while holding nothing");
    await context.close();
  }
  {
    const decl = { due_state: "due", period_open: "2026-10", hub: "print", history: [], items: [{ introduction_id: 7, ref: "INTRO-0007" }] };
    const world = termsWorld({ terms: TERMS_STATE({ host: HELD(TERMS_ID.host) }), summary: Object.assign({}, EMPTY_SUMMARY, hostOrg, { declarations: decl }) });
    world.api["POST /declarations"] = () => [200, { ok: true }];
    const { context, page, errors } = await visit(world);
    /* Plan 104 (R7-25): the worker refuses a decimal in Units with a code the
       page had no words for. The page now refuses it first, in words, and
       sends nothing. The step after this one opens the page afresh. */
    await step("a decimal in Units is refused on the page in words, the focus goes to the Units box, and nothing is sent (plan 104)", async () => {
      await page.goto(`${APEX}/hub/account/`);
      await page.waitForSelector('[data-act="decl-submit"]');
      await settled(page);
      await page.fill("#decl-2026-10-7-units", "1.5");
      await page.fill("#decl-2026-10-7-value", "120");
      await page.click('[data-act="decl-submit"]');
      await page.waitForFunction(() => /Enter Units/.test(document.getElementById("declMsg-2026-10").textContent));
      eq(await page.textContent("#declMsg-2026-10"), "Enter Units for INTRO-0007 as a whole number, such as 12, or leave Units empty.", "the words for a decimal in Units");
      eq(await page.evaluate(() => document.activeElement && document.activeElement.id), "decl-2026-10-7-units", "the focus");
      eq(apiCalls(world, "POST /declarations").length, 0, "declarations sent");
    });
    await step("a declaration by a host holding the version shows no block and sends no version; a value goes on the first press", async () => {
      await page.goto(`${APEX}/hub/account/`);
      await page.waitForSelector('[data-act="decl-submit"]');
      await settled(page);
      eq(await page.locator("#declTerms .terms-scroll, #declTerms [data-np-terms-tick]").count(), 0, "a terms block");
      eq(await page.locator('[data-act="decl-keep"]').count(), 0, "Keep what I sent on a month not yet sent");
      await page.fill("#decl-2026-10-7-value", "120");
      await page.click('[data-act="decl-submit"]');
      await until(() => apiCalls(world, "POST /declarations").length === 1, "the declaration");
      const sent = apiCalls(world, "POST /declarations")[0].body;
      eq("terms_version_id" in sent, false, "a version");
      eq(sent.nothing_this_month, false, "the nil flag");
      eq(sent.lines, [{ introduction_id: 7, units: null, value: 120, currency: "GBP" }], "the lines");
      eq(sent.nothing_for, [], "the introductions ticked Nothing");
      await page.waitForFunction(() => /^Sent\./.test(document.getElementById("declMsg-2026-10").textContent));
      eq(await page.textContent("#declMsg-2026-10"), "Sent. Thank you.", "the words after a declaration with lines");
    });
    clean(world, errors, "a declaration while holding the version");
    await context.close();
  }
  {
    /* Plan 098: the way back from the nil-return question, and a row that
       carries both figures and a Nothing tick. */
    /* On the Mill Hub, so the nil-return words are seen naming the other hub. */
    const decl = { due_state: "due", period_open: "2026-10", hub: "mill", history: [], items: [{ introduction_id: 7, ref: "INTRO-0007" }] };
    const world = termsWorld({ terms: TERMS_STATE({ host: HELD(TERMS_ID.host) }), summary: Object.assign({}, EMPTY_SUMMARY, hostOrg, { declarations: decl }) });
    world.api["POST /declarations"] = () => [200, { ok: true }];
    const { context, page, errors } = await visit(world);
    await step("a nil return can be stepped back from: Go back to the form returns the Send button and sends nothing; figures beside a Nothing tick are refused; the value then goes as a line", async () => {
      await page.goto(`${APEX}/hub/account/`);
      await page.waitForSelector('[data-act="decl-submit"]');
      await settled(page);
      await page.check("#decl-2026-10-7-nothing");
      await page.click('[data-act="decl-submit"]');
      await page.waitForSelector("#declNil-2026-10:not([hidden])");
      eq(await page.textContent("#declMsg-2026-10"), "You are declaring that no orders came through any of your Mill Hub introductions in October 2026. Your declaration is the record. Confirm it, or go back and enter what came through.", "the question on the Mill Hub");
      eq((await page.textContent('#declNil-2026-10 [data-act="decl-nil-confirm"]')).trim(), "Confirm no orders on the Mill Hub in October 2026", "the confirm button on the Mill Hub");
      eq(await page.isVisible("#declSubmit-2026-10"), false, "the Send button while the question shows");
      await page.click('[data-act="decl-nil-back"]');
      await page.waitForSelector("#declSend-2026-10:not([hidden])");
      eq(await page.isVisible("#declSubmit-2026-10"), true, "the Send button after going back");
      eq(await page.isVisible("#declNil-2026-10"), false, "the confirm buttons after going back");
      eq(await page.isVisible("#declMsg-2026-10"), false, "the question after going back");
      eq(apiCalls(world, "POST /declarations").length, 0, "declarations after going back");
      await page.fill("#decl-2026-10-7-value", "250");
      await page.click('[data-act="decl-submit"]');
      await page.waitForFunction(() => /Nothing tick/.test(document.getElementById("declMsg-2026-10").textContent));
      eq(await page.textContent("#declMsg-2026-10"), "INTRO-0007 has figures and a Nothing tick. Clear the figures or untick Nothing.", "the words for figures beside a tick");
      eq(apiCalls(world, "POST /declarations").length, 0, "declarations with figures beside a tick");
      await page.uncheck("#decl-2026-10-7-nothing");
      await page.click('[data-act="decl-submit"]');
      await until(() => apiCalls(world, "POST /declarations").length === 1, "the declaration");
      const sent = apiCalls(world, "POST /declarations")[0].body;
      eq(sent.nothing_this_month, false, "the nil flag");
      eq(sent.hub, "mill", "the hub");
      eq(sent.lines, [{ introduction_id: 7, units: null, value: 250, currency: "GBP" }], "the lines");
      eq(sent.nothing_for, [], "the introductions ticked Nothing");
    });
    clean(world, errors, "a nil return stepped back from");
    await context.close();
  }
  {
    /* Plan 098, decision 4: a sent declaration can be changed. The form opens
       empty under a note that says what a second send does. */
    const decl = { due_state: "submitted", period_open: "2026-10", hub: "print", history: [{ period: "2026-10", hub: "print", status: "nothing", submitted_at: "2026-11-02T09:00:00Z" }],
      items: [{ introduction_id: 7, ref: "INTRO-0007", seeker_town: "Bristol", seeker_country: "United Kingdom" }] };
    const world = termsWorld({ terms: TERMS_STATE({ host: HELD(TERMS_ID.host) }), summary: Object.assign({}, EMPTY_SUMMARY, hostOrg, { declarations: decl }) });
    world.api["POST /declarations"] = () => [200, { ok: true }];
    const { context, page, errors } = await visit(world);
    await step("a sent declaration offers Change this declaration; the form opens empty with the replace note, and what is sent replaces the month", async () => {
      await page.goto(`${APEX}/hub/account/`);
      await page.waitForSelector('[data-act="decl-change"]');
      await settled(page);
      has(await page.textContent("#declarations"), "Declared for October 2026. Nothing else to send.", "the sent line");
      eq((await page.textContent('[data-act="decl-change"]')).trim(), "Change this declaration", "the button");
      eq(await page.locator('[data-act="decl-submit"]').count(), 0, "a form before it is asked for");
      await shot(page, "declaration-sent-change", "#declarations");
      await page.click('[data-act="decl-change"]');
      await page.waitForSelector('[data-act="decl-submit"]');
      const text = await page.textContent("#declarations");
      has(text, "You are changing your declaration for October 2026. What you send now replaces what you sent before, so answer every introduction again.", "the replace note");
      eq(/Open now|Overdue|sent a reminder/.test(text), false, "a due line on a month that is being changed");
      eq(await page.inputValue("#decl-2026-10-7-value"), "", "the value the form opens with");
      eq(await page.isChecked("#decl-2026-10-7-nothing"), false, "the Nothing tick the form opens with");
      eq((await page.textContent('#declSend-2026-10 [data-act="decl-keep"]')).trim(), "Keep what I sent", "the way back");
      await shot(page, "declaration-being-changed", "#declarations");
      await page.click('[data-act="decl-submit"]');
      await page.waitForFunction(() => /Answer INTRO-0007/.test(document.getElementById("declMsg-2026-10").textContent));
      eq(apiCalls(world, "POST /declarations").length, 0, "declarations from the empty reopened form");
      await page.fill("#decl-2026-10-7-units", "4");
      await page.fill("#decl-2026-10-7-value", "980.50");
      await page.click('[data-act="decl-submit"]');
      await until(() => apiCalls(world, "POST /declarations").length === 1, "the changed declaration");
      const sent = apiCalls(world, "POST /declarations")[0].body;
      eq(sent.period, "2026-10", "the month");
      eq(sent.nothing_this_month, false, "the nil flag");
      eq(sent.lines, [{ introduction_id: 7, units: 4, value: 980.5, currency: "GBP" }], "the lines");
      eq(sent.nothing_for, [], "the introductions ticked Nothing");
      await page.waitForFunction(() => /^Sent\./.test(document.getElementById("declMsg-2026-10").textContent));
      eq(await page.textContent("#declMsg-2026-10"), "Sent. Your declaration for October 2026 has been replaced.", "the words after a change");
      /* The page reloads the summary: the sent line and the button return. */
      await page.waitForSelector('[data-act="decl-change"]');
      eq(await page.locator('[data-act="decl-submit"]').count(), 0, "a form after the change is sent");
    });
    await step("a month already on a statement says so when a change is sent, and keeps the form", async () => {
      world.api["POST /declarations"] = () => [409, { error: "statement_issued" }];
      await page.click('[data-act="decl-change"]');
      await page.waitForSelector('[data-act="decl-submit"]');
      await page.fill("#decl-2026-10-7-value", "50");
      await page.click('[data-act="decl-submit"]');
      await page.waitForFunction(() => /already on a statement/.test(document.getElementById("declMsg-2026-10").textContent));
      eq(await page.textContent("#declMsg-2026-10"), "That month is already on a statement and cannot be changed. Email hello@nexpoint.co.uk if something is wrong.", "the refusal");
      eq(await page.inputValue("#decl-2026-10-7-value"), "50", "the value after the refusal");
    });
    await step("Keep what I sent leaves a reopened form, after a refusal too, sends nothing, and the sent line returns", async () => {
      const before = apiCalls(world, "POST /declarations").length;
      await page.click('[data-act="decl-keep"]');
      await page.waitForSelector('[data-act="decl-change"]');
      has(await page.textContent("#declarations"), "Declared for October 2026. Nothing else to send.", "the sent line");
      eq(await page.locator('[data-act="decl-submit"], [data-act="decl-keep"]').count(), 0, "a form after Keep what I sent");
      eq(apiCalls(world, "POST /declarations").length, before, "declarations from Keep what I sent");
      /* And straight back without a send: Change, then Keep. */
      await page.click('[data-act="decl-change"]');
      await page.waitForSelector('[data-act="decl-keep"]');
      await page.click('[data-act="decl-keep"]');
      await page.waitForSelector('[data-act="decl-change"]');
      eq(await page.locator('[data-act="decl-submit"]').count(), 0, "a form after Change then Keep");
      eq(apiCalls(world, "POST /declarations").length, before, "declarations from Change then Keep");
    });
    clean(world, errors, "changing a sent declaration");
    await context.close();
  }
  {
    const rows = [
      { layer: "platform", title: "Platform Terms", current_version: "2.0", accepted_version: "2.0", accepted_at: "2026-11-04T09:00:00Z", stale: false, pdf_path: "/terms/platform/2.0.pdf" },
      { layer: "host", title: "Host Agreement", current_version: "2.0", accepted_version: "1.3", accepted_at: "2026-10-01T09:00:00Z", stale: true, pdf_path: "/terms/host/1.3.pdf" },
      { layer: "seeker", title: "Seeker Agreement", current_version: "2.0", accepted_version: null, accepted_at: null, stale: false, pdf_path: "/terms/seeker/2.0.pdf" },
    ];
    const world = termsWorld({ summary: Object.assign({}, EMPTY_SUMMARY, hostOrg, { terms: rows }) });
    const { context, page, errors } = await visit(world);
    await step("54 Your terms lists three rows, each with the right words and a copy, and the rail links to it", async () => {
      await page.goto(`${APEX}/hub/account/`);
      await page.waitForSelector("#yourTerms:not([hidden]) .acct-row");
      const got = await page.$$eval("#yourTerms .acct-row", (els) => els.map((e) => ({
        name: e.querySelector("b").textContent, line: e.querySelector("span").textContent, href: e.querySelector("a").getAttribute("href") })));
      eq(got, [
        { name: "Platform Terms", line: "Version 2.0, accepted 4 Nov 2026.", href: "https://api.nexpoint.co.uk/terms/platform/2.0.pdf" },
        { name: "Host Agreement", line: "You accepted version 1.3. You will be asked to accept version 2.0 the next time it applies.", href: "https://api.nexpoint.co.uk/terms/host/1.3.pdf" },
        { name: "Seeker Agreement", line: "Not accepted yet. You are asked the first time it applies.", href: "https://api.nexpoint.co.uk/terms/seeker/2.0.pdf" },
      ], "the rows");
      has(await page.textContent("#acctNav"), "Your terms", "the rail");
      eq(await page.$$eval("#yourTerms a", (els) => els.map((e) => e.textContent.trim())), ["Download a copy", "Download a copy", "Download a copy"], "the links' words");
      await shot(page, "your-terms", "#yourTerms");
    });
    await step("53 there is no confirm panel or Confirm button anywhere on the account page", async () => {
      eq(await page.locator('[data-act^="line-"], [data-act="waiting-confirm"]').count(), 0, "a confirm control");
      eq(/\bConfirm\b/.test(await page.textContent(".acct-main")), false, "the word");
    });
    await step("57 at 375 pixels wide Your terms has no sideways scroll", async () => {
      await phone(page);
      await noSideways(page, "the account page");
      await page.setViewportSize({ width: 1280, height: 900 });
    });
    clean(world, errors, "Your terms");
    await context.close();
  }
  {
    const rows = [
      { layer: "platform", current_version: "2.0", accepted_version: "1.3", accepted_at: "2026-10-01T09:00:00Z", stale: true, pdf_path: "/terms/platform/1.3.pdf" },
      { layer: "seeker", current_version: "2.0", accepted_version: null, accepted_at: null, stale: false, pdf_path: "/terms/seeker/2.0.pdf" },
    ];
    const world = termsWorld({ closed: { at: "2026-10-22T09:00:00Z" }, summary: Object.assign({}, EMPTY_SUMMARY, hostOrg, { terms: rows }) });
    const { context, page, errors } = await visit(world);
    await step("a closed account's Your terms promises no next step, because it is asked nothing more", async () => {
      await page.goto(`${APEX}/hub/account/`);
      await page.waitForSelector("#yourTerms:not([hidden]) .acct-row");
      eq(await page.$$eval("#yourTerms .acct-row span", (els) => els.map((e) => e.textContent)), ["You accepted version 1.3.", "Not accepted."], "the rows");
    });
    clean(world, errors, "Your terms on a closed account");
    await context.close();
  }
  {
    const world = termsWorld({ summary: Object.assign({}, EMPTY_SUMMARY, hostOrg) });
    const { context, page, errors } = await visit(world);
    await step("a summary with no terms leaves the section hidden", async () => {
      await page.goto(`${APEX}/hub/account/`);
      await page.waitForSelector("#fees:not([hidden])");
      eq(await page.locator("#yourTerms:not([hidden])").count(), 0, "the section");
    });
    clean(world, errors, "no Your terms from an older summary");
    await context.close();
  }

  /* ── the terms page ── */
  {
    const world = newWorld();
    world.api["GET /terms/current"] = docTerms;
    const { context, page, errors } = await visit(world);
    await step("55 hub/terms/ shows all three documents, each with its version and Download a copy", async () => {
      await page.goto(`${APEX}/hub/terms/#seeker`);
      for (const layer of ["platform", "host", "seeker"]) {
        await page.waitForSelector(`#${layer} .terms-body p`);
        has(await page.textContent(`#${layer} .terms-body`), DOC_WORDS[layer], `the ${layer} document`);
        const meta = await page.textContent(`#${layer} .terms-meta`);
        has(meta, "Version 2.0", `the ${layer} version`); has(meta, "Download a copy", `the ${layer} copy`);
        eq(await page.getAttribute(`#${layer} .terms-meta a`, "href"), `https://api.nexpoint.co.uk/terms/${layer}/2.0.pdf`, `the ${layer} link`);
      }
      eq(await page.title(), "Terms · NexPoint", "the title");
      has(await page.getAttribute('meta[name="description"]', "content"), "Host Agreement and Seeker Agreement", "the description");
      eq(await page.$$eval(".terms-jump a", (els) => els.map((e) => e.getAttribute("href"))), ["#platform", "#host", "#seeker"], "the jump links");
      await page.evaluate(() => window.scrollTo(0, 0));
      await shot(page, "terms-page");
    });
    await step("the terms page lands an address's #seeker with its heading clear of the header", async () => {
      await page.evaluate(() => document.getElementById("seeker").scrollIntoView());
      await page.waitForTimeout(100);
      const m = await page.evaluate(() => ({ top: document.querySelector("#seeker h2").getBoundingClientRect().top,
        head: document.querySelector("header").getBoundingClientRect().bottom }));
      eq(m.top >= m.head, true, "the heading below the header");
    });
    await step("57 at 375 pixels wide the terms page has no sideways scroll", async () => {
      await phone(page);
      await noSideways(page, "the terms page");
    });
    clean(world, errors, "the terms page");
    await context.close();
  }
  {
    const world = newWorld();
    world.api["GET /terms/current"] = (w, req) => (req.query.layer === "host" ? [500, { error: "http_500" }] : docTerms(w, req));
    const { context, page, errors } = await visit(world);
    await step("one document that cannot be read says so, and the other two still show", async () => {
      await page.goto(`${APEX}/hub/terms/`);
      await page.waitForFunction(() => /We could not load the Host Agreement/.test(document.getElementById("host").textContent));
      await page.waitForSelector("#seeker .terms-body p");
    });
    clean(world, errors, "the terms page with one document down");
    await context.close();
  }

  /* ── the old words, on every page a person reads ── */
  await step("no page says the retired names or asks a seeker to confirm an order", async () => {
    const pages = ["index.html", "hub/account/index.html", "hub/privacy.html", "hub/terms/index.html", "printhub/find.html", "millhub/find.html",
      "printhub/offer.html", "millhub/offer.html", "printhub/index.html", "millhub/index.html", "opportunities/index.html",
      "assets/hub-account.js", "hub/assets/find.js", "hub/assets/listing-form.js", "hub/assets/dashboard.js", "hub/assets/people.js", "hub/assets/invite.js"];
    const gone = ["Opportunity Terms", "introduction terms", "Introduction Acceptance", "the confirmations or disputes", "Declared orders to confirm"];
    for (const file of pages) {
      const text = readFileSync(join(ROOT, file), "utf8");
      for (const word of gone) eq(text.includes(word), false, `"${word}" in ${file}`);
    }
  });
}

async function walkHomepage() {
  area = "The homepage";
  const world = newWorld();
  const { context, page, errors } = await visit(world);
  await page.goto(`${APEX}/`);
  await page.waitForSelector("#bookForm");
  // Plan 055 (Will, 12 Oct 2026): the main site's header carries the hub's
  // controls. Plan 110: they open the account module's boxes on the home page
  // itself (the door they once linked to is gone); the links stay for a
  // browser without scripts.
  await step("the header offers Talk to the desk, then Sign in and Create your NexPoint account, opening on this page", async () => {
    await page.waitForSelector("[data-np-account-slot] a[data-np-join]");
    const header = await page.innerHTML("header.navbar");
    has(header, ">Talk to the desk</button>", "the desk button");
    eq(header.indexOf("Talk to the desk") < header.indexOf("data-np-account-slot"), true, "the desk button comes before the slot");
    eq(await page.getAttribute("[data-np-account-slot] a[data-np-join]", "href"), "/?join=1", "the join link");
    eq((await page.textContent("[data-np-account-slot] a[data-np-join]")).trim(), "Create your NexPoint account", "the join words");
    eq(await page.getAttribute("[data-np-account-slot] a[data-np-signin]", "href"), "/?signin=1", "the sign-in link");
    eq(await page.locator("header.navbar .navbar__portal").count(), 0, "lock links left");
    eq(await page.locator("header.navbar >> text=Get in touch").count(), 0, "Get in touch buttons left");
    await page.click("[data-np-account-slot] a[data-np-join]");
    await page.waitForSelector('#npAccountOverlay.open form[data-np-step="1"]');
    eq(page.url(), `${APEX}/`, "the address");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.getElementById("npAccountOverlay").classList.contains("open"));
  });
  await step("the hero leads to the four areas, and Create your NexPoint account opens the questionnaire on this page", async () => {
    eq(await page.getAttribute(".hero__ctas a.btn--primary-lg", "href"), "#areas", "Explore the four areas");
    has(await page.textContent(".hero__ctas a.btn--primary-lg"), "Explore the four areas", "the first button's words");
    eq(await page.getAttribute(".hero__ctas a.btn--ghost-lg", "href"), "/?join=1", "Create your NexPoint account");
    eq((await page.textContent(".hero__ctas a.btn--ghost-lg")).trim(), "Create your NexPoint account", "the second button's words");
    await page.click(".hero__ctas a.btn--ghost-lg");
    await page.waitForSelector('#npAccountOverlay.open form[data-np-step="1"]');
    eq(page.url(), `${APEX}/`, "the address");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.getElementById("npAccountOverlay").classList.contains("open"));
    eq(await page.locator("#areas").count(), 1, "the four areas' section");
  });
  // 13 October 2026 (Will): the hub door's reveal, repeated on the home page;
  // 14 October (Will, NEXPOINT-1 #124): it runs under the visitor's scroll,
  // both ways, rather than on a timer.
  const scrollUntil = async (test, step = 160, tries = 40) => {
    for (let i = 0; i < tries; i++) {
      if (await page.evaluate(test)) return true;
      await page.evaluate((dy) => window.scrollBy(0, dy), step);
      await page.waitForTimeout(120);
    }
    return page.evaluate(test);
  };
  await step("the globe stands over the film until the visitor scrolls, then gives way, and comes back at the top", async () => {
    await page.evaluate(() => window.scrollTo(0, 0));
    // 30 November 2026: the globe swells into place on load (1.2 s); it is measured once it has landed
    await page.waitForTimeout(1500);
    const got = await page.evaluate(() => {
      const v = document.getElementById("heroFilm"), stage = document.querySelector(".hero-reveal .globe-stage");
      const box = document.querySelector(".hero-reveal").getBoundingClientRect(), g = stage.getBoundingClientRect();
      // 9 November 2026 (Will): the globe the Global Portal had, a round disc centred on the film box.
      // 30 November 2026 (Will: "too small on the main page"): it stands taller than the film it
      // covers, 146% of the box's height, at most 640px and never taller than the screen below the
      // header; it is centred on the box both ways and stays clear of the header
      const want = Math.min(box.height * 1.46, 640, window.innerHeight - 132);
      const nav = document.querySelector("header.navbar").getBoundingClientRect();
      return { globeFillsItsBox: Math.abs(g.width - g.height) <= 1 && Math.abs(g.height - want) <= 1.5 && g.width > 400 &&
          Math.abs((g.left + g.width / 2) - (box.left + box.width / 2)) <= 1 &&
          Math.abs((g.top + g.height / 2) - (box.top + box.height / 2)) <= 1 &&
          g.top >= nav.bottom && g.bottom <= window.innerHeight && g.right <= window.innerWidth,
        globeStays: !stage.classList.contains("is-gone") && getComputedStyle(stage).visibility !== "hidden",
        films: document.querySelectorAll("video").length, sections: document.querySelectorAll("section#film").length, controls: v.controls };
    });
    eq([got.globeFillsItsBox, got.globeStays, got.films, got.sections, got.controls], [true, true, 1, 0, false],
      "the globe at its size and centred on the film box, still there with no scroll, films on the page, a film section, controls before play");
    eq(await scrollUntil(() => document.querySelector(".hero-reveal .globe-stage").classList.contains("is-gone") &&
      document.querySelector(".hero-reveal .hero-film").classList.contains("is-live")), true, "the globe gone and the film in, on the way down");
    const after = await page.evaluate(() => {
      const film = document.querySelector(".hero-reveal .hero-film"), r = film.getBoundingClientRect();
      return { ratio: Math.round(r.width / r.height * 100) / 100, play: getComputedStyle(document.getElementById("heroFilmPlay")).display !== "none" };
    });
    eq(after.play, true, "the play button");
    eq(after.ratio > 1.7 && after.ratio < 1.85, true, "the frame is 16 by 9");
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForFunction(() => !document.querySelector(".hero-reveal .globe-stage").classList.contains("is-gone"));
  });
  await step("Play the film starts it and hands over to the browser's controls", async () => {
    await scrollUntil(() => document.querySelector(".hero-reveal .hero-film").classList.contains("is-live"));
    await page.click("#heroFilmPlay");
    await page.waitForSelector(".hero-film.is-playing");
    eq(await page.evaluate(() => document.getElementById("heroFilm").controls), true, "controls after play");
    await page.evaluate(() => { document.getElementById("heroFilm").pause(); window.scrollTo(0, 0); });
  });
  await step("the intro-call form asks for a name and a work email before it sends", async () => {
    await page.click("#confirmBtn");
    await page.waitForSelector("#bookForm .form-error");
    has(await page.textContent("#bookForm .form-error"), "Add your name and a work email", "the prompt");
    eq(apiCalls(world, "POST /requests").length, 0, "requests sent");
  });
  await step("a complete form sends one request and one copy, and says thanks", async () => {
    await page.fill("#f-name", "Walk Tester"); await page.fill("#f-email", "walk@example.com");
    await page.fill("#f-company", "ZZ Walk Test Ltd"); await page.fill("#f-notes", "The scripted walk. Please ignore.");
    await page.click("#confirmBtn");
    await page.waitForSelector(".confirmed");
    has(await page.textContent(".confirmed"), "Thanks, message received.", "the confirmation");
    const sent = apiCalls(world, "POST /requests");
    eq(sent.length, 1, "requests sent");
    const b = sent[0].body;
    eq([b.hub, b.side, b.contact_name, b.email, b.company, b.payload.source, b.company_url],
      ["opportunities", "request_intro", "Walk Tester", "walk@example.com", "ZZ Walk Test Ltd", "homepage intro call", ""], "the request body");
    // Plan 070: the homepage's call is no board request; it carries no brief and accepts no terms.
    eq([b.brief_ref || "", "terms_version_id" in b], ["", false], "a brief or a terms version on the homepage's call");
    eq(world.copies.length, 1, "copies sent");
  });
  clean(world, errors, "the homepage");
  await context.close();

  /* Plan 110: "Create your NexPoint account" is longer than the words it
     replaced, so a stranger's header is held to fitting on a phone: the row
     does not run wide, and Sign in and the button are on screen. The home
     page's header button reads "Create account" there; the board's keeps its
     full words. */
  for (const [where, url] of [["the home page", `${APEX}/`], ["the Opportunities Board", `${OPPS}/`]]) {
    const narrow = newWorld({ boardSoon: true });
    const phone = await visit(narrow);
    await phone.page.goto(url);
    await settled(phone.page);
    await step(`${where} on a phone, signed out: the header fits, with Sign in and Create your NexPoint account on screen`, async () => {
      for (const width of [360, 375, 390, 414, 430, 480, 560, 561, 640, 768, 1024]) {
        await phone.page.setViewportSize({ width, height: 812 });
        await phone.page.waitForTimeout(150);
        const m = await phone.page.evaluate(() => {
          const row = document.querySelector("header .navbar__inner") || document.querySelector("header .nav");
          const box = (sel) => { const e = document.querySelector(sel); if (!e || !e.offsetParent) return null; const b = e.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.right)]; };
          return { over: row.scrollWidth - row.clientWidth, inner: window.innerWidth,
            signin: box("[data-np-account-slot] [data-np-signin]"), join: box("[data-np-account-slot] [data-np-join]"),
            words: (document.querySelector("[data-np-account-slot] [data-np-join]") || {}).innerText || "" };
        });
        eq(m.over <= 0, true, `the header row running wide at ${width}px (${m.over}px over)`);
        for (const k of ["signin", "join"]) eq(!!m[k] && m[k][0] >= 0 && m[k][1] <= m.inner, true, `${k} on screen at ${width}px (${m[k]})`);
        if (url === `${APEX}/`) eq(m.words.trim(), width <= 560 ? "Create account" : "Create your NexPoint account", `the button's words at ${width}px`);
      }
    });
    clean(narrow, phone.errors, `${where} on a phone`);
    await phone.context.close();
  }

  const bot = newWorld();
  const second = await visit(bot);
  await second.page.goto(`${APEX}/`);
  await second.page.waitForSelector("#bookForm");
  await step("a filled trap field reaches the worker, and no copy is sent", async () => {
    const p = second.page;
    await p.fill("#f-name", "Bot"); await p.fill("#f-email", "bot@example.com");
    await trapUnreachable(p.locator('#bookForm [name="np_check"]'));
    await p.locator('#bookForm [name="np_check"]').evaluate((n) => { n.value = "https://spam.example"; });
    await p.click("#confirmBtn");
    await p.waitForSelector(".confirmed");
    eq(apiCalls(bot, "POST /requests")[0].body.company_url, "https://spam.example", "the posted trap value");
    eq(bot.copies.length, 0, "copies sent");
  });
  await second.context.close();

  const holder = newWorld({ user: USER });
  const third = await visit(holder);
  await third.page.goto(`${APEX}/`);
  await step("a signed-in visitor sees their name and Sign out in the homepage header, right of Talk to the desk", async () => {
    await third.page.waitForSelector("[data-np-account-slot] .np-chip__name");
    has(await third.page.textContent("[data-np-account-slot] .np-chip__name"), "Walk Tester", "the chip");
    has(await third.page.textContent("[data-np-account-slot]"), "Sign out", "the slot");
    eq(await third.page.locator("[data-np-account-slot] [data-np-join]").count(), 0, "Create your NexPoint account buttons");
  });
  /* Plan 110, code review: the hero, the banner and the foot band offer Go to
     your account in place of Create your NexPoint account, in the same box,
     swapped by visibility so the answer moves nothing; and a join link never
     opens the questionnaire for someone signed in. */
  await step("signed in, each Create your NexPoint account gives way to Go to your account in the same box, and none opens the questionnaire", async () => {
    await third.page.waitForFunction(() => !document.body.hasAttribute("data-np-checking"));
    const pairs = await third.page.$$eval(".np-either", (els) => els.map((e) => {
      const s = e.querySelector(".np-stranger"), h = e.querySelector(".np-holder");
      const rs = s.getBoundingClientRect(), rh = h.getBoundingClientRect();
      return { stranger: getComputedStyle(s).visibility, holder: getComputedStyle(h).visibility,
        sameBox: Math.abs(rs.top - rh.top) < 1 && Math.abs(rs.left - rh.left) < 1, words: h.textContent.replace(/\s+/g, " ").replace("arrow_forward", "").trim() };
    }));
    eq(pairs.length, 4, "the pairs (hero button, hero line, banner, foot band)");
    for (const p of pairs) eq([p.stranger, p.holder, p.sameBox], ["hidden", "visible", true], `the pair "${p.words}"`);
    await third.page.evaluate(() => document.querySelector("a.cta-banner__link[data-np-open-join]").click());
    await third.page.waitForURL((u) => u.pathname === "/hub/account/");
    return eq(await third.page.locator("#npAccountOverlay.open").count(), 0, "the questionnaire");
  });
  clean(holder, third.errors, "the homepage, signed in");
  await third.context.close();
}

// ================================================================ nothing slides on load (1 December 2026)
/* Will saw the header's links and Talk to the desk slide sideways as the home
   page and the Global Portal (gone since plan 110) loaded for a signed-in visitor: the account slot
   held the signed-out controls while the account check ran, at a different
   width from the chip that replaced them. Anything drawn twice like that, a
   guess first and the answer later, moves what sits beside it. This part loads
   each way in with the account check answering late, as the live one does,
   and watches every frame: once something in the header, or the page's
   headline, is on screen, it must not move. Positions are read from the
   layout (the offset chain), not the screen, so an entrance animation that
   slides by transform is not a move; a page hidden behind its wall is not
   watched until it opens. A signed-in visitor's very first load in a browser
   may still slide, before the chip's label is remembered; every later load
   must not. */
const STEADY_WATCH = () => {
  window.__npMoves = [];
  const seen = new Map();
  const at = (el) => { let x = 0, y = 0, e = el; while (e) { x += e.offsetLeft; y += e.offsetTop; e = e.offsetParent; } return [x, y]; };
  const watched = () => {
    const header = document.querySelector("header");
    const els = header ? [...header.querySelectorAll("a, button")].filter((e) => !e.closest("[data-np-account-slot]")) : [];
    const h1 = document.querySelector("h1");
    return els.concat(h1 ? [h1] : []);
  };
  const shown = (el) => el.offsetParent !== null && el.offsetWidth > 0 && getComputedStyle(el).visibility !== "hidden";
  const frame = () => {
    if (document.body && getComputedStyle(document.body).visibility !== "hidden") {
      watched().forEach((el, i) => {
        if (!shown(el)) return;
        const key = i + " " + (el.tagName === "H1" ? "the headline" : JSON.stringify((el.textContent || el.getAttribute("aria-label") || "").trim().replace(/\s+/g, " ").slice(0, 30)));
        const [x, y] = at(el);
        const was = seen.get(key);
        if (!was) { seen.set(key, [x, y]); return; }
        if (Math.abs(was[0] - x) > 1 || Math.abs(was[1] - y) > 1) {
          window.__npMoves.push(`${key} moved from ${was[0]},${was[1]} to ${x},${y}`);
          seen.set(key, [x, y]);
        }
      });
    }
    if (performance.now() < 6000) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
};
const STEADY_PAGES = [
  ["the home page", `${APEX}/`, false],
  ["the 3D Print Hub", `${PRINT}/`, true], ["the Mill Hub", `${MILL}/`, true], ["the Opportunities Board", `${OPPS}/`, false],
];
/* The third field is whether a stranger meets the wall before seeing the page (plan 110:
   the page stays blurred behind the sign-in box, so it is not watched for a stranger). The
   Opportunities Board is open to strangers while its Coming soon sign is up (1 December
   2026). */
async function steadyLoad(page) {
  await page.waitForFunction(() => performance.now() > 3000 && !document.body.hasAttribute("data-np-checking"), null, { timeout: 8000 });
  return page.evaluate(() => window.__npMoves || []);
}
async function walkSteady() {
  area = "Nothing slides as a page loads";
  for (const [name, url, walled] of STEADY_PAGES) {
    if (!walled) {
      const world = newWorld({ meDelay: 700 });
      const { context, page, errors } = await visit(world);
      await context.addInitScript(STEADY_WATCH);
      await step(`${name}, for a stranger: nothing in the header or the headline moves`, async () => {
        await page.goto(url);
        const moves = await steadyLoad(page);
        if (moves.length) throw new Error(moves.slice(0, 3).join("; "));
      });
      clean(world, errors, `${name} (a stranger, watched for slides)`);
      await context.close();
    }
    const world = newWorld({ user: USER, meDelay: 700 });
    const { context, page, errors } = await visit(world);
    await context.addInitScript(STEADY_WATCH);
    await step(`${name}, signed in, on a later visit: nothing in the header or the headline moves`, async () => {
      await page.goto(url);
      await page.waitForSelector(".np-chip");
      eq(await page.evaluate(() => localStorage.getItem("np_chip")), USER.name, "the chip's label remembered");
      await page.reload();
      await page.waitForSelector(".np-chip");
      const moves = await steadyLoad(page);
      if (moves.length) throw new Error(moves.slice(0, 3).join("; "));
    });
    if (name === "the home page") {
      await step("signing out forgets the chip's label, so the next load draws no stale name", async () => {
        await page.click(".np-chip__out");
        await page.waitForSelector("[data-np-account-slot] [data-np-signin]");
        eq(await page.evaluate(() => localStorage.getItem("np_chip")), null, "the remembered label after sign-out");
      });
    }
    clean(world, errors, `${name} (signed in, watched for slides)`);
    await context.close();
  }
}

// ================================================================ the logo row (plan 088)
async function walkLogoRow() {
  area = "The logo row (plan 088)";
  const read = (page) => page.evaluate(() => {
    const section = document.getElementById("logoBanner"), row = document.getElementById("logoBannerRow");
    const track = section.querySelector(".logos__track"), box = section.querySelector(".logos__box");
    const spoken = [...row.children].filter((li) => !li.closest("[aria-hidden]"));
    return {
      above: section.nextElementSibling.nextElementSibling.className, height: section.offsetHeight,
      names: spoken.map((li) => (li.querySelector("img") ? li.querySelector("img").alt : li.textContent.trim())),
      copies: track.children.length, one: row.offsetWidth > box.clientWidth, running: track.getAnimations().filter((a) => a.playState === "running").length,
      paused: getComputedStyle(track).animationPlayState, broken: [...section.querySelectorAll("img")].filter((i) => !i.naturalWidth).length,
      wide: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });
  for (const [size, reduced] of [[{ width: 1280, height: 800 }, false], [{ width: 375, height: 812 }, false], [{ width: 1280, height: 800 }, true]]) {
    const world = newWorld();
    const { context, page, errors } = await visit(world);
    await page.setViewportSize(size);
    if (reduced) await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`${APEX}/`);
    await settled(page);
    await page.locator("#logoBanner").scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    const at = `at ${size.width}${reduced ? ", motion reduced" : ""}`;
    await step(`${at}: every company on the list is above the numbers, named once, with no broken logo and no sideways scroll`, async () => {
      const list = await page.evaluate(() => window.NP_LOGO_BANNER.map((c) => c.name));
      const got = await read(page);
      eq({ above: got.above, names: got.names, broken: got.broken, wide: got.wide }, { above: "proof", names: list, broken: 0, wide: 0 }, "the row");
    });
    await step(`${at}: it ${reduced ? "stands still, once" : "moves with no gap, and pauses under the pointer"}`, async () => {
      const got = await read(page);
      if (reduced) return eq({ copies: got.copies, running: got.running }, { copies: 1, running: 0 }, "the row");
      eq({ copies: got.copies, one: got.one, running: got.running }, { copies: 2, one: true, running: 1 }, "the row");
      await page.hover("#logoBanner .logos__box");
      eq((await read(page)).paused, "paused", "under the pointer");
    });
    await step(`${at}: no logo stands in a box, but for the one Will asked for`, async () => {
      const filled = await page.evaluate(async () => {
        const out = [];
        for (const shown of document.querySelectorAll("#logoBannerRow li:not([aria-hidden]) img")) {
          const img = new Image(); img.src = shown.src; await img.decode();
          const c = document.createElement("canvas"); c.width = img.naturalWidth; c.height = img.naturalHeight;
          const x = c.getContext("2d"); x.drawImage(img, 0, 0);
          if ([[0, 0], [c.width - 1, 0], [0, c.height - 1], [c.width - 1, c.height - 1]].some(([a, b]) => x.getImageData(a, b, 1, 1).data[3])) out.push(shown.alt);
        }
        return out;
      });
      // the one exception, asked for by Will on 21 December 2026: a white logo on its own site's navy
      eq(filled, ["Queensland Orthotic Lab"], "logos with filled corners");
    });
    clean(world, errors, `the logo row ${at}`);
    await context.close();
  }
}

async function walkLandings() {
  area = "Link landings and the legal pages";
  {
    const world = newWorld();
    const { context, page, errors } = await visit(world);
    const back = `${PRINT}/find.html`;
    /* Plan 093 (14 November 2026): the link opens a page that asks for the
       password, and nothing is posted until the button is pressed. The
       password a new account has is the one typed here, by the person who
       opened the link. */
    const errLine = async (needle) => {
      await page.waitForFunction((n) => (document.getElementById("formErr") || {}).textContent.includes(n), needle);
      return true;
    };
    await step("a confirmation link asks for a password, and posts nothing until the button is pressed", async () => {
      await page.goto(`${APEX}/hub/confirm.html?t=walk-token&type=signup&return=${encodeURIComponent(back)}`);
      await page.waitForSelector("#setBtn");
      has(await page.textContent("#confirmBody h1"), "Choose your password.", "the heading");
      has(await page.textContent("#confirmBody"), "You are one step from your NexPoint account. Choose a password of at least 8 characters, with a lower-case letter, a capital letter, a number and a symbol. We then confirm your email and sign you in on this device.", "the line");
      has(await page.textContent("#setBtn"), "Confirm and sign in", "the button");
      eq([await page.getAttribute("#pass1", "minlength"), await page.getAttribute("#pass2", "minlength")], ["8", "8"], "the two boxes' minimum");
      await page.waitForTimeout(300);
      return eq(apiCalls(world, "POST /auth/confirm").length, 0, "confirmations sent on opening the link");
    });
    await step("the eye shows the password and hides it again (plan 046)", async () => {
      await page.fill("#pass1", "Walk-1!");
      eq(await page.getAttribute("#pass1", "type"), "password", "before the eye");
      await page.click("#confirmBody .field:has(#pass1) .np-eye__btn");
      eq(await page.getAttribute("#pass1", "type"), "text", "after one press");
      eq(await page.getAttribute("#confirmBody .field:has(#pass1) .np-eye__btn", "aria-pressed"), "true", "the eye's state");
      await page.click("#confirmBody .field:has(#pass1) .np-eye__btn");
      eq(await page.getAttribute("#pass1", "type"), "password", "after the second press");
      return eq(await page.locator("#confirmBody .np-eye__btn").count(), 2, "eyes on the page");
    });
    await step("seven characters, or two passwords that differ, post nothing and say why", async () => {
      await page.fill("#pass2", "Walk-1!");
      await page.click("#setBtn");
      await errLine("Use at least 8 characters.");
      await page.fill("#pass1", PASSWORD); await page.fill("#pass2", PASSWORD + "x");
      await page.click("#setBtn");
      await errLine("The two passwords do not match.");
      await page.fill("#pass1", "a".repeat(73)); await page.fill("#pass2", "a".repeat(73));
      await page.click("#setBtn");
      await errLine("Use 72 characters or fewer.");
      return eq(apiCalls(world, "POST /auth/confirm").length, 0, "confirmations sent");
    });
    /* The live rule (plan 093, 14 November 2026): each missing kind is named
       on the page, the first one missing, and nothing is sent. */
    await step("a password with no symbol, no capital, no number or no lower-case letter is refused on the page, and nothing is sent", async () => {
      for (const [pw, line] of [["Walkpassword1", "Add a symbol."], ["walk-password-1", "Add a capital letter."],
        ["Walk-password", "Add a number."], ["WALK-PASSWORD-1", "Add a lower-case letter."]]) {
        await page.fill("#pass1", pw); await page.fill("#pass2", pw);
        await page.click("#setBtn");
        await errLine(line);
        eq((await page.textContent("#formErr")).trim(), line, `the line for ${pw}`);
      }
      return eq(apiCalls(world, "POST /auth/confirm").length, 0, "confirmations sent");
    });
    await step("a good pair, with all four kinds, posts the link with the password once, confirms, and offers the way back", async () => {
      await page.fill("#pass1", PASSWORD); await page.fill("#pass2", PASSWORD);
      await page.click("#setBtn");
      await page.waitForSelector("text=You're confirmed.");
      eq(apiCalls(world, "POST /auth/confirm").map((c) => c.body), [{ token_hash: "walk-token", type: "signup", password: PASSWORD }], "confirmations sent");
      eq(await page.getAttribute("a.btn.yes", "href"), back, "the way back");
      eq((await page.textContent("a.btn.yes")).trim(), "Go to the 3D Print Hub", "the button");
      has(await page.textContent("#confirmBody"), "Taking you to the 3D Print Hub now.", "the line");
    });
    /* Plan 110: a fresh confirmation goes back to the page it was asked from
       by itself, after two seconds. */
    await step("a fresh confirmation takes the visitor back to the page it was asked from, by itself", async () => {
      await page.waitForURL(back, { timeout: 5000 });
      return eq(page.url(), back, "where it went");
    });
    clean(world, errors, "the confirmation page");
    await context.close();
  }
  /* The rest of the confirmation page's answers (plan 093). Each opens the
     link, types a good pair and presses the button. */
  const openAndPress = async (page, query = "") => {
    await page.goto(`${APEX}/hub/confirm.html?t=walk-token&type=signup${query}`);
    await page.waitForSelector("#setBtn");
    await page.fill("#pass1", PASSWORD); await page.fill("#pass2", PASSWORD);
    await page.click("#setBtn");
  };
  const errShows = (page, needle) =>
    page.waitForFunction((n) => (document.getElementById("formErr") || {}).textContent.includes(n), needle);
  {
    const world = newWorld();
    const { context, page } = await visit(world);
    await step("a confirmation link with a return address on localhost offers the account page only", async () => {
      await openAndPress(page, `&return=${encodeURIComponent("http://localhost:8080/anything")}`);
      await page.waitForSelector("text=You're confirmed.");
      eq(await page.locator('a[href*="localhost"]').count(), 0, "links to localhost");
    });
    await context.close();
  }
  /* Plan 110: the page goes to its return address by itself, so a return
     that is not a NexPoint page over https is never followed, offered or
     linked; the account page is offered instead and the page stays. */
  for (const ret of ["https://evil.example/phish", "javascript:alert(document.cookie)", "data:text/html,<script>alert(1)</script>",
    "http://printhub.nexpoint.co.uk/find.html", "//evil.example/x", "https://nexpoint.co.uk.evil.example/"]) {
    const world = newWorld();
    const { context, page } = await visit(world);
    let foreign = 0;
    await context.route("https://evil.example/**", (route) => { foreign++; return route.fulfill({ status: 200, contentType: "text/html", body: "<p>elsewhere</p>" }); });
    await step(`a confirmation link with a hostile return (${ret.slice(0, 36)}) offers the account page only and stays`, async () => {
      await openAndPress(page, `&return=${encodeURIComponent(ret)}`);
      await page.waitForSelector("text=You're confirmed.");
      eq(await page.$$eval("#confirmBody a", (els) => els.map((a) => a.href)), [`${APEX}/hub/account/`], "the links offered");
      await page.waitForTimeout(2600);
      eq(new URL(page.url()).pathname, "/hub/confirm.html", "where the visitor is after the two seconds");
      return eq(foreign, 0, "requests to the other site");
    });
    await context.close();
  }
  {
    const world = newWorld();
    world.api["POST /auth/confirm"] = () => [422, { error: "password_too_short" }];
    const { context, page, errors } = await visit(world);
    await step("a password the worker finds too short is said, and the link is posted again on the next press", async () => {
      await openAndPress(page);
      await errShows(page, "Use at least 8 characters.");
      eq(await page.isDisabled("#setBtn"), false, "the button afterwards");
      delete world.api["POST /auth/confirm"];
      await page.click("#setBtn");
      await page.waitForSelector("text=You're confirmed.");
      const sent = apiCalls(world, "POST /auth/confirm").map((c) => c.body);
      eq(sent.length, 2, "confirmations sent");
      return eq(sent[1], { token_hash: "walk-token", type: "signup", password: PASSWORD }, "the second post");
    });
    clean(world, errors, "the confirmation page, a password too short");
    await context.close();
  }
  {
    /* The worker checks the rule too, before the link is spent (a page a
       browser kept from before the rule changed). Its refusal shows the
       rule's full sentence, and the next press posts the link again. */
    const world = newWorld();
    world.api["POST /auth/confirm"] = () => [422, { error: "password_needs_each_kind" }];
    const { context, page, errors } = await visit(world);
    await step("the worker's password_needs_each_kind shows the rule, and the link is posted again on the next press", async () => {
      await openAndPress(page);
      await errShows(page, "Use at least 8 characters, with a lower-case letter, a capital letter, a number and a symbol.");
      delete world.api["POST /auth/confirm"];
      await page.click("#setBtn");
      await page.waitForSelector("text=You're confirmed.");
      return eq(apiCalls(world, "POST /auth/confirm").length, 2, "confirmations sent");
    });
    clean(world, errors, "the confirmation page, the worker's rule");
    await context.close();
  }
  {
    /* The address is confirmed and the device signed in, but the sign-in
       service refused the password: the link is spent, so the next press
       goes up on the session alone, to the reset route. */
    const world = newWorld();
    world.api["POST /auth/confirm"] = (w) => { w.user = USER; return [422, { error: "weak_password",
      detail: "Password should contain at least one character of each: abc, ABC, 123.", confirmed: true, member: USER, return_to: null }]; };
    world.api["POST /auth/reset-confirm"] = () => [200, { ok: true, member: USER }];
    const { context, page, errors } = await visit(world);
    await step("a password the sign-in service refuses for its characters is named in our words, and the button comes back", async () => {
      await openAndPress(page);
      await errShows(page, "That password does not meet the rules for NexPoint passwords. Use at least 8 characters, with a lower-case letter, a capital letter, a number and a symbol.");
      eq((await page.textContent("#formErr")).includes("abc, ABC"), false, "the sign-in service's list of characters");
      eq(await page.isDisabled("#setBtn"), false, "the button afterwards");
      return eq(apiCalls(world, "POST /auth/reset-confirm").length, 0, "passwords sent on the session so far");
    });
    await step("the next press sends the new password on the session alone, and ends on You're confirmed", async () => {
      await page.fill("#pass1", "Walk-password-2"); await page.fill("#pass2", "Walk-password-2");
      await page.click("#setBtn");
      await page.waitForSelector("text=You're confirmed.");
      eq(apiCalls(world, "POST /auth/reset-confirm").map((c) => c.body), [{ password: "Walk-password-2" }], "the retry");
      eq(apiCalls(world, "POST /auth/confirm").length, 1, "times the link was posted");
      return has(await page.textContent("#confirmBody"), USER.email, "the account named");
    });
    clean(world, errors, "the confirmation page, a refused password");
    await context.close();
  }
  {
    const world = newWorld();
    world.api["POST /auth/confirm"] = (w) => { w.user = USER; return [502, { error: "password_not_set", confirmed: true, member: USER, return_to: null }]; };
    world.api["POST /auth/reset-confirm"] = () => [400, { error: "weak_password", detail: "Password should be at least 14 characters." }];
    const { context, page, errors } = await visit(world);
    await step("a password that did not save says the email is confirmed and asks for another try", async () => {
      await openAndPress(page);
      await errShows(page, "Your email is confirmed, but the password did not save. Try again.");
      return eq(await page.isDisabled("#setBtn"), false, "the button afterwards");
    });
    await step("a retry the sign-in service refuses shows the rules line again", async () => {
      await page.click("#setBtn");
      await errShows(page, "That password does not meet the rules for NexPoint passwords. Password should be at least 14 characters.");
      return eq(await page.isDisabled("#setBtn"), false, "the button afterwards");
    });
    await step("a retry after the fifteen minutes points to Forgotten your password, with the way to sign in", async () => {
      world.api["POST /auth/reset-confirm"] = () => [400, { error: "current_password_required" }];
      await page.click("#setBtn");
      await page.waitForSelector("text=Your email is confirmed.");
      has(await page.textContent("#confirmBody"), "To choose your password, use Forgotten your password on the sign-in box.", "the line");
      eq(await page.locator("#setBtn").count(), 0, "the form");
      return eq(await page.getAttribute("#confirmBody a.btn.yes", "href"), "/?signin=1", "the Sign in link (the home page's box, plan 110)");
    });
    clean(world, errors, "the confirmation page, a password that did not save");
    await context.close();
  }
  {
    const world = newWorld();
    world.api["POST /auth/confirm"] = () => [401, { error: "invalid_or_expired" }];
    const { context, page, errors } = await visit(world);
    await step("a link already used or expired says so once the button is pressed, with both ways on", async () => {
      await openAndPress(page);
      await page.waitForSelector("text=This link has been used or has expired.");
      eq(await page.locator("#needLink").count(), 1, "the way to a new link");
      return eq(await page.getAttribute("#confirmBody a.btn.yes", "href"), "/?signin=1", "the Sign in link (the home page's box, plan 110)");
    });
    await step("the resend from there says what is true whether or not a link went", async () => {
      await page.click("#needLink");
      await page.fill("#resendEmail", "walk@example.com");
      await page.click("#resendBtn");
      await page.waitForSelector("text=Check your inbox");
      eq(apiCalls(world, "POST /auth/resend-confirmation").map((c) => c.body), [{ email: "walk@example.com" }], "the resend");
      return has(await page.textContent("#confirmBody"),
        "If that address still needs confirming, a fresh link is on its way; if one was sent in the last two minutes, use that one. If it is already confirmed, sign in instead.", "the line");
    });
    clean(world, errors, "the confirmation page, a used link");
    await context.close();
  }
  {
    /* Plan 093 review: a link opened a second time on a device that the
       first open signed in. The form is shown, a password is typed, and the
       link comes back refused: that password went nowhere, and the page says
       so rather than "You're confirmed" alone. */
    const world = newWorld();
    world.api["POST /auth/confirm"] = () => [401, { error: "invalid_or_expired" }];
    world.api["GET /auth/me"] = () => [200, { ok: true, signed_in: true, confirmed: true, member: USER }];
    const { context, page, errors } = await visit(world);
    await step("a link already used on a signed-in device says the password just typed was not saved, and does not move on by itself", async () => {
      await openAndPress(page, `&return=${encodeURIComponent(`${PRINT}/find.html`)}`);
      await page.waitForSelector("text=You're confirmed.");
      has(await page.textContent("#confirmBody"),
        "This link was already used, so the password you typed just now was not saved. If you need a new one, use Forgotten your password on the sign-in box.", "the line");
      eq(apiCalls(world, "POST /auth/reset-confirm").length, 0, "passwords sent on the session");
      has(await page.textContent("#confirmBody"), USER.email, "the account named");
      eq((await page.textContent("#confirmBody")).includes("Taking you"), false, "a line saying it moves on");
      await page.waitForTimeout(2600);
      return eq(new URL(page.url()).pathname, "/hub/confirm.html", "where the visitor is after the two seconds");
    });
    clean(world, errors, "the confirmation page, a link used on this device");
    await context.close();
  }
  /* The first press reached the worker and its answer was lost: the address
     is confirmed and the device signed in, but the page never heard. The
     second press finds the link spent. The worker signs the device in only
     once the link has been posted, so /auth/me says nobody until then. */
  const signedInOnceConfirmed = (who = USER) => (w) =>
    (apiCalls(w, "POST /auth/confirm").length
      ? [200, { ok: true, signed_in: true, confirmed: true, member: who }]
      : [200, { ok: true, signed_in: false }]);
  const lostAnswerWorld = (resetAnswer) => {
    const world = newWorld();
    world.dropOnce = new Set(["POST /auth/confirm"]);
    world.api["POST /auth/confirm"] = () => [401, { error: "invalid_or_expired" }];
    world.api["GET /auth/me"] = signedInOnceConfirmed();
    world.api["POST /auth/reset-confirm"] = resetAnswer;
    return world;
  };
  {
    const world = lostAnswerWorld(() => [200, { ok: true, member: USER }]);
    const { context, page } = await visit(world);
    await step("a press whose answer was lost: the next press sets the password on the session and ends on You're confirmed", async () => {
      await openAndPress(page);
      await errShows(page, "That did not send. Check your connection and try again.");
      await page.click("#setBtn");
      await page.waitForSelector("text=You're confirmed.");
      eq(apiCalls(world, "POST /auth/confirm").length, 2, "times the link was posted");
      eq(apiCalls(world, "POST /auth/reset-confirm").map((c) => c.body), [{ password: PASSWORD }], "the password sent on the session");
      return eq((await page.textContent("#confirmBody")).includes("If your password does not work next time"), false, "the caution line");
    });
    await context.close();
  }
  {
    const world = lostAnswerWorld(() => [400, { error: "current_password_required" }]);
    const { context, page } = await visit(world);
    await step("and when that last send is refused, it says where to choose a password next time", async () => {
      await openAndPress(page);
      await errShows(page, "That did not send.");
      await page.click("#setBtn");
      await page.waitForSelector("text=You're confirmed.");
      eq(apiCalls(world, "POST /auth/reset-confirm").length, 1, "passwords sent on the session");
      return has(await page.textContent("#confirmBody"), "If your password does not work next time, use Forgotten your password on the sign-in box.", "the caution line");
    });
    await context.close();
  }
  /* Plan 093 review: a device already signed in to an account when the link
     was opened must never have that account's password changed by the
     retry. Who was signed in is read once, before the form is shown. */
  {
    const world = lostAnswerWorld(() => [200, { ok: true, member: USER }]);
    world.api["GET /auth/me"] = () => [200, { ok: true, signed_in: true, confirmed: true, member: USER }];
    const { context, page, errors } = await visit(world);
    await step("a device signed in as the same account at load sends no password on the session, and says where to choose one", async () => {
      await openAndPress(page);
      await errShows(page, "That did not send.");
      await page.click("#setBtn");
      await page.waitForSelector("text=You're confirmed.");
      eq(apiCalls(world, "POST /auth/confirm").length, 2, "times the link was posted");
      eq(apiCalls(world, "POST /auth/reset-confirm").length, 0, "passwords sent on the session");
      return has(await page.textContent("#confirmBody"), "If your password does not work next time, use Forgotten your password on the sign-in box.", "the caution line");
    });
    /* The browser's own line for the press the walk dropped on purpose is
       left out; anything the page itself threw still counts. */
    clean(world, errors.filter((e) => !/net::ERR_FAILED/.test(e)), "the confirmation page, signed in at load");
    await context.close();
  }
  {
    /* Signed in as another account at load; the lost press then signed the
       device in as the link's own address, so the retry is this page's. */
    const OTHER = Object.assign({}, USER, { email: "other.member@example.com", name: "Other Member" });
    const world = lostAnswerWorld(() => [200, { ok: true, member: USER }]);
    world.api["GET /auth/me"] = (w) => (apiCalls(w, "POST /auth/confirm").length
      ? [200, { ok: true, signed_in: true, confirmed: true, member: USER }]
      : [200, { ok: true, signed_in: true, confirmed: true, member: OTHER }]);
    const { context, page } = await visit(world);
    await step("a device signed in as another account at load still finishes the link's own account", async () => {
      await openAndPress(page);
      await errShows(page, "That did not send.");
      await page.click("#setBtn");
      await page.waitForSelector("text=You're confirmed.");
      return eq(apiCalls(world, "POST /auth/reset-confirm").map((c) => c.body), [{ password: PASSWORD }], "the password sent on the session");
    });
    await context.close();
  }
  {
    /* Signed in as another account at load, and the first press never
       reached the worker: the session is still that other account's, so
       nothing is sent on it. */
    const OTHER = Object.assign({}, USER, { email: "other.member@example.com", name: "Other Member" });
    const world = lostAnswerWorld(() => [200, { ok: true, member: OTHER }]);
    world.api["GET /auth/me"] = () => [200, { ok: true, signed_in: true, confirmed: true, member: OTHER }];
    const { context, page } = await visit(world);
    await step("a device signed in as another account whose press never arrived leaves that account's password alone", async () => {
      await openAndPress(page);
      await errShows(page, "That did not send.");
      await page.click("#setBtn");
      await page.waitForSelector("text=You're confirmed.");
      eq(apiCalls(world, "POST /auth/reset-confirm").length, 0, "passwords sent on the session");
      return has(await page.textContent("#confirmBody"), "If your password does not work next time", "the caution line");
    });
    await context.close();
  }
  {
    /* Who was signed in could not be read at load: nobody can say whose
       session it is, so nothing is sent on it. */
    const world = lostAnswerWorld(() => [200, { ok: true, member: USER }]);
    world.meFailures = 1;
    const { context, page } = await visit(world);
    await step("a device that could not say who was signed in at load sends no password on the session", async () => {
      await openAndPress(page);
      await errShows(page, "That did not send.");
      await page.click("#setBtn");
      await page.waitForSelector("text=You're confirmed.");
      return eq(apiCalls(world, "POST /auth/reset-confirm").length, 0, "passwords sent on the session");
    });
    await context.close();
  }
  {
    const world = newWorld();
    const { context, page, errors } = await visit(world);
    await step("the terms page joins a wrapped paragraph, a wrapped aside and a wrapped list item", async () => {
      await page.goto(`${APEX}/hub/terms/`);
      await page.waitForSelector("#platform .terms-body p");
      const got = await page.evaluate((read) => new Function("root", read)(document.querySelector("#platform .terms-body")), `return (${readRendered.toString()})(root);`);
      eq(got, WRAPPED_HTML, "the rendered terms");
      has(await page.textContent("#platform .terms-meta"), "Version 1.0", "the meta line");
    });
    clean(world, errors, "the terms page");
    await context.close();
  }
  {
    const world = newWorld({ user: USER });
    const { context, page, errors } = await visit(world);
    await step("the shared reader on the hub pages joins wrapped lines the same way", async () => {
      await page.goto(`${PRINT}/`);
      await page.waitForFunction(() => window.NP && typeof NP.markdownLite === "function");
      const got = await page.evaluate(([md, read]) => {
        const root = document.createElement("div");
        root.innerHTML = NP.markdownLite(md);
        return new Function("root", read)(root);
      }, [WRAPPED_TERMS, `return (${readRendered.toString()})(root);`]);
      eq(got, WRAPPED_HTML, "the shared reader's output");
    });
    clean(world, errors, "the shared reader");
    await context.close();
  }
  {
    /* The reset page says the same rule and checks it the same way (plan 093,
       14 November 2026). */
    const world = newWorld();
    world.api["POST /auth/reset-confirm"] = () => [200, { ok: true, member: USER }];
    const { context, page, errors } = await visit(world);
    const resetErr = (n) => page.waitForFunction((t) => (document.getElementById("formErr") || {}).textContent.includes(t), n);
    await step("the reset page says the rule above the boxes, with a minimum of 8 on both", async () => {
      await page.goto(`${APEX}/hub/reset.html?t=walk-reset`);
      await page.waitForSelector("#setBtn");
      has(await page.textContent("#resetBody"), "Choose a new password for your NexPoint account. Use at least 8 characters, with a lower-case letter, a capital letter, a number and a symbol.", "the line");
      return eq([await page.getAttribute("#pass1", "minlength"), await page.getAttribute("#pass2", "minlength")], ["8", "8"], "the two boxes' minimum");
    });
    await step("a reset password with no symbol is refused on the page, and nothing is sent", async () => {
      await page.fill("#pass1", "Walkpassword1"); await page.fill("#pass2", "Walkpassword1");
      await page.click("#setBtn");
      await resetErr("Add a symbol.");
      await page.fill("#pass1", "Walk-1!"); await page.fill("#pass2", "Walk-1!");
      await page.click("#setBtn");
      await resetErr("Use at least 8 characters.");
      return eq(apiCalls(world, "POST /auth/reset-confirm").length, 0, "resets sent");
    });
    await step("a reset password with all four kinds is sent once, with the link", async () => {
      await page.fill("#pass1", PASSWORD); await page.fill("#pass2", PASSWORD);
      await page.click("#setBtn");
      await page.waitForSelector("text=Your password is set.");
      return eq(apiCalls(world, "POST /auth/reset-confirm").map((c) => c.body), [{ token_hash: "walk-reset", password: PASSWORD }], "resets sent");
    });
    clean(world, errors, "the reset page's password");
    await context.close();
  }
  {
    /* Plan 110: the reset asked for on a page comes back to it. */
    const world = newWorld();
    world.api["POST /auth/reset-confirm"] = () => [200, { ok: true, member: USER }];
    const { context, page, errors } = await visit(world);
    let foreign = 0;
    await context.route("https://evil.example/**", (route) => { foreign++; return route.fulfill({ status: 200, contentType: "text/html", body: "<p>elsewhere</p>" }); });
    await step("a reset with a return names the page, and goes back to it by itself", async () => {
      await page.goto(`${APEX}/hub/reset.html?t=walk-reset&return=${encodeURIComponent(`${MILL}/offer.html`)}`);
      await page.waitForSelector("#setBtn");
      await page.fill("#pass1", PASSWORD); await page.fill("#pass2", PASSWORD);
      await page.click("#setBtn");
      await page.waitForSelector("text=Your password is set.");
      has(await page.textContent("#resetBody"), "Taking you to the Mill Hub now.", "the line");
      eq([(await page.textContent("#resetBody a.btn.yes")).trim(), await page.getAttribute("#resetBody a.btn.yes", "href")],
        ["Go to the Mill Hub", `${MILL}/offer.html`], "the button");
      await page.waitForURL(`${MILL}/offer.html`, { timeout: 5000 });
      return eq(page.url(), `${MILL}/offer.html`, "where it went");
    });
    for (const ret of ["https://evil.example/phish", "javascript:alert(document.cookie)", "//evil.example/x", "https://nexpoint.co.uk@evil.example/"]) {
      await step(`a reset with a hostile return (${ret.slice(0, 36)}) offers the account page only and stays`, async () => {
        await page.goto(`${APEX}/hub/reset.html?t=walk-reset&return=${encodeURIComponent(ret)}`);
        await page.waitForSelector("#setBtn");
        await page.fill("#pass1", PASSWORD); await page.fill("#pass2", PASSWORD);
        await page.click("#setBtn");
        await page.waitForSelector("text=Your password is set.");
        eq(await page.$$eval("#resetBody a", (els) => els.map((a) => a.href)), [`${APEX}/hub/account/`], "the links offered");
        eq((await page.textContent("#resetBody")).includes("Taking you"), false, "a line saying it moves on");
        await page.waitForTimeout(2600);
        eq(new URL(page.url()).pathname, "/hub/reset.html", "where the visitor is after the two seconds");
        return eq(foreign, 0, "requests to the other site");
      });
    }
    clean(world, errors, "the reset page's way back");
    await context.close();
  }
  {
    /* Plan 104 (R7-25): a second Enter while the first send was in flight
       spent a link the first had already spent, and the page could end on
       "That link has expired" over a password that was set. Both presses go
       in one turn of the page, so no answer can land between them. */
    const world = newWorld();
    world.api["POST /auth/reset-confirm"] = () => [200, { ok: true, member: USER }];
    const { context, page, errors } = await visit(world);
    await step("Enter pressed twice on the reset page sends the password once (plan 104)", async () => {
      await page.goto(`${APEX}/hub/reset.html?t=walk-reset`);
      await page.waitForSelector("#setBtn");
      await page.fill("#pass1", PASSWORD); await page.fill("#pass2", PASSWORD);
      await page.evaluate(() => { const box = document.getElementById("pass2"); for (let n = 0; n < 2; n += 1) box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
      await page.waitForSelector("text=Your password is set.");
      await page.waitForTimeout(300);
      return eq(apiCalls(world, "POST /auth/reset-confirm").length, 1, "resets sent");
    });
    clean(world, errors, "the reset page, Enter twice");
    await context.close();
  }
  for (const [name, url, sign] of [
    ["the privacy page", `${APEX}/hub/privacy.html`, "six years after the last invoice"],
    ["the reset page", `${APEX}/hub/reset.html`, ""],
    ["the old portal address", `${APEX}/portal/`, ""],
  ]) {
    const world = newWorld();
    const { context, page, errors } = await visit(world);
    await step(`${name} opens`, async () => {
      await page.goto(url);
      await settled(page);
      if (name === "the old portal address") await page.waitForURL((u) => u.origin === APEX && u.pathname === "/");
      if (sign) await page.waitForSelector(`text=${sign}`);
    });
    clean(world, errors, name);
    await context.close();
  }
}

// ================================================================ the consultancy sign-up page
/* A client who said yes on a call opens the private link, reads the
   agreement on the page, signs it there by typing a name and a position and
   ticking that they agree, and is looking at an invoice they can pay that
   minute (spec 2026-10-19, sections 2a and 8). */
const fitsPhone = async (page, what) => {
  await page.setViewportSize({ width: 375, height: 800 });
  const wide = await page.evaluate(() => document.documentElement.scrollWidth);
  await page.setViewportSize({ width: 1280, height: 900 });
  return eq(wide <= 375, true, `${what} width at 375px (${wide})`);
};
const readAgreement = (page) => page.evaluate(() => {
  const box = document.getElementById("agreementText");
  const texts = (sel) => [...box.querySelectorAll(sel)].map((e) => e.textContent.trim());
  return {
    h2: texts("h2"), h3: texts("h3"), h4: texts("h4"), head: texts("thead th"),
    rows: [...box.querySelectorAll("tbody tr")].map((tr) => [...tr.children].map((td) => td.textContent.trim())),
    items: texts("li"), rules: box.querySelectorAll("hr").length,
    divided: [...box.querySelectorAll("h2")].map((h) => getComputedStyle(h).borderTopStyle === "solid"),
    pending: (box.textContent.match(/\[completed when you sign\]/g) || []).length,
  };
});
const signReady = async (page, position = "Director") => {
  await page.fill("#signerPosition", position);
  await page.check("#agree");
};
const SIGN_SENT = (over = {}) => Object.assign({ token: SIGN_TOKEN, signer_name: "Jo Bloggs", signer_position: "Director",
  invoice_email: SIGN_INVOICE_DEFAULT, purchase_order: "", agree: true, agreement_hash: "a".repeat(64) }, over);
async function walkSign() {
  area = "The consultancy sign-up page (sign/)";
  {
    const world = newWorld({ signup: { token: SIGN_TOKEN, state: signupState("ready"),
      raised: signupState("invoiced", { signed_at: "2026-10-19T10:00:00Z", signed_name: "Jo Bloggs", signed_position: "Director",
        invoice_email: "finance@midlands3d.example", purchase_order: "PO-4471", invoice: signupInvoice() }) } });
    const { context, page, errors } = await visit(world);
    await page.goto(`${APEX}/sign/?t=${SIGN_TOKEN}`);
    await step("the link opens on Welcome, with the company's name exactly as written", async () => {
      await page.waitForSelector("#signBtn");
      eq(apiCalls(world, "POST /signup/view").map((c) => c.body), [{ token: SIGN_TOKEN }], "the looks sent");
      return has(await page.textContent("h1"), "Welcome, Midlands 3D Printing & Co <Ltd>", "the heading");
    });
    await step("the welcome says this is the agreement that goes with the proposal", async () =>
      has(await page.textContent("#signBody > p"), "the agreement that goes with the proposal we sent you", "the welcome line"));
    await step("the summary names the retainer, the recurring fee and the two documents", async () => {
      const t = await page.textContent("#signBody");
      // The figure alone: "£5,000", never "£5,000 GBP" (final review, finding 8).
      if (t.includes("£5,000 GBP")) throw new Error("the summary repeats the currency after the figure");
      for (const part of ["£5,000 for six months", "six months of sales and marketing work", "non-refundable", "6% of Net Revenue", "as the agreement defines it", "places its first order with you", "due within 14 days",
        "falling to 2% in the fifth", "nothing after", "Introduction Agreement", "Master Terms of Business", "NexPoint Global Ltd",
        "Finding UK clinics for your insoles"]) has(t, part, "the summary");
      // No territory (Will, 20 October 2026): the summary is the service, the retainer and the recurring fee.
      eq(await page.locator("dl.terms dt").allTextContents(), ["Purpose", "Retainer", "Recurring fee"], "the summary's rows");
      return eq(await page.textContent("#readBtn"), "Hide the agreement", "the reading button");
    });
    await step("the page loads nothing from DocuSign", async () => eq(await page.evaluate(() => !!window.DocuSign), false, "window.DocuSign"));
    await step("the page sends no referrer, so the link's token never leaves in one", async () =>
      eq(await page.getAttribute('meta[name="referrer"]', "content"), "no-referrer", "the referrer policy"));
    await step("the agreement is open on arrival; Hide the agreement folds it and Read the agreement opens it again", async () => {
      eq(await page.isVisible("#agreementText"), true, "the agreement on arrival");
      eq(await page.getAttribute("#readBtn", "aria-expanded"), "true", "the button's aria-expanded on arrival");
      await page.click("#readBtn");
      eq(await page.isVisible("#agreementText"), false, "the agreement after Hide");
      eq([await page.getAttribute("#readBtn", "aria-expanded"), await page.textContent("#readBtn")], ["false", "Read the agreement"],
        "the button once folded");
      await page.click("#readBtn");
      eq(await page.isVisible("#agreementText"), true, "the agreement after Read");
      eq(await page.getAttribute("#readBtn", "aria-expanded"), "true", "the button's aria-expanded once open");
      return eq(await page.textContent("#readBtn"), "Hide the agreement", "the button once open");
    });
    await step("the agreement reads as a document: headings, the fee table, the lists, the Master Terms under a title of its own", async () =>
      eq(await readAgreement(page), SIGN_RENDERED, "the rendered agreement"));
    await step("bold clause numbers are bold, and a stray asterisk stays an asterisk", async () => {
      const got = await page.evaluate(() => [...document.querySelectorAll("#agreementText strong")].map((e) => e.textContent));
      for (const want of ["2.1.1", "2.3", "Alternative or Additional Fees", "4.", "Invoicing"])
        if (!got.includes(want)) throw new Error(`no bold "${want}" in ${JSON.stringify(got.slice(0, 8))}`);
      const t = await page.textContent("#agreementText");
      if (t.includes("**")) throw new Error("a pair of asterisks shows in the agreement");
      return has(t, "a lone * asterisk", "the clause with an asterisk");
    });
    await step("markup in the agreement is shown as text, never run", async () => {
      const got = await page.evaluate(() => ({ els: document.querySelectorAll("#agreementText img, #agreementText script").length,
        pwned: window.__npPwned || 0, text: document.getElementById("agreementText").textContent }));
      eq([got.els, got.pwned], [0, 0], "elements made from the text, and what ran");
      has(got.text, "1 <img src=x onerror=\"window.__npPwned=1\"> Road", "the address");
      return has(got.text, "<script>window.__npPwned=2</script>", "the clause");
    });
    await step("the agreement scrolls inside a panel about 60% of the window tall", async () => {
      const got = await page.evaluate(() => {
        const b = document.getElementById("agreementText");
        return { ratio: b.clientHeight / innerHeight, scrolls: b.scrollHeight > b.clientHeight + 40, overflow: getComputedStyle(b).overflowY };
      });
      return eq([got.ratio > 0.5 && got.ratio < 0.7, got.scrolls, got.overflow], [true, true, "auto"], `panel ${JSON.stringify(got)}`);
    });
    await step("the ready page, agreement open, fits a phone's width", async () => fitsPhone(page, "the ready page"));
    await step("the form has the name filled in, an empty position, and the tick in the company's name", async () => {
      eq([await page.inputValue("#signerName"), await page.inputValue("#signerPosition"), await page.isChecked("#agree")],
        ["Jo Bloggs", "", false], "the fields");
      eq(await page.textContent("label[for=signerName]"), "Full name", "the name's label");
      eq(await page.textContent("label[for=signerPosition]"), "Position", "the position's label");
      has(await page.textContent("#agreeLabel"), "I have read the Introduction Agreement and the Master Terms of Business and agree to them on behalf of Midlands 3D Printing & Co <Ltd>", "the tick");
      return eq(await page.textContent("#signBtn"), "Sign the agreement", "the button");
    });
    await step("under the name and position: where the invoice goes, filled in, and an optional purchase order number", async () => {
      eq(await page.textContent("label[for=invoiceEmail]"), "Where should we send the invoice?", "the invoice email's label");
      eq([await page.getAttribute("#invoiceEmail", "type"), await page.getAttribute("#invoiceEmail", "required"), await page.inputValue("#invoiceEmail")],
        ["email", "", SIGN_INVOICE_DEFAULT], "the invoice email");
      eq(await page.textContent("#invoiceHelp"), "Xero sends the invoice and any reminders here.", "the help text");
      eq(await page.getAttribute("#invoiceEmail", "aria-describedby"), "invoiceHelp", "the help text's link");
      eq(await page.textContent("label[for=purchaseOrder]"), "Purchase order number (optional)", "the purchase order's label");
      eq([await page.getAttribute("#purchaseOrder", "maxlength"), await page.inputValue("#purchaseOrder")], ["50", ""], "the purchase order");
      return eq(await page.evaluate(() => {
        const at = (id) => document.getElementById(id);
        const after = (a, b) => !!(at(a).compareDocumentPosition(at(b)) & Node.DOCUMENT_POSITION_FOLLOWING);
        return [after("signerPosition", "invoiceEmail"), after("invoiceEmail", "purchaseOrder"), after("purchaseOrder", "agree")];
      }), [true, true, true], "the order: position, invoice email, purchase order, the tick");
    });
    await step("Sign the agreement waits for a name, a position and the tick", async () => {
      const off = async () => page.isDisabled("#signBtn");
      const seen = [await off()];
      await page.fill("#signerPosition", "Director"); seen.push(await off());
      await page.check("#agree"); seen.push(await off());
      await page.fill("#signerName", "   "); seen.push(await off());
      await page.fill("#signerName", "Jo Bloggs"); seen.push(await off());
      await page.fill("#signerPosition", ""); seen.push(await off());
      await page.fill("#signerPosition", "Director"); seen.push(await off());
      await page.uncheck("#agree"); seen.push(await off());
      await page.check("#agree"); seen.push(await off());
      await page.fill("#invoiceEmail", "  "); seen.push(await off());
      await page.fill("#invoiceEmail", SIGN_INVOICE_DEFAULT); seen.push(await off());
      await page.fill("#purchaseOrder", ""); seen.push(await off());
      return eq(seen, [true, true, false, true, false, true, false, true, false, true, false, false], "disabled after each change");
    });
    await step("signing sends the name, the position, the invoice email, the purchase order, the tick and the hash, once for two presses", async () => {
      await page.fill("#invoiceEmail", "  Finance@Midlands3D.example ");
      await page.fill("#purchaseOrder", "  PO-4471 ");
      await page.evaluate(() => { const b = document.getElementById("signBtn"); b.click(); b.click(); });
      await page.waitForFunction(() => /Your invoice is on its way/.test(document.body.textContent));
      return eq(apiCalls(world, "POST /signup/accept").map((c) => c.body),
        [SIGN_SENT({ invoice_email: "Finance@Midlands3D.example", purchase_order: "PO-4471" })], "acceptances sent");
    });
    await step("the signed page says where the invoice goes, with the purchase order", async () => {
      const t = await page.textContent("#invoiceTo");
      has(t, "Invoice to finance@midlands3d.example", "the signed page");
      return has(t, "purchase order PO-4471", "the signed page");
    });
    await step("the page asks again until the invoice is raised, then leads with Pay now", async () => {
      await page.waitForSelector("#payNow", { timeout: 9000 });
      eq(await page.textContent("#payNow"), "Pay now", "the main button");
      eq([await page.getAttribute("#payNow", "href"), await page.getAttribute("#payNow", "target")], ["https://in.xero.com/walk-invoice", "_blank"], "where Pay now goes");
      const t = await page.textContent("#signBody");
      for (const part of ["Agreement signed", "Signed by Jo Bloggs, Director", "INV-1011", "£5,000", "18 November 2026", "inbox",
        "Invoice to finance@midlands3d.example", "purchase order PO-4471"]) has(t, part, "the invoiced page");
      eq(await page.locator("#bank dt").allTextContents(), ["Account name", "Sort code", "Account number"], "the bank details");
      return eq(await page.evaluate(() => !!(document.getElementById("payNow").compareDocumentPosition(document.getElementById("bank")) & Node.DOCUMENT_POSITION_FOLLOWING)),
        true, "the bank details sit below Pay now");
      eq(await page.textContent("#payWays"), "Pay now opens the invoice, where you can pay by card or straight from a UK bank account.", "the ways to pay");
    });
    await step("the invoiced page fits a phone's width", async () => fitsPhone(page, "the invoiced page"));
    clean(world, errors, "the sign-up page, ready to invoiced");
    await context.close();
  }
  {
    /* A new version of the agreement goes live while the page is open: the
       worker refuses the old text, and the client reloads to read the new. */
    const world = newWorld({ signup: { token: SIGN_TOKEN, state: signupState("ready") } });
    const { context, page, errors } = await visit(world);
    await page.goto(`${APEX}/sign/?t=${SIGN_TOKEN}`);
    await page.waitForSelector("#signBtn");
    world.signup.state = signupState("ready", { agreement: { version: "2.2", hash: "b".repeat(64),
      text: SIGN_AGREEMENT_TEXT + "\n**9.99** A clause added in the new version.\n" } });
    await step("an agreement changed since the page opened asks the client to reload, and offers Reload the page", async () => {
      await signReady(page);
      await page.click("#signBtn");
      await page.waitForSelector("#reloadBtn");
      eq(await page.textContent("#signMsg"), "The agreement was updated since you opened this page. Reload to read the current version.", "the line");
      eq(await page.textContent("#reloadBtn"), "Reload the page", "the button");
      return eq(await page.locator("#signBtn").count(), 0, "Sign the agreement buttons left");
    });
    await step("Reload the page shows the new text, and signing it sends the new hash", async () => {
      await page.click("#reloadBtn");
      await page.waitForSelector("#signBtn");
      eq(await page.isVisible("#agreementText"), true, "the new agreement, open on arrival");
      has(await page.textContent("#agreementText"), "A clause added in the new version.", "the agreement");
      await signReady(page);
      await page.click("#signBtn");
      await page.waitForFunction(() => /Agreement signed/.test(document.body.textContent));
      return eq(apiCalls(world, "POST /signup/accept").map((c) => c.body.agreement_hash), ["a".repeat(64), "b".repeat(64)], "hashes sent");
    });
    clean(world, errors, "the sign-up page, the agreement changed");
    await context.close();
  }
  {
    /* What the worker refuses is said in plain words, and the form stays. */
    const world = newWorld({ signup: { token: SIGN_TOKEN, state: signupState("ready") } });
    const words = [
      ["signer_name required", "Enter the full name of the person signing."],
      ["signer_position required", "Enter the position of the person signing."],
      ["signer_name too long", "That name is longer than the agreement can record. Shorten it and sign again."],
      ["signer_position too long", "That position is longer than the agreement can record. Shorten it and sign again."],
      ["agreement not accepted", "Tick the box to confirm you have read the agreement and agree to it."],
      ["signer_name has formatting characters", "Take the ** and any line breaks out of your name, then sign again."],
      ["signer_position has formatting characters", "Take the ** and any line breaks out of your position, then sign again."],
      ["invoice_email required", "Enter the email address for the invoice."],
      ["invalid invoice_email", "That invoice email address does not look right."],
      ["purchase_order too long", "Keep the purchase order number to 50 characters."],
      ["purchase_order has formatting characters", "Take ** and line breaks out of the purchase order number."],
      ["something new", "That did not go through. Try again in a moment, or email hello@nexpoint.co.uk."],
    ];
    let n = 0;
    world.api["POST /signup/accept"] = () => [n < words.length - 1 ? 422 : 500, { error: words[n++][0] }];
    const { context, page, errors } = await visit(world);
    await page.goto(`${APEX}/sign/?t=${SIGN_TOKEN}`);
    await page.waitForSelector("#signBtn");
    await signReady(page);
    for (const [error, line] of words) {
      await step(`"${error}" is said as: ${line}`, async () => {
        const before = n;
        await page.click("#signBtn");
        await until(() => n === before + 1, "the acceptance");
        await page.waitForFunction((l) => document.getElementById("signMsg").textContent === l, line);
        eq(await page.getAttribute("#signMsg", "class"), "msg bad", "the line's class");
        return eq([await page.isEnabled("#signBtn"), await page.inputValue("#signerPosition"), await page.inputValue("#invoiceEmail")],
          [true, "Director", SIGN_INVOICE_DEFAULT], "the button and the form");
      });
    }
    clean(world, errors, "the sign-up page, refusals");
    await context.close();
  }
  {
    /* The press does not reach the worker; the client presses again. A name
       with markup, accents, another script and an emoji goes as typed. The
       browser logs its own line for the dropped request, so `clean` is not used. */
    const HOSTILE = "<b>Zoë</b> \"Ō'Brien\" Иванова 李 🙂";
    const world = newWorld({ dropOnce: new Set(["POST /signup/accept"]), signup: { token: SIGN_TOKEN, state: signupState("ready") } });
    const { context, page } = await visit(world);
    await page.goto(`${APEX}/sign/?t=${SIGN_TOKEN}`);
    await page.waitForSelector("#signBtn");
    await step("a press that does not reach us says to check the connection, and the form stays", async () => {
      await page.fill("#signerName", `  ${HOSTILE}  `);
      await signReady(page, "Managing <i>Director</i>");
      await page.click("#signBtn");
      await page.waitForFunction(() => /Check your connection and try again/.test(document.getElementById("signMsg").textContent));
      eq(await page.textContent("#signMsg"), "That did not reach us. Check your connection and try again.", "the line");
      return eq(await page.isEnabled("#signBtn"), true, "the button");
    });
    await step("the name and position go as typed, trimmed, and come back as text", async () => {
      await page.click("#signBtn");
      await page.waitForFunction(() => /Agreement signed/.test(document.body.textContent));
      eq(apiCalls(world, "POST /signup/accept").map((c) => [c.body.signer_name, c.body.signer_position]).slice(-1),
        [[HOSTILE, "Managing <i>Director</i>"]], "what was sent");
      has(await page.textContent("#signBody"), `Signed by ${HOSTILE}, Managing <i>Director</i>`, "the signed page");
      return eq(await page.locator("#signBody b, #signBody i").count(), 0, "elements made from the name");
    });
    check("the sign-up page, a dropped press: nothing reached past the stubs", world.strays.length === 0, world.strays.slice(0, 3).join(", "));
    await context.close();
  }
  {
    /* Two tabs: the other tab has signed by the time this one presses. */
    const world = newWorld({ signup: { token: SIGN_TOKEN, state: signupState("ready") } });
    const { context, page, errors } = await visit(world);
    await page.goto(`${APEX}/sign/?t=${SIGN_TOKEN}`);
    await page.waitForSelector("#signBtn");
    world.signup.state = signupState("invoiced", { signed_at: "2026-10-19T10:00:00Z", signed_name: "Jo Bloggs", signed_position: "Director",
      invoice_email: SIGN_INVOICE_DEFAULT, purchase_order: null, invoice: signupInvoice() });
    await step("a link already signed in another tab goes straight to its invoice", async () => {
      await signReady(page);
      await page.click("#signBtn");
      await page.waitForSelector("#payNow");
      return has(await page.textContent("#signBody"), "Agreement signed", "the page");
    });
    await step("with no purchase order, the invoiced page says only where the invoice goes", async () => {
      eq(await page.textContent("#invoiceTo"), `Invoice to ${SIGN_INVOICE_DEFAULT}.`, "the line");
      return eq(/purchase order/i.test(await page.textContent("#signBody")), false, "a purchase order on the page");
    });
    clean(world, errors, "the sign-up page, two tabs");
    await context.close();
  }
  {
    const usd = signupState("invoiced", { fee: { amount: 5000, currency: "USD", display: "US$5,000" }, signed_at: "2026-10-19T10:00:00Z",
      invoice: signupInvoice({ amount_display: "US$5,000", pay_by_bank: false,
        bank: { "Account name": "NexPoint Global Limited", IBAN: "GB00WALK00000000000000", "BIC / SWIFT": "WALKGB2L" } }) });
    const world = newWorld({ signup: { token: SIGN_TOKEN, state: usd } });
    const { context, page, errors } = await visit(world);
    await page.goto(`${APEX}/sign/?t=${SIGN_TOKEN}`);
    await step("a dollar invoice leads with Pay now, by card, the transfer below it", async () => {
      await page.waitForSelector("#payNow");
      eq(await page.getAttribute("#payNow", "href"), "https://in.xero.com/walk-invoice", "where Pay now goes");
      eq(await page.textContent("#payWays"), "Pay now opens the invoice, where you can pay by card.", "the ways to pay");
      has(await page.textContent("#signBody"), "US$5,000", "the amount");
      eq(await page.locator("#bank dt").allTextContents(), ["Account name", "IBAN", "BIC / SWIFT"], "the bank details");
      return eq(await page.evaluate(() => !!(document.getElementById("payNow").compareDocumentPosition(document.getElementById("bank")) & Node.DOCUMENT_POSITION_FOLLOWING)),
        true, "the bank details sit below Pay now");
    });
    await step("Copy bank details says it copied them", async () => {
      await page.click("#copyBank");
      return page.waitForFunction(() => /copied/i.test(document.getElementById("copyMsg").textContent)).then(() => true);
    });
    clean(world, errors, "the sign-up page, a dollar invoice");
    await context.close();
  }
  {
    const noOnline = signupState("invoiced", { signed_at: "2026-10-19T10:00:00Z", invoice: signupInvoice({ pay_url: null }) });
    const world = newWorld({ signup: { token: SIGN_TOKEN, state: noOnline } });
    const { context, page, errors } = await visit(world);
    await page.goto(`${APEX}/sign/?t=${SIGN_TOKEN}`);
    await step("with no online invoice the transfer leads, and no word about cards", async () => {
      await page.waitForSelector("#copyBank");
      eq(await page.locator("#payNow").count(), 0, "Pay now buttons");
      eq(await page.getAttribute("#copyBank", "class"), "yes", "the main button");
      return eq(/by card/.test(await page.textContent("#signBody")), false, "a word about cards");
    });
    clean(world, errors, "the sign-up page, no online invoice");
    await context.close();
  }
  {
    const world = newWorld({ signup: { token: SIGN_TOKEN, state: signupState("paid", { signed_at: "2026-10-19T10:00:00Z",
      paid_at: "2026-10-25T09:30:00Z", invoice: signupInvoice() }) } });
    const { context, page, errors } = await visit(world);
    await page.goto(`${APEX}/sign/?t=${SIGN_TOKEN}`);
    await step("a paid link says paid, thank you, and what happens next", async () => {
      await page.waitForFunction(() => /Paid, thank you/.test(document.body.textContent));
      has(await page.textContent("#signBody"), "25 October 2026", "the date paid");
      return eq(await page.locator("#payNow, #copyBank").count(), 0, "ways to pay");
    });
    await page.goto(`${APEX}/sign/?t=${"f".repeat(64)}`);
    await step("a bad link says it is no longer valid and gives hello@", async () => {
      await page.waitForFunction(() => /no longer valid/.test(document.body.textContent));
      return has(await page.textContent("#signBody"), "hello@nexpoint.co.uk", "the help line");
    });
    const looks = apiCalls(world, "POST /signup/view").length;
    await page.goto(`${APEX}/sign/`);
    await step("a link with no token says the same, without asking the worker", async () => {
      await page.waitForFunction(() => /no longer valid/.test(document.body.textContent));
      return eq(apiCalls(world, "POST /signup/view").length, looks, "looks sent");
    });
    clean(world, errors, "the sign-up page, paid and bad links");
    await context.close();
  }
  {
    /* An older worker, or a link made before 20 October 2026, may still send a
       territory: the page never shows one, and says "agreement link", never "sign-up". */
    const world = newWorld({ signup: { token: SIGN_TOKEN, state: signupState("ready", { territory: "United Kingdom and Ireland" }) } });
    const { context, page, errors } = await visit(world);
    await page.goto(`${APEX}/sign/?t=${SIGN_TOKEN}`);
    await step("a territory in the answer is never shown", async () => {
      await page.waitForSelector("#signBtn");
      const t = await page.textContent("#signBody > .panel dl.terms");
      if (/territory/i.test(t) || t.includes("United Kingdom and Ireland")) throw new Error(`the summary shows a territory: ${t.slice(0, 160)}`);
      return eq(await page.locator("dl.terms dt").allTextContents(), ["Purpose", "Retainer", "Recurring fee"], "the summary's rows");
    });
    await page.goto(`${APEX}/sign/?t=${"f".repeat(64)}`);
    await step("the expired message says agreement links, not sign-up links", async () => {
      await page.waitForFunction(() => /no longer valid/.test(document.body.textContent));
      const t = await page.textContent("body");
      if (/sign-up/i.test(t)) throw new Error("the page still says sign-up");
      return has(await page.textContent("#signBody"), "Agreement links last 30 days", "the expired message");
    });
    clean(world, errors, "the sign-up page, no territory");
    await context.close();
  }
}

// ================================================================ the admin boards
/* Plan 072 (D7): a page that moved is a pointer, one sentence and an
   automatic move to its new page, marked <meta name="nx-moved">. It has no
   sign-in and reads nothing, so the boards' checks leave it out and
   walkMovedPages walks it instead. */
const adminText = (f) => readFileSync(join(ADMIN_DIR, f), "utf8");
const movedTo = (f) => (existsSync(join(ADMIN_DIR, f)) && adminText(f).match(/<meta name="nx-moved" content="([^"]+)"/) || [])[1] || null;
const adminPages = () => readdirSync(ADMIN_DIR).filter((f) => f.endsWith(".html")).sort();
const boards = () => adminPages().filter((f) => !movedTo(f));
/* The door is walked on System once the admin directory has it (plan 072:
   Health became System), on Health before. */
const DOOR_PAGE = existsSync(join(ADMIN_DIR, "system.html")) ? "system.html" : "health.html";
/* A CRM section whose plan has not built it yet still draws the shell's
   "Not built yet" panel, by the placeholder's own call (comingHtml({plan:'072',
   ...}) and so on); its own checks wait for the build. */
/* A pointer may name the tab it opens (plan 073: introductions.html moves to
   pipelines.html?tab=introductions): the page is the part before the query. */
const pageOf = (f) => String(f).split("?")[0];
const built = (f) => existsSync(join(ADMIN_DIR, pageOf(f))) && !/NXShell\.comingHtml\(\{plan:'\d{3}',/.test(adminText(pageOf(f)));
/* Plan 077: Prospects, Campaigns, LinkedIn and the Finder became Marketing's
   four tabs. Once the old addresses point at them, the boards' checks walk the
   tabs, pressing their own controls (every decision there opens in place, no
   pop-up); before the admin sync carries them, the old boards as they were. */
const MARKETING_TABS = { "leads.html": "marketing.html", "campaigns.html": "marketing-campaigns.html",
  "linkedin.html": "marketing-linkedin.html", "finder.html": "marketing-finder.html" };
const MARKETING = movedTo("leads.html") === "marketing.html";
const PROSPECTS_PAGE = MARKETING ? "marketing.html" : "leads.html";

/* The door is walked on a CRM page and on two old-style boards (each has its
   own boot and doLogin; the hub boards share hub-board.js's). */
async function walkAdminDoor() {
  for (const file of [DOOR_PAGE, MARKETING ? "orders.html" : "leads.html", "print-hub.html"]) {
    if (existsSync(join(ADMIN_DIR, file))) await walkDoorOn(file);
  }
}
async function walkDoorOn(file) {
  area = `The admin door on ${file} (password, then the second factor)`;
  const world = newWorld();
  const { context, page, errors } = await visit(world);
  await page.goto(`${APEX}/admin/${file}`);
  await step("a board shows only its sign-in card to a stranger, and reads no table", async () => {
    await page.waitForSelector("#login", { state: "visible" });
    eq(await page.isVisible("#admin"), false, "the board is showing");
    eq(world.reads.length, 0, "table reads before sign-in");
  });
  await step("a wrong password is refused in the card", async () => {
    await page.fill("#email", ADMIN_EMAIL); await page.fill("#pw", "wrong-password");
    await page.click("#login button[type=submit]");
    await page.waitForFunction(() => document.getElementById("loginErr").textContent.trim() !== "");
    has(await page.textContent("#loginErr"), "Invalid login credentials", "the refusal");
    eq(await page.isVisible("#admin"), false, "the board is showing");
  });
  await step("the right password asks for the six-digit code, and still shows no board", async () => {
    await page.fill("#pw", PASSWORD);
    await page.click("#login button[type=submit]");
    await page.waitForSelector("#nxMfaCode");
    has(await page.textContent("#nxMfa"), "six-digit code", "the prompt");
    eq(await page.isVisible("#admin"), false, "the board is showing");
    eq(world.reads.length, 0, "table reads before the code");
  });
  await step("a wrong code is refused, and the right one opens the board", async () => {
    await page.fill("#nxMfaCode", "000000");
    await page.click("#nxMfaForm button[type=submit]");
    await page.waitForFunction(() => document.getElementById("nxMfaErr").textContent.trim() !== "");
    eq(await page.isVisible("#admin"), false, "the board is showing");
    await page.fill("#nxMfaCode", MFA_CODE);
    await page.click("#nxMfaForm button[type=submit]");
    await page.waitForSelector("#admin", { state: "visible" });
    has(await page.textContent("#who"), ADMIN_EMAIL, "who is signed in");
    if (world.reads.length === 0) throw new Error("the board opened and read nothing");
  });
  clean(world, errors, `the admin door on ${file}`);
  await context.close();
}

/* What the Inbox and System read (plan 072), so they open on rows of every
   shape they draw: the view's two new columns (org_id, item_key), our tasks,
   the workspace checkboxes, the companies; the runs, the failing step and
   the morning report with each job's schedule line. A dismissal never
   reaches the page (the view leaves it out), so that table is empty. */
const systemRows = () => ({
  engine_health: [{ id: 1, generated_at: ago(2), ok: true, problems: [], warnings: [], jobs: [
    { job: "hourly-sync", state: "ok", detail: null, last_run_id: "run-hourly-1", schedule: "Every 2 hours" },
    { job: "hub-sync", state: "ok", detail: null, last_run_id: "run-hub-1", schedule: "Every 2 hours at :20" },
    { job: "intent-drain", state: "disabled", detail: null, last_run_id: null, schedule: "On demand" }] }],
  engine_runs: [
    { id: "run-hub-2", job: "hub-sync", status: "failed", started_at: ago(0.5), ended_at: ago(0.49) },
    { id: "run-hourly-1", job: "hourly-sync", status: "succeeded", started_at: ago(1), ended_at: ago(0.95) },
    { id: "run-hub-1", job: "hub-sync", status: "succeeded", started_at: ago(2.5), ended_at: ago(2.45) }],
  engine_steps: [{ run_id: "run-hub-2", seq: 0, name: "smartlead-pull", status: "failed",
    detail: "Smartlead timed out after 30 seconds", recorded_at: ago(0.49) }],
  engine_intents: [], engine_lead_queue: [],
});
const WALK_ORG = "00000000-0000-4000-8000-0000000000b1";
/* An order a clinic told us of and its lab has not declared (plan 113): what
   the clinics were asked (order_checks) and the matters open (undeclared_orders),
   one on its first card and one somebody has been in touch about, with the
   introductions and accounts behind them. An admin copy from before that plan
   reads neither table and has no such card, so it is given none of this. */
const ASKS_CLINIC = existsSync(join(ADMIN_DIR, "jobs.js")) && /undeclared_order/.test(adminText("jobs.js"));
const CLINIC_ORG = "00000000-0000-4000-8000-0000000000b2";
const clinicRows = () => (!ASKS_CLINIC ? {} : {
  introductions: [42, 43].map((id) => ({ id, ref: `INTRO-00${id}`, hub: "print", stage: "introduced", org_a: WALK_ORG, org_b: CLINIC_ORG,
    seeker_request_id: null, brief_id: null, first_order_at: null, introduced_at: "2027-01-20T10:00:00Z", created_at: "2027-01-18T10:00:00Z" })),
  organisations: [
    { id: WALK_ORG, name: "ZZ Walk Test Ltd", location_label: null, parent_org_id: null, erased_at: null, paid_from: null },
    { id: CLINIC_ORG, name: "ZZ Walk Clinic", location_label: null, parent_org_id: null, erased_at: null, paid_from: null }],
  member_profiles: [{ user_id: "00000000-0000-4000-8000-0000000000c2", org_id: WALK_ORG, name: "Jo Walk", email: "jo@zzwalk.example",
    org_role: "owner", created_at: "2027-01-02T10:00:00Z" }],
  declarations: [{ id: 1, org_id: WALK_ORG, hub: "print", period: "2027-02", status: "nothing" }],
  order_checks: [
    { id: 1, introduction_id: 42, round: 1, asked_at: "2027-03-16T09:00:00Z", email_refused: null, answer: "ordered" },
    { id: 2, introduction_id: 43, round: 1, asked_at: "2027-03-16T09:00:00Z", email_refused: null, answer: "not_yet" }],
  undeclared_orders: [
    { id: 1, introduction_id: 42, source: "clinic", period: null, touches: [] },
    { id: 2, introduction_id: 43, source: "clinic", period: null, touches: [{ by: ADMIN_EMAIL, at: "2027-03-20T09:00:00Z" }] }],
});
const undeclaredJob = (id, ref, touches) => ({ kind: "undeclared_order", ref, hub: "print", name: "ZZ Walk Test Ltd", status: `clinic:${touches}`,
  created_at: ago(3), age_hours: 3, board: "inbox.html", item_id: String(id), org_id: WALK_ORG, item_key: `undeclared_order:${id}:${touches}` });
const inboxRows = () => Object.assign(clinicRows(), {
  inbox: [
    { kind: "listing", ref: "1", hub: "print", name: "ZZ Walk Test Ltd", status: "pending", created_at: ago(30), age_hours: 30,
      board: `company.html?org=${WALK_ORG}`, item_id: "1", org_id: WALK_ORG, item_key: "listing:1:new" },
    { kind: "failed_run", ref: "hub-sync", hub: null, name: "hub-sync", status: "failed", created_at: ago(0.5), age_hours: 0.5,
      board: "system.html", item_id: "run-hub-2", org_id: null, item_key: "failed_run:run-hub-2" }]
    .concat(ASKS_CLINIC ? [undeclaredJob(1, "INTRO-0042", 0), undeclaredJob(2, "INTRO-0043", 1)] : []),
  /* One open task and one done this week: the page reads each with its own filter. */
  crm_tasks: [
    { id: 1, title: "Ring ZZ Walk Test Ltd about pricing", company_id: 1, due_on: null, source: "admin",
      pipedrive_activity_id: null, created_at: ago(5), created_by: ADMIN_EMAIL, updated_at: ago(5), updated_by: null,
      done_at: null, done_by: null },
    { id: 2, title: "Send the walk its notes", company_id: null, due_on: null, source: "admin",
      pipedrive_activity_id: null, created_at: ago(50), created_by: ADMIN_EMAIL, updated_at: ago(20), updated_by: ADMIN_EMAIL,
      done_at: ago(20), done_by: ADMIN_EMAIL }],
  /* A card set aside with Not now, still live (the view leaves its card out). */
  crm_inbox_dismissals: [{ id: 1, item_key: "registration:00000000-0000-4000-8000-0000000000c9", kind: "registration",
    reason: "Waiting for them to confirm", dismissed_at: ago(20), dismissed_by: ADMIN_EMAIL, restored_at: null, restored_by: null }],
  engine_tasks: [{ id: 1, owner: "Will", task: "Send the walk notes", source: "deals/zz-walk-test/notes/2026-10-23_walk.md", collected_at: ago(3) }],
  crm_companies: [{ id: 1, name: "ZZ Walk Test Ltd", slug: "zz-walk-test", archived_at: null }],
  /* Their newest filed email came in this week, so They wrote last lists them. */
  crm_email_index: [{ company_id: 1, sent_at: ago(26), subject: "Re: pricing for the walk", from_text: "Jo Walk <jo@zzwalk.example>",
    direction: "inbound", gone_at: null }],
  engine_intents: [],
});
const BOARD_ROWS = { "inbox.html": inboxRows, "system.html": systemRows, "pipelines.html": clinicRows };

async function walkBoards() {
  area = `Every admin board (${ADMIN_DIR === join(ROOT, "admin") ? "this repo's deploy copy" : ADMIN_DIR})`;
  for (const file of boards()) {
    const world = newWorld({ rows: BOARD_ROWS[file] ? BOARD_ROWS[file]() : {} });
    const { context, page, errors } = await visit(world, { seedAdmin: true });
    await step(`${file} opens for a signed-in operator and reads its tables`, async () => {
      await page.goto(`${APEX}/admin/${file}`);
      await page.waitForSelector("#admin", { state: "visible" });
      eq(await page.isVisible("#login"), false, "the sign-in card is showing");
      /* The briefs board names its operator in #whoami; the rest use #who. */
      has(await page.textContent("#who, #whoami"), ADMIN_EMAIL, "who is signed in");
      await settled(page);
      if (world.reads.length === 0) throw new Error("the board read nothing");
    });
    await step(`${file} wrote nothing just by opening`, async () => eq(world.writes, [], "writes on load"));
    clean(world, errors, file);
    await context.close();
  }

  area = "Board buttons write to the stub, never the database";
  {
    const world = newWorld({ dialogAnswer: "the scripted walk" });
    world.rows.engine_lead_queue = [{
      id: 501, company: "zz-walk-test", display_name: "ZZ Walk Test Ltd", category: "provider", matched_json: [], reasoning: "walk",
      judge_reason: "walk", website: "https://example.com", quality: "B", judged: true, judge_confidence: 0.9,
      proposed_at: "2026-10-01T09:00:00Z", decided_at: null, decided_by: null, decision_note: null, status: "pending",
      prospect_type: "provider", recommended_campaign_id: null, campaign_id: null, source: "walk", list_overlap: null,
    }];
    const { context, page, errors } = await visit(world, { seedAdmin: true });
    await page.goto(`${APEX}/admin/${PROSPECTS_PAGE}`);
    await step("the Leads board shows the waiting company", async () => {
      await page.waitForSelector("#admin", { state: "visible" });
      await page.waitForSelector("text=ZZ Walk Test Ltd");
    });
    await step("Reject raises one intent, with the reason, and touches no other table", async () => {
      if (MARKETING) {
        /* Decline opens in place under the row: the reason, then Decline it. */
        await page.click('[data-act="openRow"][data-id="501"]');
        await page.click('#act-501 [data-act="reject"]');
        await page.fill("#ask-501", "the scripted walk");
        await page.click('[data-act="confirmReject"][data-id="501"]');
        await page.waitForFunction(() => /queued/.test(document.body.textContent));
      } else {
        await page.click('button[onclick^="reject("]');
        await page.waitForFunction(() => /queued for the engine/.test(document.body.textContent));
      }
      eq(world.writes.length, 1, "writes");
      const w = world.writes[0];
      const row = oneRow(w);
      eq([w.method, w.table, row.type, row.payload_json.queue_row, row.payload_json.reason, row.requested_by],
        ["POST", "engine_intents", "reject-lead", 501, "the scripted walk", ADMIN_EMAIL], "the intent");
    });
    clean(world, errors, "the Leads board");
    await context.close();
  }
  {
    const world = newWorld();
    const { context, page, errors } = await visit(world, { seedAdmin: true });
    await page.goto(`${APEX}/admin/${MARKETING ? MARKETING_TABS["finder.html"] : "finder.html"}`);
    await step("the Finder's draft request raises one intent for the deal folder", async () => {
      await page.waitForSelector("#admin", { state: "visible" });
      await page.waitForSelector("#deal-slug");
      await page.fill("#deal-slug", "zz-walk-test");
      await page.fill("#deal-title", "The scripted walk");
      await page.click('button:has-text("draft"), button:has-text("Draft")');
      if (MARKETING) await page.waitForFunction(() => /Draft for zz-walk-test queued/.test(document.getElementById("page").textContent));
      else await page.waitForFunction(() => /queued|requested/i.test(document.getElementById("deal-status").textContent));
      eq(world.writes.length, 1, "writes");
      const w = world.writes[0];
      const row = oneRow(w);
      eq([w.table, row.type, row.payload_json.deal_slug, row.payload_json.draft, row.payload_json.active],
        ["engine_intents", "set-opportunity", "zz-walk-test", true, false], "the intent");
    });
    clean(world, errors, "the Finder board");
    await context.close();
  }
}

/* What the code review of 4 October 2026 changed on the boards,
   walked in a browser. This repo's admin/ is a deploy copy, so until the
   admin sync that carries them has merged the walk says so and moves on;
   WALK_ADMIN_DIR pointed at the engine's app/ walks them before the sync. */
const notes = [];
/* Health's checks walk the page that carries Health: System once health.html
   has moved there (plan 072, D7), Health before. */
const HEALTH_PAGE = movedTo("health.html") || "health.html";
/* Both copies have carried the review's fixes since 4 October, so the checks
   run whenever the page is there. */
const REVIEWED = existsSync(join(ADMIN_DIR, HEALTH_PAGE));
const SAME_NAME = /function sameName\(/.test(readFileSync(join(ADMIN_DIR, "organisations.html"), "utf8"));
const ago = (hours) => new Date(Date.now() - hours * 36e5).toISOString();


/* Plan 070, moved by plan 075 to Live Listings' Opportunities tab (listings.html)
   and read there from board_opportunities. Its one direct write is the status;
   Publish then raises one publish, a refused live is said in words, and End
   raises one intent with its reason. */
async function walkBoardAdmin() {
  area = "The Opportunities list (plan 070, on Live Listings)";
  const world = newWorld();
  world.rows.board_opportunities = [
    { id: "nx-2620", ref: "NX-2620", status: "draft", owner_company_id: 7, owner_org_id: null, naming: "named",
      kind: "introduction", dir: "OFFERING", public: { title: "ZZ Walk opportunity" }, sort: 1 },
    { id: "nx-2621", ref: "NX-2621", status: "posted", owner_company_id: null, owner_org_id: null, naming: "anonymised",
      kind: "introduction", public: {}, sort: 2 },
    { id: "nx-2622", ref: "NX-2622", status: "draft", owner_company_id: null, owner_org_id: null, naming: "anonymised",
      kind: "introduction", public: { title: "ZZ Walk opportunity with no owner" }, sort: 3 },
  ];
  world.rows.crm_companies = [{ id: 7, name: "ZZ Walk Owner Ltd" }];
  const { context, page, errors } = await visit(world, { seedAdmin: true });
  await page.goto(`${APEX}/admin/listings.html?tab=opportunities`);
  const writesTo = (table) => world.writes.filter((w) => w.table === table);
  const intentRow = (w) => (Array.isArray(w.body) ? w.body[0] : w.body);
  const publish = async (id) => {
    await page.click(`#opp-${id} button:has-text("Review and publish")`);
    await page.click(`#opp-${id} button:has-text("Publish"):not(:has-text("Review"))`);
  };
  await step("each opportunity shows its owner; a posted one has nothing to publish", async () => {
    await page.waitForSelector("#opp-nx-2620");
    const owner = await page.textContent("#opp-nx-2620 .opp-facts");
    has(owner, "ZZ Walk Owner Ltd", "the owner");
    has(owner, "no NexPoint account set", "the owner's account");
    has(await page.textContent("#opp-nx-2622 .opp-facts"), "No owner", "no owner");
    has(await page.textContent("#opp-nx-2621"), "The brief-writer is drafting it", "the posted row's words");
    eq(await page.locator('#opp-nx-2621 button:has-text("Review and publish")').count(), 0, "Review and publish on a posted row");
    eq(await page.locator('#opp-nx-2620 button:has-text("Review and publish")').count(), 1, "Review and publish on a draft");
  });
  await step("Publish writes the status and its time alone, then raises one publish", async () => {
    await publish("nx-2620");
    await until(() => writesTo("engine_intents").length === 1, "the publish");
    const status = writesTo("board_opportunities");
    eq(status.length, 1, "status writes");
    eq([status[0].method, Object.keys(status[0].body).sort(), status[0].body.status], ["PATCH", ["status", "updated_at"], "live"], "the status write");
    eq(intentRow(writesTo("engine_intents")[0]).type, "publish-to-live-site", "the intent");
  });
  await step("the database's refusal of a live row with no owner is said in words, and nothing is published", async () => {
    await context.route("**/rest/v1/board_opportunities*", (route) => {
      const request = route.request();
      if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors(request) });
      if (request.method() !== "PATCH") return route.fallback();
      return route.fulfill({ status: 400, headers: cors(request), contentType: "application/json", body: JSON.stringify({ code: "23514",
        message: 'new row for relation "board_opportunities" violates check constraint "board_opportunities_live_needs_owner"' }) });
    });
    const before = writesTo("engine_intents").length;
    await publish("nx-2622");
    await page.waitForFunction(() => /goes live only with an owner company/.test(document.getElementById("toast").textContent));
    has(await page.textContent("#toast"), "An opportunity goes live only with an owner company: set it on the card first", "the words");
    eq(writesTo("engine_intents").length, before, "intents raised");
    await context.unroute("**/rest/v1/board_opportunities*");
  });
  await step("End asks why, then raises one end-board-opportunity with the reason", async () => {
    const before = writesTo("engine_intents").length;
    await page.click('#opp-nx-2622 button:has-text("End")');
    await page.click('#opp-nx-2622 button:has-text("End the opportunity")');
    await page.waitForFunction(() => /Give a reason/.test(document.getElementById("toast").textContent));
    eq(writesTo("engine_intents").length, before, "intents raised with no reason");
    await page.fill("#en-why-nx-2622", "the scripted walk");
    await page.click('#opp-nx-2622 button:has-text("End the opportunity")');
    await until(() => writesTo("engine_intents").length === before + 1, "the end intent");
    const row = intentRow(writesTo("engine_intents").at(-1));
    eq([row.type, row.payload_json], ["end-board-opportunity", { id: "nx-2622", reason: "the scripted walk" }], "the intent");
  });
  clean(world, errors, "the Opportunities list");
  await context.close();
}

/* Plan 050 (record B6): two sites with one company name are told apart on the
   Organisations board by the town, read off the site's listing revision, and
   only while another row in the same list shares the name. */
async function walkOrganisationsNames() {
  area = "The Organisations board with two sites of one name";
  if (!SAME_NAME) {
    notes.push("The Organisations board in this copy predates plan 050's same-name town, so its check was not run. " +
      "It arrives with the admin sync; WALK_ADMIN_DIR=<engine>/app walks it now.");
    return;
  }
  const world = newWorld();
  world.rows.organisations = [
    { id: "org-a", name: "Bob Lab", domain: "boblab.example", sub_status: "active", sub_rate_gbp: 1000, sub_period: "annual", host_print: "live" },
    { id: "org-b", name: "Bob Lab", domain: null, sub_status: "none" },
    { id: "org-c", name: "Crux Orthotics", domain: "crux.example", sub_status: "none" },
    { id: "org-d", name: "Bob Lab", domain: null, sub_status: "none", removed_at: ago(30), removed_by: ADMIN_EMAIL, removed_reason: "the walk's test host" },
  ];
  world.rows.listings = [
    { id: "l-a", org_id: "org-a", hub: "print", status: "live", live_revision_id: 1 },
    { id: "l-b", org_id: "org-b", hub: "print", status: "pending", live_revision_id: null },
    { id: "l-d", org_id: "org-d", hub: "print", status: "live", live_revision_id: 3 },
  ];
  world.rows.listing_revisions = [
    { id: 1, listing_id: "l-a", town: "Bromsgrove" },
    { id: 2, listing_id: "l-b", town: "Leeds" },
    { id: 3, listing_id: "l-d", town: "Derby" },
  ];
  const { context, page, errors } = await visit(world, { seedAdmin: true });
  await page.goto(`${APEX}/admin/organisations.html`);
  /* The first line of a name cell: the name, and the town when it is shown. */
  const firstLines = (sel) => page.$$eval(sel, (tds) => tds.map((td) => {
    const d = document.createElement("div"); d.innerHTML = td.innerHTML.split("<br>")[0];
    return d.textContent.replace(/\s+/g, " ").trim();
  }));
  await step("Organisations: two working rows of one name carry their towns, and a lone name stays plain", async () => {
    await page.waitForSelector("#admin", { state: "visible" });
    await page.waitForSelector("#orgRows tr");
    await settled(page);
    /* Sorted: the stub hands rows back as seeded, but the two namesakes have no order of their own. */
    eq((await firstLines("#orgRows tr td:first-child")).sort(), ["Bob Lab · Bromsgrove", "Bob Lab · Leeds", "Crux Orthotics"], "the working list's names");
  });
  await step("Organisations: a removed namesake alone in the archive reads plain", async () => {
    eq(await firstLines("#archiveRows tr td:first-child"), ["Bob Lab"], "the archive's names");
  });
  await step("Organisations: the board read the revisions and wrote nothing", async () => {
    eq(world.reads.some((r) => r.table === "listing_revisions"), true, "a listing_revisions read");
    eq(world.writes, [], "writes on load");
  });
  clean(world, errors, "the Organisations board");
  await context.close();
}

/* Plan 065: Chris's CRM categorisation on the Prospects page. Every new
   button raises one intent and touches no other table. The deploy copy
   predates it until the admin sync; WALK_ADMIN_DIR=<engine>/app walks it now. */
const CRM = /PLAN065/.test(readFileSync(join(ADMIN_DIR, PROSPECTS_PAGE), "utf8"));
async function walkProspectsCrm() {
  area = "The Prospects page with Chris's classification";
  if (MARKETING) return walkProspectsMarketing();
  if (!CRM) {
    notes.push("The Prospects page in this copy predates plan 065, so its checks were not run. " +
      "It arrives with the admin sync; WALK_ADMIN_DIR=<engine>/app walks it now.");
    return;
  }
  const row = (id, extra) => ({
    id, company: `zz-walk-${id}`, display_name: `ZZ Walk ${id} Ltd`, category: "Cold", matched_json: [], reasoning: "walk",
    judge_reason: "walk", website: "https://example.com", quality: null, judged: true, judge_confidence: "medium",
    proposed_at: ago(24), decided_at: null, decided_by: null, decision_note: null, status: "pending",
    prospect_type: "Cold", recommended_campaign_id: null, campaign_id: null, source: "finder", list_overlap: null,
    sector: null, company_type: null, ...extra });
  const seed = (world) => {
    world.rows.engine_lead_queue = [row(601), row(602, { quality: "watch" }),
      row(603, { status: "approved", decided_at: ago(2), decided_by: ADMIN_EMAIL })];
    world.rows.prospect_options = [
      { field: "sector", value: "Insoles", position: 10, active: true },
      { field: "company_type", value: "Lab", position: 10, active: true }];
    world.rows.prospect_notes = [{ id: 1, company: "zz-walk-601", body: "Met at the fair.", by: ADMIN_EMAIL, at: ago(5) }];
  };
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  /* The page ships two skeleton .row placeholders, so wait for a rendered card. */
  const ROW = "#sections .row:not(.skeleton)";
  const one = async (name, act, expect) => {
    const world = newWorld({ dialogAnswer: "the scripted walk" });
    seed(world);
    const { context, page, errors } = await visit(world, { seedAdmin: true });
    await page.goto(`${APEX}/admin/leads.html`);
    await page.waitForSelector("#admin", { state: "visible" });
    await page.waitForSelector(ROW);
    await step(name, async () => {
      await act(page);
      await until(() => world.writes.length > 0, "the intent write");
      await pause(300);
      eq(world.writes.length, 1, "writes");
      const w = world.writes[0];
      const body = oneRow(w);
      eq([w.method, w.table, body.type], ["POST", "engine_intents", expect.type], "the intent");
      expect.check && expect.check(body.payload_json);
      has(await page.innerText("body"), "queued for the engine", "the page's confirmation");
    });
    clean(world, errors, "the Prospects page");
    await context.close();
  };
  await one("Save raises one edit-prospect with only the changed fields", async (page) => {
    await page.selectOption("#sector-601", "Insoles");
    await page.selectOption("#ctype-601", "Lab");
    await page.click("#save-601");
  }, { type: "edit-prospect", check: (p) => eq([p.queue_row, p.fields], [601, { sector: "Insoles", company_type: "Lab" }], "payload") });
  await one("Park raises one watch-lead", (page) => page.click('#act-601 button[onclick^="park("]'),
    { type: "watch-lead", check: (p) => eq(p.queue_row, 601, "row") });
  await one("Unpark on the Parked tab raises one unpark-lead", async (page) => {
    await page.click('[data-tab="parked"]');
    await page.click('#act-602 button[onclick^="unpark("]');
  }, { type: "unpark-lead", check: (p) => eq(p.queue_row, 602, "row") });
  await one("Return to prospect asks why and raises one intent", async (page) => {
    await page.click('[data-tab="leads"]');
    await page.click('#act-603 button[onclick^="returnLead("]');
  }, { type: "return-to-prospect", check: (p) => eq([p.queue_row, p.reason], [603, "the scripted walk"], "payload") });
  await one("Kill asks why and raises one block-lead", (page) => page.click('#act-601 button[onclick^="block("]'),
    { type: "block-lead", check: (p) => eq([p.queue_row, p.reason], [601, "the scripted walk"], "payload") });
  await one("Add note raises one add-prospect-note for the company", async (page) => {
    await page.fill("#note-601", "Software competitor, revisit in 2027.");
    await page.click('button[onclick^="addNote("][data-id="601"]');
  }, { type: "add-prospect-note", check: (p) => eq([p.company, p.body], ["zz-walk-601", "Software competitor, revisit in 2027."], "payload") });
  await one("Add a company raises one add-prospect", async (page) => {
    await page.click("#addOpen");
    await page.fill("#add-name", "ZZ Added Ltd");
    await page.selectOption("#add-type", "Known contact");
    await page.click("#add-go");
  }, { type: "add-prospect", check: (p) => eq([p.display_name, p.type, p.campaign_id], ["ZZ Added Ltd", "Known contact", null], "payload") });
  {
    const world = newWorld();
    seed(world);
    const { context, page, errors } = await visit(world, { seedAdmin: true });
    await page.goto(`${APEX}/admin/leads.html`);
    await step("Known contact greys the Campaign; the parked card cannot be graded; notes show", async () => {
      await page.waitForSelector("#admin", { state: "visible" });
      await page.waitForSelector(ROW);
      has(await page.textContent("#sections"), "Met at the fair.", "the note");
      await page.selectOption("#type-601", "Known contact");
      eq(await page.isDisabled("#camp-601"), true, "campaign disabled");
      await page.click('[data-tab="parked"]');
      eq(await page.isDisabled("#quality-602"), true, "parked quality disabled");
      eq(world.writes, [], "writes");
    });
    clean(world, errors, "the Prospects page");
    await context.close();
  }
  {
    /* Before migration 0065 the two new tables are unreadable (the stub answers
       any table with rows, so the walk makes these two refuse by route). */
    const world = newWorld();
    seed(world);
    const { context, page, errors } = await visit(world, { seedAdmin: true });
    await page.route(/\/rest\/v1\/prospect_(options|notes)/, (route) => route.fulfill({
      status: 404, contentType: "application/json",
      headers: { "access-control-allow-origin": "*", "access-control-allow-credentials": "true" },
      body: JSON.stringify({ code: "42P01", message: "relation does not exist", details: null, hint: null }) }));
    await page.goto(`${APEX}/admin/leads.html`);
    await step("Before migration 0065 the page says so and Accept still raises one accept-prospect", async () => {
      await page.waitForSelector("#admin", { state: "visible" });
      await page.waitForSelector(ROW);
      has(await page.textContent("#banner"), "0065", "the banner");
      await page.click('#act-601 button[onclick^="accept("]');
      await until(() => world.writes.length > 0, "the intent write");
      await pause(300);
      eq(world.writes.length, 1, "writes");
      const w = world.writes[0];
      const body = oneRow(w);
      eq([w.method, w.table, body.type, body.payload_json.queue_row], ["POST", "engine_intents", "accept-prospect", 601], "the intent");
    });
    clean(world, errors, "the Prospects page");
    await context.close();
  }
}

/* Plan 077: the same buttons on Marketing's Prospects tab. Each row opens in
   place (Show details) for its fields, notes and decisions; Decline, Kill and
   Return to prospect take their reason in place, not from a prompt. */
async function walkProspectsMarketing() {
  const row = (id, extra) => ({
    id, company: `zz-walk-${id}`, display_name: `ZZ Walk ${id} Ltd`, category: "Cold", matched_json: [], reasoning: "walk",
    judge_reason: "walk", website: "https://example.com", quality: null, judged: true, judge_confidence: "medium",
    proposed_at: ago(24), decided_at: null, decided_by: null, decision_note: null, status: "pending",
    prospect_type: "Cold", recommended_campaign_id: null, campaign_id: null, source: "finder", list_overlap: null,
    sector: null, company_type: null, ...extra });
  const seed = (world) => {
    world.rows.engine_lead_queue = [row(601), row(602, { quality: "watch" }),
      row(603, { status: "approved", decided_at: ago(2), decided_by: ADMIN_EMAIL })];
    world.rows.prospect_options = [
      { field: "sector", value: "Insoles", position: 10, active: true },
      { field: "company_type", value: "Lab", position: 10, active: true }];
    world.rows.prospect_notes = [{ id: 1, company: "zz-walk-601", body: "Met at the fair.", by: ADMIN_EMAIL, at: ago(5) }];
  };
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  const ROW = "#plist tbody tr";
  const open = (page, id) => page.click(`[data-act="openRow"][data-id="${id}"]`);
  const tab = (page, id) => page.click(`[data-act="tab"][data-f="${id}"]`);
  const one = async (name, act, expect) => {
    const world = newWorld();
    seed(world);
    const { context, page, errors } = await visit(world, { seedAdmin: true });
    await page.goto(`${APEX}/admin/${PROSPECTS_PAGE}`);
    await page.waitForSelector("#admin", { state: "visible" });
    await page.waitForSelector(ROW);
    await step(name, async () => {
      await act(page);
      await until(() => world.writes.length > 0, "the intent write");
      await pause(300);
      eq(world.writes.length, 1, "writes");
      const w = world.writes[0];
      const body = oneRow(w);
      eq([w.method, w.table, body.type], ["POST", "engine_intents", expect.type], "the intent");
      expect.check && expect.check(body.payload_json);
      has(await page.innerText("body"), "queued", "the page's confirmation");
    });
    clean(world, errors, "the Prospects page");
    await context.close();
  };
  await one("Save raises one edit-prospect with only the changed fields", async (page) => {
    await open(page, 601);
    await page.click('#plist [data-act="toggleMany"][data-id="601"][data-f="sectors"][data-v="Insoles"]');
    await page.click('#plist [data-act="toggleMany"][data-id="601"][data-f="company_types"][data-v="Lab"]');
    await page.click("#save-601");
  }, { type: "edit-prospect", check: (p) => eq([p.queue_row, p.fields], [601, { sectors: ["Insoles"], company_types: ["Lab"] }], "payload") });
  await one("Park raises one watch-lead", async (page) => {
    await open(page, 601);
    await page.click('#act-601 [data-act="park"]');
  }, { type: "watch-lead", check: (p) => eq(p.queue_row, 601, "row") });
  await one("Unpark on the Parked tab raises one unpark-lead", async (page) => {
    await tab(page, "parked");
    await open(page, 602);
    await page.click('#act-602 [data-act="unpark"]');
  }, { type: "unpark-lead", check: (p) => eq(p.queue_row, 602, "row") });
  await one("Return to prospect asks why in place and raises one intent", async (page) => {
    await tab(page, "leads");
    await open(page, 603);
    await page.click('#act-603 [data-act="returnLead"]');
    await page.fill("#ask-603", "the scripted walk");
    await page.click('[data-act="confirmReturn"][data-id="603"]');
  }, { type: "return-to-prospect", check: (p) => eq([p.queue_row, p.reason], [603, "the scripted walk"], "payload") });
  await one("Kill asks why in place and raises one block-lead", async (page) => {
    await open(page, 601);
    await page.click('#act-601 [data-act="block"]');
    await page.fill("#ask-601", "the scripted walk");
    await page.click('[data-act="confirmBlock"][data-id="601"]');
  }, { type: "block-lead", check: (p) => eq([p.queue_row, p.reason], [601, "the scripted walk"], "payload") });
  await one("Add note raises one add-prospect-note for the company", async (page) => {
    await open(page, 601);
    await page.fill("#note-601", "Software competitor, revisit in 2027.");
    await page.click('[data-act="addNote"][data-id="601"]');
  }, { type: "add-prospect-note", check: (p) => eq([p.company, p.body], ["zz-walk-601", "Software competitor, revisit in 2027."], "payload") });
  await one("Add a company raises one add-prospect", async (page) => {
    await page.click('.head [data-act="toggleAdd"]');
    await page.fill("#add-name", "ZZ Added Ltd");
    await page.selectOption("#add-type", "Known contact");
    await page.click("#add-go");
  }, { type: "add-prospect", check: (p) => eq([p.display_name, p.type, p.campaign_id], ["ZZ Added Ltd", "Known contact", null], "payload") });
  {
    const world = newWorld();
    seed(world);
    const { context, page, errors } = await visit(world, { seedAdmin: true });
    await page.goto(`${APEX}/admin/${PROSPECTS_PAGE}`);
    await step("Known contact greys the Campaign; the parked card cannot be graded; notes show", async () => {
      await page.waitForSelector("#admin", { state: "visible" });
      await page.waitForSelector(ROW);
      await open(page, 601);
      has(await page.textContent("#plist"), "Met at the fair.", "the note");
      await page.selectOption("#type-601", "Known contact");
      const campaigns = page.locator('#plist [data-f="campaigns"][data-id="601"]');
      for (let i = 0; i < await campaigns.count(); i++) eq(await campaigns.nth(i).isDisabled(), true, "campaign disabled");
      has(await page.textContent("#plist"), "None: Chris contacts personally", "the campaign's note");
      await tab(page, "parked");
      await open(page, 602);
      eq(await page.isDisabled("#quality-602"), true, "parked quality disabled");
      eq(world.writes, [], "writes");
    });
    clean(world, errors, "the Prospects page");
    await context.close();
  }
  {
    /* Before migration 0065 the two new tables are unreadable (the stub answers
       any table with rows, so the walk makes these two refuse by route). */
    const world = newWorld();
    seed(world);
    const { context, page, errors } = await visit(world, { seedAdmin: true });
    await page.route(/\/rest\/v1\/prospect_(options|notes)/, (route) => route.fulfill({
      status: 404, contentType: "application/json",
      headers: { "access-control-allow-origin": "*", "access-control-allow-credentials": "true" },
      body: JSON.stringify({ code: "42P01", message: "relation does not exist", details: null, hint: null }) }));
    await page.goto(`${APEX}/admin/${PROSPECTS_PAGE}`);
    await step("Before migration 0065 the page says so and Accept still raises one accept-prospect", async () => {
      await page.waitForSelector("#admin", { state: "visible" });
      await page.waitForSelector(ROW);
      has(await page.textContent("#page"), "0065", "the banner");
      await page.click('[data-act="accept"][data-id="601"]');
      await until(() => world.writes.length > 0, "the intent write");
      await pause(300);
      eq(world.writes.length, 1, "writes");
      const w = world.writes[0];
      const body = oneRow(w);
      eq([w.method, w.table, body.type, body.payload_json.queue_row], ["POST", "engine_intents", "accept-prospect", 601], "the intent");
    });
    clean(world, errors, "the Prospects page");
    await context.close();
  }
}

async function walkReviewedBoards() {
  area = "The boards after the code review of 4 October";
  if (!REVIEWED) {
    notes.push("The boards in this copy predate the code review's fixes, so the checks for them were not run. " +
      "They arrive with the admin sync; WALK_ADMIN_DIR=<engine>/app walks them now.");
    return;
  }
  {
    const world = newWorld();
    world.rows.engine_health = [{ id: 1, generated_at: ago(3), ok: true, problems: [], warnings: [], jobs: [
      { job: "hub-sync", state: "ok", detail: "last run fine", last_run_id: "run-0002" },
      { job: "intent-drain", state: "ok", detail: "last run fine", last_run_id: "run-0001" }] }];
    world.rows.engine_runs = [
      { id: "run-0009", job: "intent-drain", status: "failed", started_at: ago(1), ended_at: ago(1) },
      { id: "run-0002", job: "hub-sync", status: "succeeded", started_at: ago(4), ended_at: ago(4) }];
    const { context, page, errors } = await visit(world, { seedAdmin: true });
    await page.goto(`${APEX}/admin/${HEALTH_PAGE}`);
    if (HEALTH_PAGE === "health.html") {
      await step("Health: a job that failed after the morning report turns the board red and is named", async () => {
        await page.waitForFunction(() => /needs attention/.test(document.getElementById("verdict").textContent));
        has(await page.textContent("#findings"), "intent-drain failed since the morning report", "the findings");
      });
      await step("Health: that job's row says failed, and the other still says ok", async () => {
        const rows = await page.$$eval("#jobs tbody tr", (trs) => trs.map((tr) => [...tr.cells].slice(0, 2).map((c) => c.textContent.trim())));
        eq(rows, [["hub-sync", "ok"], ["intent-drain", "failed"]], "the job table");
      });
      clean(world, errors, "the Health board");
    } else {
      /* Plan 072: the same failure on System, which replaced Health. A pill's
         icon is a ligature, so the result is read from its last text node. */
      await step("System: a job that failed after the morning report gets its banner and is named in the report's findings", async () => {
        await page.waitForSelector('.banner.err[data-job="intent-drain"]');
        const found = await page.$$eval(".find .item-main", (els) => els.map((e) => e.textContent).join(" | "));
        has(found, "intent-drain failed after the morning report", "the findings");
        const note = await page.$eval('#page tbody tr[data-job="intent-drain"] td:last-child small', (e) => e.textContent.trim());
        eq(note, "Since the morning report", "the Result note");
      });
      await step("System: the drain, which the handler refuses, gets no Re-run now and says why", async () => {
        eq(await page.locator('[data-act="rerun"][data-job="intent-drain"]').count(), 0, "Re-run now buttons for the drain");
        has(await page.textContent('.banner.err[data-job="intent-drain"]'),
          "This job starts on its own within a minute of any button being pressed, so it has no Re-run here.", "the banner");
      });
      await step("System: that job's row says Failed, and the other still says OK", async () => {
        const rows = await page.$$eval("#page tbody tr", (trs) => trs.map((tr) =>
          [tr.dataset.job, tr.cells[5].querySelector(".st").lastChild.textContent.trim()]));
        eq(rows.sort(), [["hub-sync", "OK"], ["intent-drain", "Failed"]], "the job table, by name");
      });
      clean(world, errors, "System");
    }
    await context.close();
  }
  {
    const world = newWorld();
    world.rows.campaigns = [
      { id: 3101, name: "ZZ Walk warm", status: "ACTIVE", sent: 0, opened: 0, replied: 0, bounced: 0, synced_at: ago(1) },
      { id: 3102, name: "ZZ Walk cold", status: "PAUSED", sent: 0, opened: 0, replied: 0, bounced: 0, synced_at: ago(1) }];
    world.rows.nx_campaigns = [{ id: 1, name: "ZZ Walk campaign", opportunity_id: "opp-1", active: true }];
    world.rows.nx_campaign_versions = [{ id: 11, campaign_id: 1, version: "current", smartlead_campaign_id: 3101, will_approved_at: null, chris_approved_at: null }];
    world.rows.opportunities = [{ id: "opp-1", title: "ZZ Walk opportunity", active: true }];
    world.rows.engine_intents = [
      { id: 902, type: "link-campaign-version", payload_json: { campaign_id: 1, version: "former", smartlead_campaign_id: 3102 }, status: "pending", result_note: null },
      { id: 901, type: "approve-template", payload_json: { version_id: 11 }, status: "failed", result_note: "the template has no opt-out line" }];
    const { context, page, errors } = await visit(world, { seedAdmin: true });
    await page.goto(`${APEX}/admin/${MARKETING ? MARKETING_TABS["campaigns.html"] : "campaigns.html"}`);
    const pick = (v) => `select[data-camp="1"][data-version="${v}"]`;
    await step("Campaigns: a refused approval shows the engine's reason, and Approve is still offered", async () => {
      await page.waitForSelector("text=ZZ Walk campaign");
      has(await page.textContent("#admin"), "Approval failed: the template has no opt-out line", "the board");
      eq(await page.locator(MARKETING ? '[data-act="approve"]' : 'button[onclick^="approve("]').count(), 1, "Approve buttons");
    });
    await step("Campaigns: a queued link says so, and its dropdown is not live", async () => {
      has(await page.textContent("#admin"), "Link queued", "the board");
      eq(await page.isDisabled(pick("former")), true, "the queued dropdown is disabled");
      eq(await page.isDisabled(pick("enquired")), false, "an untouched dropdown is disabled");
    });
    await step("Campaigns: changing a link asks first, and No writes nothing and puts the dropdown back", async () => {
      world.dialog = "dismiss";
      await page.selectOption(pick("enquired"), "3102");
      if (MARKETING) {
        /* The question opens in place under the version; Cancel puts the dropdown back. */
        await page.waitForSelector('.inline-choice [data-act="answer"]');
        has(await page.textContent(".inline-choice"), "ZZ Walk cold", "the question asked");
        await page.click('.inline-choice [data-act="closeAsk"]');
      } else {
        has((world.dialogs || []).join(" "), "ZZ Walk cold", "the question asked");
      }
      await page.waitForFunction((sel) => document.querySelector(sel).value === "", pick("enquired"));
      eq(world.writes, [], "writes");
    });
    await step("Campaigns: Yes raises one intent for that version", async () => {
      world.dialog = "accept";
      await page.selectOption(pick("enquired"), "3102");
      if (MARKETING) await page.click('.inline-choice [data-act="answer"]');
      await until(() => world.writes.length === 1, "one write");
      const row = oneRow(world.writes[0]);
      eq([world.writes[0].table, row.type, row.payload_json.campaign_id, row.payload_json.version, Number(row.payload_json.smartlead_campaign_id)],
        ["engine_intents", "link-campaign-version", 1, "enquired", 3102], "the intent");
    });
    clean(world, errors, "the Campaigns board");
    await context.close();
  }
  {
    const world = newWorld();
    world.rows.engine_lead_queue = [{
      id: 502, company: "zz-walk-blocked", display_name: "ZZ Walk Blocked Ltd", category: "provider", matched_json: [], reasoning: "walk",
      judge_reason: "walk", website: "https://example.com", quality: "C", judged: true, judge_confidence: 0.9,
      proposed_at: ago(72), decided_at: ago(48), decided_by: ADMIN_EMAIL, decision_note: "walk", status: "blocked",
      prospect_type: "provider", recommended_campaign_id: null, campaign_id: null, source: "walk", list_overlap: null }];
    world.rows.engine_intents = [{ id: 950, type: "unblock-lead", payload_json: { queue_row: 502 }, status: "failed", result_note: "the row has moved" }];
    const { context, page, errors } = await visit(world, { seedAdmin: true });
    await page.goto(`${APEX}/admin/${PROSPECTS_PAGE}`);
    await step("Leads: an unblock the engine refused says why, beside the button", async () => {
      await page.waitForSelector("#admin", { state: "visible" });
      if (MARKETING) {
        /* The Declined archive below the list (the Rejected tab until plan 077). */
        await page.click("#declined summary");
        await page.waitForSelector("text=ZZ Walk Blocked Ltd");
        has(await page.textContent("#declined"), "The engine could not restore it: the row has moved", "the archive row");
        eq(await page.locator('#act-502 [data-act="unblock"]').count(), 1, "Restore buttons");
      } else {
        await page.click('[data-tab="rejected"]');
        await page.waitForSelector("text=ZZ Walk Blocked Ltd");
        has(await page.textContent("#act-502"), "Engine could not action this: the row has moved", "the card");
        eq(await page.locator('#act-502 button[onclick^="unblock("]').count(), 1, "Unblock buttons");
      }
    });
    clean(world, errors, "the Leads board");
    await context.close();
  }
  {
    const world = newWorld({ factors: [] });
    const { context, page, errors } = await visit(world);
    await page.goto(`${APEX}/admin/${DOOR_PAGE}`);
    await step("Second factor: backing out of the set-up returns to the sign-in card, and no table is read", async () => {
      await page.fill("#email", ADMIN_EMAIL); await page.fill("#pw", PASSWORD);
      await page.click("#login button[type=submit]");
      await page.waitForSelector("#nxMfaCancel");
      has(await page.textContent("#nxMfa"), "Set up your second factor", "the panel");
      eq((await page.textContent("#nxMfaCancel")).trim(), "Cancel", "the way out");
      await page.click("#nxMfaCancel");
      await page.waitForSelector("#login form", { state: "visible" });
      eq(await page.isVisible("#admin"), false, "the board is showing");
      eq(world.reads.length, 0, "table reads");
    });
    clean(world, errors, "the second-factor set-up");
    await context.close();
  }
}

// ================================================================ the Inbox and System (plan 072)
/* Plan 072 (D7): the Dashboard and Tasks moved to the Inbox, Health to System.
   Each old address is a pointer that moves to its new page at once and reads
   nothing, so a bookmark still works and no old button is left live. */
async function walkMovedPages() {
  area = "The moved admin pages (plans 072, 073 and 077)";
  /* Once a section is built, its old pages must point at it, and a pointer
     must point at a built page: a sync that carried half of plan 072 fails
     here rather than walking past it. */
  await step("the moved pages and the built sections agree", async () => {
    const wrong = [];
    const there = (f) => existsSync(join(ADMIN_DIR, f));
    if (built("inbox.html") || adminPages().some((f) => movedTo(f) === "inbox.html")) {
      for (const f of ["dashboard.html", "tasks.html"]) if (there(f) && movedTo(f) !== "inbox.html") wrong.push(`${f} does not point at inbox.html`);
    }
    if (built("system.html") && there("health.html") && movedTo("health.html") !== "system.html") wrong.push("health.html does not point at system.html");
    if (built("marketing.html")) {
      for (const [f, tab] of Object.entries(MARKETING_TABS)) if (there(f) && movedTo(f) !== tab) wrong.push(`${f} does not point at ${tab}`);
    }
    for (const f of adminPages()) if (movedTo(f) && !built(movedTo(f))) wrong.push(`${f} points at ${movedTo(f)}, which is not built`);
    if (built("system.html") && !REVIEWED) wrong.push("System is built but the review's checks would not run");
    if (wrong.length) throw new Error(wrong.join("; "));
  });
  const moved = adminPages().filter((f) => movedTo(f));
  if (!moved.length) {
    notes.push("No admin page in this copy has moved yet, so the moved-page checks were not run. " +
      "They arrive with the admin sync; WALK_ADMIN_DIR=<engine>/app walks them now.");
    return;
  }
  for (const file of moved) {
    const target = movedTo(file);
    const world = newWorld();
    const { context, page, errors } = await visit(world);
    await step(`${file} moves to ${target} and reads nothing`, async () => {
      const text = adminText(file);
      if (/<script/i.test(text)) throw new Error(`${file} carries a script`);
      if (/\son\w+\s*=/i.test(text)) throw new Error(`${file} carries an event handler`);
      if (/javascript:/i.test(text)) throw new Error(`${file} carries a javascript: address`);
      const refresh = (text.match(/<meta http-equiv="refresh" content="([^"]*)"/i) || [])[1];
      eq(refresh, `0; url=${target}`, "the refresh");
      if (!built(target)) throw new Error(`${file} moves to ${target}, which is not built`);
      const lands = [`/admin/${pageOf(target)}`, `/admin/${pageOf(target).replace(/\.html$/, "")}`];
      await page.goto(`${APEX}/admin/${file}`);
      await page.waitForURL((u) => lands.includes(new URL(u).pathname));
      eq(new URL(page.url()).search, target.includes("?") ? "?" + target.split("?")[1] : "", "the tab it names");
      await page.waitForSelector("#login", { state: "visible" });
      eq(world.reads.length, 0, "table reads");
      eq(world.writes, [], "writes");
    });
    clean(world, errors, `${file}, moved`);
    await context.close();
  }
}

/* The Consultancy agreements page (plan 086): it sits in the rail directly
   under Pipelines (the rail's source says so, and the rail has grown since:
   Projects came in second on 10 November 2026, plan 091, so the walk checks
   the place and not a count), it makes, revokes and reissues links through
   the worker, asking in place, never in a pop-up, and writes to no table. Before the admin sync carries it, the old
   page stands and the checks wait. */
async function walkConsultancy() {
  area = "The Consultancy agreements page (plan 086)";
  if (!/href="crm\.css/.test(adminText("consultancy.html"))) {
    notes.push("The Consultancy agreements page in this copy is still on the old design, so its checks were not run. " +
      "They arrive with the admin sync; WALK_ADMIN_DIR=<engine>/app walks them now.");
    return;
  }
  const link = (id, over) => Object.assign({ id, company_slug: `zz-walk-${id}`, client_name: `ZZ Walk ${id} Ltd`, client_address: "1 Walk Street", service: "sales and marketing consultancy",
    fee_amount: 5000, currency: "GBP", signer_name: "Sam Walker", signer_email: "sam@example.com", created_by: ADMIN_EMAIL, created_at: "2026-11-01T09:00:00Z",
    expires_at: "2099-12-01T09:00:00Z", is_test: false }, over);
  const world = newWorld({ rows: { consultancy_links: [
    link(1), link(2, { opened_at: "2026-11-02T09:00:00Z" }),
    link(3, { signed_at: "2026-11-02T10:00:00Z", signed_name: "Sam Walker", signed_position: "Director", invoice_email: "ap@example.com" }),
    link(4, { signed_at: "2026-11-02T10:00:00Z", invoiced_at: "2026-11-02T10:05:00Z", xero_invoice_number: "INV-9", xero_due_date: "2026-11-16" }),
    link(5, { signed_at: "2026-11-02T10:00:00Z", invoiced_at: "2026-11-02T10:05:00Z", paid_at: "2026-11-03T08:00:00Z", xero_invoice_number: "INV-8" }),
    link(6, { revoked_at: "2026-11-02T11:00:00Z" }),
    link(7, { is_test: true }),
  ] } });
  const made = { ok: true, url: "https://nexpoint.co.uk/sign/#walk-link", expires_at: "2099-12-03T12:00:00Z" };
  world.api["POST /consultancy/links"] = () => [200, made];
  world.api["POST /consultancy/links/reissue"] = () => [200, made];
  world.api["POST /consultancy/links/revoke"] = () => [200, { ok: true }];
  const { context, page, errors } = await visit(world, { seedAdmin: true });
  await page.goto(`${APEX}/admin/consultancy.html?slug=zz-walk-new&client=ZZ%20Walk%20New%20Ltd`);
  await page.waitForSelector("#link-1");
  await step("the rail lights Consultancy, directly under Pipelines, and a page opened directly has no Back", async () => {
    eq(await page.getAttribute('.rail a[aria-current="page"]', "href"), "consultancy.html", "the current section");
    const rail = await page.$$eval(".rail > .nav a", (els) => els.map((a) => a.getAttribute("href")));
    eq(rail.filter((h) => h === "consultancy.html").length, 1, "Consultancy's items in the rail");
    eq(rail[rail.indexOf("consultancy.html") - 1], "pipelines.html", "the item above Consultancy");
    eq(await page.isVisible("#back"), false, "Back");
  });
  await step("each state shows its word, paid and revoked folded away", async () => {
    for (const [id, word] of [[1, "Sent"], [2, "Opened"], [3, "Signed"], [4, "Invoiced"]]) has(await page.textContent(`#links #link-${id} .st`), word, `link ${id}`);
    eq(await page.isVisible("#links #link-5"), false, "the paid link in the working list");
    has(await page.textContent("#finished-n"), "Finished (2)", "the archive");
    await page.click("#finished-n");
    has(await page.textContent("#finished-body #link-5 .st"), "Paid", "the paid link");
    has(await page.textContent("#finished-body #link-6 .st"), "Revoked", "the revoked link");
  });
  await step("Show test links shows them", async () => {
    eq(await page.isVisible("#link-7"), false, "before");
    await page.check("#show-test");
    await page.waitForSelector("#links #link-7");
    await page.uncheck("#show-test");
  });
  await step("the company card's address fills in the form, and Create agreement link posts it", async () => {
    eq(await page.inputValue("#f-slug"), "zz-walk-new", "the folder");
    eq(await page.inputValue("#f-client"), "ZZ Walk New Ltd", "the client");
    await page.fill("#f-address", "2 Walk Street"); await page.fill("#f-signer", "Sam Walker"); await page.fill("#f-email", "sam@example.com");
    await page.click("#f-submit");
    await until(() => apiCalls(world, "POST /consultancy/links").length === 1, "the create");
    await page.waitForSelector("#given:not([hidden])");
    const b = apiCalls(world, "POST /consultancy/links")[0].body;
    eq([b.company_slug, b.client_name, b.fee_amount, b.currency], ["zz-walk-new", "ZZ Walk New Ltd", 5000, "GBP"], "the posted form");
    has(await page.inputValue("#given-url"), "#walk-link", "the link, shown once");
  });
  await step("Revoke link asks in place, Cancel sends nothing, and the answer posts the id", async () => {
    await page.click('#link-1 [data-act="askRevoke"]');
    has(await page.textContent("#link-1 .inline-choice"), "Revoke this link?", "the question");
    await page.click('#link-1 [data-act="closeAsk"]');
    eq(apiCalls(world, "POST /consultancy/links/revoke").length, 0, "revokes after Cancel");
    await page.click('#link-1 [data-act="askRevoke"]');
    await page.click('#link-1 [data-act="revoke"]');
    await until(() => apiCalls(world, "POST /consultancy/links/revoke").length === 1, "the revoke");
    eq(apiCalls(world, "POST /consultancy/links/revoke")[0].body, { id: 1 }, "what it posts");
  });
  await step("Reissue link fills the form, asks in place, and posts the id", async () => {
    await page.click('#link-2 [data-act="startReissue"]');
    has(await page.textContent("#make-title"), "Reissue the link for ZZ Walk 2 Ltd", "the form's title");
    eq(await page.inputValue("#f-slug"), "zz-walk-2", "the row's folder");
    await page.click("#f-submit");
    has(await page.textContent("#make-ask"), "The old link stops working at once", "the question");
    eq(apiCalls(world, "POST /consultancy/links/reissue").length, 0, "reissues before the answer");
    await page.click('[data-act="sendReissue"]');
    await until(() => apiCalls(world, "POST /consultancy/links/reissue").length === 1, "the reissue");
    eq(apiCalls(world, "POST /consultancy/links/reissue")[0].body.id, 2, "the id posted");
    await page.waitForFunction(() => document.getElementById("given-title").textContent === "Link reissued");
  });
  await step("no pop-up asked anything and no table was written", async () => {
    eq(world.dialogs || [], [], "dialogs");
    eq(world.writes, [], "writes");
  });
  clean(world, errors, "the Consultancy agreements page");
  await context.close();
  /* The three ways in, each with its Back, all saying agreement link. */
  const links = newWorld({ rows: { consultancy_links: [link(1)] } });
  const way = await visit(links, { seedAdmin: true });
  await way.page.goto(`${APEX}/admin/pipelines.html?tab=consultancy`);
  await step("Pipelines' Consultancy tab says Make an agreement link, and Back returns there", async () => {
    await way.page.click('a[href="consultancy.html"]:has-text("Make an agreement link")');
    await way.page.waitForSelector("#link-1");
    has(await way.page.textContent("#back"), "Back to Pipelines", "Back");
    eq(await way.page.getAttribute("#back", "href"), "pipelines.html?tab=consultancy", "where it goes");
  });
  await way.page.goto(`${APEX}/admin/money.html?tab=fees`);
  await step("Money's Consultancy fees links to the page, and Back returns there", async () => {
    await way.page.click('a[href="consultancy.html"]:has-text("Open consultancy agreements")');
    await way.page.waitForSelector("#link-1");
    has(await way.page.textContent("#back"), "Back to Money", "Back");
  });
  clean(links, way.errors, "the ways in to the Consultancy agreements page");
  await way.context.close();
}

/* System: the failed run first with Re-run now, which raises one rerun-job
   intent; each job's schedule line from the morning report. The Inbox: Add
   task raises one add-task intent. A page still drawing the shell's "Not
   built yet" panel waits for the admin sync that builds it. */
async function walkInboxAndSystem() {
  area = "The Inbox and System (plan 072)";
  const later = [];
  if (!built("system.html")) later.push("System");
  else {
    const world = newWorld({ rows: systemRows() });
    const { context, page, errors } = await visit(world, { seedAdmin: true });
    await page.goto(`${APEX}/admin/system.html`);
    await step("System: the failed run comes first, with its failing step and Re-run now", async () => {
      await page.waitForSelector('.banner.err[data-job="hub-sync"]');
      has(await page.textContent('.banner.err[data-job="hub-sync"]'), "smartlead-pull", "the banner");
      eq(await page.locator('.banner.err[data-job="hub-sync"] [data-act="rerun"][data-job="hub-sync"]').count(), 1, "Re-run now buttons");
      eq(await page.evaluate(() => {
        const banner = document.querySelector('.banner.err[data-job="hub-sync"]'), panel = document.querySelector("#page .panel");
        return !!(banner && panel && (banner.compareDocumentPosition(panel) & Node.DOCUMENT_POSITION_FOLLOWING));
      }), true, "the banner comes before the first panel");
    });
    await step("System: each job's row says when it runs, from the morning report", async () => {
      const runs = await page.$$eval("#page tbody tr", (trs) => trs.map((tr) => [tr.dataset.job, tr.cells[2].textContent.trim()]));
      eq(runs.sort(), [["hourly-sync", "Every 2 hours"], ["hub-sync", "Every 2 hours at :20"], ["intent-drain", "On demand"]], "the Runs column");
    });
    await step("System: Re-run now raises one rerun-job intent for that job and touches no other table", async () => {
      eq(world.writes, [], "writes before the click");
      await page.click('[data-act="rerun"][data-job="hub-sync"]');
      await until(() => world.writes.length >= 1, "one write");
      await settled(page);
      eq(world.writes.length, 1, "writes");
      const w = world.writes[0], row = oneRow(w);
      eq([w.method, w.table, row.type, sortedKeys(row.payload_json), row.requested_by],
        ["POST", "engine_intents", "rerun-job", { job: "hub-sync" }, ADMIN_EMAIL], "the intent");
    });
    clean(world, errors, "System");
    await context.close();
  }
  if (!built("inbox.html")) later.push("the Inbox");
  else {
    const world = newWorld({ rows: inboxRows() });
    const { context, page, errors } = await visit(world, { seedAdmin: true });
    await page.goto(`${APEX}/admin/inbox.html`);
    await step("Inbox: a card set aside with Not now shows under Set aside, with Put back", async () => {
      const aside = page.locator("details.archive", { hasText: "Set aside" });
      await aside.waitFor({ state: "attached" });
      has(await aside.locator("summary").textContent(), "Set aside (1)", "the archive's summary");
      has(await aside.textContent(), "Waiting for them to confirm", "the reason");
      eq(await aside.locator('[data-act="putBack"][data-key="registration:00000000-0000-4000-8000-0000000000c9"]').count(),
        1, "Put back on that card");
    });
    await step("Inbox: They wrote last lists the company whose newest email came in", async () => {
      const panel = page.locator("section.panel", { hasText: "They wrote last" });
      await panel.waitFor();
      has(await panel.textContent(), "ZZ Walk Test Ltd", "the panel");
      has(await panel.textContent(), "Re: pricing for the walk", "the panel");
    });
    await step("Inbox: Add task with a title raises one add-task intent and touches no other table", async () => {
      await page.waitForSelector('[data-act="taskOpen"]');
      eq(world.writes, [], "writes before the click");
      await page.click('[data-act="taskOpen"]');
      await page.fill("#tk-title", "Ring the walk about its pricing");
      await page.click('[data-act="taskAdd"]');
      await until(() => world.writes.length >= 1, "one write");
      await settled(page);
      eq(world.writes.length, 1, "writes");
      const w = world.writes[0], row = oneRow(w);
      eq([w.method, w.table, row.type, sortedKeys(row.payload_json), row.requested_by],
        ["POST", "engine_intents", "add-task", { company_id: null, due_on: null, title: "Ring the walk about its pricing" }, ADMIN_EMAIL],
        "the intent");
    });
    clean(world, errors, "the Inbox");
    await context.close();
  }
  if (built("inbox.html") && ASKS_CLINIC) {
    const world = newWorld({ rows: inboxRows() });
    const { context, page, errors } = await visit(world, { seedAdmin: true });
    await page.goto(`${APEX}/admin/inbox.html`);
    /* The system never opens a strike, and a person is offered one only once somebody has been in touch (plan 113). */
    await step("Inbox: an order a clinic told us of opens to a message for the lab, and no strike until we have been in touch", async () => {
      const buttons = async (key) => {
        await page.click(`[data-act="toggleRow"][data-key="${key}"]`);
        const panel = page.locator(`.qitem.open:has([data-key="${key}"]) + .inplace`);
        await panel.waitFor();
        return panel.locator("button").evaluateAll((bs) => bs.map((b) => {
          const c = b.cloneNode(true);
          c.querySelectorAll(".ms, .material-symbols-outlined").forEach((n) => n.remove());
          return c.textContent.trim();
        }));
      };
      has(await page.locator('.qitem:has([data-key="undeclared_order:1:0"])').textContent(), "ZZ Walk Clinic says it ordered from ZZ Walk Test Ltd.", "the first card");
      eq(await buttons("undeclared_order:1:0"), ["Copy a message to the lab", "We have been in touch", "Let it go"], "the first card's buttons");
      return eq((await buttons("undeclared_order:2:1")).includes("Open a strike"), true, "a strike offered on the card after we have been in touch");
    });
    clean(world, errors, "the Inbox, an order a clinic told us of");
    await context.close();
  } else if (built("inbox.html")) {
    notes.push("The Inbox in this copy predates plan 113, so its check of an order a clinic told us of was not run. " +
      "It arrives with the admin sync; WALK_ADMIN_DIR=<engine>/app walks it now.");
  }
  if (built("inbox.html")) {
    const world = newWorld({ rows: inboxRows() });
    const { context, page, errors } = await visit(world, { seedAdmin: true });
    await page.goto(`${APEX}/admin/inbox.html`);
    await step("Inbox: Add task with a company picked from the list and a due date sends both", async () => {
      await page.waitForSelector('[data-act="taskOpen"]');
      await page.click('[data-act="taskOpen"]');
      await page.fill("#tk-title", "Send ZZ Walk the price list");
      /* Picking from the datalist puts the option's value in the box, as typing it does. */
      const name = await page.$eval("#tk-co-list option", (o) => o.value);
      eq(name, "ZZ Walk Test Ltd", "the first company offered");
      await page.fill("#tk-co", name);
      await page.fill("#tk-due", "2026-11-02");
      await page.click('[data-act="taskAdd"]');
      await until(() => world.writes.length >= 1, "one write");
      await settled(page);
      eq(world.writes.length, 1, "writes");
      const w = world.writes[0], row = oneRow(w);
      eq([w.table, row.type, sortedKeys(row.payload_json)],
        ["engine_intents", "add-task", { company_id: 1, due_on: "2026-11-02", title: "Send ZZ Walk the price list" }], "the intent");
    });
    clean(world, errors, "the Inbox, a task with a company and a date");
    await context.close();
  }
  const named = later.join(" and ");
  if (later.length) notes.push(`${named[0].toUpperCase() + named.slice(1)} in this copy ${later.length > 1 ? "are" : "is"} not built yet, so ${later.length > 1 ? "their" : "its"} checks were not run. ` +
    "They arrive with the admin sync; WALK_ADMIN_DIR=<engine>/app walks them now.");
}

// ================================================================ the people (plan 052, wave 3)
const INVITE_TOKEN = "a".repeat(64);
/* Plan 079, Phases 3 and 4: with crm_settings.direct_writes on, a note and a
   prospect's changes save at once through a function, with no intent; with it
   off, the page takes the intent route it always has. */
async function walkSavesFirst() {
  area = "A note and a prospect saved at once (plan 079)";
  const saveJs = join(ADMIN_DIR, "save.js");
  if (!existsSync(saveJs) || !/crm_add_prospect_note/.test(readFileSync(saveJs, "utf8"))) {
    notes.push("The saves-first checks were skipped: this admin copy is from before plan 079's Phases 3 and 4 (set WALK_ADMIN_DIR to the engine's app/)");
    return;
  }
  const switched = (world, value) => {
    world.rows.crm_settings = [{ key: "imported_at", value: "2026-10-23", set_by: "walk" }, { key: "direct_writes", value, set_by: "walk" }];
  };
  const company = async (value, seed, go) => {
    const world = newWorld();
    switched(world, value);
    world.rows.crm_companies = [{ id: 1, name: "ZZ Walk Test Ltd", slug: "zz-walk-test", area: "leads", website: null, source: "folder", archived_at: null }];
    world.rows.crm_company_folders = [{ id: 1, company_id: 1, area: "leads", slug: "zz-walk-test", is_primary: true, gone_at: null }];
    if (seed) seed(world);
    const { context, page, errors } = await visit(world, { seedAdmin: true });
    await page.goto(`${APEX}/admin/company.html?id=1`);
    await page.waitForSelector("#admin", { state: "visible" });
    await go(page, world);
    clean(world, errors, "the company page");
    await context.close();
  };
  const addNote = async (page) => {
    await page.waitForSelector("#cp-note");
    await page.fill("#cp-note", "Rang ZZ Walk about pricing");
    await page.click('[data-act="noteAdd"]');
  };
  const rpcs = (world, name) => world.reads.filter((r) => r.table === "rpc:" + name);
  const saidSaved = (page) => page.waitForFunction(() => (document.getElementById("toast") || {}).textContent === "Saved");
  await company("on", null, async (page, world) => {
    await step("switched on, a note saves at once with no intent", async () => {
      await addNote(page);
      await until(() => rpcs(world, "crm_add_note").length > 0, "the note's call");
      eq(rpcs(world, "crm_add_note")[0].body, { p: { company_id: 1, body: "Rang ZZ Walk about pricing" } }, "what it sent");
      eq(world.writes, [], "writes");
      await saidSaved(page);
    });
  });
  await company("off", null, async (page, world) => {
    await step("switched off, a note raises one add-note as it always has", async () => {
      await addNote(page);
      await until(() => world.writes.length > 0, "the intent write");
      eq(oneRow(world.writes[0]).type, "add-note", "the intent");
      eq(rpcs(world, "crm_add_note").length, 0, "calls");
    });
  });
  const waiting = { id: 7, company_id: 1, body: "Rang ZZ Walk about pricing", by: ADMIN_EMAIL, at: ago(1), file_error: null };
  await company("on", (w) => { w.rows.crm_new_notes = [waiting]; }, async (page) => {
    await step("a note not filed yet is on the timeline, and says so", async () => {
      await page.waitForSelector(".ev-body");
      has(await page.innerText("#page"), "Rang ZZ Walk about pricing", "the note");
      has(await page.innerText("#page"), "Filing to the folder.", "what it says");
    });
  });
  await company("on", (w) => { w.rows.crm_new_notes = [{ ...waiting, file_error: "could not commit" }]; }, async (page, world) => {
    await step("a note that could not be filed offers Try again", async () => {
      await page.waitForSelector(".ev-body");
      has(await page.innerText("#page"), "Could not file it: could not commit", "what it says");
      await page.click('[data-act="retryNote"][data-note="7"]');
      await until(() => rpcs(world, "crm_retry_note").length > 0, "the retry's call");
      eq(rpcs(world, "crm_retry_note")[0].body, { p: { note_id: 7 } }, "what it sent");
      eq(world.writes, [], "writes");
    });
  });
  const prospects = async (name, act, fn, check_) => {
    const world = newWorld();
    switched(world, "on");
    world.rows.engine_lead_queue = [{ id: 601, company: "zz-walk-601", display_name: "ZZ Walk 601 Ltd", category: "Cold", matched_json: [], reasoning: "walk",
      judge_reason: "walk", website: "https://example.com", quality: null, judged: true, judge_confidence: "medium", proposed_at: ago(24), decided_at: null,
      decided_by: null, decision_note: null, status: "pending", prospect_type: "Cold", recommended_campaign_id: null, campaign_id: null, source: "finder",
      list_overlap: null, sector: null, company_type: null }];
    world.rows.prospect_options = [{ field: "sector", value: "Insoles", position: 10, active: true }];
    world.rows.prospect_notes = [];
    const { context, page, errors } = await visit(world, { seedAdmin: true });
    await page.goto(`${APEX}/admin/${PROSPECTS_PAGE}`);
    await page.waitForSelector("#admin", { state: "visible" });
    await page.waitForSelector("#plist tbody tr");
    await step(name, async () => {
      await page.click('[data-act="openRow"][data-id="601"]');
      await act(page);
      await until(() => rpcs(world, fn).length > 0, "the function's call");
      check_(rpcs(world, fn)[0].body.p);
      eq(world.writes, [], "writes");
      await saidSaved(page);
    });
    clean(world, errors, "the Prospects page");
    await context.close();
  };
  await prospects("switched on, a Save on Prospects goes straight to the record", async (page) => {
    await page.click('#plist [data-act="toggleMany"][data-id="601"][data-f="sectors"][data-v="Insoles"]');
    await page.click("#save-601");
  }, "crm_edit_prospect", (p) => eq([p.queue_row, p.fields], [601, { sectors: ["Insoles"] }], "what it sent"));
  await prospects("switched on, a note on Prospects goes straight to the record", async (page) => {
    await page.locator("#plist summary", { hasText: "Notes (" }).click();
    await page.fill("#note-601", "Met at the fair.");
    await page.click('[data-act="addNote"][data-id="601"]');
  }, "crm_add_prospect_note", (p) => eq([p.company, p.body], ["zz-walk-601", "Met at the fair."], "what it sent"));
}

async function walkPeople() {
  area = "The account page: You and Users (plan 052, wave 3)";
  {
    /* The person who handles accounts (16 December 2026): the colleague is
       ticked; the reader's own row carries no `handles_accounts` at all, as a
       worker from before the change answers, and reads as unticked. */
    const COLLEAGUE = { user_id: "00000000-0000-4000-8000-0000000000c1", name: "Cal League", email: "cal@example.com",
      role: "member", confirmed: true, joined_at: "2026-10-08T09:00:00Z", you: false, handles_accounts: true };
    const world = newWorld({
      user: USER,
      summary: Object.assign({}, EMPTY_SUMMARY, { org: { id: 41, name: USER.company, role: "owner" } }),
      users: [{ user_id: USER.id, name: USER.name, email: USER.email, role: "owner", confirmed: true,
        joined_at: "2026-10-01T09:00:00Z", you: true }, COLLEAGUE],
      invites: [{ id: 3, email: "pending@example.com", created_at: "2026-10-08T09:00:00Z", expires_at: "2026-10-15T09:00:00Z",
        handles_accounts: true }],
    });
    world.api["POST /account/profile"] = (w, req) => {
      w.profile = Object.assign({ email: USER.email, role: "owner", pending_email: null }, req.body);
      return [200, { ok: true, profile: w.profile }];
    };
    world.api["POST /account/email"] = (w, req) => (req.body.current_password === PASSWORD
      ? [200, { ok: true, pending_email: req.body.new_email }] : [400, { error: "current_password_wrong" }]);
    world.api["POST /account/invites"] = (w, req) => {
      const invite = { id: w.invites.length + 4, email: req.body.email, created_at: "2026-10-08T10:00:00Z",
        expires_at: "2026-10-15T10:00:00Z", handles_accounts: req.body.handles_accounts === true };
      w.invites = w.invites.concat([invite]);
      return [200, { ok: true, invite }];
    };
    const saveAccounts = (w, req) => {
      w.users = w.users.map((u) => (u.user_id === req.body.user_id
        ? Object.assign({}, u, { handles_accounts: req.body.handles_accounts }) : u));
      return [200, { ok: true, user_id: req.body.user_id, handles_accounts: req.body.handles_accounts }];
    };
    world.api["POST /account/users/accounts"] = saveAccounts;
    world.api["POST /account/invites/withdraw"] = (w, req) => {
      w.invites = w.invites.filter((i) => i.id !== req.body.id);
      return [200, { ok: true }];
    };
    world.api["POST /account/users/remove"] = (w, req) => {
      w.users = w.users.filter((u) => u.user_id !== req.body.user_id);
      return [200, { ok: true }];
    };
    const { context, page, errors } = await visit(world);
    await page.goto(`${APEX}/hub/account/settings/`);
    await step("You shows the user's own details, on the settings page", async () => {
      await page.waitForSelector("#you:not([hidden])");
      const t = await page.textContent("#you");
      has(t, USER.name, "the You section");
      return has(t, USER.email, "the You section");
    });
    await step("Users lists everyone on the account, marks the reader, and offers Remove on the colleague only", async () => {
      await page.waitForSelector("#users:not([hidden])");
      const t = await page.textContent("#users");
      has(t, "Cal League", "the Users section");
      has(t, "pending@example.com", "the waiting invitation");
      eq(await page.locator('#users [data-act="user-remove"]').count(), 1, "Remove buttons");
      return eq(await page.getAttribute('#users [data-act="user-remove"]', "data-user"), COLLEAGUE.user_id, "whom Remove removes");
    });
    const accountsBox = (id) => page.locator(`#userList input[type="checkbox"][data-accounts-for="${id}"]`);
    await step("each person has a Handles accounts tick box that shows what the worker said, and a missing answer is unticked", async () => {
      eq(await page.locator('#userList input[type="checkbox"]').count(), 2, "tick boxes in the list");
      eq(await accountsBox(COLLEAGUE.user_id).isChecked(), true, "the colleague's box");
      eq(await accountsBox(USER.id).isChecked(), false, "the reader's own box");
      const labels = await page.$$eval("#userList label", (els) => els.map((l) => [l.textContent.trim(),
        !!(l.control && l.control.type === "checkbox")]));
      eq(labels, [["Handles accounts", true], ["Handles accounts", true]], "each box's own label");
      return has(await page.textContent("#users > .hint"), "copied on every invoice email", "what the tick means");
    });
    await step("a waiting invitation that was ticked says Handles accounts as plain words, with no control", async () => {
      const row = page.locator("#users .acct-row", { hasText: "pending@example.com" });
      has(await row.textContent(), "Handles accounts", "the waiting invitation");
      return eq(await row.locator("input").count(), 0, "controls on a waiting invitation");
    });
    await step("the invite form has a tick box, This person handles accounts, unticked, with a hint under it", async () => {
      const box = page.locator('#inviteForm input[type="checkbox"]#inviteAccounts');
      eq(await box.count(), 1, "the tick box");
      eq(await box.isChecked(), false, "ticked to begin with");
      eq((await page.textContent('#inviteForm label[for="inviteAccounts"]')).trim(), "This person handles accounts", "its label");
      eq((await page.textContent("#inviteAccountsHint")).trim(), "They sign in like anyone else, and are copied on every invoice email.", "its hint");
      eq(await box.getAttribute("aria-describedby"), "inviteAccountsHint", "the hint is the box's description");
      // the keyboard reaches the address, then the tick box, then the button
      const order = await page.$$eval("#inviteForm input, #inviteForm button", (els) => els.map((e) => e.id));
      return eq(order, ["inviteEmail", "inviteAccounts", "inviteSend"], "the form's order");
    });
    await step("unticking a person saves at once through the new route, and says so", async () => {
      await accountsBox(COLLEAGUE.user_id).uncheck();
      await page.waitForFunction(() => /Saved\./.test(document.getElementById("usersMsg").textContent));
      eq(apiCalls(world, "POST /account/users/accounts").pop().body, { user_id: COLLEAGUE.user_id, handles_accounts: false }, "the body");
      eq(await accountsBox(COLLEAGUE.user_id).isChecked(), false, "the box afterwards");
      eq(await accountsBox(COLLEAGUE.user_id).isDisabled(), false, "the box left disabled");
      has(await page.textContent("#usersMsg"), "Cal League is no longer copied on invoice emails.", "the message");
      return eq(await page.getAttribute("#usersMsg", "class"), "acct-msg", "the message is not an error");
    });
    await step("the reader can tick their own box with the keyboard, it posts their own id, and the page says the account's creator is sent the invoices either way", async () => {
      await accountsBox(USER.id).focus();
      await page.keyboard.press("Space");
      await page.waitForFunction(() => /You created the account/.test(document.getElementById("usersMsg").textContent));
      eq(apiCalls(world, "POST /account/users/accounts").pop().body, { user_id: USER.id, handles_accounts: true }, "the body");
      eq(await accountsBox(USER.id).isChecked(), true, "the box afterwards");
      eq(await page.evaluate((id) => document.activeElement && document.activeElement.getAttribute("data-accounts-for") === id, USER.id), true,
        "the keyboard's place is kept on the box");
      return eq((await page.textContent("#usersMsg")).trim(), "Saved. You created the account, so you are sent every invoice email either way.", "the message");
    });
    await step("ticking a colleague says they are now copied on every invoice email", async () => {
      await accountsBox(COLLEAGUE.user_id).check();
      await page.waitForFunction(() => /now copied/.test(document.getElementById("usersMsg").textContent));
      eq(apiCalls(world, "POST /account/users/accounts").pop().body, { user_id: COLLEAGUE.user_id, handles_accounts: true }, "the body");
      eq((await page.textContent("#usersMsg")).trim(), "Saved. Cal League is now copied on every invoice email.", "the message");
      await accountsBox(COLLEAGUE.user_id).uncheck();
      await page.waitForFunction(() => /no longer copied/.test(document.getElementById("usersMsg").textContent));
      return eq(await accountsBox(COLLEAGUE.user_id).isChecked(), false, "the box afterwards");
    });
    await step("a save that fails puts the box back and says it did not go through", async () => {
      world.api["POST /account/users/accounts"] = () => [502, { error: "save failed" }];
      await accountsBox(COLLEAGUE.user_id).check();
      await page.waitForSelector("#usersMsg.is-bad");
      world.api["POST /account/users/accounts"] = saveAccounts;
      eq(await accountsBox(COLLEAGUE.user_id).isChecked(), false, "the box after the failed save");
      eq(await accountsBox(COLLEAGUE.user_id).isDisabled(), false, "the box left disabled");
      eq(await accountsBox(USER.id).isChecked(), true, "the other box");
      return has(await page.textContent("#usersMsg"), "That did not go through.", "the message");
    });
    /* WALK_SHOTS: the Users section with its tick boxes, at a desk and on a phone, for reading by eye. */
    if (SHOTS) {
      await page.locator("#users").screenshot({ path: join(SHOTS, "settings-users.png") });
      await page.setViewportSize({ width: 375, height: 800 });
      await page.locator("#users").screenshot({ path: join(SHOTS, "settings-users-phone.png") });
      await page.setViewportSize({ width: 1280, height: 900 });
    }
    await step("the sections come in order: Logo, You, Users, each with its own read, and nothing of the account page's", async () => {
      await page.waitForSelector("#logo:not([hidden])");
      const ids = await page.$$eval(".acct-section:not([hidden])", (els) => els.map((e) => e.id));
      eq(ids, ["logo", "you", "users", "closing"], "the sections");
      for (const k of ["GET /account/profile", "GET /account/users", "GET /account/invites", "GET /account/logo"]) eq(apiCalls(world, k).length, 1, `${k} reads`);
      eq(apiCalls(world, "GET /account/summary").length, 0, "summary reads");
      eq(await page.locator("#acctNav, #profile, #waiting, #introductions").count(), 0, "the account page's parts");
    });
    await step("Edit your details posts the person's own fields, and the section shows them saved", async () => {
      await page.click('[data-act="you-edit"]');
      await page.fill("#youTown", "York");
      await page.fill("#youPhone", "0113 222 2222");
      await page.click("#youSave");
      await page.waitForFunction(() => /Saved\./.test(document.getElementById("you").textContent));
      const b = apiCalls(world, "POST /account/profile").pop().body;
      eq([b.name, b.town, b.phone, b.country], [USER.name, "York", "0113 222 2222", USER.country], "the body");
      eq("email" in b || "org_id" in b, false, "an email or account in the body");
      return has(await page.textContent("#you"), "York", "the saved town");
    });
    await step("a wrong current password on the email change says so, and changes nothing", async () => {
      await page.click('[data-act="you-email"]');
      await page.fill("#youNewEmail", "walk.new@example.com");
      await page.fill("#youPassword", "not-it");
      await page.click("#youEmailSend");
      await page.waitForSelector("#youEmailMsg:not([hidden])");
      has(await page.textContent("#youEmailMsg"), "not your current password", "the message");
      return eq(await page.locator("#youPending").count(), 0, "a pending line");
    });
    await step("Change your email address sends the new address and the current password, and says a link is waiting", async () => {
      await page.fill("#youPassword", PASSWORD);
      await page.click("#youEmailSend");
      await page.waitForSelector("#youPending");
      eq(apiCalls(world, "POST /account/email").pop().body, { new_email: "walk.new@example.com", current_password: PASSWORD }, "the body");
      return has(await page.textContent("#youPending"), "walk.new@example.com", "the pending line");
    });
    await step("Send the invitation posts the address, and the waiting list shows it", async () => {
      await page.fill("#inviteEmail", "new.colleague@example.com");
      await page.click("#inviteSend");
      await page.waitForFunction(() => /new\.colleague@example\.com/.test(document.getElementById("users").textContent));
      eq(apiCalls(world, "POST /account/invites").pop().body, { email: "new.colleague@example.com", handles_accounts: false }, "the body");
      eq(/Handles accounts/.test(await page.locator("#users .acct-row", { hasText: "new.colleague@example.com" }).textContent()), false,
        "Handles accounts on an unticked invitation");
      return has(await page.textContent("#inviteMsg"), "Invitation sent", "the message");
    });
    await step("ticking This person handles accounts sends it with the invitation, and the waiting list says so", async () => {
      await page.fill("#inviteEmail", "accounts@example.com");
      await page.check("#inviteAccounts");
      await page.click("#inviteSend");
      await page.waitForFunction(() => /accounts@example\.com/.test(document.getElementById("users").textContent));
      eq(apiCalls(world, "POST /account/invites").pop().body, { email: "accounts@example.com", handles_accounts: true }, "the body");
      has(await page.locator("#users .acct-row", { hasText: "accounts@example.com" }).textContent(), "Handles accounts", "the waiting invitation");
      has(await page.textContent("#inviteMsg"), "They will be copied on every invoice email once they have joined and confirmed their email address.", "the message");
      return eq(await page.isChecked("#inviteAccounts"), false, "the form's box after sending");
    });
    await step("Withdraw takes an invitation back", async () => {
      await page.click('[data-act="invite-withdraw"][data-invite="3"]');
      await page.waitForFunction(() => !/pending@example\.com/.test(document.getElementById("users").textContent));
      return eq(apiCalls(world, "POST /account/invites/withdraw").pop().body, { id: 3 }, "the body");
    });
    await step("Remove asks first, then removes the colleague", async () => {
      world.dialogs = [];
      await page.click('[data-act="user-remove"]');
      await page.waitForFunction(() => !/Cal League/.test(document.getElementById("userList").textContent));
      has((world.dialogs || []).join(" "), "Remove Cal League from", "the question asked");
      eq(apiCalls(world, "POST /account/users/remove").pop().body, { user_id: COLLEAGUE.user_id }, "the body");
      return has(await page.textContent("#usersMsg"), "Cal League has been removed.", "the message");
    });
    await step("the settings page fits a phone's width", async () => {
      await page.setViewportSize({ width: 375, height: 800 });
      const wide = await page.evaluate(() => document.documentElement.scrollWidth);
      await page.setViewportSize({ width: 1280, height: 900 });
      return eq(wide <= 375, true, `page width at 375px (${wide})`);
    });
    clean(world, errors, "the settings page");
    await context.close();
  }

  area = "The invitation page (plan 052, wave 3)";
  // (plan 069's close and reopen walk follows in walkClose)
  {
    const world = newWorld();
    world.api["POST /auth/invite"] = (w, req) => (req.body.token === INVITE_TOKEN
      ? [200, { ok: true, email: "cal@example.com", company: "ZZ Walk Test Ltd", inviter: "Walk Tester" }]
      : [400, { error: "invite_invalid" }]);
    world.api["POST /auth/register-invited"] = () => [200, { ok: true, confirm_required: true }];
    const { context, page, errors } = await visit(world);
    /* Plan 102 (R7-01): the card after Join carries a Resend that waits the
       worker's two minutes out. The clock is the walk's from the press on
       Join, so the wait takes no time. */
    await page.clock.install();
    await page.goto(`${APEX}/hub/invite.html?t=${INVITE_TOKEN}`);
    await step("the page names the account, who invited, and the address", async () => {
      await page.waitForSelector("#invName");
      has(await page.textContent("h1"), "Join ZZ Walk Test Ltd.", "the heading");
      has(await page.textContent("#inviteBody"), "Walk Tester has invited you", "the line");
      return has(await page.textContent("#invEmail"), "cal@example.com", "the address");
    });
    await step("Join stays refused until the Platform Terms are ticked", async () => {
      await page.waitForSelector("#invTick");
      has(await page.textContent("#invTerms"), "I accept the Platform Terms, version 1.0", "the tick's words");
      eq(await page.getAttribute("#invTerms .terms-dl a", "href"), "https://api.nexpoint.co.uk/terms/platform/1.0.pdf", "Download a copy");
      await page.fill("#invName", "Cal League");
      await page.click("#joinBtn");
      has(await page.textContent("#formErr"), "accept the Platform Terms", "the message");
      return eq(apiCalls(world, "POST /auth/register-invited").length, 0, "registrations sent");
    });
    /* Plan 093 (audit of 14 November 2026, item 7): the page took a password
       the sign-in service could refuse, with no words for the refusal, so a
       colleague whose password was refused could never join. It asks for
       none now. */
    await step("the invitation page asks for no password, and says where it is chosen (plan 093)", async () => {
      eq(await page.locator("#invPass").count(), 0, "the old password box");
      eq(await page.locator('#inviteBody input[type="password"]').count(), 0, "password boxes on the page");
      return has(await page.textContent("#inviteBody"),
        "Tell us your name; we then send one email to confirm the address, and you choose your password there.", "the opening line");
    });
    await step("Join posts the token, the name and the terms version, with no password, then says check your inbox", async () => {
      await page.check("#invTick");
      /* From here time moves only when the walk moves it. */
      await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
      await page.click("#joinBtn");
      await page.waitForFunction(() => /Check your inbox/.test(document.body.textContent));
      const b = apiCalls(world, "POST /auth/register-invited").pop().body;
      eq("password" in b, false, "a password on the body");
      has(await page.textContent("#inviteBody"), "Open the link in it, choose your password, and you are in.", "the card");
      return eq([b.token, b.name, b.terms_version_id], [INVITE_TOKEN, "Cal League", 12], "the body");
    });
    /* Plan 102 (R7-01): an invited colleague who missed the confirmation
       email had no way to ask for another. The card now carries the
       registration card's Resend: disabled for 2:10 because the worker has
       just sent one email and sends no second inside two minutes, then one
       press for a fresh link, and it stays for another try. */
    {
      const resend = "#resendBtn";
      const label = async () => (await page.textContent(resend)).trim();
      await step("the card's Resend starts disabled, counting down from 2:10, and nothing is sent (plan 102)", async () => {
        eq(await label(), "Resend the email in 2:10", "the button");
        eq(await page.isDisabled(resend), true, "the button is disabled");
        eq(await page.isHidden("#resendNote"), true, "the line is hidden until it has words");
        return eq(apiCalls(world, "POST /auth/resend-confirmation").length, 0, "resends sent");
      });
      await step("after 2:10 the Resend can be pressed (plan 102)", async () => {
        await page.clock.runFor(130000);
        eq(await label(), "Resend the email", "the button");
        return eq(await page.isDisabled(resend), false, "the button is disabled");
      });
      await step("a press sends the invited address once, says so, and counts down again (plan 102)", async () => {
        await page.click(resend);
        await page.waitForFunction(() => /on its way/.test((document.getElementById("resendNote") || {}).textContent || ""));
        eq(apiCalls(world, "POST /auth/resend-confirmation").map((c) => c.body), [{ email: "cal@example.com" }], "the resend");
        eq((await page.textContent("#resendNote")).trim(),
          "If that address still needs confirming, a new link is on its way. It can take a minute to arrive, and it may be in your junk folder.", "the line");
        eq(await page.getAttribute("#resendNote", "role"), "status", "the line's role");
        eq(await label(), "Resend the email in 2:10", "the button");
        return eq(await page.isDisabled(resend), true, "the button is disabled");
      });
      await step("a resend that never left the device says so, and gives the button back at once (plan 102)", async () => {
        await page.clock.runFor(130000);
        world.dropOnce = new Set(["POST /auth/resend-confirmation"]);
        await page.click(resend);
        await page.waitForFunction(() => /That did not send/.test((document.getElementById("resendNote") || {}).textContent || ""));
        eq((await page.textContent("#resendNote")).trim(), "That did not send. Check your connection and try again.", "the line");
        eq(await label(), "Resend the email", "the button");
        return eq(await page.isDisabled(resend), false, "the button is disabled");
      });
      await step("the card keeps its own words beside the Resend (plan 102)", async () => {
        has(await page.textContent("#inviteBody h1"), "Check your inbox.", "the heading");
        return has(await page.textContent("#inviteBody"),
          "We have sent one email to cal@example.com. Open the link in it, choose your password, and you are in.", "the card");
      });
    }
    /* The next step runs on a moving clock, as it always has. */
    await page.clock.resume();
    await page.goto(`${APEX}/hub/invite.html?t=${"b".repeat(64)}`);
    await step("a used or expired invitation says so", async () => {
      await page.waitForFunction(() => /used or has expired/.test(document.body.textContent));
      return true;
    });
    /* The browser logs a line of its own for the send the walk dropped on
       purpose; anything the page itself threw still counts. */
    clean(world, errors.filter((e) => !/net::ERR_FAILED/.test(e)), "the invitation page");
    await context.close();
  }
  {
    /* Plan 104 (R7-25): a second Enter while the first Join was in flight
       sent the invitation twice, and the second answer said it was used.
       Both presses go in one turn of the page. */
    const world = newWorld();
    world.api["POST /auth/invite"] = (w, req) => (req.body.token === INVITE_TOKEN
      ? [200, { ok: true, email: "cal@example.com", company: "ZZ Walk Test Ltd", inviter: "Walk Tester" }]
      : [400, { error: "invite_invalid" }]);
    world.api["POST /auth/register-invited"] = () => [200, { ok: true, confirm_required: true }];
    const { context, page, errors } = await visit(world);
    await step("Enter pressed twice on the invitation page registers once (plan 104)", async () => {
      await page.goto(`${APEX}/hub/invite.html?t=${INVITE_TOKEN}`);
      await page.waitForSelector("#invName");
      await page.fill("#invName", "Cal League");
      await page.waitForSelector("#invTick");
      await page.check("#invTick");
      await page.evaluate(() => { const box = document.getElementById("invName"); for (let n = 0; n < 2; n += 1) box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
      await page.waitForFunction(() => /Check your inbox/.test(document.body.textContent));
      await page.waitForTimeout(300);
      return eq(apiCalls(world, "POST /auth/register-invited").length, 1, "registrations sent");
    });
    clean(world, errors, "the invitation page, Enter twice");
    await context.close();
  }

  area = "The email-change page (plan 052, wave 3)";
  {
    const world = newWorld();
    world.api["POST /account/email/confirm"] = (w, req) => (req.body.token === INVITE_TOKEN
      ? [200, { ok: true, email: "walk.new@example.com" }] : [400, { error: "link_invalid" }]);
    const { context, page, errors } = await visit(world);
    await page.goto(`${APEX}/hub/email.html?t=${INVITE_TOKEN}`);
    await step("the link changes the address and says which one signs in now", async () => {
      await page.waitForFunction(() => /Your email address is changed/.test(document.body.textContent));
      has(await page.textContent("#emailBody"), "walk.new@example.com", "the new address");
      return eq(new URL(await page.getAttribute("#emailBody a", "href"), page.url()).pathname, "/hub/account/", "where the button goes");
    });
    await page.goto(`${APEX}/hub/email.html?t=${"c".repeat(64)}`);
    await step("a used or expired link says so", async () => {
      await page.waitForFunction(() => /used or has expired/.test(document.body.textContent));
      return true;
    });
    clean(world, errors, "the email-change page");
    await context.close();
  }
}

// ================================================================ run
function findBrowser() {
  const tries = [process.env.WALK_BROWSER,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser"];
  const cache = join(homedir(), "Library", "Caches", "ms-playwright");
  if (existsSync(cache)) for (const d of readdirSync(cache).filter((n) => n.startsWith("chromium_headless_shell-")).sort().reverse()) {
    tries.push(join(cache, d, "chrome-headless-shell-mac-arm64", "chrome-headless-shell"));
  }
  return tries.find((p) => p && existsSync(p));
}

const exe = findBrowser();
if (!exe) { console.error("walk: no browser found. Set WALK_BROWSER to a Chrome or Chromium binary."); process.exit(2); }
browser = await chromium.launch({ executablePath: exe, headless: true });
// ================================================================ plan 106: the account page on the worker's months, and the declaration page
/* Will's demo notes of 19 November 2026 (plan 106), on the worker that sends
   CONTRACT 1: a host's introduction card names the company that asked, the map
   folds, accepting fills the page with "Introduction approved", Declarations is
   one button to the declaration page, and Fees and standing is a block a month.
   The declaration page takes the value alone, in one of five currencies (D26),
   and a host is never shown a strike (D27). Every company here is invented.
   WALK_SHOTS=<folder> saves a desktop and a phone picture of each screen. */
async function walkPlan106() {
  area = "Plan 106 (the introduction card)";
  const soon = new Date(Date.now() + 3 * 864e5).toISOString();
  const HOST = {
    org: { id: 41, name: "ZZ Walk Test Ltd", role: "owner", sub_status: "trial", host_print: "approved", host_mill: "approved", fee_exempt_note: null },
    site: { org_id: 41, name: "ZZ Walk Test Ltd", town: "Leeds", country: "United Kingdom", host_print: "approved", host_mill: "approved",
      sub_status: "trial", paused: false, removed: false, verified: true },
    listings: [{ hub: "print", status: "live", live: { approved_at: "2026-03-01T09:00:00Z" } }],
    hubs_used: ["print", "mill"], score: { value: 98, computed_at: "2026-11-01T09:00:00Z" },
    /* a worker that still sends the list: the page must not read it (D27) */
    open_strikes: [{ opened_at: "2026-11-16T09:00:00Z", cure_by: "2026-11-30", notes: "15 days after the month closed" }],
  };
  const made = (id, hub, company, rate, year, over) => Object.assign({ id, ref: `INTRO-${id}`, hub, stage: "introduced", role: "provider", asked: true, seller: true,
    seeker_request_id: id, accepted_a_at: "2026-03-04T09:00:00Z", accepted_b_at: "2026-03-01T09:00:00Z", acceptance_expires_at: null, declined_at: null,
    created_at: "2026-03-01T09:00:00Z", introduced_at: "2026-03-04T09:00:00Z", company, logo_url: null, fee_year: year, fee_rate: rate,
    first_order_at: "2026-03-20", next_year_from: "2027-03-01", next_rate: Math.round((rate - 0.01) * 100) / 100 }, over);
  const asking = (id, company, over) => made(id, "print", company, 0.06, 1, Object.assign({ stage: "awaiting_acceptance", accepted_a_at: null,
    acceptance_expires_at: soon, introduced_at: null, created_at: new Date().toISOString(), first_order_at: null, next_year_from: null, next_rate: null }, over));
  const offer = (id, company, over) => ({ introduction_id: id, ref: `INTRO-${id}`, hub: "print", acceptance_expires_at: soon, company, logo_url: null,
    request: Object.assign({ material: "pa12_nylon12", process: "mjf", quantity: 80, cadence: "one_off", max_lead_time_days: 10, needed_by: null, services: [],
      notes: "Pairs, boxed per patient.\n\nVolume: 80 units, one off. Materials that would work: PA12, PA11.", notes_own: "Pairs, boxed per patient.",
      town: "Bristol", country: "United Kingdom", point: { lat: 51.45, lng: -2.59 } }, over),
    site: { town: "Leeds", country: "United Kingdom", point: { lat: 53.8, lng: -1.55 } } });
  const due = (id, hub, company, rate, cur) => ({ introduction_id: id, ref: `INTRO-${id}`, company, hub, rate, currency_default: cur });
  const line = (id, hub, company, value, cur, rate, nothing = false) => ({ introduction_id: id, ref: `INTRO-${id}`, company, hub, nothing,
    value: nothing ? 0 : value, currency: cur, rate, fee: nothing ? 0 : Math.round(value * rate * 100) / 100 });
  const inv = (number, cur, raised, dueDate, paid = null) => ({ number, currency: cur, raised_at: raised, due_date: dueDate, paid_at: paid });
  const A = "ZZ Alder Orthotics", B = "ZZ Birch Podiatry", C = "ZZ Cedar Clinic", D = "ZZ Dune Bracing";
  /* every one of the seven month states (CONTRACT 1), newest first */
  const MONTHS = () => {
    const m = (period, state, over) => Object.assign({ period, state, declare_by: null, sent_at: null, lines: [], totals: [], invoices: [], due: [] }, over);
    return [
      m("2026-10", "open", { declare_by: "2026-11-15", due: [due(1011, "print", A, 0.06, "CAD"), due(1012, "print", B, 0.05, "AUD"), due(1020, "mill", C, 0.04, "NZD")] }),
      m("2026-09", "overdue", { declare_by: "2026-10-15", sent_at: "2026-10-09T10:00:00Z",
        lines: [line(1011, "print", A, 3848, "CAD", 0.06), line(1012, "print", B, 4056, "AUD", 0.05), line(1020, "mill", C, 3000, "ILS", 0.04)],
        totals: [{ currency: "CAD", value: 3848, fee: 230.88 }, { currency: "AUD", value: 4056, fee: 202.8 }, { currency: "ILS", value: 3000, fee: 120 }],
        invoices: [inv("INV-0046", "AUD", "2026-10-09", "2026-11-08"), inv("INV-0047", "CAD", "2026-10-09", "2026-11-08"), inv("INV-0048", "ILS", "2026-10-09", "2026-11-08")] }),
      m("2026-08", "awaiting_payment", { sent_at: "2026-09-07T10:00:00Z",
        lines: [line(1011, "print", A, 3680, "CAD", 0.06), line(1012, "print", B, 3680, "CAD", 0.05)],
        totals: [{ currency: "CAD", value: 7360, fee: 404.8 }], invoices: [inv("INV-0039", "CAD", "2026-09-07", "2026-12-07")] }),
      m("2026-07", "paid", { sent_at: "2026-08-06T10:00:00Z",
        lines: [line(1011, "print", A, 3312, "CAD", 0.06), line(1012, "print", B, 0, "CAD", 0.05, true)],
        totals: [{ currency: "CAD", value: 3312, fee: 198.72 }], invoices: [inv("INV-0031", "CAD", "2026-08-06", "2026-09-05", "2026-08-20")] }),
      m("2026-06", "invoice_pending", { sent_at: "2026-07-08T10:00:00Z",
        lines: [line(1011, "print", A, 1000, "CAD", 0.06)], totals: [{ currency: "CAD", value: 1000, fee: 60 }] }),
      m("2026-05", "nothing", { sent_at: "2026-06-04T10:00:00Z",
        lines: [line(1011, "print", A, 0, "CAD", 0.06, true), line(1012, "print", B, 0, "CAD", 0.05, true)] }),
      m("2026-04", "not_declared", { declare_by: "2026-05-15", due: [due(1011, "print", A, 0.06, "CAD"), due(1012, "print", B, 0.05, "CAD")] }),
    ];
  };
  const INTROS = () => [made(1011, "print", A, 0.06, 1), made(1012, "print", B, 0.05, 2), made(1020, "mill", C, 0.04, 3), asking(1030, D)];
  const OFFERS = () => [offer(1011, A), offer(1030, D)];
  const summary = (over) => Object.assign({}, EMPTY_SUMMARY, HOST, {
    introductions: INTROS(), offers: OFFERS(),
    declarations: { period_open: "2026-10", due_state: "due", hub: "print", items: [], history: [], months: MONTHS() },
  }, over);
  const hostWorld = (over) => newWorld(Object.assign({ user: USER, terms: TERMS_STATE({ host: HELD(32) }), summary: summary() }, over));
  const bothSizes = async (page, name, selector) => {
    if (!SHOTS) return;
    for (const [size, viewport] of [["desktop", { width: 1280, height: 900 }], ["phone", { width: 375, height: 760 }]]) {
      await page.setViewportSize(viewport);
      await page.evaluate(() => document.fonts && document.fonts.ready);
      if (selector) await page.locator(selector).first().evaluate((n) => n.scrollIntoView({ block: "start" })).catch(() => {});
      await page.waitForTimeout(900);
      await page.screenshot({ path: join(SHOTS, `106-${name}-${size}.png`) });
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.waitForTimeout(200);
  };
  const noSideways = async (page, what) => eq(await page.evaluate(() =>
    document.documentElement.scrollWidth <= window.innerWidth + 1), true, `${what} scrolling sideways`);
  /* what a person reads, with the icon names taken out */
  const reads = (page, selector) => page.evaluate((s) => {
    const n = document.querySelector(s);
    if (!n) return "";
    const c = n.cloneNode(true);
    c.querySelectorAll(".material-symbols-outlined").forEach((x) => x.remove());
    return c.textContent.replace(/\s+/g, " ").trim();
  }, selector);
  /* Every month still to send, one row each, oldest first (R7-27, task 354). */
  const declareRows = (page) => page.$$eval("#declarations .acct-declare-row", (rs) => rs.map((r) => {
    const say = (n) => { const c = n.cloneNode(true); c.querySelectorAll(".material-symbols-outlined").forEach((x) => x.remove());
      return c.textContent.replace(/\s+/g, " ").trim(); };
    const a = r.querySelector("a.acct-declare");
    return [say(r.querySelector(".acct-row__meta")), a ? say(a) : "", a ? a.getAttribute("href") : ""];
  }));
  const neverSays = async (page, what) => {
    const text = await page.evaluate(() => document.body.innerText);
    for (const bad of [/undefined/, /\bNaN\b/, /\bnull\b/, /strike/i, /\[object/]) {
      const m = text.match(bad);
      if (m) throw new Error(`${what} says "${m[0]}"`);
    }
    return true;
  };

  {
    const world = hostWorld();
    world.api["POST /introductions/accept"] = (w) => {
      w.summary = summary({ introductions: INTROS().map((i) => (i.id === 1030 ? made(1030, "print", D, 0.06, 1,
        { introduced_at: new Date().toISOString(), accepted_a_at: new Date().toISOString(), first_order_at: null, next_year_from: null, next_rate: null }) : i)) });
      return [200, { ok: true, stage: "introduced", ref: "INTRO-1030" }];
    };
    const { context, page, errors } = await visit(world);
    await page.goto(`${APEX}/hub/account/`);

    await step("the page opens on a navy banner behind Your account, the profile card over its lower edge (D6)", async () => {
      await page.waitForSelector("#profile:not([hidden])");
      await page.waitForSelector("#intro-1030 .intro-title");
      eq(await page.$eval(".acct-band", (e) => getComputedStyle(e).backgroundColor), "rgb(14, 22, 38)", "the banner's navy");
      eq(await page.$eval(".acct-stage .acct-head h1", (e) => getComputedStyle(e).color), "rgb(255, 255, 255)", "the heading, white on it");
      const band = await page.locator(".acct-band").boundingBox(), card = await page.locator("#profile").boundingBox();
      if (!(card.y < band.y + band.height && card.y + card.height > band.y + band.height)) throw new Error("the profile card does not sit over the banner's lower edge");
      await bothSizes(page, "top");
    });
    await step("a waiting card names the company that asked, with its initials, the code in brackets and the hub on a navy strip (D12)", async () => {
      await page.waitForSelector("#intro-1030 .intro-title");
      eq(await reads(page, "#intro-1030 .intro-name"), `${D} (INTRO-1030)`, "the title");
      eq(await reads(page, "#intro-1030 .intro-logo"), "ZD", "the initials tile");
      eq(await page.locator("#intro-1030 .intro-logo img").count(), 0, "a picture where the worker sent no logo");
      eq(await reads(page, "#intro-1030 .intro-title .acct-hub"), "3D Print Hub", "the hub");
      eq(await page.$eval("#intro-1030 .intro-title", (e) => getComputedStyle(e).backgroundColor), "rgb(14, 22, 38)", "the strip's navy");
      eq(await reads(page, "#intro-1030 .year-chip"), "Year 1 (6%)", "the fee year");
      has(await reads(page, "#intro-1030 .intro-year"), "from the first order", "the year counts from the first order (C1)");
      has(await reads(page, "#intro-1030 .intro-status"), "Waiting for your answer. Open until ", "the status, at the top");
      eq(await reads(page, "#intro-1030 .intro-facts"), "PA12 · MJF · 80 · One off · within 10 days · Bristol, United Kingdom", "the facts line");
      eq(await page.locator("#intro-1030 .status-chain").count(), 1, "the four steps, until the introduction is made (D4)");
    });
    await step("nothing on a waiting card is a person, an email address or a phone number", async () => {
      const text = await page.evaluate(() => document.getElementById("intro-1030").innerText);
      eq(/@/.test(text), false, "an email address before acceptance");
      eq(/\+?\d[\d ()-]{8,}\d/.test(text.replace(/INTRO-\d+/g, "")), false, "a phone number before acceptance");
      eq(await page.locator("#intro-1030 a[href^='mailto:'], #intro-1030 a[href^='tel:']").count(), 0, "mail or phone links");
    });
    await step("the map is open while the host has not answered, and the need box names the company and shows only the seeker's own notes", async () => {
      await page.waitForSelector("#mapOpen-1030:not([hidden]) #pairMap-1030 .leaflet-popup .np-need");
      eq(await page.locator("#mapFold-1030:not([hidden])").count(), 0, "the folded bar");
      const need = await page.$eval("#pairMap-1030 .leaflet-popup .np-need", (e) => ({
        head: e.querySelector(".np-need__head").textContent, company: e.querySelector(".np-need__company span:last-child").textContent,
        where: e.querySelector(".np-need__where").textContent, notes: (e.querySelector(".np-need__notes") || {}).textContent || "" }));
      eq(need, { head: "What they need", company: D, where: "Bristol, United Kingdom", notes: "NotesPairs, boxed per patient." }, "the box");
      const pins = await page.$$eval("#pairMap-1030 .np-pin", (els) => els.map((e) => e.textContent.trim()).sort());
      eq(pins, ["Request", "You"], "the pins (the host's own keeps the word You, D24)");
      await bothSizes(page, "card-waiting", "#intro-1030");
    });
    await step("the cross closes the need box and shows the map beneath; pressing Request opens it again", async () => {
      await page.click("#pairMap-1030 [data-np-need-close]");
      await page.waitForFunction(() => !document.querySelector("#pairMap-1030 .leaflet-popup .np-need"));
      eq(await reads(page, "#mapHint-1030"), "Press Request to see what they need", "the hint");
      eq(await page.locator("#mapHint-1030:not([hidden])").count(), 1, "the hint shows");
      await page.click("#pairMap-1030 .np-pin--ask");
      await page.waitForSelector("#pairMap-1030 .leaflet-popup .np-need");
      eq(await page.locator("#mapHint-1030:not([hidden])").count(), 0, "the hint once the box is open");
    });
    await step("Hide map folds it away and Show map brings it back", async () => {
      await page.click('#mapOpen-1030 [data-act="map-toggle"]');
      await page.waitForSelector("#mapFold-1030:not([hidden])");
      eq(await page.locator("#mapOpen-1030:not([hidden])").count(), 0, "the open map");
      has(await reads(page, "#mapFold-1030"), "Bristol, United Kingdom, and your site", "the folded bar's words");
      await page.click('#mapFold-1030 [data-act="map-toggle"]');
      await page.waitForSelector("#mapOpen-1030:not([hidden]) .np-pin");
    });
    await step("an introduced card: the year and the first order, the status at the top, the map folded, no steps, and what was declared for it", async () => {
      eq(await reads(page, "#intro-1011 .intro-name"), `${A} (INTRO-1011)`, "the title");
      eq(await reads(page, "#intro-1011 .intro-year"), "Year 1 (6%)First order March 2026. Year 2 (5%) starts March 2027.", "the year line");
      eq(await reads(page, "#intro-1011 .acct-released"), "Introduced on 4 Mar 2026, ref INTRO-1011. The introduction is in your inbox; reply to all to carry on.", "the status");
      eq(await page.$eval("#intro-1011", (e) => {
        const kids = [...e.querySelector(".acct-row__meta").children];
        return kids.findIndex((k) => k.classList.contains("acct-released")) < kids.findIndex((k) => k.classList.contains("map-shell"));
      }), true, "the status sits above the map");
      eq(await page.locator("#mapFold-1011:not([hidden])").count(), 1, "the map folded once introduced");
      eq(await page.locator("#intro-1011 .status-chain").count(), 0, "the steps once introduced (D4)");
      eq(await reads(page, "#intro-1011 .intro-decl summary"), "Declarations for this introduction", "the list's heading");
      const rows = await page.$$eval("#intro-1011 .intro-decl tbody tr", (trs) => trs.map((tr) => [...tr.children].map((td) => td.textContent.trim()).join(" | ")));
      eq(rows, ["October 2026 | Not yet declared | 6% | –", "September 2026 | CAD 3,848.00 | 6% | CAD 230.88", "August 2026 | CAD 3,680.00 | 6% | CAD 220.80",
        "July 2026 | CAD 3,312.00 | 6% | CAD 198.72", "June 2026 | CAD 1,000.00 | 6% | CAD 60.00", "May 2026 | No revenue | 6% | CAD 0.00",
        "April 2026 | Not declared | 6% | –"], "its months");
      eq(await page.locator("#intro-1011 .intro-decl input, #intro-1011 .intro-decl select, #intro-1011 .intro-decl button").count(), 0, "anything to type into: it is to look at only");
      await page.click('#mapFold-1011 [data-act="map-toggle"]');
      await page.waitForSelector("#mapOpen-1011:not([hidden]) .np-pin");
      await page.click("#intro-1011 .intro-decl summary");
      await bothSizes(page, "card-introduced", "#intro-1011");
    });
    await step("Declarations is one button to the declaration page: no form, no earlier list, no Keep what I sent (D5)", async () => {
      await page.waitForSelector("#declarations:not([hidden]) a.acct-declare");
      eq(await declareRows(page), [["April 2026Overdue. It was due by 15 May 2026. One line for each of your 2 introductions.", "Declare April 2026", "declare/?period=2026-04"],
        ["October 2026Open now. Declare by 15 November 2026. One line for each of your 3 introductions.", "Declare October 2026", "declare/?period=2026-10"]],
        "one row for each month still to send, oldest first, each with its own button (R7-27)");
      eq(await page.locator("#declarations input, #declarations select, #declarations .decl-table, #declarations [data-act]").count(), 0, "a form on the account page");
      eq((await page.textContent("#declarations")).includes("Earlier declarations"), false, "the earlier list");
      const acts = await page.$$eval("#waiting .acct-action", (els) => els.map((e) => [e.querySelector("span:nth-child(2)").textContent.trim(), e.getAttribute("href")]));
      eq(acts, [["Answer 1 introduction", "#intro-1030"], ["Send your declaration for April 2026, now overdue", "declare/?period=2026-04"]], "Waiting on you: the oldest month first (R7-27)");
    });
    await step("Fees and standing is a block a month, each with its state, and never the word strike (D27)", async () => {
      await page.waitForSelector("#fees:not([hidden]) .stmt");
      eq(await page.$$eval("#fees .acct-sub", (els) => els.map((e) => e.textContent.trim())), ["Monthly statements"], "the sub-headings");
      has(await reads(page, "#fees .hint"), "Follow-through: 98", "the host still sees its score");
      const blocks = await page.$$eval("#fees .stmt", (els) => els.map((e) => ({ state: e.getAttribute("data-state"), open: e.open,
        month: e.querySelector(".stmt__when b").textContent, meta: e.querySelector(".stmt__when span").textContent,
        pill: e.querySelector("summary .acct-pill").textContent, total: e.querySelector("summary .acct-amount").textContent,
        red: e.querySelector("summary .acct-amount").classList.contains("is-red") })));
      eq(blocks.map((b) => [b.month, b.state, b.pill, b.total, b.red]), [
        ["October 2026", "open", "Declare by 15 Nov", "–", false],
        ["September 2026", "overdue", "Overdue", "AUD 202.80 + CAD 230.88 + ILS 120.00", true],
        ["August 2026", "awaiting_payment", "Awaiting payment", "CAD 404.80", false],
        ["July 2026", "paid", "Paid", "CAD 198.72", false],
        ["June 2026", "invoice_pending", "Invoice on its way", "CAD 60.00", false],
        ["May 2026", "nothing", "No revenue", "CAD 0.00", false],
        ["April 2026", "not_declared", "Not declared", "–", true]], "each month");
      eq(blocks.map((b) => b.open), [true, false, false, false, false, false, false], "the newest month is open, the rest folded");
      eq(blocks[1].meta, "Invoices INV-0046, INV-0047, INV-0048 · raised 9 Oct 2026 · was due 8 Nov 2026", "an overdue month's invoice line");
      eq(blocks[3].meta, "Invoice INV-0031 · raised 6 Aug 2026 · paid 20 Aug 2026", "a paid month's invoice line");
      eq(blocks[6].meta, "No invoice yet. The declaration was due by 15 May 2026.", "a month not declared");
      eq(await page.$$eval('#fees .stmt[data-state="open"] thead th', (els) => els.map((e) => e.textContent.trim())),
        ["Introduction", "Value you declared", "Rate", "Fee", "Payment"], "the columns (C3)");
      eq(await page.getAttribute('#fees .stmt[data-state="not_declared"] a.acct-declare', "href"), "declare/?period=2026-04", "a month not declared carries its own button (D21)");
      eq(await page.locator('#fees .stmt[data-state="paid"] a.acct-declare, #fees .stmt[data-state="overdue"] a.acct-declare').count(), 0, "a Declare button on a sent month (D10)");
      eq((await page.textContent("#fees")).includes("Introduced customers"), false, "Introduced customers");
      await neverSays(page, "the account page");
      await page.click('#fees .stmt[data-state="overdue"] summary');
      await bothSizes(page, "fees", "#fees");
    });
    await step("the account page does not scroll sideways on a phone", async () => {
      await page.setViewportSize({ width: 375, height: 760 });
      try {
        await page.waitForTimeout(300);
        await noSideways(page, "the account page");
      } finally {
        /* back to the desktop size whatever happened, so the next step is not measured on a phone */
        await page.setViewportSize({ width: 1280, height: 900 });
      }
    });
    await step("accepting asks for no Host Agreement of a host that holds one, and fills the page with Introduction approved (CONTRACT 4)", async () => {
      await page.click('[data-act="intro-accept-open"][data-intro="1030"]');
      await page.waitForSelector("#introAnswer-1030:not([hidden])");
      await settled(page);
      eq(await page.locator("#introAnswer-1030 .terms-scroll, #introAnswer-1030 [data-np-terms-tick]").count(), 0, "a terms box (D13)");
      has(await reads(page, "#introAnswer-1030 .hint"), `Decline and ${D} is told a site said no, and nothing else.`, "the panel names the company");
      await page.click('[data-act="intro-accept-send"][data-intro="1030"]');
      await page.waitForSelector("#approved:not([hidden]) .approved__box");
      eq(apiCalls(world, "POST /introductions/accept")[0].body, { introduction_id: 1030 }, "the body");
      eq(await reads(page, "#approved h2"), "Introduction approved", "the heading");
      eq(await reads(page, "#approved .approved__lead"), `You and ${D} have been introduced.`, "the lead");
      eq(await reads(page, "#approved .approved__inbox"), "Check your email inbox. We have sent one email to you both, with each other's details. Reply to all to carry on.", "the inbox line");
      eq(await reads(page, "#approved .approved__small"), `Walk, please declare ${D}'s orders on your account page each month, which keeps your listing in good standing.`, "the small print");
      eq(await reads(page, "#approved button"), "Back to my account", "the one button");
      const box = await page.locator("#approved").boundingBox();
      eq([Math.round(box.x), Math.round(box.y), Math.round(box.width), Math.round(box.height)], [0, 0, 1280, 900], "the notice fills the page");
      eq(await page.evaluate(() => document.activeElement && document.activeElement.getAttribute("data-act")), "approved-close", "the focus");
      if ((await page.textContent("#approved")).includes("—")) throw new Error("an em-dash in the notice");
      await bothSizes(page, "approved");
    });
    await step("Escape closes the notice onto the card, now introduced, with its map folded", async () => {
      await page.keyboard.press("Escape");
      await page.waitForSelector("#approved", { state: "hidden" });
      await page.waitForSelector("#intro-1030 .acct-released");
      has(await reads(page, "#intro-1030 .acct-released"), "ref INTRO-1030. The introduction is in your inbox; reply to all to carry on.", "the status");
      eq(await page.locator("#mapFold-1030:not([hidden])").count(), 1, "the map folded");
      eq(await page.locator("#intro-1030 [data-act='intro-accept-open'], #intro-1030 .status-chain").count(), 0, "an answer or the steps on an introduced card");
      eq(await page.evaluate(() => document.activeElement && document.activeElement.id), "intro-1030", "the focus goes to the card");
    });
    clean(world, errors, "the account page on the worker's months");
    await context.close();
  }

  /* Round 7 on the new card: a paused or hidden host is drawn no answer (plan
     104, R7-18), and an introduction email that did not go can be sent again
     from the card (plan 095). */
  {
    const world = hostWorld({ summary: summary({ site: Object.assign({}, HOST.site, { paused: true, paused_by_desk: true, hidden_unpaid: false }) }) });
    const { context, page, errors } = await visit(world);
    await page.goto(`${APEX}/hub/account/`);
    await step("a paused host's card draws no Accept, Decline or Send the email again, and says when it can answer (R7-18)", async () => {
      await page.waitForSelector("#intro-1030 .intro-title");
      eq(await page.locator("#intro-1030 [data-act]:not([data-act='map-toggle'])").count(), 0, "buttons the worker would refuse");
      has(await reads(page, "#intro-1030"), "You can answer this introduction once your listing is back on the hubs.", "the words");
      eq(await page.locator("#waiting .acct-action[href^='#intro-']").count(), 0, "an Answer action in Waiting on you");
    });
    clean(world, errors, "a paused host's card");
    await context.close();
  }
  {
    const world = hostWorld({ summary: summary({ introductions: INTROS().map((i) => (i.id === 1011 ? Object.assign(i, { release: "failed" }) : i)) }) });
    world.api["POST /introductions/:id/resend"] = (w) => {
      w.summary = summary({ introductions: INTROS().map((i) => (i.id === 1011 ? Object.assign(i, { release: "sent" }) : i)) });
      return [200, { ok: true }];
    };
    const { context, page, errors } = await visit(world);
    await page.goto(`${APEX}/hub/account/`);
    await step("an introduction email that did not go is said on the card, and can be sent again from it (plan 095)", async () => {
      await page.waitForSelector("#intro-1011 .acct-released");
      has(await reads(page, "#intro-1011 .acct-released"), "The email that gives you both each other's details did not go.", "the status");
      eq(await reads(page, '#intro-1011 [data-act="intro-resend"][data-kind="release"]'), "Send the introduction email again", "the button");
      await page.click('#intro-1011 [data-act="intro-resend"][data-kind="release"]');
      await until(() => apiCalls(world, "POST /introductions/1011/resend").length === 1, "the resend");
      await page.waitForFunction(() => /The introduction is in your inbox/.test(document.querySelector("#intro-1011 .acct-released").textContent));
    });
    clean(world, errors, "the card whose introduction email did not go");
    await context.close();
  }

  area = "Plan 106 (the declaration page)";
  {
    const world = hostWorld();
    world.api["POST /declarations"] = () => [200, { ok: true }];
    const { context, page, errors } = await visit(world);
    await page.goto(`${APEX}/hub/account/declare/?period=2026-10`);
    await step("the page names the month and draws a line for each introduction the month is due for, by company", async () => {
      await page.waitForSelector("#declCard .decl-table tbody tr");
      eq(await reads(page, "#declTitle"), "Declare October 2026", "the heading");
      has(await reads(page, "#declLead"), "the net revenue you invoiced that customer in October, which is the total sale less taxes and shipping.", "the lead, with what net revenue is");
      eq(await page.$$eval("#declCard thead th", (els) => els.map((e) => e.textContent.trim())), ["Introduction", "Value you declared", "Currency", "No revenue", "Rate", "Fee"], "the columns");
      const rows = await page.$$eval("#declCard tbody tr", (trs) => trs.map((tr) => ({ who: tr.querySelector(".co").textContent.trim(),
        hub: (tr.querySelector(".acct-hub") || {}).textContent || "", rate: tr.querySelector(".auto").innerText.replace(/\s+/g, " ").trim(),
        currency: tr.querySelector("select").value, fee: tr.querySelector(".fee").textContent })));
      eq(rows, [{ who: `${A}(INTRO-1011)`, hub: "3D Print Hub", rate: "6% Year 1", currency: "CAD", fee: "–" },
        { who: `${B}(INTRO-1012)`, hub: "3D Print Hub", rate: "5% Year 2", currency: "AUD", fee: "–" },
        { who: `${C}(INTRO-1020)`, hub: "Mill Hub", rate: "4% Year 3", currency: "USD", fee: "–" }], "the rows: a currency not offered starts on US dollars");
      eq(await page.$$eval("#dc-0 option", (els) => els.map((e) => e.value)), ["GBP", "EUR", "USD", "CAD", "AUD"], "the five currencies (D26; shekels dropped 25 November 2026)");
      eq(await page.$eval("#dv-0", (e) => [e.type, e.inputMode]), ["text", "decimal"], "the value is a text box with a decimal keypad");
      eq(await page.locator("#declCard input[type='number']").count(), 0, "number boxes");
      eq((await page.textContent("#declCard")).includes("Units"), false, "a Units column (D2)");
      has(await reads(page, "#declOther"), "Invoiced in another currency? Convert the amount and declare it in US dollars. Any question, email hello@nexpoint.co.uk.", "the line for any other currency");
      eq(await page.$eval("#declOther", (e) => e.classList.contains("notice-warn")), true, "the line stands out for a host whose own currency is not offered");
      has(await reads(page, "#declFoot"), "Declare by 15 November 2026. When you send it, we raise one invoice for the month, due 30 days after its date", "the foot");
      await bothSizes(page, "declare-empty");
    });
    await step("the fee and the total are worked out as the host types, in each line's own currency", async () => {
      await page.fill("#dv-0", "3,848");
      eq(await reads(page, "#df-0"), "CAD 230.88", "the first fee");
      await page.fill("#dv-1", "4056");
      eq(await reads(page, "#df-1"), "AUD 202.80", "the second fee, in Australian dollars");
      await page.selectOption("#dc-2", "USD");
      await page.fill("#dv-2", "3666.5");
      eq(await reads(page, "#df-2"), "USD 146.66", "the third fee, in US dollars");
      eq(await reads(page, "#declTotal"), "AUD 202.80 + CAD 230.88 + USD 146.66", "the total, one figure a currency");
    });
    await step("a line that is not a value is refused in words and nothing is sent", async () => {
      await page.fill("#dv-1", "four thousand");
      eq(await page.$eval("#dv-1", (e) => e.classList.contains("is-bad")), true, "the box is marked");
      await page.click("#declSend");
      eq(await reads(page, "#declMsg"), 'Type a value on each line, or tick "No revenue".', "the words");
      eq(await page.evaluate(() => document.activeElement && document.activeElement.id), "dv-1", "the focus");
      eq(apiCalls(world, "POST /declarations").length, 0, "declarations sent");
    });
    await step("the wheel changes nothing on the page", async () => {
      await page.fill("#dv-1", "4056");
      await page.focus("#dv-1");
      await page.hover("#dv-1");
      await page.mouse.wheel(0, 240);
      await page.mouse.wheel(0, -240);
      eq(await page.inputValue("#dv-1"), "4056", "the value after the wheel");
    });
    await step("sending posts once a hub, the value and its currency alone, and names each No revenue line in nothing_for (plan 098)", async () => {
      await page.check("#dn-1");
      eq(await page.isDisabled("#dv-1"), true, "the value box of a No revenue line");
      await page.check("#dn-2");
      eq(await reads(page, "#declTotal"), "CAD 230.88", "the total");
      await bothSizes(page, "declare-filled");
      await page.click("#declSend");
      await until(() => apiCalls(world, "POST /declarations").length === 2, "the two declarations");
      const sent = apiCalls(world, "POST /declarations").map((c) => c.body);
      eq(sent[0], { hub: "print", period: "2026-10", nothing_this_month: false, nothing_for: [1012],
        lines: [{ introduction_id: 1011, value: 3848, currency: "CAD" }] }, "the 3D Print Hub's declaration");
      eq(sent[1], { hub: "mill", period: "2026-10", nothing_this_month: true, nothing_for: [1020] }, "the Mill Hub's nil return");
      eq(JSON.stringify(sent).includes("units"), false, "units in what is sent (D2)");
      await page.waitForSelector("#declCard .decl-done h2");
      eq(await reads(page, "#declCard .decl-done h2"), "Declared for October 2026", "the screen after sending");
      has(await reads(page, "#declCard .decl-done p"), "Your invoice is being raised and will reach you by email, due 30 days after its date.", "the invoice line");
      eq(await reads(page, "#declCard .decl-done a.btn"), "See it on my account", "the way back");
      eq(await page.getAttribute("#declCard .decl-done a.btn", "href"), "../", "where it goes");
      await neverSays(page, "the declaration page");
      await bothSizes(page, "declare-sent");
    });
    clean(world, errors, "the declaration page");
    await context.close();
  }
  /* Will, 15 December 2026 (an extra zero, with no check): more than three
     times the usual month is asked about before it goes. Here the usual CAD
     month is CAD 4,840.00, September, August and July's average. */
  {
    const world = hostWorld();
    world.api["POST /declarations"] = () => [200, { ok: true }];
    const { context, page, errors } = await visit(world);
    await page.goto(`${APEX}/hub/account/declare/?period=2026-10`);
    await step("a month far above the host's usual is asked about once, with the figures, before anything is sent", async () => {
      await page.waitForSelector("#declCard .decl-table tbody tr");
      await page.fill("#dv-0", "48,400");
      await page.check("#dn-1");
      await page.check("#dn-2");
      await page.click("#declSend");
      await page.waitForSelector("#declOdd:not([hidden])");
      eq(await reads(page, "#declOddText"), "CAD 48,400.00 is about 10 times your usual month (CAD 4,840.00 on average over your last 3 months). " +
        "Is that right? A slip such as an extra zero is easy to make. If it is right, send it: we look at an unusual month before we invoice it.", "the question");
      eq(await page.isHidden("#declFoot"), true, "the send button stands aside");
      eq(apiCalls(world, "POST /declarations").length, 0, "declarations sent");
      await bothSizes(page, "declare-unusual");
    });
    await step("Check the figures goes back to the boxes; a changed figure is asked about afresh", async () => {
      await page.click('[data-act="odd-back"]');
      eq(await page.isHidden("#declOdd"), true, "the question");
      eq(await page.evaluate(() => document.activeElement && document.activeElement.id), "dv-0", "the focus");
      await page.fill("#dv-0", "4,840");
      await page.click("#declSend");
      await until(() => apiCalls(world, "POST /declarations").length === 2, "the two declarations");
      eq(apiCalls(world, "POST /declarations")[0].body.lines, [{ introduction_id: 1011, value: 4840, currency: "CAD" }], "a usual month goes straight away");
    });
    clean(world, errors, "the declaration page, an unusual month");
    await context.close();
  }
  {
    const world = hostWorld();
    world.api["POST /declarations"] = () => [200, { ok: true }];
    const { context, page, errors } = await visit(world);
    await page.goto(`${APEX}/hub/account/declare/?period=2026-10`);
    await step("Send it as it is sends the unusual month as typed", async () => {
      await page.waitForSelector("#declCard .decl-table tbody tr");
      await page.fill("#dv-0", "48400");
      await page.check("#dn-1");
      await page.check("#dn-2");
      await page.click("#declSend");
      await page.waitForSelector("#declOdd:not([hidden])");
      await page.click('[data-act="odd-send"]');
      await until(() => apiCalls(world, "POST /declarations").length === 2, "the two declarations");
      eq(apiCalls(world, "POST /declarations")[0].body.lines, [{ introduction_id: 1011, value: 48400, currency: "CAD" }], "what was sent");
      await page.waitForSelector("#declCard .decl-done h2");
    });
    clean(world, errors, "the declaration page, an unusual month sent");
    await context.close();
  }
  {
    const world = hostWorld();
    world.api["POST /declarations"] = () => [200, { ok: true }];
    const { context, page, errors } = await visit(world);
    await page.goto(`${APEX}/hub/account/declare/?period=2026-04`);
    await step("a month not declared can still be declared (D21); a month of nothing but No revenue is asked once before it goes", async () => {
      await page.waitForSelector("#declCard .decl-table tbody tr");
      eq(await reads(page, "#declTitle"), "Declare April 2026", "the heading");
      has(await reads(page, "#declFoot"), "This declaration was due by 15 May 2026.", "the foot says it is late, from the worker's own date");
      await page.check("#dn-0");
      await page.check("#dn-1");
      await page.click("#declSend");
      await page.waitForSelector("#declConfirm:not([hidden])");
      eq(await reads(page, "#declConfirm p"), "Nothing came through any introduction in April? Send a nil return.", "the question");
      eq(apiCalls(world, "POST /declarations").length, 0, "declarations before the nil return is confirmed");
      await bothSizes(page, "declare-nil");
      await page.click('[data-act="nil-back"]');
      await page.waitForSelector("#declFoot:not([hidden])");
      eq(apiCalls(world, "POST /declarations").length, 0, "declarations after going back");
      await page.click("#declSend");
      await page.click('[data-act="nil-send"]');
      await until(() => apiCalls(world, "POST /declarations").length === 1, "the nil return");
      eq(apiCalls(world, "POST /declarations")[0].body, { hub: "print", period: "2026-04", nothing_this_month: true, nothing_for: [1011, 1012] }, "the body");
      await page.waitForSelector("#declCard .decl-done h2");
      has(await reads(page, "#declCard .decl-done p"), "No revenue this month, so there is no invoice.", "the words after a nil return");
    });
    clean(world, errors, "the declaration page, a nil return");
    await context.close();
  }
  {
    const world = hostWorld();
    world.api["POST /declarations"] = () => [409, { error: "already_sent" }];
    const { context, page, errors } = await visit(world);
    await step("a month the worker says was already sent is refused in words (D10)", async () => {
      await page.goto(`${APEX}/hub/account/declare/?period=2026-10`);
      await page.waitForSelector("#declCard .decl-table tbody tr");
      await page.fill("#dv-0", "10"); await page.fill("#dv-1", "10"); await page.fill("#dv-2", "10");
      await page.click("#declSend");
      await page.waitForFunction(() => { const m = document.getElementById("declMsg"); return m && !m.hidden && m.textContent; });
      eq(await reads(page, "#declMsg"), "This month has already been sent. To change it, talk to the desk.", "the words");
      eq(await page.isDisabled("#declSend"), false, "the button is given back");
    });
    await step("a sent month, a month that is not listed and a month with no introduction in it each say so in one sentence, with the way back", async () => {
      for (const [period, want] of [["2026-09", "September 2026 has already been declared. To change it, talk to the desk."],
        ["2025-01", "There is no declaration to make for January 2025. Your account page lists the months that are open."]]) {
        await page.goto(`${APEX}/hub/account/declare/?period=${period}`);
        await page.waitForSelector("#declCard .decl-done.is-quiet");
        eq(await reads(page, "#declCard .decl-done p"), want, `the sentence for ${period}`);
        eq(await page.getAttribute("#declCard .decl-done a.btn", "href"), "../", "the way back");
        eq(await page.locator("#declCard input, #declCard select").count(), 0, "a form");
      }
    });
    clean(world, errors, "the declaration page, the months that cannot be declared");
    await context.close();
  }
  {
    /* The engine's emails link to the page with no ?period= (the worker adds
       one only when the engine sends no link): the page opens on the newest
       month not yet sent, and with none says so in one sentence. */
    const sentOnly = MONTHS().filter((m) => m.state !== "open" && m.state !== "not_declared");
    for (const [who, months, want] of [
      ["the newest month open", MONTHS(), { title: "Declare October 2026" }],
      ["a month not declared behind months already sent", MONTHS().slice(1), { title: "Declare April 2026" }],
      ["every month sent", sentOnly, { text: "Declared for September 2026. Nothing else to send." }]]) {
      const world = hostWorld({ summary: summary({ declarations: { period_open: "2026-10", due_state: "due", hub: "print", items: [], history: [], months } }) });
      const { context, page, errors } = await visit(world);
      await page.goto(`${APEX}/hub/account/declare/`);
      await step(`opened with no month in the address, ${who}: ${want.title || "nothing to declare"}`, async () => {
        if (want.title) {
          await page.waitForSelector("#declCard .decl-table tbody tr");
          eq(await reads(page, "#declTitle"), want.title, "the month it opens on");
        } else {
          await page.waitForSelector("#declCard .decl-done.is-quiet");
          eq(await reads(page, "#declCard .decl-done p"), want.text, "the sentence");
          eq(await page.locator("#declCard input, #declCard select").count(), 0, "a form");
          eq(await page.getAttribute("#declCard .decl-done a.btn", "href"), "../", "the way back");
        }
        await neverSays(page, "the declaration page");
      });
      clean(world, errors, `the declaration page with no month in the address, ${who}`);
      await context.close();
    }
  }
  {
    /* A worker from before plan 106 (no months) and a worker that lists an
       open month without its introductions: neither is an empty form. */
    const old = hostWorld({ summary: summary({ declarations: { period_open: "2026-10", due_state: "due", hub: "print",
      items: [{ introduction_id: 1011, ref: "INTRO-1011", seeker_town: "Bristol", seeker_country: "United Kingdom" }], history: [] } }) });
    const bare = hostWorld({ summary: summary({ declarations: { period_open: "2026-10", due_state: "due", hub: "print", items: [], history: [],
      months: [{ period: "2026-10", state: "open", declare_by: "2026-11-15", sent_at: null, lines: [], totals: [], invoices: [] }] } }) });
    for (const [who, world, selector, want] of [
      ["a worker from before plan 106", old, "#declCard .decl-done p", "Declare from your account page for now."],
      ["a month the worker lists without its introductions", bare, "#declCard .decl-notice", "We could not list your introductions for October 2026 just now. Try again in a few minutes, or email hello@nexpoint.co.uk."]]) {
      const { context, page, errors } = await visit(world);
      await page.goto(`${APEX}/hub/account/declare/`);
      await step(`${who}: the declaration page says what to do, and draws no form`, async () => {
        await page.waitForSelector(selector);
        eq(await reads(page, selector), want, "the sentence");
        eq(await page.locator("#declCard input, #declCard select").count(), 0, "a form");
        await neverSays(page, "the declaration page");
      });
      clean(world, errors, `the declaration page, ${who}`);
      await context.close();
    }
  }

  area = "Plan 106 (the find form and the listing form)";
  {
    /* A number changes only by typing (W5.2): not under the wheel, not on the
       arrow keys. The logo beside a named site is the worker's signed link, or
       the company's initials when there is none or it does not load (D14). */
    const PIXEL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
    const world = newWorld({ user: USER, terms: TERMS_STATE({ seeker: HELD(TERMS_ID.seeker) }) });
    world.api["GET /terms/current"] = docTerms;
    world.api["POST /listings/search"] = () => [200, { ok: true, search_id: 79, no_match: false, terms_version: 12,
      matches: [Object.assign({}, MATCHES[0], { logo_url: PIXEL }), Object.assign({}, MATCHES[1], { logo_url: "data:image/png;base64,AAAA" }), MATCHES[2], MATCHES[3]],
      seeker_point: { lat: 53.8, lng: -1.55 }, region: "uk", region_unknown: false }];
    const { context, page, errors } = await visit(world);
    await page.goto(`${PRINT}/find.html`);
    await page.waitForSelector("body[data-np-open]");
    await page.waitForSelector("#findForm");
    const unmoved = async (selector, typed, what) => {
      await page.fill(selector, typed);
      await page.focus(selector);
      await page.hover(selector);
      await page.mouse.wheel(0, 300);
      await page.waitForTimeout(120);
      await page.mouse.wheel(0, -300);
      await page.waitForTimeout(120);
      eq(await page.inputValue(selector), typed, `${what} after the wheel`);
      await page.focus(selector);
      await page.keyboard.press("ArrowUp");
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("ArrowDown");
      eq(await page.inputValue(selector), typed, `${what} after the arrow keys`);
      eq(await page.$eval(selector, (e) => e.type), "number", `${what} is still a number box (the phone's number keypad)`);
    };
    await step("the find form's How many and lead time change only by typing: the wheel and the arrow keys move nothing", async () => {
      await unmoved("#fQuantity", "200", "How many");
      await unmoved("#fMaxLead", "10", "the lead time");
    });
    await step("each of the three results shows its company's logo beside its name, or its initials, and never a broken picture (D14)", async () => {
      await page.click(deviceBox("rigid"));
      await page.fill("#fNotes", "Boxed per patient.");
      await page.click("#findSubmit");
      await page.waitForSelector("#step2:not([hidden]) #capGrid .cap");
      await page.waitForFunction(() => document.querySelectorAll("#capGrid .cap-logo img").length === 1);
      const tiles = await page.$$eval("#capGrid .cap", (els) => els.map((e) => ({ name: e.querySelector("h3").textContent.trim(),
        img: e.querySelectorAll(".cap__name .cap-logo img").length, text: e.querySelector(".cap__name .cap-logo").textContent.trim() })));
      eq(tiles, [{ name: "Acme Orthotics", img: 1, text: "" }, { name: "Bravo Labs", img: 0, text: "BL" }, { name: "Charlie Print", img: 0, text: "CP" }], "the tiles");
      eq(await page.$eval("#capGrid .cap-logo img", (i) => i.complete && i.naturalWidth > 0), true, "the one picture drawn has loaded");
      eq(await page.$eval("#capGrid .cap-logo", (e) => { const s = getComputedStyle(e); return [s.width, s.height]; }), ["72px", "44px"], "the tile's size");
      eq(await page.$eval("#capGrid .cap-logo img", (e) => getComputedStyle(e).objectFit), "contain", "a logo is never cropped or stretched");
      await bothSizes(page, "find-results", "#step2");
    });
    await step("the pick line tells the seeker its company's name is shown, and the search carried the seeker's own notes beside the composed ones (D12, W5.5)", async () => {
      await page.click('#capGrid [data-card="listing-a"] .cap__tick');
      await page.click("#pickContinue");
      await page.waitForSelector("#step3:not([hidden]) #requestSubmit");
      has(await page.textContent("#pickSummary"), "Your request goes straight to this site. It sees your company's name with your request. Contact details are exchanged only once it accepts.", "the sentence");
      eq(await page.locator("#pickSummary .cap-logo--small img").count(), 1, "the picked site's logo leads the line");
      const body = apiCalls(world, "POST /listings/search")[0].body;
      eq(body.notes_own, "Boxed per patient.", "notes_own: what the seeker typed, on its own");
      eq(body.notes, "Boxed per patient.\n\nVolume: 200 pairs, one off.", "the composed notes the desk keeps");
      await bothSizes(page, "find-pick", "#step3");
    });
    clean(world, errors, "the find form (plan 106)");
    await context.close();
  }
  for (const [hub, url] of [["3D Print Hub", `${PRINT}/offer.html`], ["Mill Hub", `${MILL}/offer.html`]]) {
    const world = newWorld({ user: USER });
    const { context, page, errors } = await visit(world);
    await page.goto(url);
    await page.waitForSelector("body[data-np-open]");
    await page.waitForSelector("#listingForm");
    await step(`${hub}: no number on the listing form moves under the wheel or the arrow keys`, async () => {
      const ids = await page.$$eval('#listingForm input[type="number"]', (els) => els.filter((e) => e.id && e.offsetParent !== null).map((e) => e.id));
      if (!ids.length) throw new Error("the listing form has no number box to try");
      for (const id of ids.slice(0, 4)) {
        const sel = "#" + id;
        await page.fill(sel, "12");
        await page.focus(sel);
        await page.hover(sel);
        await page.mouse.wheel(0, 300);
        await page.waitForTimeout(120);
        await page.mouse.wheel(0, -300);
        await page.waitForTimeout(120);
        await page.focus(sel);
        await page.keyboard.press("ArrowUp");
        eq(await page.inputValue(sel), "12", `${id} after the wheel and an arrow key`);
      }
    });
    clean(world, errors, `the listing form's numbers, ${hub}`);
    await context.close();
  }

  area = "Plan 106 (a worker from before it, and the Opportunities Board)";
  {
    /* The pages may land before the worker: no company, no fee year, no
       notes_own, no months. The card is titled by its reference, the account
       page keeps the declaration card and the statements it has, and nothing
       reads "undefined". The worker's list of strikes is still never drawn. */
    const plain = (i) => { const o = Object.assign({}, i); for (const k of ["company", "logo_url", "fee_year", "fee_rate", "first_order_at", "next_year_from", "next_rate"]) delete o[k]; return o; };
    const world = hostWorld({ summary: summary({
      introductions: INTROS().map(plain),
      offers: OFFERS().map((o) => { const r = Object.assign({}, o.request); delete r.notes_own; return Object.assign(plain(o), { request: r }); }),
      declarations: { period_open: "2026-10", due_state: "due", hub: "print",
        items: [{ introduction_id: 1011, ref: "INTRO-1011", seeker_town: "Bristol", seeker_country: "United Kingdom" }],
        history: [{ period: "2026-09", hub: "print", status: "submitted", submitted_at: "2026-10-09T10:00:00Z", lines: [{ ref: "INTRO-1011", units: 3, value: 3848, currency: "AUD" }] }] },
      statements: [{ id: 1, quarter: "2026-Q3", issued_at: "2026-10-23T09:00:00Z", paid_at: null, status: "issued", total_fees: 230.88, currency: "ILS", lines: [] }],
    }) });
    const { context, page, errors } = await visit(world);
    await page.goto(`${APEX}/hub/account/`);
    await step("with no company from the worker the card is titled by its reference, with no year line and no Notes, and nothing reads undefined", async () => {
      await page.waitForSelector("#intro-1030 .intro-title--ref");
      has(await reads(page, "#intro-1030 .intro-title--ref"), "INTRO-1030", "the title");
      eq(await page.locator("#intro-1030 .intro-year, #intro-1030 .intro-logo, #intro-1011 .intro-decl").count(), 0, "a year line, a logo tile or a declarations list");
      await page.waitForSelector("#pairMap-1030 .leaflet-popup .np-need");
      eq(await page.locator("#pairMap-1030 .np-need__notes, #pairMap-1030 .np-need__company").count(), 0, "Notes or a company in the need box");
      has(await reads(page, "#introAnswer-1030 .hint", true), "Decline and the company that asked is told a site said no, and nothing else.", "the panel's words with no name");
      await neverSays(page, "the account page on an older worker");
    });
    await step("the account page keeps its declaration card and statements, with five currencies and the line for any other", async () => {
      await page.waitForSelector('#declarations [data-act="decl-submit"]');
      eq(await page.$$eval("#decl-2026-10-1011-currency option", (els) => els.map((e) => e.value)), ["GBP", "EUR", "USD", "CAD", "AUD"], "the five currencies (D26; shekels dropped 25 November 2026)");
      has(await page.textContent("#declarations .acct-card"), "If you invoiced in any currency that is not on the list, convert the amount and declare it in US dollars. Any question, email hello@nexpoint.co.uk.", "the line for any other currency");
      has(await reads(page, "#declarations .acct-detail"), "A$3,848.00", "an Australian dollar value, with its sign");
      eq(await page.$$eval("#fees .acct-sub", (els) => els.map((e) => e.textContent.trim())), ["Statements"], "the sub-headings: no list of strikes (D27)");
      has(await reads(page, "#fees"), "₪230.88", "a shekel fee raised before 25 November 2026 still reads, with its sign");
      eq((await page.textContent("#fees")).includes("Introduced customers"), false, "Introduced customers");
    });
    clean(world, errors, "the account page on a worker from before plan 106");
    await context.close();
  }
  {
    /* The worker being built beside this lists the board's months too (C7),
       with `company` null on every board line (D18): the last case below. The
       first two are a worker whose months leave the board out: a company that
       sells through the Opportunities Board and nothing else is sent no month,
       and keeps the card it has; a host that also sells through the board
       keeps the board's card under the button. */
    const boardIntro = { id: 2001, ref: "INTRO-2001", hub: "opportunities", stage: "introduced", role: "provider", asked: false, seller: true,
      created_at: "2026-08-01T09:00:00Z", introduced_at: "2026-08-04T09:00:00Z", acceptance_expires_at: null,
      opportunity: { ref: "NX-0007", title: "A distributor for a carbon AFO range" } };
    const boardDecl = { period_open: "2026-10", due_state: "due", hub: "opportunities",
      items: [{ introduction_id: 2001, ref: "INTRO-2001", seeker_town: "Lyon", seeker_country: "France" }],
      history: [{ period: "2026-09", hub: "opportunities", status: "nothing", submitted_at: "2026-10-05T10:00:00Z", lines: [] }] };
    const alone = newWorld({ user: USER, terms: TERMS_STATE({ host: HELD(32) }), summary: Object.assign({}, EMPTY_SUMMARY, {
      org: { id: 41, name: "ZZ Walk Test Ltd", role: "owner", sub_status: "none", host_print: "none", host_mill: "none" },
      introductions: [boardIntro], declarations: Object.assign({ months: [] }, boardDecl), hubs_used: ["opportunities"] }) });
    const mixed = hostWorld({ summary: summary({ introductions: INTROS().concat([boardIntro]),
      declarations: Object.assign({ months: MONTHS() }, boardDecl) }) });
    {
      const { context, page, errors } = await visit(alone);
      await page.goto(`${APEX}/hub/account/`);
      await step("a company that sells through the board alone keeps its declaration card when the worker lists no month for it", async () => {
        await page.waitForSelector('#declarations [data-act="decl-submit"][data-hub="opportunities"]');
        eq(await page.locator("#declarations a.acct-declare").count(), 0, "a button to the declaration page");
        has(await reads(page, "#declarations"), "INTRO-2001", "its introduction");
        eq(/[A-Z]{2} [A-Z]\w+ (Orthotics|Podiatry|Clinic|Bracing)/.test(await reads(page, "#introductions")), false, "a company named on a board row (D18)");
        await neverSays(page, "the board seller's account page");
      });
      await step("the declaration page sends a board seller to its account page", async () => {
        await page.goto(`${APEX}/hub/account/declare/`);
        await page.waitForSelector("#declCard .decl-done.is-quiet");
        eq(await reads(page, "#declCard .decl-done p"), "Declare from your account page for now.", "the sentence");
      });
      clean(alone, errors, "the board seller's pages");
      await context.close();
    }
    {
      const { context, page, errors } = await visit(mixed);
      await page.goto(`${APEX}/hub/account/`);
      await step("a host that also sells through the board has the button for its hubs and the board's card beneath it", async () => {
        await page.waitForSelector("#declarations a.acct-declare");
        await page.waitForSelector('#declarations [data-act="decl-submit"][data-hub="opportunities"]');
        eq(await page.$$eval("#declarations .acct-sub", (els) => els.map((e) => e.textContent.trim())), ["Opportunities Board"], "the board's heading");
        eq(await page.locator("#intro-2001 .intro-title").count(), 0, "the new card on a board row (D18)");
        const acts = await page.$$eval("#waiting .acct-action", (els) => els.map((e) => e.querySelector("span:nth-child(2)").textContent.trim()));
        eq(acts, ["Answer 1 introduction", "Send your declaration for April 2026, now overdue", "Send your Opportunities Board declaration for October 2026"], "Waiting on you");
      });
      clean(mixed, errors, "the host that also sells through the board");
      await context.close();
    }
    {
      /* The worker's months with the board in them: the board's line is named
         by its reference alone, declared on the declaration page with the rest,
         and no board card is left on the account page. */
      const boardDue = { introduction_id: 2001, ref: "INTRO-2001", company: null, hub: "opportunities", rate: 0.06, currency_default: "GBP" };
      const boardLine = { introduction_id: 2001, ref: "INTRO-2001", company: null, hub: "opportunities", nothing: false, value: 500, currency: "GBP", rate: 0.06, fee: 30 };
      const months = MONTHS().map((m) => {
        if (m.period === "2026-10") return Object.assign({}, m, { due: m.due.concat([boardDue]) });
        if (m.period === "2026-08") return Object.assign({}, m, { lines: m.lines.concat([boardLine]),
          totals: m.totals.concat([{ currency: "GBP", value: 500, fee: 30 }]) });
        return m;
      });
      const inMonths = hostWorld({ summary: summary({ introductions: INTROS().concat([boardIntro]),
        declarations: Object.assign({ months }, boardDecl) }) });
      inMonths.api["POST /declarations"] = () => [200, { ok: true }];
      const { context, page, errors } = await visit(inMonths);
      await page.goto(`${APEX}/hub/account/`);
      await step("with the board's line in the worker's months: one button, no board card, and the line named by its reference alone (D18)", async () => {
        await page.waitForSelector("#declarations a.acct-declare");
        eq(await page.locator('#declarations [data-act="decl-submit"]').count(), 0, "a board card beside the button");
        eq(await declareRows(page), [["April 2026Overdue. It was due by 15 May 2026. One line for each of your 2 introductions.", "Declare April 2026", "declare/?period=2026-04"],
          ["October 2026Open now. Declare by 15 November 2026. One line for each of your 4 introductions.", "Declare October 2026", "declare/?period=2026-10"]], "the rows");
        const acts = await page.$$eval("#waiting .acct-action", (els) => els.map((e) => e.querySelector("span:nth-child(2)").textContent.trim()));
        eq(acts, ["Answer 1 introduction", "Send your declaration for April 2026, now overdue"], "Waiting on you");
        await page.click('#fees .stmt[data-state="awaiting_payment"] summary');
        const rows = await page.$$eval('#fees .stmt[data-state="awaiting_payment"] tbody tr td:first-child', (tds) => tds.map((td) => td.textContent.replace(/\s+/g, " ").trim()));
        eq(rows[rows.length - 1], "INTRO-2001 Opportunities Board", "the board's line in the statement");
        await neverSays(page, "the account page with the board in the months");
      });
      await step("the declaration page, opened with no month, draws the board's line by reference and sends the board its own declaration", async () => {
        await page.goto(`${APEX}/hub/account/declare/`);
        await page.waitForSelector("#declCard .decl-table tbody tr");
        eq(await reads(page, "#declTitle"), "Declare October 2026", "the month");
        const last = await page.$eval("#declCard tbody tr:last-child td:first-child", (td) => td.textContent.replace(/\s+/g, " ").trim());
        eq(last, "INTRO-2001 Opportunities Board", "the board's row: its reference and the board, no company");
        await page.fill("#dv-0", "100"); await page.fill("#dv-1", "100"); await page.fill("#dv-2", "100"); await page.fill("#dv-3", "500");
        await page.click("#declSend");
        await until(() => apiCalls(inMonths, "POST /declarations").length === 3, "the three declarations");
        const board = apiCalls(inMonths, "POST /declarations").map((c) => c.body).find((b) => b.hub === "opportunities");
        eq(board, { hub: "opportunities", period: "2026-10", nothing_this_month: false, nothing_for: [],
          lines: [{ introduction_id: 2001, value: 500, currency: "GBP" }] }, "the board's declaration");
      });
      clean(inMonths, errors, "the pages with the board in the worker's months");
      await context.close();
    }
  }
}

const started = Date.now();
/* A part that cannot get going (the page it starts on is broken) is one
   failed check with the reason, and the parts after it still run. */
const parts = []
  .concat(ONLY !== "boards" ? [walkOldAddresses, walkRegister, walkJoin, walkJoinReady, walkJoinSignedIn, walkWall, walkWallUnsure, walkWallShots, walkSignedIn, walkFindMap, walkAccount, walkLogo, walkAccountAnswers, walkHomepage, walkFilmTags, walkLandings, walkSign] : [])
  .concat(ONLY !== "public" ? [walkAdminDoor, walkBoards, walkMovedPages, walkInboxAndSystem, walkReviewedBoards, walkOrganisationsNames, walkProspectsCrm, walkBoardAdmin, walkSavesFirst] : []);
/* The requests that never answer walk straight after the wall's own waits. */
if (ONLY !== "boards") parts.splice(parts.indexOf(walkWallUnsure) + 1, 0, walkWaits);
/* The settings page's You and Users (plan 052, wave 3) walk straight after the account page. */
if (ONLY !== "boards") parts.splice(parts.indexOf(walkAccount) + 1, 0, walkPeople);
/* The Opportunities Board (plan 070) walks straight after the signed-in pages, and its
   account-page answers straight after the hub answers. */
if (ONLY !== "boards") parts.splice(parts.indexOf(walkSignedIn) + 1, 0, walkBoard);
/* Nothing slides as a page loads (1 December 2026) walks straight after the signed-in pages. */
if (ONLY !== "boards") parts.splice(parts.indexOf(walkSignedIn) + 1, 0, walkSteady);
/* The board's Coming soon sign (1 December 2026) walks straight after the wall. */
if (ONLY !== "boards") parts.splice(parts.indexOf(walkWall) + 1, 0, walkBoardSoon);
if (ONLY !== "boards") parts.splice(parts.indexOf(walkAccountAnswers) + 1, 0, walkAccountBoard);
/* Complete your profile (15 December 2026) walks straight after the account page. */
if (ONLY !== "boards") parts.splice(parts.indexOf(walkAccount) + 1, 0, walkProfileSetup);
/* The Membership section (Projects task 356) walks straight after Complete your profile. */
if (ONLY !== "boards") parts.splice(parts.indexOf(walkProfileSetup) + 1, 0, walkMembership);
/* Closing and reopening the account (plan 069) walks straight after the settings page. */
if (ONLY !== "boards") parts.splice(parts.indexOf(walkPeople) + 1, 0, walkClose);
/* The listing form's ship picker (plan 055) walks straight after the find map. */
if (ONLY !== "boards") parts.splice(parts.indexOf(walkHomepage) + 1, 0, walkLogoRow);
if (ONLY !== "boards") parts.splice(parts.indexOf(walkFindMap) + 1, 0, walkOfferMap);
/* The two picture boxes (plan 080) walk straight after the find map, and what
   they ask for on the account page straight after the hub answers. */
if (ONLY !== "boards") parts.splice(parts.indexOf(walkFindMap) + 1, 0, walkFindDevice);
/* The easier search (17 December 2026) walks straight after the find map. */
if (ONLY !== "boards") parts.splice(parts.indexOf(walkFindMap) + 1, 0, walkFindEasier);
if (ONLY !== "boards") parts.splice(parts.indexOf(walkAccountAnswers) + 1, 0, walkAccountDevice);
/* "Have you ordered from them?" (plan 113) walks straight after the answers to an introduction. */
if (ONLY !== "boards") parts.splice(parts.indexOf(walkAccountAnswers) + 1, 0, walkOrderQuestion);
/* The membership beside the terms and an edit as a change (plan 068) walk straight after the ship picker. */
if (ONLY !== "boards") parts.splice(parts.indexOf(walkOfferMap) + 1, 0, walkOfferCommit);
if (ONLY !== "boards") parts.splice(parts.indexOf(walkOfferMap) + 1, 0, walkOfferPrinters);
if (ONLY !== "boards") parts.splice(parts.indexOf(walkOfferMap) + 1, 0, walkOfferPlace);
if (ONLY !== "boards") parts.splice(parts.indexOf(walkAccountBoard) + 1, 0, walkTerms);
/* The account page on the worker's months and the declaration page (plan 106) walk straight after the terms. */
if (ONLY !== "boards") parts.splice(parts.indexOf(walkTerms) + 1, 0, walkTermsSummary);
if (ONLY !== "boards") parts.splice(parts.indexOf(walkTerms) + 1, 0, walkPlan106);
/* The Consultancy agreements page (plan 086) walks straight after the Inbox and System. */
if (ONLY !== "public") parts.splice(parts.indexOf(walkInboxAndSystem) + 1, 0, walkConsultancy);
if (ONLY === "sign") parts.splice(0, parts.length, walkSign);
if (ONLY === "terms") parts.splice(0, parts.length, walkTerms, walkTermsSummary);
if (process.env.WALK_PARTS) {
  const named = process.env.WALK_PARTS.split(",").map((n) => n.trim()).filter(Boolean);
  const unknown = named.filter((n) => !parts.some((p) => p.name === n));
  if (unknown.length) { console.error(`walk: WALK_PARTS names no part called ${unknown.join(", ")}`); await browser.close(); process.exit(2); }
  parts.splice(0, parts.length, ...parts.filter((p) => named.includes(p.name)));
}
try {
  for (const part of parts) {
    try { await part(); } catch (e) {
      check("this part of the walk ran to its end", false, String(e && e.message ? e.message : e).split("\n")[0].slice(0, 300));
    }
  }
} finally {
  await browser.close();
}

let last = "";
for (const r of results) {
  if (r.area !== last) { console.log(`\n${r.area}`); last = r.area; }
  console.log(`  ${r.ok ? "ok  " : "FAIL"} ${r.name}${r.ok ? "" : `\n         ${r.detail}`}`);
}
for (const n of notes) console.log(`\nnote: ${n}`);
const failed = results.filter((r) => !r.ok);
console.log(`\nwalk: ${results.length - failed.length} of ${results.length} checks passed in ${Math.round((Date.now() - started) / 1000)}s` +
  ` (browser ${browser.version()})`);
process.exit(failed.length ? 1 : 0);
