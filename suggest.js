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
    const av = kind === 'avatar' || data.avatarFor;
    A.toast(ok ? (av ? 'Grazie! La nuova foto profilo arriverà a tutti entro un giorno.' : 'Grazie! ' + owner() + ' lo guarderà.') : 'Salvato su questo dispositivo. Verrà inviato quando torni online.');
  }
  window.addEventListener('online', () => flush());

  /* ---------- small UI helpers ---------- */
  const h = (...a) => A.h(...a);
  const personName = id => A.full(A.people()[id]);
  const LBL = { given: 'Nome', surname: 'Cognome', nickname: 'Soprannome', born: 'Nato/a', died: 'Morto/a', place: 'Luogo' };
  const HINT = { given: 'es. Lucia', born: 'Anno o data, es. 1921', died: 'Anno o data. Lascia vuoto se è vivo/a', place: 'es. Montona', nickname: 'Facoltativo' };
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
  function footer(fm, onBack, label, hint) {
    const nm = field(fm, 'Il tuo nome', 'by', myName(), 'Così ' + owner() + ' sa chi l’ha mandato');
    nm.required = true; nm.autocomplete = 'name';
    const hp = h('p', 'hint', fm, hint || owner() + ' controlla ogni suggerimento prima che compaia nell’albero.');
    const row = h('div', 'row', fm);
    const sv = h('button', 'btn pri', row, label || 'Invia a ' + owner()); sv.type = 'submit'; sv.hintEl = hp;
    const cn = h('button', 'btn', row, 'Annulla'); cn.type = 'button'; cn.onclick = onBack;
    return { nm, sv };
  }
  function wire(fm, sv, go, after) {
    fm.onsubmit = async e => {
      e.preventDefault();
      if (!fm.elements.by.value.trim()) { A.toast('Scrivi prima il tuo nome.'); fm.elements.by.focus(); return; }
      sv.disabled = true; const t = sv.textContent; sv.textContent = 'Invio…';
      try { const r = await go(fm.elements.by.value.trim()); if (r === false) { sv.disabled = false; sv.textContent = t; return; } after(); }
      catch (err) { sv.disabled = false; sv.textContent = t; A.toast('Qualcosa non ha funzionato. Riprova.'); }
    };
  }
  // Period (decade) dropdown plus an optional exact date; typing a year picks the decade.
  function periodFields(fm, cur, date) {
    const l = h('label', '', fm); h('span', '', l, 'Periodo (più o meno)');
    const sel = A.decSelect(l, cur); sel.name = 'decade';
    const d = field(fm, 'Data precisa (se la ricordi)', 'date', date, 'es. 12/06/1958 o estate 1982');
    d.addEventListener('input', () => { const x = A.decOf({ date: d.value }); if (x != null) sel.value = String(x); });
    return { get: () => (sel.value ? +sel.value : null) };
  }
  const val = (fm, n) => (fm.elements[n] ? fm.elements[n].value.trim() : '');
  const cut = (s, n) => String(s || '').trim().slice(0, n);

  /* ---------- person forms ---------- */
  function formEdit(id) {
    const p = A.people()[id];
    const { fm, back } = shell(id, 'Correggi i dati di ' + personName(id), 'Cambia solo quello che sai. Il resto lascialo com’è.');
    const before = {};
    Object.keys(LBL).forEach(k => { const v = p[k] && p[k] !== '?' ? p[k] : ''; before[k] = v; field(fm, LBL[k], k, v, HINT[k]); });
    field(fm, 'Come lo sai? (facoltativo)', 'why', '', 'es. È scritto sul certificato di nascita', true);
    const { sv } = footer(fm, back);
    wire(fm, sv, by => {
      const fields = {};
      Object.keys(LBL).forEach(k => { const v = cut(val(fm, k), 200); if (v !== before[k]) fields[k] = v; });
      if (!Object.keys(fields).length) { A.toast('Non hai ancora cambiato niente.'); return false; }
      return submit('edit', { by, person: id, personName: personName(id), fields, before, why: cut(val(fm, 'why'), 2000) }, { person: id, label: 'Dati di ' + personName(id) });
    }, back);
    setTimeout(() => fm.elements.given.focus(), 0);
  }
  function formNote(id) {
    const { fm, back } = shell(id, 'Un ricordo di ' + personName(id), 'Una storia, un’abitudine, dove viveva o lavorava, qualsiasi cosa ricordi.');
    const t = field(fm, 'Storia o ricordo', 'text', '', 'Cosa ricordi?', true); t.rows = 7; t.required = true;
    field(fm, 'Da dove viene? (facoltativo)', 'source', '', 'es. Me l’ha raccontato la nonna');
    const { sv } = footer(fm, back);
    wire(fm, sv, by => submit('note', { by, person: id, personName: personName(id), text: cut(val(fm, 'text'), 4000), source: cut(val(fm, 'source'), 300) },
      { person: id, label: 'Ricordo di ' + personName(id) }), back);
    setTimeout(() => t.focus(), 0);
  }
  function formAdd(id) {
    const p = A.people()[id], who = p.given && p.given !== '?' ? p.given : personName(id);
    const { fm, back } = shell(id, 'Aggiungi un parente di ' + personName(id), 'Scrivi quello che sai. Tutto il resto può restare vuoto.');
    const l = h('label', '', fm); h('span', '', l, 'Chi è per ' + who + '?');
    const rel = h('select', '', l); rel.name = 'rel';
    [['child', 'Figlio o figlia di ' + who], ['parent', 'Genitore di ' + who], ['partner', 'Marito, moglie o compagno/a di ' + who]].forEach(([k, t]) => { h('option', '', rel, t).value = k; });
    const ol = h('label', '', fm); h('span', '', ol, 'L’altro genitore'); const other = h('select', '', ol); other.name = 'other';
    const us = Object.entries(A.unions()).filter(([k, u]) => (u.partners || []).includes(id));
    us.forEach(([k, u]) => { h('option', '', other, (u.partners || []).filter(x => x !== id && A.people()[x]).map(personName).join(' & ') || 'Non si sa').value = k; });
    h('option', '', other, 'Qualcun altro, o non lo so').value = '';
    const sync = () => { ol.style.display = rel.value === 'child' && us.length ? '' : 'none'; fm.elements.surname.placeholder = rel.value === 'child' && p.surname ? 'es. ' + p.surname : ''; };
    Object.keys(LBL).forEach(k => field(fm, LBL[k], k, '', HINT[k]));
    field(fm, 'Note', 'text', '', 'Storie, ricordi, o da dove lo sai (es. “me l’ha detto la nonna”)', true);
    rel.onchange = sync; sync();
    const { sv } = footer(fm, back);
    wire(fm, sv, by => {
      const fields = {}; Object.keys(LBL).forEach(k => { const v = cut(val(fm, k), 200); if (v) fields[k] = v; });
      if (!fields.given && !fields.surname) { A.toast('Scrivi almeno un nome o un cognome.'); return false; }
      const nm = [fields.given, fields.surname].filter(Boolean).join(' ');
      return submit('add', { by, person: id, personName: personName(id), rel: rel.value, other: rel.value === 'child' ? other.value : '', fields, text: cut(val(fm, 'text'), 4000) },
        { person: id, label: ({ child: 'Nuovo figlio/a', parent: 'Nuovo genitore', partner: 'Nuovo partner' }[rel.value] || 'Nuovo parente') + ' di ' + personName(id) + ': ' + nm });
    }, back);
    setTimeout(() => fm.elements.given.focus(), 0);
  }
  function formFlag(id) {
    const { b, fm, back } = shell(id, 'Qualcosa non va su ' + personName(id) + '?');
    const l = h('label', '', fm); h('span', '', l, 'Qual è il problema?');
    const sel = h('select', '', l); sel.name = 'issue';
    [['wrong', 'Qualche informazione è sbagliata'], ['duplicate', 'Questa persona è due volte nell’albero'], ['other', 'Altro']].forEach(([k, t]) => { h('option', '', sel, t).value = k; });
    const dl = h('div', 'search', fm); dl.style.width = '100%'; const q = h('input', '', dl); q.placeholder = 'Dov’è l’altra copia? Cerca per nome…'; const rs = h('div', 'results', dl);
    const picked = h('p', 'meta', fm, ''); let dup = null;
    A.wireSearch(q, rs, x => { dup = x; picked.textContent = 'Stessa persona di: ' + personName(x); });
    const sync = () => { const on = sel.value === 'duplicate'; dl.style.display = on ? '' : 'none'; picked.style.display = on ? '' : 'none'; };
    sel.onchange = sync; sync();
    const t = field(fm, 'Spiega a ' + owner(), 'text', '', 'Cosa è sbagliato, e cosa dovrebbe dire?', true); t.required = true;
    const { sv } = footer(fm, back);
    wire(fm, sv, by => submit('flag', { by, person: id, personName: personName(id), issue: sel.value, dup: sel.value === 'duplicate' ? dup : null, text: cut(val(fm, 'text'), 4000) },
      { person: id, label: 'Problema su ' + personName(id) }), back);
  }

  /* ---------- photos ---------- */
  let fileIn = null;
  function pickPhoto(ppl, avatarFor) {
    if (!fileIn) { fileIn = document.createElement('input'); fileIn.type = 'file'; fileIn.accept = 'image/*'; fileIn.hidden = true; document.body.appendChild(fileIn); }
    fileIn.value = '';
    fileIn.onchange = () => { const f = fileIn.files[0]; if (f) photoForm(f, ppl, avatarFor); };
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
        const x = h('b', 'tx', d, '×'); x.title = 'Togli'; x.onclick = e => { e.stopPropagation(); list.splice(i, 1); draw(); onChange(); };
      });
    };
    pic.addEventListener('click', e => {
      if (e.target.closest('.tg,.pop')) return; clear();
      const r = im.getBoundingClientRect(); const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
      if (x < 0 || x > 1 || y < 0 || y > 1) return;
      const pop = h('div', 'pop', pic); pop.style.left = x * 100 + '%'; pop.style.top = y * 100 + '%';
      const inp = h('input', '', pop); inp.placeholder = 'Chi è?'; inp.setAttribute('aria-label', 'Chi è?');
      const rs = h('div', 'results', pop);
      const add = h('button', 'btn', pop, ''); add.type = 'button'; add.style.cssText = 'width:100%;margin-top:4px;height:auto;min-height:40px;white-space:normal'; add.hidden = true;
      const put = t => { list.push({ ...t, x: +x.toFixed(4), y: +y.toFixed(4) }); pop.remove(); draw(); onChange(); };
      inp.addEventListener('input', () => { const v = inp.value.trim(); add.hidden = !v; add.textContent = 'Non è nell’albero? Scrivi “' + v + '”'; });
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
    const x = h('button', 'btn x', ov, 'Chiudi'); x.onclick = A.closeOv;
    const s = h('div', 'sheet', ov); h('h2', '', s, title); return s;
  }
  async function photoForm(file, ppl, avatarFor) {
    let big;
    try { big = await A.shrink(file, 1600, 0.85); } catch (e) { A.toast('Non riesco ad aprire questa foto. Prova con un JPEG o PNG.'); return; }
    const s = sheet('Aggiungi una foto');
    const pic = h('div', 'pic sm', s); const im = h('img', '', pic); im.alt = ''; im.src = URL.createObjectURL(big);
    const th = h('p', 'taghead', s, 'Chi c’è · '); h('span', 'acc', th, 'Tagga persone');
    h('p', 'hint', s, avatarFor ? 'Se vuoi, tocca un volto sulla foto e scrivi il nome.' : 'Tocca un volto sulla foto e scrivi il nome. ' + owner() + ' guarderà la foto prima di aggiungerla.');
    const tags = [];
    tagger(pic, im, tags, () => {});
    const fm = h('form', 'efm', s);
    field(fm, 'Didascalia', 'caption', '', 'Chi, dove, cosa succede', true).rows = 2;
    const dec = periodFields(fm, null, '');
    let avCb = null;
    if (avatarFor && A.people()[avatarFor]) {
      const lb = h('label', 'avopt', fm); avCb = h('input', '', lb); avCb.type = 'checkbox'; avCb.checked = true;
      lb.append(' Usala come foto profilo di ' + personName(avatarFor));
    }
    const { sv } = footer(fm, A.closeOv, avCb ? 'Invia' : null);
    if (avCb) { const upd = () => { sv.hintEl.textContent = avCb.checked ? 'La foto profilo cambia per tutti entro un giorno. ' + owner() + ' deciderà se aggiungerla anche tra le foto.' : owner() + ' controlla ogni suggerimento prima che compaia nell’albero.'; }; avCb.onchange = upd; upd(); }
    wire(fm, sv, by => {
      const av = avCb && avCb.checked ? avatarFor : null;
      const tg = tags.map(t => t.id ? { id: t.id, x: t.x, y: t.y } : { name: t.name, x: t.x, y: t.y });
      return submit('photo', { by, caption: cut(val(fm, 'caption'), 500), date: cut(val(fm, 'date'), 40), decade: dec.get(), tags: tg, people: ppl.slice(), file: 0, ...(av ? { avatarFor: av } : {}) },
        { photo: null, person: ppl[0] || null, label: (av ? 'Foto profilo di ' + personName(av) : 'Foto nuova') + (val(fm, 'caption') ? ': ' + cut(val(fm, 'caption'), 60) : '') }, [big]);
    }, A.closeOv);
  }
  function photoHook(pid, c) {
    if (!cfg) return;
    const sd = c.sd, f = c.f;
    const pend = pendingFor('photo', pid);
    h('h4', '', sd, 'Aiuta con questa foto');
    if (pend.length) h('p', 'pend', sd, pend.length + (pend.length > 1 ? ' suggerimenti in attesa di ' : ' suggerimento in attesa di ') + owner());
    const row = h('div', 'row', sd);
    const tb = h('button', 'btn pri tagbtn', sd, 'Tagga persone'); sd.insertBefore(tb, row);
    const cb = h('button', 'btn', row, 'Didascalia o periodo');
    const area = h('div', '', sd);
    tb.onclick = () => {
      area.textContent = ''; h('p', 'hint', area, 'Tocca un volto sulla foto e scrivi il nome.');
      const list = []; const fm = h('form', 'efm', area);
      const { sv } = footer(fm, () => A.renderLb(), 'Invia i nomi');
      window.__app?.tagMode?.(true);
      sv.disabled = true;
      tagger(c.pic, c.im, list, () => { sv.disabled = !list.length; sv.textContent = list.length ? 'Invia ' + list.length + (list.length > 1 ? ' nomi' : ' nome') : 'Invia i nomi'; });
      wire(fm, sv, by => submit('tag', { by, photo: pid, tags: list.map(t => t.id ? { id: t.id, x: t.x, y: t.y } : { name: t.name, x: t.x, y: t.y }) },
        { photo: pid, label: 'Nomi su una foto' + (f.caption ? ': ' + cut(f.caption, 50) : '') }), () => A.renderLb());
    };
    cb.onclick = () => {
      area.textContent = ''; const fm = h('form', 'efm', area);
      field(fm, 'Didascalia', 'caption', f.caption || '', 'Chi, dove, cosa succede', true).rows = 3;
      const dec = periodFields(fm, A.decOf(f), f.date || '');
      field(fm, 'Come lo sai? (facoltativo)', 'why', '');
      const { sv } = footer(fm, () => A.renderLb());
      wire(fm, sv, by => {
        const d = {}; if (val(fm, 'caption') !== (f.caption || '')) d.caption = cut(val(fm, 'caption'), 500); if (val(fm, 'date') !== (f.date || '')) d.date = cut(val(fm, 'date'), 40);
        if (dec.get() !== A.decOf(f) && dec.get() != null) d.decade = dec.get();
        if (!Object.keys(d).length) { A.toast('Non hai ancora cambiato niente.'); return false; }
        return submit('photoinfo', { by, photo: pid, ...d, before: { caption: f.caption || '', date: f.date || '' }, why: cut(val(fm, 'why'), 1000) }, { photo: pid, label: 'Didascalia o periodo di una foto' });
      }, () => A.renderLb());
    };
  }

  // Tap the big picture on a person's card: suggest one of their photos as profile picture
  function formAvatar(id) {
    const nm = personName(id);
    const s = sheet('Foto profilo di ' + nm);
    const list = (A.photosOf(id) || []).map(x => x[0]).filter(pid => A.photos && A.photos()[pid]);
    const up = h('button', 'btn pri', s, 'Scegli una foto dal telefono'); up.type = 'button'; up.style.margin = '4px 0 14px'; up.onclick = () => pickPhoto([id], id);
    if (!list.length) {
      h('p', 'meta', s, 'Non ci sono ancora foto di ' + nm + ' nell’albero. Scegline una dal telefono.');
      return;
    }
    h('p', 'meta', s, 'Oppure scegli una foto che è già nell’albero. La ritagliamo sul viso e la vedranno tutti entro un giorno.');
    const g = h('div', 'grid avpick', s); let who = null;
    const fm = h('form', 'efm', s);
    const { sv } = footer(fm, A.closeOv, 'Usa questa foto', 'La nuova foto profilo arriverà a tutti entro un giorno, senza aspettare ' + owner() + '.'); sv.disabled = true;
    list.forEach(pid => {
      const f = A.photos()[pid]; const b = h('button', '', g); b.type = 'button';
      const im = h('img', '', b); im.src = A.blob(A.okId(f.thumb) ? f.thumb : f.asset); im.alt = f.caption || ''; im.loading = 'lazy';
      b.onclick = () => { who = pid; g.querySelectorAll('button').forEach(y => y.classList.toggle('on', y === b)); sv.disabled = false; };
    });
    wire(fm, sv, by => { if (!who) { A.toast('Scegli prima una foto.'); return false; }
      return submit('avatar', { by, person: id, personName: nm, photo: who }, { person: id, photo: who, label: 'Foto profilo di ' + nm }); }, A.closeOv);
  }

  /* ---------- my suggestions ---------- */
  const STATE = { a: 'Approvato', p: 'Approvato in parte', r: 'Non usato', h: 'Gestito' };
  function mine() {
    const s = sheet('I miei suggerimenti');
    const l = sent().slice().reverse();
    if (!l.length) { h('div', 'empty', s, 'Non hai ancora mandato niente. Apri una persona o una foto per suggerire qualcosa.'); return; }
    h('p', 'meta', s, 'Solo tu vedi questo elenco. Resta su questo dispositivo.');
    l.forEach(x => {
      const c = h('div', 'sg', s); const t = h('div', 'sgh', c); h('b', '', t, x.label || 'Suggerimento');
      h('span', 'meta', t, new Date(x.at).toLocaleDateString('it-IT'));
      const d = decided(x.sid);
      h('span', 'badge' + (d === 'r' ? ' no' : ''), t, d ? STATE[d] || 'Deciso' : x.state === 'queued' ? 'Non ancora inviato' : 'In attesa di ' + owner());
      if (x.person && A.people()[x.person]) { const o = h('button', 'btn', c, 'Apri ' + personName(x.person)); o.style.height = '32px'; o.onclick = () => { A.closeOv(); A.select(x.person); }; }
    });
    if (l.some(x => x.state === 'queued')) { const r = h('button', 'btn pri', s, 'Riprova a inviare'); r.style.marginTop = '8px'; r.onclick = async () => { r.disabled = true; await flush(); mine(); }; }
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
    A.closeOv(); A.setMe(id); window.__app?.paintWho();
    A.toast('Ciao ' + (A.people()[id].given || personName(id)) + '! L’albero ora si apre sulla tua famiglia.');
  }
  function meRow(id, b) {
    const c = chosen();
    const at = b.querySelector('.acts') || b.querySelector('.hd');
    const put = n => { at ? at.after(n) : b.append(n); return n; };
    if (id === A.me() && c === id) { put(h('p', 'isme', null, 'Sei tu: l’albero parte sempre da te.')); return; }
    if (id === A.me()) return;
    const p = A.people()[id], nm = p.given && p.given !== '?' ? p.given : personName(id);
    const row = put(h('p', 'isme', null, 'Sei tu ' + nm + '? '));
    const a = h('a', '', row, 'Tocca qui'); a.href = '#'; a.setAttribute('role', 'button');
    row.append(': l’albero partirà sempre da te.');
    a.onclick = e => { e.preventDefault(); becomeMe(id); };
  }
  function askWho() {
    const s = sheet('Chi sei?');
    const sx = s.closest('.ov').querySelector('.x'); sx.textContent = 'Salta';
    sx.onclick = () => { try { if (chosen() === null) localStorage.setItem(ME_KEY, '-'); } catch (e) {} A.closeOv(); };
    h('p', 'meta', s, 'Cerca il tuo nome: così l’albero si apre sulla tua famiglia. Lo fai una volta sola su questo dispositivo.');
    const box = h('div', 'search', s); box.style.cssText = 'width:100%;margin-top:14px';
    const q = h('input', '', box); q.placeholder = 'Scrivi il tuo nome…'; q.setAttribute('aria-label', 'Il tuo nome');
    const rs = h('div', 'results', box);
    A.wireSearch(q, rs, id => becomeMe(id));
    const row = h('div', 'row', s); row.style.marginTop = '16px';
    const sk = h('button', 'btn', row, 'Non ci sono nell’albero / salta');
    sk.onclick = () => { try { localStorage.setItem(ME_KEY, '-'); } catch (e) {} A.closeOv(); window.__app?.paintWho(); };
    h('p', 'hint', s, 'Puoi cambiarlo quando vuoi dal cerchio in alto a destra.');
    setTimeout(() => q.focus(), 50);
  }

  /* ---------- hooks into the tree page ---------- */
  window.__suggest = { askWho, mine, avatar: id => cfg && formAvatar(id) };
  window.__hooks = {
    card(id, b) {
      if (!A || !A.people()[id]) return;
      meRow(id, b);
      if (!cfg) return;
      const p = A.people()[id], who = p.given && p.given !== '?' ? p.given : personName(id);
      const pend = pendingFor('person', id);
      if (pend.length) { const hd = b.querySelector('.hd'); const pp = h('p', 'pend', null, pend.length + (pend.length > 1 ? ' suggerimenti in attesa di ' : ' suggerimento in attesa di ') + owner()); hd ? hd.after(pp) : b.prepend(pp); }
      const big = b.querySelector('.hd .big');
      if (big) { big.classList.add('sugav'); big.setAttribute('role', 'button'); big.tabIndex = 0; big.title = 'Cambia la foto profilo';
        big.setAttribute('aria-label', 'Cambia la foto profilo di ' + who); big.onclick = () => formAvatar(id);
        big.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); formAvatar(id); } }; }
      const box = h('div', 'sgx', b);
      h('h3', '', box, 'Sai qualcosa di ' + who + '?');
      h('p', 'hint', box, 'Non cambia niente finché ' + owner() + ' non approva.');
      const list = h('div', 'sgl', box);
      [['Correggi i dati', 'Nome, date, luogo sbagliati o mancanti', 'M4 20h4L18.5 9.5a2.1 2.1 0 0 0-3-3L5 17v3zM13.5 6.5l3 3', formEdit],
       ['Aggiungi un ricordo', 'Una storia, un’abitudine, dove viveva', 'M5 4h14v16l-7-4-7 4z', formNote],
       ['Aggiungi un parente', 'Un genitore, un figlio o un partner', 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21a7 7 0 0 1 14 0M19 8v6M16 11h6', formAdd],
       ['Aggiungi una foto', 'Dal rullino del telefono', 'M4 7h3l2-3h6l2 3h3v13H4zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', () => pickPhoto([id])],
       ['C’è un errore', 'Es. la stessa persona compare due volte', 'M12 3l10 18H2zM12 10v5M12 18v.5', formFlag]]
        .forEach(([t, sub, d, fn]) => {
          const bt = h('button', '', list); bt.type = 'button';
          const ic = h('i', '', bt); ic.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="' + d + '"/></svg>';
          const tx = h('span', '', bt); h('b', '', tx, t); h('small', '', tx, sub); h('em', '', bt, '›');
          bt.onclick = () => fn(id);
        });
    },
    photo: photoHook,
    gallery(top) { if (!cfg) return; const a = h('button', 'btn pri', top, '+ Aggiungi una foto'); a.onclick = () => pickPhoto([]); }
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
      const b = document.createElement('button'); b.className = 'btn'; b.id = 'mine'; b.title = 'I suggerimenti che hai mandato';
      b.append('I miei suggerimenti '); const sp = document.createElement('span'); sp.className = 'mono'; b.append(sp);
      g.after(b); b.onclick = mine; updateBtn();
      flush();
      const cur = A.selected && A.selected(); if (cur && document.getElementById('card').classList.contains('on')) A.renderCard(cur);
    });
  });
})();
