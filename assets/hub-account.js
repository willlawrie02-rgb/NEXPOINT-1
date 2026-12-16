/* NexPoint - the account module (spec 2026-09-03; plan 110, 15 December 2026).
   Served from the apex only; subdomain pages load it by absolute URL.
   Progressive enhancement: if this file fails to load, every form falls back
   to its original anonymous behaviour.

   One NexPoint account per site, and an account exists only once the email
   behind it has been clicked through (one-door register, 2026-09-17).
   Registration sends a confirmation link and signs nobody in; until the click
   the site treats the person as a stranger. Every hub page, the board and the
   account page carry data-np-wall and are for signed-in accounts only. Since
   plan 110 there is no door page: a stranger stays on the page they opened,
   its empty shell blurred behind this module's account box (enforceDoor()
   below), and is in that page the moment they sign in. The box, the
   questionnaire and the invitation box are all drawn here, styled by
   hub/assets/account.css, so the home page opens the same box. */
(function () {
  'use strict';
  /* The walled page's own fallback timer (its inline head script) is only
     for a module that never arrives. It has arrived: from here on this
     module decides, after /auth/me has answered (plan 052 item 1). */
  if (window.NP_WALL_TIMER) { clearTimeout(window.NP_WALL_TIMER); window.NP_WALL_TIMER = null; }
  /* The fallback timer asks for this file a second time when the first copy
     is slow to arrive (plan 110); whichever runs first is the module. */
  if (window.NPAccount) return;
  const local = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  const API = local ? 'http://localhost:8787' : 'https://api.nexpoint.co.uk';

  /* The account page lives on the apex; a subdomain has to leave its own host
     to reach it. Same-origin pages keep a relative link. */
  const ACCOUNT_URL = /\.nexpoint\.co\.uk$/.test(location.hostname)
    ? 'https://nexpoint.co.uk/hub/account/' : '/hub/account/';
  /* The home page, the one front page (plan 110): the way out of the box on a
     walled page. */
  const HOME_URL = /\.nexpoint\.co\.uk$/.test(location.hostname) ? 'https://nexpoint.co.uk/' : '/';

  /* `timeoutMs` (plan 052 item 1, review): a request that never answers
     becomes a network error after that long. /auth/me uses it, since the
     walled page's own fallback timer is cleared once this module loads and
     a hang would otherwise leave the page blank. An AbortController with a
     plain timer rather than AbortSignal.timeout: it works in every browser
     that has fetch, and the walk's fake clock can drive it.
     Every other call now has a limit too, CALL_TIMEOUT_MS (audit of
     11 November 2026, finding 10a-03): a sign-in or a registration that
     never answered left its button disabled for as long as the browser
     waited. Given up, it reads as the network error each form already has
     words for. A caller's own timeoutMs wins; 0 switches the limit off. */
  const CALL_TIMEOUT_MS = 20000;
  async function call(path, opts) {
    let r, timer = null;
    const o = Object.assign({ credentials: 'include' }, opts);
    const ms = o.timeoutMs === undefined ? CALL_TIMEOUT_MS : o.timeoutMs;
    delete o.timeoutMs;
    if (ms && typeof AbortController === 'function') {
      const ctl = new AbortController();
      o.signal = ctl.signal;
      timer = setTimeout(() => ctl.abort(), ms);
    }
    try {
      r = await fetch(API + path, o);
      return await r.json().catch(() => ({ error: 'bad response' }));
    } catch (e) {
      return { error: 'network' };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function postJson(path, body) {
    return call(path, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body) });
  }
  function getJson(path) { return call(path, { method: 'GET' }); }

  /* Where the hub's own assets live for a page on a subdomain (plan 046): the
     apex, as every hub page sets NP_APEX; empty on a local preview. */
  function apexBase() {
    if (typeof window.NP_APEX === 'string') return window.NP_APEX;
    return /\.nexpoint\.co\.uk$/.test(location.hostname) ? 'https://nexpoint.co.uk' : '';
  }

  /* An account the worker has not told us about is treated as confirmed: an
     older worker that does not know the field yet must not lock everyone out
     of their own account. */
  function normalise(m) {
    if (!m) return null;
    const flag = m.confirmed != null ? m.confirmed : m.email_confirmed;
    m.email_confirmed = flag == null ? true : !!flag;
    return m;
  }

  function blankMember() {
    return { name: '', company: '', email: '', region: null, country: null, town: null, interests: [] };
  }

  /* Platform Terms (spec §6, layer 1): registration requires a current terms_version_id.
     Kicked off the moment the questionnaire opens, so by the time someone reaches step 2
     it has usually already resolved - step2 awaits it rather than blocking earlier steps. */
  let termsFetch = null;
  let termsResult = null;
  function loadPlatformTerms() {
    termsResult = null;
    termsFetch = call('/terms/current?layer=platform', { method: 'GET' }).then((d) => { termsResult = d; return d; });
    return termsFetch;
  }

  function readTerms(d) { return d && d.terms && typeof d.terms === 'object' ? d.terms : null; }
  let termsRead = null;

  const A = {
    api: API,
    accountUrl: ACCOUNT_URL,
    /* Turnstile on the register form (Will, 2026-09-07 23:15). Set 2026-09-21
       (audit plan 010): Will created the widget "NexPoint hub register" in
       Cloudflare, and this is its site key, which is public by design (it is
       in every page that renders the widget). Deploy order matters: the site
       key goes live here on the website FIRST, then the matching worker
       secret second, or the worker will start rejecting registrations the form
       is not yet sending a token for. It lives on this module, not on NP,
       because this module owns the register form and is loaded on every page
       that opens it, including the Opportunities Board, which never loads
       portal.js. Emptying it again switches the widget off: the questionnaire
       renders nothing extra and the register body carries no token, so remove
       the worker's TURNSTILE_SECRET before ever doing that. */
    TURNSTILE_SITE_KEY: '0x4AAAAAAE-v1pLLNA7WlqfZ',
    user: null,
    closed: false,
    terms: null,
    ready: null,
    async refresh() {
      /* Until /auth/me has answered, the home page shows neither the
         stranger's button nor the holder's (it hides both, and the header
         slot, while this attribute is on), so a signed-in visitor never sees
         Create your NexPoint account flash first (Will, 14 Oct). A slow
         answer shows the stranger state after three seconds, as before. The
         home page also sets it itself, first thing in <body>: this module
         arrives after the first paint (30 Oct). */
      whenDom(() => {
        if (!document.body) return;
        document.body.setAttribute('data-np-checking', '');
        setTimeout(() => document.body.removeAttribute('data-np-checking'), 3000);
      });
      try {
        /* A dropped request, or the worker saying it could not tell
           (signed_in null: the sign-in service gave no answer), is not
           "signed out". Ask once more after a moment; a second miss falls
           through to the wall's sign-in box, so nothing loops (plan 052 item 1). */
        /* So is "signed in" with no account beside it (audit of 11 November
           2026, finding 10a-02): the worker's one read of the profile
           failed, and it sends member null while the session is good. */
        const unsure = (r) => !r || r.error === 'network' || r.signed_in === null ||
          (r.signed_in === true && !r.member);
        const ask = () => call('/auth/me', { method: 'GET', timeoutMs: 8000 });
        let d = await ask();
        if (unsure(d)) {
          await new Promise((res) => setTimeout(res, 1500));
          d = await ask();
        }
        const signedIn = d.signed_in != null ? d.signed_in : !!(d.ok && d.member);
        /* Still signed in with no account after the second ask: the session
           is good, so the visitor is signed in. Reading that as signed out
           walled them out of every page until the read recovered, and
           signing in again led straight back. They keep what this page
           already knew of them, or a blank account in the shape the
           worker's own sign-in answer falls back on; the next page load
           reads the real one. A desk request sent in that state carries no
           email and the worker refuses it, so nothing blank is stored. */
        A.user = signedIn ? (normalise(d.member) || A.user || normalise(blankMember())) : null;
        /* Plan 069: a closed account keeps its sign-in for what survives; the
           hub forms read this and show a notice in place of the form. */
        A.closed = !!(signedIn && d.closed);
        /* Plan 078: which version of each document this account holds. Absent
           or null (a failed read, an older worker) is "cannot tell". */
        A.terms = readTerms(signedIn ? d : null);
      } catch (e) { A.user = null; A.closed = false; A.terms = null; }
      document.dispatchEvent(new CustomEvent('npaccount:change'));
      renderChip();
      whenDom(enforceDoor);
      return A.user;
    },
    async signIn(email, password) {
      const d = await postJson('/auth/login', { email, password });
      if (d.ok) {
        A.user = normalise(d.member);
        /* The sign-in answer carries neither the terms nor whether the
           account is closed, so both are read again. Since plan 110 a walled
           page loads its data in place the moment the account changes, with
           no page load to read them first, so on a walled page the change
           waits for the read; anywhere else nothing waits on it but termsFor
           (code review). */
        A.terms = null;
        termsRead = call('/auth/me', { method: 'GET', timeoutMs: 8000 }).then((m) => {
          A.terms = readTerms(m);
          if (m && m.signed_in === true && m.member) A.closed = !!m.closed;
        });
        if (walled()) await termsRead;
        document.dispatchEvent(new CustomEvent('npaccount:change'));
        renderChip();
        whenDom(enforceDoor);
      }
      return d;
    },
    /* Honest sign-out (audit plan 008): the worker's answer is read, and a
       failure is said in the chip rather than hidden behind a signed-out
       look that the next page load undoes. A walled page is loaded again,
       so what it showed is gone and its empty shell comes back behind the
       account box: nothing is left on screen for the next person. */
    async signOut(opts) {
      const d = await call('/auth/logout', { method: 'POST' });
      if (!d || !d.ok) {
        renderChip('Could not sign out. Check your connection and try again.');
        return d || { error: 'network' };
      }
      A.user = null;
      rememberChip('');
      if (wallPage() && !(opts && opts.stay)) { location.reload(); return d; }
      document.dispatchEvent(new CustomEvent('npaccount:change'));
      renderChip();
      enforceDoor();
      return d;
    },
    resendConfirmation(email) { return postJson('/auth/resend-confirmation', { email: email }); },
    /* Audit plan 006: the worker answers every address the same way, so the
       caller must show one message whatever comes back. */
    /* The page the form was on goes with the request (plan 110): the link in
       the email brings them back to it once the new password is set
       (hub/reset.html). The worker keeps it to NexPoint addresses too. */
    resetRequest(email) { return postJson('/auth/reset-request', { email: email, return_to: safeReturn(location.href) || undefined }); },
  };

  /* ── the wall (one-door register, 2026-09-17; blurred, plan 110) ─────
     Every hub page except the link landings and the legal pages declares
     data-np-wall on <body>. Such a page is for signed-in accounts only:
     until /auth/me has answered it stays hidden (portal.css, or an inline
     rule on a page without it), and a signed-in visitor gets data-np-open.
     A stranger is no longer sent anywhere: the page's own shell, its static
     markup and nothing else, shows blurred and inert behind the account box,
     which opens on Sign in and cannot be closed to reveal the shell. On
     sign-in the blur lifts and the page loads its data where it stands. */
  function safeReturn(raw) {
    if (!raw) return null;
    let u;
    try { u = new URL(raw, location.href); } catch (e) { return null; }
    if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) return null; // https only; plain http on a local preview (plan 110)
    const h = u.hostname;
    // A local address is a development allowance: followed only when this
    // page is itself on a local preview (code review, 4 October 2026).
    const ok = h === 'nexpoint.co.uk' || h.endsWith('.nexpoint.co.uk') || (local && (h === 'localhost' || h === '127.0.0.1'));
    return ok ? u.href : null;
  }
  function doorReturn() { return safeReturn(new URLSearchParams(location.search).get('return')); }
  /* GOS Labs, 10 December 2026: a lab that has just set its password from an
     invitation lands on its listing form; joined=1 has the form say so at the
     top, so the form reads as the next step and not as another page. */
  function joinedTo(u) {
    if (!u) return null;
    try { const x = new URL(u); x.searchParams.set('joined', '1'); return x.href; } catch (e) { return u; }
  }
  function whenDom(fn) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn, { once: true });
    else fn();
  }
  function wallPage() { return !!(document.body && document.body.hasAttribute('data-np-wall')); }
  function walled() { return !!(document.body && document.body.hasAttribute('data-np-walled')); }
  /* The shell behind the box: every child of <body> but the box itself is
     taken out of reach (inert, and hidden from assistive technology), and
     account.css blurs it. Put back exactly as it was on sign-in. */
  function wall() {
    const b = document.body;
    b.removeAttribute('data-np-open');
    b.setAttribute('data-np-walled', '');
    Array.prototype.forEach.call(b.children, (n) => {
      if (n.id === 'npAccountOverlay' || n.tagName === 'SCRIPT' || n.hasAttribute('data-np-shell')) return;
      n.setAttribute('data-np-shell', n.getAttribute('aria-hidden') === 'true' ? 'hidden' : '');
      n.setAttribute('aria-hidden', 'true');
      n.inert = true;
    });
    /* An invitation in the address opens its own box instead (openFromInvite,
       once the worker has said what it is), never the sign-in form first. */
    const ov = document.getElementById('npAccountOverlay');
    if (!(ov && ov.classList.contains('open')) && !joinToken()) A.openSignIn();
  }
  function unwall() {
    const b = document.body;
    if (!b.hasAttribute('data-np-walled')) return;
    b.removeAttribute('data-np-walled');
    b.querySelectorAll('[data-np-shell]').forEach((n) => {
      if (n.getAttribute('data-np-shell') !== 'hidden') n.removeAttribute('aria-hidden');
      n.removeAttribute('data-np-shell');
      n.inert = false;
    });
    hide();
  }
  function enforceDoor() {
    const b = document.body;
    if (!b) return;
    /* The page's own stand-in for a module that was slow to arrive (its
       20-second timer): this module answers now, so it goes. */
    const slow = document.getElementById('npWallFallback');
    if (slow) slow.remove();
    b.removeAttribute('data-np-checking');
    b.toggleAttribute('data-np-signed-in', !!A.user);
    b.toggleAttribute('data-np-closed', !!(A.user && A.closed));
    if (!b.hasAttribute('data-np-wall')) return;
    if (A.user) { unwall(); b.setAttribute('data-np-open', ''); return; }
    wall();
  }
  A.safeReturn = safeReturn;
  A.doorReturn = doorReturn;
  A.enforceDoor = enforceDoor;

  /* The worker has just refused this page's session (a 401 mid-visit: the
     sign-in lapsed, or they signed out in another tab), so A.user is stale.
     Forget it without walling the page: the page stays as typed, the chip
     tells the truth, and requireConfirmed() then opens the sign-in box over
     the form (one-door register, Q5). No npaccount:change is sent, because
     page modules re-render on it and the point is to keep what was typed. */
  A.sessionLapsed = function () {
    if (!A.user) return;
    A.user = null;
    renderChip();
  };

  /* The one place a desk request is posted, so there is a single request
     shape to keep true. A request on the Opportunities Board carries the
     version it has just accepted (plan 078), and none when the account already
     holds it; with none the key is left out. */
  A.submitRequest = function (action) {
    const u = A.user || {};
    return postJson('/requests', {
      hub: action.hub, side: action.side, brief_ref: action.brief_ref || '',
      company: u.company || '', contact_name: u.name || '', email: u.email || '', phone: '',
      location: [u.town, u.country].filter(Boolean).join(', '),
      payload: action.payload || {}, company_url: '',
      terms_version_id: action.terms_version_id || undefined,
    });
  };

  /* ── the header chip ─────────────────────────────────────────────── */
  /* `failure`, when given, is one line shown beside the chip: the only
     caller is a sign-out the worker refused or the network dropped. */
  /* "Your account" as a destination (audit plan 015). The chip's link was the
     only way to the account page on the whole estate, a small text link, and
     on a phone the chip is the first thing the header squeezes. Two changes
     share this function because both follow the same fact, A.user: the chip's
     link is drawn as a button (np-chip__account, styled in portal.css; a page
     with its own styles, the Opportunities Board, keeps the plain link look),
     and every page's hub-switch pill bar carries a "Your account" pill that
     is in the markup hidden and shown only to a signed-in visitor. */
  function syncAccountPills() {
    document.querySelectorAll('[data-np-switch-account]').forEach((a) => { a.hidden = !A.user; });
  }
  const onAccountPage = /^\/hub\/account(\/|$)/.test(location.pathname);
  /* The chip's label is remembered in this browser (Will, 1 December 2026) so
     the main site can draw the same chip before its first paint: the header
     is spaced edge to edge, and the signed-out controls are wider than the
     chip, so swapping one for the other once /auth/me answered slid the
     links and Talk to the desk sideways on every load. Only the label shown
     on screen is kept, and it is forgotten on sign-out. */
  const CHIP_KEY = 'np_chip';
  function rememberChip(label) {
    try {
      if (label) localStorage.setItem(CHIP_KEY, label);
      else localStorage.removeItem(CHIP_KEY);
    } catch (e) { /* storage blocked: the page just draws later */ }
  }
  function renderChip(failure) {
    syncAccountPills();
    rememberChip(A.user ? (A.user.name || A.user.email || 'Your account') : '');
    const slot = document.querySelector('[data-np-account-slot]');
    if (!slot) return;
    if (A.user) {
      const fail = failure
        ? ' <span class="np-chip__fail" role="alert" style="color:#E5484D;font-size:13px">' + escapeText(failure) + '</span>'
        : '';
      /* The name is the link to the account, Sign out beside it, and the
         slot sits right of Talk to the desk in every header (Will, 5 and
         6 October 2026; plan 046). */
      slot.innerHTML = '<span class="np-chip">' +
        '<a class="np-chip__name np-chip__account" href="' + ACCOUNT_URL + '"' +
        (onAccountPage ? ' aria-current="page"' : '') + '>' + escapeText(A.user.name || A.user.email || 'Your account') + '</a> ' +
        '<button type="button" class="np-chip__out">Sign out</button>' + fail + '</span>';
      slot.querySelector('.np-chip__out').addEventListener('click', () => A.signOut());
    } else {
      /* Signed out, the two controls open the box and the questionnaire on
         this page, the home page included (plan 110: there is no door). A
         slot marked data-np-links (the home page's) keeps its two links, so
         it is drawn exactly as the page drew it before this module arrived. */
      const links = slot.hasAttribute('data-np-links');
      slot.innerHTML = '<a href="' + (links ? '/?signin=1' : '#') + '" data-np-signin>Sign in</a> ' +
        (links ? '<a class="btn btn-primary" href="/?join=1" data-np-join><span>Create <span class="np-long">your NexPoint </span>account</span></a>'
          : '<button class="btn btn-primary" type="button" data-np-join><span>Create <span class="np-long">your NexPoint </span>account</span></button>');
      slot.querySelector('[data-np-signin]').addEventListener('click', (e) => {
        e.preventDefault();
        askSignIn();
      });
      slot.querySelector('[data-np-join]').addEventListener('click', (e) => { e.preventDefault(); A.openQuestionnaire({}); });
    }
  }
  /* The sign-in box this page uses: the Opportunities Board still has its
     own (openSignIn in its page), and the hub pages' openSignIn (portal.js)
     hands over to A.openSignIn; a page with neither opens the module's. */
  function askSignIn() {
    if (typeof window.openSignIn === 'function') window.openSignIn();
    else A.openSignIn();
  }
  function escapeText(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  /* ── overlay ─────────────────────────────────────────────── */
  /* One box for everything this module asks (plan 110): signing in, the
     questionnaire, the invitation, the desk's confirm line. Styled by
     hub/assets/account.css (np-acct), and still an .overlay, so a page with
     its own overlay styles and no account.css draws it as before. */
  function overlay() {
    let ov = document.getElementById('npAccountOverlay');
    if (!ov) {
      ov = document.createElement('div');
      ov.className = 'overlay np-acct'; ov.id = 'npAccountOverlay';
      ov.innerHTML = '<div class="modal" role="dialog" aria-modal="true" aria-label="Your NexPoint account">' +
        '<button class="close" type="button" aria-label="Close"><span class="material-symbols-outlined" aria-hidden="true">close</span></button>' +
        '<div id="npAccountContent"></div></div>';
      document.body.appendChild(ov);
      ov.addEventListener('click', (e) => { if (e.target === ov) dismiss(); });
      ov.querySelector('.close').addEventListener('click', dismiss);
      document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && ov.classList.contains('open')) dismiss(); });
      /* Tab stays in the box (aria-modal): from the last control back to the
         first, and the other way with Shift. On a walled page the shell is
         inert as well, so focus can never land behind the blur. */
      ov.addEventListener('keydown', (e) => {
        if (e.key !== 'Tab') return;
        const modal = ov.querySelector('.modal');
        const f = Array.prototype.filter.call(ov.querySelectorAll(FOCUSABLE), (n) => n.getClientRects().length > 0);
        if (!f.length) { e.preventDefault(); return; }
        const first = f[0], last = f[f.length - 1], at = document.activeElement;
        if (e.shiftKey && (at === first || at === modal || !ov.contains(at))) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && (at === last || !ov.contains(at))) { e.preventDefault(); first.focus(); }
      });
    }
    return ov;
  }
  const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),iframe,[tabindex]:not([tabindex="-1"])';
  /* Closing the box by its cross, the backdrop or Escape. On a walled page a
     stranger has nothing behind the box but the shell, so it stays: its way
     out is Go to the home page (plan 110, D2). */
  function dismiss() { if (!walled()) hide(); }
  /* `sign` narrows the box for the sign-in form. */
  function show(sign) {
    const ov = overlay();
    ov.classList.toggle('np-acct--sign', !!sign);
    ov.classList.add('open');
    document.body.style.overflow = 'hidden';
    const modal = ov.querySelector('.modal');
    if (modal && !modal.contains(document.activeElement)) { modal.setAttribute('tabindex', '-1'); modal.focus(); }
  }
  /* The Resend button's countdown on the "Check your inbox" card (wireResend,
     below). Stopped when the modal closes, so no timer outlives the card. */
  let resendTimer = null;
  function stopResendTimer() { if (resendTimer) { clearInterval(resendTimer); resendTimer = null; } }
  function hide() {
    const ov = document.getElementById('npAccountOverlay');
    if (ov) ov.classList.remove('open', 'np-claim-open', 'np-acct--sign');
    document.body.style.overflow = '';
    stopResendTimer();
  }
  A.closeBox = hide;
  function content() { overlay(); return document.getElementById('npAccountContent'); }

  /* What the box is showing, so an invitation answered late knows whether
     the visitor has started the questionnaire meanwhile. */
  let view = '';

  /* The page a stranger is on, by name, for the words on the wall. */
  function areaName() {
    const hub = document.body ? document.body.getAttribute('data-hub') : '';
    const h = location.hostname, p = location.pathname;
    if (hub === 'print' || /^printhub\./.test(h)) return 'the 3D Print Hub';
    if (hub === 'mill' || /^millhub\./.test(h)) return 'the Mill Hub';
    if (/^opportunities\./.test(h) || /^\/opportunities(\/|$)/.test(p)) return 'the Opportunities Board';
    if (onAccountPage) return 'your account page';
    return 'this page';
  }
  /* The button that closes a finished card: Close, or the board's own
     Back to the board, which its own cards already use. */
  function placeBack() {
    return /^opportunities\./.test(location.hostname) ? 'Back to the board' : 'Close';
  }

  /* ── the sign-in box (moved here from portal.js and every page's markup,
     plan 110). Drawn afresh each time it opens, so a card that stood in its
     place never leaves it half wired (plan 104, R7-25). On a walled page it
     is the wall's form: Sign in first, Create your NexPoint account beside
     it (D2), and Go to the home page as the way out. ───────────────────── */
  /* The address last typed in the box, so it is still there when the box
     opens again after a card (plan 104, R7-25: the form used to keep its own
     nodes for this). */
  let signEmail = '';
  A.openSignIn = function () {
    const onWall = walled();
    const lead = onWall
      ? 'You need a NexPoint account to use ' + areaName() + '. Sign in, or create your account in about two minutes, and you come straight back here.'
      : '';
    view = 'signin';
    content().innerHTML = `
      <div id="signContent">
        <h2 id="signTitle">${onWall ? 'Sign in or create your NexPoint account' : 'Welcome back'}</h2>
        ${lead ? `<p class="body" id="signLead" style="margin-bottom:4px">${esc(lead)}</p>` : ''}
        <form data-np-signin-form>
          <div class="form-grid np-sign-grid">
            <div class="field"><label for="sEmail">Email</label><input id="sEmail" name="email" type="email" autocomplete="username" placeholder="you@company.com" value="${esc(signEmail)}"></div>
            <div class="field"><label for="sPass">Password</label><input id="sPass" name="current-password" type="password" autocomplete="current-password" placeholder="Your password"></div>
            <p class="privacy"><a href="#" data-np-forgot>Forgotten your password?</a></p>
          </div>
          <div class="modal-actions"><button class="btn btn-primary" type="submit">Sign in</button>${onWall ? '<button class="btn btn-outline" type="button" id="signCreate">Create your NexPoint account</button>' : ''}</div>
        </form>
        <p class="np-sign-error" style="display:none"></p>
        ${onWall
          ? `<p class="np-acct__out"><a href="${HOME_URL}" data-np-home>Go to the home page</a></p>`
          : '<div class="privacy"><span>New here? <a href="#" data-np-new style="color:var(--blue);font-weight:600">Create your NexPoint account</a>. Two minutes, in confidence.</span></div>'}
      </div>`;
    const box = content().querySelector('#signContent');
    A.passwordEye(box.querySelector('#sPass'));
    box.querySelector('form').addEventListener('submit', (e) => { e.preventDefault(); submitSignIn(box); });
    box.querySelector('[data-np-forgot]').addEventListener('click', (e) => { e.preventDefault(); resetRequest(box); });
    const create = box.querySelector('#signCreate') || box.querySelector('[data-np-new]');
    create.addEventListener('click', (e) => { e.preventDefault(); A.openQuestionnaire({}); });
    show(true);
  };

  /* One sign-in at a time (audit plan 008): Enter and a double click both
     arrive here, and the second must not send a second login. */
  let signInFlight = false;
  async function submitSignIn(box) {
    if (signInFlight) return;
    const email = (box.querySelector('#sEmail').value || '').trim();
    const pass = box.querySelector('#sPass').value || '';
    signEmail = email;
    const err = box.querySelector('.np-sign-error');
    const submit = box.querySelector('button[type=submit]');
    signInFlight = true;
    submit.disabled = true;
    let d;
    try {
      d = await A.signIn(email, pass);
    } finally {
      signInFlight = false;
      if (submit.isConnected) submit.disabled = false;
    }
    if (d.ok) {
      /* On with the action a lapsed session interrupted (Q5); on a walled
         page the wall has already lifted (enforceDoor) and the page is
         loading its data where it stands; anywhere else, the welcome. */
      if (A.afterSignIn) { const go = A.afterSignIn; A.afterSignIn = null; hide(); go(); return; }
      if (wallPage()) { hide(); return; }
      welcomeCard();
      return;
    }
    resendOffer(box, '');   /* an offer from an earlier attempt goes; this attempt speaks for itself */
    err.style.display = 'block';
    /* email_unconfirmed (audit of 11 November 2026, finding 10a-01): the
       worker says this only when the password was right and the address has
       not been confirmed, so the thing that is missing is named, and a link
       can be sent from here. */
    if (d.error === 'email_unconfirmed') {
      err.textContent = 'Confirm your email first. Open the link we sent when you registered, then sign in here. If it is not in your inbox, check your spam folder or send a new one.';
      resendOffer(box, email);
      return;
    }
    /* too_many_attempts (audit plan 010): the worker stops trying an address
       after eight wrong passwords in ten minutes. */
    err.textContent = d.error === 'network'
      ? 'That did not send. Check your connection and try again.'
      : d.error === 'too_many_attempts'
      ? 'Too many attempts on this address. Wait ten minutes, or use "Forgotten your password?" below.'
      : 'That email and password don\'t match an account. Check them, or create your NexPoint account.';
  }

  function welcomeCard() {
    view = 'welcome';
    content().innerHTML = `
      <div class="success">
        <div class="ok"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path d="M4 12l6 6L20 6"/></svg></div>
        <h2>Welcome back, ${esc((A.user && (A.user.name || A.user.email)) || '')}.</h2>
        <p>You're signed in to all four areas. Requests you make now arrive with your profile attached.</p>
        <div class="modal-actions" style="justify-content:center;flex-wrap:wrap"><a class="btn btn-primary" href="${ACCOUNT_URL}">Go to your account</a><button class="btn btn-outline" type="button" data-np-done>${esc(placeBack())}</button></div>
      </div>`;
    content().querySelector('[data-np-done]').addEventListener('click', hide);
    show();
  }

  /* The button under "confirm your email first". The worker answers a resend
     the same way whatever the address, and sends nothing inside two minutes
     of the last one, so the line that replaces the button says only what is
     true either way. Called with no email it only clears an earlier offer. */
  function resendOffer(box, email) {
    const old = box.querySelector('.np-sign-resend');
    if (old) old.remove();
    const err = box.querySelector('.np-sign-error');
    if (!email || !err) return;
    const LABEL = 'Send a new confirmation link';
    const row = document.createElement('div');
    row.className = 'np-sign-resend';
    row.style.cssText = 'margin-top:12px';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-outline';
    btn.textContent = LABEL;
    const note = document.createElement('p');
    note.setAttribute('role', 'status');
    note.style.cssText = 'margin:10px 0 0;font-size:13px;line-height:1.4';
    note.hidden = true;
    btn.addEventListener('click', async () => {
      if (btn.disabled) return;
      btn.disabled = true; btn.textContent = 'Sending…';
      note.hidden = true;
      const d = await A.resendConfirmation(email);
      note.hidden = false;
      if (d && d.error === 'network') {
        btn.disabled = false; btn.textContent = LABEL;
        note.textContent = 'That did not send. Check your connection and try again.';
        return;
      }
      note.textContent = 'If that address still needs confirming, a link is on its way. If one was sent in the last two minutes, use that one.';
      btn.remove();
    });
    row.appendChild(btn);
    row.appendChild(note);
    err.insertAdjacentElement('afterend', row);
  }

  /* "Forgotten your password?" (audit plan 006). The worker answers every
     address the same way, and so does this: one message whether the address
     holds an account or not. */
  async function resetRequest(box) {
    const input = box.querySelector('#sEmail');
    const email = (input.value || '').trim();
    signEmail = email;
    const err = box.querySelector('.np-sign-error');
    if (!email) {
      err.style.display = 'block'; err.textContent = 'Enter your email above first.';
      input.focus();
      return;
    }
    await A.resetRequest(email);
    view = 'reset';
    const back = walled() ? 'Go to sign in' : 'Close';
    content().innerHTML = `
      <div class="success">
        <div class="ok"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path d="M4 12l6 6L20 6"/></svg></div>
        <h2>Check your inbox.</h2>
        <p>If that address holds an account, a link to set your password is on its way. It lasts a short while and works once.</p>
        <div class="modal-actions" style="justify-content:center"><button class="btn btn-outline" type="button" data-np-done>${back}</button></div>
      </div>`;
    content().querySelector('[data-np-done]').addEventListener('click', () => { if (walled()) A.openSignIn(); else hide(); });
  }

  /* ── the two steps ───────────────────────────────────────── */
  const draft = {};

  function savedLoc() {
    try { return JSON.parse(sessionStorage.getItem('np_loc')) || {}; } catch (e) { return {}; }
  }

  /* ── Turnstile, dormant until A.TURNSTILE_SITE_KEY is set ───────────
     Site key first, then the matching worker secret: see the note on the
     property itself. Read here at render time rather than captured, so
     setting the key is a one-line edit above. With no key,
     turnstileSiteKey() returns '' and every function below is a no-op, so
     the register body is unchanged and nothing loads. */
  function turnstileSiteKey() { return A.TURNSTILE_SITE_KEY || ''; }
  let turnstileScriptPromise = null;
  function loadTurnstileScript() {
    if (turnstileScriptPromise) return turnstileScriptPromise;
    turnstileScriptPromise = new Promise((resolve) => {
      if (window.turnstile) { resolve(window.turnstile); return; }
      const s = document.createElement('script');
      s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      s.async = true; s.defer = true;
      s.onload = () => resolve(window.turnstile || null);
      s.onerror = () => resolve(null);
      document.head.appendChild(s);
    });
    return turnstileScriptPromise;
  }
  let turnstileWidgetId = null;
  let turnstileToken = '';
  let turnstileRender = 0;     /* which render the script promise belongs to */
  let turnstileBox = null;     /* the container the live widget was rendered into */
  /* Renders into #npTurnstile once the script is ready. If step2 has moved on
     (back, closed, re-rendered) by the time the script resolves, the container
     is gone and this quietly does nothing. A script that never arrives fails
     closed, so the submit button stays disabled: it says so in the container
     rather than leaving a blank space and a button that cannot be pressed.
     Step 2 can be entered, left and entered again before the script promise
     settles, and every entry calls this: only the newest call may render, so
     one container never ends up with two widgets. A widget already sitting in
     the very container about to be rendered into is removed first. One left
     in a container step 2 has since thrown away went with it, and asking
     Turnstile to remove that only prints a warning. */
  function renderTurnstile(siteKey) {
    turnstileToken = '';
    const mine = ++turnstileRender;
    refreshSubmitGate();
    loadTurnstileScript().then((ts) => {
      if (mine !== turnstileRender) return;
      const box = content().querySelector('#npTurnstile');
      if (!box) return;
      if (!ts) {
        box.innerHTML = '<p class="np-sign-error" style="display:block">' +
          'The security check could not load on this network. Try another connection, or email ' +
          '<a href="mailto:hello@nexpoint.co.uk" style="color:inherit;text-decoration:underline">hello@nexpoint.co.uk</a> ' +
          'and we will set the account up for you.</p>';
        return;
      }
      if (turnstileWidgetId != null && turnstileBox === box) {
        try { ts.remove(turnstileWidgetId); } catch (e) {}
      }
      turnstileWidgetId = null;
      turnstileBox = box;
      turnstileWidgetId = ts.render(box, {
        sitekey: siteKey,
        callback: (token) => { turnstileToken = token || ''; refreshSubmitGate(); },
        'error-callback': () => { turnstileToken = ''; refreshSubmitGate(); },
        'expired-callback': () => { turnstileToken = ''; refreshSubmitGate(); },
      });
    });
  }
  /* After a captcha_failed / captcha_unavailable reply: the token that was
     sent is spent (or never arrived), so the widget goes back to asking. */
  function resetTurnstile() {
    turnstileToken = '';
    if (window.turnstile && turnstileWidgetId != null) {
      try { window.turnstile.reset(turnstileWidgetId); } catch (e) {}
    }
    refreshSubmitGate();
  }
  /* The one place that decides whether step2's submit button may be pressed:
     a current Platform Terms version, and - only when a site key is set - a
     Turnstile token in hand. */
  function submitGateOk() {
    const key = turnstileSiteKey();
    return !!draft.terms_version_id && (!key || !!turnstileToken);
  }
  function refreshSubmitGate() {
    const btn = content().querySelector('form[data-np-step="2"] button[type="submit"]');
    if (btn) btn.disabled = !submitGateOk();
  }

  function stepDots(n) {
    return '<div class="np-steps" aria-hidden="true">' +
      [1, 2].map((i) => '<span class="np-step-dot' + (i <= n ? ' is-on' : '') + '"></span>').join('') + '</div>';
  }

  function step1() {
    view = 'step1';
    /* On a walled page the box cannot be closed, so the way back to Sign in
       is a button (plan 110): Sign in instead. */
    const back = walled() ? '<button class="btn btn-outline" type="button" data-np-to-signin>Sign in instead</button>' : '';
    content().innerHTML = stepDots(1) + `
      <h2>Introduce yourself once.</h2>
      <p class="body">Two minutes, in confidence. One of us reads every profile personally.</p>
      ${draft.join_note ? `<p class="np-hint" data-np-join-note>${esc(draft.join_note)}</p>` : ''}
      <form data-np-step="1">
        <div class="form-grid">
          <div class="field"><label for="qName">Your name</label><input id="qName" required value="${esc(draft.name)}" placeholder="Full name"></div>
          <div class="field"><label for="qCompany">Company</label><input id="qCompany" required value="${esc(draft.company)}" placeholder="Your company's name"></div>
          <div class="field"><label for="qEmail">Email</label><input id="qEmail" type="email" required value="${esc(draft.email)}" placeholder="you@company.com"></div>
          <div class="field full"><label for="qWebsite">Website (optional)</label><input id="qWebsite" type="text" inputmode="url" autocomplete="url" value="${esc(draft.website || '')}" placeholder="yourlab.com"></div>
        </div>
        <div class="modal-actions">${back}<button class="btn btn-primary" type="submit">Continue</button></div>
      </form>`;
    content().querySelector('form').addEventListener('submit', (e) => {
      e.preventDefault();
      draft.name = qv('qName'); draft.company = qv('qCompany'); draft.email = qv('qEmail');
      draft.website = qv('qWebsite');
      step2();
    });
    const toSignIn = content().querySelector('[data-np-to-signin]');
    if (toSignIn) toSignIn.addEventListener('click', () => A.openSignIn());
    show();
  }

  /* The questionnaire's map (plan 046) wherever it opens (plan 110): Leaflet
     and the map module are fetched from the apex the first time a page that
     does not already carry them opens the questionnaire, so the map step is
     never dropped. Resolves true once both are there, false if either fails
     (the three fields then stand alone, as before). */
  let mapKit = null;
  function loadMapKit() {
    if (window.L && window.NPSiteMap) return Promise.resolve(true);
    if (mapKit) return mapKit;
    const base = apexBase();
    const css = base + '/hub/assets/vendor/leaflet/leaflet.css';
    if (!document.querySelector('link[href$="vendor/leaflet/leaflet.css"]')) {
      const l = document.createElement('link');
      l.rel = 'stylesheet'; l.href = css;
      document.head.appendChild(l);
    }
    const script = (src) => new Promise((res) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = () => res(true);
      s.onerror = () => res(false);
      document.head.appendChild(s);
    });
    /* A page that carries them (deferred) may simply not have run them yet. */
    const ready = () => new Promise((res) => whenDom(() => res()));
    mapKit = ready().then(() => (window.L ? true : script(base + '/hub/assets/vendor/leaflet/leaflet.js')))
      .then((ok) => (ok && !window.NPSiteMap ? script(base + '/hub/assets/site-map.js') : ok))
      .then(() => !!(window.L && window.NPSiteMap));
    return mapKit;
  }

  function step2() {
    view = 'step2';
    const l = savedLoc();
    const tsKey = turnstileSiteKey();
    content().innerHTML = stepDots(2) + `
      <h2>Where is this site?</h2>
      <p class="body" style="margin-bottom:12px">Every hub answers by distance first. Search for your town or drop a pin, then check the three fields below. You can type over them.</p>
      <form data-np-step="2">
        <div class="np-map-search"><input id="qPlace" type="text" placeholder="Town or city, country" aria-label="Find your town" autocomplete="off"><button class="btn btn-outline" type="button" id="qPlaceFind">Find on the map</button></div>
        <div id="qMap" class="np-map" role="application" aria-label="Map: click to place your site"></div>
        <p class="np-hint" id="qMapNote" hidden>We could not place that; type the town and country below.</p>
        <div class="form-grid">
          <div class="field"><label for="qRegion">Region</label><input id="qRegion" value="${esc(draft.region || l.region)}" placeholder="e.g. Europe"></div>
          <div class="field"><label for="qCountry">Country</label><input id="qCountry" required value="${esc(draft.country || l.country)}" placeholder="Country"></div>
          <div class="field full"><label for="qTown">Town or city</label><input id="qTown" value="${esc(draft.town || l.town)}" placeholder="Town"></div>
        </div>
        ${tsKey ? '<div id="npTurnstile" style="margin-top:16px"></div>' : ''}
        <div id="npTermsBlock" style="margin-top:16px"></div>
        <input type="text" name="np_check" value="" tabindex="-1" autocomplete="one-time-code" aria-hidden="true" style="position:absolute;left:-9999px">
        <p class="np-sign-error" style="display:none"></p>
        <div class="privacy">Seen by NexPoint only. Never shared without your say-so.</div>
        <div class="modal-actions">
          <button class="btn btn-outline" type="button" data-np-back>Go back</button>
          <button class="btn btn-primary" type="submit" disabled>Create my NexPoint account</button>
        </div>
      </form>`;
    /* The site map (plan 046): a pin or a search fills the three fields, which
       stay editable. Without Leaflet or the module the fields stand alone. */
    let siteMap = null;
    let left = false;
    content().querySelector('[data-np-back]').addEventListener('click', () => {
      left = true;
      if (siteMap) siteMap.destroy();
      step1();
    });
    const mapEl = content().querySelector('#qMap');
    const mountMap = (ok) => {
      if (left || !mapEl || !mapEl.isConnected) return;
      if (ok && window.NPSiteMap && window.L) {
        const q = (id) => content().querySelector(id);
        siteMap = NPSiteMap.mount({ el: mapEl, api: getJson, assetBase: apexBase(),
          onPlace: (p) => {
            if (p.town) q('#qTown').value = p.town;
            if (p.country) q('#qCountry').value = p.country;
            if (p.region) q('#qRegion').value = p.region;
            q('#qMapNote').hidden = true;
          },
          onMiss: () => { q('#qMapNote').hidden = false; } });
        if (siteMap) {
          siteMap.refresh();
          const find = () => siteMap.search(q('#qPlace').value.trim());
          q('#qPlaceFind').addEventListener('click', find);
          q('#qPlace').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); find(); } });
        }
      } else {
        mapEl.parentNode.removeChild(mapEl);
        content().querySelector('.np-map-search').hidden = true;
      }
    };
    if (window.NPSiteMap && window.L) mountMap(true);
    else loadMapKit().then(mountMap);
    renderTermsBlock();
    if (tsKey) renderTurnstile(tsKey);
    content().querySelector('form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = e.target.querySelector('button[type="submit"]');
      if (btn.disabled) return;
      if (!draft.terms_version_id) {
        const err = e.target.querySelector('.np-sign-error');
        err.style.display = 'block';
        err.textContent = 'We couldn\'t load the current Platform Terms, so we can\'t register you yet. Refresh and try again, or email hello@nexpoint.co.uk.';
        return;
      }
      draft.region = qv('qRegion'); draft.country = qv('qCountry'); draft.town = qv('qTown');
      const orig = btn.textContent; btn.disabled = true; btn.textContent = 'Creating your account…';
      /* No password (plan 093, 14 November 2026): it is chosen on the page
         the confirmation link opens, by the person who holds the inbox. */
      const body = { name: draft.name, company: draft.company, email: draft.email,
        website: draft.website || '',
        region: draft.region, country: draft.country, town: draft.town,
        interests: [], notes: '', terms_version_id: draft.terms_version_id,
        /* The trap field's value, posted under the worker's key. The field
           carries nothing autofill reads as a website or company field and
           an autocomplete token browsers honour and never fill from a saved
           address: on 29 October 2026 Chrome filled the old company_url
           field from a saved address, the worker dropped the registration
           and the page still said "Check your inbox". */
        company_url: e.target.querySelector('[name="np_check"]').value };
      /* Where the confirmation link should bring them back to (see
         openQuestionnaire): the worker validates it and appends it to the
         link. */
      if (draft.return_to) body.return_to = draft.return_to;
      /* Plan 073 (D7): the invitation this form was opened from, so the new
         account joins the card it was sent for. */
      if (draft.portal_invite) body.portal_invite = draft.portal_invite;
      /* Only present when a site key is set and the widget has actually
         handed back a token: with no key the body is exactly what it was
         before Turnstile existed. */
      if (turnstileToken) body.turnstile_token = turnstileToken;
      const d = await postJson('/auth/register', body);
      if (d.ok) {
        /* No cookie comes back: there is no account until the link in the
           email is clicked, so nothing here signs anyone in. */
        const email = draft.email;
        delete draft.portal_invite;
        delete draft.join_note;
        confirmSentCard(email);
      } else {
        btn.textContent = orig;
        const err = e.target.querySelector('.np-sign-error');
        err.style.display = 'block';
        if (d.error === 'captcha_failed' || d.error === 'captcha_unavailable') {
          err.textContent = d.error === 'captcha_failed'
            ? 'Please complete the check and try again.'
            : 'The check is unavailable right now. Try again in a minute.';
          resetTurnstile(); // clears the token and re-disables submit until a fresh one arrives
        } else {
          btn.disabled = false;
          /* Every refusal the registrant can put right is named. Anything
             else carries the server's reason as a reference, so an email to
             the desk says which step failed. */
          /* An invitation that ran out while the form was open never blocks
             the sign-up: it is dropped, and the next press registers as anyone
             would (plan 073). */
          if (d.error === 'invite_not_valid' || d.error === 'invite lookup failed') delete draft.portal_invite;
          err.textContent = d.error === 'invite_not_valid'
            ? JOIN_EXPIRED
            : d.error === 'account_exists'
            ? 'There\'s already an account for that email. Close this and choose Sign in instead.'
            : d.error === 'network'
            ? 'That did not save. Check your connection and try again, or email hello@nexpoint.co.uk.'
            : d.error === 'email_invalid' || d.error === 'valid email required'
            ? 'We could not use that email address. Choose Go back to check it.'
            : d.error === 'invalid terms_version_id'
            ? 'The Platform Terms have just been updated. Refresh the page and try again.'
            : 'That did not save. Try again, or email hello@nexpoint.co.uk' +
              (d.error ? ' quoting "' + String(d.error).slice(0, 80) + '".' : '.');
          /* On a walled page the box has no close (plan 110): the way to sign
             in is a link here, with the address already typed in. */
          if (d.error === 'account_exists' && walled()) {
            signEmail = draft.email || signEmail;
            err.textContent = 'There\'s already an account for that email. ';
            const go = document.createElement('a');
            go.href = '#'; go.textContent = 'Sign in instead';
            go.addEventListener('click', (e) => { e.preventDefault(); A.openSignIn(); });
            err.appendChild(go);
          }
        }
      }
    });
  }

  /* Renders the Platform Terms tick inside step2's form, keeping the submit button
     disabled until a current terms_version_id is confirmed - registration is refused
     server-side without one, so the client says so honestly rather than letting the
     click fail silently. */
  function renderTermsBlock() {
    const apply = (d) => {
      const box = content().querySelector('#npTermsBlock');
      if (!box) return; // the questionnaire moved on (back / closed) before this resolved
      if (!d || d.error || !d.id) {
        draft.terms_version_id = null;
        box.innerHTML = '<p class="np-sign-error" style="display:block">We couldn\'t load the current Platform Terms, so we can\'t register you yet. Refresh and try again, or email hello@nexpoint.co.uk.</p>';
        refreshSubmitGate();
        return;
      }
      draft.terms_version_id = d.id;
      box.innerHTML = '<label class="np-terms-tick"><input type="checkbox" id="qTerms" required> <span>I accept the ' +
        '<a href="https://nexpoint.co.uk/hub/terms/" target="_blank" rel="noopener">Platform Terms</a>' +
        (d.version ? ', version ' + esc(d.version) : '') + '</span></label>' +
        (d.version ? '<p class="np-terms-links">' + downloadLink('platform', d.version) + '</p>' : '');
      refreshSubmitGate();
    };
    if (termsResult) { apply(termsResult); return; }
    const box = content().querySelector('#npTermsBlock');
    if (box) box.innerHTML = '<p class="body" style="margin:0">Loading the Platform Terms…</p>';
    (termsFetch || loadPlatformTerms()).then(apply);
  }

  function successCard(line, back, title) {
    view = 'done';
    content().innerHTML = `
      <div class="success">
        <div class="ok"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path d="M4 12l6 6L20 6"/></svg></div>
        <h2>${esc(title || 'Received, in confidence.')}</h2>
        <p>${esc(line)}</p>
        <div class="modal-actions" style="justify-content:center"><button class="btn btn-outline" type="button" data-np-done>${esc(back || placeBack())}</button></div>
      </div>`;
    content().querySelector('[data-np-done]').addEventListener('click', hide);
  }

  /* Registration is finished by the person, not by us: there is no account
     until the link is clicked. */
  function confirmSentCard(email) {
    view = 'sent';
    /* On a walled page there is still nothing behind the box, so the way on
       is Go to sign in, for when the link has been clicked (plan 110). */
    const back = walled() ? 'Go to sign in' : placeBack();
    content().innerHTML = `
      <div class="success">
        <div class="ok"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path d="M4 12l6 6L20 6"/></svg></div>
        <h2>Check your inbox…</h2>
        <p>We have sent a confirmation link to <strong>${esc(email)}</strong>. Open it, choose your password, and your account is ready. It is how we keep every introduction tied to a real inbox.</p>
        <p class="np-sign-error" style="display:none"></p>
        <div class="modal-actions" style="justify-content:center">
          <button class="btn btn-outline" type="button" data-np-resend>Resend the email</button>
          <button class="btn btn-outline" type="button" data-np-done>${esc(back)}</button>
        </div>
      </div>`;
    content().querySelector('[data-np-done]').addEventListener('click', () => { if (walled()) A.openSignIn(); else hide(); });
    wireResend(content().querySelector('[data-np-resend]'), email);
  }

  /* The worker answers a resend the same way whatever the email, and sends
     nothing to an address already confirmed, so the card says only what is
     true either way (audit plan 029).

     It also sends nothing inside two minutes of the last confirmation email
     to an address, and this card appears the moment registration has sent
     one. A press in those two minutes used to say a new link was on its way
     when nothing had gone, and the button then left the card (audit of 14
     November 2026, item 8; plan 093). So the button waits the two minutes
     out (and a little more, see RESEND_WAIT_S), counting down, and stays for
     another try after each send. */
  /* The worker's CONFIRM_RESEND_COOLDOWN_MS (auth.js) is 120 seconds, but its
     clock starts when the email log row is written after the send, a second
     or two after this card appears. Counting exactly 120 from here would end
     inside the worker's window: nothing sent, and the card saying a link is
     on its way. So ten seconds more. */
  const RESEND_WAIT_S = 130;
  const RESEND_LABEL = 'Resend the email';
  function wireResend(btn, email) {
    if (!btn) return;
    /* The line under the words, one at a time: a new one replaces the last. */
    const say = (words) => {
      const row = btn.closest('.modal-actions') || btn;
      let note = row.parentNode.querySelector('[data-np-resend-note]');
      if (!note) {
        note = document.createElement('p');
        note.setAttribute('role', 'status');
        note.setAttribute('data-np-resend-note', '');
        row.insertAdjacentElement('beforebegin', note);
      }
      note.textContent = words;
    };
    /* Counted against the clock, not by ticks, so a tab left in the
       background comes back to the right number. A button no longer in the
       page (the card was replaced) stops its own timer. */
    const wait = () => {
      stopResendTimer();
      const until = Date.now() + RESEND_WAIT_S * 1000;
      const tick = () => {
        if (!btn.isConnected) { stopResendTimer(); return; }
        const left = Math.ceil((until - Date.now()) / 1000);
        if (left <= 0) {
          stopResendTimer();
          btn.disabled = false; btn.textContent = RESEND_LABEL;
          return;
        }
        btn.disabled = true;
        btn.textContent = RESEND_LABEL + ' in ' + Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0');
      };
      tick();
      resendTimer = setInterval(tick, 1000);
    };
    btn.addEventListener('click', async () => {
      if (btn.disabled) return;
      btn.disabled = true; btn.textContent = 'Sending…';
      const d = await A.resendConfirmation(email);
      if (!btn.isConnected) return;
      if (d && d.error === 'network') {
        /* It never left this device, so there is nothing to wait out. */
        say('That did not send. Check your connection and try again.');
        btn.disabled = false; btn.textContent = RESEND_LABEL;
        return;
      }
      say('If that address still needs confirming, a new link is on its way. It can take a minute to arrive, and it may be in your junk folder.');
      wait();
    });
    wait();
  }

  /* Show-password (Will, 5 Oct; every password field, 6 Oct; plan 046): one
     eye after the input, which swaps the field between password and text.
     Nothing is stored; the field is exactly as it was when the eye is not
     pressed. One state signal for assistive technology: the label stays
     "Show password" and aria-pressed says whether it is. Idempotent, so the
     same input is never wrapped twice. */
  A.passwordEye = function (input) {
    if (!input || input.dataset.npEye) return;
    input.dataset.npEye = '1';
    const wrap = document.createElement('div');
    wrap.className = 'np-eye';
    input.parentNode.insertBefore(wrap, input);
    wrap.appendChild(input);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'np-eye__btn';
    btn.setAttribute('aria-label', 'Show password');
    btn.setAttribute('aria-pressed', 'false');
    btn.innerHTML = '<span class="material-symbols-outlined" aria-hidden="true">visibility</span>';
    btn.addEventListener('click', () => {
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      btn.setAttribute('aria-pressed', show ? 'true' : 'false');
      btn.firstChild.textContent = show ? 'visibility_off' : 'visibility';
      input.focus();
    });
    wrap.appendChild(btn);
  };
  /* The sign-in box is in every page's own markup, so it is there once the
     document is; the hub pages' module loader fires np:modules later still.
     The registration form has no password field (plan 093). */
  function eyeEveryPassword() {
    document.querySelectorAll('input[type="password"]').forEach(A.passwordEye);
  }
  whenDom(eyeEveryPassword);
  document.addEventListener('np:modules', eyeEveryPassword);

  function qv(id) { const el = document.getElementById(id); return el ? el.value.trim() : ''; }
  function esc(v) { return escapeText(v == null ? '' : v); }

  A.openQuestionnaire = function (opts) {
    opts = opts || {};
    /* Where to bring them back to once the link in the email is clicked:
       the page that asked, or the page an old sign-in link named (its
       ?return=), or else the page the questionnaire opened on (plan 110:
       they end up where they meant to go). safeReturn keeps it to NexPoint. */
    draft.return_to = opts.return_to || doorReturn() || safeReturn(location.href);
    loadPlatformTerms();
    step1();
  };

  /* ── the three documents, each accepted once (plan 078) ─── */
  /* The renderer from hub/assets/portal.js (markdownLite), copied because the
     Opportunities Board loads no portal.js. Two copies, one rule: a change to
     one is a change to both, and the walk renders the same text through each. */
  function markdownLite(md) {
    const LEVEL = 2;
    const lines = String(md || '').replace(/\r\n/g, '\n').split('\n');
    let html = '', inList = false, para = [], item = null;
    const inline = (s) => escapeText(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\*(.+?)\*/g, '<em>$1</em>');
    const flushPara = () => { if (para.length) { html += '<p>' + inline(para.join(' ')) + '</p>'; para = []; } };
    const flushItem = () => { if (item) { html += '<li>' + inline(item.join(' ')) + '</li>'; item = null; } };
    const closeList = () => { flushItem(); if (inList) { html += '</ul>'; inList = false; } };
    lines.forEach((raw) => {
      const line = raw.trim();
      if (!line) { flushPara(); closeList(); return; }
      const h = /^(#{1,4})\s+(.*)$/.exec(line);
      if (h) { flushPara(); closeList(); const lvl = Math.min(h[1].length + LEVEL, 6); html += '<h' + lvl + '>' + inline(h[2]) + '</h' + lvl + '>'; return; }
      const li = /^[-*]\s+(.*)$/.exec(line);
      if (li) { flushPara(); flushItem(); if (!inList) { html += '<ul>'; inList = true; } item = [li[1]]; return; }
      if (item) { item.push(line); return; }
      if (/^-{3,}$/.test(line)) { flushPara(); html += '<hr>'; return; }
      if (/^\*\*[^*]+\*\*$/.test(line)) { flushPara(); html += '<p>' + inline(line) + '</p>'; return; }
      para.push(line);
    });
    flushPara();
    closeList();
    return html;
  }
  A.markdownLite = markdownLite;

  const LAYER_NAME = { platform: 'Platform Terms', host: 'Host Agreement', seeker: 'Seeker Agreement' };
  const TERMS_PAGE = 'https://nexpoint.co.uk/hub/terms/';

  /* `{id, version, accepted}` for a layer, or null when this page cannot tell:
     signed out, a read that failed, an older worker. Null means show the gate:
     the worker writes no second row for a version the account holds, so the
     only cost of a wrong gate is one extra tick. */
  A.termsFor = async function (layer) {
    try { await (termsRead || A.ready); } catch (e) { /* null below */ }
    const t = A.user && A.terms ? A.terms[layer] : null;
    return t && t.id ? { id: t.id, version: t.version, accepted: !!t.accepted } : null;
  };
  /* After a send the worker took with a tick: nobody is asked twice. */
  A.noteAccepted = function (layer) {
    if (A.terms && A.terms[layer]) A.terms[layer].accepted = true;
  };
  A.termsPdfUrl = function (layer, version) {
    return API + '/terms/' + encodeURIComponent(layer) + '/' + encodeURIComponent(version) + '.pdf';
  };
  function downloadLink(layer, version) {
    return '<a class="np-terms-dl" href="' + esc(A.termsPdfUrl(layer, version)) + '" download>Download a copy</a>';
  }
  A.termsDownloadLink = downloadLink;

  /* What the acceptance screen shows for each document (Terms Version 3 briefing, Chris,
     3 December 2026): four points, the version beside them, and a link to the full text and its
     PDF, in place of the whole agreement in a scrolling box. The points are a summary and are
     not part of the agreement the tick accepts: they are kept per version, and a version with
     no points here gets the whole document as before, so a new version is never shown under
     points written for an older one. The Platform Terms keep their link and tick. */
  const TERMS_SUMMARY = {
    host: {
      '3': [
        ['What it costs.', 'A subscription of £1,000 a year or £100 a month, plus a share of what each introduced ' +
          'customer buys from you, measured on invoice value excluding sales taxes and shipping. It is 6% in the first ' +
          'year, then 5%, 4%, 3% and 2% in the fifth year, and nothing after that. Each customer’s five years ' +
          'start from its first order.'],
        ['What you do.', 'Tell us each month what introduced customers ordered (or on another cycle we agree), and ' +
          'pay our invoices on time. Work that starts from the site stays site business, even if the customer ' +
          'later comes to you directly.'],
        ['What we do not do.', 'We introduce companies to each other. We do not guarantee any introduction, or the ' +
          'quality, timescales, honesty or ability to pay of the company you meet. Check each company yourself ' +
          'before you accept an introduction and before you supply it.'],
        ['Where the risk sits.', 'Your work, products and quality are your responsibility. You hold adequate ' +
          'insurance, and you cover us for claims that arise from your work.']
      ]
    },
    seeker: {
      '3': [
        ['It costs you nothing.', 'You do not pay NexPoint, provided you keep to the rules below. The provider ' +
          'you pick sees your company’s name with your request, and your contact details are shared only when ' +
          'it accepts.'],
        ['Names are for an introduction.', 'For twelve months from the last time the site shows you a company’s ' +
          'name, deal with it about that work only through an introduction. A company you already dealt with before ' +
          'is not affected: tell us.'],
        ['The decisions are yours.', 'We introduce and do not recommend, check or guarantee any provider or ' +
          'introduction, including its quality, timescales, honesty or ability to deliver. Do your own checks and ' +
          'decide whether its offering fits your purpose.'],
        ['Keep to the rules.', 'Keep what you learn about other companies confidential and make sure what you send ' +
          'us is accurate. If you deal around an introduction, break that confidentiality or send something that ' +
          'leads to a claim, you will compensate us.']
      ]
    }
  };
  /* The styles ride with this file, which every page loads by a versioned link, so a browser
     holding an older portal.css (cached for hours) still draws the points properly. */
  function summaryStyles() {
    if (document.getElementById('np-terms-summary-css')) return;
    const s = document.createElement('style');
    s.id = 'np-terms-summary-css';
    s.textContent =
      '.np-terms-summary{border:1px solid var(--border-card,#E2E8F0);border-radius:var(--radius-lg,12px);' +
        'background:var(--bg-alt,#F5F7FA);padding:14px 16px;margin:14px 0;font-size:13.5px;line-height:1.55;' +
        'color:var(--on-surface,#1E293B)}' +
      '.np-terms-summary-head{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;' +
        'gap:4px 12px;margin:0 0 8px}' +
      '.np-terms-summary-head strong{font:600 14.5px/1.3 var(--font-display,Montserrat,sans-serif);color:#0E1626}' +
      '.np-terms-summary-version{font-size:12.5px;color:var(--on-surface-var,#64748B)}' +
      '.np-terms-summary ol{margin:0 0 10px;padding-left:20px}' +
      '.np-terms-summary li{margin-bottom:7px}' +
      '.np-terms-summary li strong{color:#0E1626}' +
      '.np-terms-summary-note{margin:0;font-size:12.5px;color:var(--on-surface-var,#64748B)}' +
      '.np-terms-summary-note a{color:var(--blue,#005CC8);font-weight:600}';
    (document.head || document.documentElement).appendChild(s);
  }
  /* The points for a stored version as HTML, or '' when this version has none (the caller then
     shows the whole document). `doc` is GET /terms/current's answer: {id, version, body_md}. */
  A.termsSummary = function (layer, doc) {
    const points = doc && TERMS_SUMMARY[layer] && TERMS_SUMMARY[layer][String(doc.version)];
    if (!points) return '';
    summaryStyles();
    const name = LAYER_NAME[layer] || 'terms';
    return '<div class="np-terms-summary" data-np-terms-summary="' + esc(layer) + '">' +
      '<p class="np-terms-summary-head"><strong>The ' + esc(name) + ' in short</strong>' +
        '<span class="np-terms-summary-version">Version ' + esc(doc.version) + '</span></p>' +
      '<ol>' + points.map(function (p) {
        return '<li><strong>' + esc(p[0]) + '</strong> ' + esc(p[1]) + '</li>';
      }).join('') + '</ol>' +
      '<p class="np-terms-summary-note">These points are a summary. What you accept is the full ' + esc(name) + ': ' +
        '<a href="' + TERMS_PAGE + '#' + esc(layer) + '" target="_blank" rel="noopener">Read the full ' + esc(name) +
        '</a> · ' + downloadLink(layer, doc.version) + '</p>' +
      '</div>';
  };
  /* The document's body for the acceptance screen: the points when this version has them,
     otherwise the whole text in its scrolling box with the download link, as before. */
  A.termsBody = function (layer, doc) {
    return A.termsSummary(layer, doc) ||
      ('<div class="terms-scroll">' + markdownLite(doc.body_md) + '</div>' +
       '<p class="np-terms-links">' + downloadLink(layer, doc.version) + '</p>');
  };

  /* The block every act shares: the document (its four points with a link to
     the full text from Version 3, A.termsBody), Download a copy and the
     tick, or when the account already holds the version the held line (host)
     or nothing (seeker). Resolves `{ok, id, version, held}`; the caller sends
     the id only when `held` is false, and only once the tick is set
     ([data-np-terms-tick]). `fresh` is for a stale_terms refusal: the account
     no longer holds the version, whatever this page was told, so the
     current words go up. */
  A.termsBlock = async function (target, layer, opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const name = LAYER_NAME[layer] || 'terms';
    if (!target) return { ok: false };
    /* A closed account is asked nothing (Platform §9), and the worker would refuse what it sent. */
    if (A.closed) {
      target.innerHTML = '<p class="np-sign-error" style="display:block">This account is closed. ' +
        '<a href="' + ACCOUNT_URL + '">Reopen it from your account page</a> to carry on.</p>';
      return { ok: false, error: 'account_closed' };
    }
    target.innerHTML = '<p class="body" style="margin:0">Loading the ' + esc(name) + '…</p>';
    const mine = o.fresh ? null : await A.termsFor(layer);
    if (mine && mine.accepted) {
      target.innerHTML = layer === 'host'
        ? '<p class="body np-terms-held" style="margin:0">Your Host Agreement v' + esc(mine.version) + ' still applies. ' +
          '<a href="' + TERMS_PAGE + '#host" target="_blank" rel="noopener">Read it</a> · ' + downloadLink('host', mine.version) + '</p>'
        : '';
      return { ok: true, id: mine.id, version: mine.version, held: true };
    }
    const d = await getJson('/terms/current?layer=' + encodeURIComponent(layer));
    if (!d || d.error || !d.id) {
      target.innerHTML = '<p class="np-sign-error" style="display:block">We could not load the ' + esc(name) +
        '. Refresh and try again, or email hello@nexpoint.co.uk.</p>';
      return { ok: false, error: d && d.error === 'network' ? 'network' : 'terms_not_live' };
    }
    if (A.terms && A.terms[layer]) A.terms[layer] = { id: d.id, version: d.version, accepted: false };
    target.innerHTML = (o.note ? '<p class="np-sign-error" style="display:block">' + esc(o.note) + '</p>' : '') +
      A.termsBody(layer, d) +
      '<label class="np-terms-tick"><input type="checkbox" data-np-terms-tick> <span>' +
      esc('I accept the ' + name + ', version ' + d.version) + '</span></label>';
    return { ok: true, id: d.id, version: d.version, held: false };
  };
  /* The line for a refusal that says the version moved on while the page was open. */
  A.termsMoved = function (layer) {
    return 'The ' + (LAYER_NAME[layer] || 'terms') + ' ' + (layer === 'platform' ? 'have' : 'has') +
      ' been updated. Read ' + (layer === 'platform' ? 'them' : 'it') + ' again and tick to accept.';
  };

  /* No pop-up for a new version of the Platform Terms (Will, 12 November
     2026): they are accepted when an account is made or joined, and nowhere
     else. An account that holds an older version carries on under it
     (Platform §9) until it is asked some other way. */

  /* ── the act gate ────────────────────────────────────────── */
  A.gate = function (action) {
    if (!A.user) { A.afterSignIn = () => A.gate(action); askSignIn(); return; }
    const u = A.user;
    const label = action.button || action.heading || 'Request the introduction';
    /* Talk to the desk is a message, not a request (Jeff Lewis, GOS Labs, 10 December
       2026): the box asks for it, and the card after it says it was sent and that the
       answer comes by email. There is no live chat. */
    const desk = action.heading === 'Talk to the desk';
    content().innerHTML = `
      ${action.brief_ref ? `<span class="ref">${esc(action.brief_ref)}</span>` : ''}
      <h2>${esc(action.heading || 'Ask us to introduce you')}</h2>
      <p class="body">${esc(action.confirmLine || (desk ? 'Your message goes to the NexPoint desk with your details below.' : 'One click, and your profile travels with the request.'))}</p>
      <div class="np-confirm">
        <p><strong>${esc(u.name)}</strong> · ${esc(u.company)}<br>${esc([u.town, u.country].filter(Boolean).join(', '))} · ${esc(u.email)}</p>
      </div>
      ${action.terms ? '<div data-np-terms></div>' : ''}
      <div class="field full"><label for="gNotes">${esc(action.notesLabel || (desk ? 'Your message' : 'Anything specific? (optional)'))}</label><textarea id="gNotes" placeholder="${esc(action.notesPlaceholder || (desk ? 'A question, or something that does not look right' : 'Timing, volumes, the machine in question'))}"></textarea></div>
      <p class="np-sign-error" data-np-gate-err style="display:none"></p>
      <div class="modal-actions"><button class="btn btn-primary" data-np-send>${esc(label)}</button></div>`;
    show();
    const btn = content().querySelector('[data-np-send]');
    /* A request on the Opportunities Board needs its document held (plan 078).
       The button waits only when there is a tick; the version the tick names
       is the one sent, and an account already holding it sends none. */
    let terms = null;
    const tick = () => content().querySelector('[data-np-terms-tick]');
    const drawTerms = (layer, note, fresh) => {
      btn.disabled = true;
      terms = null;
      return A.termsBlock(content().querySelector('[data-np-terms]'), layer, { note: note, fresh: fresh }).then((t) => {
        if (!t.ok) return;
        terms = Object.assign({ layer: layer }, t);
        const box = tick();
        if (box) box.addEventListener('change', () => { btn.disabled = !box.checked; });
        else btn.disabled = false;
      });
    };
    if (action.terms) drawTerms(action.terms.layer);
    btn.addEventListener('click', async () => {
      if (btn.disabled) return;
      if (action.terms && !terms) return;
      if (terms && !terms.held && !(tick() && tick().checked)) return;
      btn.disabled = true; btn.textContent = 'Sending…';
      const payload = Object.assign({}, action.payload || {});
      const extra = qv('gNotes'); if (extra) payload.notes = payload.notes ? payload.notes + '. ' + extra : extra;
      const sent = Object.assign({}, action, { payload: payload }, terms && !terms.held ? { terms_version_id: terms.id } : {});
      delete sent.terms;
      const d = await A.submitRequest(sent);
      if (d.ok) {
        if (terms && !terms.held) A.noteAccepted(terms.layer);
        if (desk) successCard("We'll reply by email, usually within two working days.", action.backLabel, 'Message sent.');
        else successCard(action.successLine || 'The NexPoint desk reads every request personally. Expect to hear within two working days.',
          action.backLabel);
        return;
      }
      btn.textContent = label;
      const err = content().querySelector('[data-np-gate-err]');
      /* The worker decides which document applies, and says so in its refusal. */
      if (action.terms && (d.error === 'stale_terms' || d.error === 'terms_not_live')) {
        err.style.display = 'none';
        const layer = d.layer || action.terms.layer;
        drawTerms(layer, A.termsMoved(layer), true);
        return;
      }
      btn.disabled = false;
      err.style.display = 'block';
      err.textContent = d.error === 'network'
        ? 'That did not send. Check your connection and try again, or email hello@nexpoint.co.uk.'
        : d.error === 'opportunity_not_live'
          ? 'This opportunity has come off the board, so there is nothing to ask for now.'
          : 'That did not send. Try again, or email hello@nexpoint.co.uk.';
    });
  };

  /* For a page that runs its own submit: reach cb with a signed-in account.
     On a walled page the account is there by construction; the one way to
     land here without one is a sign-in that lapsed mid-visit, and then the
     sign-in box opens over the page and the form underneath keeps what was
     typed (one-door register, Q5). portal.js runs afterSignIn once the box
     has done its job. */
  A.afterSignIn = null;
  A.requireConfirmed = function (cb) {
    if (!A.user) { A.afterSignIn = cb; askSignIn(); return; }
    cb();
  };

  /* ── the invitation (plan 073, D7; plan 110) ─────────────────────
     NexPoint's invitation email links to the invite's own offer page with
     ?join=<token> (an older email's link to the door arrives at the home page
     with it). The page asks the worker what the invitation says and opens Create account
     with the company and the address filled in (both stay editable); the
     register body then carries the token, so the new account joins the card
     it was sent for. An invitation that has run out or been used shows one
     line over the ordinary form, and nothing here ever blocks a sign-up: a
     wrong link, a network failure or a browser holding the old copy of this
     file all open the ordinary form, which still works. */
  const JOIN_EXPIRED = 'This invitation has expired. Ask NexPoint for a new one, or create your account below.';
  function joinToken() {
    try { return new URLSearchParams(location.search).get('join') || ''; } catch (e) { return ''; }
  }
  /* The token leaves the address bar once read, so a reload or a shared link
     does not ask again; the draft keeps it. */
  function dropJoin() {
    try {
      const u = new URL(location.href);
      u.searchParams.delete('join');
      history.replaceState(history.state, '', u.pathname + u.search + u.hash);
    } catch (e) { /* the address stays as it was */ }
  }
  /* ── a premade account (1 December 2026) ─────────────────────
     Will, walking the sign-up link as a test lab: "This link should be
     adding to an account that already exists for them with their logo and
     email. They just need to create a password and put in their printers".
     NexPoint's invitation now makes the account before it is sent, so the
     box asks for two things only: a password and the Platform Terms tick.
     The worker's claim sets the password, confirms the address and signs the
     lab in on this device, and the page goes straight to the hub's listing
     form. The password rules are the confirmation page's (hub/confirm.html),
     checked here first so a slip costs nothing. */
  const CLAIM_RULE = 'Use at least 8 characters, with a lower-case letter, a capital letter, a number and a symbol.';
  const CLAIM_SYMBOLS = "!@#$%^&*()_+-=[]{};'\\:\"|<>?,./`~";
  function claimShapeLine(pw) {
    if (pw.length < 8) return 'Use at least 8 characters.';
    if (pw.length > 72) return 'Use 72 characters or fewer.';
    const kinds = [['a lower-case letter', (c) => c >= 'a' && c <= 'z'], ['a capital letter', (c) => c >= 'A' && c <= 'Z'],
      ['a number', (c) => c >= '0' && c <= '9'], ['a symbol', (c) => CLAIM_SYMBOLS.includes(c)]];
    const miss = kinds.find(([, has]) => ![...pw].some(has));
    return miss ? 'Add ' + miss[0] + '. ' + CLAIM_RULE : null;
  }
  function claimStep(token, inv) {
    let termsId = null;
    let onSession = false; // the claim has confirmed the account; set the password on the session
    let next = null;
    /* Tidied (Will, 4 December 2026): a narrow box in the middle of the
       page, over the site's usual blurred backdrop (a pale wash in its place
       was tried and Will asked for the blur back), the lab's own mark and name at its head, the two things asked
       under it and one button its full width. The styles ride with this
       script, which every page asks for by version; portal.css is cached for
       hours. The class on the overlay goes when the box closes (hide). */
    const initials = String(inv.company_name || '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
    view = 'claim';
    /* Over a walled page the box has no close: its way to Sign in is a link. */
    const onWall = walled();
    const toSignIn = onWall ? 'Choose Sign in instead, below' : 'Close this and choose Sign in';
    overlay().classList.add('np-claim-open');
    content().innerHTML = `
      <style>
        #npAccountOverlay.np-claim-open .modal{max-width:480px;margin:auto;padding:36px 36px 32px;box-shadow:0 18px 48px rgba(14,22,38,.14)}
        .np-claim__head{text-align:center;margin-bottom:24px}
        .np-claim__tile{width:56px;height:56px;border-radius:12px;margin:0 auto 16px;display:flex;align-items:center;justify-content:center;background:rgba(0,92,200,.10);border:1px solid rgba(0,92,200,.20);color:var(--blue);font:700 18px/1 var(--font-display);letter-spacing:.02em}
        .np-claim-logo{display:block;width:64px;height:64px;object-fit:contain;margin:0 auto 16px}
        .np-claim__head h2{margin:0 0 8px}
        .np-claim__head .body{margin:0}
        .np-claim .form-grid{grid-template-columns:1fr;gap:16px;margin-top:0}
        .np-claim input[readonly]{background:var(--bg);border-color:var(--border);color:#0E1626;font-weight:500}
        .np-claim__terms{margin-top:18px;display:flex;flex-wrap:wrap;align-items:flex-start;justify-content:space-between;gap:8px 16px}
        .np-claim__terms .np-terms-links{margin:0}
        .np-claim .modal-actions{margin-top:22px}
        .np-claim .modal-actions .btn{width:100%;justify-content:center;padding:14px 22px}
        @media(max-width:480px){#npAccountOverlay.np-claim-open{padding:20px 14px}#npAccountOverlay.np-claim-open .modal{padding:28px 22px 24px}}
      </style>
      <div class="np-claim">
      <div class="np-claim__head">
        ${inv.logo_url
          ? `<img class="np-claim-logo" src="${esc(inv.logo_url)}" alt="${esc(inv.company_name)}" width="64" height="64">`
          : (initials ? `<div class="np-claim__tile" aria-hidden="true">${esc(initials)}</div>` : '')}
        <h2>Your account is ready.</h2>
        <p class="body">We have set up <strong>${esc(inv.company_name)}</strong> on NexPoint. Choose a password and you go straight to your listing, to add your machines and materials.</p>
      </div>
      <form data-np-claim novalidate>
        <div class="form-grid">
          <div class="field"><label for="qClaimEmail">Email</label><input id="qClaimEmail" type="email" autocomplete="username" value="${esc(inv.email)}" readonly></div>
          <div class="field"><label for="qClaimPass">Choose a password</label><input id="qClaimPass" type="password" autocomplete="new-password" required>
            <span class="np-hint">${esc(CLAIM_RULE)}</span></div>
        </div>
        <div id="npClaimTerms" class="np-claim__terms"><p class="body" style="margin:0">Loading the Platform Terms…</p></div>
        <p class="np-sign-error" style="display:none"></p>
        <div class="modal-actions"><button class="btn btn-primary" type="submit" disabled>Save my password and continue</button></div>
      </form>
      ${onWall ? '<p class="np-acct__out" style="text-align:center"><a href="#" data-np-to-signin>Sign in instead</a></p>' : ''}
      </div>`;
    const form = content().querySelector('form[data-np-claim]');
    const btn = form.querySelector('button[type="submit"]');
    const err = form.querySelector('.np-sign-error');
    const say = (line) => { err.style.display = line ? 'block' : 'none'; err.textContent = line || ''; };
    A.passwordEye(form.querySelector('#qClaimPass'));
    const signInstead = content().querySelector('[data-np-to-signin]');
    if (signInstead) signInstead.addEventListener('click', (e) => { e.preventDefault(); overlay().classList.remove('np-claim-open'); A.openSignIn(); });
    loadPlatformTerms().then((d) => {
      const box = content().querySelector('#npClaimTerms');
      if (!box) return; // closed before the terms arrived
      if (!d || d.error || !d.id) {
        box.innerHTML = '<p class="np-sign-error" style="display:block">We couldn\'t load the current Platform Terms. Refresh and try again, or email hello@nexpoint.co.uk.</p>';
        return;
      }
      termsId = d.id;
      box.innerHTML = '<label class="np-terms-tick"><input type="checkbox" id="qClaimTerms"> <span>I accept the ' +
        '<a href="https://nexpoint.co.uk/hub/terms/" target="_blank" rel="noopener">Platform Terms</a>' +
        (d.version ? ', version ' + esc(d.version) : '') + '</span></label>' +
        (d.version ? '<p class="np-terms-links">' + downloadLink('platform', d.version) + '</p>' : '');
      btn.disabled = false;
    });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (btn.disabled) return;
      const pw = form.querySelector('#qClaimPass').value;
      const shape = claimShapeLine(pw);
      if (shape) { say(shape); return; }
      const tick = form.querySelector('#qClaimTerms');
      if (!tick || !tick.checked) { say('Tick to accept the Platform Terms.'); return; }
      say('');
      const orig = btn.textContent;
      btn.disabled = true; btn.textContent = 'Saving…';
      /* Once the claim has confirmed the account but the sign-in service
         turned the password down, the invitation is spent and this device is
         signed in: the next password goes up on that session, through the
         reset route, as the confirmation page does (hub/confirm.html). */
      const d = onSession
        ? await postJson('/auth/reset-confirm', { password: pw })
        : await postJson('/auth/portal-invite/claim', { token: token, password: pw, terms_version_id: termsId });
      if (d.ok) { location.href = onSession ? next || ACCOUNT_URL : joinedTo(safeReturn(d.return_to)) || ACCOUNT_URL; return; }
      if (!onSession && (d.error === 'weak_password' || d.error === 'password_not_set')) {
        onSession = true;
        next = joinedTo(safeReturn(d.return_to)) || ACCOUNT_URL;
        form.querySelector('#qClaimPass').value = '';
        btn.disabled = false; btn.textContent = orig;
        say(d.error === 'weak_password'
          ? 'Your account is confirmed, but that password was not accepted. Choose a different one.'
          : 'Your account is confirmed, but the password did not save. Try again.');
        return;
      }
      btn.disabled = false; btn.textContent = orig;
      if (d.error === 'password_too_short' || d.error === 'password_required') say('Use at least 8 characters.');
      else if (d.error === 'password_too_long') say('Use 72 characters or fewer.');
      else if (d.error === 'password_needs_each_kind') say(CLAIM_RULE);
      else if (d.error === 'invalid terms_version_id') say('The Platform Terms have just been updated. Refresh the page and try again.');
      else if (d.error === 'account_exists') say('This account already has a password. ' + toSignIn + '.');
      else if (d.error === 'weak_password') say('That password was not accepted. Choose a different one.');
      else if (onSession && (d.error === 'reset_invalid' || d.error === 'current_password_required' || d.error === 'sign in required')) say('Your account is ready, but this page has timed out. Use Forgotten your password on the sign-in box.');
      else if (d.error === 'invite_used') say('This invitation has already been used. ' + toSignIn + ', or Forgotten your password.');
      else if (d.error === 'invite_expired') say(JOIN_EXPIRED_READY);
      else if (d.error === 'network') say('That did not save. Check your connection and try again.');
      else say('That did not save. Try again, or email hello@nexpoint.co.uk' + (d.error ? ' quoting "' + String(d.error).slice(0, 80) + '".' : '.'));
    });
    show();
  }
  const JOIN_EXPIRED_READY = 'This invitation has expired. Email hello@nexpoint.co.uk and we will send you a new one.';

  /* ── an invitation opened while signed in (3 December 2026) ──────────
     Will opened a lab's invitation in a Chrome already signed in to his own
     account: the page showed his account and said nothing. Now a visitor
     signed in to a different address is told whose invitation it is, and
     Sign out and continue opens it on this device. Nothing is signed out
     unless they press it; an invitation for the address already signed in,
     or one that is used or expired, leaves the page as it is. */
  function signedInStep(token, inv) {
    view = 'invite';
    const who = A.user.name && A.user.email ? A.user.name + ' (' + A.user.email + ')' : A.user.email || A.user.name || 'another account';
    content().innerHTML = `
      <h2>You are signed in to another account.</h2>
      <p class="body">This invitation is for <strong>${esc(inv.company_name)}</strong> (${esc(inv.email)}). This device is signed in as ${esc(who)}.</p>
      <p class="body">Sign out to set up ${esc(inv.company_name)}, or stay signed in and open the invitation later on another device.</p>
      <p class="np-sign-error" style="display:none"></p>
      <div class="modal-actions">
        <button class="btn btn-outline" type="button" data-np-stay>Stay signed in</button>
        <button class="btn btn-primary" type="button" data-np-switch>Sign out and continue</button>
      </div>`;
    const err = content().querySelector('.np-sign-error');
    const go = content().querySelector('[data-np-switch]');
    content().querySelector('[data-np-stay]').addEventListener('click', hide);
    go.addEventListener('click', async () => {
      go.disabled = true; go.textContent = 'Signing out…';
      const d = await A.signOut({ stay: true });
      if (!d || !d.ok || A.user) {
        go.disabled = false; go.textContent = 'Sign out and continue';
        err.style.display = 'block';
        err.textContent = 'Could not sign out. Check your connection and try again.';
        return;
      }
      /* A walled page showed the other account's data: it is loaded again
         with the invitation in its address, so the box opens over the empty
         shell and nothing of the other account stays behind it. */
      if (wallPage()) {
        try { const u = new URL(location.href); u.searchParams.set('join', token); location.replace(u.href); } catch (e) { location.reload(); }
        return;
      }
      if (inv.ready) { claimStep(token, inv); return; }
      draft.company = inv.company_name || '';
      draft.email = inv.email || '';
      draft.portal_invite = token;
      A.openQuestionnaire({});
    });
    show();
  }

  /* Since plan 110 this runs on a walled page too: the worker's invitation
     link opens the invite's own offer page, and "Choose your password" opens
     there over the blurred shell. The token is still checked for shape here
     and by the worker before anything is drawn. */
  A.openFromInvite = async function () {
    const token = joinToken();
    if (!token || !document.body) return;
    if (A.user) {
      const d = /^[0-9a-f]{64}$/.test(token) ? await postJson('/auth/portal-invite', { token: token }) : {};
      dropJoin();
      const mine = String(A.user.email || '').toLowerCase() === String(d.email || '').toLowerCase();
      if (d.ok && A.user && !mine) signedInStep(token, d);
      return;
    }
    delete draft.portal_invite; delete draft.join_note;
    const d = /^[0-9a-f]{64}$/.test(token) ? await postJson('/auth/portal-invite', { token: token }) : {};
    dropJoin();
    /* A visitor who opened Create account while the answer was on its way
       keeps what they typed: the token joins their draft, nothing is redrawn.
       The wall's own sign-in form gives way to the invitation. */
    const ov = document.getElementById('npAccountOverlay');
    if (ov && ov.classList.contains('open') && /^(step1|step2|sent)$/.test(view)) {
      if (d.ok) draft.portal_invite = token;
      return;
    }
    if (d.ok && d.ready) { claimStep(token, d); return; }
    if (d.ok) {
      draft.company = d.company_name || '';
      draft.email = d.email || '';
      draft.portal_invite = token;
    } else if (d.error === 'invite_expired' || d.error === 'invite_used') {
      draft.join_note = JOIN_EXPIRED;
    }
    A.openQuestionnaire({});
  };

  /* ?signin=1 (plan 110): the old door's sign-in links now arrive at the
     page itself (hub/index.html forwards them), and the home page's Sign in
     link carries it for a visitor without script. A stranger gets the box;
     on a walled page the wall has opened it already. The mark then leaves
     the address bar, so a reload does not ask again. */
  function openFromSignin() {
    let asked = false;
    try { asked = new URLSearchParams(location.search).get('signin') === '1'; } catch (e) { asked = false; }
    if (!asked) return;
    try {
      const u = new URL(location.href);
      u.searchParams.delete('signin');
      history.replaceState(history.state, '', u.pathname + u.search + u.hash);
    } catch (e) { /* the address stays as it was */ }
    /* A walled page opens its own form (enforceDoor), with the wall's words,
       whichever of the two runs first; an invitation opens its own box. */
    if (A.user || joinToken() || wallPage()) return;
    const ov = document.getElementById('npAccountOverlay');
    if (ov && ov.classList.contains('open')) return;
    askSignIn();
  }
  function fromAddress() { openFromSignin(); return A.openFromInvite(); }

  window.NPAccount = A;
  A.ready = A.refresh();
  whenDom(() => { A.ready.then(fromAddress, fromAddress); });
})();
