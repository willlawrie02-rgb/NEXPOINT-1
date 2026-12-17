/* NexPoint - the shared hub module.
   One copy, served from the apex at /hub/assets/portal.js. Every hub page and
   the account pages load this file, the subdomains by absolute URL, so
   printhub and millhub run exactly the same code. It carries only what every
   page needs: which hub the page belongs to, the desk forms, the overlays and
   the entrances. The sign-in box lives in the account module
   (assets/hub-account.js) since plan 110, 15 December 2026, which also
   retired the Global Portal page and with it the globe, its film and the
   door. Anything that belongs to one page lives in that page's own module
   and is started from the boot at the bottom.
   2026-09-07: the three forked copies (hub, printhub, millhub) were collapsed
   into this one, and the placeholder capacity map moved out to the find
   page's own module ahead of the find rebuild.                            */

function escapeHtml(s){ return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }

/* live capture + accounts share one API host (Task 7). The forms fail safe
   (error message + button re-enabled) if it is unreachable. */
const API_BASE = /^(localhost|127\.0\.0\.1)$/.test(location.hostname)
  ? 'http://localhost:8787' : 'https://api.nexpoint.co.uk';
const CAPTURE_REQUESTS_URL = API_BASE + '/requests';

/* One page, one hub. The page declares it on <body data-hub>, so nothing has
   to read the hostname twice or guess from a path. HUB_CONFIG is the only
   place a hub's own words live: the fork these three files used to be was
   three copies of one module differing in a label and an empty state. */
const HUB = document.body.dataset.hub || '';
const HUB_CONFIG = {
  print: {
    label: '3D Print Hub',
    deskRef: '3D PRINT HUB',
    machineNoun: 'printer',
    siteNoun: 'site',
    emptyState: {
      heading: 'Print nodes are joining the network now.',
      body: 'No node is certified in {region} yet. Every node is verified first-hand before it appears here. Tell the desk what you need and you will be matched the moment capacity comes online.',
      cta: 'Tell the desk what you need',
    },
  },
  mill: {
    label: 'Mill Hub',
    deskRef: 'MILL HUB',
    machineNoun: 'milling cell',
    siteNoun: 'cell',
    emptyState: {
      heading: 'Milling cells are joining the network now.',
      body: 'No cell is certified in {region} yet. Every cell is verified first-hand before it appears here. Tell the desk what you need and you will be matched the moment capacity comes online.',
      cta: 'Tell the desk what you need',
    },
  },
};
function hubConfig(){ return HUB_CONFIG[HUB] || null; }

function hubOfPage(){
  if (HUB) return HUB;
  const h = location.hostname;
  if (h.startsWith('printhub')) return 'print';
  if (h.startsWith('millhub')) return 'mill';
  if (h.startsWith('opportunities')) return 'opportunities';
  /* local preview / pre-cutover paths: */
  if (location.pathname.includes('print')) return 'print';
  if (location.pathname.includes('mill')) return 'mill';
  return 'print';
}

function serializeForm(form){
  const out = {};
  form.querySelectorAll('input, textarea, select').forEach(el => {
    if (!el.id || el.type === 'submit') return;
    out[el.id] = el.value.trim();
  });
  return out;
}

/* The trap field (code review, 4 October 2026). The worker drops a request
   whose company_url is filled and answers ok. The desk form and the
   Education sign-up used to post a hard-coded empty string, so there was
   nothing for a bot to fill. Off-screen, out of the tab order and hidden
   from assistive technology; it has no id, so serializeForm leaves it be.
   Its name says nothing a browser's autofill reads as a website, company or
   organisation field, and its autocomplete token, one-time-code, is one
   browsers honour and never fill from a saved address (29 October 2026:
   Chrome filled the old company_url field from a saved address and the
   worker dropped a real request). The value is posted as company_url. */
const TRAP_FIELD = '<input type="text" name="np_check" value="" tabindex="-1" autocomplete="one-time-code" aria-hidden="true" style="position:absolute;left:-9999px">';
function trapValue(form){
  const t = form.querySelector('[name="np_check"]');
  return t ? t.value : '';
}

/* ═══════════ a limit on every wait ═══════════
   Audit of 11 November 2026, finding 10a-03. Only the account module's
   /auth/me had a time limit; every other call waited for as long as the
   browser would, so a connection that stalled, or a worker that took a
   request and never answered, left "Loading your account…", "One moment…"
   or an undrawn form on screen for minutes with no way on. A dropped
   connection was handled; a hung one was not.
   npLimit(ms) hands back a signal for fetch, done() to call once the answer
   has been read to its end, and fired() to say whether the limit is what
   ended it. The same shape as the account module's own (an AbortController
   and a plain timer, which every browser with fetch has and the walk's
   clock can drive). Twenty seconds: long enough for the slowest thing a
   page sends (a search that places a town, a listing with its sites), short
   enough that nobody sits in front of a dead page. */
const NP_REQUEST_TIMEOUT_MS = 20000;
function npLimit(ms){
  if (!ms || typeof AbortController !== 'function') return { signal: undefined, done(){}, fired(){ return false; } };
  const ctl = new AbortController();
  let fired = false;
  const timer = setTimeout(() => { fired = true; ctl.abort(); }, ms);
  return { signal: ctl.signal, done(){ clearTimeout(timer); }, fired(){ return fired; } };
}

async function sendRequest(body, onOk, onFail){
  const limit = npLimit(NP_REQUEST_TIMEOUT_MS);
  try {
    const r = await fetch(CAPTURE_REQUESTS_URL, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      credentials: 'include', body: JSON.stringify(body), signal: limit.signal,
    });
    const data = await r.json().catch(() => ({}));
    if (r.ok && data.ok && !limit.fired()) onOk(); else onFail();
  } catch { onFail(); }
  finally { limit.done(); }
}

function formSendingState(form){
  const btn = form.querySelector('button[type="submit"]');
  const orig = btn ? btn.textContent : '';
  if (btn){ btn.disabled = true; btn.textContent = 'Sending your request'; }
  return { btn, orig };
}

function formFailState(form, { btn, orig }){
  if (btn){ btn.disabled = false; btn.textContent = orig; }
  let err = form.querySelector('.form-error');
  if (!err){
    err = document.createElement('p');
    err.className = 'form-error';
    err.style.cssText = 'color:#E5484D;font-size:13px;margin-top:10px';
    form.appendChild(err);
  }
  err.textContent = 'That did not go through. Please try again, or email hello@nexpoint.co.uk.';
}

/* ═══════════ location, remembered ═══════════
   Chris, on being asked for his country a second time: "You've led me to an
   action… but you asked me to type my bloody country in again."             */
const LOC_KEY = 'np_loc';
function saveLoc(region, country, town){
  try { sessionStorage.setItem(LOC_KEY, JSON.stringify({ region, country, town })); } catch(e){}
}
function loadLoc(){
  try { const v = JSON.parse(sessionStorage.getItem(LOC_KEY)); return (v && v.region) ? v : null; } catch(e){ return null; }
}
function locLabel(l){
  if (!l) return '';
  return [l.town, l.country || l.region].filter(Boolean).join(', ');
}

/* ═══════════ the shared fetch ═══════════
   Every page module talks to the worker through this: cookies travel, the
   body comes back parsed, and a dropped connection is an error value rather
   than an exception nobody caught. An acting route refuses an unconfirmed
   account with 403 {error:"email_unconfirmed"}; that is handed straight back
   so the caller can put the confirm card up instead of a generic failure.
   An error body also carries http_status, because "this route is not
   deployed yet" (404) and "this route refused me" read the same otherwise,
   and a page that falls back on 404 has to be able to tell them apart.
   A request that has had no whole answer after NP_REQUEST_TIMEOUT_MS is
   given up and comes back as the same error value a dropped connection
   does, with timed_out beside it, so every caller's own words for "that
   did not send" or "that did not load" are what the visitor reads. A
   caller may pass timeoutMs of its own; 0 switches the limit off. */
/* Several locations on one account (plan 111): while the owner works on one
   of the account's other locations, every call names it in this header and
   the worker answers as that location. Which one is locations.js's say
   (NPLocations.headerId: an id from the worker's own list, never home); a
   page without that module sends no header, as before. A caller may name
   the location itself with npLocation (an id, or '' for home), which is how
   the list and the declaration page's per-tab reads ask. A refusal of the
   header sends the page home (NPLocations.forget). */
const LOCATION_HEADER = 'X-NexPoint-Location';
function npLocationOf(o){
  let id;
  if (Object.prototype.hasOwnProperty.call(o, 'npLocation')) { id = o.npLocation || ''; delete o.npLocation; }
  else id = (window.NPLocations && typeof NPLocations.headerId === 'function') ? NPLocations.headerId() : '';
  if (id) o.headers = Object.assign({}, o.headers || {}, { [LOCATION_HEADER]: id });
  return id;
}
async function npApi(path, opts){
  const o = Object.assign({ credentials: 'include' }, opts || {});
  const asLocation = npLocationOf(o);
  const limit = npLimit(o.timeoutMs === undefined ? NP_REQUEST_TIMEOUT_MS : o.timeoutMs);
  delete o.timeoutMs;
  if (limit.signal && !o.signal) o.signal = limit.signal;
  let r, d;
  try {
    r = await fetch(API_BASE + path, o);
    d = await r.json().catch(() => ({}));
  } catch (e) {
    return limit.fired() ? { error: 'network', timed_out: true } : { error: 'network' };
  } finally { limit.done(); }
  /* The limit can end the read of the body as well as the wait for it; a
     body cut short must not pass for an empty answer. */
  if (limit.fired()) return { error: 'network', timed_out: true };
  if (r.ok) return d;
  /* A 401 on a page that believes it is signed in: the session lapsed
     mid-visit. Tell the account module, so the next requireConfirmed() opens
     the sign-in box over the page instead of retrying into the same refusal
     (one-door register, Q5). */
  if (r.status === 401 && window.NPAccount && NPAccount.user && NPAccount.sessionLapsed) NPAccount.sessionLapsed();
  if (asLocation && d && (d.error === 'location_not_yours' || d.error === 'location_invalid') &&
      window.NPLocations && NPLocations.forget && NPLocations.headerId() === asLocation) NPLocations.forget();
  return (d && d.error)
    ? Object.assign({ http_status: r.status }, d)
    : { error: 'http_' + r.status, http_status: r.status };
}

/* ═══════════ the terms reader ═══════════
   Markdown as the worker serves it, in the small subset of HTML a terms
   scroll needs: headings, bullets, paragraphs and the two inline marks.
   One copy for the three pages that render a terms layer - the find flow,
   the listing form and the provider's accept page - because three copies
   of a reader that turns text into markup is three places for one of them
   to stop escaping first. Escaped first it is: nothing a terms body
   carries can arrive as markup of its own.                              */
/* A line is joined to the one before it unless it is blank, a heading or a
   new list item (markdown's soft line break): the terms files are wrapped at
   about 95 characters, and on 6 October 2026 the live page showed each source
   line as its own paragraph. The same reader sits on the terms page. */
function markdownLite(md){
  const LEVEL = 2;
  const lines = String(md || '').replace(/\r\n/g, '\n').split('\n');
  let html = '', inList = false, para = [], item = null;
  const inline = (s) => escapeHtml(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\*(.+?)\*/g, '<em>$1</em>');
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
    /* A rule, and a line that is entirely bold (the acceptance screens' titles,
       with the reference on the next line) each stand alone. */
    if (/^-{3,}$/.test(line)) { flushPara(); html += '<hr>'; return; }
    if (/^\*\*[^*]+\*\*$/.test(line)) { flushPara(); html += '<p>' + inline(line) + '</p>'; return; }
    para.push(line);
  });
  flushPara();
  closeList();
  return html;
}

const NP = {
  api: npApi,
  markdownLite: markdownLite,
  hub: HUB,
  config: hubConfig,
  saveLoc: saveLoc,
  loadLoc: loadLoc,
};
window.NP = NP;

/* ═══════════ the countries, by region ═══════════
   The find page (find.js: regionsMap) and the offer page's listing form
   (listing-form.js: countryOptions) read this map as a global, flattened into
   their country lists. It outlived the door's globe it once sat beside
   (plan 110, code review). */
const REGIONS = {
  'North America': ['United States','Canada','Mexico'],
  'UK & Ireland': ['United Kingdom','Ireland'],
  'Europe': ['Spain','Germany','France','Netherlands','Italy','Poland'],
  'Middle East': ['Israel','United Arab Emirates','Saudi Arabia'],
  'Asia': ['Singapore','Japan','South Korea','India'],
  'Australia & New Zealand': ['Australia','New Zealand'],
  'South America': ['Brazil','Chile','Argentina','Colombia']
};

/* ═══════════ modals ═══════════ */
/* `payload` is what a page has already collected and should not make anyone
   type again: the find page's no-match route hands the desk the whole search.
   The anonymous fallback below has no structured payload of its own, so it
   is only carried on the account path. */
function openIntro(ref, heading, payload){
  if (window.NPAccount && NPAccount.user && typeof NPAccount.gate === 'function'){
    NPAccount.gate({ hub: hubOfPage(), side: ref ? 'request_intro' : 'request_capacity',
      brief_ref: ref || '', heading: heading || 'Ask us to introduce you',
      payload: payload || {} });
    return;
  }
  /* Without the account module (it failed to load): the plain desk form,
     filed as a website enquiry. Every walled page has an account here. */
  const l = loadLoc();
  const where = locLabel(l);
  const c = document.getElementById('introContent');
  c.innerHTML = `
    ${ref ? `<span class="ref">${escapeHtml(ref)}</span>` : ''}
    <h2>${escapeHtml(heading || 'Ask us to introduce you')}</h2>
    <p class="body">Two minutes, in confidence. One of us reads every request personally.</p>
    <form onsubmit="return introSubmit(event)">
      ${TRAP_FIELD}
      <div class="form-grid">
        <div class="field"><label for="iName">Your name</label><input id="iName" required placeholder="Full name"></div>
        <div class="field"><label for="iCompany">Company</label><input id="iCompany" required placeholder="Held in confidence"></div>
        <div class="field"><label for="iEmail">Email</label><input id="iEmail" type="email" required placeholder="you@company.com"></div>
        <div class="field"><label for="iMobile">Mobile (optional)</label><input id="iMobile" placeholder="+44"></div>
        <div class="field full"><label for="iWhere">Where you are</label><input id="iWhere" value="${escapeHtml(where)}" placeholder="Town, country"></div>
        <div class="field full"><label for="iNotes">What should we know?</label><textarea id="iNotes" placeholder="Volumes, systems, timing: anything that helps us weigh the fit"></textarea></div>
      </div>
      <div class="privacy"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#5a8f1d" stroke-width="2" aria-hidden="true"><path d="M12 2l8 4v6c0 5-3.5 8.5-8 10-4.5-1.5-8-5-8-10V6l8-4z"/><path d="M9 12l2 2 4-4"/></svg> Seen by NexPoint only. Never shared without your say-so. Introductions carry the network's simple terms, so both sides know where they stand.</div>
      <div class="modal-actions"><button class="btn btn-primary" type="submit">Request the introduction</button></div>
    </form>`;
  openOverlay('introOverlay');
}
function introSubmit(e){
  e.preventDefault();
  const form = e.target;
  const fields = serializeForm(form);
  const state = formSendingState(form);
  const ref = (document.querySelector('#introContent .ref') || {}).textContent || '';
  sendRequest({
    hub: hubOfPage(),
    side: ref ? 'request_intro' : 'request_capacity',
    company: fields.iCompany || '', contact_name: fields.iName || '',
    email: fields.iEmail || '', phone: fields.iMobile || '',
    location: fields.iWhere || '', brief_ref: ref,
    payload: { notes: fields.iNotes || '' }, company_url: trapValue(form),
  }, () => {
    document.getElementById('introContent').innerHTML = `
      <div class="success">
        <div class="ok"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path d="M4 12l6 6L20 6"/></svg></div>
        <h2>Received, in confidence.</h2>
        <p>The NexPoint desk reads every request personally. Expect to hear from us within two working days.</p>
        <div class="modal-actions" style="justify-content:center"><button class="btn btn-outline" onclick="closeAll()">Close</button></div>
      </div>`;
  }, () => {
    formFailState(form, state);
  });
  return false;
}
function openEducationList(){
  const c = document.getElementById('introContent');
  c.innerHTML = `
    <h2>Put me on the Education list</h2>
    <p class="body">Name and email, nothing else. We'll write when the first courses open.</p>
    <form onsubmit="return eduSubmit(event)">
      ${TRAP_FIELD}
      <div class="form-grid" style="grid-template-columns:1fr">
        <div class="field"><label for="eName">Your name</label><input id="eName" required placeholder="Full name"></div>
        <div class="field"><label for="eEmail">Email</label><input id="eEmail" type="email" required placeholder="you@company.com"></div>
      </div>
      <div class="modal-actions"><button class="btn btn-primary" type="submit">Put me on the list</button></div>
    </form>`;
  openOverlay('introOverlay');
}
function eduSubmit(e){
  e.preventDefault();
  const form = e.target, fields = serializeForm(form), state = formSendingState(form);
  sendRequest({ hub: 'education', side: 'join_list', company: '', contact_name: fields.eName || '',
    email: fields.eEmail || '', phone: '', location: '', brief_ref: '', payload: {}, company_url: trapValue(form) },
  () => {
    document.getElementById('introContent').innerHTML = `
      <div class="success">
        <div class="ok"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path d="M4 12l6 6L20 6"/></svg></div>
        <h2>You're on the list.</h2>
        <p>We'll write the moment the first courses open. Nothing else lands in your inbox.</p>
        <div class="modal-actions" style="justify-content:center"><button class="btn btn-outline" onclick="closeAll()">Close</button></div>
      </div>`;
  }, () => formFailState(form, state));
  return false;
}
/* The sign-in box is the account module's (plan 110): drawn by
   assets/hub-account.js over this page, or over its blurred shell on a
   walled page. The name stays, so every caller (the header, the pages'
   queued clicks, the page modules) keeps working. */
function openSignIn(){
  if (window.NPAccount && typeof NPAccount.openSignIn === 'function') NPAccount.openSignIn();
}
let lastFocus = null;
function openOverlay(id){
  lastFocus = document.activeElement;
  const ov = document.getElementById(id);
  ov.classList.add('open');
  document.body.style.overflow = 'hidden';
  const modal = ov.querySelector('.modal');
  if (modal){ modal.setAttribute('tabindex','-1'); modal.focus(); }
}
function closeAll(){
  document.querySelectorAll('.overlay').forEach(o => {
    /* The account box keeps its own rules (plan 110): it closes only where
       something stands behind it, never over a walled page's blurred shell. */
    if (o.id === 'npAccountOverlay') {
      if (!document.body.hasAttribute('data-np-walled') && window.NPAccount && NPAccount.closeBox) NPAccount.closeBox();
      return;
    }
    o.classList.remove('open');
  });
  document.body.style.overflow = '';
  if (lastFocus && lastFocus.focus){ lastFocus.focus(); lastFocus = null; }
}
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeAll(); });

/* ═══════════ the clicks that arrived before this file did ═══════════
   The subdomain pages render their header CTAs immediately but load this
   module from the apex, over a sequential chain of cross-origin requests:
   two round trips on the doors, five on find and offer. A click in that gap
   used to throw a ReferenceError and do nothing, so each of those pages
   defines a stub in its inline head script that records the call instead.
   The declarations above have already replaced those stubs by the time any
   of this runs, so the queue is drained once and never refilled.
   It is drained after the account has settled, because what openIntro puts
   up depends on whether anyone is signed in, and the click that queued it
   happened before /auth/me could possibly have answered. */
(function replayQueuedCalls(){
  const queue = window.NP_QUEUE;
  if (!Array.isArray(queue)) return;
  window.NP_QUEUE = null;
  /* Object.create(null) plus an explicit own-property check: `call.name` is a
     string off a stub's own recording, so nothing stops it being "constructor"
     or "__proto__" - a plain object literal would hand one of those back a
     function or Object.prototype rather than undefined. */
  const fns = Object.create(null);
  fns.openSignIn = openSignIn; fns.openIntro = openIntro;
  fns.openEducationList = openEducationList; fns.closeAll = closeAll;
  const run = () => queue.forEach(call => {
    const name = call && call.name;
    const fn = (name && Object.prototype.hasOwnProperty.call(fns, name)) ? fns[name] : null;
    if (typeof fn === 'function') fn.apply(null, call.args || []);
  });
  if (window.NPAccount && NPAccount.ready && NPAccount.ready.then) NPAccount.ready.then(run, run);
  else run();
})();

/* Flip every .enter inside a container on the same frame. Shared, so the scroll observer
   and any page sequence can each fire a group at the moment they choose, and so firing
   twice is harmless. */
function fireEnterGroup(el){
  if (!el || el.dataset.entered) return;
  el.dataset.entered = '1';
  if (el.classList.contains('enter')) el.classList.add('is-in');
  el.querySelectorAll('.enter').forEach(n => n.classList.add('is-in'));
}

/* ═══════════ entrances (ported verbatim from the live site) ═══════════ */
(function initEntrances(){
  const root = document.documentElement;
  const reduce = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)').matches : false;
  if (!reduce && 'IntersectionObserver' in window) {
    root.classList.add('js-motion');
    const io = new IntersectionObserver((entries, obs) => {
      entries.forEach(en => {
        if (en.isIntersecting) { en.target.classList.add('is-in'); obs.unobserve(en.target); }
      });
    }, { rootMargin: '0px 0px -12% 0px', threshold: 0.15 });

    /* A grid fires as one unit. Observing each card separately meant the top row of a 2x2
       crossed the threshold long before the bottom row, and each card then added its own
       --d on top, so two ragged waves instead of one sequence. Grouped, every card flips on
       the same frame and --d alone spaces them, so the stagger is the same every time.
       threshold 0 with a bottom margin keys off the container's top edge, which stays
       predictable however tall the group is. */
    document.querySelectorAll('[data-enter-group]').forEach(group => {
      new IntersectionObserver((entries, obs) => {
        entries.forEach(en => {
          if (!en.isIntersecting) return;
          obs.unobserve(en.target);
          fireEnterGroup(en.target);
        });
      }, { rootMargin: '0px 0px -60% 0px', threshold: 0 }).observe(group);
    });

    /* everything outside a group keeps the per-element behaviour */
    document.querySelectorAll('.enter').forEach(el => {
      if (el.closest('[data-enter-group]')) return;
      io.observe(el);
    });
  }
})();

/* ═══════════ boot ═══════════
   The loader in each page fires np:modules once its whole chain has loaded and
   the document is ready, so a page module is always started after both it and
   the DOM exist. A page with no module of its own simply never fires it.
   A walled page starts its modules only once someone is signed in (plan 110):
   a stranger sees the page's empty shell blurred behind the account box, and
   nothing on it asks the worker for anything. Signing in there starts them
   where the page stands, and they load the page's data in place. */
function bootPageModules(){
  if (window.NPFind) NPFind.init();
  if (window.NPListing) NPListing.init();
  if (window.NPDashboard) NPDashboard.init();
  if (window.NPPeople && NPPeople.boot) NPPeople.boot();
}
function bootWhenSignedIn(){
  if (!document.body.hasAttribute('data-np-wall')) { bootPageModules(); return; }
  /* The account module may not be here yet: its first load failed and the
     wall's timer asks for it again. Its answer arrives as npaccount:change
     either way, so the page waits for that rather than giving up (code
     review, plan 110). */
  let booted = false;
  const go = () => {
    if (booted || !window.NPAccount || !NPAccount.user) return;
    booted = true;
    document.removeEventListener('npaccount:change', go);
    bootPageModules();
  };
  document.addEventListener('npaccount:change', go);
  if (window.NPAccount && NPAccount.ready) NPAccount.ready.then(go, go);
}
document.addEventListener('np:modules', bootWhenSignedIn, { once: true });

/* The hero handoff that lived here (progress from scrollY into custom properties the
   old .hero-stage rules read) was retired on 14 October 2026: the door's stage swap is
   inline with hub/index.html, and nothing else on the site used it. */
