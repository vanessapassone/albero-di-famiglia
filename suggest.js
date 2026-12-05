// Suggestions from relatives for the family tree app.
// Nothing a relative sends changes the tree. Each suggestion is encrypted on
// this device for the tree's owner only, then dropped into an add-only inbox
// (Firestore rules let anyone with the app add, but never read, change or
// delete). The owner reviews and approves them in her own tree.
(() => {
  const te = new TextEncoder();
  const b64e = u => { let s = ''; const a = new Uint8Array(u); for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000)); return btoa(s); };
  const b64d = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const CHUNK = 690000;
  const NAME_KEY = 'fam-my-name', SENT_KEY = 'fam-sent-v1';
  let cfg = null, A = null;

  /* ---------- config (encrypted with the family key, like the tree data) ---------- */
  function idb(name, ver, up) {
    return new Promise((res, rej) => { const r = indexedDB.open(name, ver); r.onupgradeneeded = () => up(r.result); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  }
  const famDb = () => idb('family-app', 1, d => d.createObjectStore('kv'));
  const outDb = () => idb('family-suggest', 1, d => d.createObjectStore('out', { keyPath: 'sid' }));
  function tx(db, store, mode, fn) {
    return new Promise((res, rej) => { const t = db.transaction(store, mode); const q = fn(t.objectStore(store)); t.oncomplete = () => res(q && q.result); t.onerror = () => rej(t.error); });
  }
  async function loadCfg() {
    try {
      const raw = await tx(await famDb(), 'kv', 'readonly', s => s.get('key'));
      if (!raw) return null;
      const r = await fetch('inbox.bin', { cache: 'no-cache' });
      if (!r.ok) return null;
      const u = new Uint8Array(await r.arrayBuffer());
      const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
      const c = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u.slice(0, 12) }, key, u.slice(12))));
      return c && c.projectId && c.apiKey && c.publicKey ? c : null;
    } catch (e) { return null; }
  }
  const owner = () => (cfg && cfg.owner) || 'Vanessa';

  /* ---------- my suggestions (kept on this device) ---------- */
  const sent = () => { try { return JSON.parse(localStorage.getItem(SENT_KEY) || '[]'); } catch (e) { return []; } };
  const saveSent = l => { try { localStorage.setItem(SENT_KEY, JSON.stringify(l.slice(-300))); } catch (e) {} updateBtn(); };
  const decided = sid => (cfg && cfg.decided && cfg.decided[sid]) || null;
  const pendingFor = (k, id) => sent().filter(x => x[k] === id && !decided(x.sid));
  const myName = () => { try { return localStorage.getItem(NAME_KEY) || ''; } catch (e) { return ''; } };

  /* ---------- encryption + sending ---------- */
  const rid = () => { const a = crypto.getRandomValues(new Uint8Array(24)); const c = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'; return Array.from(a, x => c[x % 62]).join(''); };
  async function seal(sid, obj, files) {
    const pub = await crypto.subtle.importKey('raw', b64d(cfg.publicKey), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    const eph = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'ECDH', public: pub }, eph.privateKey, 256);
    const epk = new Uint8Array(await crypto.subtle.exportKey('raw', eph.publicKey));
    const hk = await crypto.subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
    const key = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: epk, info: te.encode('albero-inbox-v1') }, hk, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
    const parts = []; obj.files = [];
    for (let i = 0; i < files.length; i++) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ct = b64e(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(sid + '_' + i) }, key, await files[i].arrayBuffer()));
      const n = Math.ceil(ct.length / CHUNK);
      for (let j = 0; j < n; j++) parts.push({ id: sid + '_' + i + '_' + j, d: ct.slice(j * CHUNK, (j + 1) * CHUNK) });
      obj.files.push({ iv: b64e(iv), parts: n, type: files[i].type || 'image/jpeg' });
    }
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(sid) }, key, te.encode(JSON.stringify(obj)));
    return { sid, env: { v: 1, epk: b64e(epk), iv: b64e(iv), ct: b64e(ct), n: parts.length }, parts };
  }
  const base = () => (cfg.base || 'https://firestore.googleapis.com/v1') + '/projects/' + encodeURIComponent(cfg.projectId) + '/databases/(default)/documents/';
  async function put(col, id, fields) {
    const r = await fetch(base() + col + '?documentId=' + encodeURIComponent(id) + '&key=' + encodeURIComponent(cfg.apiKey),
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fields }) });
    if (r.ok || r.status === 409) return;          // 409: already there from an earlier try
    const e = new Error('http ' + r.status); e.status = r.status; throw e;
  }
  async function deliver(item) {
    for (const p of item.parts) await put('parts', p.id, { d: { stringValue: p.d } });
    const e = item.env;
    await put('inbox', item.sid, { v: { integerValue: '1' }, epk: { stringValue: e.epk }, iv: { stringValue: e.iv }, ct: { stringValue: e.ct }, n: { integerValue: String(e.n) } });
  }
  let flushing = null;
  function flush() {
    if (!cfg) return Promise.resolve();
    if (!flushing) flushing = (async () => {
      try {
        const db = await outDb();
        const items = await tx(db, 'out', 'readonly', s => s.getAll());
        for (const it of items || []) {
          try {
            await deliver(it);
            await tx(db, 'out', 'readwrite', s => s.delete(it.sid));
            saveSent(sent().map(x => x.sid === it.sid ? { ...x, state: 'sent' } : x));
          } catch (e) { if (e.status && e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429) { it.err = e.status; } break; }
        }
      } catch (e) {}
    })().finally(() => { flushing = null; });
    return flushing;
  }
  async function submit(kind, data, rec, files = []) {
    const by = (data.by || '').trim();
    try { localStorage.setItem(NAME_KEY, by); } catch (e) {}
    const sid = rid();
    const obj = { v: 1, kind, by, at: Date.now(), build: (document.documentElement.innerHTML.match(/<!-- build (\d+) -->/) || [])[1] || '', ...data };
    const item = await seal(sid, obj, files);
    await tx(await outDb(), 'out', 'readwrite', s => s.put(item));
    saveSent(sent().concat([{ sid, kind, at: obj.at, state: 'queued', ...rec }]));
    await flush();
    const ok = sent().find(x => x.sid === sid).state === 'sent';
    A.toast(ok ? 'Thanks! ' + owner() + ' will review this.' : 'Saved on this device. It will be sent when you’re back online.');
  }
  window.addEventListener('online', () => flush());

  /* ---------- small UI helpers ---------- */
  const h = (...a) => A.h(...a);
  const personName = id => A.full(A.people()[id]);
  const LBL = { given: 'First name', surname: 'Surname', nickname: 'Nickname', born: 'Born', died: 'Died', place: 'Place' };
  const HINT = { given: 'e.g. Lucia', born: 'Year or date, e.g. 1921', died: 'Year or date. Leave empty if living', place: 'e.g. Montona', nickname: 'Optional' };
  function field(fm, label, name, val, ph, area) {
    const l = h('label', '', fm); h('span', '', l, label);
    const i = h(area ? 'textarea' : 'input', '', l); if (area) i.rows = 4; i.name = name; i.value = val || ''; if (ph) i.placeholder = ph; return i;
  }
  function shell(id, title, intro) {
    A.setEditing(id);
    const b = document.getElementById('cardBody'); b.textContent = '';
    h('h2', '', b, title); if (intro) h('p', 'meta', b, intro);
    const fm = h('form', 'efm', b);
    return { b, fm, back: () => A.renderCard(id) };
  }
  function footer(fm, onBack, label) {
    const nm = field(fm, 'Your name', 'by', myName(), 'So ' + owner() + ' knows who sent it');
    nm.required = true; nm.autocomplete = 'name';
    h('p', 'hint', fm, owner() + ' reviews every suggestion before it appears in the tree.');
    const row = h('div', 'row', fm);
    const sv = h('button', 'btn pri', row, label || 'Send to ' + owner()); sv.type = 'submit';
    const cn = h('button', 'btn', row, 'Cancel'); cn.type = 'button'; cn.onclick = onBack;
    return { nm, sv };
  }
  function wire(fm, sv, go, after) {
    fm.onsubmit = async e => {
      e.preventDefault();
      if (!fm.elements.by.value.trim()) { A.toast('Add your name first.'); fm.elements.by.focus(); return; }
      sv.disabled = true; const t = sv.textContent; sv.textContent = 'Sending…';
      try { const r = await go(fm.elements.by.value.trim()); if (r === false) { sv.disabled = false; sv.textContent = t; return; } after(); }
      catch (err) { sv.disabled = false; sv.textContent = t; A.toast('Couldn’t prepare that. Try again.'); }
    };
  }
  const val = (fm, n) => (fm.elements[n] ? fm.elements[n].value.trim() : '');
  const cut = (s, n) => String(s || '').trim().slice(0, n);

  /* ---------- person forms ---------- */
  function formEdit(id) {
    const p = A.people()[id];
    const { fm, back } = shell(id, 'Suggest an edit for ' + personName(id), 'Change only what you know. Leave the rest as it is.');
    const before = {};
    Object.keys(LBL).forEach(k => { const v = p[k] && p[k] !== '?' ? p[k] : ''; before[k] = v; field(fm, LBL[k], k, v, HINT[k]); });
    field(fm, 'How do you know? (optional)', 'why', '', 'e.g. It’s on her birth certificate', true);
    const { sv } = footer(fm, back);
    wire(fm, sv, by => {
      const fields = {};
      Object.keys(LBL).forEach(k => { const v = cut(val(fm, k), 200); if (v !== before[k]) fields[k] = v; });
      if (!Object.keys(fields).length) { A.toast('Nothing has changed yet.'); return false; }
      return submit('edit', { by, person: id, personName: personName(id), fields, before, why: cut(val(fm, 'why'), 2000) }, { person: id, label: 'Edit details of ' + personName(id) });
    }, back);
    setTimeout(() => fm.elements.given.focus(), 0);
  }
  function formNote(id) {
    const { fm, back } = shell(id, 'Add a memory about ' + personName(id), 'A story, a habit, where they lived or worked, anything you remember.');
    const t = field(fm, 'Story or memory', 'text', '', 'What do you remember?', true); t.rows = 7; t.required = true;
    field(fm, 'Where does it come from? (optional)', 'source', '', 'e.g. Nonna told me this');
    const { sv } = footer(fm, back);
    wire(fm, sv, by => submit('note', { by, person: id, personName: personName(id), text: cut(val(fm, 'text'), 4000), source: cut(val(fm, 'source'), 300) },
      { person: id, label: 'Memory about ' + personName(id) }), back);
    setTimeout(() => t.focus(), 0);
  }
  function formAdd(id) {
    const p = A.people()[id], who = p.given && p.given !== '?' ? p.given : personName(id);
    const { fm, back } = shell(id, 'Add a relative of ' + personName(id), 'Fill in what you know. Anything can be left empty.');
    const l = h('label', '', fm); h('span', '', l, 'Who are they to ' + who + '?');
    const rel = h('select', '', l); rel.name = 'rel';
    [['child', who + '’s child'], ['parent', who + '’s parent'], ['partner', who + '’s husband, wife or partner']].forEach(([k, t]) => { h('option', '', rel, t).value = k; });
    const ol = h('label', '', fm); h('span', '', ol, 'Other parent'); const other = h('select', '', ol); other.name = 'other';
    const us = Object.entries(A.unions()).filter(([k, u]) => (u.partners || []).includes(id));
    us.forEach(([k, u]) => { h('option', '', other, (u.partners || []).filter(x => x !== id && A.people()[x]).map(personName).join(' & ') || 'Not known').value = k; });
    h('option', '', other, 'Someone else, or I don’t know').value = '';
    const sync = () => { ol.style.display = rel.value === 'child' && us.length ? '' : 'none'; fm.elements.surname.placeholder = rel.value === 'child' && p.surname ? 'e.g. ' + p.surname : ''; };
    Object.keys(LBL).forEach(k => field(fm, LBL[k], k, '', HINT[k]));
    field(fm, 'Notes', 'text', '', 'Stories, memories, or where this comes from (e.g. “Nonna told me”)', true);
    rel.onchange = sync; sync();
    const { sv } = footer(fm, back);
    wire(fm, sv, by => {
      const fields = {}; Object.keys(LBL).forEach(k => { const v = cut(val(fm, k), 200); if (v) fields[k] = v; });
      if (!fields.given && !fields.surname) { A.toast('Add at least a first name or a surname.'); return false; }
      const nm = [fields.given, fields.surname].filter(Boolean).join(' ');
      return submit('add', { by, person: id, personName: personName(id), rel: rel.value, other: rel.value === 'child' ? other.value : '', fields, text: cut(val(fm, 'text'), 4000) },
        { person: id, label: 'New ' + rel.value + ' of ' + personName(id) + ': ' + nm });
    }, back);
    setTimeout(() => fm.elements.given.focus(), 0);
  }
  function formFlag(id) {
    const { b, fm, back } = shell(id, 'Something wrong with ' + personName(id) + '?');
    const l = h('label', '', fm); h('span', '', l, 'What’s the problem?');
    const sel = h('select', '', l); sel.name = 'issue';
    [['wrong', 'Some information is wrong'], ['duplicate', 'This person appears twice in the tree'], ['other', 'Something else']].forEach(([k, t]) => { h('option', '', sel, t).value = k; });
    const dl = h('div', 'search', fm); dl.style.width = '100%'; const q = h('input', '', dl); q.placeholder = 'Who is the other copy? Search by name…'; const rs = h('div', 'results', dl);
    const picked = h('p', 'meta', fm, ''); let dup = null;
    A.wireSearch(q, rs, x => { dup = x; picked.textContent = 'Same person as: ' + personName(x); });
    const sync = () => { const on = sel.value === 'duplicate'; dl.style.display = on ? '' : 'none'; picked.style.display = on ? '' : 'none'; };
    sel.onchange = sync; sync();
    const t = field(fm, 'Tell ' + owner() + ' more', 'text', '', 'What’s wrong, and what should it say?', true); t.required = true;
    const { sv } = footer(fm, back);
    wire(fm, sv, by => submit('flag', { by, person: id, personName: personName(id), issue: sel.value, dup: sel.value === 'duplicate' ? dup : null, text: cut(val(fm, 'text'), 4000) },
      { person: id, label: 'Problem reported on ' + personName(id) }), back);
  }

  /* ---------- photos ---------- */
  let fileIn = null;
  function pickPhoto(ppl) {
    if (!fileIn) { fileIn = document.createElement('input'); fileIn.type = 'file'; fileIn.accept = 'image/*'; fileIn.hidden = true; document.body.appendChild(fileIn); }
    fileIn.value = '';
    fileIn.onchange = () => { const f = fileIn.files[0]; if (f) photoForm(f, ppl); };
    fileIn.click();
  }
  // Click on a face to tag it. Picks someone in the tree, or keeps a typed name.
  function tagger(pic, im, list, onChange) {
    if (pic.dataset.tagger) return null; pic.dataset.tagger = '1';
    pic.classList.add('edit');
    const clear = () => pic.querySelectorAll('.pop').forEach(n => n.remove());
    const draw = () => {
      pic.querySelectorAll('.tg.tmp').forEach(n => n.remove());
      list.forEach((t, i) => {
        const d = h('div', 'tg tmp new', pic); d.style.left = t.x * 100 + '%'; d.style.top = t.y * 100 + '%'; h('i', '', d);
        h('span', '', d, t.id ? personName(t.id) : t.name);
        const x = h('b', 'tx', d, '×'); x.title = 'Remove'; x.onclick = e => { e.stopPropagation(); list.splice(i, 1); draw(); onChange(); };
      });
    };
    pic.addEventListener('click', e => {
      if (e.target.closest('.tg,.pop')) return; clear();
      const r = im.getBoundingClientRect(); const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
      if (x < 0 || x > 1 || y < 0 || y > 1) return;
      const pop = h('div', 'pop', pic); pop.style.left = x * 100 + '%'; pop.style.top = y * 100 + '%';
      const inp = h('input', '', pop); inp.placeholder = 'Who is this?'; inp.setAttribute('aria-label', 'Who is this?');
      const rs = h('div', 'results', pop);
      const add = h('button', 'btn', pop, ''); add.type = 'button'; add.style.cssText = 'width:100%;margin-top:4px;height:auto;min-height:40px;white-space:normal'; add.hidden = true;
      const put = t => { list.push({ ...t, x: +x.toFixed(4), y: +y.toFixed(4) }); pop.remove(); draw(); onChange(); };
      inp.addEventListener('input', () => { const v = inp.value.trim(); add.hidden = !v; add.textContent = 'Not in the tree? Tag as “' + v + '”'; });
      inp.addEventListener('keydown', ev => { if (ev.key === 'Escape') { ev.stopPropagation(); pop.remove(); } });
      add.onclick = ev => { ev.stopPropagation(); put({ name: inp.value.trim().slice(0, 80) }); };
      A.wireSearch(inp, rs, id => put({ id }), true);
      setTimeout(() => inp.focus(), 0);
    });
    draw();
    return { draw };
  }
  function sheet(title) {
    const ov = A.ov; ov.textContent = ''; ov.classList.add('on');
    const x = h('button', 'btn x', ov, 'Close'); x.onclick = A.closeOv;
    const s = h('div', 'sheet', ov); h('h2', '', s, title); return s;
  }
  async function photoForm(file, ppl) {
    let big;
    try { big = await A.shrink(file, 1600, 0.85); } catch (e) { A.toast('Couldn’t open that picture. Try a JPEG or PNG.'); return; }
    const s = sheet('Add a photo');
    h('p', 'meta', s, 'Click on each face to say who it is. ' + owner() + ' will review the photo before it’s added.');
    const pic = h('div', 'pic sm', s); const im = h('img', '', pic); im.alt = ''; im.src = URL.createObjectURL(big);
    const tags = [];
    const who = h('div', 'chips', s);
    const sync = () => { who.textContent = ''; ppl.filter(x => !tags.some(t => t.id === x)).forEach(x => A.chip(who, x, () => { ppl = ppl.filter(y => y !== x); sync(); })); };
    tagger(pic, im, tags, sync); sync();
    const fm = h('form', 'efm', s);
    field(fm, 'Caption', 'caption', '', 'Who, where, what’s happening', true).rows = 2;
    field(fm, 'Year or date', 'date', '', 'e.g. 1958 or summer 1960');
    const { sv } = footer(fm, A.closeOv);
    wire(fm, sv, by => {
      const tg = tags.map(t => t.id ? { id: t.id, x: t.x, y: t.y } : { name: t.name, x: t.x, y: t.y });
      return submit('photo', { by, caption: cut(val(fm, 'caption'), 500), date: cut(val(fm, 'date'), 40), tags: tg, people: ppl.slice(), file: 0 },
        { photo: null, person: ppl[0] || null, label: 'New photo' + (val(fm, 'caption') ? ': ' + cut(val(fm, 'caption'), 60) : '') }, [big]);
    }, A.closeOv);
  }
  function photoHook(pid, c) {
    if (!cfg) return;
    const sd = c.sd, f = c.f;
    const pend = pendingFor('photo', pid);
    h('h4', '', sd, 'Help with this photo');
    if (pend.length) h('p', 'pend', sd, pend.length + (pend.length > 1 ? ' suggestions' : ' suggestion') + ' waiting for ' + owner());
    const row = h('div', 'row', sd);
    const tb = h('button', 'btn', row, 'Tag someone');
    const cb = h('button', 'btn', row, 'Suggest caption or year');
    const inPhoto = (f.people || []).filter(x => A.people()[x]);
    let ab = null; if (inPhoto.length) ab = h('button', 'btn', row, 'Use as profile picture');
    const area = h('div', '', sd);
    tb.onclick = () => {
      area.textContent = ''; h('p', 'hint', area, 'Click on a face in the photo, then pick who it is.');
      const list = []; const fm = h('form', 'efm', area);
      const { sv } = footer(fm, () => A.renderLb(), 'Send tags');
      sv.disabled = true;
      tagger(c.pic, c.im, list, () => { sv.disabled = !list.length; sv.textContent = list.length ? 'Send ' + list.length + (list.length > 1 ? ' tags' : ' tag') : 'Send tags'; });
      wire(fm, sv, by => submit('tag', { by, photo: pid, tags: list.map(t => t.id ? { id: t.id, x: t.x, y: t.y } : { name: t.name, x: t.x, y: t.y }) },
        { photo: pid, label: 'Tags on a photo' + (f.caption ? ': ' + cut(f.caption, 50) : '') }), () => A.renderLb());
    };
    cb.onclick = () => {
      area.textContent = ''; const fm = h('form', 'efm', area);
      field(fm, 'Caption', 'caption', f.caption || '', 'Who, where, what’s happening', true).rows = 3;
      field(fm, 'Year or date', 'date', f.date || '', 'e.g. 1958');
      field(fm, 'How do you know? (optional)', 'why', '');
      const { sv } = footer(fm, () => A.renderLb());
      wire(fm, sv, by => {
        const d = {}; if (val(fm, 'caption') !== (f.caption || '')) d.caption = cut(val(fm, 'caption'), 500); if (val(fm, 'date') !== (f.date || '')) d.date = cut(val(fm, 'date'), 40);
        if (!Object.keys(d).length) { A.toast('Nothing has changed yet.'); return false; }
        return submit('photoinfo', { by, photo: pid, ...d, before: { caption: f.caption || '', date: f.date || '' }, why: cut(val(fm, 'why'), 1000) }, { photo: pid, label: 'Caption for a photo' });
      }, () => A.renderLb());
    };
    if (ab) ab.onclick = () => {
      area.textContent = ''; h('p', 'hint', area, 'Whose profile picture should this be?');
      const fm = h('form', 'efm', area); let who = null;
      const r2 = h('div', 'row', fm);
      inPhoto.forEach(x => { const b = h('button', 'btn', r2, personName(x)); b.type = 'button'; b.onclick = () => { who = x; r2.querySelectorAll('.btn').forEach(y => y.classList.toggle('pri', y === b)); }; });
      const { sv } = footer(fm, () => A.renderLb());
      wire(fm, sv, by => { if (!who) { A.toast('Pick a person first.'); return false; }
        return submit('avatar', { by, person: who, personName: personName(who), photo: pid }, { person: who, photo: pid, label: 'Profile picture for ' + personName(who) }); }, () => A.renderLb());
    };
  }

  /* ---------- my suggestions ---------- */
  const STATE = { a: 'Approved', p: 'Partly approved', r: 'Not used', h: 'Handled' };
  function mine() {
    const s = sheet('My suggestions');
    const l = sent().slice().reverse();
    if (!l.length) { h('div', 'empty', s, 'You haven’t sent anything yet. Open a person or a photo to suggest a change.'); return; }
    h('p', 'meta', s, 'Only you can see this list. It lives on this device.');
    l.forEach(x => {
      const c = h('div', 'sg', s); const t = h('div', 'sgh', c); h('b', '', t, x.label || 'Suggestion');
      h('span', 'meta', t, new Date(x.at).toLocaleDateString());
      const d = decided(x.sid);
      h('span', 'badge' + (d === 'r' ? ' no' : ''), t, d ? STATE[d] || 'Decided' : x.state === 'queued' ? 'Not sent yet' : 'Waiting for ' + owner());
      if (x.person && A.people()[x.person]) { const o = h('button', 'btn', c, 'Open ' + personName(x.person)); o.style.height = '32px'; o.onclick = () => { A.closeOv(); A.select(x.person); }; }
    });
    if (l.some(x => x.state === 'queued')) { const r = h('button', 'btn pri', s, 'Try sending again'); r.style.marginTop = '8px'; r.onclick = async () => { r.disabled = true; await flush(); mine(); }; }
  }
  function updateBtn() {
    const b = document.getElementById('mine'); if (!b) return;
    const n = sent().filter(x => !decided(x.sid)).length;
    b.querySelector('span').textContent = n ? String(n) : '';
  }

  /* ---------- who is looking: the tree opens on their family ---------- */
  const ME_KEY = 'fam-me';
  const chosen = () => { try { return localStorage.getItem(ME_KEY); } catch (e) { return null; } };
  function becomeMe(id) {
    try { localStorage.setItem(ME_KEY, id); if (!myName()) localStorage.setItem(NAME_KEY, personName(id)); } catch (e) {}
    A.closeOv(); A.setMe(id);
    A.toast('The tree now opens on your family, ' + (A.people()[id].given || personName(id)) + '.');
  }
  function meRow(id, b) {
    const c = chosen();
    if (id === A.me() && c === id) { h('p', 'hint', b, 'This is you. The tree opens on your family.'); return; }
    if (id === A.me()) return;
    const bt = h('button', 'btn', b, 'This is me'); bt.title = 'Open the tree on this person’s family every time';
    bt.style.cssText = 'height:32px;font-size:13px;margin-top:16px';
    bt.onclick = () => becomeMe(id);
  }
  function askWho() {
    const s = sheet('Who are you?');
    s.closest('.ov').querySelector('.x').onclick = () => { try { localStorage.setItem(ME_KEY, '-'); } catch (e) {} A.closeOv(); };
    h('p', 'meta', s, 'Find your name so the tree opens on your own family. You only do this once on this device.');
    const box = h('div', 'search', s); box.style.cssText = 'width:100%;margin-top:14px';
    const q = h('input', '', box); q.placeholder = 'Type your name…'; q.setAttribute('aria-label', 'Your name');
    const rs = h('div', 'results', box);
    A.wireSearch(q, rs, id => becomeMe(id));
    const row = h('div', 'row', s); row.style.marginTop = '16px';
    const sk = h('button', 'btn', row, 'I’m not in the tree / skip');
    sk.onclick = () => { try { localStorage.setItem(ME_KEY, '-'); } catch (e) {} A.closeOv(); };
    h('p', 'hint', s, 'You can change it any time with “This is me” on someone’s card.');
    setTimeout(() => q.focus(), 50);
  }

  /* ---------- hooks into the tree page ---------- */
  window.__hooks = {
    card(id, b) {
      if (!A || !A.people()[id]) return;
      meRow(id, b);
      if (!cfg) return;
      const p = A.people()[id], who = p.given && p.given !== '?' ? p.given : personName(id);
      const pend = pendingFor('person', id);
      if (pend.length) { const hd = b.querySelector('.hd'); const pp = h('p', 'pend', null, pend.length + (pend.length > 1 ? ' suggestions' : ' suggestion') + ' waiting for ' + owner()); hd ? hd.after(pp) : b.prepend(pp); }
      const box = h('div', 'sgx', b);
      h('h3', '', box, 'Know something about ' + who + '?');
      const row = h('div', 'row', box);
      [['Suggest an edit', formEdit], ['Add a memory', formNote], ['Add a relative', formAdd], ['Add a photo', () => pickPhoto([id])], ['Something’s wrong', formFlag]]
        .forEach(([t, fn]) => { const bt = h('button', 'btn', row, t); bt.onclick = () => fn(id); });
      h('p', 'hint', box, 'Nothing changes until ' + owner() + ' approves it.');
    },
    photo: photoHook,
    gallery(top) { if (!cfg) return; const a = h('button', 'btn pri', top, '+ Add a photo'); a.onclick = () => pickPhoto([]); }
  };

  const CSS = '.sgx{margin-top:22px;padding-top:6px;border-top:1px solid var(--edge)}.sgx .row{gap:6px}' +
    '.pend{display:inline-block;font-size:12.5px;font-weight:600;color:var(--acc);background:var(--acc2);border-radius:999px;padding:4px 11px;margin:0 0 10px}' +
    '.side .efm{margin-top:8px}.side .row{gap:6px}';
  document.addEventListener('DOMContentLoaded', () => {
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    window.__appReady.then(async () => {
      A = window.__api; if (!A) return;
      const c = chosen(); if (c === null || (c !== '-' && !A.people()[c])) setTimeout(askWho, 400);
      cfg = await loadCfg();
      if (!cfg) return;
      const g = document.getElementById('gal');
      const b = document.createElement('button'); b.className = 'btn'; b.id = 'mine'; b.title = 'Suggestions you sent';
      b.append('My suggestions '); const sp = document.createElement('span'); sp.className = 'mono'; b.append(sp);
      g.after(b); b.onclick = mine; updateBtn();
      flush();
      const cur = A.selected && A.selected(); if (cur && document.getElementById('card').classList.contains('on')) A.renderCard(cur);
    });
  });
})();
