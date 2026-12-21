// Copy and speed sweep (plan 039): the public pages agree with each other and
// paint fast. Each rule below is a thing that was wrong once; the check keeps
// it from coming back. The admin boards are synced from another repo and are
// out of scope here.
import { readdirSync, readFileSync, existsSync, statSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import vm from "node:vm";

const ROOT = resolve(dirname(new URL(import.meta.url).pathname), "..");
const PUBLIC_DIRS = ["hub", "printhub", "millhub", "opportunities", "portal", "sign"];
const fails = [];
const fail = (msg) => fails.push(msg);
const read = (rel) => readFileSync(join(ROOT, rel), "utf8");

function* walk(dir, ext) {
  for (const name of readdirSync(join(ROOT, dir))) {
    const rel = join(dir, name);
    const st = statSync(join(ROOT, rel));
    if (st.isDirectory()) yield* walk(rel, ext);
    else if (name.endsWith(ext)) yield rel;
  }
}
const pages = ["index.html", ...PUBLIC_DIRS.flatMap((d) => [...walk(d, ".html")])].sort();
// A vendored library (hub/assets/vendor, plan 046's Leaflet) is not our copy.
const scripts = [...walk("assets", ".js"), ...walk(join("hub", "assets"), ".js"), ...walk("sign", ".js")]
  .filter((f) => !f.includes(`${join("assets", "vendor")}/`));

// ---------------------------------------------------------------- copy
const stripComments = (t) =>
  t.replace(/<!--[\s\S]*?-->/g, "").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'])\/\/[^\n]*/g, "$1");

for (const p of pages) {
  const t = read(p);
  // The company is NexPoint Global Ltd (Companies House 17214028, confirmed by
  // Will on 5 October 2026); "NexPoint Ltd" is an unrelated company's name.
  if (/NexPoint Ltd\b|NexPoint Limited\b/.test(stripComments(t))) fail(`${p}: says "NexPoint Ltd" (the company is NexPoint Global Ltd)`);
  if (/forty years/i.test(t)) fail(`${p}: says "forty years" (the figure is 20+ years)`);
  if (/member portal/i.test(t)) fail(`${p}: says "member portal"`);
  if (stripComments(t).includes("—")) fail(`${p}: an em-dash in outward copy`);
  const reach = t.match(/Global reach across [^<]*/);
  if (reach && !/UK, EU, North America, Middle East, Australia and Asia\./.test(reach[0])) {
    fail(`${p}: the footer's regions are not the six (UK, EU, North America, Middle East, Australia and Asia)`);
  }
}
{
  const home = read("index.html");
  // Will, 13 October 2026: the Hub Management & Development row came off the
  // home page, so the Services section has two rows and says so. (Until then
  // this rule held the page to three.)
  if (/Three services/.test(home)) fail('index.html: still says "Three services" (there are two service rows since 13 Oct 2026)');
  // Chris's wording of 16 December 2026: the heading is "Two sales and marketing
  // services for one to one projects."
  if (!/Two sales and marketing services for one to one projects\./.test(home)) fail('index.html: the services heading does not say "Two sales and marketing services for one to one projects."');
  if (/Hub Management &amp; Development/.test(home)) fail("index.html: the Hub Management & Development row is back; Will removed it on 13 Oct 2026");
  if ((home.match(/<li class="svc-row/g) || []).length !== 2) fail("index.html: the Services section should hold exactly two rows");
  const priv = read("hub/privacy.html");
  if ((priv.match(/hosted in the UK/g) || []).length !== 1) fail('hub/privacy.html: the database line must say "hosted in the UK" exactly once');
  const print = read("printhub/index.html");
  // Chris's wording of 9 November 2026 (his Word document, applied 9 Nov): the hero
  // leads with capacity meeting those who need it, never with the cross-border line,
  // and the landing says "qualified" and "reviews" where it used to say "certified".
  if (!/to connect with those beginning their 3D printing journey/.test(print)) fail("printhub/index.html: the hero does not lead with local capacity meeting those who need it");
  // Will, 12 November 2026 (the code audit's decision D): Chris's wording holds on
  // every public page, not the landing alone. A lab is "qualified" and NexPoint
  // "reviews" it; no page says NexPoint certifies. The plural "certifications" is
  // left alone: it is a host's own (ISO and the like), a field on the listing form.
  for (const p of pages) {
    const m = read(p).replace(/<!--[\s\S]*?-->/g, "").match(/\bcertif(?!ications\b)\w*/i);
    if (m) fail(`${p}: says "${m[0]}"; the public pages say "qualified" and "reviewed by NexPoint", never certified (Chris, 9 Nov 2026; Will, 12 Nov 2026)`);
  }
  if (/No freight, no customs, no import taxes/.test(print)) fail("printhub/index.html: the hero still leads with the cross-border line");
  const block = print.slice(print.indexOf('<div class="rows">'));
  const leads = [...block.slice(0, block.indexOf("</section>")).matchAll(/<span class="lead">([^<]*)<\/span>/g)].map((m) => m[1]);
  if (!leads.length) fail("printhub/index.html: the use-case rows were not found");
  else if (!/^Expand: delivery lead times to other countries/.test(leads[leads.length - 1]) || !/Once global capacity is in place/.test(block)) fail("printhub/index.html: the cross-border use case is not the last row, softened to the add-on it is");
}

// Plan 045: the listing form's copy as Will and Chris wrote it, and the
// fallback vocabulary in step with migration 0033 (two services, eight
// print materials): the form must never show the old seven chips when the
// worker cannot be reached.
{
  const lf = read("hub/assets/listing-form.js");
  for (const want of ['Business address', 'Other services', 'Print +',
    'Select from the list or type your own', 'Material(s) on this ',
    'Monthly capacity in pairs, all of them together']) {
    if (!lf.includes(want)) fail(`hub/assets/listing-form.js: missing "${want}" (plan 045)`);
  }
  // Plan 068 (D4 of the register, 20 Oct 2026, which supersedes plan 055's
  // decision 13): the membership pricing options sit beside the Host
  // Agreement and the host chooses; invoiced in pounds whatever the host's
  // country (the register's amendment of 21 Oct 2026); the name line (D7);
  // edits as changes (D6), a mixed save waiting in full (P1).
  for (const want of ['hostMembership', 'lcommit', 'billing_period', "pickRadio('billing'", 'Yearly: £1,000 a year',
    'Monthly: £100 a month', 'invoiced in pounds',
    'shown to seekers who have accepted the Seeker Agreement', 'Save changes', 'goes live when you save it',
    'renderSaved', 'pending_changes', 'Nothing has changed since your listing was last saved']) {
    if (!lf.includes(want)) fail(`hub/assets/listing-form.js: missing "${want}" (plan 068)`);
  }
  for (const gone of ['We will talk through the commercial side with you personally first.',
    'Any change is reviewed before it replaces what is showing', 'Submit changes for review', 'What hosting costs',
    'the same number in pounds, US dollars or euros']) {
    if (lf.includes(gone)) fail(`hub/assets/listing-form.js: still says "${gone}" (plan 068)`);
  }
  for (const gone of ['Services you offer', '(pairs), optional', 'Type and press Enter', 'Add a service we have not listed']) {
    if (lf.includes(gone)) fail(`hub/assets/listing-form.js: still says "${gone}" (plan 045)`);
  }
  const vocab = read("hub/assets/vocab.js");
  const services = (vocab.match(/const SERVICES = \[([\s\S]*?)\];/) || [])[1] || "";
  const terms = [...services.matchAll(/t\('([a-z_]+)'/g)].map((m) => m[1]);
  if (terms.join(",") !== "design_cad,finishing_dyeing")
    fail(`hub/assets/vocab.js: the services seed is [${terms}]; migration 0033 made it design_cad, finishing_dyeing`);
  if (vocab.includes("dye_colours")) fail("hub/assets/vocab.js: Dye colours is retired (plan 045)");
  // Will's bug of 5 Oct: after a material was picked the list stayed shut.
  if (!read("hub/assets/typeahead.js").includes("reopenAfterPick")) fail("typeahead: the list must come back after a pick (plan 045)");
  // Will's Q7 (6 Oct): the preferential pricing line is off the offer page.
  if (/Preferential pricing/.test(read("printhub/offer.html"))) fail("printhub/offer.html: still promises preferential pricing (plan 045)");
  // Will, 2 Nov 2026: no founding member offer, so no founding wording on any page a visitor or member sees.
  for (const p of ["hub/account/index.html", "hub/assets/portal.js", "hub/assets/dashboard.js",
    "printhub/index.html", "printhub/offer.html", "millhub/index.html", "millhub/offer.html", "index.html"]) {
    if (/founding/i.test(read(p))) fail(`${p}: still says "founding" (Will, 2 Nov 2026)`);
  }
  // Plan 050: the site promises no fixed price per pair while that is an open point (nexpoint.md).
  for (const p of ["printhub/index.html", "printhub/offer.html", "millhub/index.html", "millhub/offer.html"]) {
    if (/standard network price/i.test(read(p))) fail(`${p}: promises a "standard network price" nobody has set (plan 050)`);
  }
  // Both offer pages are one centred column since 4 December 2026 (Will): the introduction above
  // the form, nothing beside it. Before that the form sat in a split, level with the text (plan 045).
  for (const p of ["printhub/offer.html", "millhub/offer.html"]) {
    if (!/class="offer-col"/.test(read(p)) || /class="split/.test(read(p))) fail(`${p}: the form sits in one centred column (offer-col), with nothing beside it (Will, 4 December 2026)`);
  }
  if (/Type and press Enter/.test(read("hub/assets/find.js"))) fail('hub/assets/find.js: still says "Type and press Enter" (plan 045)');
  // Will's ruling of 6 Oct (evening): "the twenty" leaves the hub pages; the recognition lines stay.
  for (const p of ["printhub/index.html", "printhub/offer.html", "millhub/index.html", "millhub/offer.html"]) {
    if (/\btwenty\b/i.test(read(p))) fail(`${p}: still counts "the twenty" (Will, 6 Oct)`);
  }
}

// ---------------------------------------------------------------- plan 046: account creation and the header
// Will and Chris's walk of 5 October 2026 (record blocks A and B): the
// register button says Continue, every password field has an eye, step 1
// asks for the website, and the header shows the person's name right of
// Talk to the desk, never "Signed in · name".
{
  const ha = read("assets/hub-account.js");
  for (const want of [">Continue<", 'id="qWebsite"', "passwordEye", "np-chip__name"]) {
    if (!ha.includes(want)) fail(`assets/hub-account.js: missing "${want}" (plan 046)`);
  }
  for (const gone of ["Continue to where you are", "Signed in · "]) {
    if (ha.includes(gone)) fail(`assets/hub-account.js: still says "${gone}" (plan 046)`);
  }
  if (!read("hub/reset.html").includes("np-eye")) fail("hub/reset.html: no show-password control (plan 046)");
  // Plan 073 (D7): the door opens Create account from a portal invitation,
  // sends its token with the registration, and says one line when it has run out.
  for (const want of ["get('join')", "'/auth/portal-invite'", "body.portal_invite = draft.portal_invite",
    "This invitation has expired. Ask NexPoint for a new one, or create your account below."]) {
    if (!ha.includes(want)) fail(`assets/hub-account.js: missing "${want}" (plan 073)`);
  }
  // The site map (Task 8): wired in the account module, and Leaflet plus the
  // map module loaded by every page that can open the questionnaire, from
  // the same base that page uses for the hub stylesheet (vendored: no CDN in
  // the loading path).
  if (!ha.includes("NPSiteMap")) fail("the site map is not wired (plan 046)");
  for (const p of ["hub/account/index.html", "printhub/index.html", "printhub/find.html",
    "printhub/offer.html", "millhub/index.html", "millhub/find.html", "millhub/offer.html", "opportunities/index.html"]) {
    const t = read(p);
    for (const want of ["vendor/leaflet/leaflet.css", "vendor/leaflet/leaflet.js", "assets/site-map.js"]) {
      if (!t.includes(want)) fail(`${p}: does not load ${want}; the questionnaire's map needs it (plan 046)`);
    }
  }
  if (!read("hub/assets/site-map.js").includes("tile.openstreetmap.org")) fail("hub/assets/site-map.js: the tiles are OpenStreetMap's (plan 046)");
  if (!read("hub/privacy.html").includes("tile.openstreetmap.org")) fail("hub/privacy.html: says nothing about the map's tile host (plan 046)");
  for (const p of pages) {
    const header = (read(p).match(/<header[\s\S]*?<\/header>/) || [""])[0];
    const slot = header.indexOf("<span data-np-account-slot");
    const desk = header.indexOf(">Talk to the desk</button>");
    if (slot >= 0 && desk >= 0 && slot < desk) fail(`${p}: the account slot sits before Talk to the desk; the name goes to its right (plan 046)`);
  }
}

// ---------------------------------------------------------------- plan 046: the third hub is named like the other two
// "Opportunities Board" (Will, 6 October 2026, Q3), in both bars of every page
// that names 3D Print Hub and Mill Hub beside it.
for (const p of ["hub/account/index.html", "printhub/index.html", "printhub/find.html",
  "printhub/offer.html", "millhub/index.html", "millhub/find.html", "millhub/offer.html", "opportunities/index.html"]) {
  // The board's own footer list may say Opportunities; the two bars may not.
  const bars = read(p).replace(/<footer[\s\S]*$/, "");
  const bare = (bars.match(/>Opportunities<\/a>/g) || []).length;
  if (bare) fail(`${p}: ${bare} nav label(s) say "Opportunities"; the hub is the Opportunities Board (plan 046)`);
}

// ---------------------------------------------------------------- the names, 14 October 2026
// Will's ruling, 14 October 2026 (taking Chris's review of the hub films, 13 Oct):
// the whole is the NexPoint Global Portal, the Print Hub is the 3D Print Hub and
// the Opportunities Hub is the Opportunities Board. The old names may not come
// back in anything a visitor reads: visible page copy, and the string literals
// that read as copy in the shared scripts (the same reach as the names rules
// below). URLs, paths and keys keep their spelling (`/hub/`, `printhub.`,
// `print-hub.html`, `hub: 'print'`): they were not renamed.
{
  // Same afternoon: the hub names carry no "Global" (the 3D Print Hub, not the
  // Global 3D Print Hub); "Global" belongs to the portal alone.
  const OLD = /\bGlobal Hub\b|\bOpportunities Hub\b|(?<!3D )(?<!3D-)\bPrint Hub\b|\bGlobal (?:3D Print|Mill) Hub\b|\bGlobal Opportunities Board\b/i;
  const why = "Will's ruling, 14 Oct 2026: the Global Portal, the 3D Print Hub, the Opportunities Board";
  for (const p of pages) {
    const text = read(p)
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/<style[\s\S]*?<\/style>/gi, "")
      .replace(/<[^>]*>/g, " ");
    const m = text.match(OLD);
    if (m) fail(`${p}: visible copy says "${m[0]}" (${why})`);
    // Titles, meta descriptions and aria-labels are read out too.
    for (const attr of read(p).match(/(?:<title>[^<]*<\/title>|\b(?:content|aria-label|alt)="[^"]*")/g) || []) {
      const a = attr.match(OLD);
      if (a) fail(`${p}: ${attr.slice(0, 50)}... says "${a[0]}" (${why})`);
    }
  }
  for (const p of scripts) {
    const src = read(p).replace(/\/\*[\s\S]*?\*\//g, "");
    for (const line of src.split("\n")) {
      if (/^\s*\/\//.test(line)) continue;
      for (const lit of line.match(/(['"`])(?:(?!\1)[^\\\n]|\\.)*\1/g) || []) {
        if (lit.includes(" ") && OLD.test(lit)) fail(`${p}: copy says "${lit.match(OLD)[0]}" in ${lit.slice(0, 60)} (${why})`);
      }
    }
  }
}

// ---------------------------------------------------------------- the names, 15 December 2026 (plan 110)
// Will, 15 December 2026: there is no Global Portal. There is NexPoint, one
// NexPoint account, and four areas (the 3D Print Hub, the Mill Hub, the
// Opportunities Board and Education); "hubs" are the two hubs alone. "Global
// Portal", "hub account" and "portal" may not come back in anything a visitor
// reads: visible page copy, titles, descriptions and labels, and the string
// literals that read as copy in the shared scripts. URLs, paths, CSS classes,
// keys and the portal@ address keep their spelling.
{
  const GONE = /\bGlobal Portal\b|\bhub accounts?\b|(?<![\w./@#-])portal(?![\w@./-])/i;
  const why = "plan 110: NexPoint, one NexPoint account, the four areas";
  for (const p of pages) {
    const raw = read(p);
    const text = raw
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/<style[\s\S]*?<\/style>/gi, "")
      .replace(/<[^>]*>/g, " ");
    const m = text.match(GONE);
    if (m) fail(`${p}: visible copy says "${m[0]}" (${why})`);
    for (const attr of raw.match(/(?:<title>[^<]*<\/title>|\b(?:content|aria-label|alt|placeholder|title)="[^"]*")/g) || []) {
      const a = attr.match(GONE);
      if (a) fail(`${p}: ${attr.slice(0, 50)}... says "${a[0]}" (${why})`);
    }
  }
  for (const p of scripts) {
    const src = read(p).replace(/\/\*[\s\S]*?\*\//g, "");
    for (const line of src.split("\n")) {
      if (/^\s*\/\//.test(line)) continue;
      for (const lit of line.match(/(['"`])(?:(?!\1)[^\\\n]|\\.)*\1/g) || []) {
        if (lit.includes(" ") && GONE.test(lit)) fail(`${p}: copy says "${lit.match(GONE)[0]}" in ${lit.slice(0, 60)} (${why})`);
      }
    }
  }
}

// ---------------------------------------------------------------- what the portal says it does
// 3 November 2026, before the first launch email: the pages said what the terms
// no longer do. A host's site name is shown to seekers who have accepted the
// terms and contact details are released when the host accepts (Host Agreement
// §2); a hub pick goes straight to the site, with no approval by us; there is no
// founding offer, no routing and no guaranteed volume; the portal is two hubs, a
// board and Education. Visible copy, titles and descriptions. The board is left
// out of the one rule that is true of it: a person does read a board request.
{
  // Plan 102 (R7-10): the count of hubs is caught as a digit too ("4" and
  // "Hubs" in two neighbouring elements read as "4 Hubs" once the tags are
  // spaces), and these two names are also held in the shared scripts, which
  // draw tiles and lines a visitor reads (see the loop under the pages').
  const HUBS_RULE = [/\b(?:Four|4)\s+hubs\b/i, "two hubs, a board and Education"];
  const EDUCATION_RULE = [/\bEducation Hub\b/i, "the part is called Education (Will, 14 Oct 2026)"];
  const CLAIMS = [
    [/(?:names|identities)[^.]{0,60}never (?:appear|published)|identit(?:y|ies)[^.]{0,40}held back/i, "names are shown to seekers who have accepted the terms (Host Agreement §2)"],
    [/\bfirst (?:labs|facilities) to join\b|\bcohort\b/i, "no founding or early-adopter offer (Will, 2 Nov 2026)"],
    [/routed to (?:you|them) first|contracted volume|contracted book of work/i, "no routing and no revenue guarantee (Host Agreement)"],
    HUBS_RULE,
    [/(?<!3D )\bprint capacity\b/i, "say 3D print capacity (Will, 14 Oct 2026)"],
    EDUCATION_RULE,
  ];
  const DESK = /weighs? the fit/i;
  for (const p of pages) {
    const raw = read(p);
    const text = raw
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/<style[\s\S]*?<\/style>/gi, "")
      .replace(/<[^>]*>/g, " ");
    const attrs = (raw.match(/(?:<title>[^<]*<\/title>|\b(?:content|aria-label|alt|placeholder)="[^"]*")/g) || []).join(" ");
    for (const [re, why] of CLAIMS) {
      const m = text.match(re) || attrs.match(re);
      if (m) fail(`${p}: says "${m[0]}" (${why})`);
    }
    if (p !== "opportunities/index.html" && DESK.test(text)) fail(`${p}: says a person weighs the fit (a hub pick goes straight to the site)`);
  }
  // The two names, in the string literals that read as copy in the shared
  // scripts (plan 102, R7-10). The other four rules stay on page text only.
  for (const p of scripts) {
    const src = read(p).replace(/\/\*[\s\S]*?\*\//g, "");
    for (const line of src.split("\n")) {
      if (/^\s*\/\//.test(line)) continue;
      for (const lit of line.match(/(['"`])(?:(?!\1)[^\\\n]|\\.)*\1/g) || []) {
        if (!lit.includes(" ")) continue;
        for (const [re, why] of [HUBS_RULE, EDUCATION_RULE]) {
          const m = lit.match(re);
          if (m) fail(`${p}: copy says "${m[0]}" in ${lit.slice(0, 60)} (${why})`);
        }
      }
    }
  }
}

// ---------------------------------------------------------------- plan 046: the account page
// The account page sends a new account to the four areas as its one next
// step and cross-sells nothing (record B1, B2). Since plan 110 (15 December
// 2026) the button is Go to the home page, where the four areas' doors are.
{
  const page = read("hub/account/index.html");
  if (!/id="goHub" href="\/"/.test(page)) fail("hub/account/index.html: no Go to the home page button at / (plan 046, plan 110)");
  if (!/var HUB_DOOR = '\/';/.test(read("hub/assets/dashboard.js"))) fail("hub/assets/dashboard.js: HUB_DOOR is not the home page (plan 110)");
  if (page.includes('id="more"')) fail("hub/account/index.html: More of the network is gone (plan 046)");
  const dash = read("hub/assets/dashboard.js");
  if (/More of the network|renderMore|loadBriefs|HUB_TILE|opportunities\/briefs/.test(dash)) fail("hub/assets/dashboard.js: the cross-sell is gone (plan 046)");
}

// ---------------------------------------------------------------- descriptions and labels
// The site audit of 5 October 2026 marked two things as errors on the live
// pages. A page a visitor or a link preview can reach says what it is in one
// or two sentences; the link landings (they only make sense with a token)
// and the old portal redirect are left out. And a link or button that carries
// an aria-label hides its icon from assistive technology, or a screen reader
// user hears "lock Global Portal" where the label says "Global Portal".
const NO_DESCRIPTION = new Set(["hub/index.html", "hub/accept.html", "hub/confirm.html", "hub/email.html", "hub/invite.html", "hub/reset.html", "portal/index.html", "sign/index.html"]);
const unescape = (t) => t.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
for (const p of pages) {
  const t = read(p);
  const found = [...t.matchAll(/<meta\s+name="description"\s+content="([^"]*)"\s*\/?>/g)].map((m) => unescape(m[1]));
  if (!NO_DESCRIPTION.has(p)) {
    if (found.length !== 1) fail(`${p}: needs exactly one meta description (found ${found.length})`);
    else if (found[0].length < 110 || found[0].length > 160) fail(`${p}: the meta description is ${found[0].length} characters (110 to 160)`);
    else if (/\bmembers?\b|\bmembership\b/i.test(found[0])) fail(`${p}: the meta description says "member"`);
  }
  const markup = t.replace(/<script[\s\S]*?<\/script>/g, "");
  for (const m of markup.matchAll(/<(a|button)\b[^>]*aria-label="([^"]*)"[^>]*>([\s\S]*?)<\/\1>/g)) {
    for (const icon of m[3].matchAll(/<span[^>]*material-symbols-outlined[^>]*>/g)) {
      if (!/aria-hidden="true"/.test(icon[0])) fail(`${p}: the "${m[2]}" ${m[1] === "a" ? "link" : "button"} has an icon that is not hidden from screen readers`);
    }
  }
}

// ---------------------------------------------------------------- icons
// One subset for the whole site: every page that draws icons loads the same
// stylesheet URL, so the font is cached across pages and no page can miss an
// icon that a shared script injects.
const used = new Set();
const addAll = (re, t, g = 1) => { for (const m of t.matchAll(re)) used.add(m[g]); };
for (const f of [...pages, ...scripts]) {
  const t = read(f);
  addAll(/material-symbols-outlined[^>]*>\s*([a-z0-9_]+)\s*</g, t);
  // names chosen in a template expression: ${cond ? 'a' : 'b'} or ${MAP[key] || 'c'}
  for (const m of t.matchAll(/material-symbols-outlined[^>]*>\$\{([^}]*)\}/g)) {
    addAll(/'([a-z][a-z0-9_]+)'/g, m[1]);
    for (const id of m[1].matchAll(/([A-Z_]{3,})\[/g)) {
      const obj = t.match(new RegExp(id[1] + "\\s*=\\s*\\{([^}]*)\\}"));
      if (obj) addAll(/:\s*'([a-z][a-z0-9_]+)'/g, obj[1]);
    }
  }
  // names passed to a script's own icon helpers
  if (/function icon\(/.test(t)) {
    addAll(/\bicon\('([a-z0-9_]+)'\)/g, t);
    addAll(/\bhead\('([a-z0-9_]+)'/g, t);
    addAll(/\bempty\([^;\n]*,\s*'([a-z0-9_]+)'\)/g, t);
    addAll(/\bicon:\s*'([a-z0-9_]+)'/g, t);
    addAll(/ico \|\| '([a-z0-9_]+)'/g, t);
  }
  // names passed to ms(), the plain icon helper of the account page and the
  // declaration page (plan 106), directly or as a helper's fallback
  if (/function ms\(/.test(t)) {
    addAll(/\bms\('([a-z0-9_]+)'\)/g, t);
    addAll(/\bms\(\w+ \|\| '([a-z0-9_]+)'\)/g, t);
    addAll(/\bplain\([^;\n]*,\s*'([a-z0-9_]+)'\)/g, t);
  }
  // names drawn by a stylesheet rule
  addAll(/content:\s*"([a-z0-9_]+)"[^}]*Material Symbols/g, t);
}
const wanted = [...used].sort();
const links = new Set();
for (const p of pages) {
  const t = read(p);
  const m = t.match(/<link[^>]*href="(https:\/\/fonts\.googleapis\.com\/css2\?family=Material\+Symbols\+Outlined[^"]*)"/);
  const live = stripComments(t.replace(/<style[\s\S]*?<\/style>/g, ""));
  const draws = /material-symbols-outlined/.test(live) || /["'][^"']*hub-account\.js["']/.test(live);
  if (!m) {
    if (draws) fail(`${p}: draws icons but does not load the icon font`);
    continue;
  }
  const url = m[1].replace(/&amp;/g, "&");
  links.add(url);
  const names = (url.match(/[?&]icon_names=([^&]*)/) || [, ""])[1].split(",").filter(Boolean);
  if (!names.length) { fail(`${p}: loads the whole icon font (no icon_names subset)`); continue; }
  if (names.join(",") !== [...names].sort().join(",")) fail(`${p}: icon_names must be sorted alphabetically`);
  const missing = wanted.filter((n) => !names.includes(n));
  if (missing.length) fail(`${p}: the icon subset is missing ${missing.join(", ")}`);
  const extra = names.filter((n) => !used.has(n));
  if (extra.length) fail(`${p}: the icon subset carries unused names: ${extra.join(", ")}`);
}
if (links.size > 1) fail(`the pages load ${links.size} different icon stylesheets; there should be one, so it is cached across pages`);

// ---------------------------------------------------------------- images
function imageSize(file) {
  const b = readFileSync(file);
  if (b[0] === 0x89 && b.toString("ascii", 1, 4) === "PNG") return [b.readUInt32BE(16), b.readUInt32BE(20)];
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i < b.length) {
      if (b[i] !== 0xff) { i += 1; continue; }
      const marker = b[i + 1];
      const len = b.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)];
      i += 2 + len;
    }
  }
  return null;
}
for (const p of pages) {
  const html = read(p).replace(/<script[\s\S]*?<\/script>/gi, "");
  for (const [tag] of html.matchAll(/<img\b[^>]*>/g)) {
    const src = (tag.match(/\bsrc="([^"]+)"/) || [])[1];
    if (!src || src.startsWith("data:")) continue;
    const w = Number((tag.match(/\bwidth="(\d+)"/) || [])[1]);
    const h = Number((tag.match(/\bheight="(\d+)"/) || [])[1]);
    if (!w || !h) { fail(`${p}: <img src="${src}"> has no width and height (the page shifts as it loads)`); continue; }
    if (/^(https?:)?\/\//.test(src)) continue; // a third-party image: sized, but its file is not ours to measure
    const file = join(ROOT, dirname(p), src);
    if (!existsSync(file)) continue; // the links check reports a missing file
    const real = imageSize(file);
    if (real && Math.abs(w / h - real[0] / real[1]) > 0.01) fail(`${p}: <img src="${src}"> is sized ${w}x${h} but the file is ${real[0]}x${real[1]} (wrong shape)`);
  }
}

// ---------------------------------------------------------------- the hub stylesheet
for (const p of pages.filter((x) => x.startsWith("printhub/") || x.startsWith("millhub/"))) {
  const t = read(p);
  if (/insertAdjacentHTML\([^)]*portal\.css/.test(t)) fail(`${p}: the hub stylesheet is injected by a script (it should be a static link)`);
  const sheet = t.match(/<link rel="stylesheet" href="https:\/\/nexpoint\.co\.uk\/hub\/assets\/portal\.css\?v=([\w.-]+)">\s*<link rel="stylesheet" href="https:\/\/nexpoint\.co\.uk\/hub\/assets\/account\.css\?v=([\w.-]+)">/);
  const css = sheet ? sheet.index : -1;
  const font = t.indexOf("https://fonts.googleapis.com/css2");
  if (css < 0) fail(`${p}: no static link to the hub stylesheet, by version, with the account module's sheet straight after it (plan 110)`);
  else if (sheet[1] !== sheet[2]) fail(`${p}: portal.css is at ${sheet[1]} and account.css at ${sheet[2]}; they move together (plan 110)`);
  else if (font >= 0 && css > font) fail(`${p}: the hub stylesheet link should come before the font links`);
  if (!/window\.NP_APEX\s*=/.test(t)) fail(`${p}: window.NP_APEX is gone (portal.js needs it)`);
}

// ---------------------------------------------------------------- the first paint
// 30 October 2026: pages flashed a wrong first frame and then jumped. The browser
// paints whatever it has while it waits for a script it must fetch or recheck, so
// (1) a page that shows its header slot before the account check (no data-np-wall)
// sets data-np-checking first thing in <body>, and draws the slot signed out from
// the start so the links beside it do not move; (2) the inline script that pins a
// page's opening layout runs before any blocking external script in <body>; (3) the
// icon font blocks rather than swaps, so an icon never shows as its name.
for (const p of pages) {
  const t = read(p);
  const body = t.slice(t.indexOf("<body"));
  const slot = body.match(/<span data-np-account-slot>([\s\S]*?)<\/span>/);
  if (slot && !/<body[^>]*data-np-wall/.test(t)) {
    const flag = body.search(/document\.body\.setAttribute\('data-np-checking'/);
    const header = body.search(/<header\b/);
    if (flag < 0 || (header >= 0 && flag > header)) fail(`${p}: data-np-checking is not set before the header is drawn (the signed-out state flashes first)`);
    if (!/data-np-signin/.test(slot[1]) || !/data-np-join/.test(slot[1])) fail(`${p}: the account slot is not drawn signed out in the markup (the header links move when it fills)`);
  }
  const pin = body.search(/classList\.(toggle|add)\('(js-hero-pin|np-swap-on)'/);
  if (pin >= 0) {
    const blocking = [...body.matchAll(/<script\b[^>]*\bsrc="[^"]*"[^>]*>/g)].find((m) => !/\b(defer|async)\b/.test(m[0]));
    if (blocking && blocking.index < pin) fail(`${p}: ${blocking[0]} blocks before the script that pins the opening layout (the page paints unpinned, then jumps)`);
  }
  const icons = t.match(/Material\+Symbols\+Outlined[^"]*/);
  if (icons && !/display=block/.test(icons[0])) fail(`${p}: the icon font should load with display=block (an icon shows as its name until it arrives)`);
}

// ---------------------------------------------------------------- the names people read
// Will's ruling, 8 October 2026 (plan 052 task 3.1): the Account is the company
// and a User is a person signed in. Words people read never say "member(s)" or
// "organisation(s)"; tables, worker error codes, identifiers and classes keep
// their names. Pages: text outside comments, scripts, styles and tags. Scripts:
// string literals that read as copy (they contain a space), except a literal
// compared against a worker error code, which must match the worker exactly.
{
  const WORD = /\b(members?|organisations?)\b/i;
  for (const p of pages) {
    const text = read(p)
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/<style[\s\S]*?<\/style>/gi, "")
      .replace(/<[^>]*>/g, " ");
    const m = text.match(WORD);
    if (m) fail(`${p}: visible copy says "${m[0]}" (Will's ruling, 8 Oct 2026: Account and User)`);
  }
  for (const p of scripts) {
    const src = read(p).replace(/\/\*[\s\S]*?\*\//g, "");
    for (const line of src.split("\n")) {
      if (/^\s*\/\//.test(line)) continue;
      // A code comparison: `x === 'organisation required'` or `code !== "..."`.
      const code = line.replace(/[!=]==?\s*(['"`])[^'"`]*\1/g, "");
      for (const lit of code.match(/(['"`])(?:(?!\1)[^\\\n]|\\.)*\1/g) || []) {
        if (lit.includes(" ") && WORD.test(lit)) fail(`${p}: copy says "${lit.match(WORD)[0]}" in ${lit.slice(0, 60)} (Will's ruling, 8 Oct 2026: Account and User)`);
      }
    }
  }
}

// ---------------------------------------------------------------- no person's name
// Will's ruling, 12 October 2026 (plan 055): never Chris or Will in anything a
// client reads; say NexPoint, or "the NexPoint desk". Same reach as the rule
// above: visible page copy, and the string literals that read as copy in the
// shared scripts. The admin app is internal and outside `pages`. A sentence
// that opens with the verb "Will" trips this too: reword it.
{
  const NAME = /\b(Chris|Will)\b/;
  for (const p of pages) {
    const text = read(p)
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/<style[\s\S]*?<\/style>/gi, "")
      .replace(/<[^>]*>/g, " ");
    const m = text.match(NAME);
    if (m) fail(`${p}: visible copy names "${m[0]}" (Will's ruling, 12 Oct 2026: NexPoint, never a person)`);
  }
  for (const p of scripts) {
    const src = read(p).replace(/\/\*[\s\S]*?\*\//g, "");
    for (const line of src.split("\n")) {
      if (/^\s*\/\//.test(line)) continue;
      for (const lit of line.match(/(['"`])(?:(?!\1)[^\\\n]|\\.)*\1/g) || []) {
        if (lit.includes(" ") && NAME.test(lit)) fail(`${p}: copy names "${lit.match(NAME)[0]}" in ${lit.slice(0, 60)} (Will's ruling, 12 Oct 2026: NexPoint, never a person)`);
      }
    }
  }
}

// ---------------------------------------------------------------- the land mask
// Plan 055: hub/assets/world-map.js carries its own copy of the land mask
// (the pair map and the world map are drawn from the same coastline), so a
// correction to one must land in both. portal.js held the other copy until
// plan 110 retired the Global Portal page and its globe; the home page's
// globe holds it now. The two LAND literals are compared with their spacing
// set aside (the home page's is indented inside its script).
{
  const landOf = (rel) => {
    const t = read(rel);
    const i = t.indexOf("const LAND = [");
    if (i < 0) return null;
    // the matching "];" : the first "];" after the opening, since no row holds one
    const j = t.indexOf("];", i);
    return j < 0 ? null : t.slice(i, j + 2).replace(/\s+/g, "");
  };
  const a = landOf("index.html"), b = landOf("hub/assets/world-map.js");
  if (!a) fail("index.html: the LAND array was not found (plan 055)");
  if (!b) fail("hub/assets/world-map.js: the LAND array was not found (plan 055)");
  if (a && b && a !== b) fail("hub/assets/world-map.js: its LAND mask differs from the home page's; the two copies must stay identical (plan 055)");
  if (/const LAND = \[/.test(read("hub/assets/portal.js"))) fail("hub/assets/portal.js: carries a land mask again; its globe left with the Global Portal page (plan 110)");
  // The find page and the listing form read portal.js's REGIONS map as a
  // global for their country lists; it stays when the globe goes (plan 110).
  for (const f of ["hub/assets/find.js", "hub/assets/listing-form.js"]) {
    if (/\bmap = REGIONS\b/.test(read(f)) && !/^const REGIONS = \{/m.test(read("hub/assets/portal.js")))
      fail(`hub/assets/portal.js: no longer defines REGIONS, which ${f} reads for its country list (plan 110)`);
  }
}

// ---------------------------------------------------------------- the old addresses forward (plan 110)
// 15 December 2026: the Global Portal page is gone. Its address forwards, so
// old emails and links still land: ?signin=1&return=<page> to that page with
// its sign-in box, ?join= and ?signin=1 to the home page, anything else to the
// home page. It is noindex with its canonical at the home page, carries no
// account module and no film, and follows a return only to a NexPoint host.
// The older /portal/ address forwards to the home page too.
{
  const fwd = read("hub/index.html");
  if (!/<meta name="robots" content="noindex/.test(fwd)) fail("hub/index.html: the forwarding page is not noindex (plan 110)");
  if (!fwd.includes('<link rel="canonical" href="https://nexpoint.co.uk/">')) fail("hub/index.html: the forwarding page's canonical is not the home page (plan 110)");
  for (const want of ["location.replace(", "q.get('signin') === '1'", "q.get('join')", "searchParams.set('signin', '1')", "/\\.nexpoint\\.co\\.uk$/"]) {
    if (!fwd.includes(want)) fail(`hub/index.html: the forwarding page is missing ${want} (plan 110)`);
  }
  const fwdLive = fwd.replace(/<!--[\s\S]*?-->/g, "");
  for (const gone of ["hub-account.js", "portal.js", "portal.css", "data-film-tags", "signOverlay"]) {
    if (fwdLive.includes(gone)) fail(`hub/index.html: the forwarding page still carries ${gone} (plan 110)`);
  }
  const old = read("portal/index.html");
  if (!old.includes("https://nexpoint.co.uk/") || /\/hub\//.test(old.replace(/<!--[\s\S]*?-->/g, ""))) fail("portal/index.html: does not forward to the home page (plan 110)");
}

// ---------------------------------------------------------------- one version of a shared script on every page
// 11 November 2026 (the audit's fixes changed hub-account.js, portal.js and
// vocab.js in one pull request): a shared script asked for by version must be
// asked for by the SAME version wherever it is, or a bump that misses a page
// leaves that page running the old file against new ones. hub-account.js
// carries a version on every page that loads it; vocab.js on the find pages.
// A page that asks for either with no version is left alone here (tagging
// every shared file everywhere is the audit's finding 10a-04, after launch).
{
  for (const file of ["hub-account.js", "vocab.js", "portal.css", "portal.js", "account.css"]) {
    const seen = new Map();
    for (const p of pages) {
      const re = new RegExp(file.replace(".", "\\.") + "\\?v=([\\w.-]+)", "g");
      for (const m of read(p).matchAll(re)) seen.set(m[1], (seen.get(m[1]) || []).concat(p));
    }
    if (!seen.size) fail(`${file}: no page asks for it by version (the sweep expected at least one)`);
    if (seen.size > 1) fail(`${file} is asked for at ${seen.size} versions: ` +
      [...seen].map(([v, ps]) => `${v} (${[...new Set(ps)].join(", ")})`).join("; ") + ". One version everywhere it is tagged.");
  }
  // Plan 106 (24 November 2026): the account page, the declaration page, the
  // find form and the listing form changed together, and their scripts read
  // each other's markup (the map's pin cards, the guard on a number box). Each
  // is asked for by version wherever it is loaded, and all by the same one.
  {
    const TOGETHER = ["dashboard.js", "declare.js", "find.js", "listing-form.js", "match-map.js", "typed-numbers.js"];
    const versions = new Map();
    for (const file of TOGETHER) {
      const name = file.replace(".", "\\.");
      for (const p of pages) {
        const live = read(p).replace(/<!--[\s\S]*?-->|\/\*[\s\S]*?\*\//g, "");
        for (const m of live.matchAll(new RegExp("/" + name + "(\\?v=([\\w.-]+))?['\"]", "g"))) {
          if (!m[2]) fail(`${p}: ${file} is asked for with no version (plan 106)`);
          else versions.set(m[2], (versions.get(m[2]) || []).concat(`${file} on ${p}`));
        }
      }
      if (![...versions.values()].flat().some((x) => x.startsWith(file + " on "))) fail(`${file}: no page asks for it (plan 106)`);
    }
    if (versions.size > 1) fail(`the plan 106 scripts are asked for at ${versions.size} versions: ` +
      [...versions].map(([v, xs]) => `${v} (${[...new Set(xs)].join(", ")})`).join("; ") + ". One version everywhere.");
  }
  // Plan 110: the account module draws its box from account.css, so every page
  // that loads hub-account.js loads the sheet too, at the same version.
  for (const p of pages) {
    const js = read(p).match(/hub-account\.js\?v=([\w.-]+)/);
    if (!js) continue;
    const css = read(p).match(/account\.css\?v=([\w.-]+)/);
    if (!css) fail(`${p}: loads hub-account.js but not hub/assets/account.css (plan 110)`);
    else if (css[1] !== js[1]) fail(`${p}: account.css is at ${css[1]} and hub-account.js at ${js[1]}; they move together (plan 110)`);
  }
  /* comments name the file too, so they are set aside before the look for a bare one */
  const bare = pages.filter((p) => /hub-account\.js(?!\?v=)/.test(read(p).replace(/<!--[\s\S]*?-->|\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/[^\n]*/g, "$1")));
  for (const p of bare) fail(`${p}: hub-account.js is asked for with no version`);
}

// ---------------------------------------------------------------- the logo banner (plan 088)
// A name reaches the page only with the operator's confirmation on its line and
// a logo the page can stand straight on the canvas. A JPEG cannot be see-through,
// so it would arrive in the white box the brand forbids; the walk checks the
// corners of whatever else is listed.
{
  const sandbox = { window: {}, document: { getElementById: () => null } };
  vm.runInNewContext(read("assets/logo-banner.js"), sandbox);
  for (const c of sandbox.window.NP_LOGO_BANNER) {
    const what = `assets/logo-banner.js "${c.name}"`;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(c.confirmed || "")) fail(`${what}: no date for the operator's confirmation`);
    /* a name with no logo is set in type; a logo it has keeps to the rule */
    if (c.logo === undefined) continue;
    if (!/^assets\/img\/logos\/[\w.-]+\.(svg|png)$/.test(c.logo || "")) fail(`${what}: the logo must be a transparent SVG or PNG in assets/img/logos/`);
    else if (!existsSync(join(ROOT, c.logo))) fail(`${what}: ${c.logo} is not in the repo`);
  }
  /* the row is on the home page, its script and sheet each asked for by version */
  for (const p of ["index.html"]) {
    const html = read(p);
    if (!/id="logoBanner"/.test(html)) fail(`${p}: the logo banner is not on the page`);
    if (!/assets\/logo-banner\.js\?v=[\w.-]+/.test(html)) fail(`${p}: the logo banner's script is not asked for by version`);
    if (!/assets\/logo-banner\.css\?v=[\w.-]+/.test(html)) fail(`${p}: the logo banner's sheet is not asked for by version`);
  }
}

// ---------------------------------------------------------------- the film tags (plan 088)
// Every tag in assets/film-tags.js is held to its film and its page: a time
// inside the film, words the brand allows, and a link that lands. A tag that
// outlives the page it points at is the thing this catches.
{
  const sandbox = { window: {}, document: { querySelectorAll: () => [] } };
  vm.runInNewContext(read("assets/film-tags.js"), sandbox);
  const films = sandbox.window.NP_FILM_TAGS;
  if (films.portal) fail("assets/film-tags.js: still carries the Global Portal film's tags (plan 110, D12)");
  const FILM_PAGES = { home: "index.html", print: "printhub/index.html", mill: "millhub/index.html", opportunities: "opportunities/index.html" };
  const HOSTS = { "nexpoint.co.uk": "", "printhub.nexpoint.co.uk": "printhub", "millhub.nexpoint.co.uk": "millhub", "opportunities.nexpoint.co.uk": "opportunities" };
  const landsOn = (page, href) => {
    const u = new URL(href, `https://nexpoint.co.uk/${page}`);
    const absolute = /^https:/.test(href);
    const path = absolute ? join(HOSTS[u.hostname] ?? "?", u.pathname) : u.pathname.slice(1);
    return href.startsWith("#") ? page : path.endsWith("/") || path === "" || !path.includes(".") ? join(path, "index.html") : path;
  };
  for (const [key, page] of Object.entries(FILM_PAGES)) {
    const film = films[key];
    if (!film) { fail(`assets/film-tags.js: no tags for ${key}`); continue; }
    const html = read(page);
    if (!html.includes(`data-film-tags="${key}"`)) fail(`${page}: its film does not ask for the ${key} tags`);
    if (!/film-tags\.js\?v=[\w.-]+/.test(html) || !/film-tags\.css\?v=[\w.-]+/.test(html)) fail(`${page}: the film tags' script and sheet are not asked for by version`);
    for (const t of film.tags) {
      const end = t.to === undefined ? film.length : t.to;
      if (!(t.from >= 0 && t.from < end && end <= film.length)) fail(`assets/film-tags.js ${key} "${t.label}": ${t.from} to ${end} is not inside a ${film.length}s film`);
      if (end - t.from < 3.5) fail(`assets/film-tags.js ${key} "${t.label}": up for ${(end - t.from).toFixed(1)}s, too short to read and press`);
      if (/learn more|click here|submit/i.test(t.label)) fail(`assets/film-tags.js ${key}: "${t.label}" is not a specific call to action`);
      const target = landsOn(page, t.href);
      if (!existsSync(join(ROOT, target))) { fail(`assets/film-tags.js ${key} "${t.label}": ${t.href} lands on ${target}, which is not in the repo`); continue; }
      const anchor = t.href.includes("#") ? t.href.split("#")[1] : "";
      if (anchor && !read(target).includes(`id="${anchor}"`)) fail(`assets/film-tags.js ${key} "${t.label}": ${target} has no #${anchor}`);
    }
  }
}

// ---------------------------------------------------------------- plan 102: launch week
// The audit of 17 November 2026 (round 7). Each rule below is one of its
// findings, held so it cannot come back.
{
  // R7-01: a reset asked for an unconfirmed address now sends the confirmation
  // link, so the three pages that speak after "Forgotten your password?" say
  // "a link to set your password", which is true of both kinds of account.
  for (const p of ["assets/hub-account.js", "opportunities/index.html", "hub/reset.html"]) {
    if (read(p).includes("a reset link is on its way")) fail(`${p}: still says "a reset link is on its way"; the words are "a link to set your password is on its way" (plan 102, R7-01)`);
  }
  // R7-02: a first listing sent back for changes says one thing everywhere:
  // "Changes needed", as the email does. The old application form's own line,
  // "This application was not approved this time", is another thing and stays.
  {
    const lf = read("hub/assets/listing-form.js");
    if (!lf.includes("Change your listing and send it back")) fail('hub/assets/listing-form.js: missing "Change your listing and send it back" (plan 102, R7-02)');
    for (const gone of ["This listing was not approved this time", "Edit and resubmit"]) {
      if (lf.includes(gone)) fail(`hub/assets/listing-form.js: still says "${gone}" (plan 102, R7-02)`);
    }
    if (!read("hub/assets/dashboard.js").includes("Listing changes needed")) fail('hub/assets/dashboard.js: missing "Listing changes needed" (plan 102, R7-02)');
  }
  // R7-04: the sign-in box no longer promises "the board matched to your
  // profile" on any page, and the door's box carries the second button a hub
  // page's visitor is offered beside Sign in.
  for (const p of pages) {
    if (read(p).includes("matched to your profile")) fail(`${p}: still says "matched to your profile" (plan 102, R7-04)`);
  }
  if (!read("assets/hub-account.js").includes('id="signCreate"')) fail('assets/hub-account.js: the wall\'s sign-in box has no id="signCreate" button (plan 102, R7-04; plan 110)');
  // R7-06: change of email is limited to five requests a day for each
  // sign-in; the worker's word for the sixth is too_many_today, and the
  // settings page has a sentence for it.
  {
    const people = read("hub/assets/people.js");
    for (const want of ["too_many_today", "You have asked to change your email address five times in the last day."]) {
      if (!people.includes(want)) fail(`hub/assets/people.js: missing "${want}" (plan 102, R7-06)`);
    }
  }
  // R7-07: the launch posts gave nexpoint.co.uk/hub, which forwards to the home
  // page since plan 110. The home page and the three hub pages carry the tags that make LinkedIn, Teams, WhatsApp or email draw
  // the NexPoint picture and a summary, as the home page always has. Each
  // page's preview is its own title and description, word for word, so a page
  // whose title or description changes must change its preview with it. A new
  // public front page needs the block and a row here.
  {
    const PREVIEW = {
      "index.html": "https://nexpoint.co.uk/",
      "printhub/index.html": "https://printhub.nexpoint.co.uk/",
      "millhub/index.html": "https://millhub.nexpoint.co.uk/",
      "opportunities/index.html": "https://opportunities.nexpoint.co.uk/",
    };
    const IMAGE = "https://nexpoint.co.uk/assets/og-image.png";
    if (!existsSync(join(ROOT, "assets", "og-image.png"))) fail("assets/og-image.png: the link preview's picture is not in the repo (plan 102, R7-07)");
    for (const [p, address] of Object.entries(PREVIEW)) {
      const head = read(p).replace(/<!--[\s\S]*?-->/g, "");
      const tags = (attr, key) => [...head.matchAll(new RegExp(`<meta\\s+${attr}="${key}"\\s+content="([^"]*)"\\s*/?>`, "g"))].map((m) => unescape(m[1]));
      const one = (attr, key) => {
        const found = tags(attr, key);
        if (found.length !== 1) fail(`${p}: needs exactly one ${key} tag (found ${found.length}) (plan 102, R7-07)`);
        return found.length === 1 ? found[0] : null;
      };
      const title = unescape(((head.match(/<title>([^<]*)<\/title>/) || [])[1] || "").trim());
      const description = tags("name", "description")[0];
      const ogTitle = one("property", "og:title");
      const ogDescription = one("property", "og:description");
      const ogUrl = one("property", "og:url");
      const card = one("name", "twitter:card");
      if (ogUrl !== null && ogUrl !== address) fail(`${p}: og:url is ${ogUrl}; the page's own address is ${address} (plan 102, R7-07)`);
      if (card !== null && card !== "summary_large_image") fail(`${p}: twitter:card is ${card}, not summary_large_image (plan 102, R7-07)`);
      if (ogTitle !== null && ogTitle !== title) fail(`${p}: og:title is not the page's own title (plan 102, R7-07)`);
      if (ogDescription !== null && ogDescription !== description) fail(`${p}: og:description is not the page's own meta description (plan 102, R7-07)`);
      for (const [attr, key] of [["property", "og:image"], ["name", "twitter:image"]]) {
        const found = tags(attr, key);
        if (found.length !== 1 || found[0] !== IMAGE) fail(`${p}: ${key} must be ${IMAGE}, once (plan 102, R7-07)`);
      }
      for (const [key, want] of [["twitter:title", title], ["twitter:description", description]]) {
        const found = tags("name", key);
        if (found.length !== 1 || found[0] !== want) fail(`${p}: ${key} is not the page's own ${key.split(":")[1]}, once (plan 102, R7-07)`);
      }
    }
  }
}

if (fails.length) {
  console.error(`sweep: ${fails.length} problem(s)`);
  for (const f of fails) console.error("  " + f);
  process.exit(1);
}
console.log(`sweep-ok (${pages.length} pages, ${wanted.length} icons in one subset)`);
