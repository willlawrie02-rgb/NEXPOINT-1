/* NexPoint Global Portal - the shared portal module.
   One copy, served from the apex at /hub/assets/portal.js. Every hub page
   loads this file, the subdomains by absolute URL, so printhub and millhub
   run exactly the code the Global Portal runs. It carries only what every page
   needs: which hub the page belongs to, the desk forms, the sign-in modal,
   the overlays, the globe and the entrances. Anything that belongs to one
   page lives in that page's own module and is started from the boot at the
   bottom.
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
async function npApi(path, opts){
  const o = Object.assign({ credentials: 'include' }, opts || {});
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

/* ═══════════ the network ═══════════ */
const REGIONS = {
  'North America': ['United States','Canada','Mexico'],
  'UK & Ireland': ['United Kingdom','Ireland'],
  'Europe': ['Spain','Germany','France','Netherlands','Italy','Poland'],
  'Middle East': ['Israel','United Arab Emirates','Saudi Arabia'],
  'Asia': ['Singapore','Japan','South Korea','India'],
  'Australia & New Zealand': ['Australia','New Zealand'],
  'South America': ['Brazil','Chile','Argentina','Colombia']
};

/* Land mask rasterised from Natural Earth 110m land polygons at 1.2 degrees, over the map's
   own latitude window (84N to 58S, so no Antarctic smear along the bottom). Each row is a
   list of inclusive column runs. The previous mask was 24x60, which turned every coastline
   into a stair-step; this is the same structure at roughly 25 times the resolution. */
const LAND_STEP = 1.2, LAND_COLS = 300, LAND_ROWS = 118, LAND_LAT_TOP = 84;
const LAND = [
  [[117,127]],
  [[77,97],[107,108],[111,122]],
  [[71,73],[75,93],[96,137],[228,230]],
  [[70,76],[78,90],[95,134],[160,160],[163,164],[167,171],[227,232]],
  [[56,58],[63,65],[68,69],[72,75],[77,86],[90,133],[160,165],[234,237]],
  [[50,52],[77,83],[94,133],[162,164],[236,237]],
  [[48,50],[53,55],[58,59],[65,68],[72,73],[92,132],[201,206],[232,243]],
  [[56,60],[66,67],[69,71],[73,82],[101,132],[196,200],[222,243],[265,269],[272,274]],
  [[47,52],[66,66],[70,73],[103,132],[195,197],[218,243],[268,268]],
  [[46,50],[52,56],[58,58],[60,61],[65,68],[70,71],[75,77],[79,82],[85,85],[104,130],[194,195],[208,210],[212,212],[217,256],[266,269]],
  [[0,0],[47,49],[51,62],[67,67],[70,71],[75,87],[89,89],[105,131],[193,196],[206,209],[211,212],[214,257],[260,263],[265,275]],
  [[15,26],[43,43],[54,64],[70,73],[78,92],[104,128],[168,174],[206,210],[212,282]],
  [[13,34],[36,51],[55,59],[63,64],[69,69],[71,75],[79,81],[86,93],[107,127],[164,180],[201,204],[207,210],[212,290],[292,299]],
  [[0,2],[13,54],[58,58],[60,64],[68,75],[78,81],[86,86],[89,95],[105,122],[162,183],[187,188],[191,210],[213,299]],
  [[0,3],[5,6],[15,80],[89,97],[105,120],[161,177],[179,183],[187,209],[211,299]],
  [[3,5],[10,78],[88,93],[96,96],[106,116],[131,137],[160,167],[171,178],[183,299]],
  [[16,75],[78,81],[89,95],[107,115],[131,136],[158,166],[169,179],[181,297]],
  [[13,73],[91,93],[95,95],[108,114],[156,164],[168,298]],
  [[12,71],[83,83],[85,89],[109,114],[154,163],[168,285],[287,295]],
  [[12,22],[24,25],[28,70],[85,91],[112,113],[154,164],[168,279],[283,283],[285,292]],
  [[15,21],[24,24],[34,70],[85,91],[95,96],[154,164],[170,273],[276,278],[284,285]],
  [[19,21],[37,72],[85,97],[145,146],[159,163],[170,266],[282,284]],
  [[18,19],[21,21],[39,74],[86,98],[145,147],[157,158],[160,163],[168,265],[280,285]],
  [[15,17],[40,77],[86,99],[145,147],[157,157],[159,159],[161,161],[168,263],[280,284]],
  [[13,13],[41,80],[84,101],[143,144],[147,148],[157,157],[164,263],[280,283]],
  [[39,39],[42,81],[84,102],[142,144],[146,149],[155,266],[268,268],[280,282]],
  [[40,40],[43,81],[84,103],[142,143],[146,150],[153,268],[280,281]],
  [[44,100],[102,102],[146,150],[152,266],[268,269]],
  [[44,93],[96,96],[102,103],[150,266],[268,269]],
  [[46,46],[48,91],[93,95],[101,105],[146,266],[268,268]],
  [[46,90],[92,95],[105,105],[148,265],[268,268]],
  [[47,95],[97,97],[99,99],[149,174],[177,178],[182,264],[268,268]],
  [[47,93],[96,97],[149,159],[161,174],[178,179],[181,263],[268,268]],
  [[47,91],[95,95],[149,156],[159,160],[163,173],[183,262],[268,270]],
  [[46,90],[143,152],[157,157],[159,161],[165,172],[185,258],[267,269]],
  [[47,89],[143,151],[161,163],[166,173],[176,180],[184,257]],
  [[46,87],[143,149],[157,157],[162,163],[166,169],[173,249],[252,256],[267,267]],
  [[47,86],[142,149],[163,163],[167,168],[172,247],[254,256],[267,267]],
  [[48,85],[143,148],[160,162],[168,168],[172,248],[254,256],[266,266]],
  [[48,86],[145,145],[151,158],[168,168],[174,174],[176,178],[180,250],[255,257],[264,266]],
  [[49,86],[145,145],[149,158],[180,249],[255,257],[260,266]],
  [[51,84],[144,157],[180,249],[259,261],[263,263]],
  [[52,83],[143,159],[179,250],[258,260]],
  [[53,81],[142,162],[167,170],[179,251],[259,259]],
  [[53,53],[56,81],[142,164],[166,250]],
  [[54,54],[56,70],[74,75],[81,81],[142,189],[192,251]],
  [[55,55],[57,68],[81,82],[140,189],[193,250]],
  [[55,56],[58,68],[81,82],[139,177],[180,190],[194,249]],
  [[56,56],[59,68],[82,82],[138,178],[181,192],[198,249]],
  [[57,57],[60,68],[137,178],[181,192],[195,196],[206,248],[251,251]],
  [[58,58],[61,68],[137,179],[182,198],[207,246],[250,250]],
  [[62,68],[82,84],[136,180],[183,199],[208,224],[227,244]],
  [[19,19],[62,68],[75,77],[85,86],[136,180],[183,198],[209,209],[211,222],[227,238],[241,241]],
  [[20,20],[62,69],[75,76],[89,90],[136,180],[184,197],[211,220],[228,237],[241,241]],
  [[64,70],[73,76],[90,92],[136,180],[184,196],[211,219],[228,237],[241,241]],
  [[66,75],[136,181],[185,195],[211,218],[229,238],[250,251]],
  [[68,75],[136,182],[186,193],[211,217],[229,229],[231,239],[250,251]],
  [[73,80],[136,183],[186,191],[212,216],[231,240],[250,250]],
  [[75,79],[136,184],[186,189],[212,216],[232,240],[251,252]],
  [[77,79],[136,185],[212,216],[232,232],[235,240]],
  [[78,79],[89,89],[92,92],[137,185],[191,192],[213,216],[232,232],[236,240],[252,252],[254,254]],
  [[79,80],[87,89],[91,94],[96,98],[138,191],[213,215],[232,232],[237,238],[252,252]],
  [[80,80],[83,84],[86,98],[139,191],[214,214],[217,217],[232,232],[237,237]],
  [[82,82],[85,100],[139,191],[216,217],[233,233],[252,254]],
  [[85,101],[141,190],[217,217],[233,234],[247,247],[253,254]],
  [[85,105],[142,149],[154,190],[229,229],[234,235],[246,248]],
  [[85,106],[157,189],[230,231],[234,235],[245,247]],
  [[85,107],[158,188],[231,232],[234,235],[244,247]],
  [[84,107],[158,187],[232,234],[236,236],[241,247],[256,256]],
  [[83,107],[158,185],[233,235],[241,247],[250,253],[256,256]],
  [[83,108],[157,184],[233,235],[241,247],[260,260]],
  [[83,112],[158,183],[234,236],[242,246],[249,250],[260,261],[264,264]],
  [[83,116],[158,182],[235,237],[242,246],[249,249],[251,251],[257,257],[260,261],[263,267],[276,276]],
  [[82,117],[159,182],[235,237],[251,251],[262,270],[276,277]],
  [[82,120],[160,181],[237,237],[249,249],[252,252],[265,271],[276,276]],
  [[83,120],[160,182],[238,239],[242,242],[265,272],[279,279]],
  [[84,120],[161,182],[241,244],[265,269],[271,272],[282,282]],
  [[84,120],[161,182],[247,247],[254,254],[267,268],[272,273]],
  [[85,119],[161,182],[250,250],[253,253],[274,274]],
  [[85,118],[161,183],[260,260],[268,268]],
  [[86,117],[161,183],[259,263],[268,268]],
  [[86,117],[160,183],[190,191],[258,262],[268,269]],
  [[87,117],[160,183],[189,191],[254,262],[268,270]],
  [[89,117],[160,182],[187,190],[254,264],[268,270],[289,289]],
  [[90,116],[160,181],[187,190],[252,265],[267,271]],
  [[91,116],[160,179],[187,190],[251,271]],
  [[92,116],[161,178],[187,190],[250,272]],
  [[92,115],[161,178],[187,189],[247,273],[287,287]],
  [[91,114],[162,179],[186,189],[245,274]],
  [[91,112],[162,179],[186,189],[245,275]],
  [[91,110],[162,178],[187,188],[245,276]],
  [[91,109],[162,176],[245,277]],
  [[91,109],[163,176],[245,277]],
  [[91,108],[163,176],[245,277]],
  [[90,108],[164,175],[246,277]],
  [[90,107],[165,174],[246,277]],
  [[90,106],[165,173],[246,256],[260,276]],
  [[90,105],[165,172],[246,253],[262,275]],
  [[90,100],[102,104],[166,167],[246,249],[263,263],[265,275]],
  [[90,101],[265,274],[294,294]],
  [[89,102],[266,274],[295,295]],
  [[89,101],[267,273],[296,296],[298,298]],
  [[89,97],[295,297]],
  [[89,97],[296,296]],
  [[88,95],[271,273],[293,294]],
  [[88,96],[271,272],[293,294]],
  [[89,95],[291,293]],
  [[88,94],[289,292]],
  [[87,93],[289,291]],
  [[88,94]],
  [[87,93]],
  [[87,93]],
  [[87,91]],
  [[88,92],[99,100]],
  [[88,92]],
  [[90,94]],
  [],
  []
];
function isLand(lat, lon){
  const row = Math.floor((LAND_LAT_TOP - lat) / LAND_STEP);
  const col = Math.floor((lon + 180) / LAND_STEP);
  if (row < 0 || row >= LAND_ROWS || col < 0 || col >= LAND_COLS) return false;
  const segs = LAND[row];
  for (let i = 0; i < segs.length; i++) if (col >= segs[i][0] && col <= segs[i][1]) return true;
  return false;
}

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
  /* A stranger on the door (one-door register, Q8): the plain desk form,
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
        <div class="modal-actions" style="justify-content:center"><button class="btn btn-outline" onclick="closeAll()">Back to the Global Portal</button></div>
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
        <div class="modal-actions" style="justify-content:center"><button class="btn btn-outline" onclick="closeAll()">Back to the Global Portal</button></div>
      </div>`;
  }, () => formFailState(form, state));
  return false;
}
/* The Opportunities Board's Coming soon card (Will, 1 December 2026): its
   button, as Education's is its list. Name, company, email and what they would
   post or look for, sent as a desk request (the board, no opportunity
   reference), so it opens a conversation on the Desk that Will or Chris can
   answer. The home page has its own copy of this form (index.html). */
function openBoardInterest(){
  const c = document.getElementById('introContent');
  c.innerHTML = `
    <h2>Register your interest in the Opportunities Board</h2>
    <p class="body">Tell us who you are and what you would post or look for. We'll be in touch, and we'll write when the board opens.</p>
    <form onsubmit="return boardInterestSubmit(event)">
      ${TRAP_FIELD}
      <div class="form-grid">
        <div class="field"><label for="bName">Your name</label><input id="bName" required placeholder="Full name"></div>
        <div class="field"><label for="bCompany">Company</label><input id="bCompany" required placeholder="Held in confidence"></div>
        <div class="field full"><label for="bEmail">Email</label><input id="bEmail" type="email" required placeholder="you@company.com"></div>
        <div class="field full"><label for="bNotes">What would you post, or look for? (optional)</label><textarea id="bNotes" placeholder="A product, a material, a technology, a partner or a market"></textarea></div>
      </div>
      <div class="modal-actions"><button class="btn btn-primary" type="submit">Register your interest</button></div>
    </form>`;
  openOverlay('introOverlay');
}
function boardInterestSubmit(e){
  e.preventDefault();
  const form = e.target, fields = serializeForm(form), state = formSendingState(form);
  sendRequest({ hub: 'opportunities', side: 'request_intro', company: fields.bCompany || '', contact_name: fields.bName || '',
    email: fields.bEmail || '', phone: '', location: '', brief_ref: '',
    payload: { source: 'Opportunities Board interest', notes: fields.bNotes || '' }, company_url: trapValue(form) },
  () => {
    document.getElementById('introContent').innerHTML = `
      <div class="success">
        <div class="ok"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path d="M4 12l6 6L20 6"/></svg></div>
        <h2>Thank you, we have it.</h2>
        <p>We'll be in touch within two working days, and we'll write the moment the board opens.</p>
        <div class="modal-actions" style="justify-content:center"><button class="btn btn-outline" onclick="closeAll()">Back to the Global Portal</button></div>
      </div>`;
  }, () => formFailState(form, state));
  return false;
}
/* The sign-in form's own nodes, kept while a card stands in their place
   (plan 104). Moved, not rebuilt from text: the show-password eye is wired
   to the real password box (assets/hub-account.js). */
let signFormNodes = null;
function signShowCard(html){
  const box = document.getElementById('signContent');
  if (!box) return;
  if (!signFormNodes){
    signFormNodes = document.createDocumentFragment();
    while (box.firstChild) signFormNodes.appendChild(box.firstChild);
  }
  box.innerHTML = html;
}
function openSignIn(){
  const box = document.getElementById('signContent');
  if (box && signFormNodes){
    box.textContent = '';
    box.appendChild(signFormNodes);
    signFormNodes = null;
    const pass = document.getElementById('sPass');
    if (pass) pass.value = '';
    const err = box.querySelector('.np-sign-error');
    if (err){ err.textContent = ''; err.style.display = 'none'; }
    signResendOffer('');
    const submit = box.querySelector('button[type=submit]');
    if (submit) submit.disabled = false;
  }
  openOverlay('signOverlay');
}
/* One login at a time (audit plan 008): the modal is a real form now, so
   Enter and a double click both arrive here, and the second must not fire a
   second login while the first is in flight. */
let signInFlight = false;
async function signSubmit(){
  if (signInFlight) return;
  const email = (document.getElementById('sEmail') || {}).value || '';
  const pass = (document.getElementById('sPass') || {}).value || '';
  const err = document.querySelector('#signContent .np-sign-error');
  if (!window.NPAccount){ if (err){ err.style.display = 'block'; err.textContent = 'Accounts are briefly unavailable. Email hello@nexpoint.co.uk and we will help directly.'; } return; }
  const submit = document.querySelector('#signContent button[type=submit]');
  signInFlight = true;
  if (submit) submit.disabled = true;
  let d;
  try {
    d = await NPAccount.signIn(email.trim(), pass);
  } finally {
    signInFlight = false;
    if (submit && submit.isConnected) submit.disabled = false;
  }
  if (d.ok){
    /* Back to the page the door was reached from (Q4), or on with the
       action a lapsed session interrupted (Q5), or the plain welcome. */
    const back = NPAccount.doorReturn && NPAccount.doorReturn();
    if (back){ location.href = back; return; }
    if (NPAccount.afterSignIn){ const go = NPAccount.afterSignIn; NPAccount.afterSignIn = null; closeAll(); go(); return; }
    signShowCard(`
      <div class="success">
        <div class="ok"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path d="M4 12l6 6L20 6"/></svg></div>
        <h2>Welcome back, ${escapeHtml((NPAccount.user && (NPAccount.user.name || NPAccount.user.email)) || '')}.</h2>
        <p>You're signed in across every hub. Requests you make now arrive with your profile attached.</p>
        <div class="modal-actions" style="justify-content:center;flex-wrap:wrap"><a class="btn btn-primary" href="https://nexpoint.co.uk/hub/account/">Go to your account</a><button class="btn btn-outline" onclick="closeAll()">Back to the Global Portal</button></div>
      </div>`);
  } else if (err){
    signResendOffer('');   /* an offer from an earlier attempt goes; this attempt speaks for itself */
    err.style.display = 'block';
    /* email_unconfirmed (audit of 11 November 2026, finding 10a-01): the
       worker says this only when the password was right and the address has
       not been confirmed. "Don't match" told a new registrant their password
       was wrong, and "Forgotten your password?" sends an unconfirmed address
       nothing. So the thing that is missing is named, and a link can be sent
       from here. The form stays: they sign in with it once they have clicked. */
    if (d.error === 'email_unconfirmed'){
      err.textContent = 'Confirm your email first. Open the link we sent when you registered, then sign in here. If it is not in your inbox, check your spam folder or send a new one.';
      signResendOffer(email.trim());
      return;
    }
    /* too_many_attempts (audit plan 010): the worker stops trying an address
       after eight wrong passwords in ten minutes. Saying "don't match" here
       would send someone with the right password round in circles, so the
       wait and the way out are both named. */
    err.textContent = d.error === 'network'
      ? 'That did not send. Check your connection and try again.'
      : d.error === 'too_many_attempts'
      ? 'Too many attempts on this address. Wait ten minutes, or use "Forgotten your password?" below.'
      : 'That email and password don\'t match an account. Check them, or create your hub account below.';
  }
}
/* The button under the sign-in box's "confirm your email first" line. The
   worker answers a resend the same way whatever the address, and sends
   nothing inside two minutes of the last one, so the line that replaces the
   button says only what is true either way: a link is on its way, not a new
   one. A send that never left this device gives the button back. Called
   with no email it only clears an earlier offer. */
function signResendOffer(email){
  const old = document.querySelector('#signContent .np-sign-resend');
  if (old) old.remove();
  const err = document.querySelector('#signContent .np-sign-error');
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
    const d = (window.NPAccount && NPAccount.resendConfirmation)
      ? await NPAccount.resendConfirmation(email) : { error: 'network' };
    note.hidden = false;
    if (d && d.error === 'network'){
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
/* "Forgotten your password?" in the sign-in modal (audit plan 006). The
   worker answers every address the same way, and so does this: the modal
   shows one message whether the address holds an account or not, so the
   modal cannot be used to ask which addresses do. */
async function resetRequest(){
  const email = ((document.getElementById('sEmail') || {}).value || '').trim();
  const err = document.querySelector('#signContent .np-sign-error');
  if (!email){
    if (err){ err.style.display = 'block'; err.textContent = 'Enter your email above first.'; }
    const input = document.getElementById('sEmail');
    if (input) input.focus();
    return;
  }
  if (window.NPAccount && NPAccount.resetRequest){
    await NPAccount.resetRequest(email);
  } else {
    const limit = npLimit(NP_REQUEST_TIMEOUT_MS);
    try {
      await fetch(API_BASE + '/auth/reset-request', { method: 'POST', credentials: 'include',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }), signal: limit.signal });
    } catch (e) { /* the message below is the same for every outcome */ }
    finally { limit.done(); }
  }
  signShowCard(`
    <div class="success">
      <div class="ok"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path d="M4 12l6 6L20 6"/></svg></div>
      <h2>Check your inbox.</h2>
      <p>If that address holds an account, a link to set your password is on its way. It lasts a short while and works once.</p>
      <div class="modal-actions" style="justify-content:center"><button class="btn btn-outline" onclick="closeAll()">Close</button></div>
    </div>`);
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
  document.querySelectorAll('.overlay').forEach(o => o.classList.remove('open'));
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
  fns.openEducationList = openEducationList; fns.openBoardInterest = openBoardInterest; fns.closeAll = closeAll;
  const run = () => queue.forEach(call => {
    const name = call && call.name;
    const fn = (name && Object.prototype.hasOwnProperty.call(fns, name)) ? fns[name] : null;
    if (typeof fn === 'function') fn.apply(null, call.args || []);
  });
  if (window.NPAccount && NPAccount.ready && NPAccount.ready.then) NPAccount.ready.then(run, run);
  else run();
})();

/* The door (one-door register, Q4): a walled page sends a stranger here with
   ?signin=1 and its own address in ?return=. Open the box once the account
   has settled, unless it turns out they are signed in after all. A visitor
   who is signed in was sent here by mistake (a slow page, a dropped
   /auth/me), so they go straight back to the page they asked for, through
   doorReturn()'s allow-list of NexPoint addresses only (plan 052 item 1).
   Once per address per half minute: should that page keep reading them as
   signed out, the second bounce stays at the door rather than looping.
   Without session storage the way back carries np_back=1 instead, and a
   return that already has it is not followed again: the sign-in box opens.
   Answers 'sent', 'held' (the guard stopped it) or '' (nothing to do). */
function doorSendBack(){
  let back = window.NPAccount && NPAccount.user && NPAccount.doorReturn && NPAccount.doorReturn();
  if (!back) return '';
  const url = new URL(back);
  if (url.searchParams.get('np_back') === '1') return 'held';
  const KEY = 'np-door-return';
  try {
    const last = JSON.parse(sessionStorage.getItem(KEY) || 'null');
    if (last && last.to === back && Date.now() - last.at < 30000) return 'held';
    sessionStorage.setItem(KEY, JSON.stringify({ to: back, at: Date.now() }));
  } catch (e) {
    url.searchParams.set('np_back', '1');
    back = url.href;
  }
  location.replace(back);
  return 'sent';
}
/* Plan 102 (R7-04): a hub page sent a signed-out visitor here. The box says
   what happened and offers Create your hub account beside Sign in. Any other
   way in, and any signed-in visitor, keeps "Welcome back". An older copy of
   the page has none of the three elements, and nothing changes there. */
const SIGN_NEWCOMER_HUBS = {
  'printhub.nexpoint.co.uk': 'the 3D Print Hub',
  'millhub.nexpoint.co.uk': 'the Mill Hub',
  'opportunities.nexpoint.co.uk': 'the Opportunities Board',
};
function signBoxForNewcomer(){
  const title = document.getElementById('signTitle');
  const lead = document.getElementById('signLead');
  const create = document.getElementById('signCreate');
  if (!title || !lead || !create) return;
  const back = window.NPAccount && NPAccount.doorReturn && NPAccount.doorReturn();
  let hub = '';
  try { hub = back ? (SIGN_NEWCOMER_HUBS[new URL(back).hostname] || '') : ''; } catch (e) { hub = ''; }
  if (!hub) return;
  title.textContent = 'Sign in or create your hub account';
  lead.textContent = 'You need a hub account to use ' + hub + '. Sign in, or create your account in about two minutes, and you go on to the page you asked for.';
  lead.style.display = 'block';
  create.style.display = '';
}
(function openDoorSignIn(){
  if (new URLSearchParams(location.search).get('signin') !== '1') return;
  const go = () => {
    const back = doorSendBack();
    if (back === 'sent') return;
    const box = document.getElementById('signOverlay');
    const signedIn = !!(window.NPAccount && NPAccount.user);
    if (box && (back === 'held' || !signedIn)) {
      if (!signedIn) signBoxForNewcomer();
      openSignIn();
    }
  };
  if (window.NPAccount && NPAccount.ready && NPAccount.ready.then) NPAccount.ready.then(go, go);
  else go();
})();

/* ?join=1 (plan 055): the main site's "Join our network" and its header's
   Create your hub account land here with the questionnaire already open.
   A signed-in visitor sees the welcome line instead; nothing opens. */
(function openDoorJoin(){
  if (new URLSearchParams(location.search).get('join') !== '1') return;
  const go = () => {
    if (window.NPAccount && NPAccount.user) return;
    if (window.NPAccount && NPAccount.openQuestionnaire) NPAccount.openQuestionnaire({});
  };
  if (window.NPAccount && NPAccount.ready && NPAccount.ready.then) NPAccount.ready.then(go, go);
  else go();
})();

/* ═══════════ hero globe (landing only): dotted Earth with live connection arcs ═══════════ */
(function initGlobe() {
  const canvas = document.getElementById('globeCanvas');
  if (!canvas) return;
  /* On the hub door the globe is the opening of the film reveal (plan 055,
     point 6): with no reveal (reduced motion) it is not drawn at all, and
     once it has risen away its loop is stopped for good. */
  const leaving = canvas.closest('.hero-globe');
  if (leaving && !document.documentElement.classList.contains('np-reveal')) return;
  let gone = false;
  const ctx = canvas.getContext('2d');
  const reduce = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)').matches : false;

  const TILT = 0.36; /* tipped to face the north, where thirteen of the sixteen points are */
  const cosT = Math.cos(TILT), sinT = Math.sin(TILT);

  /* The globe redrawn (Will, 8 December 2026: "cleaner, professional and tidy"; he chose the navy
     look, with no blue ring round the globe). Land is neat rows of round blue dots, evenly spaced, with
     no sea dots; the sixteen points are small and still; a journey draws out from one point and then
     draws itself away into the other, and only the point it lands on gives one ring. No glows and no
     constant pulsing. Later the same day he chose two refinements: light falls from the top left (that
     side of the sphere and its land brighter, the far side darker), and each journey leaves a faint line
     behind for a few seconds, so a network builds up as the globe turns.
     The streak rule of 30 November 2026 is kept (arcFits, below). The home page and
     hub/assets/portal.js draw the same globe: keep the two copies in step. */
  const look = { row: 1.9, dotR: 0.0068, sphere: ['rgba(40,78,130,0.75)', 'rgba(5,10,20,0.35)'],
    land: [61, 142, 235], landA: [0.10, 0.95], arc: [139, 197, 63], arcA: 0.95, point: [139, 197, 63], ring: [139, 197, 63] };
  const rgba = (c, a) => 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')';
  const ARC_DUR = 2200, BURST = 2;

  function toVec(lat, lon) {
    const la = lat * Math.PI / 180, lo = lon * Math.PI / 180;
    const x0 = Math.cos(la) * Math.sin(lo);
    const y0 = Math.sin(la);
    const z0 = Math.cos(la) * Math.cos(lo);
    return { x: x0, y: y0 * cosT - z0 * sinT, z: y0 * sinT + z0 * cosT };
  }

  /* Land: rows of latitude a fixed step apart, each row's dots spaced evenly round it, so the
     dots sit in tidy lines with the same gap everywhere on the sphere. */
  const pts = [];
  for (let lat = -84 + look.row / 2; lat <= 84; lat += look.row) {
    const n = Math.max(1, Math.round(360 * Math.cos(lat * Math.PI / 180) / look.row));
    const off = (Math.round(lat / look.row) % 2) * 0.5;
    for (let k = 0; k < n; k++) {
      const lon = -180 + (k + off) * 360 / n;
      if (isLand(lat, lon)) pts.push(toVec(lat, lon));
    }
  }

  /* Sixteen points across the six regions the home page names (Will, 30 November 2026). */
  const HUBS = [
    { lat: 40, lon: -96 }, { lat: 54, lon: -2 }, { lat: 50, lon: 12 },
    { lat: 25, lon: 45 }, { lat: 28, lon: 112 }, { lat: -33.9, lon: 151.2 }, { lat: -41, lon: 173 },
    { lat: 34, lon: -118 }, { lat: 43.7, lon: -79.4 }, { lat: 40.4, lon: -3.7 }, { lat: 59.3, lon: 18 },
    { lat: 41, lon: 29 }, { lat: 19, lon: 72.9 }, { lat: 1.3, lon: 103.8 }, { lat: 35.7, lon: 139.7 },
    { lat: -32, lon: 115.9 },
  ].map(h => toVec(h.lat, h.lon));

  function slerp(a, b, t) {
    let d = a.x * b.x + a.y * b.y + a.z * b.z;
    d = Math.max(-1, Math.min(1, d));
    const om = Math.acos(d);
    if (om < 1e-4) return { x: a.x, y: a.y, z: a.z };
    const s = Math.sin(om), w1 = Math.sin((1 - t) * om) / s, w2 = Math.sin(t * om) / s;
    return { x: a.x * w1 + b.x * w2, y: a.y * w1 + b.y * w2, z: a.z * w1 + b.z * w2 };
  }

  let W = 0, H = 0, cx = 0, cy = 0, R = 0, dpr = 1;
  /* The dark sphere is the globe itself (Will, 8 December 2026: "there is still a ring around the actual
     globe"): there is no larger disc behind it, so no band of empty navy rings the land. Its soft shadow
     is drawn here, round the sphere, once for each size. */
  let base = null;
  function drawBase() {
    base = base || document.createElement('canvas');
    base.width = Math.round(W * dpr); base.height = Math.round(H * dpr);
    const b = base.getContext('2d');
    b.setTransform(dpr, 0, 0, dpr, 0, 0);
    b.clearRect(0, 0, W, H);
    b.save();
    b.shadowColor = 'rgba(14,22,38,0.30)'; b.shadowBlur = R * 0.11; b.shadowOffsetY = R * 0.05;
    b.fillStyle = '#0d1424'; b.beginPath(); b.arc(cx, cy, R, 0, Math.PI * 2); b.fill();
    b.restore();
    const g = b.createRadialGradient(cx - R * 0.35, cy - R * 0.4, R * 0.05, cx, cy, R);
    g.addColorStop(0, look.sphere[0]); g.addColorStop(1, look.sphere[1]);
    b.fillStyle = g; b.beginPath(); b.arc(cx, cy, R, 0, Math.PI * 2); b.fill();
  }

  function resize() {
    /* layout size, not the bounding rect: the stage is scaled by a transform while it leaves */
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = w; H = h;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    cx = W / 2; cy = H / 2; R = Math.min(W, H) * 0.44;
    drawBase();
  }

  const ROT_SPEED = (2 * Math.PI) / 60000;
  const ARC_MAX = 3, SPAWN_GAP = 1000, RING_DUR = 900, TRAIL_DUR = 9000, TRAIL_MAX = 7;
  const arcs = [], rings = [];
  let lastSpawn = -1e9;
  const ease = t => 1 - Math.pow(1 - t, 3);
  const easeInOut = t => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

  /* A journey is only drawn whole: both ends and every point between must face the visitor and
     stay inside the frame, at the start, half way and the end of its flight. */
  function arcFits(A, B, k, rot0) {
    const reach = (Math.min(W, H) / 2 - 8) / R;
    for (let r = 0; r <= 2; r++) {
      const rot = rot0 + ROT_SPEED * ARC_DUR * r / 2, c = Math.cos(rot), s = Math.sin(rot);
      for (let i = 0; i <= 20; i++) {
        const t = i / 20, p = slerp(A, B, t), lift = 1 + k * Math.sin(Math.PI * t);
        if (-p.x * s + p.z * c < 0.16) return false;
        const x = (p.x * c + p.z * s) * lift, y = p.y * lift;
        if (x * x + y * y > reach * reach) return false;
      }
    }
    return true;
  }
  function spawnArc(now, rot) {
    if (arcs.length >= ARC_MAX || !R) return;
    const c0 = Math.cos(rot), s0 = Math.sin(rot), front = [];
    for (let i = 0; i < HUBS.length; i++) if (-HUBS[i].x * s0 + HUBS[i].z * c0 > 0.16) front.push(i);
    if (front.length < 2) return;
    for (let tries = 0; tries < 12; tries++) {
      const i = front[(Math.random() * front.length) | 0], j = front[(Math.random() * front.length) | 0];
      if (i === j) continue;
      if (arcs.some(a => a.a === i || a.b === j || a.a === j || a.b === i)) continue;
      const A = HUBS[i], B = HUBS[j];
      const d = A.x * B.x + A.y * B.y + A.z * B.z;
      if (d > 0.97 || d < 0.15) continue;
      const want = 0.08 + 0.24 * Math.acos(d) / (Math.PI / 2);
      for (const k of [want, want * 0.7, want * 0.45]) {
        if (arcFits(A, B, k, rot)) { arcs.push({ a: i, b: j, t0: now, k: k, landed: false }); return; }
      }
    }
  }

  function project(p, lift, cosA, sinA) {
    return { x: cx + (p.x * cosA + p.z * sinA) * lift * R, y: cy - p.y * lift * R, z: -p.x * sinA + p.z * cosA };
  }

  const BUCKETS = 10;
  /* where the light comes from: the top left, a little in front */
  let LX = -0.5, LY = 0.55, LZ = 0.67;
  { const n = Math.hypot(LX, LY, LZ); LX /= n; LY /= n; LZ /= n; }
  const trails = [];
  function frame(now, rot) {
    if (!W) return;
    const cosA = Math.cos(rot), sinA = Math.sin(rot);
    ctx.clearRect(0, 0, W, H);

    /* the sphere, drawn once per size (drawBase) */
    if (base) ctx.drawImage(base, 0, 0, W, H);

    /* the land: one path per brightness step, so thousands of dots cost ten fills */
    const r0 = Math.max(0.9, look.dotR * R);
    const paths = [];
    for (let b = 0; b < BUCKETS; b++) paths.push(new Path2D());
    for (let k = 0; k < pts.length; k++) {
      const p = pts[k];
      const z = -p.x * sinA + p.z * cosA;
      if (z <= 0.02) continue;
      const sx = cx + (p.x * cosA + p.z * sinA) * R, sy = cy - p.y * R;
      /* brighter where the light falls, darker into the shade and towards the edge */
      const lit = Math.max(0, (p.x * cosA + p.z * sinA) * LX + p.y * LY + z * LZ);
      const lz = Math.max(0.05, Math.min(1, z * (0.35 + 0.81 * lit)));
      const b = Math.min(BUCKETS - 1, (Math.sqrt(lz) * BUCKETS) | 0);
      const r = r0 * (0.45 + 0.55 * z);
      paths[b].moveTo(sx + r, sy); paths[b].arc(sx, sy, r, 0, Math.PI * 2);
    }
    for (let b = 0; b < BUCKETS; b++) {
      const zz = (b + 0.5) / BUCKETS;
      ctx.fillStyle = rgba(look.land, look.landA[0] + (look.landA[1] - look.landA[0]) * zz);
      ctx.fill(paths[b]);
    }

    /* the network: each finished journey leaves a faint line that fades over nine seconds; a line is
       drawn only where it faces the visitor, fades as its ends turn towards the edge, and is kept inside
       the sphere, so an old line never shows over the page */
    ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.clip();
    for (let ti = trails.length - 1; ti >= 0; ti--) {
      const tr = trails[ti], age = (now - tr.t0) / TRAIL_DUR;
      if (age >= 1) { trails.splice(ti, 1); continue; }
      const za = project(HUBS[tr.a], 1, cosA, sinA).z, zb = project(HUBS[tr.b], 1, cosA, sinA).z;
      const facing = Math.max(0, Math.min(1, (Math.min(za, zb) - 0.05) / 0.2));
      if (!facing) continue;
      ctx.beginPath();
      let on = false;
      for (let s = 0; s <= 40; s++) {
        const t = s / 40, q = project(slerp(HUBS[tr.a], HUBS[tr.b], t), 1 + tr.k * Math.sin(Math.PI * t), cosA, sinA);
        if (q.z < 0.02) { on = false; continue; }
        if (on) ctx.lineTo(q.x, q.y); else { ctx.moveTo(q.x, q.y); on = true; }
      }
      ctx.strokeStyle = rgba(look.arc, 0.32 * (1 - age) * facing); ctx.lineWidth = 1; ctx.stroke();
    }
    ctx.restore();

    /* the journeys: the line draws out from one point, then draws itself away into the other */
    const lw = Math.max(1.25, R * 0.0055);
    for (let ai = arcs.length - 1; ai >= 0; ai--) {
      const arc = arcs[ai];
      const life = (now - arc.t0) / ARC_DUR;
      if (life >= 1) { arcs.splice(ai, 1); continue; }
      const head = easeInOut(Math.min(1, life / 0.6));
      const tail = easeInOut(Math.max(0, (life - 0.4) / 0.6));
      if (!arc.landed && head >= 0.999) {
        arc.landed = true; rings.push({ h: arc.b, t0: now });
        trails.push({ a: arc.a, b: arc.b, k: arc.k, t0: now });
        if (trails.length > TRAIL_MAX) trails.shift();
      }
      const A = HUBS[arc.a], B = HUBS[arc.b];
      const steps = 48;
      ctx.beginPath();
      let started = false, hx = 0, hy = 0;
      for (let s = 0; s <= steps; s++) {
        const t = tail + (head - tail) * s / steps;
        const q = project(slerp(A, B, t), 1 + arc.k * Math.sin(Math.PI * t), cosA, sinA);
        if (!started) { ctx.moveTo(q.x, q.y); started = true; } else ctx.lineTo(q.x, q.y);
        hx = q.x; hy = q.y;
      }
      ctx.strokeStyle = rgba(look.arc, look.arcA); ctx.lineWidth = lw; ctx.lineCap = 'round';
      ctx.stroke();
      if (head < 0.999) {
        ctx.fillStyle = rgba(look.arc, 1);
        ctx.beginPath(); ctx.arc(hx, hy, lw * 1.6, 0, Math.PI * 2); ctx.fill();
      }
    }

    /* the points: small and still; a ring only where a journey lands */
    const pr = Math.max(2, R * 0.0105);
    for (let i = rings.length - 1; i >= 0; i--) {
      const rg = rings[i], t = (now - rg.t0) / RING_DUR;
      if (t >= 1) { rings.splice(i, 1); continue; }
      const q = project(HUBS[rg.h], 1, cosA, sinA);
      if (q.z <= 0.05) continue;
      ctx.strokeStyle = rgba(look.ring, 0.7 * (1 - t)); ctx.lineWidth = 1.25;
      ctx.beginPath(); ctx.arc(q.x, q.y, pr + ease(t) * pr * 3.2, 0, Math.PI * 2); ctx.stroke();
    }
    for (let i = 0; i < HUBS.length; i++) {
      const q = project(HUBS[i], 1, cosA, sinA);
      if (q.z <= 0.05) continue;
      const a = Math.min(1, 0.25 + q.z);
      ctx.fillStyle = rgba(look.point, a);
      ctx.beginPath(); ctx.arc(q.x, q.y, pr, 0, Math.PI * 2); ctx.fill();
    }
  }

  resize();

  if (reduce) {
    /* one still frame: two journeys part-drawn, no movement */
    const still = () => {
      resize(); arcs.length = 0; rings.length = 0;
      arcs.push({ a: 1, b: 0, t0: 0, k: 0.2, landed: true });
      arcs.push({ a: 2, b: 4, t0: 0, k: 0.2, landed: true });
      frame(ARC_DUR * 0.5, 0.35);
    };
    still();
    window.addEventListener('resize', still);
    if (window.ResizeObserver) new ResizeObserver(still).observe(canvas);
    return;
  }
  /* The door's globe is up for little more than a second (1 December 2026), so it starts facing the
     Middle East, with Europe, India and Asia in view, opens with two journeys at once, and draws each
     faster than the home page does. */
  let raf = 0, running = false, rotation = 5.25, lastT = null;
  function loop(ts) {
    if (lastT == null) { lastT = ts; for (let n = 1; n < BURST; n++) spawnArc(ts, rotation); }
    rotation += ROT_SPEED * Math.min(64, ts - lastT); lastT = ts;
    if (ts - lastSpawn > SPAWN_GAP) { spawnArc(ts, rotation); lastSpawn = ts; }
    frame(ts, rotation);
    if (running) raf = requestAnimationFrame(loop);
  }
  function start() { if (running || gone) return; running = true; lastT = null; raf = requestAnimationFrame(loop); }
  function stop() { running = false; if (raf) cancelAnimationFrame(raf); raf = 0; }
  /* stopped for good once it has risen away: the leaving animation's end, not the swell-in's */
  if (leaving) leaving.addEventListener('animationend', (e) => { if (e.animationName !== 'np-globe-leave') return; gone = true; stop(); });

  window.addEventListener('resize', resize);
  if (window.ResizeObserver) new ResizeObserver(resize).observe(canvas);
  if (window.IntersectionObserver) {
    new IntersectionObserver((ents) => { ents.forEach(e => e.isIntersecting ? start() : stop()); }, { threshold: 0.05 }).observe(canvas);
  } else { start(); }
  document.addEventListener('visibilitychange', () => { document.hidden ? stop() : start(); });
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
   the DOM exist. A page with no module of its own simply never fires it. */
function bootPageModules(){
  if (window.NPFind) NPFind.init();
  if (window.NPListing) NPListing.init();
  if (window.NPDashboard) NPDashboard.init();
  if (window.NPPeople && NPPeople.boot) NPPeople.boot();
}
document.addEventListener('np:modules', bootPageModules, { once: true });

/* ═══════════ the hero film (plan 055, point 6) ═══════════
   One play button on the poster: pressed, the film plays with its sound on and
   the browser's own controls take over. It pauses when it leaves the screen,
   so the narration never carries on behind the page. */
(function initHeroFilm(){
  const film = document.getElementById('heroFilm');
  const play = document.getElementById('heroFilmPlay');
  if (!film || !play) return;
  const frame = film.closest('.hero-film');
  play.addEventListener('click', () => {
    film.controls = true;
    const p = film.play();
    if (p && p.catch) p.catch(() => {});
    film.focus();
  });
  film.addEventListener('play',  () => frame.classList.add('is-playing'));
  film.addEventListener('ended', () => { frame.classList.remove('is-playing'); film.controls = false; });
  if (window.IntersectionObserver) {
    new IntersectionObserver((ents) => {
      ents.forEach(e => { if (!e.isIntersecting && !film.paused) film.pause(); });
    }, { threshold: 0.2 }).observe(frame);
  }
  window.NPHeroFilm = { pause: () => { if (!film.paused) film.pause(); } };
})();

/* The hero handoff that lived here (progress from scrollY into custom properties the
   old .hero-stage rules read) was retired on 14 October 2026: the door's stage swap is
   inline with hub/index.html, and nothing else on the site used it. */
