/* NexPoint - the per-site listing form (spec 2026-09-03).
   The offer page's own module. One listing per site per hub: an address,
   the regions it ships to, services, quality notes, monthly capacity, the
   an unlimited list of machines. Nothing a host writes goes live on its
   own; every submission is a pending revision an admin approves, so the
   page has five faces (signed out, unconfirmed, none, pending, live) and a
   sixth for a declined one.

   One exception (Will, 3 December 2026): a lab NexPoint invited, whose
   account was made for it, sends its first listing and it goes live and is
   invoiced at once, with no review wait. The worker says which lab that is
   (`invited` on GET /listings/mine) and what happened to the send
   (`auto_approve` and `pay` on the POST's answer); a worker from before that
   day sends neither, and the page is then exactly what it was.

   Started by portal.js's np:modules boot, like every other page module.

   Degrading: when GET /listings/mine answers 404 the marketplace routes are
   not deployed on this worker yet, and the page falls back to the host
   application form it replaced (renderLegacy below), so the offer page keeps
   working through the deploy window.                                       */
(function () {
  'use strict';

  const HUB = document.body.dataset.hub === 'mill' ? 'mill' : 'print';

  /* Local, not borrowed: this module renders before anything guarantees the
     shared portal finished loading, and every value below comes from an API. */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  const API_BASE = /^(localhost|127\.0\.0\.1)$/.test(location.hostname)
    ? 'http://localhost:8787' : 'https://api.nexpoint.co.uk';
  const ACCOUNT_URL = 'https://nexpoint.co.uk/hub/account/';

  function api(path, opts) {
    if (window.NP && NP.api) return NP.api(path, opts);
    /* Without the shared helper the location header is added here, so a
       page working on another location never writes to the wrong one
       (plan 111). */
    const o = Object.assign({ credentials: 'include' }, opts || {});
    const at = window.NPLocations && NPLocations.headerId ? NPLocations.headerId() : '';
    if (at && o.npLocation === undefined) o.headers = Object.assign({}, o.headers, { [NPLocations.HEADER]: at });
    else if (o.npLocation) o.headers = Object.assign({}, o.headers, { [NPLocations.HEADER]: o.npLocation });
    delete o.npLocation;
    return fetch(API_BASE + path, o)
      .then((r) => r.json().catch(() => ({})).then((d) => (r.ok ? d : ((d && d.error) ? d : { error: 'http_' + r.status }))))
      .catch(() => ({ error: 'network' }));
  }

  function postJson(path, body) {
    return api(path, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body) });
  }

  /* ── several locations on one account (plan 111) ──────────────────────
     hub/assets/locations.js names the chosen location to the worker through
     NP.api, and the page arrives here with ?location=<org id> from the
     account page (this subdomain's session is not the apex's). In a group
     the form adds: "Copy printers and materials from" another location (a
     new location only), "Where is the work made?", and the door-to-door
     line under each lead time while the work is made in another country. An
     included location chooses no membership. An ordinary lab sees today's
     form. */
  function locs() { return window.NPLocations || null; }
  function inGroup() { return !!(locs() && NPLocations.isGroup()); }
  function here() { return locs() ? NPLocations.chosen() : null; }
  function included() {
    if (mine && mine.membership && mine.membership.included === true) return true;
    const l = here(); return !!(l && inGroup() && l.membership === 'included');
  }
  function siteNameOf(u) {
    const name = u.company || 'Your site';
    return locs() ? NPLocations.displayName(name) || name : name;
  }
  function accountLink() { return locs() ? NPLocations.link(ACCOUNT_URL) : ACCOUNT_URL; }

  /* The hub's own words. machineNoun comes from portal.js's HUB_CONFIG so
     there is one place a hub is named; the fallback is only for a page that
     somehow loads this module without the shared one. */
  const NOUN = { print: 'printer', mill: 'milling cell' };
  function machineNoun() {
    const c = (window.NP && NP.config && NP.config()) || null;
    return (c && c.machineNoun) || NOUN[HUB];
  }
  function machineNounTitle() {
    const n = machineNoun();
    return n.charAt(0).toUpperCase() + n.slice(1);
  }
  function machineNounPlural() { return machineNoun() + 's'; }

  /* ── countries and the region each one sits in ────────────────────────
     The country list is portal.js's own REGIONS map flattened, so the offer
     page and the find page offer the same words; free text is allowed, so a
     country nobody has needed yet is still typeable. The region map exists
     for one convenience only ("Own country only") and mirrors the worker's
     regionForCountry table term for term. A country it does not know leaves
     the choice to the host, which is the honest outcome. */
  const FALLBACK_COUNTRIES = [
    'United Kingdom', 'Ireland', 'United States', 'Canada', 'Australia', 'New Zealand',
    'Germany', 'France', 'Netherlands', 'Spain', 'Italy', 'Poland',
  ];
  function countryOptions() {
    let map = null;
    try { map = REGIONS; } catch (e) { map = null; }
    if (!map || typeof map !== 'object') return FALLBACK_COUNTRIES.slice();
    const out = [];
    Object.keys(map).forEach((k) => {
      (map[k] || []).forEach((c) => { if (out.indexOf(c) === -1) out.push(c); });
    });
    return out.length ? out.sort() : FALLBACK_COUNTRIES.slice();
  }

  const COUNTRY_REGION = {
    'united kingdom': 'uk', uk: 'uk', 'great britain': 'uk', england: 'uk',
    scotland: 'uk', wales: 'uk', 'northern ireland': 'uk',
    ireland: 'ireland', 'republic of ireland': 'ireland',
    austria: 'europe', belgium: 'europe', bulgaria: 'europe', croatia: 'europe',
    cyprus: 'europe', czechia: 'europe', 'czech republic': 'europe', denmark: 'europe',
    estonia: 'europe', finland: 'europe', france: 'europe', germany: 'europe',
    greece: 'europe', hungary: 'europe', iceland: 'europe', italy: 'europe',
    latvia: 'europe', liechtenstein: 'europe', lithuania: 'europe', luxembourg: 'europe',
    malta: 'europe', netherlands: 'europe', 'the netherlands': 'europe', norway: 'europe',
    poland: 'europe', portugal: 'europe', romania: 'europe', slovakia: 'europe',
    slovenia: 'europe', spain: 'europe', sweden: 'europe', switzerland: 'europe',
    /* North America in three parts since migration 0117 (14 Dec 2026) */
    'united states': 'usa', 'united states of america': 'usa', usa: 'usa', us: 'usa', america: 'usa',
    canada: 'canada', ca: 'canada', mexico: 'mexico_central_america',
    brazil: 'south_america', argentina: 'south_america', chile: 'south_america',
    colombia: 'south_america',
    'united arab emirates': 'middle_east', uae: 'middle_east',
    'saudi arabia': 'middle_east', israel: 'middle_east', turkey: 'middle_east',
    'south africa': 'africa', egypt: 'africa', nigeria: 'africa', kenya: 'africa',
    india: 'asia', china: 'asia', japan: 'asia', 'south korea': 'asia',
    korea: 'asia', singapore: 'asia',
    australia: 'oceania', 'new zealand': 'oceania',
  };
  function regionForCountry(country) {
    const k = String(country == null ? '' : country).trim().toLowerCase().replace(/\s+/g, ' ');
    return k ? (COUNTRY_REGION[k] || null) : null;
  }

  /* ── the state or province (Jeff Lewis, GOS Labs, 10 Dec 2026) ───────
     Asked in Canada and the USA only, where one town name can be in many
     places ("there are many Londons"): it puts the lab on the map in the
     right place and near the right seekers. A list, not free text, so the
     map lookup always reads a real name. Elsewhere it is not asked and not
     sent. */
  const STATES = {
    canada: { label: 'Province or territory', ask: 'Which province or territory is the site in?', names: [
      'Alberta', 'British Columbia', 'Manitoba', 'New Brunswick', 'Newfoundland and Labrador',
      'Northwest Territories', 'Nova Scotia', 'Nunavut', 'Ontario', 'Prince Edward Island', 'Quebec',
      'Saskatchewan', 'Yukon'] },
    usa: { label: 'State', ask: 'Which state is the site in?', names: [
      'Alabama', 'Alaska', 'Arizona', 'Arkansas', 'California', 'Colorado', 'Connecticut', 'Delaware',
      'District of Columbia', 'Florida', 'Georgia', 'Hawaii', 'Idaho', 'Illinois', 'Indiana', 'Iowa',
      'Kansas', 'Kentucky', 'Louisiana', 'Maine', 'Maryland', 'Massachusetts', 'Michigan', 'Minnesota',
      'Mississippi', 'Missouri', 'Montana', 'Nebraska', 'Nevada', 'New Hampshire', 'New Jersey',
      'New Mexico', 'New York', 'North Carolina', 'North Dakota', 'Ohio', 'Oklahoma', 'Oregon',
      'Pennsylvania', 'Rhode Island', 'South Carolina', 'South Dakota', 'Tennessee', 'Texas', 'Utah',
      'Vermont', 'Virginia', 'Washington', 'West Virginia', 'Wisconsin', 'Wyoming'] },
  };
  /* 'canada', 'usa' or null: whether the country asks for a state. */
  function stateKind(country) {
    const r = regionForCountry(country);
    return r === 'canada' || r === 'usa' ? r : null;
  }
  function stateOptions(kind, current) {
    const names = (STATES[kind] && STATES[kind].names) || [];
    const cur = String(current || '').trim();
    /* a saved name the list does not hold (typed before the list existed)
       stays on offer, chosen, rather than being dropped on an edit */
    const extra = cur && names.every((n) => n.toLowerCase() !== cur.toLowerCase()) ? [cur] : [];
    return '<option value="">Choose one</option>' + extra.concat(names).map((n) =>
      '<option' + (n.toLowerCase() === cur.toLowerCase() ? ' selected' : '') + '>' + esc(n) + '</option>').join('');
  }
  /* Shows, hides and refills the box when the country changes, keeping the
     name already chosen when the new list holds it. */
  function syncStateField(country) {
    const box = el('siteStateField'), sel = el('siteState');
    if (!box || !sel) return;
    const kind = stateKind(country);
    box.hidden = !kind;
    if (!kind) return;
    if (box.getAttribute('data-kind') === kind) return;
    box.setAttribute('data-kind', kind);
    el('siteStateLabel').textContent = STATES[kind].label;
    sel.innerHTML = stateOptions(kind, sel.value);
  }

  /* ── page state ───────────────────────────────────────────────────── */
  let vocab = null;        /* NPVocab.load(HUB) result */
  let hostTerms = null;    /* {id, version, body_md} or null */
  let mine = null;         /* the last GET /listings/mine body */
  let termsRequired = false;
  /* True while the form edits a LIVE listing: the membership is then a
     statement, never a choice (plan 068, P3), and a save is a change. */
  let editingLive = false;
  const TA = {};           /* type-ahead handles by input id */
  /* The "where you ship" map (hub/assets/world-map.js, plan 055): a handle
     with sync(), or null while the form has no map. The chips under the map
     stay the source of truth; the map only toggles them and repaints. */
  let shipMap = null;
  let rowSeq = 0;
  let bootQueued = false;
  /* A submit that has to refresh the account mid-flight fires
     npaccount:change, and a re-render at that moment would wipe the form the
     host is still looking at. The reload is held until the flight lands. */
  let submitting = false;
  let loadDeferred = false;

  /* Every render rebuilds the panel from scratch, so the type-ahead handles
     of the render before it are handles on detached inputs. Clearing them
     with the row counter keeps the ids in the brief's shape: the first
     machine row of any render is m-1. */
  function resetPanelState() {
    Object.keys(TA).forEach((k) => { delete TA[k]; });
    shipMap = null;
    rowSeq = 0;
  }

  function body() { return document.getElementById('hostAppBody'); }
  function el(id) { return document.getElementById(id); }
  function val(id) { const e = el(id); return e ? e.value.trim() : ''; }

  function termLabel(list, term) {
    if (window.NPVocab && NPVocab.label) return NPVocab.label(list, term);
    const hit = (list || []).find((o) => o.term === term);
    return hit ? hit.label : String(term == null ? '' : term);
  }

  /* ══════════════ the states that are not a form ══════════════ */

  /* Plan 069: a closed account's session reaches nothing on the hubs. */
  function renderClosed() {
    const url = (window.NPAccount && NPAccount.accountUrl) || 'https://nexpoint.co.uk/hub/account/';
    body().innerHTML = '<div class="acct-closed-notice">This account is closed. ' +
      '<a href="' + esc(url) + '">Reopen it from your account page</a> to list capacity.</div>';
  }
  function renderSignedOut() {
    body().innerHTML =
      '<p class="body">Sign in or create your NexPoint account to list your site. NexPoint reviews every host before its listing goes live.</p>' +
      '<div class="modal-actions">' +
      '<button class="btn btn-primary" type="button" data-l-signin>Sign in</button>' +
      '<button class="btn btn-outline" type="button" data-l-join>Create your NexPoint account</button>' +
      '</div>';
    body().querySelector('[data-l-signin]').addEventListener('click', () => {
      if (typeof openSignIn === 'function') openSignIn();
    });
    body().querySelector('[data-l-join]').addEventListener('click', () => {
      if (window.NPAccount) NPAccount.openQuestionnaire({});
    });
  }

  function renderLoadFailed() {
    body().innerHTML =
      '<p class="body">We could not load your listing just now. Refresh the page and try again, or email ' +
      '<a href="mailto:hello@nexpoint.co.uk">hello@nexpoint.co.uk</a>.</p>';
  }

  /* A first listing sent back for changes (plan 102, R7-02). Decline with a
     note is the desk's only way to ask a host to change a listing that is
     waiting, and the engine's decline clears the listing's pointers, so the
     worker hands back the host's own newest declined revision as
     `d.declined`. The page says what the email says and refills the form
     from what was sent. With a worker from before plan 102 there is no
     `d.declined`: the words show, with no summary, and the form opens empty. */
  function renderDeclined(d) {
    const rev = (d && (d.declined || d.pending || d.live)) || null;
    const accepted = (d && d.host_terms_accepted_version_id) || null;
    body().innerHTML =
      '<div class="notice-warn notice-warn--block" id="listingDeclinedNotice"><span>' +
      'Changes needed. We have looked at your listing and it needs a few changes before it can go live. ' +
      'We have emailed what to change to the person who created your account. ' +
      'Change your listing and send it back to us. Nothing is listed in the meantime. ' +
      'If you cannot find the email, write to <a href="mailto:hello@nexpoint.co.uk">hello@nexpoint.co.uk</a>.' +
      '</span></div>' +
      (rev ? '<div class="lsec"><div class="lsec__h">What you sent us</div>' + revisionSummary(rev) + '</div>' : '') +
      '<div class="modal-actions"><button class="btn btn-primary" type="button" id="listingDeclinedEdit">Change your listing and send it back</button></div>';
    const btn = el('listingDeclinedEdit');
    if (btn) btn.addEventListener('click', () => {
      renderForm({ live: null, prefill: rev, host_terms_accepted_version_id: accepted });
    });
  }

  const TICK_SVG = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path d="M4 12l6 6L20 6"/></svg>';

  /* `day` (Will, 14 December 2026): the start date a lab that found the
     form by itself was given, in the long form, or '' for none. */
  function renderSuccess(day, free) {
    body().innerHTML =
      '<div class="success">' +
      '<div class="ok">' + TICK_SVG + '</div>' +
      '<h2>Thank you.</h2>' +
      '<p>Received. Nothing is listed until we have checked it; you will get an email when it is live.' +
      (free ? ' This location is included at no charge, so there is nothing to pay.'
        : day ? ' Once it is approved, your membership starts on ' + esc(day) + ' and nothing is charged before then.' : '') + '</p>' +
      '<div class="modal-actions" style="justify-content:center">' +
      '<a class="btn btn-outline" href="' + esc(accountLink()) + '">Go to your account</a></div>' +
      '</div>';
  }

  /* ── an invited lab's first listing (Will, 3 December 2026) ──────────
     NexPoint made the account, so NexPoint has already reviewed the host:
     the first listing goes live when it is sent and the first invoice is
     raised with it. A billed site has listed before, so this is never its
     first. Read off the worker's own answer, never guessed: with no
     `invited` the form is the ordinary one. */
  const HUB_NAME = HUB === 'mill' ? 'the Mill Hub' : 'the 3D Print Hub';
  const LIVE_POLL_MS = 10000;
  const LIVE_POLLS = 30;   /* every 10 seconds for 5 minutes */
  let lastPay = null;      /* the `pay` of the send answered in this page's life */
  let liveWatch = 0;
  /* Plan 112 (Will, 17 December 2026): with the payment barrier the
     approved listing waits off the hub until the card is saved or the
     first payment made. The worker says so (`payment_barrier` on the
     send's answer and on GET /listings/mine); a worker from before says
     nothing, and every line below is exactly what it was. */
  let barrier = false;
  function heldLine(pay) {
    const how = pay && pay.method;
    return how === 'card_setup' ? 'Thank you. Your listing goes on ' + HUB_NAME + ' as soon as your card is saved.'
      : how === 'card' ? 'Thank you. Your listing goes on ' + HUB_NAME + ' as soon as your first month is paid.'
      : how === 'bank' ? 'Thank you. Your listing goes on ' + HUB_NAME + ' as soon as your invoice is paid.'
      : 'Thank you. Your listing goes on ' + HUB_NAME + ' as soon as your membership is paid.';
  }

  function invitedFirst(d) {
    const m = (d && d.membership) || null;
    return !!(d && d.invited === true && !d.live && !(m && m.billed));
  }
  function goingLive(d) { return !!(d && d.going_live === true && !d.live); }

  /* The page's own line under the heading says NexPoint reviews every host
     before its listing goes live. For an invited lab's first listing that
     is not so (Will, 9 December 2026, from the walk with a pretend lab), so
     the sentence is left out while that is the face, and put back for every
     other. The line is the offer page's `[data-review-line]`; a page from
     before this has none, and nothing changes. The sentence is the Mill
     Hub page's or the 3D Print Hub page's (Chris's words, 16 December
     2026), and check/review.mjs holds each page to its own. */
  const REVIEW_SENTENCES = /\s*(?:NexPoint reviews every host before its listing goes live\.|Every listing is reviewed personally by NexPoint before it goes live\.)/;
  let reviewLineText = null;
  function setReviewLine(invited) {
    const el = document.querySelector('[data-review-line]');
    if (!el) return;
    if (reviewLineText === null) reviewLineText = el.textContent;
    el.textContent = invited
      ? reviewLineText.replace(REVIEW_SENTENCES, '')
      : reviewLineText;
  }

  /* The card link is the only address this page takes from an answer and
     makes a link of, so it is held to the payment pages of the firm that
     takes the cards (Will, 4 December 2026: monthly is paid by card). It may
     carry ?client_reference_id=... after the path. */
  /* The day an invited lab's membership starts, in the house long form,
     built from the date the worker sent ("1 March 2027"). */
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August',
    'September', 'October', 'November', 'December'];
  function longDay(ymd) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(typeof ymd === 'string' ? ymd : '');
    if (!m || +m[2] < 1 || +m[2] > 12) return '';
    return (+m[3]) + ' ' + MONTHS[+m[2] - 1] + ' ' + m[1];
  }
  /* The only address this page navigates to from an answer for a saved
     card: the firm's checkout pages, nothing else. */
  function checkoutUrl(u) {
    return typeof u === 'string' && u.indexOf('https://checkout.stripe.com/') === 0 ? u : '';
  }
  /* Will, 15 December 2026 (task 623): Stripe may show a lab outside the UK the
     price in its own currency, the conversion its own; the line says so. */
  const CARD_NOTE = 'Card payments are taken securely by Stripe. Outside the UK, the card page may show this in your own currency; we receive £100.';
  const SETUP_FAILED = 'That did not work. Open your account page and try again from there.';
  function setupDoneLine(day) {
    return 'Your card is set up. Your first payment of £100 is taken on ' + day + '.';
  }
  function cardUrl(pay) {
    const url = pay && typeof pay.card_url === 'string' ? pay.card_url : '';
    return url.indexOf('https://buy.stripe.com/') === 0 ? url : '';
  }
  /* One card, so the way to pay reads as one thing: its title, a line, then
     the button or the account, all on the card's left edge (Will, 3 December
     2026: the first cut, a loose left block under centred words, "looks
     extremely messy"). Styled here, not in portal.css: the offer pages link
     that sheet with no version, so a new rule there could be four hours late. */
  const PAY_CARD = 'max-width:440px;margin:24px auto 0;padding:22px 24px 24px;text-align:left;' +
    'background:var(--bg);border:1px solid var(--border);border-radius:var(--radius-lg)';
  const PAY_TITLE = 'font:600 17px/1.3 var(--font-display);color:#0E1626;margin:0 0 8px';
  const PAY_LINE = 'max-width:none;margin:0;font-size:15px;line-height:1.55';
  const WIDE_BTN = 'display:flex;justify-content:center;width:100%;box-sizing:border-box;white-space:normal;text-align:center';
  /* What the lab pays, when the page knows which membership it chose. */
  function amountOf(period) {
    return period === 'monthly' ? '£100' : period === 'annual' ? '£1,000' : '';
  }
  /* A lab paying by bank transfer cannot pay before its invoice exists
     (Will, 8 December 2026), so the step shows no bank details and no
     reference: the invoice is emailed to it with a "View invoice and pay"
     button, the same page its account page's button opens. */
  function bankLine(sum) {
    return 'Your invoice' + (sum ? ' for ' + sum : '') + ' is being emailed to you. ' +
      'You can also pay it from your account page: choose View invoice and pay.';
  }
  function payHtml(pay, period) {
    if (!pay || typeof pay !== 'object') return '';
    const line = (s, top) => '<p style="' + PAY_LINE + (top ? ';margin-top:' + top : '') + '">' + s + '</p>';
    const sum = amountOf(period);
    if (pay.method === 'card') {
      const url = cardUrl(pay);
      return line('Your membership is £100 a month, paid by card.') +
        (url
          /* The same tab: the card page sends the lab on to its account
             page, so no pay step is left open behind it to pay from twice. */
          ? '<a class="btn btn-primary" id="goingLiveCard" style="' + WIDE_BTN + ';margin-top:16px" href="' + esc(url) +
            '" rel="noopener">Set up your monthly card payment</a>' +
            /* the one place the page names who takes the card, said quietly */
            '<p id="goingLiveCardNote" style="' + PAY_LINE + ';margin-top:10px;font-size:12.5px;line-height:1.5">' +
            CARD_NOTE + '</p>'
          : line('Open your account page and choose View invoice and pay.', '8px'));
    }
    if (pay.method === 'card_setup') {
      const day = longDay(pay.paid_from);
      if (!day) return '';
      if (pay.done) return '<p id="goingLiveSetupDone" style="' + PAY_LINE + '">' + esc(setupDoneLine(day)) + '</p>';
      return line('Your membership starts on ' + day + '. Nothing is taken today: your card is charged £100 on ' +
        day + ', then each month.') +
        '<button type="button" class="btn btn-primary" id="goingLiveSetup" style="' + WIDE_BTN + ';margin-top:16px">' +
        'Set up your monthly card payment</button>' +
        '<p id="goingLiveSetupMsg" role="status" style="' + PAY_LINE + ';margin-top:10px"></p>' +
        '<p id="goingLiveCardNote" style="' + PAY_LINE + ';margin-top:10px;font-size:12.5px;line-height:1.5">' +
        CARD_NOTE + '</p>';
    }
    if (pay.method === 'bank' && longDay(pay.pay_by)) {
      /* Plan 112: with the barrier the listing waits for this payment. */
      if (barrier) {
        return '<p id="goingLiveEmailed" style="' + PAY_LINE + '">Your invoice for ' + esc(sum || '£1,000') +
          ' is being emailed to you. Your listing goes on ' + esc(HUB_NAME) + ' once it is paid; your membership ' +
          'year starts on ' + esc(longDay(pay.pay_by)) + '. You can also pay it from your account page: choose ' +
          'View invoice and pay.</p>';
      }
      return '<p id="goingLiveEmailed" style="' + PAY_LINE + '">Your invoice for ' + esc(sum || '£1,000') +
        ' is being emailed to you. It is due by ' + esc(longDay(pay.pay_by)) + ', when your membership starts. ' +
        'You can also pay it from your account page: choose View invoice and pay.</p>';
    }
    if (pay.method === 'bank') return '<p id="goingLiveEmailed" style="' + PAY_LINE + '">' + esc(bankLine(sum)) + '</p>';
    return '';
  }
  function payCard(pay, period) {
    const how = payHtml(pay, period);
    return how ? '<div id="goingLivePay" style="' + PAY_CARD + '"><div style="' + PAY_TITLE + '">How to pay</div>' + how + '</div>' : '';
  }

  /* The pay step (Will, 7 December 2026): what an invited lab's form turns
     into the moment it is sent, and what any visit shows while the listing
     is being made live. No waiting words: monthly, the lab pays here by one
     button to the card page; yearly, it is told its invoice is being emailed
     (8 December 2026). The line under the heading is the only other thing
     that changes, in a box it already has. Centred words, then the card,
     then one button the card's own width. `fromSend` brings the top of the
     panel under the page's bar: the form was long, and the send button sat
     at its foot. */
  const SENT_LINE = 'Thank you. Your listing goes live on ' + HUB_NAME + ' straight away.';
  const LIVE_LINE = 'Thank you. Your listing is live on ' + HUB_NAME + '.';
  function renderGoingLive(pay, rev, fromSend, period) {
    const how = payCard(pay, period);
    const setup = !!(pay && pay.method === 'card_setup' && longDay(pay.paid_from));
    const hasCard = setup || !!(pay && pay.method === 'card' && cardUrl(pay));
    body().innerHTML =
      '<div class="success" id="goingLive" style="padding:14px 0 6px">' +
      '<div class="ok">' + TICK_SVG + '</div>' +
      '<div aria-live="polite"><h2 id="goingLiveHead">' + (setup ? 'Set up your monthly card payment' : 'Pay your first invoice') + '</h2></div>' +
      '<p id="goingLiveNote" role="status">' + esc(barrier ? heldLine(pay) : SENT_LINE) + '</p>' +
      '<div id="goingLivePaySlot">' + (how ||
        '<p id="goingLiveSoon" style="margin-top:6px">Your first invoice will show here in about a minute, with how to pay it.</p>') +
      '</div>' +
      '<div style="max-width:440px;margin:16px auto 0">' +
      '<a class="btn ' + (hasCard ? 'btn-outline' : 'btn-primary') +
      '" id="goingLiveAccount" style="' + WIDE_BTN + '" href="' + ACCOUNT_URL + '">Open your account page</a></div>' +
      '</div>' +
      (rev ? '<div class="lsec"><div class="lsec__h">What you sent us</div>' + revisionSummary(rev) + '</div>' : '');
    if (fromSend) {
      const top = body().closest('.panel') || body();
      top.style.scrollMarginTop = '96px';
      /* At once: the page scrolls smoothly by default, and a slow glide up a
         long form would show the panel half under the bar on the way. */
      if (top.scrollIntoView) top.scrollIntoView({ block: 'start', behavior: 'instant' });
    }
    if (setup) bindSetup(pay);
    watchLive(period, setup);
  }

  /* The setup button: asks the worker for the card page, then goes there.
     Disabled while it asks; the page only navigates to a checkout address. */
  function bindSetup(pay) {
    const btn = el('goingLiveSetup');
    if (!btn) return;
    btn.addEventListener('click', async () => {
      const msg = el('goingLiveSetupMsg');
      const label = btn.textContent;
      btn.disabled = true; btn.textContent = 'Opening the card page…';
      if (msg) msg.textContent = '';
      const d = await postJson('/account/card-setup', {});
      const url = d && !d.error ? checkoutUrl(d.url) : '';
      if (url) { location.href = url; return; }
      if (d && d.error === 'already_set_up') {
        const slot = el('goingLivePay');
        const day = longDay(pay && pay.paid_from);
        if (slot && day) {
          slot.innerHTML = '<div style="' + PAY_TITLE + '">How to pay</div><p id="goingLiveSetupDone" style="' +
            PAY_LINE + '">' + esc(setupDoneLine(day)) + '</p>';
        }
        return;
      }
      btn.disabled = false; btn.textContent = label;
      if (msg) msg.textContent = SETUP_FAILED;
    });
  }

  /* The invoice as the worker now has it, drawn into the pay step on a
     visit that had no send behind it. True once there is nothing more to
     wait for. */
  function showInvoice(inv, period) {
    const pay = inv && inv.pay && typeof inv.pay === 'object' ? inv.pay : null;
    if (!pay) return false;
    lastPay = pay;
    if (el('goingLivePay')) return true;   /* drawn already: nothing in it changes */
    const slot = el('goingLivePaySlot');
    const how = payCard(pay, period);
    if (!slot || !how) return false;
    slot.innerHTML = how;
    if (pay.method === 'card' && cardUrl(pay) && el('goingLiveAccount')) {
      el('goingLiveAccount').className = 'btn btn-outline';
    }
    return true;
  }

  /* Ask every 10 seconds, for 5 minutes, whether the listing is live and
     whether its invoice has a number yet. A watch ends when the face it was
     started for has gone or been redrawn, or when the listing is live and
     the invoice is shown. The worker sets `going_live` as soon as the send
     is answered, so an answer without it, for a listing that is not live,
     is real: the automatic approval was refused and the listing waits for a
     person like any other. The page is then drawn again from that answer,
     by the ordinary route, and never says the listing is live. */
  function watchLive(period, setup) {
    const run = ++liveWatch;
    let left = LIVE_POLLS;
    let live = false;
    /* A monthly lab with a date has its pay step from the send: nothing to
       wait for but the listing, and never an invoice line. */
    let shown = !!setup || !!el('goingLivePay');
    const mineStill = () => run === liveWatch && !!el('goingLiveHead');
    const tick = async () => {
      if (!mineStill()) return;
      left -= 1;
      const d = await api('/listings/mine?hub=' + encodeURIComponent(HUB) + '&invoice=1');
      if (!mineStill()) return;
      const answered = !!d && !d.error;
      if (answered && !shown) shown = showInvoice(d.invoice, period || (d.membership && d.membership.period) || '');
      if (answered && d.payment_barrier === true) barrier = true;
      if (answered && !live && (d.status === 'live' || d.live)) {
        live = true;
        /* Approved but held for payment (plan 112): the line stays as it is. */
        if (el('goingLiveNote') && !d.payment_held) el('goingLiveNote').textContent = LIVE_LINE;
      }
      if (live && shown) return;
      if (answered && !live && d.going_live !== true) {
        liveWatch += 1;
        lastPay = null;
        route(d);
        return;
      }
      if (left <= 0) {
        if (!live && el('goingLiveNote')) {
          el('goingLiveNote').textContent = barrier
            ? 'This is taking longer than usual. We will email you as soon as your listing is approved.'
            : 'This is taking longer than usual. We will email you as soon as it is live.';
        }
        if (!shown) {
          if (el('goingLiveSoon')) el('goingLiveSoon').textContent = 'Your first invoice is on your account page, with how to pay it.';
        }
        return;
      }
      setTimeout(tick, LIVE_POLL_MS);
    };
    setTimeout(tick, LIVE_POLL_MS);
  }

  /* An edit's answer (plan 068, D6): what went live on save and what waits
     for a person, line by line, in the host's words. A mixed save waits in
     full (P1, Will's decision of 21 Oct 2026), and the page says why. */
  function changeParts(c) {
    const noun = machineNoun();
    const cap = (str) => str.charAt(0).toUpperCase() + str.slice(1);
    const plain = (f, v) => {
      if (f === 'ships_to') return (v || []).map((t) => termLabel(vocab && vocab.regions, t)).join(', ') || 'none';
      if (f === 'services') return (v || []).map((t) => termLabel(vocab && vocab.services, t)).join(', ') || 'none';
      if (f === 'materials') return (Array.isArray(v) ? v.map((t) => termLabel(vocab && vocab.materials, t)).join(', ') : attrValueText(v)) || 'none';
      if (f === 'attr:process') return termLabel(vocab && vocab.processes, v) || 'none';
      const t = attrValueText(v); return t === '' ? 'none' : t;
    };
    const labels = { address_line: 'Address', town: 'Town', state_province: 'State or province', postcode: 'Postcode',
      country: 'Country', ships_to: 'Ships to',
      services: 'Services', quality_notes: 'Quality systems', materials: 'Materials', notes: 'Notes', count: 'How many',
      lead_time_days: 'Lead time', 'attr:monthly_capacity': 'Capacity', 'attr:min_order': 'Minimum order', 'attr:process': 'Process' };
    if (c.field === 'machine_added') return { label: 'New ' + noun, before: 'none', after: (c.after && c.after.name) || c.machine || '', unit: '' };
    if (c.field === 'machine_removed') return { label: cap(noun) + ' removed', before: c.machine || '', after: 'none', unit: '' };
    const label = labels[c.field] || (c.field.indexOf('attr:') === 0 ? attrLabel(c.machine ? 'machine' : 'listing', c.field.slice(5)) : c.field);
    const unit = c.field === 'lead_time_days' ? ' days' : c.field === 'attr:monthly_capacity' ? ' a month' : '';
    return { label: label + (c.machine ? ' on ' + c.machine : ''), before: plain(c.field, c.before), after: plain(c.field, c.after), unit: unit };
  }
  function withUnit(value, unit) {
    if (value === 'none' || !unit) return value;
    return value + (unit === ' days' && value === '1' ? ' day' : unit);
  }
  /* A line says which figure is new and which is old, never "400 to 600",
     which a host reads as a range. */
  function changeLine(c) {
    const p = changeParts(c);
    if (c.field === 'machine_added') return p.label + ': ' + p.after;
    if (c.field === 'machine_removed') return p.label + ': ' + p.before;
    return p.label + ': now ' + withUnit(p.after, p.unit) + ' (was ' + p.before + ')';
  }
  function changeList(list) {
    return '<ul class="lchanges">' + list.map((c) => '<li>' + esc(changeLine(c)) + '</li>').join('') + '</ul>';
  }
  function changeTable(list) {
    return '<table class="ldiff"><thead><tr><th>Field</th><th>Now</th><th>Requested</th></tr></thead><tbody>' +
      list.map((c) => {
        const p = changeParts(c);
        return '<tr><td>' + esc(p.label) + '</td><td>' + esc(withUnit(p.before, p.unit)) + '</td><td>' + esc(withUnit(p.after, p.unit)) + '</td></tr>';
      }).join('') + '</tbody></table>';
  }
  function renderSaved(a) {
    const liveNow = Array.isArray(a.live_now) ? a.live_now : [];
    const waiting = Array.isArray(a.waiting) ? a.waiting : [];
    const mixed = waiting.some((c) => !c.review);
    body().innerHTML =
      '<div class="success"><div class="ok">' + TICK_SVG + '</div><h2>Saved.</h2>' +
      (liveNow.length
        ? '<div class="lsec"><div class="lsec__h">Live now</div>' + changeList(liveNow) +
          '<p>These needed no review and are already on the hub.</p></div>' : '') +
      (waiting.length
        ? '<div class="lsec"><div class="lsec__h">Waiting for review</div>' + changeTable(waiting) +
          '<p>We check these personally. Your listing stays as it was until we approve them, and we will email you when we have.' +
          (mixed ? ' A change we review holds back the other changes saved with it, so the whole update waits.' : '') + '</p></div>'
        : '<p>Everything you changed is live.</p>') +
      '<div class="modal-actions" style="justify-content:center">' +
      '<a class="btn btn-outline" href="' + ACCOUNT_URL + '">Go to your account</a></div></div>';
  }

  /* ══════════════ the read-only render ══════════════
     A revision under review is shown as words, not as inputs somebody cannot
     use: a disabled form reads as broken, a summary reads as a record. */

  function machineSummary(m) {
    const mats = (m.materials || []).map((t) => termLabel(vocab && vocab.materials, t));
    const attrs = Object.assign({}, m.attributes || {});
    const proc = attrs.process; delete attrs.process;
    const bits = [];
    if (mats.length) bits.push(mats.join(', '));
    if (proc) bits.push(termLabel(vocab && vocab.processes, proc));
    if (m.count != null && Number(m.count) > 1) bits.push(String(m.count) + ' units');
    if (m.lead_time_days != null) bits.push(String(m.lead_time_days) + ' day lead time');
    if (attrs.monthly_capacity != null) bits.push(String(attrs.monthly_capacity) + ' pairs a month' +
      (m.count != null && Number(m.count) > 1 ? ' in all' : ''));
    if (attrs.min_order != null) bits.push('minimum order ' + String(attrs.min_order) + ' pairs');
    const extra = Object.keys(attrs)
      .filter((k) => ROW_ATTRS.indexOf(k) === -1)
      .map((k) => attrLabel('machine', k) + ': ' + attrValueText(attrs[k]))
      .filter(Boolean);
    return '<div class="lmach"><b>' + esc(m.name || '') + '</b>' +
      (bits.length ? '<br>' + esc(bits.join(' · ')) : '') +
      (extra.length ? '<br>' + esc(extra.join(' · ')) : '') +
      (m.notes ? '<br>' + esc(m.notes) : '') + '</div>';
  }

  function attrLabel(appliesTo, key) {
    const defs = (vocab && vocab.attributes && vocab.attributes[appliesTo]) || [];
    const hit = defs.find((d) => d.key === key);
    return hit ? hit.label : key;
  }
  function attrValueText(v) {
    if (Array.isArray(v)) return v.join(', ');
    if (typeof v === 'boolean') return v ? 'Yes' : 'No';
    return String(v == null ? '' : v);
  }

  function revisionSummary(rev) {
    if (!rev) return '';
    const rows = [];
    const address = [rev.address_line, rev.town, rev.state_province, rev.postcode, rev.country].filter(Boolean).join(', ');
    if (address) rows.push(['Address', address]);
    const ships = (rev.ships_to || []).map((t) => termLabel(vocab && vocab.regions, t));
    if (ships.length) rows.push(['Ships to', ships.join(', ')]);
    const services = (rev.services || []).map((t) => termLabel(vocab && vocab.services, t));
    if (services.length) rows.push(['Services', services.join(', ')]);
    /* Old revisions (before plan 055) carried a listing-level capacity. */
    if (rev.monthly_capacity != null && !(rev.machines || []).some((m) => m.attributes && m.attributes.monthly_capacity != null)) rows.push(['Monthly capacity', String(rev.monthly_capacity) + ' units']);
    if (rev.quality_notes) rows.push(['Quality systems', rev.quality_notes]);
    Object.keys(rev.attributes || {}).forEach((k) => {
      const text = attrValueText(rev.attributes[k]);
      if (text) rows.push([attrLabel('listing', k), text]);
    });
    const machines = (rev.machines || []).map(machineSummary).join('');
    return '<dl class="lread">' +
      rows.map((r) => '<dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1]) + '</dd>').join('') +
      '</dl>' +
      (machines ? '<div class="lsec" style="margin-top:16px"><div class="lsec__h">' +
        esc(machineNounPlural()) + '</div>' + machines + '</div>' : '');
  }

  function renderPending(d) {
    /* An invited lab's first listing, sent and being made live, is not
       "under review" (3 December 2026). */
    if (goingLive(d)) {
      if (!lastPay && d.pay && d.pay.method === 'card_setup') lastPay = d.pay;
      renderGoingLive(lastPay, d.pending || null, false, (d.membership && d.membership.period) || '');
      return;
    }
    const liveBlock = d.live
      ? '<div class="lsec"><div class="lsec__h">Live now</div>' + revisionSummary(d.live) + '</div>'
      : '';
    /* A pending edit (plan 068) is shown as what it changes, field by field,
       not as the whole revision printed again under the live one. */
    const changes = Array.isArray(d.pending_changes) ? d.pending_changes : [];
    const waiting = d.live && changes.length ? changeTable(changes) : revisionSummary(d.pending);
    body().innerHTML =
      '<div class="notice-warn notice-warn--block" id="listingLockNotice"><span>' +
      (d.live
        ? 'Under review. Your listing stays as it is until we have approved these changes; you can edit again once we have.'
        : 'Under review. NexPoint checks every listing personally; you can edit again once it is approved.' +
          /* Will, 14 December 2026: a lab that found the form by itself
             reads the start date it was given, as an invited lab does. */
          (longDay(d.paid_from) ? ' Once we approve it, your membership starts on ' + longDay(d.paid_from) + ' and nothing is charged before then.' : '')) +
      '</span></div>' +
      liveBlock +
      '<div class="lsec"><div class="lsec__h">' +
      (d.live ? 'Waiting for review' : 'What you sent us') + '</div>' +
      waiting + '</div>';
  }

  /* ══════════════ the form ══════════════ */

  /* A field's line of help, where the worker's definition carries none: the
     qualifications box Jeff Lewis (GOS Labs) asked for on 10 December 2026
     (migration 0118). */
  const ATTR_HINTS = { professional_qualifications: 'The letters after your name, such as C.Ped. (C).' };

  function fieldsFor(defs, idFor) {
    return defs.map((def) => {
      const id = idFor(def.key);
      const help = def.hint || ATTR_HINTS[def.key] || '';
      const hint = help ? '<span class="np-hint">' + esc(help) + '</span>' : '';
      const label = '<label for="' + esc(id) + '">' + esc(def.label) +
        (def.required ? '' : ' (optional)') + hint + '</label>';
      if (def.type === 'boolean') {
        return '<div class="field full"><label class="np-terms-tick" for="' + esc(id) + '">' +
          '<input type="checkbox" id="' + esc(id) + '"> ' + esc(def.label) + '</label></div>';
      }
      if (def.type === 'select') {
        const opts = ['<option value=""></option>'].concat(
          (def.options || []).map((o) => '<option value="' + esc(o) + '">' + esc(o) + '</option>'));
        return '<div class="field full">' + label + '<select id="' + esc(id) + '">' + opts.join('') + '</select></div>';
      }
      if (def.type === 'number') {
        return '<div class="field full">' + label + '<input id="' + esc(id) + '" type="number" step="1" inputmode="numeric"></div>';
      }
      /* text and multiselect both take an input; multiselect gets a type-ahead.
         A fixed list does not invite typing (plan 095): only a field with no
         list of its own takes the host's own words. */
      return '<div class="field full">' + label + '<input id="' + esc(id) + '"' +
        (def.type === 'text' ? ' maxlength="500"' : '') +
        (def.type === 'multiselect'
          ? ' placeholder="' + (Array.isArray(def.options) && def.options.length
            ? 'Select from the list' : 'Select from the list or type your own') + '"'
          : '') + '></div>';
    }).join('');
  }

  function wireAttrFields(defs, idFor, values) {
    defs.forEach((def) => {
      const id = idFor(def.key);
      const node = el(id);
      if (!node) return;
      const v = values ? values[def.key] : undefined;
      if (def.type === 'multiselect') {
        TA[id] = NPTypeahead.attach(node, {
          options: (def.options || []).map((o) => ({ term: o, label: o })),
          multi: true, allowFree: !def.options,
          value: Array.isArray(v) ? v.map((o) => ({ term: o, label: o })) : [],
        });
        return;
      }
      if (def.type === 'boolean') { node.checked = !!v; return; }
      if (v != null) node.value = String(v);
    });
  }

  /* The first fixed-list field with words still in its box, or null (plan
     095). A field that takes typed words has none left after commit(), so
     this only ever speaks for a fixed list, where words that are not on it
     would otherwise be dropped without a word. */
  function leftoverIn(defs, idFor) {
    for (let i = 0; i < defs.length; i += 1) {
      const def = defs[i];
      if (def.type !== 'multiselect') continue;
      const id = idFor(def.key);
      const left = TA[id] && TA[id].pending ? TA[id].pending() : '';
      if (left) {
        return { focus: id, error: '"' + left + '" is not on the ' + String(def.label || def.key).toLowerCase() +
          ' list. Choose from the list, or clear the box and name it under Quality systems and standards.' };
      }
    }
    return null;
  }

  function readAttrFields(defs, idFor) {
    const out = {};
    defs.forEach((def) => {
      const id = idFor(def.key);
      const node = el(id);
      if (!node) return;
      if (def.type === 'multiselect') {
        const list = TA[id] ? TA[id].value() : [];
        if (list && list.length) out[def.key] = list;
        return;
      }
      if (def.type === 'boolean') { if (node.checked) out[def.key] = true; return; }
      const raw = node.value.trim();
      if (!raw) return;
      if (def.type === 'number') {
        const n = Number(raw);
        if (Number.isFinite(n)) out[def.key] = n;
        return;
      }
      out[def.key] = raw;
    });
    return out;
  }

  function pickChip(name, term, label, on) {
    return '<label class="pick' + (on ? ' is-on' : '') + '">' +
      '<input type="checkbox" data-' + name + '="' + esc(term) + '"' + (on ? ' checked' : '') + '>' +
      '<span>' + esc(label) + '</span></label>';
  }

  /* `tail` is a second part of the label that may drop to a line of its own
     (how a membership choice is paid, 3 December 2026): the membership panel
     is a narrow column, and its pills do not wrap by themselves. The style
     rides here, not in portal.css, which a browser may hold for hours. */
  function pickRadio(name, value, label, on, tail) {
    return '<label class="pick' + (on ? ' is-on' : '') + '"' +
      (tail ? ' style="white-space:normal;line-height:1.35;border-radius:16px"' : '') + '>' +
      '<input type="radio" name="' + esc(name) + '" value="' + esc(value) + '"' + (on ? ' checked' : '') + '>' +
      '<span>' + esc(label) + (tail ? ', <span style="white-space:nowrap">' + esc(tail) + '</span>' : '') + '</span></label>';
  }
  /* The membership panel (D4, register 20 Oct 2026; Host Agreement 1.3 §3:
     "you choose yearly or monthly on the listing form"; invoiced in pounds
     whatever the host's country, the register's amendment of 21 Oct 2026).
     Supersedes plan 055's decision 13. On an edit the membership is a
     statement (P3: to change how they pay a host emails the desk); a billed
     site is told nothing more is to choose (P4); a first listing chooses,
     prefilled from a declined revision's choice when there is one. */
  function membershipHtml(d, editing) {
    /* Plan 111: a location we include at no charge has nothing to choose. */
    if (included()) {
      return '<div class="lsec__h">Your membership</div>' +
        '<p class="body"><strong>Included at no charge.</strong> This location is part of your membership, so there is ' +
        'nothing to choose and nothing to pay for it.</p>';
    }
    const m = (d && d.membership) || (mine && mine.membership) || null;
    const words = (p) => (p === 'monthly' ? 'monthly, £100 a month' : p === 'annual' ? 'yearly, £1,000 a year' : '');
    if (editing) {
      const period = words(m && m.period);
      return '<div class="lsec__h">Your membership</div>' +
        '<p class="body">' + (period ? 'Your membership is ' + esc(period) + '. ' : '') +
        'One membership covers both the 3D Print Hub and the Mill Hub. To change how you pay, email ' +
        '<a href="mailto:hello@nexpoint.co.uk">hello@nexpoint.co.uk</a>.</p>';
    }
    if (m && m.billed) {
      const has = m.period === 'monthly' ? 'a monthly membership, £100 a month'
        : m.period === 'annual' ? 'a yearly membership, £1,000 a year' : 'its membership';
      return '<div class="lsec__h">Your membership</div>' +
        '<p class="body">Your site already has ' + esc(has) + '. One membership covers both the ' +
        '3D Print Hub and the Mill Hub, so there is nothing more to choose.</p>';
    }
    const chosen = (d && d.prefill && d.prefill.billing_period) || '';
    /* How each choice is paid (Will, 3 December 2026), in the worker's own
       words for it: yearly by bank transfer, monthly by card, or by bank
       transfer too while there is no card link. A worker that sends no
       `pay_methods` gets the labels as they were. */
    const pm = m && m.pay_methods && typeof m.pay_methods === 'object' ? m.pay_methods : null;
    const paidBy = (way) => (way === 'card' ? 'paid by card' : way === 'bank' ? 'paid by bank transfer' : '');
    return '<div class="lsec__h">Hosting membership</div>' +
      '<p class="body"><strong>£1,000 a year, or £100 a month</strong>, invoiced in pounds whatever your country. ' +
      'One membership covers hosting on both the 3D Print Hub and the Mill Hub.</p>' +
      '<div class="lgroup" role="radiogroup" aria-label="Billing period">' +
      pickRadio('billing', 'annual', 'Yearly: £1,000 a year', chosen === 'annual', pm ? paidBy(pm.annual) : '') +
      pickRadio('billing', 'monthly', 'Monthly: £100 a month', chosen === 'monthly', pm ? paidBy(pm.monthly) : '') +
      '</div><span class="np-hint">' + (invitedFirst(d) && d.payment_barrier === true
        ? (longDay(d.paid_from)
          ? 'Choose one. Monthly: your listing goes live once you have saved your card, first charged on ' +
            longDay(d.paid_from) + '. Yearly: it goes live once your invoice is paid.'
          : 'Choose one. Your listing goes live once your first payment is made, on the next step.')
        : invitedFirst(d) && longDay(d.paid_from)
        ? 'Choose one. Your listing goes live when you send this form. Your membership starts on ' +
          longDay(d.paid_from) + ' and nothing is charged before then.'
        : invitedFirst(d)
        ? 'Choose one. Your listing goes live when you send this form, and you pay your first invoice on the next step.'
        /* Will, 14 December 2026: a lab that found the form by itself is
           given the same start date while it is in force. */
        : longDay(d && d.paid_from)
        ? 'Choose one. We check every listing before it goes live. Once we approve yours, your membership starts on ' +
          longDay(d.paid_from) + ' and nothing is charged before then.'
        : 'Choose one. Nothing is charged until we approve your listing.') + '</span>';
  }
  /* The base service is fixed (Will, 6 Oct): every host prints or mills, so
     the first chip is a statement, not a choice. */
  function fixedServiceLabel() { return HUB === 'mill' ? 'Mill +' : 'Print +'; }
  /* The listing attributes in the order Will wrote them; anything the admin
     defines later follows in its own order. */
  function orderDefs(defs, first) {
    const byKey = {};
    defs.forEach((d) => { byKey[d.key] = d; });
    return first.map((k) => byKey[k]).filter(Boolean)
      .concat(defs.filter((d) => first.indexOf(d.key) === -1));
  }

  /* Capacity and minimum order live on each machine row (Will, 12 Oct 2026,
     plan 055, decision 14), as the worker's machine attributes
     monthly_capacity and min_order. They are drawn here by hand so the row
     carries them even when the vocabulary answers no machine definitions,
     and the matching definitions are skipped so they do not appear twice. */
  const ROW_ATTRS = ['monthly_capacity', 'min_order'];
  function rowDefs() {
    return ((vocab && vocab.attributes && vocab.attributes.machine) || []).filter((d) => ROW_ATTRS.indexOf(d.key) === -1);
  }
  function machineRowHtml(n, m) {
    const defs = rowDefs();
    const attrs = (m && m.attributes) || {};
    /* Each row is one kind of machine, numbered (GOS Labs, 10 Dec 2026: Jeff
       did not see that the box was for one printer and the next went in a
       box of its own). The number is set by updateRemoveButtons. */
    return '<div class="mrow" data-mrow="' + n + '">' +
      '<p class="mrow__n">' + esc(machineNounTitle()) + ' <span class="mrow__num"></span></p>' +
      '<button class="mrow__rm" type="button" id="m-' + n + '-remove">Remove</button>' +
      '<div class="field full"><label for="m-' + n + '-machine">Make and model</label>' +
      '<input id="m-' + n + '-machine" placeholder="Select from the list or type your own"></div>' +
      '<div class="field full"><label for="m-' + n + '-materials">Material(s) on this ' + esc(machineNoun()) + '</label>' +
      '<input id="m-' + n + '-materials" placeholder="Select from the list or type your own"></div>' +
      '<div class="field full"><label for="m-' + n + '-process">Process (optional)</label>' +
      '<input id="m-' + n + '-process" placeholder="Select from the list or type your own"></div>' +
      '<div class="field"><label for="m-' + n + '-count">How many</label>' +
      '<input id="m-' + n + '-count" type="number" min="1" step="1" inputmode="numeric" value="' +
      esc(m && m.count != null ? String(m.count) : '1') + '"></div>' +
      '<div class="field"><label for="m-' + n + '-lead">Lead time to shipping (days)</label>' +
      '<input id="m-' + n + '-lead" type="number" min="0" step="1" inputmode="numeric" value="' +
      esc(m && m.lead_time_days != null ? String(m.lead_time_days) : '') + '">' +
      (inGroup() ? '<span class="np-hint" data-door' + (madeElsewhere() ? '' : ' hidden') + '>' + esc(DOOR_LINE) + '</span>' : '') +
      '</div>' +
      '<div class="field"><label for="m-' + n + '-capacity">Monthly capacity in pairs, all of them together</label>' +
      '<input id="m-' + n + '-capacity" type="number" min="0" step="1" inputmode="numeric" value="' +
      esc(attrs.monthly_capacity != null ? String(attrs.monthly_capacity) : '') + '"></div>' +
      '<div class="field"><label for="m-' + n + '-minorder">Minimum order, pairs a month (optional)</label>' +
      '<input id="m-' + n + '-minorder" type="number" min="0" step="1" inputmode="numeric" value="' +
      esc(attrs.min_order != null ? String(attrs.min_order) : '') + '"></div>' +
      '<div class="field full"><label for="m-' + n + '-notes">Notes (optional)</label>' +
      '<input id="m-' + n + '-notes" value="' + esc((m && m.notes) || '') + '"></div>' +
      fieldsFor(defs, (k) => 'm-' + n + '-attr-' + k) +
      '</div>';
  }

  /* The process a machine runs, from its make and model (GOS Labs, 10 Dec
     2026: Jeff's Formlabs Fuse 1+ showed FDM/FFF). Only a term the
     vocabulary offers is used; anything unknown leaves the box alone. */
  const PROCESS_OF = [
    [/\b(mjf|multi ?jet|jet fusion)\b|^hp\b/i, 'mjf'],
    [/\bfuse\b|sinterit|sintratec|\bsls\b|\beos\b|farsoon|prodways/i, 'sls'],
    [/\bform ?[1-4]\b|\bsla\b/i, 'sla'],
    [/\bdlp\b|carbon|asiga|envisiontec/i, 'dlp'],
    [/prusa|bambu|ultimaker|raise ?3d|creality|markforged|modix|bcn3d|\bfdm\b|\bfff\b/i, 'fdm_fff'],
  ];
  function processOf(name) {
    const hit = PROCESS_OF.find((r) => r[0].test(name || ''));
    const opts = (vocab && vocab.processes) || [];
    return hit && opts.some((o) => o.term === hit[1]) ? hit[1] : '';
  }
  function fillProcess(n, auto) {
    const proc = TA['m-' + n + '-process'];
    const mach = TA['m-' + n + '-machine'];
    if (!auto.on || !proc || !mach) return;
    const picked = mach.chosen();
    const term = processOf(picked.length ? picked[0].label : el('m-' + n + '-machine').value);
    if (term) proc.set([{ term: term, label: termLabel(vocab && vocab.processes, term) }]);
    else if (auto.filled) proc.clear();
    auto.filled = !!term;
  }

  function addMachineRow(m, focusIt) {
    const n = ++rowSeq;
    const host = el('machineRows');
    if (!host) return;
    host.insertAdjacentHTML('beforeend', machineRowHtml(n, m));
    const defs = (vocab && vocab.attributes && vocab.attributes.machine) || [];
    const attrs = Object.assign({}, (m && m.attributes) || {});
    const proc = attrs.process; delete attrs.process;

    /* Filled for the lab only while the process box is empty or was filled
       here: a process the lab chose itself is never changed. */
    const autoProc = { on: !proc, filled: false };
    TA['m-' + n + '-machine'] = NPTypeahead.attach(el('m-' + n + '-machine'), {
      options: (vocab && vocab.machines) || [], allowFree: true,
      value: m && m.name ? [{ term: m.name, label: m.name }] : [],
      onChange: () => fillProcess(n, autoProc),
    });
    el('m-' + n + '-machine').addEventListener('change', () => fillProcess(n, autoProc));
    TA['m-' + n + '-materials'] = NPTypeahead.attach(el('m-' + n + '-materials'), {
      options: (vocab && vocab.materials) || [], multi: true, allowFree: true,
      value: (m && m.materials ? m.materials : []).map((t) => ({ term: t, label: termLabel(vocab && vocab.materials, t) })),
    });
    TA['m-' + n + '-process'] = NPTypeahead.attach(el('m-' + n + '-process'), {
      options: (vocab && vocab.processes) || [], allowFree: true,
      value: proc ? [{ term: proc, label: termLabel(vocab && vocab.processes, proc) }] : [],
      onChange: () => { autoProc.on = false; },
    });
    el('m-' + n + '-process').addEventListener('input', () => { autoProc.on = false; });
    wireAttrFields(defs, (k) => 'm-' + n + '-attr-' + k, attrs);

    el('m-' + n + '-remove').addEventListener('click', () => removeMachineRow(n));
    updateRemoveButtons();
    if (focusIt) el('m-' + n + '-machine').focus();
  }

  function removeMachineRow(n) {
    const row = document.querySelector('[data-mrow="' + n + '"]');
    if (!row) return;
    const rows = document.querySelectorAll('#machineRows .mrow');
    if (rows.length <= 1) return;
    row.remove();
    updateRemoveButtons();
    const add = el('addMachineRow');
    if (add) add.focus();
  }

  /* One row is the minimum a listing can carry, so the last Remove is hidden
     rather than offered and then refused. */
  function updateRemoveButtons() {
    const rows = document.querySelectorAll('#machineRows .mrow');
    rows.forEach((row, i) => {
      const num = row.querySelector('.mrow__num');
      if (num) num.textContent = String(i + 1);
      const btn = row.querySelector('.mrow__rm');
      if (!btn) return;
      btn.hidden = rows.length <= 1;
      const nameInput = row.querySelector('input[id$="-machine"]');
      const named = nameInput && nameInput.value.trim();
      btn.setAttribute('aria-label', named ? 'Remove ' + named : 'Remove this ' + machineNoun());
    });
  }

  /* ── where the work is made (plan 111) ──────────────────────────────── */
  const DOOR_LINE = 'Door to door: include shipping to this location\'s customers.';
  /* the value a country box holds, typed or chosen */
  function countryIn(id) {
    const t = TA[id];
    const c = t && t.chosen && t.chosen()[0];
    return String((el(id) && el(id).value.trim()) || (c && c.label) || '').trim();
  }
  /* True when "Where is the work made?" names a country other than the
     location's own: then, and only then, each lead time runs door to door. */
  function madeElsewhere() {
    if (!el('siteMadeIn')) return false;
    const made = countryIn('siteMadeIn').toLowerCase(), site = countryIn('siteCountry').toLowerCase();
    return !!made && !!site && made !== site;
  }
  function syncDoorLines() {
    const on = madeElsewhere();
    document.querySelectorAll('#machineRows [data-door]').forEach((n) => { n.hidden = !on; });
  }
  /* The made-in box follows the location's country until the lab changes it. */
  let madeTouched = false;
  function followCountry() {
    if (!TA.siteMadeIn || madeTouched) { syncDoorLines(); return; }
    const c = countryIn('siteCountry');
    if (c) TA.siteMadeIn.set(c);
    syncDoorLines();
  }
  function madeInHtml() {
    if (!inGroup()) return '';
    return '<div class="field full"><label for="siteMadeIn">Where is the work made?</label>' +
      '<input id="siteMadeIn" placeholder="Start typing">' +
      '<span class="np-hint">The country where this location\'s orders are made. When it is not the country above, ' +
      'labs and clinics searching the hubs see where it is made and where it is delivered.</span></div>';
  }

  /* ── copy printers and materials from another location (plan 111) ──── */
  function copySources(editing) {
    if (editing || !inGroup()) return [];
    const L = locs(), me = L.chosenId();
    return L.current().locations.filter((l) => l.org_id !== me &&
      (l.listing_status === 'live' || l.listing_status === 'live_pending_edit'));
  }
  function copyHtml(sources) {
    if (!sources.length) return '';
    return '<div class="lsec"><div class="lsec__h">Copy ' + esc(machineNounPlural()) + ' and materials from</div>' +
      '<div class="form-grid"><div class="field full"><label for="copyFrom">Another of your locations</label>' +
      '<select id="copyFrom">' + sources.map((l) => '<option value="' + esc(l.org_id) + '">' + esc(locs().tabName(l)) +
        (l.country ? ' (' + esc(l.country) + ')' : '') + '</option>').join('') + '</select>' +
      '<span class="np-hint">Fills in the make, model, number and materials of each one. Add the lead time and capacity for this location yourself.</span></div></div>' +
      '<div class="modal-actions" style="justify-content:flex-start;margin-top:12px">' +
      '<button class="btn btn-outline" type="button" id="copyGo">Copy them into this form</button></div>' +
      '<p class="np-hint" id="copyMsg" role="status" hidden></p></div>';
  }
  async function copyFrom() {
    const pick = el('copyFrom'), btn = el('copyGo'), msg = el('copyMsg');
    if (!pick || !btn) return;
    const id = pick.value;
    const L = locs();
    btn.disabled = true;
    const d = await api('/listings/mine?hub=' + encodeURIComponent(HUB), { npLocation: id === L.homeId() ? '' : id });
    btn.disabled = false;
    const live = d && !d.error && d.live && Array.isArray(d.live.machines) ? d.live : null;
    if (!live || !live.machines.length) {
      if (msg) { msg.hidden = false; msg.textContent = 'That location has nothing on ' + HUB_NAME + ' to copy yet.'; }
      return;
    }
    const host = el('machineRows');
    Object.keys(TA).filter((k) => /^m-\d+-/.test(k)).forEach((k) => { delete TA[k]; });
    host.innerHTML = '';
    live.machines.forEach((m) => {
      const a = m.attributes || {};
      addMachineRow({ name: m.name, materials: m.materials || [], count: m.count,
        attributes: a.process ? { process: a.process } : {} }, false);
    });
    syncDoorLines();
    if (msg) {
      msg.hidden = false;
      const n = live.machines.length;
      msg.textContent = 'Copied ' + n + ' ' + (n === 1 ? machineNoun() : machineNounPlural()) + '. Add each one\'s lead time for this location.';
    }
  }

  function renderForm(d) {
    const u = (window.NPAccount && NPAccount.user) || {};
    const live = d.live || null;
    /* `rev` is what the fields are filled from: the live revision when
       editing one, or (from renderDeclined) the declined revision the host
       is resubmitting. `editing` stays bound to a true live listing, not to
       whether there is anything to prefill from, so a declined resubmission
       still reads and submits as a first listing. */
    const rev = live || d.prefill || null;
    /* Assume the tick is needed until GET /terms/current says otherwise: a
       submit that lands before that call resolves must be stopped by this
       form, not by a 422 from the worker. */
    hostTerms = null;
    termsRequired = !d.host_terms_accepted_version_id;
    const editing = !!live;
    editingLive = editing;
    const invited = !editing && invitedFirst(d);
    /* Straight from setting the password (joined=1, assets/hub-account.js). */
    const justJoined = !editing && /(?:^|[?&])joined=1(?:&|$)/.test(location.search);
    const listingDefs = (vocab && vocab.attributes && vocab.attributes.listing) || [];
    const regions = (vocab && vocab.regions) || [];
    const services = (vocab && vocab.services) || [];

    const chosenRegions = (rev && rev.ships_to) || [];
    const chosenServices = (rev && rev.services) || [];
    const serviceTerms = services.map((s) => s.term);
    const extraServices = chosenServices.filter((t) => serviceTerms.indexOf(t) === -1);
    const regionTerms = regions.map((r) => r.term);
    const extraRegions = chosenRegions.filter((t) => regionTerms.indexOf(t) === -1);

    body().innerHTML =
      (justJoined ? '<p class="body lform-joined" role="status"><strong>Your password is set and your account is ready.</strong> ' +
        'Last step: fill in this form. It takes about five minutes.</p>' : '') +
      /* The note opens on the site's name alone (Will, 4 December 2026): no
         "Listing", and no email address, which the lab knows and the bar shows. */
      '<p class="body lform-intro"><strong>' + esc(siteNameOf(u)) + '</strong>, ' +
      (editing
        /* D6 (plan 068; Host Agreement 1.3 §2), with P1: a mixed save waits in full. */
        ? (d && d.payment_held && typeof d.payment_held === 'object'
          ? 'your listing is approved and goes on ' + HUB_NAME + ' once your ' +
            (d.payment_held.needs === 'card' ? 'card is saved' : 'payment is made') +
            ': open your account page for the button. '
          : 'your listing is live. ') + 'A change to your capacity, a lead time or how many you have of a machine already ' +
          'on your listing goes live when you save it. Anything else is reviewed first, and your listing stays as it is ' +
          'meanwhile. If you change both kinds at once, the whole update waits for review.'
        : invited && d && d.payment_barrier === true
          ? 'NexPoint invited you to host, so there is no review wait: your listing goes live once your ' +
            (longDay(d.paid_from) ? 'card is saved (or, yearly, your invoice is paid). Your membership starts on ' +
              longDay(d.paid_from) + '.' : 'first payment is made, on the next step.')
        : invited
          ? (longDay(d && d.paid_from)
            ? 'NexPoint invited you to host, so your listing goes live when you send this form. Your membership starts on ' +
              longDay(d.paid_from) + '.'
            : 'NexPoint invited you to host, so your listing goes live when you send this form. You pay your first invoice on the next step.')
          : 'NexPoint checks every listing personally; nothing appears until we have approved it.') +
      '</p>' +
      '<form id="listingForm" novalidate>' +
      copyHtml(copySources(editing)) +

'<div class="lsec"><div class="lsec__h">Your site</div><div class="form-grid">' +
      /* Not an input, so not a `for`: the site name is read off the account
         and shown, and a label pointing at a paragraph labels nothing. The
         hint is in the Host Agreement's words (§2). */
      '<div class="field full"><label>Site name</label>' +
      '<p class="body lform-fixed" id="siteName">' + esc(siteNameOf(u)) + '</p>' +
      '<span class="np-hint">Taken from your NexPoint account, and shown to seekers who have accepted the Seeker Agreement; ' +
      'your contact details are released only when you accept an introduction.</span></div>' +
      '<div class="field full"><label for="siteAddress1">Business address</label>' +
      '<input id="siteAddress1" value="' + esc((rev && rev.address_line) || '') + '"></div>' +
      '<div class="field full"><label for="siteAddress2">Address line 2 (optional)</label>' +
      '<input id="siteAddress2"></div>' +
      '<div class="field"><label for="siteTown">Town or city</label>' +
      '<input id="siteTown" value="' + esc((rev && rev.town) || u.town || '') + '"></div>' +
      '<div class="field"><label for="sitePostcode">Postcode (optional)</label>' +
      '<input id="sitePostcode" value="' + esc((rev && rev.postcode) || '') + '"></div>' +
      '<div class="field full"><label for="siteCountry">Country</label>' +
      '<input id="siteCountry" placeholder="Start typing"></div>' +
      /* Canada and the USA only (14 Dec 2026); filled by syncStateField */
      (function () {
        const kind = stateKind((rev && rev.country) || u.country || '');
        return '<div class="field" id="siteStateField"' + (kind ? ' data-kind="' + kind + '"' : ' hidden') + '>' +
          '<label for="siteState" id="siteStateLabel">' + esc(kind ? STATES[kind].label : 'State or province') + '</label>' +
          '<select id="siteState">' + (kind ? stateOptions(kind, rev && rev.state_province) : '') + '</select></div>';
      })() +
      madeInHtml() +
      '</div></div>' +

      /* The map first (decision 17, plan 055): a click on a region ticks its
         chip below, and the chips stay as the accessible, keyboard-reachable
         truth. The map card carries its own Worldwide and Own country only
         pills, so the old Own country only button is drawn only when the map
         module is missing: never two controls for one thing. */
      '<div class="lsec"><div class="lsec__h">Where you ship</div>' +
      '<div class="wm-card" id="shipsToMap"></div>' +
      '<div class="lgroup" id="shipsTo" role="group" aria-label="Where you ship">' +
      regions.map((r) => pickChip('region', r.term, r.label, chosenRegions.indexOf(r.term) !== -1)).join('') +
      extraRegions.map((t) => pickChip('region', t, termLabel(regions, t), true)).join('') +
      (window.NPWorldMap ? '' : '<button class="pick" type="button" id="shipsToOwn">Own country only</button>') +
      '</div></div>' +

      /* The base service is fixed (Will, 6 Oct): every host prints, so the
         first chip is a statement, not a choice. */
      '<div class="lsec"><div class="lsec__h">Other services</div>' +
      '<div class="lgroup" id="services" role="group" aria-label="Other services">' +
      '<span class="pick is-on is-fixed" aria-disabled="true"><span>' + esc(fixedServiceLabel()) + '</span></span>' +
      services.map((s) => pickChip('service', s.term, s.label, chosenServices.indexOf(s.term) !== -1)).join('') +
      extraServices.map((t) => pickChip('service', t, termLabel(services, t), true)).join('') +
      '</div></div>' +

      '<div class="lsec"><div class="lsec__h">' + esc(machineNounPlural()) + '</div>' +
      '<p class="lform-rows-hint">One box for each kind of ' + esc(machineNoun()) + '. Several of the same model go in one box, ' +
        'with the number under How many. A different model goes in a box of its own: press Add another ' +
        esc(machineNoun()) + '.</p>' +
      '<div id="machineRows"></div>' +
      '<button class="btn btn-outline" type="button" id="addMachineRow">' +
        '<span class="material-symbols-outlined" aria-hidden="true">add_circle</span>Add another ' + esc(machineNoun()) + '</button>' +
      '</div>' +

      /* Certifications, then the quality notes (Will, 12 Oct 2026, plan 055):
         capacity and the minimum order moved into each machine row, and the
         listing-level minimum order definition is retired. */
      '<div class="lsec"><div class="lsec__h">Quality</div><div class="form-grid">' +
      fieldsFor(orderDefs(listingDefs.filter((d) => d.key !== 'min_order_units'), ['certifications']), (k) => 'attr-' + k) +
      '<div class="field full"><label for="qualityNotes">Quality systems and standards' +
      '<span class="np-hint">Any standards you hold, and how you inspect, calibrate and package. ' +
        'Read by the NexPoint desk, not published.</span></label>' +
      '<textarea id="qualityNotes" placeholder="For example: ISO 9001, in-house testing of every batch">' +
        esc((rev && rev.quality_notes) || '') + '</textarea></div>' +
      '</div></div>' +

      /* The membership beside the Host Agreement (D4, register 20 Oct 2026;
         Host Agreement 1.3 §3: "you choose yearly or monthly on the listing
         form"). Supersedes plan 055's decision 13. The panel states the
         membership only; the recurring fee is in the agreement beside it. */
      '<div class="lsec lcommit" id="hostCommit">' +
      '<div class="lmember" id="hostMembership">' + membershipHtml(d, editing) + '</div>' +
      '<div id="hostTermsBlock"></div>' +
      '</div>' +
      '<p class="np-sign-error" id="listingErr" style="display:none"></p>' +
      '<div class="modal-actions"><button class="btn btn-primary" type="submit" id="listingSubmit">' +
      (editing ? 'Save changes' : invited ? 'Send your listing and go live' : 'Send your listing for review') + '</button></div>' +
      '</form>';

    TA.siteCountry = NPTypeahead.attach(el('siteCountry'), {
      options: countryOptions(), allowFree: true,
      value: (rev && rev.country) || u.country || '',
      onChange: (v) => { syncStateField(v); followCountry(); },
    });
    madeTouched = false;
    if (el('siteMadeIn')) {
      const own = (rev && rev.country) || (here() && here().country) || u.country || '';
      const made = (rev && rev.made_in_country) || own;
      madeTouched = !!(rev && rev.made_in_country && rev.made_in_country !== own);
      TA.siteMadeIn = NPTypeahead.attach(el('siteMadeIn'), {
        options: countryOptions(), allowFree: true, value: made,
        onChange: () => { madeTouched = true; syncDoorLines(); },
      });
      el('siteMadeIn').addEventListener('input', () => { madeTouched = true; syncDoorLines(); });
      el('siteCountry').addEventListener('input', () => { if (!madeTouched && TA.siteMadeIn) TA.siteMadeIn.set(countryIn('siteCountry')); syncDoorLines(); });
    }
    if (el('copyGo')) el('copyGo').addEventListener('click', copyFrom);
    wireAttrFields(listingDefs, (k) => 'attr-' + k, (rev && rev.attributes) || {});

    /* chips toggle their own class; one delegated listener per group. A
       radio in the billing group moves the class to the one chosen. */
    ['shipsTo', 'services', 'hostMembership'].forEach((groupId) => {
      const group = el(groupId);
      if (!group) return;
      group.addEventListener('change', (e) => {
        const box = e.target;
        if (!box || (box.type !== 'checkbox' && box.type !== 'radio')) return;
        if (box.type === 'radio') group.querySelectorAll('.pick').forEach((l) => l.classList.remove('is-on'));
        const label = box.closest('.pick');
        if (label) label.classList.toggle('is-on', box.checked);
      });
    });

    /* The map mounts once the chips are in the DOM, so its first sync()
       reads them as rendered: a live revision's regions arrive already
       ticked. Without the module the card stays empty and the old button
       stands in. */
    const mapBox = el('shipsToMap');
    shipMap = (window.NPWorldMap && mapBox)
      ? NPWorldMap.mount({ el: mapBox, mode: 'pick', group: el('shipsTo'), onOwn: ownCountryOnly })
      : null;
    if (!shipMap && mapBox) mapBox.remove();
    if (el('shipsToOwn')) el('shipsToOwn').addEventListener('click', ownCountryOnly);
    el('addMachineRow').addEventListener('click', () => addMachineRow(null, true));
    el('listingForm').addEventListener('submit', onSubmit);
    el('machineRows').addEventListener('input', updateRemoveButtons);

    const machines = (rev && rev.machines) || [];
    if (machines.length) machines.forEach((m) => addMachineRow(m, false));
    else addMachineRow(null, false);
    syncDoorLines();

    renderTermsBlock();
  }

  function ownCountryOnly() {
    const country = TA.siteCountry ? TA.siteCountry.value() : val('siteCountry');
    const region = regionForCountry(country);
    if (!region) {
      showError(country
        ? 'We do not know which region that country sits in. Tick the regions yourself.'
        : 'Tell us your country first, then we can tick the region for you.', 'siteCountry');
      return;
    }
    const group = el('shipsTo');
    if (!group) return;
    group.querySelectorAll('input[data-region]').forEach((box) => {
      box.checked = box.getAttribute('data-region') === region;
      const lab = box.closest('.pick');
      if (lab) lab.classList.toggle('is-on', box.checked);
    });
    clearError();
    if (shipMap) shipMap.sync();
  }

  /* ── the Host Agreement ────────────────────────────────────────────
     Layer 2 of the three terms layers. Accepted once per site per hub: the
     tick appears on a first listing, or when the current version is not the
     one this site accepted. Otherwise the page just says which one applies. */
  /* The commit row has two columns while the Host Agreement text and tick
     sit beside the membership panel; once the agreement is settled the right
     column holds one sentence, so the row collapses to one column and the
     sentence sits under the panel (Will, 21 Oct 2026). */
  function settledRow(on) {
    const row = el('hostCommit');
    if (row) row.classList.toggle('lcommit--settled', !!on);
  }

  async function renderTermsBlock() {
    const box = el('hostTermsBlock');
    if (!box) return;
    const accepted = mine ? mine.host_terms_accepted_version_id : null;
    box.innerHTML = '<p class="body" style="margin:0">Loading the Host Agreement…</p>';
    const d = await api('/terms/current?layer=host');
    if (!el('hostTermsBlock')) return;              /* the panel moved on */
    if (!d || d.error || !d.id) {
      hostTerms = null;
      if (accepted) {
        termsRequired = false;
        settledRow(true);
        el('hostTermsBlock').innerHTML = '<p class="body np-terms-held" style="margin:0">Your Host Agreement still applies. ' +
          '<a href="' + TERMS_PAGE + '" target="_blank" rel="noopener">Read it</a></p>';
        return;
      }
      termsRequired = true;
      el('hostTermsBlock').innerHTML =
        '<p class="np-sign-error" style="display:block">We could not load the Host Agreement. ' +
        'Refresh and try again, or email hello@nexpoint.co.uk.</p>';
      return;
    }
    hostTerms = d;
    if (accepted && accepted === d.id) {
      termsRequired = false;
      settledRow(true);
      el('hostTermsBlock').innerHTML = '<p class="body np-terms-held" style="margin:0">Your Host Agreement v' +
        esc(d.version) + ' still applies. <a href="' + TERMS_PAGE + '" target="_blank" rel="noopener">Read it</a> · ' +
        hostDownload(d.version) + '</p>';
      return;
    }
    termsRequired = true;
    settledRow(false);
    el('hostTermsBlock').innerHTML =
      hostTermsBody(d) +
      '<label class="np-terms-tick"><input type="checkbox" id="hostTick"> <span>' +
      'I accept the Host Agreement, version ' + esc(d.version) + '</span></label>';
  }
  const TERMS_PAGE = 'https://nexpoint.co.uk/hub/terms/#host';
  /* The Host Agreement's four points and a link to the full text (Terms Version 3), from the
     account module; the whole document in its box when that module is an older copy or has
     no points for this version. */
  function hostTermsBody(d) {
    const summary = window.NPAccount && typeof NPAccount.termsSummary === 'function'
      ? NPAccount.termsSummary('host', d) : '';
    return summary || ('<div class="terms-scroll">' + NP.markdownLite(d.body_md) + '</div>' +
      '<p class="np-terms-links">' + hostDownload(d.version) + '</p>');
  }
  function hostDownload(version) {
    const base = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? 'http://localhost:8787' : 'https://api.nexpoint.co.uk';
    return '<a class="np-terms-dl" href="' + esc(base + '/terms/host/' + encodeURIComponent(version) + '.pdf') + '" download>Download a copy</a>';
  }

  /* ══════════════ validation and submit ══════════════ */

  function showError(message, focusId) {
    const err = el('listingErr');
    if (err) { err.style.display = 'block'; err.textContent = message; }
    let node = focusId ? el(focusId) : null;
    /* a group of chips is not focusable itself: take the reader to its first
       control rather than leaving the caret where it was */
    if (node && typeof node.focus !== 'function') node = node.querySelector('input, button, select, textarea');
    if (node && node.tagName === 'DIV') node = node.querySelector('input, button, select, textarea') || node;
    if (node) {
      if (node.scrollIntoView) node.scrollIntoView({ block: 'center' });
      node.focus();
    }
  }
  function clearError() {
    const err = el('listingErr');
    if (err) { err.style.display = 'none'; err.textContent = ''; }
  }

  /* A refusal that arrives while an account change is in flight is written
     on a panel that is about to be rebuilt, so it is carried across the
     rebuild and put back on whatever comes up: the form's own error line
     where there is one, and a line of its own where there is not. */
  let carriedError = '';
  function carryError(message) { carriedError = message; }
  function flushCarriedError() {
    if (!carriedError) return;
    const message = carriedError;
    carriedError = '';
    if (el('listingErr')) { showError(message); return; }
    const box = body();
    if (!box) return;
    const p = document.createElement('p');
    p.className = 'np-sign-error';
    p.style.display = 'block';
    p.textContent = message;
    box.insertBefore(p, box.firstChild);
  }

  function chosen(groupId, attr) {
    const group = el(groupId);
    if (!group) return [];
    return Array.prototype.slice.call(group.querySelectorAll('input[data-' + attr + ']:checked'))
      .map((box) => box.getAttribute('data-' + attr));
  }

  function wholeNumber(raw) {
    if (raw === '') return null;
    const n = Number(raw);
    return Number.isInteger(n) ? n : NaN;
  }

  /* One machine row read off the page. `empty` says the host started a row
     and left it, which is not an error; `missing` names the first control a
     complete row still needs. */
  function readRow(row) {
    const n = row.getAttribute('data-mrow');
    const defs = rowDefs();
    /* The machine name is the one field the worker stores exactly as it is
       given (it is what an anonymised card shows), so this is the label the
       host picked, not the vocabulary term behind it. */
    const picked = TA['m-' + n + '-machine'] ? TA['m-' + n + '-machine'].chosen() : [];
    const name = picked.length ? picked[0].label : val('m-' + n + '-machine');
    const materials = TA['m-' + n + '-materials'] ? TA['m-' + n + '-materials'].value() : [];
    const process = TA['m-' + n + '-process'] ? TA['m-' + n + '-process'].value() : '';
    const notes = val('m-' + n + '-notes');
    const leadRaw = val('m-' + n + '-lead');
    const countRaw = val('m-' + n + '-count');
    const capRaw = val('m-' + n + '-capacity');
    const minRaw = val('m-' + n + '-minorder');
    const attributes = readAttrFields(defs, (k) => 'm-' + n + '-attr-' + k);
    const found = leftoverIn(defs, (k) => 'm-' + n + '-attr-' + k);
    if (found) return { missing: found.focus, why: found.error };

    const empty = !name && !materials.length && !process && !notes && leadRaw === '' &&
      capRaw === '' && minRaw === '' && !Object.keys(attributes).length;
    if (empty) return { empty: true };

    if (!name) return { missing: 'm-' + n + '-machine', why: 'Name the ' + machineNoun() + ' on every row you fill in.' };
    if (!materials.length) return { missing: 'm-' + n + '-materials', why: 'Add at least one material for ' + name + '.' };
    const lead = wholeNumber(leadRaw);
    if (lead === null || !Number.isFinite(lead) || lead < 0) {
      return { missing: 'm-' + n + '-lead', why: 'Give the lead time for ' + name + ' in whole days.' };
    }
    let count = wholeNumber(countRaw);
    if (count === null) count = 1;
    if (!Number.isFinite(count) || count < 1) {
      return { missing: 'm-' + n + '-count', why: 'How many of the ' + name + ' do you have? Whole numbers only.' };
    }
    /* Required (Will, 12 Oct 2026): a row says what it can make in a month. */
    const capacity = wholeNumber(capRaw);
    if (capacity === null || !Number.isFinite(capacity) || capacity < 0) {
      return { missing: 'm-' + n + '-capacity', why: 'Give the monthly capacity for ' + name + ' in whole pairs, for all of them together.' };
    }
    attributes.monthly_capacity = capacity;
    if (minRaw !== '') {
      const minOrder = wholeNumber(minRaw);
      if (minOrder === null || !Number.isFinite(minOrder) || minOrder < 0) {
        return { missing: 'm-' + n + '-minorder', why: 'The minimum order for ' + name + ' is a whole number of pairs.' };
      }
      attributes.min_order = minOrder;
    }

    return { machine: {
      name: name, materials: materials, count: count, lead_time_days: lead,
      notes: notes, attributes: Object.assign({}, attributes, process ? { process: process } : {}),
    } };
  }

  /* Builds the POST body, or returns {error, focus} for the first thing that
     is not ready. Client validation is short on purpose: the worker is the
     authority, and every message it sends back is shown as written. */
  function buildPayload() {
    /* Settle every type-ahead first (plan 095), so words typed and not yet a
       chip are read, and a read never depends on a field having been left. */
    Object.keys(TA).forEach((k) => { if (TA[k] && TA[k].commit) TA[k].commit(); });
    const country = TA.siteCountry ? TA.siteCountry.value() : val('siteCountry');
    const town = val('siteTown');
    if (!town) return { error: 'Which town or city is the site in?', focus: 'siteTown' };
    if (!country) return { error: 'Which country is the site in?', focus: 'siteCountry' };
    syncStateField(country);
    const kind = stateKind(country);
    const state = kind ? val('siteState') : '';
    if (kind && !state) return { error: STATES[kind].ask, focus: 'siteState' };

    const shipsTo = chosen('shipsTo', 'region');
    if (!shipsTo.length) return { error: 'Tick at least one region you ship to.', focus: 'shipsTo' };

    const machines = [];
    const rows = document.querySelectorAll('#machineRows .mrow');
    for (let i = 0; i < rows.length; i += 1) {
      const read = readRow(rows[i]);
      if (read.missing) return { error: read.why, focus: read.missing };
      if (read.machine) machines.push(read.machine);
    }
    if (!machines.length) {
      return { error: 'Add at least one ' + machineNoun() + ', with its materials and lead time.',
        focus: document.querySelector('#machineRows input[id$="-machine"]')
          ? document.querySelector('#machineRows input[id$="-machine"]').id : null };
    }

    if (termsRequired) {
      const tick = el('hostTick');
      if (!tick || !tick.checked) {
        return { error: 'Read the Host Agreement and tick to accept it.', focus: 'hostTick' };
      }
    }

    /* The membership (D4, plan 068): a first listing chooses yearly or
       monthly before it goes; a billed site has chosen already (P4); an edit
       never changes it (P3). */
    const billed = !!(mine && mine.membership && mine.membership.billed);
    const period = (document.querySelector('#hostMembership input[name="billing"]:checked') || {}).value || '';
    if (!editingLive && !billed && !included() && period !== 'annual' && period !== 'monthly') {
      return { error: 'Choose yearly or monthly hosting.', focus: 'hostMembership' };
    }

    const line1 = [val('siteAddress1'), val('siteAddress2')].filter(Boolean).join(', ');
    const listingDefs = ((vocab && vocab.attributes && vocab.attributes.listing) || []).filter((d) => d.key !== 'min_order_units');
    const leftover = leftoverIn(listingDefs, (k) => 'attr-' + k);
    if (leftover) return { error: leftover.error, focus: leftover.focus };

    const payload = {
      hub: HUB,
      address: { line1: line1, town: town, postcode: val('sitePostcode'), country: country },
      ships_to: shipsTo,
      services: chosen('services', 'service'),
      quality_notes: val('qualityNotes'),
      attributes: readAttrFields(listingDefs, (k) => 'attr-' + k),
      machines: machines,
    };
    if (state) payload.address.state = state;
    /* plan 111: where the work is made, the location's own country unless said otherwise */
    if (el('siteMadeIn')) {
      const made = TA.siteMadeIn ? TA.siteMadeIn.value() : val('siteMadeIn');
      payload.made_in_country = made || country;
    }
    if (termsRequired && hostTerms && hostTerms.id) payload.terms_version_id = hostTerms.id;
    if (!editingLive && !billed && !included() && period) payload.billing_period = period;
    return { payload: payload };
  }

  /* Every error string the worker can answer a submission with, said in the
     host's own words where the raw one would not help. Anything unlisted is
     shown as the worker wrote it: they are already plain sentences. */
  function submitErrorText(d) {
    if (!d || !d.error) return 'That did not go through. Try again, or email hello@nexpoint.co.uk.';
    if (d.error === 'network') {
      return 'That did not send. Check your connection and try again, or email hello@nexpoint.co.uk.';
    }
    if (d.error === 'listing_locked_pending') {
      return 'You already have a listing under review, so this one was not sent. Refresh the page to see it.';
    }
    if (d.error === 'billing_period required') return 'Choose yearly or monthly hosting.';
    if (d.error === 'nothing_changed') return 'Nothing has changed since your listing was last saved.';
    if (d.error === 'unknown_attribute') {
      return 'One of the fields on this form is no longer in use. Refresh the page and fill it in again.';
    }
    if (d.error === 'invalid_attribute') {
      return d.key ? 'Check what you put in ' + attrLabelAnywhere(d.key) + '.' : 'Check the extra fields on this form.';
    }
    if (d.error === 'attribute_required') {
      return attrLabelAnywhere(d.key) + ' is needed before we can take the listing.';
    }
    if (d.error === 'unknown_region') {
      return 'We did not recognise one of the regions. Tick them again and resend.';
    }
    if (d.error === 'organisation required') {
      return 'Your account is not attached to a site yet. Email hello@nexpoint.co.uk and we will sort it out.';
    }
    if (d.error === 'stale_terms') return 'The Host Agreement has been updated. Read it again and tick to accept.';
    if (d.error === 'terms_not_live') return 'We could not load the Host Agreement. Refresh and try again, or email hello@nexpoint.co.uk.';
    if (d.error === 'terms read failed') return 'That did not save. Try again, or email hello@nexpoint.co.uk.';
    const sentence = String(d.error);
    const positioned = (d.position != null) ? ' (' + machineNoun() + ' ' + (Number(d.position) + 1) + ')' : '';
    return sentence.charAt(0).toUpperCase() + sentence.slice(1) + positioned + '.';
  }

  function attrLabelAnywhere(key) {
    const listing = attrLabel('listing', key);
    if (listing !== key) return listing;
    return attrLabel('machine', key);
  }

  function onSubmit(e) {
    e.preventDefault();
    clearError();
    const built = buildPayload();
    if (built.error) { showError(built.error, built.focus); return; }

    const A = window.NPAccount;
    if (!A) { showError(submitErrorText({ error: 'network' })); return; }

    /* A lapsed session signs in over the page and then sends (Q5). */
    const btn = el('listingSubmit');
    const orig = btn ? btn.textContent : '';
    A.requireConfirmed(() => send(built.payload, btn, orig));
  }

  /* The POST and what each answer means. It sends the payload it was handed,
     never a re-read of the form: a refresh mid-flight can rebuild the panel,
     and the host's typing must not depend on what is still on screen. */
  async function send(payload, btn, orig) {
    if (btn) { btn.disabled = true; btn.textContent = 'Sending…'; }
    submitting = true;
    const d = await submitPayload(payload);
    submitting = false;
    if (d && d.ok) {
      if (payload.terms_version_id && window.NPAccount && NPAccount.noteAccepted) NPAccount.noteAccepted('host');
      /* An edit's answer carries what went live and what waits (plan 068);
         a first listing, or an older worker, gets the thank-you. */
      if (editingLive && (Array.isArray(d.live_now) || Array.isArray(d.waiting))) renderSaved(d);
      /* An invited lab's first listing (3 December 2026): live and invoiced
         on the send, so the page says so and how the invoice is paid. */
      else if (d.auto_approve === true) {
        if (d.payment_barrier === true) barrier = true;
        setReviewLine(true);
        lastPay = d.pay && typeof d.pay === 'object' ? d.pay : null;
        renderGoingLive(lastPay, null, true, payload.billing_period || '');
      } else renderSuccess(longDay(d && d.paid_from), d.included === true || included());
      return;
    }
    if (btn && btn.isConnected) { btn.disabled = false; btn.textContent = orig; }
    /* The reason comes first, and it survives the re-render. A refusal that
       lands while an account change is in flight used to be swallowed by
       the reload the change had queued: the panel came back with nothing on
       it to say why the listing had not gone. */
    const message = submitErrorText(d);
    /* Every save needs the current Host Agreement held (plan 078), so a new
       version can land on an edit too: the block redraws with the tick, and
       what was typed stays. */
    if (d && d.error === 'stale_terms') {
      if (mine) mine.host_terms_accepted_version_id = null;
      termsRequired = true;
      await renderTermsBlock();
      showError(message, 'hostTick');
      return;
    }
    showError(message);
    if (loadDeferred) { loadDeferred = false; carryError(message); load(); }
  }

  /* The one place a listing is posted. */
  async function submitPayload(payload) {
    return postJson('/listings', payload);
  }

  /* ══════════════ the legacy host application ══════════════
     What this page ran before listings existed. Kept whole, and reached only
     when GET /listings/mine answers 404, so the offer page still works on a
     worker that has not taken the marketplace routes yet.                  */
  const LEGACY = {
    print: {
      machineLabel: 'Printers',
      machinePlaceholder: 'e.g. SLS, FDM',
      materialsPlaceholder: 'e.g. Nylon 11, Nylon 12, TPU',
      capacityPlaceholder: 'e.g. 400',
      notesLabel: 'Anything else you think is useful?',
      notesPlaceholder: 'Plans, standards, current volumes',
      signedOut: 'Sign in or create your NexPoint account to apply. The NexPoint desk reviews every application personally, and nothing is listed or charged until approved.',
      pending: 'Application received. We review personally; nothing is listed or charged until approved.',
      approved: 'You are an approved host on the 3D Print Hub. Your dashboard has your introductions, orders and order log.',
    },
    mill: {
      machineLabel: 'Machines',
      machinePlaceholder: 'e.g. 5-axis CNC',
      materialsPlaceholder: 'e.g. EVA, polypropylene, cork',
      capacityPlaceholder: 'e.g. 4,000',
      notesLabel: 'What do you make today?',
      notesPlaceholder: 'Direct-milled or moulded insoles, top covers, coating and packaging, current volumes',
      signedOut: 'Sign in or create your NexPoint account to apply. The NexPoint desk reviews every application personally, and nothing is contracted or introduced until approved.',
      pending: 'Application received. We review personally; nothing is contracted or introduced until approved.',
      approved: 'You are an approved host on the Mill Hub. Your dashboard has your introductions, orders and order log.',
    },
  };

  let legacyTermsId = null;

  function legacyStatus(status) {
    const copy = LEGACY[HUB];
    if (status === 'pending') {
      body().innerHTML = '<p class="body" style="font-weight:600;color:#0E1626">' + esc(copy.pending) + '</p>';
      return;
    }
    if (status === 'approved') {
      body().innerHTML = '<p class="body">' + esc(copy.approved) + '</p>' +
        '<div class="modal-actions"><a class="btn btn-primary" href="' + ACCOUNT_URL + '">Go to your dashboard</a></div>';
      return;
    }
    body().innerHTML = '<p class="body">This application was not approved this time. Email ' +
      '<a href="mailto:hello@nexpoint.co.uk">hello@nexpoint.co.uk</a> if anything has changed and you would like to talk it through.</p>';
  }

  async function legacyTerms() {
    const box = el('hostTermsBlock');
    if (!box) return;
    const d = await api('/terms/current?layer=host');
    if (!el('hostTermsBlock')) return;
    const btn = document.querySelector('#hostApplyForm button[type="submit"]');
    if (!d || d.error || !d.id) {
      legacyTermsId = null;
      el('hostTermsBlock').innerHTML = '<p class="np-sign-error" style="display:block">We could not load the Host Agreement. ' +
        'Refresh and try again, or email hello@nexpoint.co.uk.</p>';
      return;
    }
    legacyTermsId = d.id;
    el('hostTermsBlock').innerHTML = hostTermsBody(d) +
      '<label class="np-terms-tick"><input type="checkbox" id="hostTick" required> <span>I accept the Host Agreement, version ' +
      esc(d.version) + '</span></label>';
    if (btn) btn.disabled = false;
  }

  function renderLegacy() {
    const copy = LEGACY[HUB];
    const u = (window.NPAccount && NPAccount.user) || {};
    body().innerHTML =
      '<p class="body" style="margin-bottom:18px">Applying as <strong>' + esc(u.company || '') + '</strong> (' + esc(u.email || '') + ').</p>' +
      '<form id="hostApplyForm"><div class="form-grid">' +
      '<div class="field"><label for="hostMachines">' + esc(copy.machineLabel) + '</label>' +
      '<input id="hostMachines" placeholder="' + esc(copy.machinePlaceholder) + '"></div>' +
      '<div class="field"><label for="hostMaterials">Materials</label>' +
      '<input id="hostMaterials" placeholder="' + esc(copy.materialsPlaceholder) + '"></div>' +
      '<div class="field"><label for="hostCapacity">Monthly capacity (pairs)</label>' +
      '<input id="hostCapacity" placeholder="' + esc(copy.capacityPlaceholder) + '"></div>' +
      '<div class="field"><label for="hostLeadTimes">Lead times</label>' +
      '<input id="hostLeadTimes" placeholder="e.g. 5 to 7 working days"></div>' +
      '<div class="field full"><label for="hostCountries">Countries served</label>' +
      '<input id="hostCountries" placeholder="e.g. UK, Ireland, Netherlands"></div>' +
      '<div class="field full"><label for="hostNotes">' + esc(copy.notesLabel) + '</label>' +
      '<textarea id="hostNotes" placeholder="' + esc(copy.notesPlaceholder) + '"></textarea></div>' +
      '</div>' +
      '<div id="hostTermsBlock" style="margin-top:16px"><p class="body" style="margin:0">Loading the Host Agreement…</p></div>' +
      '<p class="np-sign-error" id="hostApplyErr" style="display:none"></p>' +
      '<div class="modal-actions"><button class="btn btn-primary" type="submit" disabled>Apply to host</button></div>' +
      '</form>';
    el('hostApplyForm').addEventListener('submit', legacySubmit);
    legacyTerms();
  }

  async function legacySubmit(e) {
    e.preventDefault();
    const btn = e.target.querySelector('button[type="submit"]');
    const err = el('hostApplyErr');
    const tick = el('hostTick');
    if (!legacyTermsId || !tick || !tick.checked) {
      err.style.display = 'block';
      err.textContent = 'Tick to confirm you accept the Host Agreement.';
      return;
    }
    const profile = {
      machines: val('hostMachines'), materials: val('hostMaterials'),
      monthly_capacity: val('hostCapacity'), lead_times: val('hostLeadTimes'),
      countries_served: val('hostCountries'), notes: val('hostNotes'),
    };
    const orig = btn.textContent; btn.disabled = true; btn.textContent = 'Sending…';
    const d = await postJson('/host/apply', { hub: HUB, profile: profile, terms_version_id: legacyTermsId });
    if (d && d.ok) { legacyStatus('pending'); return; }
    btn.disabled = false; btn.textContent = orig;
    err.style.display = 'block';
    err.textContent = (d && d.error) ? String(d.error) : 'That did not go through. Try again.';
  }

  async function legacyBoot() {
    const d = await api('/host/application?hub=' + encodeURIComponent(HUB));
    const status = (d && d.status) || 'none';
    if (status === 'none') renderLegacy(); else legacyStatus(status);
  }

  /* ══════════════ load ══════════════ */

  /* NPAccount both resolves `ready` and fires `npaccount:change` for the same
     refresh, so the load is queued on a timer and runs once per settle. */
  function load() {
    if (submitting) { loadDeferred = true; return; }
    if (bootQueued) return;
    bootQueued = true;
    setTimeout(() => {
      bootQueued = false;
      doLoad().then(flushCarriedError, flushCarriedError);
    }, 0);
  }

  async function doLoad() {
    if (!body()) return;
    if (!window.NPAccount) { renderSignedOut(); return; }
    await NPAccount.ready;
    if (!NPAccount.user) { renderSignedOut(); return; }
    if (NPAccount.closed) { renderClosed(); return; }
    /* the listing is the chosen location's: the choice, and the list the
       form's location parts read, come first */
    if (locs()) { await NPLocations.whenSettled(); await NPLocations.list(); }

    const [d, v] = await Promise.all([
      api('/listings/mine?hub=' + encodeURIComponent(HUB)),
      window.NPVocab ? NPVocab.load(HUB) : Promise.resolve(null),
    ]);
    vocab = v;

    if (d && d.error) {
      /* 404 is the deploy window, not a failure: the marketplace routes are
         not on this worker yet, so the old application form is the truth. */
      if (d.error === 'http_404' || d.error === 'not found' || d.http_status === 404) { legacyBoot(); return; }
      if (d.error === 'http_401' || d.error === 'sign in required') { renderSignedOut(); return; }
      renderLoadFailed();
      return;
    }
    if (!d) { renderLoadFailed(); return; }
    route(d);
  }

  /* The face for one answer of GET /listings/mine. The load ends here, and
     so does a watch on a listing that turned out not to be going live. */
  function route(d) {
    mine = d;
    if (d && d.payment_barrier === true) barrier = true;
    resetPanelState();
    setReviewLine(invitedFirst(d) || goingLive(d));
    const status = d.status || 'none';
    /* Sent by an invited lab and being made live: its own face, whatever
       status the listing is passing through (3 December 2026). */
    if (goingLive(d)) { renderPending(d); return; }
    if (status === 'pending' || status === 'live_pending_edit') {
      if (d.pending) { renderPending(d); return; }
      /* a pending status with no revision behind it is a shell: let them fill it in */
    }
    if (status === 'declined') { renderDeclined(d); return; }
    renderForm(d);
  }

  function init() {
    if (!body()) return;
    /* Plan 106 (W5.2): every number on the form (a machine's count, lead
       time, capacity and minimum order, and any number the vocabulary adds)
       changes only by typing, never under the wheel or the arrow keys. One
       guard on the panel covers every form drawn into it (typed-numbers.js). */
    if (window.NPTypedNumbers) NPTypedNumbers.guard(body());
    document.addEventListener('npaccount:change', load);
    document.addEventListener('nplocations:change', load);
    load();
  }

  window.NPListing = { init: init, submitPayload: submitPayload, reload: load };
})();
