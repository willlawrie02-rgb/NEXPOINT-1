// Code review of 4 October 2026 (launch checklist, Phase 4): three things the
// review found on the public pages, each kept from coming back. Where a
// function can be lifted out of its page and run, it is run; the rest is read.
import { readFileSync, existsSync } from "node:fs";
import { join, dirname, resolve } from "node:path";

const ROOT = resolve(dirname(new URL(import.meta.url).pathname), "..");
const read = (rel) => readFileSync(join(ROOT, rel), "utf8");
const fails = [];
const fail = (msg) => fails.push(msg);

// ---------------------------------------------------------------- the trap field
// The worker drops any request whose company_url is filled. That only works
// where the form has such a field for a bot to fill: the forms a stranger
// may send used to post a hard-coded empty string. And the field must be
// one no browser fills on its own: on 29 October 2026 Chrome filled a trap
// named company_url from a saved address when a real person accepted an
// autofill suggestion, and the worker dropped the registration. So the trap
// is named np_check, its name, id, label and placeholder say nothing
// autofill reads as a website, company or organisation field, and its one
// autocomplete token is one-time-code, which browsers honour and never fill
// from a saved address; each form posts its value as company_url.
const TRAP = /<input[^>]*name="np_check"[^>]*>/;
const AUTOFILL_WORDS = /url|web|site|compan|organi[sz]|business|firm|name|mail|tel|fax|phone|address|street|city|town|post|zip|country|region|state|province|county|locality|org|first|last|surname|user|login|card|cvc|cvv|csc|otp/i;
const formIn = (t, opener) => {
  const from = t.indexOf(opener);
  return from < 0 ? "" : t.slice(from, t.indexOf("</form>", from));
};
const bodyOf = (t, name) => {
  const m = t.match(new RegExp("function " + name + "\\([^)]*\\)\\s*\\{[\\s\\S]*?\\n\\}"));
  return m ? m[0] : "";
};
function trapCheck(where, markup) {
  if (!markup) { fail(`${where}: form not found`); return; }
  const m = markup.match(TRAP);
  if (!m) { fail(`${where} has no trap field (name="np_check") for a bot to fill`); return; }
  const tag = m[0];
  if (!/autocomplete="one-time-code"/.test(tag)) fail(`${where}: the trap's autocomplete token is not one-time-code, so a browser may fill it`);
  for (const attr of ["name", "placeholder", "aria-label"]) {
    const v = (tag.match(new RegExp(`\\b${attr}="([^"]*)"`)) || [])[1] || "";
    if (AUTOFILL_WORDS.test(v)) fail(`${where}: the trap's ${attr} ("${v}") reads as a field autofill fills`);
  }
  // no id: nothing to label it by, and nothing for autofill to read
  if (/\bid="/.test(tag)) fail(`${where}: the trap has an id`);
  if (/<label[^>]*>[^<]*<input[^>]*name="np_check"/.test(markup)) fail(`${where}: the trap sits inside a label`);
  if (!/tabindex="-1"/.test(tag) || !/aria-hidden="true"/.test(tag)) fail(`${where}: the trap is in the tab order or read by assistive technology`);
}
{
  const home = read("index.html");
  trapCheck("index.html: the intro-call form", formIn(home, '<form id="bookForm"'));
  const send = home.slice(home.indexOf("async function submitForm"), home.indexOf("function render()"));
  if (/company_url:\s*''/.test(send)) fail("index.html: the intro-call form posts a hard-coded empty company_url");
  if (!/const trap = e\.target\.querySelector\('\[name="np_check"\]'\)\.value/.test(home)) fail("index.html: the intro-call form does not read the trap field");

  const portal = read("hub/assets/portal.js");
  const forms = [
    ["the desk form", 'introSubmit(event)', "introSubmit"],
    ["the Education sign-up", 'eduSubmit(event)', "eduSubmit"],
  ];
  for (const [what, opener, handler] of forms) {
    const form = formIn(portal, `<form onsubmit="return ${opener}">`);
    if (!TRAP.test(form) && !/\$\{TRAP_FIELD\}/.test(form)) fail(`hub/assets/portal.js: ${what} has no trap field for a bot to fill`);
    const body = bodyOf(portal, handler);
    if (!body) fail(`hub/assets/portal.js: ${handler} was not found`);
    else if (!/company_url:\s*trapValue\(form\)/.test(body)) fail(`hub/assets/portal.js: ${what} does not post the trap field as company_url`);
  }
  trapCheck("hub/assets/portal.js: TRAP_FIELD", (portal.match(/const TRAP_FIELD\s*=\s*'([^\n]*)';/) || ["", ""])[1]);
  if (!/querySelector\('\[name="np_check"\]'\)/.test(portal)) fail("hub/assets/portal.js: trapValue does not read the trap field");

  const account = read("assets/hub-account.js");
  trapCheck("assets/hub-account.js: the register form", formIn(account, '<form data-np-step="2">'));
  if (!/company_url:\s*e\.target\.querySelector\('\[name="np_check"\]'\)\.value/.test(account)) fail("assets/hub-account.js: the register form does not post the trap field as company_url");

  const opps = read("opportunities/index.html");
  trapCheck("opportunities/index.html: the capture form", formIn(opps, '<form onsubmit="event.preventDefault();submitCapture(this)">'));
  if (!/company_url:\s*fd\.get\('np_check'\)\|\|''/.test(opps)) fail("opportunities/index.html: the capture form does not post the trap field as company_url");
  if (!/if\(fd\.get\('np_check'\)\)\s*return showSuccess\(\);/.test(opps)) fail("opportunities/index.html: a filled trap is not dropped");
}

// ---------------------------------------------------------------- the return address
// A return address on localhost is a development allowance. On the live site
// it sent a newly confirmed customer to their own machine.
function returnCheck(file, fnName, call) {
  const t = read(file);
  const m = t.match(new RegExp("function " + fnName + "\\([^)]*\\)\\s*\\{[\\s\\S]*?\\n\\s*\\}"));
  if (!m) { fail(`${file}: ${fnName} was not found`); return; }
  const run = (pageHost, ret) => {
    const location = {
      hostname: pageHost,
      href: `https://${pageHost}/hub/confirm.html`,
      search: "?return=" + encodeURIComponent(ret),
    };
    const local = /^(localhost|127\.0\.0\.1)$/.test(pageHost);
    try {
      return new Function("location", "local", "ret", `${m[0]}; return ${call};`)(location, local, ret);
    } catch (e) { return "threw: " + e.message; }
  };
  const cases = [
    ["nexpoint.co.uk", "https://print.nexpoint.co.uk/find.html", true],
    ["nexpoint.co.uk", "https://nexpoint.co.uk/hub/account.html", true],
    ["nexpoint.co.uk", "https://example.com/", false],
    ["nexpoint.co.uk", "http://localhost:8080/anything", false],
    ["nexpoint.co.uk", "http://127.0.0.1:8080/anything", false],
    ["localhost", "http://localhost:8080/hub/account.html", true],
    // Plan 110: a hand-made link is refused whatever it tries. Plain http is
    // refused off a local preview, and so is any scheme but https, a foreign
    // host, a look-alike host and a host hidden behind a user name.
    ["nexpoint.co.uk", "http://printhub.nexpoint.co.uk/find.html", false],
    ["nexpoint.co.uk", "javascript:alert(document.cookie)", false],
    ["nexpoint.co.uk", "JaVaScRiPt:alert(1)//https://nexpoint.co.uk/", false],
    ["nexpoint.co.uk", "data:text/html,<script>alert(1)</script>", false],
    ["nexpoint.co.uk", "//example.com/", false],
    ["nexpoint.co.uk", "https://nexpoint.co.uk.example.com/", false],
    ["nexpoint.co.uk", "https://evilnexpoint.co.uk/", false],
    ["nexpoint.co.uk", "https://nexpoint.co.uk@example.com/", false],
    ["nexpoint.co.uk", "  javascript:alert(1)", false],
  ];
  for (const [host, ret, allowed] of cases) {
    const got = run(host, ret);
    if (typeof got === "string" && got.startsWith("threw")) { fail(`${file}: ${fnName} ${got}`); return; }
    if (!!got !== allowed) fail(`${file}: ${fnName} on ${host} ${allowed ? "refuses" : "follows"} a return to ${ret}`);
  }
}
returnCheck("hub/confirm.html", "safeReturnTo", "safeReturnTo()");
returnCheck("hub/reset.html", "safeReturnTo", "safeReturnTo()");
returnCheck("assets/hub-account.js", "safeReturn", "safeReturn(ret)");
returnCheck("hub/index.html", "safe", "safe(ret)");
// Plan 110: the two link landings and the forwarding page follow a return only
// through that rule, never by reading the address themselves.
{
  for (const [file, fn] of [["hub/confirm.html", "safeReturnTo"], ["hub/reset.html", "safeReturnTo"], ["hub/index.html", "safe"]]) {
    const t = read(file).replace(/<!--[\s\S]*?-->/g, "");
    const reads = (t.match(/get\('return'\)/g) || []).length;
    if (reads !== 1) fail(`${file}: reads the return address ${reads} times; once, inside ${fn} (plan 110)`);
    else if (!new RegExp("function " + fn + "\\([^)]*\\)\\s*\\{[^}]*get\\('return'\\)|\\b" + fn + "\\(\\w+\\.get\\('return'\\)\\)").test(t)) fail(`${file}: reads the return address outside ${fn} (plan 110)`);
  }
}

// ---------------------------------------------------------------- the password rule
// Plan 093 (14 November 2026): the two pages that take a password say and
// check the live sign-in rule, the same one the worker checks (auth.js
// PASSWORD_MIN, passwordMissingKind): at least 8 characters, with a
// lower-case letter, a capital letter, a number and a symbol. The pages share
// no script, so each carries its own copy; this keeps the copies in step, and
// runs each page's own check on a few passwords.
{
  const RULE = "Use at least 8 characters, with a lower-case letter, a capital letter, a number and a symbol.";
  const cases = [["Walkpassword1", "Add a symbol."], ["walk-password-1", "Add a capital letter."],
    ["Walk-password", "Add a number."], ["WALK-PASSWORD-1", "Add a lower-case letter."], ["Walk-password-1", null]];
  for (const file of ["hub/confirm.html", "hub/reset.html"]) {
    const t = read(file);
    if (!/const MIN_LENGTH = 8;/.test(t)) fail(`${file}: MIN_LENGTH is not 8, the live minimum`);
    if (!t.includes(`const RULE = '${RULE}';`)) fail(`${file}: the rule's sentence is not the agreed one`);
    if (!/minlength="\$\{MIN_LENGTH\}"/.test(t)) fail(`${file}: the boxes' minlength does not follow MIN_LENGTH`);
    const from = t.indexOf("const SYMBOLS");
    const to = t.indexOf("/* The sign-in service's own refusal");
    if (from < 0 || to < 0) { fail(`${file}: the rule's check was not found`); continue; }
    let got;
    try {
      got = new Function(t.slice(from, to) + "\nreturn (pw) => missingKindLine(pw);")();
    } catch (e) { fail(`${file}: the rule's check does not run (${e.message})`); continue; }
    for (const [pw, want] of cases) {
      const line = got(pw);
      if (line !== want) fail(`${file}: ${pw} gives ${JSON.stringify(line)}, not ${JSON.stringify(want)}`);
    }
  }
}

// ---------------------------------------------------------------- the resend that failed
// The worker answers send_failed when the email provider refuses the message.
// The page has words of its own for it, and gives the button back.
{
  const t = read("hub/assets/dashboard.js");
  const m = t.match(/function resendIntro\(btn\) \{[\s\S]*?\n  \}/);
  const generic = (t.match(/var GENERIC_ERROR = '([^']*)'/) || [])[1];
  if (!m) fail("hub/assets/dashboard.js: resendIntro was not found");
  else {
    const said = [];
    let given = false;
    const btn = { getAttribute: () => "7", disabled: false, textContent: "Send it again" };
    const resend = new Function("post", "el", "busy", "say", "isNotBuilt", "GENERIC_ERROR", `${m[0]}; return resendIntro;`)(
      () => Promise.resolve({ error: "send_failed" }),
      () => ({}),
      () => () => { given = true; },
      (node, text, bad) => said.push([text, !!bad]),
      (d) => d && d.error === "http_404",
      generic,
    );
    resend(btn);
    await new Promise((r) => setTimeout(r, 0));
    const [text, bad] = said[0] || ["", false];
    if (!text) fail("hub/assets/dashboard.js: a failed resend says nothing");
    else {
      if (/^Sent again/.test(text)) fail('hub/assets/dashboard.js: a failed resend still says "Sent again."');
      if (text === generic || /^That did not go through/.test(text)) fail("hub/assets/dashboard.js: send_failed has no words of its own (the general message is shown)");
      if (!bad) fail("hub/assets/dashboard.js: the send_failed message is not marked as a failure");
      if (text.includes("—")) fail("hub/assets/dashboard.js: an em-dash in the send_failed message");
    }
    if (!given) fail("hub/assets/dashboard.js: the button is not given back after send_failed");
  }
}

// ---------------------------------------------------------------- plan 095: the pages a signed-in company uses
// The audit of 14 November 2026 found three faults on them. The account page
// told a paused host its listing was live, and told a host hidden for an
// unpaid membership invoice to email and "we will put it back"; the listing
// form dropped a material that was typed and not clicked; and the host had no
// button to send the introduction email again when it did not go.
// listingNotice is lifted out and every row of the plan's table is run; the
// rest is read.
{
  const dash = read("hub/assets/dashboard.js");
  const ta = read("hub/assets/typeahead.js");
  const lf = read("hub/assets/listing-form.js");

  if (dash.includes("we will put it back")) fail('hub/assets/dashboard.js: still says "we will put it back" (plan 095)');
  for (const want of ["NexPoint has paused your listing", "View invoice and pay", "Send the introduction email again"]) {
    if (!dash.includes(want)) fail(`hub/assets/dashboard.js: missing "${want}" (plan 095)`);
  }
  for (const want of ["commitMultiOnBlur", "pending:"]) {
    if (!ta.includes(want)) fail(`hub/assets/typeahead.js: missing "${want}" (plan 095)`);
  }
  for (const want of ["leftoverIn(", "TA[k].commit()"]) {
    if (!lf.includes(want)) fail(`hub/assets/listing-form.js: missing "${want}" (plan 095)`);
  }

  // No em-dash in any line that carries the plan's new words.
  const NEW_WORDS = [
    [dash, "hub/assets/dashboard.js", ["paused your listing", "hidden from the hubs", "embership invoice", "Paid already?",
      "Hidden from search for now", "did not go", "has not gone yet", "is on its way", "Send the introduction email again",
      "already been answered and its email has gone", "could not check that just now"]],
    [lf, "hub/assets/listing-form.js", ["is not on the", "Select from the list"]],
  ];
  for (const [text, file, marks] of NEW_WORDS) {
    for (const line of text.split("\n")) {
      if (line.includes("—") && marks.some((m) => line.includes(m))) fail(`${file}: an em-dash in the plan 095 words: ${line.trim().slice(0, 80)}`);
    }
  }

  // listingNotice, run on every row of the plan's table.
  const m = dash.match(/function listingNotice\(s\) \{[\s\S]*?\n  \}/);
  if (!m) fail("hub/assets/dashboard.js: listingNotice was not found");
  else {
    const HELLO = "hello@nexpoint.co.uk";
    const API_BASE = "https://api.nexpoint.co.uk";
    const notice = new Function("esc", "fmtDate", "isHost", "HELLO", "API_BASE", `${m[0]}; return listingNotice;`)(
      (x) => String(x == null ? "" : x).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
      (iso) => ({ "2099-12-01": "1 Dec 2099", "2020-01-15": "15 Jan 2020" })[iso] || String(iso),
      (s) => !!s.host,
      HELLO,
      API_BASE,
    );
    const payUrl = `${API_BASE}/membership/pay/` + "ab".repeat(32);
    // A due day far ahead, so the case reads "is due by" whatever day the check runs.
    const inv = { number: "INV-0042", amount_text: "£1,000", due_on: "2099-12-01", pay_url: payUrl };
    const words = (html) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    const payButton = (label) => `<a class="btn btn-primary acct-btn-sm" href="${payUrl}" target="_blank" rel="noopener">${label}</a>`;
    // Will, 7 December 2026: one button, "View invoice and pay", and for an
    // invoice that is simply due nothing else. The number, the amount, the
    // due day and how it is paid (card, or the bank details and the
    // reference) are on the invoice page the button opens, not said twice.
    // The red notice stays for a listing hidden or paused.
    const BUTTON = payButton("View invoice and pay");
    const BANK = { "Account name": "NexPoint Global Limited", "Sort code": "00-00-00", "Account number": "00000000" };
    const byCard = { ...inv, amount_text: "£100", period: "monthly", pay: { method: "card", card_url: "https://buy.stripe.com/test_walk?client_reference_id=org-41" } };
    const byBank = { ...inv, period: "annual", pay: { method: "bank", bank: BANK, reference: "INV-0042" } };
    const PAID = "Paid already? A payment can take a few working days to reach us. Email hello@nexpoint.co.uk if you would like us to check.";
    const JUST_PAID = "Thank you. Your card payment is being recorded, which can take a minute.";
    const PAUSED = "NexPoint has paused your listing, so nobody searching the hubs can see it. Email hello@nexpoint.co.uk and we will tell you why and what happens next.";
    const HIDDEN = "Your listing is hidden from the hubs because membership invoice INV-0042 for £1,000 is unpaid. Nothing has been deleted, and your listing comes back once the payment reaches us.";
    const rows = [
      ["paused by NexPoint", { host: true, pausedByDesk: true, hiddenUnpaid: false, invoice: null }, PAUSED, false, true],
      ["paused, with an invoice that is only due", { host: true, pausedByDesk: true, hiddenUnpaid: false, invoice: inv }, PAUSED, false, true],
      ["unpaid, invoice known", { host: true, pausedByDesk: false, hiddenUnpaid: true, invoice: inv },
        HIDDEN + " View invoice and pay " + PAID, true, true],
      ["unpaid, invoice not known", { host: true, pausedByDesk: false, hiddenUnpaid: true, invoice: null },
        "Your listing is hidden from the hubs because your membership invoice is unpaid. Nothing has been deleted, and your listing comes back once the payment reaches us. The invoice email has the button to pay; email hello@nexpoint.co.uk if you cannot find it.", false, true],
      ["both, invoice known", { host: true, pausedByDesk: true, hiddenUnpaid: true, invoice: inv },
        "Your listing is hidden from the hubs. Membership invoice INV-0042 for £1,000 is unpaid, and NexPoint has also paused your listing, so paying does not bring it back on its own. Email hello@nexpoint.co.uk and we will tell you what happens next. View invoice and pay " + PAID, true, true],
      ["both, invoice not known", { host: true, pausedByDesk: true, hiddenUnpaid: true, invoice: null },
        "Your listing is hidden from the hubs. Your membership invoice is unpaid, and NexPoint has also paused your listing, so paying does not bring it back on its own. Email hello@nexpoint.co.uk and we will tell you what happens next.", false, true],
      // An invoice that is simply due: the button and not a word beside it,
      // whatever its due day and however it is paid.
      ["an invoice that is simply due", { host: true, pausedByDesk: false, hiddenUnpaid: false, invoice: inv }, "View invoice and pay", true, false],
      ["an invoice past its due day", { host: true, pausedByDesk: false, hiddenUnpaid: false, invoice: { ...inv, due_on: "2020-01-15" } }, "View invoice and pay", true, false],
      ["an invoice that is due, with no date", { host: true, pausedByDesk: false, hiddenUnpaid: false, invoice: { ...inv, due_on: null } }, "View invoice and pay", true, false],
      ["due, paid monthly by card", { host: true, pausedByDesk: false, hiddenUnpaid: false, invoice: byCard }, "View invoice and pay", true, false],
      ["due, paid yearly by bank transfer", { host: true, pausedByDesk: false, hiddenUnpaid: false, invoice: byBank }, "View invoice and pay", true, false],
      ["a way to pay the page does not know", { host: true, pausedByDesk: false, hiddenUnpaid: false, invoice: { ...inv, pay: { method: "cheque" } } }, "View invoice and pay", true, false],
      ["due, with a pay link that is not one", { host: true, pausedByDesk: false, hiddenUnpaid: false, invoice: { ...byCard, pay_url: "javascript:alert(1)" } }, "", false, false],
      ["a pay link that is not one", { host: true, pausedByDesk: false, hiddenUnpaid: true, invoice: { ...inv, pay_url: "javascript:alert(1)" } }, HIDDEN, false, true],
      // Follow-up of 14 November: the right path and token on another address draws no button.
      ...["https://elsewhere.example", "https://api.nexpoint.co.uk.elsewhere.example", "http://api.nexpoint.co.uk"].map((origin) =>
        [`a pay link on ${origin}`, { host: true, pausedByDesk: false, hiddenUnpaid: true, invoice: { ...inv, pay_url: `${origin}/membership/pay/` + "ab".repeat(32) } }, HIDDEN, false, true]),
      ["a pay link with more after the token", { host: true, pausedByDesk: false, hiddenUnpaid: true, invoice: { ...inv, pay_url: payUrl + "/x" } }, HIDDEN, false, true],
      ["nothing wrong and no invoice", { host: true, pausedByDesk: false, hiddenUnpaid: false, invoice: null }, "", false, false],
      ["unpaid, paid monthly by card", { host: true, pausedByDesk: false, hiddenUnpaid: true, invoice: byCard },
        "Your listing is hidden from the hubs because membership invoice INV-0042 for £100 is unpaid. Nothing has been deleted, and your listing comes back once the payment reaches us. View invoice and pay " + PAID, true, true],
      ["unpaid, by bank transfer", { host: true, pausedByDesk: false, hiddenUnpaid: true, invoice: byBank }, HIDDEN + " View invoice and pay " + PAID, true, true],
      ["paused by NexPoint, with an invoice that says how it is paid", { host: true, pausedByDesk: true, hiddenUnpaid: false, invoice: byBank }, PAUSED, false, true],
      // Just back from the card page (7 December 2026): the payment is a
      // moment ahead of the worker hearing of it, so the button is held back.
      ["just back from the card page, invoice still shown as due", { host: true, pausedByDesk: false, hiddenUnpaid: false, invoice: byCard, justPaid: true }, JUST_PAID, false, false],
      ["just back from the card page, listing hidden unpaid", { host: true, pausedByDesk: false, hiddenUnpaid: true, invoice: inv, justPaid: true }, HIDDEN + " " + JUST_PAID, false, true],
      ["just back from the card page, paused by NexPoint", { host: true, pausedByDesk: true, hiddenUnpaid: false, invoice: inv, justPaid: true }, PAUSED, false, true],
      ["just back from the card page, nothing owed", { host: true, pausedByDesk: false, hiddenUnpaid: false, invoice: null, justPaid: true }, "", false, false],
      ["not a host", { host: false, pausedByDesk: true, hiddenUnpaid: true, invoice: inv }, "", false, false],
      ["a closed account", { host: true, closed: { at: "2026-11-01" }, pausedByDesk: true, hiddenUnpaid: true, invoice: inv }, "", false, false],
    ];
    for (const [name, s, want, button, alarm] of rows) {
      let html;
      try { html = notice(s); } catch (e) { fail(`hub/assets/dashboard.js: listingNotice threw on "${name}": ${e.message}`); continue; }
      if (words(html) !== want) fail(`hub/assets/dashboard.js: listingNotice, ${name}: reads "${words(html)}"`);
      if (html.includes(BUTTON) !== button) fail(`hub/assets/dashboard.js: listingNotice, ${name}: the View invoice and pay button is ${button ? "missing" : "shown"}`);
      if ((html.match(/<a /g) || []).length !== (button ? 1 : 0)) fail(`hub/assets/dashboard.js: listingNotice, ${name}: draws a link that is not the one button`);
      for (const old of ["Pay the invoice", "View the invoice and pay"]) {
        if (html.includes(old)) fail(`hub/assets/dashboard.js: listingNotice, ${name}: the button has an old label, "${old}"`);
      }
      // Said on the invoice page, so not here: how it is paid, the account to pay, the reference, who takes the card.
      for (const twice of ["Sort code", "Account number", "payment reference", "by card", "by bank transfer", "Stripe", "is due by", "was due on", "waiting to be paid"]) {
        if (html.includes(twice)) fail(`hub/assets/dashboard.js: listingNotice, ${name}: repeats what the invoice page says ("${twice}")`);
      }
      if (/stripe\.com/.test(html)) fail(`hub/assets/dashboard.js: listingNotice, ${name}: the card payment address reached the account page`);
      if (want && html.includes('<div class="acct-notice">') !== alarm) fail(`hub/assets/dashboard.js: listingNotice, ${name}: ${alarm ? "is not shown as a notice" : "is shown as an alarm"}`);
      if (html.includes("—")) fail(`hub/assets/dashboard.js: listingNotice, ${name}: an em-dash`);
    }
    // What the worker sends is escaped before it reaches the page.
    const odd = notice({ host: true, hiddenUnpaid: true, invoice: { ...inv, number: '<b>"x"</b>' } });
    if (odd.includes("<b>")) fail("hub/assets/dashboard.js: listingNotice does not escape the invoice number");
    const oddBank = notice({ host: true, invoice: { ...inv, pay: { method: "bank", bank: { "<i>Name</i>": "<b>x</b>" }, reference: "<u>ref</u>" } } });
    if (/<(b|i|u)>/.test(oddBank)) fail("hub/assets/dashboard.js: listingNotice does not escape the bank details or the reference");
  }

  // The refusals the button for the introduction email can also meet. The
  // button is told apart by data-kind="release"; the offer's button has none.
  const r = dash.match(/function resendIntro\(btn\) \{[\s\S]*?\n  \}/);
  const generic = (dash.match(/var GENERIC_ERROR = '([^']*)'/) || [])[1];
  if (r) {
    for (const [code, starts, isBad, kind] of [
      ["this introduction has already been answered", "This introduction has already been answered and its email has gone.", false, "release"],
      ["email log unavailable", "We could not check that just now.", true, "release"],
      // Follow-up of 14 November: after an attempt that did not go, the worker
      // still answers too_soon for two minutes; nothing was sent, so the
      // introduction email's button must not say "Sent".
      ["too_soon", "We tried a moment ago. Try again in two minutes.", false, "release"],
      ["too_soon", "Sent in the last two minutes.", false, null],
    ]) {
      const said = [];
      const resend = new Function("post", "el", "busy", "say", "isNotBuilt", "GENERIC_ERROR", `${r[0]}; return resendIntro;`)(
        () => Promise.resolve({ error: code }),
        () => ({}),
        () => () => {},
        (node, text, bad) => said.push([text, !!bad]),
        (d) => d && d.error === "http_404",
        generic,
      );
      resend({ getAttribute: (name) => (name === "data-kind" ? kind : "7"), disabled: false, textContent: "Send the introduction email again" });
      await new Promise((done) => setTimeout(done, 0));
      const [text, bad] = said[0] || ["", false];
      const which = kind ? "the introduction email's button" : "the offer's button";
      if (!text.startsWith(starts)) fail(`hub/assets/dashboard.js: "${code}" on ${which} has no words of its own (reads "${text}")`);
      if (kind === "release" && /^Sent/.test(text)) fail(`hub/assets/dashboard.js: "${code}" on ${which} says Sent when nothing was sent`);
      if (bad !== isBad) fail(`hub/assets/dashboard.js: "${code}" is ${isBad ? "not marked" : "marked"} as a failure`);
      if (text.includes("—")) fail(`hub/assets/dashboard.js: an em-dash in the "${code}" message`);
    }
  }
}

// ---------------------------------------------------------------- plan 098: a blank declaration is not a nil return
// The audit of 14 November 2026 found that the page worked out "nothing this
// month" from an empty form: one stray press filed a nil return, and a blank
// row beside a filled one declared nothing for itself without a word. Every
// row is now answered (a value, or its Nothing tick), and a month with no
// orders at all asks once more. declAnswers is lifted out and every row of
// the plan's table is run; the rest is read.
{
  const dash = read("hub/assets/dashboard.js");
  const FILE = "hub/assets/dashboard.js";

  if (dash.includes("nothing_this_month: lines.length === 0")) fail(`${FILE}: the nil flag is still worked out from an empty form (plan 098)`);
  if (!dash.includes('data-act="decl-nil-confirm"')) fail(`${FILE}: the nil return has no confirm button (plan 098)`);
  if (!dash.includes("nothing_for: answers.nothingFor")) fail(`${FILE}: the declaration does not send nothing_for (plan 098)`);
  if (!dash.includes('data-act="decl-change"')) fail(`${FILE}: a sent declaration has no Change this declaration button (plan 098)`);
  if (!dash.includes('data-act="decl-keep"') || !/act === 'decl-keep'\) \{ declReopen = null;/.test(dash))
    fail(`${FILE}: a reopened declaration has no Keep what I sent way back (plan 098)`);
  // A host on two hubs declares each on its own form, so a nil month says which hub it covers.
  for (const [what, re] of [
    ["the nil-return question", /no orders came through any of your ' \+ \(declHubName\(hub\)/],
    ["the confirm button", /'">Confirm no orders' \+ \(declHubName\(hub\)/],
    ["the words after a nil return", /'Sent\. No orders declared' \+ \(declHubName\(hub\)/],
  ]) {
    if (!re.test(dash)) fail(`${FILE}: ${what} does not name the hub (plan 098)`);
  }
  const hubNames = (dash.match(/var HUB_LABEL = (\{[^}]*\})/) || [])[1] || "";
  for (const want of ["print: '3D Print Hub'", "mill: 'Mill Hub'"]) {
    if (!hubNames.includes(want)) fail(`${FILE}: HUB_LABEL does not give ${want} for the declaration words (plan 098)`);
  }

  // The plan's words, each one present and none on a line with an em-dash.
  const WORDS = [
    "One line per introduction. Enter what came through, or tick Nothing where no orders came through. Every introduction needs one or the other.",
    ": enter a value, or tick Nothing if no orders came through.",
    " has figures and a Nothing tick. Clear the figures or untick Nothing.",
    // The nil-return words name the hub the form covers (follow-up of 14 November).
    "You are declaring that no orders came through any of your ",
    "introductions in ",
    ". Your declaration is the record. Confirm it, or go back and enter what came through.",
    "Confirm no orders",
    "Go back to the form",
    "Sent. No orders declared",
    "Every introduction needs an answer: a value, or a tick under Nothing. If you have answered them all, reload the page and declare again.",
    "One introduction has both figures and a Nothing tick. Clear one of them and send again.",
    // Step 6: a sent declaration can be changed until its month is on a statement.
    "Change this declaration",
    "Keep what I sent",
    "You are changing your declaration for ",
    ". What you send now replaces what you sent before, so answer every introduction again.",
    "Sent. Your declaration for ",
    " has been replaced.",
  ];
  for (const want of WORDS) {
    if (!dash.includes(want)) fail(`${FILE}: missing "${want}" (plan 098)`);
  }
  for (const line of dash.split("\n")) {
    if (line.includes("—") && WORDS.some((w) => line.includes(w))) fail(`${FILE}: an em-dash in the plan 098 words: ${line.trim().slice(0, 80)}`);
  }

  // declAnswers, run on every row of the plan's table. It is pure: nothing
  // from the page is handed to it.
  const m = dash.match(/function declAnswers\(rows\) \{[\s\S]*?\n  \}/);
  if (!m) fail(`${FILE}: declAnswers was not found`);
  else {
    const answers = new Function(`${m[0]}; return declAnswers;`)();
    const row = (id, over = {}) => ({ id, ref: "INTRO-000" + id, units: "", value: "", currency: "GBP", nothing: false, ...over });
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const cases = [
      ["one row, all empty, not ticked", [row(7)],
        (a) => a.blocked && a.blocked.why === "blank" && a.blocked.ref === "INTRO-0007" && same(a.lines, []) && same(a.nothingFor, [])],
      ["one row, ticked, empty", [row(7, { nothing: true })],
        (a) => a.blocked === null && same(a.lines, []) && same(a.nothingFor, [7])],
      ["one row, units and no value", [row(7, { units: "3" })],
        (a) => a.blocked && a.blocked.why === "value" && same(a.lines, [])],
      ["one row, a value and a tick", [row(7, { value: "10", nothing: true })],
        (a) => a.blocked && a.blocked.why === "both" && same(a.lines, []) && same(a.nothingFor, [])],
      ["two rows: a value, and a tick", [row(7, { value: "10" }), row(8, { nothing: true })],
        (a) => a.blocked === null && same(a.nothingFor, [8]) &&
          same(a.lines, [{ introduction_id: 7, units: null, value: 10, currency: "GBP" }])],
      ["two rows: a value, and a blank", [row(7, { value: "10" }), row(8)],
        (a) => a.blocked && a.blocked.why === "blank" && a.blocked.ref === "INTRO-0008" && a.blocked.id === 8],
      ["one row, a typed nought, not ticked", [row(7, { value: "0" })],
        (a) => a.blocked === null && same(a.nothingFor, []) &&
          same(a.lines, [{ introduction_id: 7, units: null, value: 0, currency: "GBP" }])],
      // Plan 104 (R7-25): Units is a whole number or empty; a decimal or a minus is refused on the page.
      ["one row, a decimal in Units beside a value", [row(7, { units: "1.5", value: "10" })],
        (a) => a.blocked && a.blocked.why === "units" && a.blocked.ref === "INTRO-0007" && same(a.lines, [])],
      ["one row, a minus in Units beside a value", [row(7, { units: "-3", value: "10" })],
        (a) => a.blocked && a.blocked.why === "units" && same(a.lines, [])],
      ["one row, whole Units and a value", [row(7, { units: "3", value: "10" })],
        (a) => a.blocked === null && same(a.nothingFor, []) &&
          same(a.lines, [{ introduction_id: 7, units: 3, value: 10, currency: "GBP" }])],
    ];
    for (const [name, rows, ok] of cases) {
      let got;
      try { got = answers(rows); } catch (e) { fail(`${FILE}: declAnswers threw on "${name}": ${e.message}`); continue; }
      if (!ok(got)) fail(`${FILE}: declAnswers, ${name}: gives ${JSON.stringify(got)}`);
    }
  }
}

// ---------------------------------------------------------------- Plan 104 (round 7 audit, 17 November 2026)
// Fixes for the first weeks after launch, each kept from coming back. Each
// finding has its own part below; where a function can be lifted out of its
// page and run, it is run, and the rest is read.
{
  const dash = read("hub/assets/dashboard.js");
  const DASH = "hub/assets/dashboard.js";
  // The plan's words in a file: each one present, none on a line with an em-dash.
  const wordsIn = (file, text, words, finding) => {
    for (const want of words) {
      if (!text.includes(want)) fail(`${file}: missing "${want}" (plan 104, ${finding})`);
    }
    for (const line of text.split("\n")) {
      if (line.includes("—") && words.some((w) => line.includes(w))) fail(`${file}: an em-dash in the plan 104 words (${finding}): ${line.trim().slice(0, 80)}`);
    }
  };

  // R7-16: the declaration form says what to do about a currency it does not offer.
  // Plan 106 (D26) offers five currencies (six until 25 November 2026), so the line no longer names three: the
  // account page's own card (kept for the Opportunities Board and for a worker
  // from before plan 106) and the declaration page each carry it.
  wordsIn(DASH, dash, ["If you invoiced in any currency that is not on the list, convert the amount and declare it in US dollars."], "R7-16");
  wordsIn("hub/assets/declare.js", read("hub/assets/declare.js"), ["Invoiced in another currency? Convert the amount and declare it in US dollars."], "R7-16");
  for (const f of [DASH, "hub/assets/declare.js"]) {
    if (read(f).includes("pounds, euros or US dollars")) fail(`${f}: still names three currencies; five are offered (plan 106, D26)`);
  }

  // R7-25: four small slips where a person is told the wrong thing.
  // (c) A decimal or a minus in Units gets words, and is not sent. The three
  // rows for declAnswers sit in the plan 098 table above, where it is lifted out.
  wordsIn(DASH, dash, [
    " as a whole number, such as 12, or leave Units empty.",
    "Units must be a whole number, such as 12. Correct the Units box, or leave it empty, and send again.",
  ], "R7-25");
  if (!dash.includes("'Enter Units for ' + b.ref + ' as a whole number, such as 12, or leave Units empty.'"))
    fail(`${DASH}: the page has no words for a decimal or a minus in Units (plan 104, R7-25)`);
  if (!/line_units_invalid: 'Units must be a whole number/.test(dash)) fail(`${DASH}: line_units_invalid has no words of its own (plan 104, R7-25)`);
  // (a) The reset page ignores a second Enter while the first send is in flight.
  {
    const reset = read("hub/reset.html");
    const from = reset.indexOf("async function setPassword(token){");
    const body = from < 0 ? "" : reset.slice(from, reset.indexOf("\n}", from));
    const guard = body.indexOf("if (!btn || btn.disabled) return;");
    const lock = body.indexOf("btn.disabled = true");
    if (!body) fail("hub/reset.html: setPassword was not found (plan 104, R7-25)");
    else if (guard < 0 || lock < 0 || guard > lock) fail("hub/reset.html: setPassword does not leave when a send is already in flight (plan 104, R7-25)");
  }
  // (b) The invitation page the same.
  {
    const invite = read("hub/assets/invite.js");
    const from = invite.indexOf("function join() {");
    const body = from < 0 ? "" : invite.slice(from, invite.indexOf("\n  }", from));
    const guard = body.indexOf("if (btn.disabled) return;");
    const lock = body.indexOf("btn.disabled = true");
    if (!body) fail("hub/assets/invite.js: join was not found (plan 104, R7-25)");
    else if (guard < 0 || lock < 0 || guard > lock) fail("hub/assets/invite.js: join does not leave when a send is already in flight (plan 104, R7-25)");
  }
  // (d) The sign-in box gets its form back each time it opens. Since plan 110
  // the box is the account module's, and it draws the form afresh each time
  // it opens, so a card that stood in its place never leaves it half wired.
  {
    const ha = read("assets/hub-account.js");
    if (!/A\.openSignIn = function \(\) \{[\s\S]{0,500}?content\(\)\.innerHTML = `\s*<div id="signContent">/.test(ha))
      fail("assets/hub-account.js: openSignIn does not draw the sign-in form afresh (plan 104, R7-25; plan 110)");
    const portalCode = read("hub/assets/portal.js").replace(/\/\*[\s\S]*?\*\//g, "").split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");
    if (/signContent|signOverlay/.test(portalCode)) fail("hub/assets/portal.js: draws a sign-in box of its own again; the account module's is the one (plan 110)");
  }

  // R7-18: a paused or hidden account is not offered buttons the worker always
  // refuses; the page says when it can answer instead. The three functions
  // are pure, so they are lifted out and every row of the plan's table is run.
  {
    const HELD_WORDS = {
      rowHost: "You can answer this introduction once your listing is back on the hubs.",
      rowOther: "This introduction cannot be answered for now. Email hello@nexpoint.co.uk and we will tell you what happens next.",
      oneHost: "1 introduction is waiting for your answer. You can answer it once your listing is back on the hubs.",
      manyHost: "3 introductions are waiting for your answer. You can answer them once your listing is back on the hubs.",
      oneOther: "1 introduction is waiting for your answer, and cannot be answered for now. Email hello@nexpoint.co.uk and we will tell you what happens next.",
      manyOther: "3 introductions are waiting for your answer, and cannot be answered for now. Email hello@nexpoint.co.uk and we will tell you what happens next.",
      noneHost: "Nothing waiting on you. Your listing is not showing on the hubs for now.",
    };
    const lifted = [
      dash.match(/function answersHeld\(s\) \{[\s\S]*?\n  \}/),
      dash.match(/function heldRowWords\(host\) \{[\s\S]*?\n  \}/),
      dash.match(/function heldWaitingWords\(host, n\) \{[\s\S]*?\n  \}/),
    ];
    if (lifted.some((m) => !m)) fail(`${DASH}: answersHeld, heldRowWords or heldWaitingWords was not found (plan 104, R7-18)`);
    else {
      let fns = null;
      try {
        fns = new Function(`${lifted.map((m) => m[0]).join("\n")}; return { answersHeld, heldRowWords, heldWaitingWords };`)();
      } catch (e) { fail(`${DASH}: the held functions could not be lifted out: ${e.message} (plan 104, R7-18)`); }
      if (fns) {
        const cases = [
          ["answersHeld, paused by the desk", () => fns.answersHeld({ pausedByDesk: true }), true],
          ["answersHeld, hidden for an unpaid invoice", () => fns.answersHeld({ hiddenUnpaid: true }), true],
          ["answersHeld, neither", () => fns.answersHeld({}), false],
          ["answersHeld, no site", () => fns.answersHeld(null), false],
          ["answersHeld, a closed account", () => fns.answersHeld({ pausedByDesk: true, closed: { at: "x" } }), false],
          ["heldRowWords, a host", () => fns.heldRowWords(true), HELD_WORDS.rowHost],
          ["heldRowWords, no listing", () => fns.heldRowWords(false), HELD_WORDS.rowOther],
          ["heldWaitingWords, a host, one", () => fns.heldWaitingWords(true, 1), HELD_WORDS.oneHost],
          ["heldWaitingWords, a host, three", () => fns.heldWaitingWords(true, 3), HELD_WORDS.manyHost],
          ["heldWaitingWords, no listing, one", () => fns.heldWaitingWords(false, 1), HELD_WORDS.oneOther],
          ["heldWaitingWords, no listing, three", () => fns.heldWaitingWords(false, 3), HELD_WORDS.manyOther],
          ["heldWaitingWords, a host, none", () => fns.heldWaitingWords(true, 0), HELD_WORDS.noneHost],
          ["heldWaitingWords, no listing, none", () => fns.heldWaitingWords(false, 0), ""],
        ];
        for (const [name, run, want] of cases) {
          let got;
          try { got = run(); } catch (e) { fail(`${DASH}: ${name} threw: ${e.message} (plan 104, R7-18)`); continue; }
          if (got !== want) fail(`${DASH}: ${name}: gives ${JSON.stringify(got)}, want ${JSON.stringify(want)} (plan 104, R7-18)`);
        }
      }
    }
    if (!dash.includes("answerable(i) && !held")) fail(`${DASH}: Accept and Decline are still drawn for an account that cannot answer (plan 104, R7-18)`);
    if (!dash.includes("showResend && !held && i.stage === 'awaiting_acceptance'")) fail(`${DASH}: Send the email again is still drawn for an account that cannot answer (plan 104, R7-18)`);
    // None of the seven sentences, as the page's code writes them, sits on a line with an em-dash.
    const PARTS = [
      HELD_WORDS.rowHost, HELD_WORDS.rowOther, HELD_WORDS.noneHost,
      "1 introduction is waiting for your answer", " introductions are waiting for your answer",
      " once your listing is back on the hubs.",
      ", and cannot be answered for now. Email hello@nexpoint.co.uk and we will tell you what happens next.",
    ];
    for (const line of dash.split("\n")) {
      if (line.includes("—") && PARTS.some((w) => line.includes(w))) fail(`${DASH}: an em-dash in the plan 104 words (R7-18): ${line.trim().slice(0, 80)}`);
    }
  }

  // R7-20: a repeat pick and an eleventh request in a day are refused by the
  // worker; the find page has words for each of its three new answers.
  wordsIn("hub/assets/find.js", read("hub/assets/find.js"), [
    "You have already asked this company, and it has not answered yet.",
    "You already have an introduction with this company",
    "which is the most allowed in a day.",
    "We could not check that just now. Try again in a minute",
  ], "R7-20");

  // R7-21: the home page does not wait for the visitor tracking company. Its
  // tag sits at the foot, after the page's own inline script, never in the
  // head; and the header and footer logo is the small file, not the 2,362
  // pixel original.
  {
    const home = read("index.html");
    const headEnd = home.indexOf("</head>");
    const TRACKER = "365-syndicate";
    if (headEnd < 0) fail("index.html: no </head> found (plan 104, R7-21)");
    else {
      if (home.slice(0, headEnd).includes(TRACKER)) fail("index.html: the tracking tag is in the head, where a slow answer holds up the whole page (plan 104, R7-21)");
      const body = home.slice(headEnd);
      const tags = [...body.matchAll(/<script\b[^>]*>/g)].filter((m) => m[0].includes(TRACKER));
      const inline = [...body.matchAll(/<script>/g)];
      const lastInline = inline.length ? inline[inline.length - 1].index : -1;
      if (tags.length !== 1) fail(`index.html: the body holds ${tags.length} tracking scripts, want exactly one (plan 104, R7-21)`);
      else if (lastInline < 0 || tags[0].index < lastInline) fail("index.html: the tracking script is not after the page's last inline script (plan 104, R7-21)");
    }
    if (/<img\b[^>]*\bsrc="assets\/nexpoint-logo\.png"/.test(home)) fail("index.html: an image still loads the full-size logo (plan 104, R7-21)");
    const small = join(ROOT, "assets/nexpoint-logo-156.png");
    if (!existsSync(small)) fail("assets/nexpoint-logo-156.png is missing (plan 104, R7-21)");
    else {
      // A PNG's width is bytes 16 to 19, as check/sweep.mjs's imageSize reads it.
      const png = readFileSync(small);
      const isPng = png.length > 24 && png.readUInt32BE(0) === 0x89504e47;
      const width = isPng ? png.readUInt32BE(16) : 0;
      if (!isPng) fail("assets/nexpoint-logo-156.png is not a PNG (plan 104, R7-21)");
      else if (width > 400) fail(`assets/nexpoint-logo-156.png is ${width} pixels wide, want 400 or less (plan 104, R7-21)`);
    }
  }

  // R7-26: the front page may be listed by search engines (the D29 gate is
  // met at the launch). Since plan 110 (15 December 2026) that is the home
  // page alone: the old Global Portal address forwards to it, noindex, with
  // its canonical there. Every hub page keeps noindex.
  {
    if (/<meta\b[^>]*name="robots"[^>]*noindex/.test(read("index.html"))) fail("index.html: the front page carries noindex (plan 104, R7-26)");
    const door = read("hub/index.html");
    if (!/<meta\b[^>]*name="robots"[^>]*noindex/.test(door)) fail("hub/index.html: the forwarding page is not noindex (plan 110)");
    const canon = [...door.matchAll(/<link\b[^>]*rel="canonical"[^>]*>/g)];
    if (canon.length !== 1) fail(`hub/index.html: ${canon.length} canonical links, want exactly one (plan 110)`);
    else {
      const href = (canon[0][0].match(/\bhref="([^"]*)"/) || [])[1] || "";
      if (href !== "https://nexpoint.co.uk/") fail(`hub/index.html: the canonical address is "${href}", want https://nexpoint.co.uk/ (plan 110)`);
    }
    if (/nexpoint\.co\.uk\/hub\/</.test(read("sitemap.xml"))) fail("sitemap.xml: still lists the old Global Portal address (plan 110)");
    for (const page of [
      "hub/account/index.html", "hub/account/settings/index.html",
      "printhub/index.html", "printhub/find.html", "printhub/offer.html",
      "millhub/index.html", "millhub/find.html", "millhub/offer.html",
      "opportunities/index.html",
    ]) {
      if (!read(page).includes("noindex")) fail(`${page}: this page has lost its noindex (plan 104, R7-26)`);
    }
  }
}

// ---------------------------------------------------------------- Plan 106: the account page, the declaration page, the find form
// Will's demo notes of 19 November 2026 and the decisions since (D26, D27).
// Each rule is one of the plan's own: where a function can be lifted out of
// its file and run, it is run, and the rest is read.
{
  const DASH = "hub/assets/dashboard.js", DECL = "hub/assets/declare.js", FIND = "hub/assets/find.js";
  const dash = read(DASH), decl = read(DECL), find = read(FIND);
  const declPage = read("hub/account/declare/index.html"), acctPage = read("hub/account/index.html");
  const code = (t) => t.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");

  // D26: five currencies since 25 November 2026 (shekels dropped), the same five
  // on the account page and the declaration page.
  const SIX = "['GBP', 'EUR', 'USD', 'CAD', 'AUD']";
  for (const [f, t] of [[DASH, dash], [DECL, decl]]) {
    const m = t.match(/var CURRENCIES = (\[[^\]]*\]);/);
    if (!m || m[1] !== SIX) fail(`${f}: CURRENCIES is ${m ? m[1] : "not found"}; plan 106 (D26) offers GBP, EUR, USD, CAD and AUD (shekels dropped 25 November 2026)`);
  }
  // money(), lifted out: each of the six has its own sign, and a currency the
  // page does not know keeps its code, never "undefined".
  {
    const m = dash.match(/function money\(amount, currency\) \{[\s\S]*?\n  \}/);
    if (!m) fail(`${DASH}: money was not found`);
    else {
      const money = new Function(`${m[0]}; return money;`)();
      for (const [cur, want] of [["GBP", "£1,234.50"], ["EUR", "€1,234.50"], ["USD", "US$1,234.50"], ["CAD", "CA$1,234.50"],
        ["AUD", "A$1,234.50"], ["ILS", "₪1,234.50"], ["NZD", "NZD 1,234.50"], ["", "1,234.50"]]) {
        const got = money(1234.5, cur);
        if (got !== want) fail(`${DASH}: money(1234.5, "${cur}") reads "${got}", not "${want}" (plan 106, D26)`);
      }
    }
  }

  // D27: a host is never shown a strike. The word is in nothing a visitor can
  // read on the hub's pages or in the scripts that draw them, and the account
  // page reads no list of them from the summary.
  for (const f of [DASH, DECL, FIND, "hub/assets/listing-form.js", "hub/assets/match-map.js", "hub/assets/portal.js", "assets/hub-account.js",
    "hub/account/index.html", "hub/account/declare/index.html", "hub/account/settings/index.html",
    "printhub/index.html", "printhub/find.html", "printhub/offer.html", "millhub/index.html", "millhub/find.html", "millhub/offer.html"]) {
    const t = f.endsWith(".js") ? code(read(f)) : read(f).replace(/<!--[\s\S]*?-->/g, "");
    if (/strike/i.test(t)) fail(`${f}: says "strike"; a host is never shown one (plan 106, D27)`);
  }
  if (/open_strikes/.test(code(dash))) fail(`${DASH}: still reads open_strikes from the summary (plan 106, D27)`);
  if (!dash.includes("'Follow-through: '")) fail(`${DASH}: the follow-through score line has gone; a host still sees its score (plan 106, D27)`);

  // CONTRACT 3: a page never writes a clock day. Every date on these pages is
  // the worker's (declare_by, sent_at, an invoice's dates).
  for (const [f, t] of [[DASH, code(dash)], [DECL, code(decl)], ["hub/account/declare/index.html", declPage], ["hub/account/index.html", acctPage]]) {
    const m = t.match(/\b(?:on|by|from|before|after) the (?:\d{1,2}(?:st|nd|rd|th)\b|(?:first|third|tenth|fifteenth|sixteenth)(?= of\b| day\b))|\b\d{1,2}(?:st|nd|rd|th) of (?:the|each|every) month\b/i);
    if (m) fail(`${f}: writes a clock day ("${m[0]}"); the page reads the worker's dates (plan 106, CONTRACT 3)`);
  }
  for (const want of ["m.declare_by", "DECLARE_PAGE = 'declare/'"]) {
    if (!dash.includes(want)) fail(`${DASH}: missing ${want} (plan 106)`);
  }

  // CONTRACT 4: the notice's sentences, word for word, and no em-dash.
  for (const want of [
    "Introduction approved",
    "'You and ' + esc(company) + ' have been introduced.'",
    "<b>Check your email inbox.</b> We have sent one email to you both, with each other\\'s details. Reply to all to carry on.",
    "', please declare '",
    " orders on your account page each month, which keeps your listing in good standing.",
    "Back to my account",
  ]) {
    if (!dash.includes(want)) fail(`${DASH}: the "Introduction approved" notice is missing ${want} (plan 106, CONTRACT 4)`);
  }

  // The card keeps round 7's two rules (plan 104, R7-18; plan 095): a paused or
  // hidden host is drawn no answer, and an introduction email that did not go
  // can be sent again from the card.
  {
    const m = dash.match(/function introCard\(i, offer, tag, months, held, host\) \{[\s\S]*?\n  \}/);
    if (!m) fail(`${DASH}: introCard(i, offer, tag, months, held, host) was not found (plan 106)`);
    else {
      if (!/var canAnswer = answerable\(i\) && !held;/.test(m[0])) fail(`${DASH}: the introduction card draws Accept for a paused or hidden host (plan 104, R7-18)`);
      if (!m[0].includes("heldRowWords(host)")) fail(`${DASH}: the introduction card does not say when a held host can answer (plan 104, R7-18)`);
      if (!m[0].includes('data-kind="release"')) fail(`${DASH}: the introduction card cannot send the introduction email again (plan 095)`);
    }
    if (!/introCard\(i, offerBy\[i\.id\], tag, months, held, host\)/.test(dash)) fail(`${DASH}: the introduction card is not told whether the host is held (plan 104, R7-18)`);
  }
  // "Introduced customers" has gone, with the function that worded it.
  for (const gone of ["Introduced customers", "relationshipLine"]) {
    if (code(dash).includes(gone)) fail(`${DASH}: still has ${gone} (plan 106, W1)`);
  }

  // The declaration page (D2, D10, C5; plan 098; R7-25's place): value only,
  // typed into a text box, every introduction answered, a nil month confirmed.
  if (/\bunits\b/.test(code(decl).replace(/No units/g, ""))) fail(`${DECL}: the declaration page still knows units; it asks for the value only (plan 106, D2)`);
  if (!decl.includes('<input type="text" inputmode="decimal"')) fail(`${DECL}: the value is not a text box with a decimal keypad (plan 106, W5.2)`);
  if (/type="number"/.test(decl) || /type="number"/.test(declPage)) fail(`${DECL}: a number box on the declaration page (plan 106, W5.2)`);
  if (!decl.includes("nothing_for: ls.filter(isNil).map(idOf)")) fail(`${DECL}: a "No revenue" line is not named in nothing_for (plan 098)`);
  for (const want of [
    "Send this declaration", "Send a nil return", "Go back",
    'Type a value on each line, or tick "No revenue".',
    "This month has already been sent. To change it, talk to the desk.",
    'Every introduction needs an answer: a value, or a tick under "No revenue". If you have answered them all, reload the page and declare again.',
    "post('/declarations', b)",
  ]) {
    if (!decl.includes(want)) fail(`${DECL}: missing "${want}" (plan 106)`);
  }
  for (const [f, t] of [[DECL, decl], [DASH, dash], ["hub/account/declare/index.html", declPage]]) {
    if (/>\s*Submit\b|'Submit\b|"Submit\b/.test(t)) fail(`${f}: a button says Submit (plan 106, C5)`);
  }
  // parseValue and feeOf, lifted out and run on the plan's table (Table 4)
  // and on what a host might type that is not a value.
  {
    const pv = decl.match(/function parseValue\(raw\) \{[\s\S]*?\n  \}/), fo = decl.match(/function feeOf\(p, rate\) \{[\s\S]*?\n  \}/);
    if (!pv || !fo) fail(`${DECL}: parseValue or feeOf was not found`);
    else {
      const parse = new Function(`${pv[0]}; return parseValue;`)(), fee = new Function(`${fo[0]}; return feeOf;`)();
      for (const [raw, want] of [["3848", 384800], ["3,848", 384800], ["4,056.00", 405600], ["3666.5", 366650], ["0", 0], ["0.01", 1],
        ["1,234,567.89", 123456789], ["", null], [" ", null], ["-5", null], ["12.345", null], ["1,23", null], ["abc", null], ["1e3", null], ["£40", null]]) {
        const got = parse(raw);
        if (got !== want) fail(`${DECL}: parseValue("${raw}") gives ${got}, not ${want}`);
      }
      for (const [p, rate, want] of [[384800, 0.06, 23088], [405600, 0.05, 20280], [366650, 0.04, 14666], [331200, 0.06, 19872],
        [1, 0.06, 0], [8, 0.06, 0], [9, 0.06, 1], [25, 0.02, 1], [0, 0.06, 0], [100000, 0, 0]]) {
        const got = fee(p, rate);
        if (got !== want) fail(`${DECL}: feeOf(${p}, ${rate}) gives ${got}, not ${want}`);
      }
    }
  }

  // The find form (W5): the guard is in each form's chain before its module,
  // a named site's pin and card carry its company, and the seeker is told its
  // company's name is shown (D12).
  for (const page of ["printhub/find.html", "millhub/find.html", "printhub/offer.html", "millhub/offer.html"]) {
    const t = read(page);
    const guard = t.indexOf("/hub/assets/typed-numbers.js?v="), mod = Math.max(t.indexOf("/hub/assets/find.js?v="), t.indexOf("/hub/assets/listing-form.js?v="));
    if (guard < 0 || mod < 0 || guard > mod) fail(`${page}: typed-numbers.js is not loaded before the form's own module (plan 106, W5.2)`);
  }
  for (const [f, t, wants] of [
    [FIND, find, ["NPTypedNumbers.guard(el('findForm'))", "It sees your company\\'s name with your request. Contact details are exchanged only once it accepts.",
      "company: companyOf(c) || null", "notes_own: notes || null"]],
    ["hub/assets/listing-form.js", read("hub/assets/listing-form.js"), ["NPTypedNumbers.guard(body())"]],
    ["hub/assets/typed-numbers.js", read("hub/assets/typed-numbers.js"), ["window.NPTypedNumbers = { guard: guard }"]],
  ]) {
    for (const want of wants) if (!t.includes(want)) fail(`${f}: missing ${want} (plan 106, W5)`);
  }
  // W4: no hub page promises that a seeker's name is kept back.
  for (const page of ["printhub/index.html", "millhub/index.html", "printhub/find.html", "millhub/find.html"]) {
    const m = read(page).replace(/<!--[\s\S]*?-->/g, "").match(/keeps? your name back|your name is (?:never|not) (?:shown|shared)|without (?:your|a) name/i);
    if (m) fail(`${page}: says "${m[0]}"; the site a seeker picks sees its company's name (plan 106, D12)`);
  }
  if (!read("millhub/index.html").includes("It sees your company's name with your request")) fail("millhub/index.html: does not say the cell sees the company's name (plan 106, W4)");
  for (const page of ["printhub/find.html", "millhub/find.html"]) {
    if (!read(page).includes("it sees your company's name with your request. It has 14 days to answer. Your contact details are exchanged only once it accepts."))
      fail(`${page}: the form's hint does not say the site sees the company's name, and contact details only on acceptance (plan 106, W4)`);
  }
}

// ---------------------------------------------------------------- an invited lab goes live and pays (3 December 2026)
// A lab NexPoint invited sends its first listing and it goes live and is
// invoiced at once; a lab that found the form by itself still waits for the
// review. The words of both routes are held here, with the one address the
// form takes from an answer and makes a link of (the card payment page) run against the
// addresses that must not pass. No button says Submit.
{
  const LF = "hub/assets/listing-form.js";
  const lf = read(LF);
  for (const want of ["Send your listing for review", "Send your listing and go live",
    "Choose one. Nothing is charged until we approve your listing.",
    // Will's words for the form, 7 December 2026
    "Choose one. Your listing goes live when you send this form, and you pay your first invoice on the next step.",
    "NexPoint invited you to host, so your listing goes live when you send this form. You pay your first invoice on the next step.",
    "'paid by card'", "'paid by bank transfer'",
    // the pay step the form turns into (7 December 2026)
    "Pay your first invoice", "'Thank you. Your listing goes live on ' + HUB_NAME + ' straight away.'",
    "'Thank you. Your listing is live on ' + HUB_NAME + '.'",
    "This is taking longer than usual. We will email you as soon as it is live.",
    "d.going_live !== true", "'&invoice=1'",
    "Your membership is £100 a month, paid by card.", "Set up your monthly card payment", 'id="goingLiveCard"',
    "Card payments are taken securely by Stripe.", "Outside the UK, the card page may show this in your own currency; we receive £100.", "Open your account page",
    // a yearly lab is told its invoice is being emailed (8 December 2026)
    "' is being emailed to you. '", "'You can also pay it from your account page: choose View invoice and pay.'",
    'id="goingLiveEmailed"',
    "d.auto_approve === true", "d.going_live === true", "d.invited === true"]) {
    if (!lf.includes(want)) fail(`${LF}: missing "${want}" (invited labs, 3 and 7 December 2026)`);
  }
  // No waiting words on the pay step, and nothing that says the lab was approved.
  for (const gone of ["Your listing is going live", "This page will say when it is live.", "is on its way by email",
    "your first invoice is raised", "Use your invoice number as the reference.",
    // no bank details and no reference on the pay step (8 December 2026)
    "goingLiveRef", "goingLiveBank", "by bank transfer, in pounds, to this account.", "Your invoice number."]) {
    if (lf.includes(gone)) fail(`${LF}: still says "${gone}" (the form turns into the pay step, 7 December 2026)`);
  }
  for (const gone of ["Submit your listing", ">Submit<", "'Submit'"]) {
    if (lf.includes(gone)) fail(`${LF}: still says "${gone}" (no button says Submit)`);
  }
  const m = lf.match(/function cardUrl\(pay\) \{[\s\S]*?\n  \}/);
  if (!m) fail(`${LF}: cardUrl was not found`);
  else {
    const cardUrl = new Function(`${m[0]}; return cardUrl;`)();
    for (const good of ["https://buy.stripe.com/test_walk", "https://buy.stripe.com/test_walk?client_reference_id=org-41"]) {
      if (cardUrl({ card_url: good }) !== good) fail(`${LF}: cardUrl turns away the card payment page ${good}`);
    }
    for (const bad of ["http://buy.stripe.com/x", "https://buy.stripe.com.elsewhere.example/x", "https://stripe.com/x", "https://checkout.stripe.com/x",
      "https://elsewhere.example/https://buy.stripe.com/", "javascript:alert(1)", " https://buy.stripe.com/x", "https://buy.stripe.com", "", null, 7, {}]) {
      let got;
      try { got = cardUrl({ card_url: bad }); } catch (e) { fail(`${LF}: cardUrl threw on ${JSON.stringify(bad)}`); continue; }
      if (got !== "") fail(`${LF}: cardUrl lets ${JSON.stringify(bad)} through`);
    }
    for (const none of [null, undefined, {}]) {
      try { if (cardUrl(none) !== "") fail(`${LF}: cardUrl makes an address of nothing`); } catch (e) { fail(`${LF}: cardUrl threw with no pay`); }
    }
  }
  // Invited labs paid from a given date (plan: paid from 1 March 2027): the form's step.
  for (const want of ["Choose one. Your listing goes live when you send this form. Your membership starts on ",
    "' and nothing is charged before then.'", "NexPoint invited you to host, so your listing goes live when you send this form. Your membership starts on ",
    "'Set up your monthly card payment'", "Your membership starts on ", ". Nothing is taken today: your card is charged £100 on ",
    "', then each month.'", 'id="goingLiveSetup"', "Your card is set up. Your first payment of £100 is taken on ",
    "That did not work. Open your account page and try again from there.", "/account/card-setup", "already_set_up",
    "' is being emailed to you. It is due by '", "', when your membership starts. '"]) {
    if (!lf.includes(want)) fail(`${LF}: missing "${want}" (paid from a date)`);
  }
  {
    const cu = lf.match(/function checkoutUrl\(u\) \{[\s\S]*?\n  \}/), ld = lf.match(/const MONTHS = [\s\S]*?\];\s*function longDay\(ymd\) \{[\s\S]*?\n  \}/);
    if (!cu || !ld) fail(`${LF}: checkoutUrl or longDay was not found`);
    else {
      const { checkoutUrl, longDay } = new Function(`${ld[0]}; ${cu[0]}; return { checkoutUrl, longDay };`)();
      if (checkoutUrl("https://checkout.stripe.com/c/pay/cs_x") !== "https://checkout.stripe.com/c/pay/cs_x") fail(`${LF}: checkoutUrl turns away the checkout page`);
      for (const bad of ["https://buy.stripe.com/x", "http://checkout.stripe.com/x", "https://checkout.stripe.com.elsewhere.example/x", " https://checkout.stripe.com/x", "", null, 7, {}]) {
        if (checkoutUrl(bad) !== "") fail(`${LF}: checkoutUrl lets ${JSON.stringify(bad)} through`);
      }
      if (longDay("2027-03-01") !== "1 March 2027") fail(`${LF}: longDay("2027-03-01") is not "1 March 2027"`);
      for (const bad of ["", null, "2027-13-01", "1 March 2027"]) if (longDay(bad) !== "") fail(`${LF}: longDay lets ${JSON.stringify(bad)} through`);
    }
    for (const w of ["Choose one. Your listing goes live when you send this form. Your membership starts on ", "Set up your monthly card payment",
      "Nothing is taken today", "Your card is set up.", "is due by"]) {
      for (const bad of ["approved", "trial", "free", "founding", "early adopter", "—"]) if (w.includes(bad)) fail(`copy "${w}" contains "${bad}"`);
    }
  }
  // The only link made from the answer is that one, and it is escaped.
  // It opens in the same tab: the card page sends the lab on to its account
  // page, so no pay step is left open behind it to pay from a second time.
  if (!/href="' \+ esc\(url\) \+\s*'" rel="noopener">Set up your monthly card payment/.test(lf)) fail(`${LF}: the card button is not the checked, escaped address in this tab`);
  for (const line of lf.split("\n")) {
    if (line.includes("—") && /going live|is live|invoice|by card|card payment|bank transfer|go live/.test(line)) fail(`${LF}: an em-dash in the invited-lab words: ${line.trim().slice(0, 80)}`);
  }
  const dash = read("hub/assets/dashboard.js");
  // Will, 7 December 2026: the account page says none of it any more. One
  // button, "View invoice and pay"; how the invoice is paid is on its page.
  for (const gone of ["Paid monthly by card", "Card payments are taken securely by Stripe.", "View the invoice and pay", "as the payment reference.",
    "Pay the invoice"]) {
    if (dash.includes(gone)) fail(`hub/assets/dashboard.js: still says "${gone}" (the account page is one button, 7 December 2026)`);
  }
  if (!dash.includes(">View invoice and pay</a>")) fail("hub/assets/dashboard.js: the one button does not read View invoice and pay");
  if (dash.includes("card_url")) fail("hub/assets/dashboard.js: the account page makes no link of the card payment address; the invoice page has it");
  // Invited labs paid from a given date: the account page's cardSetupNotice, lifted out and run in each state.
  {
    const parts = ["MONTH_NAMES", "longDay", "checkoutUrl", "cardSetupNotice"].map((n) =>
      n === "MONTH_NAMES" ? dash.match(/var MONTH_NAMES = [\s\S]*?\];/) : dash.match(new RegExp(`function ${n}\\([^)]*\\) \\{[\\s\\S]*?\\n  \\}`)));
    if (parts.some((x) => !x)) fail("hub/assets/dashboard.js: cardSetupNotice, longDay or checkoutUrl was not found");
    else {
      const esc2 = (x) => String(x == null ? "" : x).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
      const { cardSetupNotice, longDay, checkoutUrl } = new Function("esc", `${parts.map((x) => x[0]).join("\n")}; return { cardSetupNotice, longDay, checkoutUrl };`)(esc2);
      const txt = (h) => h.replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
      if (longDay("2027-03-01") !== "1 March 2027") fail(`dashboard.js: longDay("2027-03-01") is not "1 March 2027"`);
      if (checkoutUrl("https://checkout.stripe.com/c/pay/cs_x") === "" || checkoutUrl("https://buy.stripe.com/x") !== "" || checkoutUrl("http://checkout.stripe.com/x") !== "" || checkoutUrl("") !== "") fail("dashboard.js: checkoutUrl holds the wrong addresses");
      const START = "Your membership starts on 1 March 2027. Nothing is taken today: your card is charged £100 on 1 March 2027, then each month.";
      const BTN = "Set up your monthly card payment";
      const rows = [
        ["not done, settable", { card_setup: { paid_from: "2027-03-01", done: false, settable: true } }, false, START + " " + BTN, 1],
        ["done", { card_setup: { paid_from: "2027-03-01", done: true, settable: false } }, false, "Your card is set up. Your first payment of £100 is taken on 1 March 2027.", 0],
        ["done, settable still true", { card_setup: { paid_from: "2027-03-01", done: true, settable: true } }, false, "Your card is set up. Your first payment of £100 is taken on 1 March 2027.", 0],
        ["not done, not settable", { card_setup: { paid_from: "2027-03-01", done: false, settable: false } }, false, "Your membership starts on 1 March 2027. On that day we email you your first invoice, with a button that sets up your monthly card payment.", 0],
        ["back from the card page", { card_setup: { paid_from: "2027-03-01", done: false, settable: true } }, true, "Thank you. Your card is being recorded, which can take a minute.", 0],
        ["null", { card_setup: null }, false, "", 0],
        ["absent", {}, false, "", 0],
        ["no date", { card_setup: { paid_from: "", done: false, settable: true } }, false, "", 0],
      ];
      for (const [name, d, just, want, buttons] of rows) {
        let html;
        try { html = cardSetupNotice(d, just); } catch (e) { fail(`dashboard.js: cardSetupNotice threw on "${name}": ${e.message}`); continue; }
        if (txt(html) !== want) fail(`dashboard.js: cardSetupNotice, ${name}: reads "${txt(html)}"`);
        if ((html.match(/<button/g) || []).length !== buttons) fail(`dashboard.js: cardSetupNotice, ${name}: buttons are not ${buttons}`);
        for (const bad of ["Stripe", "card_url", "approved", "trial", "free", "founding", "early adopter", "—", "<a "]) {
          if (html.includes(bad)) fail(`dashboard.js: cardSetupNotice, ${name}: contains "${bad}"`);
        }
      }
      if (txt(cardSetupNotice({ card_setup: { paid_from: "2027-03-01", done: false, settable: true }, membership_invoice: { number: "INV-1" } }, false)) !== "") fail("dashboard.js: cardSetupNotice shows beside an unpaid invoice");
    }
    if (/function listingNotice\(s\) \{[\s\S]*?\n  \}/.exec(dash)[0].includes("cardSetup")) fail("dashboard.js: listingNotice must not mention the card set-up");
    if (!dash.includes("/account/card-setup") || !dash.includes("card=setup")) fail("dashboard.js: the card set-up route or the ?card=setup return is missing");
  }
  // "Have you ordered from them?" (plan 113): the box, lifted out and run. The
  // day it names is London's wherever the reader is, and carries no year.
  {
    const parts = [dash.match(/var ORDER_ANSWERS = .*;/), ...["londonDay", "askBox"].map((n) => dash.match(new RegExp(`function ${n}\\([^)]*\\) \\{[\\s\\S]*?\\n  \\}`)))];
    if (parts.some((x) => !x)) fail("hub/assets/dashboard.js: ORDER_ANSWERS, londonDay or askBox was not found");
    else {
      const esc2 = (x) => String(x == null ? "" : x).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
      const { londonDay, askBox } = new Function("esc", `${parts.map((x) => x[0]).join("\n")}; return { londonDay, askBox };`)(esc2);
      const zone = process.env.TZ;
      for (const tz of ["Pacific/Auckland", "America/Los_Angeles", "UTC"]) {
        process.env.TZ = tz;
        for (const [iso, want] of [["2027-01-20T10:00:00Z", "20 January"], ["2027-06-30T23:30:00Z", "1 July"], ["2027-12-31T23:30:00+00:00", "31 December"]]) {
          if (londonDay(iso) !== want) fail(`dashboard.js: londonDay("${iso}") read in ${tz} is "${londonDay(iso)}", not "${want}"`);
        }
      }
      if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone;
      const html = askBox({ introduction_id: 42, ref: "INTRO-0042", lab: "Bright <Labs>", introduced_at: "2027-01-20T10:00:00Z" });
      const said = html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
      const want = "Have you ordered from Bright &lt;Labs&gt;? Introduced on 20 January, ref INTRO-0042 Yes, we ordered Not yet No " +
        "We never ask what you paid. We may tell Bright &lt;Labs&gt; what you answered.";
      if (said !== want) fail(`dashboard.js: askBox reads "${said}"`);
      // The second ask is counted from the first ask, not from the answer, so the page promises no date for it.
      if (!dash.includes("'Thank you. We may ask once more.'")) fail(`dashboard.js: the first Not yet does not say "Thank you. We may ask once more."`);
    }
    // The answer is kept, and we may tell the other party what it was, so the privacy notice lists it with the introduction's records.
    if (!read("hub/privacy.html").includes("the customer's answer where we ask whether it has ordered")) fail("hub/privacy.html: the records an introduction leaves do not include the customer's answer to our question (plan 113)");
  }
  // Monthly is paid by card (Will, 4 December 2026). The pages say "card";
  // who takes the card is named in one quiet line under the form's card
  // button and nowhere else. The account page names nobody (7 December 2026).
  const STRIPE_LINE = "Card payments are taken securely by Stripe.";
  for (const [file, text, times] of [[LF, lf, 1], ["hub/assets/dashboard.js", dash, 0]]) {
    const said = text.replace(/\/\*[\s\S]*?\*\//g, "");
    const named = (said.match(/Stripe/g) || []).length, line = said.split(STRIPE_LINE).length - 1;
    if (line !== times) fail(`${file}: "${STRIPE_LINE}" is written ${line} times; ${times} is the rule`);
    if (named !== line) fail(`${file}: Stripe is named outside the one line that may name it`);
  }
  // The offer pages say what is true of both routes. The line under the heading
  // ends on one review sentence, in `[data-review-line]`, and the listing form
  // takes that sentence out for a lab NexPoint invited, whose first listing is
  // not reviewed. The 3D Print Hub's sentence is Chris's of 16 December 2026;
  // the Mill Hub's is the one from before. A review sentence anywhere else on
  // the page would stay in front of an invited lab, so the page's own is
  // written once, the others not at all, and the form knows both.
  const REVIEW_SENTENCE = {
    "printhub/offer.html": "Every listing is reviewed personally by NexPoint before it goes live.",
    "millhub/offer.html": "NexPoint reviews every host before its listing goes live.",
  };
  const strip = (lf.match(/const REVIEW_SENTENCES = (\/.*\/);/) || [])[1];
  if (!strip) fail(`${LF}: the review sentences the form takes out for an invited lab were not found`);
  for (const [p, sentence] of Object.entries(REVIEW_SENTENCE)) {
    const t = read(p);
    const line = (t.match(/<p class="lede" data-review-line>([^<]*)<\/p>/) || [])[1] || "";
    if (!line.endsWith(" " + sentence)) fail(`${p}: the line under the heading does not end "${sentence}"`);
    const seen = t.replace(/<!--[\s\S]*?-->/g, "").replace(/<meta [^>]*>/g, "");
    for (const said of ["Every listing is reviewed personally", "NexPoint reviews every host before its listing goes live", "We review every listing before it appears"]) {
      const times = seen.split(said).length - 1, want = sentence.startsWith(said) ? 1 : 0;
      if (times !== want) fail(`${p}: "${said}" is written ${times} times; ${want} is the rule (a review sentence the form cannot take out is not true of a lab NexPoint invited)`);
    }
    if (strip && line.replace(new RegExp(strip.slice(1, -1)), "") !== line.slice(0, -(sentence.length + 1))) fail(`${LF}: does not take "${sentence}" out of ${p}'s line for an invited lab`);
  }
}

if (fails.length) {
  console.error(`review: ${fails.length} problem(s)`);
  for (const f of fails) console.error("  " + f);
  process.exit(1);
}
console.log("review-ok");
