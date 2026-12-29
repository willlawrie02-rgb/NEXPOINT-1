# nexpoint.co.uk — website repo

Read this before changing anything. Five load-bearing facts:

1. **Merging to `main` IS deploying.** Cloudflare Pages (project
   `nexpoint-site`) builds `dist/` from `main` with `npm run build` and serves
   nexpoint.co.uk (since 29 December 2026, plan 053); `/build.txt` names the
   live commit. Never merge a PR without the operator's (Will's) explicit OK.
   Work on `claude/*` branches.
2. **`admin/` is a deploy copy — do not edit it here.** The admin boards'
   source of truth is the engine repo's `app/`
   (`~/Documents/Claude/Projects/Nexpoint 2/app/`). Changes land there and
   arrive here via `nx admin sync`, which pushes a `claude/admin-sync-<date>`
   branch (never main). `nx admin diff` shows drift.
3. **`opportunities/index.html` is a previous-generation page.** It inlines
   its own CSS/auth and predates `hub/assets/portal.css` — do not copy its
   patterns; it is scheduled for a rebuild with its own listing model (D3).
4. **The hub subdomains are folders of this repo.** printhub. / millhub. /
   opportunities.nexpoint.co.uk are served from `printhub/`, `millhub/`,
   `opportunities/` by the Cloudflare router at
   `~/Documents/Claude/Projects/Nexpoint/_system/subdomain-router/worker.js`.
5. **Vocabulary rule (settled 2026-09-07):** customers are never called
   "member(s)"/"membership" anywhere public. A provider with an approved
   listing is a *host*; a site without one is an *account*.

## Checks

Run `npm run check` before any PR (first time: `npm install`). It chains:
`check:js` (node --check on every JS module), `check:inline` (the same
check on every script written inside a page, lifted out by
`check/inline.mjs`; audit of 11 November 2026), `check:html` (html-validate;
`.htmlvalidate.json` relaxes ~11 rules covering 444 pre-existing findings
from 2026-09-09 — tighten one rule at a time as pages are touched, never
grow the off-list silently), `check:links` (every relative href/src in
static markup must resolve to a file on disk), `check:sweep` (plan 039: the
pages agree with each other and paint fast) and `check:review` (the code
review of 2026-10-04: trap fields, return addresses, the failed resend).

`npm run walk` is the scripted walk (launch checklist, Phase 4): a real
browser opens every way in as a stranger and as a signed-in account, and
every admin board, with the API and the database stubbed in
`check/walk.mjs`. It needs Chrome on the machine and is not part of
`npm run check`, so CI does not run it yet (Band 3). Run it before a
launch gate and after any change to a hub script or a board.
`WALK_ADMIN_DIR=<engine>/app npm run walk` walks the boards from the
engine's source, before an admin sync. A page that calls an API path the
walk has no stub for fails it: add the stub beside the others.

`npm run fulltest` is the full test: unlike the walk it drives the **live**
site, API and database, as the ZZ test accounts, and writes a report outside
this repo. It acts only on records named ZZ, then a space or a hyphen, and
`check/fulltest/browser.mjs` holds the locks on what each window may send:
each journey file names the requests its own steps make, and a short
never-list stays shut whatever a file asks (a campaign, which goes into
Smartlead; re-running a job; re-routing an introduction; marking anything
paid; erasing an account). Since Will's decisions of 12 November 2026 it
approves a first listing and signs a consultancy agreement, each a real Xero
invoice: the run lists every one and stops for Will to void them in Xero. It
no longer raises a fee invoice: since plan 106 (25 November 2026) the engine
raises a month's by itself and holds a test account's, so the run checks the
statement was built and that nothing was raised. `npm run fulltest -- --dry` lists every step and
opens nothing. Settings (accounts, passwords,
keys) live in `~/.nexpoint/full-test.json`; this repo is public and holds
only the empty template, `check/fulltest.example.json`. `check:fulltest`
(in `npm run check`) tests the ZZ rule and the locks with no browser. A
session runs it only when Will asks; `--dry` is always safe.

## Nothing may slide as a page loads

Will notices any jump on load (1 December 2026). The pages are static, so
anything that depends on the account check (`/auth/me`, answered after the
first paint) or on a late file is drawn twice: a guess first, the answer
later. If the two differ in size, everything beside them moves. Build every
header, hero and first screen so that it can't:

- **Draw the answer first when it is known.** `assets/hub-account.js`
  remembers the chip's label (`localStorage` `np_chip`, cleared on sign-out).
  Each page with `[data-np-account-slot]` draws the chip from it in an
  inline script straight after the slot, and the home page lays its hero out
  signed in from the same key. A new page with the slot copies that script.
- **Otherwise reserve the space.** A guess and its answer get the same box.
  Hide with `visibility: hidden`, which keeps the space, never by adding or
  removing the element.
- **Give every image and video its width and height** in the markup.
- **Animate entrances with `transform` and `opacity` only**, never with
  layout properties.

`walkSteady` in `npm run walk` loads the home page, both hub pages
and the Opportunities Board with the account check answering late, signed
out and signed in, and fails if anything in the header or the headline
moves. Add a new way in to `STEADY_PAGES` there.

## Layout

- `index.html` — apex marketing page (standalone; own inline styles by design)
- `hub/` + `hub/assets/` + `assets/hub-account.js` — the account pages, the
  link landings (confirm, reset, accept, invite, email), the legal pages and the
  shared modules (portal.css/js, account.css, find, listing-form, dashboard)
- `assets/hub-account.js` + `hub/assets/account.css` — the one NexPoint account
  module (plan 110): the sign-in box, the questionnaire and the invitation box,
  opened over the page the visitor is on. A walled page (`data-np-wall`) shows a
  stranger its empty shell, blurred and inert, behind the box, and loads nothing
  until they sign in; it never sends anyone to another page
- `printhub/`, `millhub/` — the hub pages (served on subdomains, see #4)
- `opportunities/` — the briefs board (see #3)
- `admin/` — deploy copy of the engine's boards (see #2)
- `portal/` — a legacy redirect to the home page; keep it (old bookmarks)
- `hub/index.html` — the old Global Portal page, retired by plan 110 (15 December
  2026): now a forwarding page that keeps its query (`?signin=1&return=<page>`
  to that page with `?signin=1`; `?join=` and `?signin=1` to the home page);
  keep it (old emails and links)
- `404.html` — the page every unknown address gets, on the apex and the hub
  subdomains; without it Cloudflare Pages serves the home page instead
- `_headers` — the security headers Cloudflare Pages sends
- `check/build.mjs` — the build (`npm run build`): every tracked file goes into
  `dist/` except its denylist, so a new file is published by default; one that
  must not be public joins the denylist
- `check/links.mjs` — the internal link checker

The home page is the one front page, indexed. Every hub page, the two hubs
and the board included, keeps `noindex`: do not remove those. The retired
`hub/index.html` is `noindex` with its canonical at the home page (plan 110).
