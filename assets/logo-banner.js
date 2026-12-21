/* The logo row (plan 088): the labs on the hub, on the home page.
   Will, 21 December 2026: every company that has signed up on the hub is happy
   to have its logo shown. Removed on request.

   To add a company, put its logo in assets/img/logos/ and add a line:
     { name: 'The company', logo: 'assets/img/logos/the-company.svg', confirmed: 'YYYY-MM-DD' },
   The logo is a transparent SVG or PNG, as the company drew it, and it sits
   straight on the canvas: never in a box, card or tile, and never redrawn.
   Queensland Orthotic Lab is the one exception (Will, 21 December 2026): its
   white logo stands on the navy of its own website. A
   line with no logo shows the name in type: use that when the only file a
   company has is white, or sits in a block. `tall: true` gives a round or
   square mark a little more height, so it reads the same size as a wide one.
   To remove a company, delete its line and its file. Either way raise the ?v=
   on this script in index.html, or a browser can hold the old list for hours. */
window.NP_LOGO_BANNER = [
  { name: 'GOS Labs', logo: 'assets/img/logos/gos-labs.png', tall: true, confirmed: '2026-12-21' },
  { name: 'Kintec', logo: 'assets/img/logos/kintec.png', confirmed: '2026-12-21' },
  { name: 'iOrthotics', logo: 'assets/img/logos/iorthotics.png', confirmed: '2026-12-21' },
  { name: 'Crux Laboratory', logo: 'assets/img/logos/crux-laboratory.png', confirmed: '2026-12-21' },
  { name: 'Edser Labs', logo: 'assets/img/logos/edser-labs.png', confirmed: '2026-12-21' },
  { name: 'Proto3000', logo: 'assets/img/logos/proto3000.svg', confirmed: '2026-12-21' },
  { name: 'Queensland Orthotic Lab', logo: 'assets/img/logos/queensland-orthotic-lab.png', tall: true, confirmed: '2026-12-21' },
  { name: 'MAG Orthotics', logo: 'assets/img/logos/mag-orthotics.png', tall: true, confirmed: '2026-12-21' },
  { name: 'Design Fusion', logo: 'assets/img/logos/design-fusion.png', confirmed: '2026-12-21' },
];

(function initLogoBanner() {
  const section = document.getElementById('logoBanner');
  const row = document.getElementById('logoBannerRow');
  const track = section && section.querySelector('.logos__track');
  const box = section && section.querySelector('.logos__box');
  if (!section || !row || !track || !box) return;
  const script = document.currentScript;
  const root = new URL('..', script && script.src ? script.src : location.href);
  const still = window.matchMedia('(prefers-reduced-motion: reduce)');
  const SECONDS_PER_LOGO = 7, LEAST_SECONDS = 20;

  /* a line without its confirmation date is not confirmed */
  const shown = window.NP_LOGO_BANNER.filter((c) => c.name && c.confirmed);
  section.hidden = !shown.length;
  if (!shown.length) return;

  const asName = (li, name) => {
    li.className = 'logos__name';
    li.textContent = name;
  };
  shown.forEach((c) => {
    const li = document.createElement('li');
    if (!c.logo) asName(li, c.name);
    else {
      const img = document.createElement('img');
      img.alt = c.name;
      if (c.tall) li.className = 'logos__tall';
      img.decoding = 'async';
      /* the row is measured once each logo has its width */
      img.addEventListener('load', later);
      /* a logo that does not load shows its name instead */
      img.addEventListener('error', () => { asName(li, c.name); later(); });
      img.src = new URL(c.logo, root).href;
      li.appendChild(img);
    }
    row.appendChild(li);
  });

  /* The row always moves, unless motion is reduced. A short list is repeated until
     one copy is wider than its box, then that copy is drawn a second time and the
     track slides by exactly one copy, so the loop has no seam. Everything after the
     first list is hidden from a screen reader. */
  const first = [...row.children];
  let copy = null, queued = 0;
  function measure() {
    queued = 0;
    if (copy) { copy.remove(); copy = null; }
    while (row.children.length > first.length) row.lastElementChild.remove();
    if (still.matches || first.length < 2) { section.classList.remove('logos--moving'); return; }
    section.classList.add('logos--moving');
    const one = row.offsetWidth;
    if (!one) return;
    let lists = 1;
    for (; one * lists <= box.clientWidth && lists < 12; lists++) {
      first.forEach((li) => row.appendChild(quiet(li.cloneNode(true))));
    }
    copy = quiet(row.cloneNode(true));
    copy.removeAttribute('id');
    track.appendChild(copy);
    track.style.setProperty('--logos-duration', Math.max(LEAST_SECONDS, SECONDS_PER_LOGO * shown.length * lists) + 's');
  }
  function quiet(el) {
    el.setAttribute('aria-hidden', 'true');
    const img = el.tagName === 'LI' ? [...el.querySelectorAll('img')] : [];
    img.forEach((i) => { i.alt = ''; });
    return el;
  }
  function later() { if (!queued) queued = requestAnimationFrame(measure); }
  window.addEventListener('resize', later, { passive: true });
  if (still.addEventListener) still.addEventListener('change', later); else still.addListener(later);
  later();
})();
