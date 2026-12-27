// App redesign layer (Figma "Albero di famiglia – redesign app", approved 2026-12-06).
// Rearranges the shared tree page for the installable app: slim top bar, bottom tabs on phones,
// floating zoom, photo viewer details. Vanessa's own tree artifact is not affected.
(() => {
  const $ = id => document.getElementById(id);
  const NS = 'http://www.w3.org/2000/svg';
  const ICON = {
    fam: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20c.8-3.5 3.2-5.5 6-5.5s5.2 2 6 5.5"/><circle cx="17" cy="9" r="2.6"/><path d="M16 14.6c2.6.2 4.4 2 5 5.4"/>',
    all: '<rect x="9" y="3" width="6" height="5" rx="1"/><rect x="3" y="16" width="6" height="5" rx="1"/><rect x="15" y="16" width="6" height="5" rx="1"/><path d="M12 8v4M6 16v-4h12v4"/>',
    foto: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="m21 16-5-5-8 8"/>',
    cerca: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    plus: '<path d="M12 5v14M5 12h14"/>', minus: '<path d="M5 12h14"/>',
    me: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.5"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>'
  };
  const svg = (k, cls) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"${cls ? ' class="' + cls + '"' : ''}>${ICON[k]}</svg>`;
  const btn = (parent, cls, html, label, onclick) => { const b = document.createElement('button'); b.type = 'button'; if (cls) b.className = cls; b.innerHTML = html; if (label) b.setAttribute('aria-label', label); b.onclick = onclick; parent.appendChild(b); return b; };
  const isOpen = () => $('ov').classList.contains('on');
  let A = null;

  function closeAll() { if (isOpen()) A.closeOv(); if ($('card').classList.contains('on')) $('close').click(); }

  /* ---------- top bar ---------- */
  function topBar() {
    const hd = document.querySelector('header'), h1 = hd.querySelector('h1'), count = $('count');
    const ttl = document.createElement('div'); ttl.className = 'ttl';
    ttl.innerHTML = '<span class="mark" aria-hidden="true"></span><div class="tw"></div>';
    hd.insertBefore(ttl, h1); ttl.querySelector('.tw').append(h1, count);
    hd.insertBefore($('rl'), ttl);
    // desktop: one switch for the two views
    const seg = document.createElement('div'); seg.className = 'seg'; seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', 'Vista');
    const me = $('me'), fit = $('fit'); me.textContent = 'La mia famiglia'; fit.textContent = 'Tutto l’albero';
    seg.append(me, fit); hd.insertBefore(seg, hd.querySelector('.search'));
    const g2 = document.createElement('span'); g2.className = 'grow'; hd.insertBefore(g2, hd.querySelector('.search'));
    const gal = $('gal'); if (gal.firstChild && gal.firstChild.nodeType === 3) gal.firstChild.textContent = 'Tutte le foto ';
    // your initials: suggestions you sent, change who you are
    const who = btn(hd, '', '', 'Tu', openWho); who.id = 'who';
    paintWho();
  }
  function paintWho() {
    const who = $('who'); if (!who) return; who.textContent = '';
    let id = null; try { id = localStorage.getItem('fam-me'); } catch (e) {}
    const p = id && A.people()[id];
    if (p) { A.avatarInto(who, p); who.title = A.full(p); } else { who.innerHTML = svg('user'); who.title = 'Chi sei?'; }
  }
  function openWho() {
    const ov = A.ov; ov.textContent = ''; ov.classList.add('on');
    const x = A.h('button', 'btn x', ov, 'Chiudi'); x.onclick = A.closeOv;
    const s = A.h('div', 'sheet who-menu', ov);
    let id = null; try { id = localStorage.getItem('fam-me'); } catch (e) {}
    const p = id && A.people()[id];
    A.h('h2', '', s, p ? 'Ciao ' + (p.given && p.given !== '?' ? p.given : A.full(p)) : 'Chi sei?');
    A.h('p', 'meta', s, p ? 'Su questo telefono l’albero parte da te.' : 'Dicci chi sei e l’albero partirà dalla tua famiglia.');
    if (p) { const b = A.h('button', 'btn', s, 'Apri la mia scheda'); b.onclick = () => { A.closeOv(); A.select(id); }; }
    if (p && window.__suggest && window.__suggest.avatar && $('mine')) { const b = A.h('button', 'btn', s, 'Cambia la mia foto profilo'); b.onclick = () => { A.closeOv(); window.__suggest.avatar(id); }; }
    if ($('mine')) { const b = A.h('button', 'btn', s, 'I miei suggerimenti'); b.onclick = () => $('mine').click(); }
    if (window.__suggest && window.__suggest.askWho) { const b = A.h('button', 'btn', s, p ? 'Non sono io: cambia' : 'Scegli chi sei'); b.onclick = () => window.__suggest.askWho(); }
  }

  /* ---------- floating zoom ---------- */
  function zoomBar() {
    const z = document.createElement('div'); z.className = 'zoombar';
    btn(z, '', svg('minus'), 'Rimpicciolisci', () => $('zout').click());
    btn(z, '', svg('plus'), 'Ingrandisci', () => $('zin').click());
    btn(z, 'me', svg('me'), 'Torna alla tua famiglia', () => { closeAll(); A.famView(A.me()); sync(); });
    document.querySelector('main').appendChild(z);
  }

  /* ---------- bottom tabs (phones) ---------- */
  let tabs = null, searchOpen = false;
  function tabBar() {
    tabs = document.createElement('nav'); tabs.id = 'tabs'; tabs.setAttribute('aria-label', 'Sezioni');
    const T = [['fam', 'La mia famiglia', () => { closeAll(); A.famView(A.me()); }],
      ['all', 'Tutto l’albero', () => { closeAll(); $('fit').click(); }],
      ['foto', 'Foto', () => { if ($('card').classList.contains('on')) $('close').click(); $('gal').click(); }],
      ['cerca', 'Cerca', openSearch]];
    T.forEach(([k, l, fn]) => { const b = btn(tabs, '', svg(k) + '<span>' + l + '</span>', null, () => { fn(); setTimeout(sync, 30); }); b.dataset.k = k; });
    document.body.appendChild(tabs);
    const setH = () => document.documentElement.style.setProperty('--tabs-h', tabs.offsetHeight + 'px');
    setH(); addEventListener('resize', setH);
  }
  function openSearch() {
    const ov = A.ov; ov.textContent = ''; ov.classList.add('on'); searchOpen = true;
    const x = A.h('button', 'btn x', ov, 'Chiudi'); x.onclick = A.closeOv;
    const s = A.h('div', 'sheet srch', ov); A.h('h2', '', s, 'Cerca');
    A.h('p', 'meta', s, 'Scrivi un nome, un cognome o un luogo.');
    const box = A.h('div', 'search', s); box.style.cssText = 'width:100%;margin-top:14px';
    const q = A.h('input', '', box); q.type = 'search'; q.placeholder = 'Cerca qualcuno…'; q.setAttribute('aria-label', 'Cerca qualcuno');
    const rs = A.h('div', 'results', box);
    A.wireSearch(q, rs, id => { A.closeOv(); if (A.mode() === 'all') A.famView(id); A.select(id); cardLow(true); setTimeout(sync, 30); });
    setTimeout(() => q.focus(), 50);
  }
  function sync() {
    const open = isOpen(), gal = open && !!A.ov.querySelector(':scope>.gal');
    if (!open || !A.ov.querySelector('.srch')) searchOpen = false;
    document.body.classList.toggle('ov-gal', gal);
    if (!tabs) return;
    const k = gal ? 'foto' : searchOpen ? 'cerca' : A.mode() === 'all' ? 'all' : 'fam';
    tabs.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.k === k));
    const seg = document.querySelector('.seg');
    if (seg) { $('me').classList.toggle('on', A.mode() !== 'all'); $('fit').classList.toggle('on', A.mode() === 'all'); }
  }

  /* ---------- person card as a bottom sheet on phones: pull down to see the tree, pull up or tap to read ---------- */
  let cardLow = () => {};
  function cardSheet() {
    const c = $('card'); if (innerWidth > 600) return;
    const peek = () => { const hd = c.querySelector('.hd'); const v = Math.round(Math.min(170, Math.max(96, hd ? hd.offsetTop + hd.offsetHeight + 18 : 120))); c.__peek = v; c.style.setProperty('--peek', v + 'px'); return v; };
    cardLow = on => { peek(); c.classList.toggle('low', !!on); c.scrollTop = 0; setTimeout(() => A.cam(), 30); };
    new MutationObserver(() => { if (!c.classList.contains('on') && c.classList.contains('low')) c.classList.remove('low'); }).observe(c, { attributes: true, attributeFilter: ['class'] });
    let y0 = 0, dy = 0, t0 = 0, drag = false, decided = false;
    c.addEventListener('touchstart', e => {
      if (e.touches.length !== 1 || e.target.closest('input,textarea,select')) return;
      y0 = e.touches[0].clientY; dy = 0; t0 = Date.now(); drag = false; decided = false;
    }, { passive: true });
    c.addEventListener('touchmove', e => {
      if (!y0) return; dy = e.touches[0].clientY - y0;
      const low = c.classList.contains('low');
      if (!decided) { if (Math.abs(dy) < 6) return; decided = true; drag = low || (dy > 0 && c.scrollTop <= 0); if (drag) peek(); }
      if (!drag) return;
      e.preventDefault(); c.classList.add('drag');
      const max = c.offsetHeight - c.__peek, t = Math.max(0, Math.min(max, (low ? max : 0) + dy));
      c.style.transform = 'translateY(' + t + 'px)';
    }, { passive: false });
    const end = () => {
      if (!y0) return; y0 = 0; c.classList.remove('drag'); c.style.transform = '';
      if (!drag) return; const v = dy / Math.max(16, Date.now() - t0), low = c.classList.contains('low');
      if (!low && (dy > 70 || v > 0.5)) cardLow(true); else if (low && (dy < -40 || v < -0.5)) cardLow(false);
    };
    c.addEventListener('touchend', end); c.addEventListener('touchcancel', end);
    c.addEventListener('click', e => { if (c.classList.contains('low') && !e.target.closest('button,a,input')) { e.stopPropagation(); cardLow(false); } }, true);
  }

  /* ---------- single photo: names switch in the details panel ---------- */
  function photoView() {
    const lb = A.ov.querySelector('.lb'); if (!lb || lb.dataset.done) return; lb.dataset.done = '1';
    const side = lb.querySelector('.side'), bar = lb.querySelector('.stbar');
    const x = A.ov.querySelector(':scope>.x');
    if (x && innerWidth <= 600) x.textContent = /tutte le foto/i.test(x.textContent) ? '‹ Foto' : '‹ Indietro';
    const names = bar && [...bar.querySelectorAll('.btn')].find(b => /nomi/i.test(b.textContent));
    if (names && side) {
      const on = !/mostra/i.test(names.textContent);
      const t = document.createElement('button'); t.type = 'button'; t.className = 'tgl' + (on ? ' on' : '');
      t.setAttribute('role', 'switch'); t.setAttribute('aria-checked', on ? 'true' : 'false');
      t.innerHTML = '<span>Nomi sulla foto</span><b></b>'; t.onclick = () => names.click();
      const h4 = side.querySelector('h4'); h4 ? side.insertBefore(t, h4) : side.appendChild(t);
      names.style.display = 'none';
    }
    const dl = bar && [...bar.querySelectorAll('.btn')].find(b => /scarica/i.test(b.textContent));
    if (dl && innerWidth <= 600) { dl.textContent = '↓'; dl.setAttribute('aria-label', 'Scarica'); }
    if (side && innerWidth <= 600) bottomSheet(lb, side);
  }

  /* ---------- photo details as a bottom sheet on phones: swipe up/down, scrolls inside ---------- */
  let sheetState = 'mid';
  function bottomSheet(lb, side) {
    lb.classList.add('bsx'); side.classList.add('bs');
    const grab = document.createElement('div'); grab.className = 'grab'; grab.setAttribute('role', 'button');
    grab.setAttribute('aria-label', 'Allarga o riduci'); grab.innerHTML = '<i></i>'; side.prepend(grab);
    const stage = lb.querySelector('.stage');
    const H = () => lb.clientHeight;
    const sizes = () => ({ low: 132, mid: Math.round(H() * 0.44), high: Math.round(H() * 0.86) });
    const set = (px, anim) => {
      px = Math.max(96, Math.min(H() - 60, px));
      lb.classList.toggle('drag', !anim);
      lb.style.setProperty('--sh', px + 'px');
      lb.style.setProperty('--imh', Math.max(80, H() - px - 70) + 'px');
    };
    const go = (st) => { sheetState = st; lb.classList.toggle('hi', st === 'high'); set(sizes()[st], true); };
    lb.__sheet = go;
    go(sheetState);
    const order = ['low', 'mid', 'high'];
    grab.onclick = () => go(sheetState === 'high' ? 'low' : sheetState === 'low' ? 'mid' : 'high');
    // drag: on the handle always; on the content when it is at the top (pull down) or the sheet is not fully open (push up)
    let y0 = 0, h0 = 0, t0 = 0, dragging = false, decided = false, onGrab = false;
    side.addEventListener('touchstart', e => {
      if (e.touches.length !== 1 || e.target.closest('input,textarea,select')) return;
      y0 = e.touches[0].clientY; h0 = side.getBoundingClientRect().height; t0 = Date.now();
      dragging = false; decided = false; onGrab = !!e.target.closest('.grab');
    }, { passive: true });
    side.addEventListener('touchmove', e => {
      if (!y0) return;
      const dy = e.touches[0].clientY - y0;
      if (!decided) {
        if (Math.abs(dy) < 6) return;
        decided = true;
        dragging = onGrab || (dy > 0 && side.scrollTop <= 0) || (dy < 0 && sheetState !== 'high');
      }
      if (!dragging) return;
      e.preventDefault(); set(h0 - dy, false);
    }, { passive: false });
    const end = e => {
      if (!y0) return; const was = dragging; y0 = 0; if (!was) return;
      const cur = side.getBoundingClientRect().height, sz = sizes(), v = (cur - h0) / Math.max(16, Date.now() - t0);
      let st = order.reduce((a, k) => Math.abs(sz[k] - cur) < Math.abs(sz[a] - cur) ? k : a, 'mid');
      if (v > 0.5) st = cur > sz.mid ? 'high' : 'mid'; else if (v < -0.5) st = cur < sz.mid ? 'low' : 'mid';
      go(st);
    };
    side.addEventListener('touchend', end); side.addEventListener('touchcancel', end);
    addEventListener('resize', () => lb.isConnected && go(sheetState));
  }
  // "Tagga persone": lower the sheet and show what to do on top of the photo
  function tagMode(on) {
    const lb = A.ov.querySelector('.lb'); if (!lb) return;
    lb.classList.toggle('tagging', !!on);
    lb.querySelectorAll('.tagnote').forEach(n => n.remove());
    if (!on) return;
    const st = lb.querySelector('.stage'); const n = document.createElement('div'); n.className = 'tagnote';
    n.textContent = 'Clicca sulla foto e inizia a digitare il nome'; st.appendChild(n);
    if (lb.__sheet) { lb.__sheet('low'); const sd = lb.querySelector('.side'); setTimeout(() => { sd.scrollTop = sd.scrollHeight; }, 260); }
  }

  // Keep name labels, and the box for typing a name, inside the picture.
  function tagsInside() {
    let queued = false;
    const fit = () => {
      queued = false;
      document.querySelectorAll('.tg').forEach(t => {
        const box = t.offsetParent, l = t.lastElementChild; if (!box || !l || l === t.firstElementChild) return;
        l.style.transform = '';
        const r = l.getBoundingClientRect(), b = box.getBoundingClientRect();
        const dx = r.left < b.left + 4 ? b.left + 4 - r.left : r.right > b.right - 4 ? b.right - 4 - r.right : 0;
        if (dx) l.style.transform = `translateX(${Math.round(dx)}px)`;
      });
      // The "Chi è?" box that opens where you tap: keep it on the photo too.
      document.querySelectorAll('.pop').forEach(pp => {
        const box = pp.offsetParent; if (!box) return;
        const b = box.getBoundingClientRect(), room = b.width - 8;
        pp.style.transform = ''; pp.style.width = '';
        if (pp.getBoundingClientRect().width > room) pp.style.width = Math.max(160, room) + 'px';
        const r = pp.getBoundingClientRect();
        const lo = Math.max(b.left, 0) + 4, hi = Math.min(b.right, innerWidth) - 4;
        const dx = r.left < lo ? lo - r.left : r.right > hi ? hi - r.right : 0;
        if (dx) pp.style.transform = `translate(calc(-50% + ${Math.round(dx)}px),10px)`;
      });
    };
    const later = () => { if (!queued) { queued = true; requestAnimationFrame(fit); } };
    new MutationObserver(later).observe(document.body, { childList: true, subtree: true });
    addEventListener('resize', later);
  }

  function start() {
    A = window.__api; if (!A || !A.famView) return;
    A.lineFromCenter && A.lineFromCenter(true);
    topBar(); zoomBar(); tabBar(); cardSheet(); tagsInside();
    new MutationObserver(() => { photoView(); sync(); }).observe(A.ov, { childList: true });
    document.addEventListener('click', () => setTimeout(sync, 30), true);
    addEventListener('storage', paintWho);
    window.__app = { paintWho, sync, tagMode };
    sync();
  }
  document.addEventListener('DOMContentLoaded', () => { (window.__appReady || Promise.resolve()).then(() => setTimeout(start, 0)); });
})();
