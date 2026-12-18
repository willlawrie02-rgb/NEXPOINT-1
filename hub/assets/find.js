/* NexPoint - the seeker's find flow (spec 2026-09-03; plan
   067; Terms 2.0, plan 078). The find page's own module. Four steps:

     1  the ask       what you need, in the network's own vocabulary
     2  the terms     the Seeker Agreement, before any name shows: accepted
                      once by the account, so a returning seeker never sees
                      this step and the numbers on screen close up
     3  the results   the three best fits by name, and a map of every ranked
                      site; pick one
     4  the request   one call that goes straight to the site picked

   The ranking is the worker's (POST /listings/search): rigid, soft or both, region
   and the volume asked for are hard filters, then a weighted score on every
   field the seeker filled in (capacity, location, lead time, and a material
   if one is named, which is scored and never filters; plan 080). The
   worker records the search, and the acceptance on a first one, ranks up to ten and names
   the best three (`named`, with `company`). Those three are shown as cards,
   each tagged "Best fit for your request"; every ranked site is a pin on
   the map (match-map.js), numbered by rank, the best three filled and the
   rest outlined. A pin beyond the three is a town and a rank only: no name,
   no Choose (what was accepted and shown is what is picked, Q4). Sites in
   one town share a numbered pin. The seeker picks one of the three, on a
   card or on the map, and the two stay in step.

   The three named cards are the only names on this page. A card carries a
   town, a country, machines, materials, services and a lead time; the
   site's address and contact details travel only inside an introduction it
   has accepted.

   One call makes the request: POST /seeker-requests {search_id,
   listing_id, client_key}. The worker files the request, writes the
   introduction and emails the site its offer; a retry carries the same
   client key, so a timeout that landed the row is answered with that row.

   Started by portal.js's np:modules boot, like every other page module.   */
(function () {
  'use strict';

  const HUB = document.body.dataset.hub === 'mill' ? 'mill' : 'print';
  const MAX_PICKS = 1;
  const SHORTLIST = 3;

  /* Local, not borrowed: this module renders before anything guarantees the
     shared portal finished loading, and every value below comes from an API. */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  const API_BASE = /^(localhost|127\.0\.0\.1)$/.test(location.hostname)
    ? 'http://localhost:8787' : 'https://api.nexpoint.co.uk';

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

  function accountUrl() {
    return (window.NPAccount && NPAccount.accountUrl) || 'https://nexpoint.co.uk/hub/account/';
  }

  /* ── the hub's own words ──────────────────────────────────────────────
     A provider is a "site" on the 3D Print Hub and a "cell" on the Mill Hub,
     which is what the rest of the Mill Hub already calls one. portal.js's
     HUB_CONFIG is the one place a hub is named; the fallback below is only
     for a page that somehow loads this module without the shared one. */
  const NOUN = { print: 'site', mill: 'cell' };
  function siteNoun() {
    const c = (window.NP && NP.config && NP.config()) || null;
    return (c && c.siteNoun) || NOUN[HUB];
  }
  function siteNounPlural() { return siteNoun() + 's'; }
  function siteNounTitle() {
    const n = siteNoun();
    return n.charAt(0).toUpperCase() + n.slice(1);
  }
  const HUB_NAME = { print: '3D Print Hub', mill: 'Mill Hub' };
  function hubName() { return HUB_NAME[HUB]; }
  function deskRef() {
    const c = (window.NP && NP.config && NP.config()) || null;
    return (c && c.deskRef) || (HUB === 'mill' ? 'MILL HUB' : '3D PRINT HUB');
  }

  /* The two boxes (plan 080): the first thing a seeker chooses, on both hubs,
     one or both (Will, 3 November 2026). Each shows the version people see
     most. The same words as labels.js, desk.py and app/jobs.js in their runtimes. */
  const DEVICES = [
    { type: 'rigid', title: 'Rigid shell', img: ['insole-rigid-three-quarter'],
      hint: 'A firm shell that supports the foot, like polypropylene or nylon. It can still flex a little.' },
    { type: 'soft', title: 'Soft insole', img: ['insole-soft-full-foot'],
      hint: 'A cushioning insole that gives under the foot, like EVA or TPU.' },
  ];

  /* ── countries ────────────────────────────────────────────────────────
     portal.js's REGIONS map flattened, exactly as the listing form reads
     it, so a seeker and a host offer the same country words. Free text is
     allowed, so a country nobody has needed yet is still typeable. */
  const FALLBACK_COUNTRIES = [
    'United Kingdom', 'Ireland', 'United States', 'Canada', 'Australia', 'New Zealand',
    'Germany', 'France', 'Netherlands', 'Spain', 'Italy', 'Poland',
  ];
  function countryOptions() {
    const map = regionsMap();
    if (!map) return FALLBACK_COUNTRIES.slice();
    const out = [];
    Object.keys(map).forEach((k) => {
      (map[k] || []).forEach((c) => { if (out.indexOf(c) === -1) out.push(c); });
    });
    return out.length ? out.sort() : FALLBACK_COUNTRIES.slice();
  }
  function regionsMap() {
    let map = null;
    try { map = REGIONS; } catch (e) { map = null; }
    return (map && typeof map === 'object') ? map : null;
  }
  /* Which region a country sits in, for the remembered location. NP.loadLoc
     only hands back a value that carries a region, so a country nobody has
     mapped yet stands in for its own. */
  function regionOf(country) {
    const map = regionsMap();
    if (!map || !country) return '';
    const keys = Object.keys(map);
    for (let i = 0; i < keys.length; i++) {
      if ((map[keys[i]] || []).indexOf(country) !== -1) return keys[i];
    }
    return '';
  }

  /* ── state ────────────────────────────────────────────────────────── */

  let vocab = null;            /* NPVocab.load(HUB) */
  const TA = {};               /* live type-ahead handles by input id */
  let spec = null;             /* the ask, as POST /listings/search takes it */
  let matches = [];            /* every ranked result the worker sent, in rank order (up to ten) */
  let shortlistIds = [];       /* the best three of them, by listing id: the cards shown */
  let named = [];              /* the ids the worker named (company on the card): the only pickable ones */
  let seekerPoint = null;      /* the seeker's own town point, for the map */
  let matchMap = null;         /* NPMatchMap handle while the results show one */
  let noMatch = false;         /* nothing met the hard filter, so this is the pool */
  let picks = [];              /* listing ids, at most MAX_PICKS, in tick order */
  let searchTerms = null;      /* {id, version, body_md} for layer=seeker, shown at the gate */
  let gateShown = false;       /* this search goes with the tick: the gate is on screen */
  let searchId = null;         /* the search the worker recorded; the pick names it */
  let searching = false;
  let sending = false;
  let step3Shell = null;       /* step 3's panel before a success card replaced it */
  let fitsInFull = null;       /* the worker's word on whether any site fits in full; null from an older worker */
  let guide = null;            /* what the guide chose and the seeker took: {types, why, design, notes}, or null */
  let guideGiven = {};         /* the answers so far in the open window, by question */
  let alertState = null;       /* the "email me" box: null, { email, until } once asked, or { error } */
  let alertBusy = false;

  const el = (id) => document.getElementById(id);
  const mount = () => el('findMount');
  const val = (id) => { const n = el(id); return n ? n.value.trim() : ''; };

  function termLabel(list, term) {
    if (window.NPVocab && NPVocab.label) return NPVocab.label(list, term);
    const hit = (list || []).find((o) => o.term === term);
    return hit ? hit.label : String(term == null ? '' : term);
  }
  function labelsFor(list, terms) {
    return (terms || []).map((t) => termLabel(list, t));
  }

  /* ══════════════ step 1: the ask ══════════════ */

  /* The chip's own data attribute is what the readers below select on. HTML
     lowercases an attribute name on parse, so it is written lowercase here
     and read lowercase there, rather than relying on that. */
  function dataAttr(group) { return 'data-' + String(group).toLowerCase(); }

  function pickChip(group, value, label, on, type) {
    return '<label class="pick' + (on ? ' is-on' : '') + '">' +
      '<input type="' + type + '"' + (type === 'radio' ? ' name="' + esc(group) + '"' : '') +
      ' id="' + esc(group) + '-' + esc(value) + '" ' + dataAttr(group) + '="' + esc(value) + '"' +
      (on ? ' checked' : '') + '>' +
      '<span>' + esc(label) + '</span></label>';
  }

  /* One click turns a box on or off; length is not asked (plan 080, P1a). alt
     is empty because the title is the box's name, and a screen reader would
     otherwise say it twice. */
  function devicePic(name) {
    return '<img src="assets/img/' + esc(name) + '.webp" alt="" width="720" height="432">';
  }
  function deviceCard(d) {
    return '<label class="device-card">' +
      '<input type="checkbox" name="fDevice" id="fDevice-' + esc(d.type) + '" value="' + esc(d.type) + '">' +
      '<span class="device-card__pic">' + d.img.map(devicePic).join('') + '</span>' +
      '<span class="device-card__t">' + esc(d.title) + '</span>' +
      '<span class="device-card__d">' + esc(d.hint) + '</span>' +
      '</label>';
  }

  /* The third box (the demo calls, December 2026): a seeker who cannot say
     which. It is not a type and not a tick box. It opens the guide, a small
     window that asks a few questions one at a time and then ticks the box or
     boxes that fit (Will, 17 December 2026: "a little window as a
     questionnaire, and then it would recommend or choose the right option
     for them", in place of the two questions that opened inside the form;
     and "a question mark in the not sure box instead of the two insoles").
     The mark is the heading face's own question mark, so no icon is added. */
  function guideCard() {
    return '<button type="button" class="device-card device-card--unsure" id="fDeviceGuide" aria-haspopup="dialog">' +
      '<span class="device-card__pic device-card__pic--ask" aria-hidden="true"><span class="guide-mark">?</span></span>' +
      '<span class="device-card__t">Not sure</span>' +
      '<span class="device-card__d">Answer a few quick questions and we work out which.</span>' +
      '</button>';
  }

  /* The guide's questions. A fixed script with buttons: nothing is typed, so
     it can only say what is written here. It says what we search for and
     why, in the seeker's own answer, and never what a patient needs: the hub
     introduces and gives no clinical advice (the copy critic's catches of
     17 December 2026 are in). The card's label is "We recommend": Will's own
     call the same day, over the critic's "We search for". The wording and
     the rule are PROPOSED, for Chris to settle (queue FO2). An answer names
     the types it settles (null: the next question decides), the reason the
     result gives, and the seeker's own sentence for the notes. What a seeker
     uses today decides the type when it can (Will, 9 December 2026: an
     answer has to lead somewhere); only somebody new to this is asked what
     the device is for. */
  const GUIDE = {
    today: {
      ask: () => 'What do you use today?',
      answers: [
        { value: 'hard', label: 'A hard device, like polypropylene or carbon', types: ['rigid'],
          why: 'You use a hard device today.',
          note: 'Today we use a hard device, like polypropylene or carbon.' },
        { value: 'soft', label: 'A soft insole, like EVA or foam', types: ['soft'],
          why: 'You use a soft insole today.',
          note: 'Today we use a soft insole, like EVA or foam.' },
        { value: 'both', label: 'Both', types: ['rigid', 'soft'],
          why: 'You use both today.',
          note: 'Today we use both hard and soft devices.' },
        { value: 'other', label: 'Nothing yet, or something else', types: null,
          note: 'Today we use something else, or this is new to us.' },
      ],
    },
    purpose: {
      ask: () => 'What should the device mainly do?',
      answers: [
        { value: 'support', label: 'Support the foot and control how it moves', types: ['rigid'],
          why: 'You want it to support the foot and control how it moves.',
          note: 'We want it mainly to support the foot and control how it moves.' },
        { value: 'cushion', label: 'Cushion the foot and take pressure off', types: ['soft'],
          why: 'You want it to cushion the foot and take pressure off.',
          note: 'We want it mainly to cushion the foot and take pressure off.' },
        { value: 'depends', label: 'Both, it depends on the case', types: ['rigid', 'soft'],
          why: 'You said it depends on the case.',
          note: 'We want both, depending on the case.' },
        { value: 'cannot_say', label: 'I cannot say yet', types: ['rigid', 'soft'],
          why: () => 'You cannot say yet, so we search for both. You can ask the ' + siteNoun() + ' you pick.',
          note: 'We cannot say yet which we need.' },
      ],
    },
    file: {
      ask: () => 'Do you have a file ready to ' + makeVerb() + '?',
      answers: [
        { value: 'have_file', label: 'Yes, I have a file', note: () => 'We have a file ready to ' + makeVerb() + '.' },
        { value: 'need_design', label: 'No, I need design help', note: 'We need design help.' },
        { value: 'not_yet', label: 'Not yet', note: null },
      ],
    },
  };
  const GUIDE_NOTE = 'We were not sure whether we needed a rigid shell or a soft insole.';
  /* The questions a set of answers leads to, in order: the second is asked
     only when the first settles nothing. */
  function guideSteps(given) {
    const first = guideAnswer('today', given.today);
    return ['today'].concat(first && first.types === null ? ['purpose'] : [], ['file']);
  }
  function guideAnswer(step, value) {
    return (GUIDE[step].answers.find((a) => a.value === value)) || null;
  }
  /* What the answers come to, once every question they lead to is answered:
     the types, the reason, the notes and whether design help was asked for. */
  function guideResult(given) {
    const steps = guideSteps(given);
    if (steps.some((k) => !guideAnswer(k, given[k]))) return null;
    const picked = steps.map((k) => guideAnswer(k, given[k]));
    const decides = picked.filter((a) => Array.isArray(a.types)).pop();
    if (!decides) return null;
    return {
      types: decides.types.slice(),
      why: typeof decides.why === 'function' ? decides.why() : decides.why,
      design: given.file === 'need_design',
      notes: [GUIDE_NOTE].concat(picked.map((a) => (typeof a.note === 'function' ? a.note() : a.note)).filter(Boolean)),
    };
  }
  function typesTitle(types) {
    return types.length > 1 ? 'Rigid shell and soft insole'
      : ((DEVICES.find((d) => d.type === types[0]) || {}).title || '');
  }

  /* The hub's own verb for the file question: a file is printed on one hub
     and milled on the other. */
  function makeVerb() { return HUB === 'mill' ? 'mill' : 'print'; }

  /* How often a recurring order arrives (the demo calls, December 2026): the
     words go to the desk and the site inside the notes, as the seeker's own. */
  const BATCH_EVERY = [
    ['daily', 'Every day', 'every day'],
    ['weekly', 'Every week', 'every week'],
    ['fortnightly', 'Every two weeks', 'every two weeks'],
    ['monthly', 'Every month', 'every month'],
  ];

  /* The seeker's town and country: what the account already knows first,
     then whatever the last hub page carried over, so nobody types their
     country twice on the same visit. */
  function prefilledPlace() {
    const u = (window.NPAccount && NPAccount.user) || {};
    const loc = (window.NP && NP.loadLoc && NP.loadLoc()) || null;
    return {
      town: u.town || (loc && loc.town) || '',
      country: u.country || (loc && (loc.country || loc.region)) || '',
    };
  }

  function renderForm() {
    const box = mount();
    if (!box) return;
    const services = (vocab && vocab.services) || [];
    const place = prefilledPlace();
    const town = place.town;
    const country = place.country;

    /* Three questions up front (Will, 17 December 2026): what, how many, by
       when. The place is asked for only when the account does not already
       know it; otherwise one line says where the search measures from, with
       a Change beside it. Everything optional follows under its own small
       heading, on show (Will, 17 December 2026: a lab knows its material and
       its batch size, so those questions are not tucked away). */
    const placeKnown = !!(town && country);
    const n = (i) => '<span class="find-n" aria-hidden="true">' + i + '</span>';

    box.innerHTML =
      '<form id="findForm" novalidate>' +
      '<p class="find-again" id="findAgain" hidden></p>' +
      '<div class="form-grid">' +

        '<div class="field full"><label id="fDeviceLabel">' + n(1) + 'What do you need made?</label>' +
        '<div class="device-grid" id="fDevice" role="group" aria-labelledby="fDeviceLabel">' +
        DEVICES.map(deviceCard).join('') + guideCard() +
        '</div>' +
        '<span class="np-hint">Choose one or both. If you cannot say which, press Not sure and answer a few quick questions.</span>' +
        '<span class="guide-line" id="fGuideLine" aria-live="polite" hidden></span>' +
        /* Anything that is not an insole (an AFO, a socket) has no listing to
           match yet, so it goes to the desk rather than to an empty search. */
        '<span class="np-hint">Need something else, such as an AFO or a socket? ' +
        '<button type="button" class="device-other" id="fDeviceOther">Tell the desk</button> ' +
        'and we will route it by hand.</span></div>' +

        /* One off or recurring is asked before how many (plan 055, point 20):
           the count reads differently once the cadence is known. The two sit
           side by side, as one question. */
        '<div class="field"><label id="fCadenceLabel">' + n(2) + 'Is this a one off?</label>' +
        '<div class="lgroup" id="fCadence" role="radiogroup" aria-labelledby="fCadenceLabel">' +
        pickChip('fCadence', 'one_off', 'One off', true, 'radio') +
        pickChip('fCadence', 'recurring', 'Recurring', false, 'radio') +
        '</div></div>' +

        /* Counted in pairs on both sides (Will, 17 December 2026): the
           sites give their capacity in pairs a month, so the ask is in pairs
           too and the two numbers mean the same thing. */
        '<div class="field"><label for="fQuantity" id="fQuantityLabel">' +
        'How many pairs</label>' +
        '<input id="fQuantity" type="number" min="1" step="1" inputmode="numeric" placeholder="e.g. 200"></div>' +

        '<div class="field"><label id="fLeadModeLabel">' + n(3) + 'When do you need it?</label>' +
        '<div class="lgroup" id="fLeadMode" role="radiogroup" aria-labelledby="fLeadModeLabel">' +
        pickChip('fLeadMode', 'max_lead', 'Within a lead time', true, 'radio') +
        pickChip('fLeadMode', 'needed_by', 'By a date', false, 'radio') +
        '</div></div>' +

        '<div class="field" id="fMaxLeadField"><label for="fMaxLead" id="fMaxLeadLabel">Lead time (days)</label>' +
        '<input id="fMaxLead" type="number" min="0" step="1" inputmode="numeric" placeholder="e.g. 21"></div>' +

        '<div class="field" id="fNeededByField" hidden><label for="fNeededBy" id="fNeededByLabel">Needed by</label>' +
        '<input id="fNeededBy" type="date"></div>' +

        '<div class="find-place" id="fPlaceLine"' + (placeKnown ? '' : ' hidden') + '>' +
        '<span class="material-symbols-outlined" aria-hidden="true">my_location</span>' +
        '<span>Distance measured from <b id="fPlaceWords">' + esc([town, country].filter(Boolean).join(', ')) + '</b></span>' +
        '<button type="button" class="device-other" id="fPlaceChange">Change</button></div>' +

        '<div class="field" id="fTownField"' + (placeKnown ? ' hidden' : '') + '><label for="fTown">Town or city</label>' +
        '<input id="fTown" value="' + esc(town) + '" placeholder="Where the work lands"></div>' +

        '<div class="field" id="fCountryField"' + (placeKnown ? ' hidden' : '') + '><label for="fCountry">Country</label>' +
        '<input id="fCountry" placeholder="Start typing"></div>' +

        '<div class="find-more-bar">' +
        '<span class="find-more-title" id="findMoreTitle">More detail</span>' +
        '<span class="np-hint">Material, process, services and notes. All optional.</span></div>' +

        '<div class="form-grid find-more" id="findMore" role="group" aria-labelledby="findMoreTitle">' +

          '<div class="field full"><label for="fMaterial">Material (optional)</label>' +
          '<input id="fMaterial" placeholder="Select from the list or type your own">' +
          '<span class="np-hint">Know the material you want? Name it and we put the ' + esc(siteNounPlural()) +
          ' that make it first. If it is not on the list, type it in.</span></div>' +

          '<div class="field full"><label for="fProcess">Process (optional)</label>' +
          '<input id="fProcess" placeholder="Select from the list or type your own"></div>' +

          /* A recurring order arrives in batches (the demo calls, December
             2026): "200 a month in batches of 50". Both are optional, shown
             only for a recurring ask, and travel in the notes. */
          '<div class="field" id="fBatchField" hidden><label for="fBatch">Typical batch (optional)</label>' +
          '<input id="fBatch" type="number" min="1" step="1" inputmode="numeric" placeholder="e.g. 50">' +
          '<span class="np-hint">How many you send in one order.</span></div>' +

          '<div class="field" id="fBatchEveryField" hidden><label for="fBatchEvery">How often (optional)</label>' +
          '<select id="fBatchEvery"><option value="">Choose</option>' +
          BATCH_EVERY.map((b) => '<option value="' + esc(b[0]) + '">' + esc(b[1]) + '</option>').join('') +
          '</select></div>' +

          '<div class="field full"><label id="fServicesLabel">Services you also want (optional)</label>' +
          '<div class="lgroup" id="fServices" role="group" aria-labelledby="fServicesLabel">' +
          services.map((s) => pickChip('service', s.term, s.label, false, 'checkbox')).join('') +
          '</div></div>' +

          '<div class="field full"><label for="fNotes">Anything else we should know? (optional)</label>' +
          '<textarea id="fNotes" placeholder="Three-quarter or full foot, tolerances, finishing, the deadline behind the deadline">' +
          '</textarea></div>' +

        '</div>' +

      '</div>' +
      '<p class="np-sign-error" id="findErr" style="display:none"></p>' +
      /* The hint used to open "Seeing the shortlist needs a confirmed hub
         account". Since the one-door register nobody reaches this form without
         one, so only the half that still tells them something is left. */
      '<p class="np-hint" id="findGateHint">Nothing goes to any ' + esc(siteNoun()) +
      ' until you pick one.</p>' +
      '<div class="modal-actions"><button class="btn btn-primary" type="submit" id="findSubmit">' +
      'Find the ' + esc(siteNounPlural()) + ' that fit</button></div>' +
      '</form>';

    TA.fMaterial = window.NPTypeahead ? NPTypeahead.attach(el('fMaterial'), {
      options: (vocab && vocab.materials) || [], multi: true, allowFree: true,
    }) : null;
    TA.fProcess = window.NPTypeahead ? NPTypeahead.attach(el('fProcess'), {
      options: (vocab && vocab.processes) || [], allowFree: true,
    }) : null;
    TA.fCountry = window.NPTypeahead ? NPTypeahead.attach(el('fCountry'), {
      options: countryOptions(), allowFree: true,
      value: country ? [{ term: country, label: country }] : null,
    }) : null;
    if (!TA.fCountry && el('fCountry')) el('fCountry').value = country;

    /* Plan 106 (W5.2): "How many" and the lead time change only by typing,
       never under the wheel or the arrow keys (typed-numbers.js). */
    if (window.NPTypedNumbers) NPTypedNumbers.guard(el('findForm'));
    wireDevice();
    el('fDeviceGuide').addEventListener('click', openGuide);
    wireGroup('fCadence', 'fCadence');
    wireGroup('fLeadMode', 'fLeadMode');
    wireGroup('fServices', 'service');
    el('fCadence').addEventListener('change', syncConditionalFields);
    el('fLeadMode').addEventListener('change', syncConditionalFields);
    el('fDeviceOther').addEventListener('click', tellTheDeskOther);
    el('fPlaceChange').addEventListener('click', () => showPlaceFields(true));
    el('findForm').addEventListener('submit', onSearch);
    /* Words typed in the material box and not yet entered become a chip when
       the box is left, and the chip's row pushes this button down: pressed
       straight from the box, it would move from under the mouse and the
       press would land on nothing. A press that does not take the focus
       leaves the box alone until the search itself settles it (buildSpec). */
    el('findSubmit').addEventListener('mousedown', (e) => e.preventDefault());
  }

  /* The place the search measures from: the two boxes, or the one line that
     stands in for them when the account already knows both. */
  function showPlaceFields(focus) {
    ['fTownField', 'fCountryField'].forEach((id) => { if (el(id)) el(id).hidden = false; });
    if (el('fPlaceLine')) el('fPlaceLine').hidden = true;
    if (focus && el('fTown')) el('fTown').focus();
  }

  function materialsFor(types) {
    const all = (vocab && vocab.materials) || [];
    const some = all.filter((m) => types.includes(m.device_type));
    return some.length ? some : all;   /* no box on, or a stale vocab.js with no types: offer everything */
  }

  /* The boxes ticked, by the seeker or by the guide for them. */
  function devicesOn() {
    return [...document.querySelectorAll('#fDevice input:checked')].map((box) => box.value);
  }

  /* The boxes' sibling of wireGroup, which matches `.pick` only. The boxes on
     also narrow the material list to their types (plan 080, P5); typing still
     reaches everything, and what is already chosen stays chosen. A box the
     seeker changes by hand is their own choice from then on: what the guide
     chose, its line and its sentences for the notes, stands down. */
  function syncDevices() {
    const group = el('fDevice');
    if (!group) return;
    group.querySelectorAll('input').forEach((box) => {
      const card = box.closest('.device-card');
      if (card) card.classList.toggle('is-on', box.checked);
    });
    if (TA.fMaterial && TA.fMaterial.setOptions) TA.fMaterial.setOptions(materialsFor(devicesOn()));
    syncConditionalFields();
    syncDesignService();
    renderGuideLine();
  }
  function wireDevice() {
    const group = el('fDevice');
    if (!group) return;
    group.addEventListener('change', () => { guide = null; syncDevices(); });
  }

  /* "No, I need design help" in the guide is the Design/CAD service asked
     for, so it lights that chip. The chip is put back only if the guide lit
     it: a seeker who ticked it by hand keeps it. */
  let designByPrompt = false;
  function syncDesignService() {
    const chip = el('service-design_cad');
    if (!chip) return;
    const wants = !!(guide && guide.design);
    if (wants && !chip.checked) { chip.checked = true; designByPrompt = true; }
    else if (!wants && designByPrompt) { chip.checked = false; designByPrompt = false; }
    const lab = chip.closest('.pick');
    if (lab) lab.classList.toggle('is-on', chip.checked);
  }

  /* ── the guide ─────────────────────────────────────────────────────────
     A small window over the form (the site's own overlay and modal). It
     reads as a short conversation: the guide's question, the seeker's
     answer, the next question, and at the end what fits and why, with one
     button that ticks it. Closing it early changes nothing on the form. */
  function guideOverlay() {
    let ov = el('npGuideOverlay');
    if (ov) return ov;
    ov = document.createElement('div');
    ov.className = 'overlay';
    ov.id = 'npGuideOverlay';
    ov.innerHTML = '<div class="modal np-guide" role="dialog" aria-modal="true" aria-labelledby="npGuideTitle">' +
      '<button class="close" type="button" aria-label="Close"><span class="material-symbols-outlined" aria-hidden="true">close</span></button>' +
      '<div class="np-guide__head"><span class="guide-mark guide-mark--sm" aria-hidden="true">?</span>' +
      '<div><h2 id="npGuideTitle">Not sure which?</h2>' +
      '<p>A few quick questions and we work it out. Your answers go in your request\'s notes.</p></div></div>' +
      '<div class="np-guide__log" id="npGuideLog" role="log" aria-live="polite" tabindex="-1"></div>' +
      '<div class="np-guide__foot" id="npGuideFoot"></div></div>';
    ov.addEventListener('click', (e) => {
      const hit = e.target;
      if (hit === ov || (hit.closest && hit.closest('.close'))) { if (window.closeAll) closeAll(); return; }
      const btn = hit.closest && hit.closest('button[data-guide]');
      if (!btn) return;
      const act = btn.getAttribute('data-guide');
      if (act === 'answer') {
        guideGiven[btn.getAttribute('data-step')] = btn.getAttribute('data-value');
        renderGuide(true);
      } else if (act === 'back') {
        const asked = guideSteps(guideGiven).filter((k) => guideGiven[k] != null);
        const last = asked[asked.length - 1];
        if (last) delete guideGiven[last];
        if (last === 'today') guideGiven = {};
        renderGuide(true);
      } else if (act === 'again') {
        guideGiven = {};
        renderGuide(true);
      } else if (act === 'use') {
        useGuide();
      }
    });
    document.body.appendChild(ov);
    return ov;
  }
  function guideBubble(who, text) {
    return '<p class="np-guide__msg np-guide__msg--' + who + '">' +
      '<span class="np-guide__who">' + (who === 'bot' ? 'Guide: ' : 'You: ') + '</span>' + esc(text) + '</p>';
  }
  /* The conversation so far sits in a box of its own that scrolls, newest at
     the bottom as in any chat; the answers to press, or the result's
     buttons, sit under it and are always in view. */
  function renderGuide(moveFocus) {
    const log = el('npGuideLog');
    const foot = el('npGuideFoot');
    if (!log || !foot) return;
    const steps = guideSteps(guideGiven);
    const out = [];
    let open = null;
    for (const key of steps) {
      out.push(guideBubble('bot', GUIDE[key].ask()));
      const got = guideAnswer(key, guideGiven[key]);
      if (!got) { open = key; break; }
      out.push(guideBubble('me', got.label));
    }
    const answered = steps.filter((k) => guideAnswer(k, guideGiven[k])).length;
    const back = answered
      ? '<button type="button" class="np-guide__quiet np-guide__back" data-guide="back">Change my last answer</button>' : '';
    if (open) {
      foot.innerHTML = '<div class="np-guide__answers" role="group" aria-label="Your answer">' +
        GUIDE[open].answers.map((a) => '<button type="button" class="np-guide__answer" data-guide="answer" data-step="' +
          esc(open) + '" data-value="' + esc(a.value) + '">' + esc(a.label) + '</button>').join('') + '</div>' + back;
    } else {
      const res = guideResult(guideGiven);
      const title = typesTitle(res.types);
      const pics = DEVICES.filter((d) => res.types.indexOf(d.type) !== -1).map((d) => devicePic(d.img[0])).join('');
      out.push('<div class="np-guide__result" id="npGuideResult">' +
        '<span class="np-guide__pics' + (res.types.length > 1 ? ' np-guide__pics--two' : '') + '">' + pics + '</span>' +
        '<span class="np-guide__label">We recommend</span>' +
        '<b class="np-guide__pick">' + esc(title) + '</b>' +
        '<span class="np-guide__why">' + esc(res.why) + '</span>' +
        (res.design ? '<span class="np-guide__extra"><span class="material-symbols-outlined" aria-hidden="true">task_alt</span>' +
          'Design help goes on your request too.</span>' : '') +
        '</div>');
      foot.innerHTML = '<div class="np-guide__actions"><button type="button" class="btn btn-primary" id="npGuideUse" data-guide="use">' +
        esc(res.types.length > 1 ? 'Use both' : 'Use ' + title.toLowerCase()) + '</button>' +
        '<div class="np-guide__links"><button type="button" class="np-guide__quiet" data-guide="again">Start again</button>' +
        back + '</div></div>';
    }
    log.innerHTML = out.join('');
    log.scrollTop = log.scrollHeight;
    if (moveFocus) {
      const next = foot.querySelector('.np-guide__answer, #npGuideUse');
      if (next) next.focus({ preventScroll: true });
    }
  }
  function openGuide() {
    guideOverlay();
    guideGiven = {};
    renderGuide(false);
    if (window.openOverlay) openOverlay('npGuideOverlay');
    const first = document.querySelector('#npGuideFoot .np-guide__answer');
    if (first) first.focus({ preventScroll: true });
  }
  /* The seeker takes what the guide chose: the box or boxes are ticked as if
     pressed, the line under them says why, and the window shuts. */
  function useGuide() {
    const res = guideResult(guideGiven);
    if (!res) return;
    ['rigid', 'soft'].forEach((t) => {
      const box = el('fDevice-' + t);
      if (box) box.checked = res.types.indexOf(t) !== -1;
    });
    guide = res;
    syncDevices();
    if (window.closeAll) closeAll();
    const err = el('findErr');
    if (err) err.style.display = 'none';
  }
  function renderGuideLine() {
    const line = el('fGuideLine');
    if (!line) return;
    if (!guide) { line.hidden = true; line.innerHTML = ''; return; }
    line.hidden = false;
    line.innerHTML = '<span class="material-symbols-outlined" aria-hidden="true">task_alt</span>' +
      '<span><b>Chosen with the guide: ' + esc(typesTitle(guide.types).toLowerCase()) + '.</b> ' + esc(guide.why) + '</span>';
  }

  /* The desk route for a device the hubs do not list yet. Nothing is searched,
     so there is no ask to carry: the desk form opens blank. */
  function tellTheDeskOther() {
    const heading = 'Tell the desk what you need';
    const ref = deskRef() + ' · OTHER DEVICE';
    /* The account's own form first: it can ask for the device by name. */
    if (window.NPAccount && NPAccount.gate) {
      NPAccount.gate({ hub: HUB, side: 'request_capacity', brief_ref: ref, heading: heading,
        notesLabel: 'What do you need made?',
        notesPlaceholder: 'The device, how many and how soon' });
      return;
    }
    if (typeof openIntro === 'function') openIntro(ref, heading);
  }

  /* A chip group keeps `.is-on` in step with its own control. One listener
     per group repaints every chip in it, which is what a radio group needs:
     the browser unticks the others without firing an event on them. */
  function wireGroup(groupId, attr) {
    const group = el(groupId);
    if (!group) return;
    const a = dataAttr(attr);
    group.addEventListener('change', () => {
      group.querySelectorAll('input[' + a + ']').forEach((box) => {
        const lab = box.closest('.pick');
        if (lab) lab.classList.toggle('is-on', box.checked);
      });
    });
  }

  function groupValue(groupId, attr) {
    const group = el(groupId);
    if (!group) return '';
    const a = dataAttr(attr);
    const on = group.querySelector('input[' + a + ']:checked');
    return on ? on.getAttribute(a) : '';
  }
  function groupValues(groupId, attr) {
    const group = el(groupId);
    if (!group) return [];
    const a = dataAttr(attr);
    return Array.prototype.slice.call(group.querySelectorAll('input[' + a + ']:checked'))
      .map((box) => box.getAttribute(a));
  }

  function syncConditionalFields() {
    const cadence = groupValue('fCadence', 'fCadence');
    const mode = groupValue('fLeadMode', 'fLeadMode');
    const recurring = cadence === 'recurring';
    if (el('fQuantityLabel')) el('fQuantityLabel').textContent =
      recurring ? 'How many pairs a month' : 'How many pairs';
    if (el('fMaxLeadField')) el('fMaxLeadField').hidden = mode !== 'max_lead';
    if (el('fNeededByField')) el('fNeededByField').hidden = mode !== 'needed_by';
    /* A recurring ask is made batch by batch, so the batch fields show and
       the two "when" labels say which batch they mean. */
    if (el('fBatchField')) el('fBatchField').hidden = !recurring;
    if (el('fBatchEveryField')) el('fBatchEveryField').hidden = !recurring;
    if (el('fMaxLeadLabel')) el('fMaxLeadLabel').textContent =
      recurring ? 'Lead time per batch (days)' : 'Lead time (days)';
    if (el('fNeededByLabel')) el('fNeededByLabel').textContent =
      recurring ? 'First batch needed by' : 'Needed by';
  }

  function showFindError(message, focusId) {
    const err = el('findErr');
    if (err) { err.style.display = 'block'; err.textContent = message; }
    let node = focusId ? el(focusId) : null;
    if (node && typeof node.focus !== 'function') node = node.querySelector('input, button, select, textarea');
    if (node && node.tagName === 'DIV') node = node.querySelector('input, button, select, textarea') || node;
    if (focusId === 'fTown' || focusId === 'fCountry') showPlaceFields(false);
    /* The message sits beside the field it is about, so the scroll to that
       field brings the words on screen too; with no field it stays by the button. */
    const field = node && node.closest ? node.closest('.field') : null;
    if (err) { if (field) field.appendChild(err); else el('findGateHint').before(err); }
    if (node) {
      const target = field || node;
      if (target.scrollIntoView) target.scrollIntoView({ block: 'center' });
      node.focus({ preventScroll: true });
    }
  }
  function clearFindError() {
    const err = el('findErr');
    if (err) { err.style.display = 'none'; err.textContent = ''; }
  }

  function wholeNumber(raw) {
    if (raw === '') return null;
    const n = Number(raw);
    return Number.isInteger(n) ? n : NaN;
  }

  /* A narrowed list means a seeker can type a material it no longer offers,
     and the worker must still get the vocabulary's term: "PA12" typed under
     soft is pa12_nylon12, not an unmatched "PA12". Matched against the whole
     list, on term or label, whatever the case; anything else stays as typed,
     and duplicates go. */
  function canonicalMaterials(values) {
    const all = (vocab && vocab.materials) || [];
    const out = [];
    values.forEach((v) => {
      const needle = String(v).trim().toLowerCase();
      const hit = all.find((m) => m.term.toLowerCase() === needle || m.label.toLowerCase() === needle);
      const value = hit ? hit.term : String(v).trim();
      if (!out.some((o) => o.toLowerCase() === value.toLowerCase())) out.push(value);
    });
    return out;
  }

  /* The ask, read off the form once. Since plan 067 the worker's search
     takes every field here (`materials` and `quantity_unit` included: the
     search records the whole ask), so bodyFor sends it as it is. The notes
     sentence still spells the volume and the other materials out for the
     desk, which reads the request's notes. */
  function buildSpec() {
    const on = devicesOn();
    if (!on.length) return { error: 'Choose what you need made.', focus: 'fDevice-rigid' };
    /* Words typed but not yet a chip still count: the hint says "type it in",
       and value() returns chips only. Without this a seeker who types TPU and
       clicks Find is searched with no material, and nothing tells them. */
    const typed = el('fMaterial') ? el('fMaterial').value.trim() : '';
    const chips = TA.fMaterial ? TA.fMaterial.value() : [];
    const materials = canonicalMaterials(typed ? chips.concat(typed) : chips);

    const process =TA.fProcess ? TA.fProcess.value() : (val('fProcess') || null);

    const quantity = wholeNumber(val('fQuantity'));
    if (quantity === null || !Number.isFinite(quantity) || quantity < 1) {
      return { error: 'How many pairs do you need? Whole numbers only.', focus: 'fQuantity' };
    }
    const quantityUnit = 'pairs';

    /* One figure serves both cadences: for a recurring ask "How many" is
       read as the monthly volume (Will, 2026-09-08). */
    const cadence = groupValue('fCadence', 'fCadence') || 'one_off';

    /* What the form's extra questions were answered with, in the seeker's own
       voice. They ride at the head of the notes, as part of them: the site is
       shown the seeker's notes and nothing the form composes (plan 106,
       W5.5), and the worker has no column for a batch or a "not sure". Only
       a question on screen is read: a batch typed and then switched back to
       one off is not sent. */
    const answers = [];
    if (guide) guide.notes.forEach((line) => answers.push(line));
    if (cadence === 'recurring') {
      const batch = wholeNumber(val('fBatch'));
      if (batch !== null && (!Number.isFinite(batch) || batch < 1)) {
        return { error: 'Give the batch size as a whole number.', focus: 'fBatch' };
      }
      const every = BATCH_EVERY.find((b) => b[0] === val('fBatchEvery'));
      const size = batch === null ? '' :
        'in batches of about ' + batch + ' ' + (batch === 1 ? quantityUnit.replace(/s$/, '') : quantityUnit);
      if (size || every) {
        answers.push('We order ' + [size, every ? every[2] : ''].filter(Boolean).join(', ') + '.');
      }
    }

    const mode = groupValue('fLeadMode', 'fLeadMode') || 'max_lead';
    let maxLead = null, neededBy = null;
    if (mode === 'max_lead') {
      maxLead = wholeNumber(val('fMaxLead'));
      if (maxLead !== null && (!Number.isFinite(maxLead) || maxLead < 0)) {
        return { error: 'Give the lead time in whole days.', focus: 'fMaxLead' };
      }
    } else {
      neededBy = val('fNeededBy') || null;
      if (neededBy && !/^\d{4}-\d{2}-\d{2}$/.test(neededBy)) {
        return { error: 'Give the date you need it by.', focus: 'fNeededBy' };
      }
    }

    const town = val('fTown');
    const country = TA.fCountry ? (TA.fCountry.value() || '') : val('fCountry');
    if (!town) return { error: 'Which town or city should we measure from?', focus: 'fTown' };
    if (!country) return { error: 'Which country are you in?', focus: 'fCountry' };

    const services = groupValues('fServices', 'service');
    const typedNotes = val('fNotes');
    const notes = answers.length
      ? answers.join(' ') + (typedNotes ? '\n\n' + typedNotes : '') : typedNotes;

    return { spec: {
      hub: HUB,
      device_type: on.length > 1 ? 'both' : on[0],
      material: materials[0] || null,
      materials: materials,
      process: process || null,
      quantity: quantity,
      quantity_unit: quantityUnit,
      cadence: cadence,
      max_lead_time_days: maxLead,
      needed_by: neededBy,
      town: town,
      country: country,
      services: services,
      notes: notesWithVolume(notes, materials, quantity, quantityUnit, cadence),
      /* Plan 106 (W5.5): the seeker's own words, on their own: what was typed
         in the notes box, led by the answers to the form's extra questions
         (not sure, the batch). The host is shown this and nothing the form
         composed above; the desk keeps the composed notes. Null when nothing
         was typed or answered. */
      notes_own: notes || null,
    } };
  }

  /* What the worker has no column for still has to reach a human, so it is
     spelled out on the notes the desk reads. */
  function notesWithVolume(notes, materials, quantity, unit, cadence) {
    const bits = [];
    bits.push('Volume: ' + quantity + ' ' + unit +
      (cadence === 'recurring' ? ' per month, recurring.' : ', one off.'));
    if (materials.length > 1) {
      bits.push('Materials that would work: ' +
        labelsFor(vocab && vocab.materials, materials).join(', ') + '.');
    }
    const tail = bits.join(' ');
    return notes ? notes + '\n\n' + tail : tail;
  }

  /* ══════════════ the search, behind the terms ══════════════ */

  /* A new ask runs at once for an account holding the Seeker Agreement. Any
     other opens the gate, and the search then runs only from the gate's
     button, once the tick is in. "Cannot tell" (an older account module, a
     failed read) is the gate too: the worker writes no second row for a
     version the account holds. */
  async function onSearch(e) {
    e.preventDefault();
    if (searching) return;
    clearFindError();
    const built = buildSpec();
    /* a list still open under the box in hand shuts now that it is read */
    const held = document.activeElement;
    if (held && held.dataset && held.dataset.taOn && held.blur) held.blur();
    if (built.error) { showFindError(built.error, built.focus); return; }
    /* A new ask is a new object: its own search, and its own client key for
       the request that follows. */
    spec = built.spec;
    searchId = null;
    const seek = window.NPAccount && NPAccount.termsFor ? await NPAccount.termsFor('seeker') : null;
    if (searching) return;
    if (seek && seek.accepted) {
      clearResults();
      hide('stepTerms');
      gateShown = false;
      await runSearch(false);
      return;
    }
    await openTermsGate();
  }

  function clearResults() {
    hide('step2');
    hide('step3');
    resetStep3();
    if (matchMap) { matchMap.destroy(); matchMap = null; }
  }

  /* The Seeker Agreement, read fresh every time the gate opens, because the
     id ticked here is the id the worker checks against the current one
     (stale_terms when it has moved on). */
  async function openTermsGate() {
    clearResults();
    gateShown = true;
    reveal('stepTerms');
    clearSearchTermsError();
    await renderSearchTerms();
    scrollTo('stepTerms');
  }

  async function renderSearchTerms() {
    const box = el('searchTermsBlock');
    if (!box) return;
    box.innerHTML = '<p class="body" style="margin:0">Loading the Seeker Agreement…</p>';
    const d = await api('/terms/current?layer=seeker');
    if (!el('searchTermsBlock')) return;
    if (!d || d.error || !d.id) {
      searchTerms = null;
      el('searchTermsBlock').innerHTML =
        '<p class="np-sign-error" style="display:block">' + esc(TERMS_NOT_LOADED) + '</p>';
      return;
    }
    searchTerms = d;
    /* The Seeker Agreement's four points and a link to the full text (Terms Version 3), from
       the account module; the whole document in its box when that module is an older copy or
       has no points for this version. */
    const summary = window.NPAccount && typeof NPAccount.termsSummary === 'function'
      ? NPAccount.termsSummary('seeker', d) : '';
    el('searchTermsBlock').innerHTML =
      (summary || ('<div class="terms-scroll">' + NP.markdownLite(d.body_md) + '</div>' +
      '<p class="np-terms-links"><a class="np-terms-dl" href="' + esc(API_BASE + '/terms/seeker/' + encodeURIComponent(d.version) + '.pdf') + '" download>Download a copy</a></p>')) +
      '<label class="np-terms-tick"><input type="checkbox" id="searchTick"> <span>' +
      'I accept the Seeker Agreement, version ' + esc(d.version) + '</span></label>';
  }

  function showSearchTermsError(message, focusId) {
    const err = el('searchTermsErr');
    if (err) { err.style.display = 'block'; err.textContent = message; }
    const node = focusId ? el(focusId) : null;
    if (node) {
      if (node.scrollIntoView) node.scrollIntoView({ block: 'center' });
      if (typeof node.focus === 'function') node.focus();
    }
  }
  /* A search's error, where the seeker can see it: the gate when the gate is
     open, the form when a returning seeker never met the gate. */
  function showSearchError(message) {
    if (gateShown) showSearchTermsError(message);
    else showFindError(message);
  }
  function clearSearchTermsError() {
    const err = el('searchTermsErr');
    if (err) { err.style.display = 'none'; err.textContent = ''; }
  }

  /* The gate's button: the tick, then the search with the version ticked.
     The ask is read off the form again here: the form stays open above the
     gate, and a correction made while the terms were being read must be
     what the search runs on (and what the pick then files, since the
     request goes straight to the site). A fresh ask is a fresh object, so
     the request that follows carries its own client key. */
  async function onSearchAccept() {
    if (searching) return;
    clearSearchTermsError();
    const built = buildSpec();
    if (built.error) {
      hide('stepTerms');
      showFindError(built.error, built.focus);
      return;
    }
    spec = built.spec;
    searchId = null;
    if (!searchTerms || !searchTerms.id) {
      showSearchTermsError(TERMS_NOT_LOADED);
      return;
    }
    const tick = el('searchTick');
    if (!tick || !tick.checked) {
      showSearchTermsError('Read the Seeker Agreement and tick to accept it.', 'searchTick');
      return;
    }
    await runSearch(false);
  }

  async function runSearch(retried) {
    /* The button on screen shows the wait: the gate's, or for a returning
       seeker, who never sees the gate, the form's own. */
    const btn = el(gateShown ? 'searchAccept' : 'findSubmit');
    const orig = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = 'Looking…'; }
    searching = true;
    const ticked = gateShown && searchTerms && searchTerms.id ? { terms_version_id: searchTerms.id } : {};
    const d = await postJson('/listings/search', Object.assign(bodyFor(spec), ticked));
    searching = false;
    if (btn && btn.isConnected) { btn.disabled = false; btn.textContent = orig; }

    if (d && (d.error === 'sign in required' || d.error === 'email_unconfirmed' || d.http_status === 401)) {
      /* The session lapsed mid-visit: sign in over the page, the ask and
         the tick stay as they are, then the same search runs again (Q5). */
      if (retried || !window.NPAccount) { showSearchError('Sign in and run the search again.'); return; }
      NPAccount.requireConfirmed(() => runSearch(true));
      return;
    }
    if (d && d.error === 'stale_terms') {
      /* The version ticked, or the one this page believed the account held,
         is no longer current: fetch the new text and ask for the tick rather
         than searching on a stale consent. The ask stays as typed. */
      await openTermsGate();
      showSearchTermsError(TERMS_MOVED);
      const tick = el('searchTick');
      if (tick && tick.scrollIntoView) tick.scrollIntoView({ block: 'center' });
      return;
    }
    if (!d || d.error) { showSearchError(searchErrorText(d)); return; }

    if (ticked.terms_version_id && window.NPAccount && NPAccount.noteAccepted) NPAccount.noteAccepted('seeker');

    /* Chris, on being asked for his country a second time. The next hub
       page reads this back through NP.loadLoc(), which is where step 1's
       own prefill comes from. */
    if (window.NP && NP.saveLoc) {
      NP.saveLoc(regionOf(spec.country) || spec.country, spec.country, spec.town);
    }

    searchId = d.search_id || null;
    matches = Array.isArray(d.matches) ? d.matches.filter(Boolean) : [];
    named = matches.filter((c) => c.named === true || typeof c.company === 'string')
      .map((c) => String(c.listing_id));
    shortlistIds = shortlistOf(matches).map((c) => String(c.listing_id));
    noMatch = !!d.no_match;
    fitsInFull = typeof d.fits_in_full === 'boolean' ? d.fits_in_full : null;
    alertState = null;
    seekerPoint = d.seeker_point || null;
    picks = [];
    hide('stepTerms');
    renderResults();
    reveal('step2');
    renderMap();
    hide('step3');
    resetStep3();
    scrollTo('step2');
  }

  function searchErrorText(d) {
    const e = d && d.error;
    if (e === 'network') return 'That did not go through. Check your connection and try again, or email hello@nexpoint.co.uk.';
    if (e === 'hub must be print or mill') return 'This page could not tell us which hub it belongs to. Refresh and try again.';
    if (e === 'terms_not_live') return TERMS_NOT_LOADED;
    if (e === 'terms read failed') return 'We could not run that search just now. Try again, or email hello@nexpoint.co.uk.';
    if (e === 'terms acceptance store failed' || e === 'search store failed' || e === 'search record failed') {
      /* Only the first search records an acceptance. */
      return gateShown ? 'We could not record your acceptance just now. Try again in a moment, or email hello@nexpoint.co.uk.'
        : 'We could not run that search just now. Try again, or email hello@nexpoint.co.uk.';
    }
    if (e === 'http_404' || e === 'not found' || e === 'POST only') {
      return 'Searching is not switched on here just yet. Tell the desk what you need and we will route it by hand.';
    }
    if (typeof e === 'string' && e && e !== 'http_500' && e !== 'http_502') {
      return e.charAt(0).toUpperCase() + e.slice(1).replace(/_/g, ' ') + '.';
    }
    return 'We could not run that search just now. Try again, or email hello@nexpoint.co.uk.';
  }

  /* ══════════════ step 2: the shortlist ══════════════ */

  /* The cards the worker marked as the shortlist. A worker from before plan
     052 marks none, so the first three stand in: the ranking is the same. */
  function shortlistOf(all) {
    const marked = all.filter((c) => c && c.shortlist === true);
    return (marked.length ? marked : all).slice(0, SHORTLIST);
  }
  function isBest(id) { return shortlistIds.indexOf(String(id)) !== -1; }
  /* Only a site the worker named may be picked (Q4): the search's record
     is the record of the pick. A worker from before plan 067 names none,
     in which case the three it marked stand in, nameless. */
  function isNamed(id) { return named.length ? named.indexOf(String(id)) !== -1 : isBest(id); }
  /* The cards on the page: the three best fits, in rank order, each with
     its rank (the number its pin carries). A site beyond them is a pin. */
  function visibleMatches() {
    return matches.map((c, i) => ({ card: c, position: i + 1 }))
      .filter((m) => isBest(m.card.listing_id));
  }

  /* The map above the cards. Made after step 2 is shown, because Leaflet
     measures its box when it is made; remade on every search. */
  function renderMap() {
    const box = el('matchMap');
    if (matchMap) { matchMap.destroy(); matchMap = null; }
    if (!box) return;
    box.hidden = true;
    if (!window.NPMatchMap || !matches.length) return;
    box.hidden = false;
    matchMap = NPMatchMap.mount({
      el: box,
      assetBase: window.NP_APEX || '',
      noun: siteNoun(),
      seeker: seekerPoint,
      /* every ranked site, so a pin's number is the site's rank and the
         cards say the same; the best three are flagged for their pins */
      /* Plan 106 (C9): a named site carries its company and logo onto its
         pin; the worker names three and no more, so the rest stay "Site N" */
      sites: matches.map((c, i) => ({
        listing_id: c.listing_id, position: i + 1, town: c.town, country: c.country,
        point: c.point || null, lead: c.min_lead_time_days, distance: c.distance_km,
        best: isBest(c.listing_id),
        company: companyOf(c) || null,
        logo_url: companyOf(c) ? logoUrlOf(c) : null,
        made_in: madeInOf(c) || null,
      })),
      onPick: chooseFromMap,
    });
    if (!matchMap) { box.hidden = true; return; }
    matchMap.refresh();
    matchMap.select(picks[0] || null);
  }

  /* Choose on the map ticks that card, exactly as a click on it would. A
     pin beyond the three has no Choose; an id that is not named is ignored. */
  function chooseFromMap(id) {
    if (!isNamed(id)) return;
    const box = document.querySelector('#capGrid input[data-pick="' + cssEscape(id) + '"]');
    if (!box || box.disabled) return;
    if (!box.checked) box.click();
    const card = box.closest('.cap');
    if (card && card.scrollIntoView) card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
  function cssEscape(v) {
    return (window.CSS && CSS.escape) ? CSS.escape(String(v)) : String(v).replace(/["\\]/g, '\\$&');
  }

  /* No "Show first" (Will, 17 December 2026, after trying the draft): the
     three cards stand in the worker's own order, best fit first, and nothing
     on the page reorders them. "I think best fit is all we need": how near
     and how soon are already on each card, and a search shows three sites
     and no more. */

  /* The ask above the results, in the seeker's own words (Will, 17 December
     2026): what was searched for, and a way back to change it without
     starting again. Every icon named here is one the
     pages' icon subset already carries (check/sweep.mjs cannot read a name
     out of an array, so it would not catch one that is not). */
  function askChips() {
    if (!spec) return [];
    const chips = [];
    const device = spec.device_type === 'both' ? 'Rigid shell and soft insole'
      : ((DEVICES.find((d) => d.type === spec.device_type) || {}).title || '');
    if (device) chips.push(['view_in_ar', device]);
    const mats = labelsFor(vocab && vocab.materials, spec.materials || []);
    if (mats.length) chips.push(['science', mats.join(' or ')]);
    chips.push(['layers', spec.quantity + (spec.quantity === 1 ? ' pair' : ' pairs') +
      (spec.cadence === 'recurring' ? ' a month' : ', one off')]);
    const when = askedTimeWords();
    if (when) chips.push(['event_upcoming', when.charAt(0).toUpperCase() + when.slice(1)]);
    const place = [spec.town, spec.country].filter(Boolean).join(', ');
    if (place) chips.push(['my_location', place]);
    return chips;
  }
  function renderAskStrip() {
    const box = el('askStrip');
    if (!box) return;
    const chips = askChips();
    if (!chips.length) { box.hidden = true; box.innerHTML = ''; return; }
    box.hidden = false;
    box.innerHTML =
      '<div class="ask-strip__ask"><span class="ask-strip__label">You asked for</span>' +
      chips.map((c) => '<span class="ask-chip"><span class="material-symbols-outlined" aria-hidden="true">' +
        c[0] + '</span>' + esc(c[1]) + '</span>').join('') +
      '<button type="button" class="device-other" id="askEdit">Edit</button></div>';
    const edit = el('askEdit');
    if (edit) edit.addEventListener('click', () => {
      scrollTo('findMount');
      const first = document.querySelector('#fDevice input');
      if (first) first.focus({ preventScroll: true });
    });
  }

  /* "Email me when one joins" (Will, 17 December 2026): offered when the
     worker says nobody fits the ask in full. The search is on record, so
     there is nothing to fill in: one press, and the box says where the email
     will go. An older worker sends no word either way and shows no box. */
  /* The heading over the results says "The sites that fit" as the page was
     written. When the worker says none of them fits in full, it reads "The
     closest sites", so the heading and the box under it agree. */
  function renderResultsHeading() {
    const h = document.querySelector('#step2 h2');
    if (!h) return;
    if (!h.dataset.base) h.dataset.base = h.textContent;
    h.textContent = fitsInFull === false && visibleMatches().length
      ? 'The closest ' + siteNounPlural() : h.dataset.base;
  }
  function renderAlert() {
    renderResultsHeading();
    const box = el('alertBox');
    if (!box) return;
    if (fitsInFull !== false || !searchId) { box.hidden = true; box.innerHTML = ''; return; }
    box.hidden = false;
    if (alertState && alertState.email !== undefined) {
      box.className = 'alert-ask is-done';
      box.innerHTML =
        '<span class="material-symbols-outlined" aria-hidden="true">task_alt</span>' +
        /* The promise carries its own end: the worker says until when it
           will look (`until`, the needed-by date or 180 days on), and the
           words promise nothing longer. One email, and it says so. */
        '<div class="alert-ask__words"><b>We are watching for one.</b>' +
        'If a ' + esc(siteNoun()) + ' that fits this request in full joins the ' + esc(hubName()) +
        (alertState.until ? ' before ' + esc(dayInWords(alertState.until)) : '') + ', we will email ' +
        (alertState.email ? esc(alertState.email) : 'you') + ', once.' +
        (matches.length ? ' You can still pick one of these now.' : '') + '</div>';
      return;
    }
    box.className = 'alert-ask';
    box.innerHTML =
      '<span class="material-symbols-outlined" aria-hidden="true">mail</span>' +
      '<div class="alert-ask__words"><b>Want one that fits in full?</b>' +
      (matches.length ? 'None of these fits your request in full. ' : '') +
      'We can email you when a ' + esc(siteNoun()) + ' that does joins the ' + esc(hubName()) + '.' +
      (alertState && alertState.error
        ? '<span class="alert-ask__err" role="alert">' + esc(alertState.error) + '</span>' : '') + '</div>' +
      '<button class="btn btn-outline" type="button" id="alertAsk">Email me when one joins</button>';
    const btn = el('alertAsk');
    if (btn) btn.addEventListener('click', onAlertAsk);
  }
  /* "2027-06-15" as "15 June 2027"; anything else as given. Read at midday
     UTC, so no time zone moves the day. */
  function dayInWords(day) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day))) return String(day || '');
    return new Date(day + 'T12:00:00Z').toLocaleDateString('en-GB',
      { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' });
  }
  async function onAlertAsk() {
    if (alertBusy || !searchId) return;
    alertBusy = true;
    const btn = el('alertAsk');
    if (btn) { btn.disabled = true; btn.textContent = 'Setting that up…'; }
    const d = await postJson('/listings/search/alert', { search_id: searchId });
    alertBusy = false;
    if (d && d.ok) alertState = { email: d.email || '', until: d.until || '' };
    else if (d && (d.error === 'sign in required' || d.http_status === 401)) alertState = { error: 'Sign in and press it again.' };
    else alertState = { error: 'We could not set that up just now. Press the button again in a minute.' };
    renderAlert();
  }

  function renderResults() {
    renderAskStrip();
    renderMatchIntro();
    renderNoMatch();
    renderAlert();
    const grid = el('capGrid');
    if (grid) {
      grid.innerHTML = visibleMatches().map((m) => cardHtml(m.card, m.position, isBest(m.card.listing_id))).join('');
      wireLogos(grid);
      grid.querySelectorAll('input[data-pick]').forEach((box) => {
        /* a re-render keeps the pick */
        box.checked = picks.indexOf(box.getAttribute('data-pick')) !== -1;
        box.addEventListener('change', onPickChange);
      });
      /* Anywhere on the card ticks it. The tick's own label already does
         that natively, so a click that lands inside it is left alone. */
      grid.querySelectorAll('.cap.pick').forEach((cardEl) => {
        cardEl.addEventListener('click', (e) => {
          if (e.target.closest('label')) return;
          const box = cardEl.querySelector('input[data-pick]');
          if (box && !box.disabled) box.click();
        });
      });
    }
    updatePickState();
  }

  /* small counts in words, as the page's own copy has them ("the three sites") */
  function words(n, sentenceStart) {
    const w = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'][n];
    if (!w) return String(n);
    return sentenceStart ? w.charAt(0).toUpperCase() + w.slice(1) : w;
  }

  function renderMatchIntro() {
    const box = el('matchIntro');
    if (!box) return;
    if (!matches.length) {
      box.innerHTML = '';
      box.style.display = 'none';
      return;
    }
    const n = matches.length;
    const k = shortlistIds.length;
    const extra = n - k;
    const more = extra > 0
      ? words(extra, true) + ' more ' + (extra === 1 ? siteNoun() : siteNounPlural()) + ' on the map. ' : '';
    box.style.display = 'block';
    /* The page's own hint already says "ranked by fit, pick one"; this line
       carries only what the numbers say. When nothing met the ask, the
       count is the size of the pool, not a claim that any of them fit:
       #noMatch says what these actually are. */
    /* When a time was asked for and not every named site can ship in it,
       the line says how many can (Will, 17 December 2026). */
    const asked = askedTimeWords();
    const named = visibleMatches();
    const inTime = named.filter((m) => m.card.meets_lead_time !== false).length;
    const timing = !noMatch && asked && named.length && inTime < named.length
      ? (inTime === 0
        ? 'None of these can ship ' + asked + '. '
        : 'Only ' + words(inTime) + ' of these can ship ' + asked + '. ')
      : '';
    box.textContent = (noMatch
      ? 'Nothing fits your ask exactly. These are the closest fits we have, wherever they are; the three best are named. '
      : (n === 1 ? 'One ' + siteNoun() + ' can take this, by name. '
                 : 'The ' + words(k) + ' ' + siteNounPlural() + ' that fit best, by name. ')) + timing + more;
    box.textContent = box.textContent.trim();
  }

  /* Two things can leave the shortlist without a card to tick: a search
     that met nobody but had a pool to fall back on (no exact match), and a
     hub whose visible pool is empty, which is where a new hub starts. Both
     end at the same place, so both offer the same desk route rather than
     leaving the seeker on a heading with nothing under it. */
  function renderNoMatch() {
    const box = el('noMatch');
    if (!box) return;
    if (matches.length && !noMatch) { box.innerHTML = ''; box.hidden = true; return; }
    const line = matches.length
      ? 'No exact match yet. These are the closest fits we have; ' +
        'pick one you would still like to meet, or tell the desk and we will route it by hand.'
      : (spec && spec.device_type)
        ? 'No ' + esc(siteNounPlural()) + ' on the ' + esc(hubName()) +
          ' make this yet. Tell the desk what you need and we will route it by hand.'
        : 'No ' + esc(siteNounPlural()) + ' are listed on the ' + esc(hubName()) +
          ' yet. Tell the desk what you need and we will route it by hand.';
    box.hidden = false;
    box.innerHTML =
      '<div class="cap-empty">' +
      '<p>' + line + '</p>' +
      '<button class="btn btn-outline" type="button" id="noMatchDesk">Tell the desk</button>' +
      '</div>';
    const btn = el('noMatchDesk');
    if (btn) btn.addEventListener('click', tellTheDesk);
  }

  /* The desk route out of a no-match: the ask travels with it, so nobody
     has to type it again into a blank form. */
  function tellTheDesk() {
    const heading = 'Tell the desk what you need';
    const ref = deskRef() + ' · NO MATCH';
    if (typeof openIntro === 'function') { openIntro(ref, heading, { search: spec }); return; }
    if (window.NPAccount && NPAccount.gate) {
      NPAccount.gate({ hub: HUB, side: 'request_capacity', brief_ref: ref,
        heading: heading, payload: { search: spec } });
    }
  }

  /* ── the company's name and logo (plan 106, D14) ─────────────────────
     The worker names the three best and sends each one's logo as a link
     signed for a minute, or null. A logo is drawn on a white tile, whole
     (contain, never cropped or stretched); with no link, or a link that
     fails (a minute has passed, a file has gone), the tile shows the
     company's initials instead, never a broken picture. */
  function companyOf(card) {
    const name = card && typeof card.company === 'string' && card.company.trim() ? card.company.trim() : '';
    /* Plan 111: one of a company's several locations is named as
       "Edser Labs · UK"; the label goes only beside a name the worker gave. */
    const label = name && card && typeof card.label === 'string' ? card.label.trim() : '';
    return label ? name + ' · ' + label : name;
  }
  /* "Printed in Spain, delivered to the UK" (plan 111), the worker's own
     words, when a location's work is made in another country; else ''. */
  function madeInOf(card) {
    const m = card && card.made_in && typeof card.made_in === 'object' ? card.made_in : null;
    return m && typeof m.line === 'string' ? m.line.trim() : '';
  }
  function logoUrlOf(card) {
    const u = card && typeof card.logo_url === 'string' ? card.logo_url.trim() : '';
    return /^(https?:\/\/|data:image\/)/i.test(u) ? u : '';
  }
  function initials(name) {
    const w = String(name || '').replace(/[^A-Za-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
    return ((w[0] || '').charAt(0) + (w[1] || '').charAt(0)).toUpperCase() || 'N';
  }
  function logoTile(company, url, size) {
    const ini = initials(company);
    return '<span class="cap-logo' + (size === 'small' ? ' cap-logo--small' : '') + '" aria-hidden="true" data-initials="' + esc(ini) + '">' +
      (url ? '<img src="' + esc(url) + '" alt="" data-np-logo>' : esc(ini)) + '</span>';
  }
  /* A picture that fails gives its tile back to the initials. Wired after
     the markup is written, in the same task: a load's error is a task of
     its own, so it cannot fire before the listener is on. */
  function wireLogos(root) {
    if (!root) return;
    root.querySelectorAll('img[data-np-logo]').forEach((img) => {
      img.addEventListener('error', () => {
        const tile = img.closest('.cap-logo');
        if (tile) tile.textContent = tile.getAttribute('data-initials') || '';
      }, { once: true });
    });
  }

  function cardHtml(card, position, best) {
    const id = String(card.listing_id);
    const rows = [];

    /* "3× EOS P396, 600 pairs a month in all": the count, the machine, and
       its monthly capacity when the worker sends one (decision 14, plan 055).
       The capacity is for the whole line, however many machines it counts
       (Will, 17 December 2026), so a line of several says "in all".
       Machines are separated by a dot, as a machine line can carry a comma. */
    const machines = (card.machines || []).map((m) => {
      const count = m.count == null ? 1 : Number(m.count);
      const name = (count > 1 ? count + '× ' : '') + String(m.name || '');
      if (!name) return '';
      const cap = m.monthly_capacity == null ? null : Number(m.monthly_capacity);
      return cap !== null && isFinite(cap)
        ? name + ', ' + cap + ' pairs a month' + (count > 1 ? ' in all' : '') : name;
    }).filter(Boolean);
    if (machines.length) rows.push(['Machines', machines.join(' · ')]);

    const mats = labelsFor(vocab && vocab.materials, card.materials);
    if (mats.length) rows.push(['Materials', mats.join(', ')]);

    const madeIn = madeInOf(card);
    if (card.min_lead_time_days != null) {
      rows.push(['Lead time', Number(card.min_lead_time_days) === 1
        ? '1 day' : Number(card.min_lead_time_days) + ' days', madeIn]);
    } else if (madeIn) rows.push(['Made', madeIn]);

    /* Every host prints or mills; the extras follow the base service (Will,
       6 Oct): "Print + Design/CAD, Finish", or just "Print". */
    const servs = labelsFor(vocab && vocab.services, card.services);
    const base = HUB === 'mill' ? 'Mill' : 'Print';
    rows.push(['Services', servs.length ? base + ' + ' + servs.join(', ') : base]);

    const exactMatch = !card.no_match_flag;
    const who = siteNounTitle() + ' ' + position;
    const where = [card.town, card.state, card.country].filter(Boolean).join(', ');
    /* Plan 067: a named card (one of the three) leads with the company and
       carries the town beneath; a card without a name keeps its shape. Only
       a named card carries the tick. */
    const company = companyOf(card);
    const pickable = isNamed(id);
    const tick = 'Introduce me to this ' + siteNoun();

    /* The tick is a real label around a real checkbox, and the card is a
       plain div: a <label> cannot legally hold a heading or a list. The
       whole card is still clickable, forwarded in renderResults(). The
       accessible name opens with the visible words and then says which
       card it is, so four of them are not four identical ticks. */
    return '<div class="cap pick" data-card="' + esc(id) + '">' +
      '<span class="cap__head">' +
        '<b class="cap__num">' + esc(who) + '</b>' +
        /* The green stamp is the worker's word that this site fits the ask
           in full (the material named, both types when both were asked for,
           in time): the same rule as the box above the cards, so the two
           never disagree. A site that passed the filters and falls short on
           one of those is a close fit, and its lines below say where. An
           older worker sends no word, and the stamp is as it was. */
        (best && exactMatch
          ? (card.fits_in_full === false
            ? '<span class="badge-close">Close fit</span>'
            : '<span class="badge-best">Fits your request</span>')
          : '') +
        (card.verified ? '<span class="badge-verified">Verified</span>' : '') +
        (exactMatch ? '' : '<span class="badge-nomatch">no exact match</span>') +
      '</span>' +
      (company
        /* Plan 106 (D14): the logo, or the initials, beside the name; the
           heading itself still holds the name alone */
        ? '<div class="cap__name">' + logoTile(company, logoUrlOf(card)) + '<h3>' + esc(company) + '</h3></div>' +
          /* styled inline: the shared stylesheet is cached for four hours and
             this line is new with the names (the shared-asset cache rule) */
          '<p class="cap__where" style="margin:-10px 0 16px;font:400 13px/1.4 var(--font-body);color:var(--on-surface-var)">' +
          esc(where) + '</p>'
        : '<h3>' + esc(where) + '</h3>') +
      whyHtml(card) +
      '<dl>' + rows.map((r) =>
        '<div><dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1]) +
        /* the made-in line under the lead time (plan 111), styled inline: the
           shared stylesheet may be an old copy for hours */
        (r[2] ? '<span class="cap__made" style="display:block;font:400 12.5px/1.4 var(--font-body);color:var(--on-surface-var);margin-top:2px">' +
          esc(r[2]) + '</span>' : '') + '</dd></div>').join('') + '</dl>' +
      (pickable
        ? '<label class="cap__tick">' +
          '<input type="checkbox" id="pick-' + esc(id) + '" data-pick="' + esc(id) + '" ' +
          'aria-label="' + esc(tick + ': ' + who + ', ' + (company || where)) + '">' +
          '<span>' + esc(tick) + '</span>' +
          '</label>'
        : '') +
      '</div>';
  }

  /* The time the seeker asked for, in words: "within 7 days" or "by
     24 December"; null when none was asked for. */
  function askedTimeWords() {
    if (!spec) return null;
    if (spec.max_lead_time_days != null) {
      const n = Number(spec.max_lead_time_days);
      return 'within ' + n + (n === 1 ? ' day' : ' days');
    }
    if (spec.needed_by) {
      const d = new Date(spec.needed_by + 'T00:00:00Z');
      return isNaN(d.getTime()) ? null
        : 'by ' + d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });
    }
    return null;
  }

  /* Why a site is where it is (Will, 17 December 2026): the worker ranks in
     a fixed order (the material named, then how near, then in time), and the
     card says each in a line of its own. "Shipped to you in N days" is the
     site's own lead time, which the listing form asks for as the time to
     shipping; nothing is guessed from where the site is (Will, 17 December
     2026). When it is longer than the time asked for, a stamp of its own
     says so. A field the worker does not send shows nothing. */
  function whyHtml(card) {
    const why = [];
    const made = labelsFor(vocab && vocab.materials, card.materials_matched || []);
    if (made.length) why.push(['task_alt', 'ok', 'Makes ' + made.join(', ')]);
    /* A close material (the worker's families): it makes none of the ones
       named, but one that stands in for it, and the line says which. */
    else {
      const close = (card.materials_close || []).filter((c) => c && c.material);
      close.forEach((c) => {
        why.push(['swap_horiz', 'close', 'Makes ' + termLabel(vocab && vocab.materials, c.material) +
          ', a close match for ' + termLabel(vocab && vocab.materials, c.close_to)]);
      });
      /* A material was named and this site lists neither it nor a close
         one: the card says so, so a close fit always shows where it falls
         short. Only on the worker's word (it sends materials_matched on
         every card; an older worker sends none, and the page stays silent
         rather than say it of a site that does make it). */
      const named = labelsFor(vocab && vocab.materials, (spec && spec.materials) || []);
      if (!close.length && named.length && Array.isArray(card.materials_matched)) {
        why.push(['close', 'late', 'Does not list ' + named.join(' or ')]);
      }
    }
    /* Both types asked for, one made here (the worker's only_type). */
    if (card.only_type === 'rigid') why.push(['close', 'late', 'Makes rigid shells, not soft insoles']);
    else if (card.only_type === 'soft') why.push(['close', 'late', 'Makes soft insoles, not rigid shells']);
    const asked = askedTimeWords();
    const late = !!asked && card.meets_lead_time === false;
    const lead = card.min_lead_time_days == null ? NaN : Number(card.min_lead_time_days);
    if (isFinite(lead)) {
      why.push(['local_shipping', asked && !late ? 'ok' : '',
        'Shipped to you in ' + lead + (lead === 1 ? ' day' : ' days')]);
    }
    if (late) why.push(['hourglass_top', 'late', 'Can\'t ship ' + asked]);
    if (card.distance_km != null && isFinite(Number(card.distance_km))) {
      why.push(['my_location', '', '~' + Number(card.distance_km).toLocaleString('en-GB') + ' km away']);
    }
    if (!why.length) return '';
    return '<ul class="cap__why">' + why.map((w) =>
      '<li class="cap__why-' + (w[1] || 'plain') + '">' +
      '<span class="material-symbols-outlined" aria-hidden="true">' + w[0] + '</span>' +
      '<span>' + esc(w[2]) + '</span></li>').join('') + '</ul>';
  }

  /* One site (plan 052, item 24): ticking a second card moves the pick to
     it rather than refusing, so the ticks behave as a choice of one. */
  function onPickChange(e) {
    const id = e.target.getAttribute('data-pick');
    if (e.target.checked) {
      picks = picks.concat([id]).filter((p, i, a) => a.indexOf(p) === i).slice(-MAX_PICKS);
      const grid = el('capGrid');
      if (grid) grid.querySelectorAll('input[data-pick]').forEach((box) => {
        if (picks.indexOf(box.getAttribute('data-pick')) === -1) box.checked = false;
      });
    } else {
      picks = picks.filter((p) => p !== id);
    }
    updatePickState();
  }

  /* One place decides what the pick looks like: the cards, the map's pins
     and the bar. */
  function updatePickState() {
    const grid = el('capGrid');
    if (grid) {
      grid.querySelectorAll('input[data-pick]').forEach((box) => {
        const lab = box.closest('.pick');
        if (lab) {
          lab.classList.toggle('is-on', box.checked);
          lab.classList.toggle('is-off', false);
        }
      });
    }
    if (matchMap) matchMap.select(picks[0] || null);
    const hint = el('pickHint');
    if (hint) { hint.textContent = ''; hint.hidden = true; }
    const bar = el('pickBar');
    if (bar) {
      bar.hidden = picks.length === 0;
      const count = el('pickCount');
      if (count) {
        const i = picks.length ? matches.findIndex((c) => String(c.listing_id) === picks[0]) : -1;
        count.textContent = i === -1 ? 'Nothing picked' : siteNounTitle() + ' ' + (i + 1) + ' picked';
      }
    }
    /* Step 3 is open on what was picked a moment ago, so it follows along
       rather than showing a list the seeker has since changed. */
    const step3 = el('step3');
    if (step3 && !step3.hidden) renderPickSummary();
  }

  /* ══════════════ step 3: the request ══════════════ */

  /* The success card replaces step 3's panel, so a second search has to put
     the panel back before it can be filled in again. */
  function resetStep3() {
    const box = el('step3Body');
    if (!box || step3Shell === null || box.innerHTML === step3Shell) return;
    box.innerHTML = step3Shell;
    bindRequestSubmit();
  }

  function bindRequestSubmit() {
    const req = el('requestSubmit');
    if (req) req.addEventListener('click', onRequestSubmit);
  }

  function onContinue() {
    if (!picks.length) return;
    renderPickSummary();
    reveal('step3');
    scrollTo('step3');
  }

  /* The site picked, by name (plan 067): the terms were accepted at the
     search, so this step only says where the request goes. */
  function pickedCard() {
    if (!picks.length) return null;
    const i = matches.findIndex((c) => String(c.listing_id) === picks[0]);
    return i === -1 ? null : { card: matches[i], position: i + 1 };
  }
  function pickedName() {
    const p = pickedCard();
    if (!p) return '';
    const company = companyOf(p.card);
    return company || (siteNounTitle() + ' ' + p.position);
  }

  function renderPickSummary() {
    const box = el('pickSummary');
    if (!box) return;
    const p = pickedCard();
    if (!p) { box.innerHTML = ''; return; }
    const where = [p.card.town, p.card.state, p.card.country].filter(Boolean).join(', ');
    const company = companyOf(p.card);
    const line = 'The ' + siteNoun() + ' you picked: ' + siteNounTitle() + ' ' + p.position +
      (company ? ', ' + company : '') + (where ? ', ' + where : '') + '.';
    /* Plan 106: the named site's logo leads the line (D14), and the seeker
       is told the site sees its company's name with the request (D12). */
    box.innerHTML =
      (company
        ? '<div class="pick-who">' + logoTile(company, logoUrlOf(p.card), 'small') +
          '<p class="body">' + esc(line) + '</p></div>'
        : '<p class="body">' + esc(line) + '</p>') +
      '<p class="np-hint">Your request goes straight to this ' + esc(siteNoun()) +
      '. It sees your company\'s name with your request. Contact details are exchanged only once it accepts.</p>';
    wireLogos(box);
    const btn = el('requestSubmit');
    if (btn) btn.textContent = 'Send my request to ' + pickedName();
  }

  function showRequestError(message, focusId) {
    const err = el('requestErr');
    if (err) { err.style.display = 'block'; err.textContent = message; }
    const node = focusId ? el(focusId) : null;
    if (node) {
      if (node.scrollIntoView) node.scrollIntoView({ block: 'center' });
      if (typeof node.focus === 'function') node.focus();
    }
  }
  function clearRequestError() {
    const err = el('requestErr');
    if (err) { err.style.display = 'none'; err.textContent = ''; }
  }

  function onRequestSubmit() {
    if (sending) return;
    clearRequestError();
    if (!spec) { showRequestError('Tell us what you need first.'); return; }
    if (!picks.length) {
      showRequestError('Pick a ' + siteNoun() + ' before you send this.');
      return;
    }
    if (!searchId) {
      showRequestError('Run the search again.');
      return;
    }

    const A = window.NPAccount;
    if (!A) { showRequestError(requestErrorText({ error: 'network' })); return; }

    /* A lapsed session signs in over the page and then sends (Q5). */
    A.requireConfirmed(() => send(spec, searchId, picks[0], false));
  }

  /* One call, against the values it was handed rather than a re-read of
     the page: a refresh mid-flight can rebuild the panel and what the
     seeker chose must not depend on what is still on screen. The client
     key rides with it, so a retry after a timeout that landed the row is
     answered with that row rather than filing twice. */
  async function send(theSpec, theSearchId, theListingId, retried) {
    const btn = el('requestSubmit');
    const orig = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = 'Sending…'; }
    sending = true;
    const d = await postJson('/seeker-requests', {
      search_id: theSearchId, listing_id: theListingId, client_key: clientKeyFor(theSpec),
    });
    sending = false;

    if (d && d.ok) { renderSuccess(d); return d; }
    if (btn && btn.isConnected) { btn.disabled = false; btn.textContent = orig; }
    showRequestError(requestErrorText(d), pickErrorFocus(d));
    return d;
  }

  /* Plan 037: one client key per ask. A retry after a timeout that landed
     the row is answered with that row (the worker reads the key back)
     instead of filing a second request and sending a second pair of emails.
     The key lives on the ask object, not in storage: a stored key that
     outlived its ask would replay the wrong request. */
  let keyedSpec = null;
  let clientKey = null;
  function clientKeyFor(s) {
    if (keyedSpec !== s || !clientKey) {
      keyedSpec = s;
      clientKey = (window.crypto && crypto.randomUUID) ? crypto.randomUUID()
        : 'k-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
    }
    return clientKey;
  }

  /* The search body the worker takes (plan 067): the whole ask. `materials`
     carries every material named and `material` the first; `quantity_unit`
     and the rest are recorded on the search and copied onto the request at
     the pick. The terms version is added by runSearch. */
  function bodyFor(s) {
    return {
      hub: s.hub, device_type: s.device_type, material: s.material, materials: s.materials, process: s.process,
      quantity: s.quantity, quantity_unit: s.quantity_unit, cadence: s.cadence,
      max_lead_time_days: s.max_lead_time_days, needed_by: s.needed_by,
      town: s.town, country: s.country, services: s.services, notes: s.notes,
      notes_own: s.notes_own || null,
    };
  }

  /* A refusal that names a listing takes the seeker back to that card. */
  function pickErrorFocus(d) {
    return (d && d.listing_id) ? 'pick-' + d.listing_id : null;
  }

  function requestErrorText(d) {
    const e = d && d.error;
    const site = siteNoun();
    if (e === 'network') return 'That did not send. Check your connection and try again, or email hello@nexpoint.co.uk.';
    if (e === 'listing_id required') return 'Pick a ' + site + ' before you send this.';
    if (e === 'listing_not_named') return 'Pick one of the three named ' + siteNounPlural() + ', or search again.';
    if (e === 'not your search' || e === 'search_id required') return 'Run the search again.';
    if (e === 'request_already_made') {
      return 'Your request for this search is already in; search again to ask another ' + site + '.';
    }
    if (e === 'listing_not_live') {
      return 'The ' + site + ' you picked is no longer on the hub. Run the search again and pick from the new list.';
    }
    if (e === 'own_listing') {
      return 'That is your own ' + site + ', so we cannot introduce you to it. Pick another ' + site + ' and send again.';
    }
    /* Plan 104 (R7-20): the worker refuses a pick of a company the account
       already has an offer waiting with, or an introduction to, on either hub
       (so "company", not the hub's own word), and an eleventh request in 24
       hours. */
    if (e === 'already_introduced') {
      return d.waiting
        ? 'You have already asked this company, and it has not answered yet. You will hear by email when it does. Pick another ' + site + ', or search again.'
        : 'You already have an introduction with this company' + (d.ref ? ' (' + d.ref + ')' : '') +
          '. Its details are in the introduction email we sent you. Pick another ' + site + ', or search again.';
    }
    if (e === 'too_many_picks_today') {
      return 'Your account has sent ' + (typeof d.limit === 'number' ? d.limit : 10) +
        ' requests in the last 24 hours, which is the most allowed in a day. Try again tomorrow, or email hello@nexpoint.co.uk.';
    }
    if (e === 'lookup failed') return 'We could not check that just now. Try again in a minute, or email hello@nexpoint.co.uk.';
    if (e === 'request_not_open') {
      return 'This request is no longer open. Tell the desk and we will pick it up by hand.';
    }
    if (e === 'organisation required') {
      return 'Your account is not attached to a company yet. Email hello@nexpoint.co.uk and we will sort it out.';
    }
    if (e === 'sign in required' || e === 'email_unconfirmed') return 'Sign in and send this again.';
    if (e === 'http_404' || e === 'not found') {
      return 'Requests are not switched on here just yet. Tell the desk what you need and we will route it by hand.';
    }
    if (typeof e === 'string' && e) {
      return e.charAt(0).toUpperCase() + e.slice(1).replace(/_/g, ' ') + '.';
    }
    return 'That did not send. Try again, or email hello@nexpoint.co.uk.';
  }

  /* The request went straight to the site (D8): the card says so, by name,
     and `offer_sent` false means the engine sends the offer at 06:15. */
  function renderSuccess(d) {
    const box = el('step3Body');
    if (!box) return;
    const name = pickedName() || ('the ' + siteNoun() + ' you picked');
    const sent = !(d && d.offer_sent === false);
    const line = sent
      ? 'Sent. Your request has gone to ' + name + ', who have 14 days to answer. We tell you as soon as they do.'
      : 'Sent. Your request goes to ' + name + ' shortly; they then have 14 days to answer.';
    box.innerHTML =
      '<div class="success">' +
      '<div class="ok"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path d="M4 12l6 6L20 6"/></svg></div>' +
      '<h2>Thank you.</h2>' +
      '<p>' + esc(line) + ' You can follow it on your account.</p>' +
      '<div class="modal-actions" style="justify-content:center">' +
      '<a class="btn btn-outline" href="' + esc(accountUrl()) + '">Go to your account</a></div>' +
      '</div>';
    const bar = el('pickBar');
    if (bar) bar.hidden = true;
    scrollTo('step3');
  }

  const TERMS_MOVED = 'The Seeker Agreement has been updated. Read it again and tick to accept.';
  const TERMS_NOT_LOADED = 'We could not load the Seeker Agreement. Refresh and try again.';

  /* ══════════════ steps, on and off ══════════════ */

  function reveal(id) { const n = el(id); if (n) n.hidden = false; }
  function hide(id) { const n = el(id); if (n) n.hidden = true; }
  function scrollTo(id) {
    const n = el(id);
    if (n && n.scrollIntoView) n.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /* ══════════════ boot ══════════════ */

  async function init() {
    if (!mount()) return;
    const cont = el('pickContinue');
    if (cont) cont.addEventListener('click', onContinue);
    const accept = el('searchAccept');
    if (accept) accept.addEventListener('click', onSearchAccept);
    const shell = el('step3Body');
    if (shell) step3Shell = shell.innerHTML;
    bindRequestSubmit();

    /* The account is awaited only so the place fields can be prefilled from
       it; nothing on this page is gated until the seeker acts. */
    const [v] = await Promise.all([
      window.NPVocab ? NPVocab.load(HUB) : Promise.resolve(null),
      window.NPAccount ? NPAccount.ready.catch(() => null) : Promise.resolve(null),
    ]);
    vocab = v;
    if (window.NPAccount && NPAccount.closed) { renderClosed(); return; }
    renderForm();
    syncConditionalFields();
    const again = new URLSearchParams(location.search).get('again');
    if (again && /^\d{1,15}$/.test(again)) await searchAgain(again);
  }

  /* Back from "A site now fits your request" (the alert's email): the form
     is filled from that search, which only its own account can read, and the
     search runs. Anything else (another account, a search that has gone, the
     other hub) leaves the form as it was. */
  function setBox(id, on) {
    const box = el(id);
    if (!box || box.checked === on) return;
    box.checked = on;
    box.dispatchEvent(new Event('change', { bubbles: true }));
  }
  function fillForm(ask) {
    const types = ask.device_type === 'both' ? ['rigid', 'soft'] : (ask.device_type ? [ask.device_type] : []);
    ['rigid', 'soft'].forEach((t) => setBox('fDevice-' + t, types.indexOf(t) !== -1));
    const materials = Array.isArray(ask.materials) ? ask.materials.filter(Boolean) : [];
    if (TA.fMaterial && materials.length) {
      TA.fMaterial.set(materials.map((m) => ({ term: m, label: termLabel(vocab && vocab.materials, m) })));
    }
    if (TA.fProcess && ask.process) {
      TA.fProcess.set({ term: ask.process, label: termLabel(vocab && vocab.processes, ask.process) });
    }
    if (ask.cadence === 'one_off' || ask.cadence === 'recurring') setBox('fCadence-' + ask.cadence, true);
    if (ask.quantity != null && el('fQuantity')) el('fQuantity').value = String(ask.quantity);
    const today = new Date().toISOString().slice(0, 10);
    if (ask.needed_by && ask.needed_by >= today) {
      setBox('fLeadMode-needed_by', true);
      el('fNeededBy').value = ask.needed_by;
    } else if (ask.max_lead_time_days != null) {
      setBox('fLeadMode-max_lead', true);
      el('fMaxLead').value = String(ask.max_lead_time_days);
    }
    if (ask.town && el('fTown')) el('fTown').value = ask.town;
    if (ask.country) {
      if (TA.fCountry) TA.fCountry.set({ term: ask.country, label: ask.country });
      else if (el('fCountry')) el('fCountry').value = ask.country;
    }
    if (el('fPlaceWords')) el('fPlaceWords').textContent = [ask.town, ask.country].filter(Boolean).join(', ');
    const services = Array.isArray(ask.services) ? ask.services : [];
    services.forEach((t) => setBox('service-' + t, true));
    syncConditionalFields();
  }
  async function searchAgain(id) {
    const d = await api('/listings/search/ask?id=' + encodeURIComponent(id));
    if (!d || !d.ok || d.hub !== HUB || !d.ask) return;
    fillForm(d.ask);
    const note = el('findAgain');
    if (note) {
      note.hidden = false;
      note.textContent = 'This is the request you asked us to watch. We are running it again now.';
    }
    const form = el('findForm');
    if (!form) return;
    if (form.requestSubmit) form.requestSubmit();
    else form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
  }

  /* Plan 069: a closed account's session reaches nothing on the hubs; the
     worker would answer 403 account_closed, so the form never shows. */
  function renderClosed() {
    const box = mount();
    if (!box) return;
    box.innerHTML = '<div class="acct-closed-notice">This account is closed. ' +
      '<a href="' + esc(accountUrl()) + '">Reopen it from your account page</a> to search the hubs.</div>';
  }

  window.NPFind = { init: init, errorText: requestErrorText };
})();

