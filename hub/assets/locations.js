/* NexPoint - several locations on one account (plan 111, Part 3).
   A lab can hold more than one location under one sign-in. Each location is
   its own listing, with its own pin, lead time, introductions, declaration
   and invoices. The owner of the main account works on any of them by
   choosing its tab; the page then sends X-NexPoint-Location: <org id> with
   every call, and the worker answers as that location.

   This module:
   - reads GET /locations once per page (and keeps the answer for this tab's
     session, so a page drawn again shows its tabs at once, without a slide);
   - keeps the chosen location in sessionStorage and in the address as
     ?location=<org id>, so a link in an email opens the right tab, and so a
     hub page on another subdomain (sessionStorage is per host) knows it too;
   - tells portal.js's one fetch helper (NP.api) which id to send. A chosen
     location the list does not hold is never sent: it falls back to the home
     account, and so does a refusal (location_not_yours, location_invalid);
   - draws the tabs, the Add a location step and the rename step.

   An ordinary lab sees no change: with one location and can_add false the
   module draws nothing and never sends the header. A GET /locations that
   fails, or a worker without the route (404), reads the same way.        */
(function () {
  'use strict';

  var HEADER = 'X-NexPoint-Location';
  var PICK_KEY = 'np_location';
  var CACHE_KEY = 'np_locations';
  var PARAM = 'location';
  var UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  var HELLO = 'hello@nexpoint.co.uk';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function ms(name) { return '<span class="material-symbols-outlined" aria-hidden="true">' + name + '</span>'; }
  function call(path, opts) {
    /* Every call this module makes is about the signed-in person, never about
       a chosen location, so it goes out with no header (npLocation ''). */
    var o = Object.assign({ npLocation: '' }, opts || {});
    if (window.NP && NP.api) return NP.api(path, o);
    return Promise.resolve({ error: 'network' });
  }
  function who() {
    var u = window.NPAccount && NPAccount.user;
    return u ? String(u.id || u.email || '') : '';
  }

  /* ── the choice ─────────────────────────────────────────────────── */
  function fromAddress() {
    try {
      var v = new URLSearchParams(location.search).get(PARAM);
      return v && UUID.test(v) ? v.toLowerCase() : '';
    } catch (e) { return ''; }
  }
  function fromSession() {
    try {
      var v = sessionStorage.getItem(PICK_KEY);
      return v && UUID.test(v) ? v.toLowerCase() : '';
    } catch (e) { return ''; }
  }
  function remember(id) {
    try { if (id) sessionStorage.setItem(PICK_KEY, id); else sessionStorage.removeItem(PICK_KEY); } catch (e) {}
    try {
      var u = new URL(location.href);
      if (id) u.searchParams.set(PARAM, id); else u.searchParams.delete(PARAM);
      if (u.href !== location.href) history.replaceState(history.state, '', u.href);
    } catch (e) {}
  }

  /* What the page asked for before the list arrived: the address wins over
     the session, as a link from an email names the tab it is for. */
  var wanted = fromAddress() || fromSession();
  var data = null;        /* the last answer of GET /locations, or the session's copy */
  var fresh = false;      /* data came from the worker on this page load */
  var listing = null;     /* the read in flight */

  (function readCache() {
    try {
      var c = JSON.parse(sessionStorage.getItem(CACHE_KEY) || 'null');
      if (c && c.data && Array.isArray(c.data.locations)) data = c;
    } catch (e) {}
  })();
  function cacheFor() {
    /* the session's copy is someone else's once a different person signs in */
    return data && data.who === who() ? data.data : null;
  }

  function list() {
    if (listing) return listing;
    listing = (window.NPAccount && NPAccount.ready ? NPAccount.ready : Promise.resolve()).then(function () {
      if (!window.NPAccount || !NPAccount.user) return null;
      return call('/locations');
    }).then(function (d) {
      var ok = d && !d.error && Array.isArray(d.locations);
      var got = ok ? {
        main: String(d.main || ''),
        can_add: d.can_add === true,
        free_left: Math.max(0, Number(d.free_left) || 0),
        locations: d.locations.filter(function (l) { return l && UUID.test(String(l.org_id || '')); })
          .map(function (l) { return Object.assign({}, l, { org_id: String(l.org_id).toLowerCase() }); }),
      } : null;
      data = got ? { who: who(), data: got } : null;
      fresh = true;
      try {
        if (got) sessionStorage.setItem(CACHE_KEY, JSON.stringify(data));
        else sessionStorage.removeItem(CACHE_KEY);
      } catch (e) {}
      settle();
      return got;
    });
    return listing;
  }

  /* The list as the page knows it now: the worker's answer, else this
     session's copy for the same person (so tabs draw before the answer). */
  function current() { return cacheFor(); }

  function homeId() {
    var d = current();
    if (!d || !d.locations.length) return '';
    /* the owner of a main account is at home on the main account; anyone
       else is given their own account only */
    return d.locations.length > 1 || d.can_add ? (d.main || d.locations[0].org_id) : d.locations[0].org_id;
  }
  function find(id) {
    var d = current();
    return d && id ? d.locations.filter(function (l) { return l.org_id === id; })[0] || null : null;
  }
  /* The location the page is working on: the one asked for when the list
     holds it, else home. */
  function chosenId() {
    var d = current();
    if (!d) return '';
    return wanted && find(wanted) ? wanted : homeId();
  }
  function chosen() { return find(chosenId()); }
  /* The id NP.api sends. Only ever an id the worker listed, never home, and
     only once the worker's own list has said so on this page load. */
  function headerId() {
    if (!fresh) return '';
    var id = chosenId();
    return id && id !== homeId() ? id : '';
  }
  function acting() { return !!headerId(); }

  /* Resolves once the page knows which account its calls are for: at once
     when nothing was asked for (home, no header), else when the list has
     answered. Every page module waits on this before its first read. */
  var settleFns = [];
  var settled = false;
  function settle() {
    if (settled) return;
    settled = true;
    /* an id the list does not hold is forgotten, in the session and the address */
    if (wanted && !find(wanted)) { wanted = ''; remember(''); }
    else if (wanted) remember(wanted === homeId() ? '' : wanted);
    settleFns.splice(0).forEach(function (f) { f(); });
  }
  function whenSettled() {
    if (!wanted) { list(); return Promise.resolve(); }
    if (settled) return Promise.resolve();
    return new Promise(function (res) { settleFns.push(res); list(); });
  }

  /* Choose a tab: remembered, put in the address, and every page module that
     listens reads its data again for that location. */
  function choose(id) {
    if (!find(id)) return;
    wanted = id === homeId() ? '' : id;
    remember(wanted);
    redrawTabs();
    /* A tab drawn from the session's copy can be pressed before the worker's
       list is in; the header waits for that list, so the pages do too. */
    list().then(function () {
      try { document.dispatchEvent(new CustomEvent('nplocations:change', { detail: { org_id: chosenId() } })); } catch (e) {}
    });
  }
  /* The worker refused the location (it is not this person's, or the id is
     malformed): the page goes home, and says nothing about why. */
  function forget() {
    if (!wanted) return;
    wanted = '';
    remember('');
    redrawTabs();
    try { document.dispatchEvent(new CustomEvent('nplocations:change', { detail: { org_id: homeId() } })); } catch (e) {}
  }

  /* A link to a page on another host (the offer pages on the hub
     subdomains) carries the chosen location, as the session there is not
     this one. */
  function link(url) {
    var id = headerId();
    if (!id || !url) return url;
    try {
      var u = new URL(url, location.href);
      u.searchParams.set(PARAM, id);
      return u.href;
    } catch (e) { return url; }
  }

  function isGroup() { var d = current(); return !!(d && d.locations.length > 1); }
  /* "Edser Labs · UK" for a named location; the company alone for the main
     account before it is given a name of its own, and for an ordinary lab. */
  /* the name on a tab: the label; an unnamed main account is "Main", an
     unnamed location its town (the worker leaves a missing label out) */
  function tabName(l) {
    var label = String((l && l.label) || '').trim();
    return label || (l && l.is_main ? 'Main' : (l && l.town) || 'Unnamed location');
  }
  function labelOf(l) {
    if (!l) return '';
    var label = String(l.label || '').trim();
    if (!label || (l.is_main && label === 'Main')) return '';
    return label;
  }
  function displayName(company, l) {
    var label = labelOf(l === undefined ? chosen() : l);
    var name = String(company || '').trim();
    return label ? (name ? name + ' · ' + label : label) : name;
  }

  /* ── what a tab says about its location ─────────────────────────── */
  /* One colour, one meaning, everywhere: green live, blue waiting for us,
     red unpaid or changes asked for, grey hidden or not listed. */
  function stateOf(l) {
    if (!l) return { cls: '', word: '' };
    if (l.hidden) return { cls: 'is-off', word: 'Hidden' };
    if (l.unpaid) return { cls: 'is-bad', word: 'Unpaid' };
    var st = String(l.listing_status || '');
    if (st === 'closed') return { cls: 'is-off', word: 'Closed' };
    if (st === 'hidden') return { cls: 'is-off', word: 'Hidden' };
    if (st === 'live' || st === 'live_pending_edit') return { cls: 'is-live', word: 'Live' };
    if (st === 'pending' || st === 'applied') return { cls: 'is-wait', word: 'Waiting for us' };
    if (st === 'declined') return { cls: 'is-bad', word: 'Changes needed' };
    return { cls: 'is-off', word: 'Not listed yet' };
  }

  /* ── the look ───────────────────────────────────────────────────── */
  /* Carried here rather than in portal.css: a returning visitor can hold the
     old stylesheet for hours, and these rules arrive with the code that
     draws them. Every value is the design system's own. */
  var CSS = [
    '.np-loc{margin-top:20px;min-width:0;max-width:100%}',
    '.np-loc__row > *{min-width:0;max-width:100%}',
    '.np-loc[hidden]{display:none!important}',
    '.np-loc__row{display:flex;flex-wrap:wrap;align-items:stretch;gap:10px}',
    '.np-loc__tabs{display:flex;flex-wrap:wrap;gap:8px;margin:0;padding:0;list-style:none}',
    '.np-loc__tab{display:flex;align-items:center;gap:10px;min-height:52px;padding:8px 16px 8px 12px;border-radius:8px;border:1px solid #E3E7ED;background:#FFFFFF;color:#0E1626;font:inherit;text-align:left;cursor:pointer;transition:border-color 200ms cubic-bezier(.2,.8,.2,1),background 200ms cubic-bezier(.2,.8,.2,1),color 200ms cubic-bezier(.2,.8,.2,1)}',
    '.np-loc__tab:hover{border-color:#005CC8}',
    '.np-loc__tab:focus-visible{outline:2px solid #3D8EEB;outline-offset:2px}',
    '.np-loc__tab[aria-current="true"]{border-color:#005CC8;background:rgba(0,92,200,.08);box-shadow:inset 0 -3px 0 #005CC8}',
    '.np-loc__tab > .material-symbols-outlined{font-size:22px;line-height:1;width:1em;overflow:hidden;color:#005CC8;flex-shrink:0}',
    '.np-loc__txt{display:flex;flex-direction:column;gap:3px;min-width:0}',
    '.np-loc__name{font:600 14.5px/1.2 Montserrat,system-ui,sans-serif;letter-spacing:-.005em;white-space:nowrap}',
    '.np-loc__state{display:inline-flex;align-items:center;gap:6px;font:500 12px/1.2 Inter,system-ui,sans-serif;color:rgba(44,52,68,.72);white-space:nowrap}',
    '.np-loc__dot{width:8px;height:8px;border-radius:50%;background:rgba(14,22,38,.25);flex-shrink:0}',
    '.np-loc__dot.is-live{background:#8BC53F;box-shadow:0 0 8px rgba(139,197,63,.7)}',
    '.np-loc__dot.is-wait{background:#005CC8}',
    '.np-loc__dot.is-bad{background:#E5484D}',
    '.np-loc__dot.is-off{background:rgba(14,22,38,.25)}',
    '.np-loc__add{display:inline-flex;align-items:center;gap:8px;min-height:52px;padding:8px 18px;border-radius:8px;border:1px dashed rgba(0,92,200,.45);background:transparent;color:#005CC8;font:600 14px/1.2 Inter,system-ui,sans-serif;cursor:pointer;white-space:nowrap;transition:border-color 200ms cubic-bezier(.2,.8,.2,1),background 200ms cubic-bezier(.2,.8,.2,1)}',
    '.np-loc__add:hover{border-style:solid;border-color:#005CC8;background:rgba(0,92,200,.06)}',
    '.np-loc__add:focus-visible{outline:2px solid #3D8EEB;outline-offset:2px}',
    '.np-loc__add .material-symbols-outlined{font-size:20px;line-height:1;width:1em;overflow:hidden}',
    /* on the account page's navy band: white on navy, the chosen tab a white card */
    '.np-loc--dark .np-loc__tab{border-color:rgba(255,255,255,.22);background:rgba(255,255,255,.08);color:#FFFFFF}',
    '.np-loc--dark .np-loc__tab:hover{border-color:rgba(255,255,255,.6)}',
    '.np-loc--dark .np-loc__tab > .material-symbols-outlined{color:#FFFFFF}',
    '.np-loc--dark .np-loc__state{color:rgba(255,255,255,.72)}',
    '.np-loc--dark .np-loc__dot.is-off{background:rgba(255,255,255,.35)}',
    '.np-loc--dark .np-loc__tab[aria-current="true"]{background:#FFFFFF;border-color:#FFFFFF;color:#0E1626;box-shadow:inset 0 -3px 0 #005CC8}',
    '.np-loc--dark .np-loc__tab[aria-current="true"] > .material-symbols-outlined{color:#005CC8}',
    '.np-loc--dark .np-loc__tab[aria-current="true"] .np-loc__state{color:rgba(44,52,68,.72)}',
    '.np-loc--dark .np-loc__tab[aria-current="true"] .np-loc__dot.is-off{background:rgba(14,22,38,.25)}',
    '.np-loc--dark .np-loc__add{border-color:rgba(255,255,255,.45);color:#FFFFFF}',
    '.np-loc--dark .np-loc__add:hover{border-color:#FFFFFF;background:rgba(255,255,255,.08)}',
    /* a phone: one row that scrolls sideways, the button on its own line beneath */
    '@media (max-width:640px){.np-loc__row{flex-direction:column;flex-wrap:nowrap;gap:10px}.np-loc__tabs{flex-wrap:nowrap;overflow-x:auto;-webkit-overflow-scrolling:touch;scrollbar-width:none;padding:2px 0}.np-loc__tabs::-webkit-scrollbar{display:none}.np-loc__tabs > li{flex-shrink:0}.np-loc__add{align-self:flex-start;min-height:44px}}',
    /* the add and rename steps */
    '.np-loc-step .np-loc-price{display:flex;gap:12px;align-items:flex-start;border:1px solid #E3E7ED;border-radius:8px;background:#F5F7FA;padding:14px 16px;margin:16px 0 4px;font-size:14px;line-height:1.5;color:#0E1626}',
    '.np-loc-step .np-loc-price.is-free{border-color:rgba(139,197,63,.45);background:rgba(139,197,63,.10)}',
    '.np-loc-step .np-loc-price .material-symbols-outlined{font-size:24px;line-height:1;color:#005CC8;flex-shrink:0}',
    '.np-loc-step .np-loc-price.is-free .material-symbols-outlined{color:#5a8f1d}',
    '.np-loc-step .np-loc-price b{display:block;font-weight:600}',
    '.np-loc-step .np-loc-price span{color:rgba(44,52,68,.72);font-size:13px}',
    '.np-loc-step .np-loc-err{color:#C2363B;font-size:13px;margin:10px 0 0}',
    '.np-loc-step .np-loc-err[hidden]{display:none}',
  ].join('\n');
  function addStyle() {
    if (document.getElementById('npLocStyle')) return;
    var s = document.createElement('style');
    s.id = 'npLocStyle';
    s.textContent = CSS;
    document.head.appendChild(s);
  }

  /* ── the tabs ───────────────────────────────────────────────────── */
  var mounts = [];
  /* opts: { dark, canAdd (the page's own say: a host only), state(l) to
     override what a tab says (the declaration page's "Return due"),
     onAdd() }. Draws nothing for an ordinary lab. */
  function mountTabs(box, opts) {
    if (!box) return;
    addStyle();
    var m = mounts.filter(function (x) { return x.box === box; })[0];
    if (m) m.opts = opts || {};
    else { m = { box: box, opts: opts || {} }; mounts.push(m); wireTabs(m); }
    drawTabs(m);
  }
  function redrawTabs() { mounts.forEach(drawTabs); }
  function drawTabs(m) {
    var d = current();
    var opts = m.opts;
    var many = !!(d && d.locations.length > 1);
    var canAdd = !!(d && d.can_add && opts.canAdd !== false && typeof opts.onAdd === 'function');
    if (!many && !canAdd) { m.box.hidden = true; m.box.innerHTML = ''; if (opts.onDrawn) opts.onDrawn(false); return; }
    var pick = chosenId();
    var tabs = many ? '<ul class="np-loc__tabs" aria-label="Your locations">' + d.locations.map(function (l) {
      var st = (opts.state && opts.state(l)) || stateOf(l);
      var on = l.org_id === pick;
      return '<li><button type="button" class="np-loc__tab" data-np-loc="' + esc(l.org_id) + '"' +
        (on ? ' aria-current="true"' : '') + '>' + ms('location_on') +
        '<span class="np-loc__txt"><span class="np-loc__name">' + esc(tabName(l)) + '</span>' +
        (st.word ? '<span class="np-loc__state"><span class="np-loc__dot ' + esc(st.cls || '') + '" aria-hidden="true"></span>' +
          esc(st.word) + '</span>' : '') +
        '</span></button></li>';
    }).join('') + '</ul>' : '';
    var add = canAdd ? '<button type="button" class="np-loc__add" data-np-loc-add>' + ms('add_location_alt') + 'Add a location</button>' : '';
    m.box.className = 'np-loc' + (opts.dark ? ' np-loc--dark' : '');
    m.box.innerHTML = '<div class="np-loc__row">' + tabs + add + '</div>';
    m.box.hidden = false;
    /* On a phone the tabs scroll sideways: bring the chosen one into view
       (sideways only, so the page itself never moves). */
    var row = m.box.querySelector('.np-loc__tabs'), on = row && row.querySelector('[aria-current]');
    if (row && on && row.scrollWidth > row.clientWidth) {
      var li = on.parentNode;
      row.scrollLeft = Math.max(0, li.offsetLeft - row.offsetLeft - (row.clientWidth - li.offsetWidth) / 2);
    }
    if (opts.onDrawn) opts.onDrawn(true);
  }
  function wireTabs(m) {
    m.box.addEventListener('click', function (e) {
      var t = e.target && e.target.closest ? e.target.closest('[data-np-loc],[data-np-loc-add]') : null;
      if (!t) return;
      if (t.hasAttribute('data-np-loc-add')) { if (m.opts.onAdd) m.opts.onAdd(); return; }
      var id = t.getAttribute('data-np-loc');
      if (id && id !== chosenId()) choose(id);
    });
  }

  /* ── the add and rename steps ───────────────────────────────────── */
  function overlay() {
    var ov = document.getElementById('npLocOverlay');
    if (ov) return ov;
    addStyle();
    ov = document.createElement('div');
    ov.className = 'overlay';
    ov.id = 'npLocOverlay';
    ov.innerHTML = '<div class="modal np-loc-step" role="dialog" aria-modal="true" aria-labelledby="npLocTitle" style="max-width:520px">' +
      '<button class="close" type="button" aria-label="Close">' + ms('close') + '</button>' +
      '<div id="npLocBody"></div></div>';
    ov.addEventListener('click', function (e) {
      if (e.target === ov || (e.target.closest && e.target.closest('.close'))) { if (window.closeAll) closeAll(); }
    });
    document.body.appendChild(ov);
    return ov;
  }
  function open(html, focusId) {
    var ov = overlay();
    document.getElementById('npLocBody').innerHTML = html;
    if (window.openOverlay) openOverlay('npLocOverlay');
    else ov.classList.add('open');
    var f = focusId && document.getElementById(focusId);
    if (f) f.focus();
  }
  function err(text) {
    var e = document.getElementById('npLocErr');
    if (!e) return;
    e.textContent = text;
    e.hidden = !text;
  }
  var ADD_ERRORS = {
    label_taken: 'You already have a location with that name. Choose another.',
    label_invalid: 'Give the location a short name, up to 40 characters.',
    account_hidden: 'You can add a location once your unpaid membership invoice is paid.',
    account_closed: 'This account is closed, so it cannot add a location.',
    too_many: 'An account can hold up to 20 locations. Talk to the desk if you need more.',
    not_a_host: 'You can add a location once your first listing is live.',
    owner_only: 'Only an owner of the account can add a location.',
  };
  function nameField(value) {
    return '<div class="form-grid" style="grid-template-columns:1fr;margin-top:18px"><div class="field">' +
      '<label for="npLocName">Short name</label>' +
      '<input id="npLocName" maxlength="40" autocomplete="off" placeholder="For example UK, or USA west" value="' + esc(value || '') + '">' +
      '<span class="np-hint">Shown on your tabs, and beside your company\'s name on the hubs.</span>' +
      '</div></div>';
  }

  /* opts.listingUrl(orgId): where the new location's listing form is. */
  /* numbers up to ten in words, as the site writes them */
  function countWord(n) {
    const w = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];
    return w[n] || String(n);
  }
  function openAdd(opts) {
    var d = current() || { free_left: 0 };
    var free = d.free_left > 0;
    var price = free
      ? '<div class="np-loc-price is-free">' + ms('redeem') + '<div><b>Included in your membership at no charge</b>' +
        '<span>' + (d.free_left === 1 ? 'One more location is included.' : countWord(d.free_left) + ' more locations are included.') + '</span></div></div>'
      : '<div class="np-loc-price">' + ms('payments') + '<div><b>£100 a month, or £1,000 a year</b>' +
        '<span>We check each new location before it appears on the hubs.</span></div></div>';
    open('<h2 id="npLocTitle">Add a location</h2>' +
      '<p class="body">Each location is its own listing, with its own pin, lead time, introductions and monthly declaration.</p>' +
      nameField('') + price +
      '<p class="np-loc-err" id="npLocErr" role="alert" hidden></p>' +
      '<div class="modal-actions"><button class="btn btn-primary" type="button" id="npLocGo">Add the location and fill in its listing</button></div>',
      'npLocName');
    var go = document.getElementById('npLocGo');
    var nameBox = document.getElementById('npLocName');
    var send = function () {
      var label = (nameBox.value || '').trim();
      if (!label) { err('Give the location a short name, such as UK.'); nameBox.focus(); return; }
      err('');
      go.disabled = true; go.textContent = 'Adding…';
      call('/locations', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ label: label }) })
        .then(function (r) {
          if (r && !r.error && r.org_id && UUID.test(String(r.org_id))) {
            var id = String(r.org_id).toLowerCase();
            /* read the list again, then work on the new location */
            listing = null; settled = true;
            return list().then(function () {
              wanted = id;
              remember(id);
              var next = opts && opts.listingUrl ? opts.listingUrl(id) : '';
              if (next) { location.href = next; return; }
              if (window.closeAll) closeAll();
              choose(id);
            });
          }
          go.disabled = false; go.textContent = 'Add the location and fill in its listing';
          err(ADD_ERRORS[r && r.error] || (r && r.http_status === 403
            ? 'Your account cannot add a location just now. Talk to the desk and we will sort it out.'
            : 'That did not go through. Try again, or email ' + HELLO + '.'));
        });
    };
    go.addEventListener('click', send);
    nameBox.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); send(); } });
  }

  function openRename() {
    var l = chosen();
    if (!l) return;
    open('<h2 id="npLocTitle">Rename this location</h2>' +
      '<p class="body">The new name shows on your tabs and on the hubs straight away.</p>' +
      nameField(labelOf(l)) +
      '<p class="np-loc-err" id="npLocErr" role="alert" hidden></p>' +
      '<div class="modal-actions"><button class="btn btn-primary" type="button" id="npLocGo">Save the name</button></div>',
      'npLocName');
    var go = document.getElementById('npLocGo');
    var nameBox = document.getElementById('npLocName');
    var send = function () {
      var label = (nameBox.value || '').trim();
      if (!label) { err('Give the location a short name, such as UK.'); nameBox.focus(); return; }
      err('');
      go.disabled = true; go.textContent = 'Saving…';
      call('/locations/' + encodeURIComponent(l.org_id), { method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label: label }) }).then(function (r) {
        if (r && !r.error) {
          listing = null;
          list().then(function () {
            if (window.closeAll) closeAll();
            redrawTabs();
            try { document.dispatchEvent(new CustomEvent('nplocations:change', { detail: { org_id: l.org_id, renamed: true } })); } catch (e) {}
          });
          return;
        }
        go.disabled = false; go.textContent = 'Save the name';
        err(ADD_ERRORS[r && r.error] || 'That did not go through. Try again, or email ' + HELLO + '.');
      });
    };
    go.addEventListener('click', send);
    nameBox.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); send(); } });
  }

  /* A different person signing in on this tab starts from their own home. */
  document.addEventListener('npaccount:change', function () {
    if (data && data.who && who() && data.who !== who()) {
      data = null; fresh = false; listing = null; wanted = ''; remember('');
      try { sessionStorage.removeItem(CACHE_KEY); } catch (e) {}
    }
  });

  window.NPLocations = {
    HEADER: HEADER,
    tabName: tabName,
    list: list,
    current: current,
    whenSettled: whenSettled,
    headerId: headerId,
    acting: acting,
    homeId: homeId,
    chosenId: chosenId,
    chosen: chosen,
    find: find,
    choose: choose,
    forget: forget,
    link: link,
    isGroup: isGroup,
    labelOf: labelOf,
    displayName: displayName,
    stateOf: stateOf,
    mountTabs: mountTabs,
    redrawTabs: redrawTabs,
    openAdd: openAdd,
    openRename: openRename,
  };
})();
