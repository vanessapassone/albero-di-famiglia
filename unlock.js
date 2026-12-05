// Unlock screen for the family tree app.
// The family data (data.bin) and every picture (e/<id>.bin) are encrypted with
// AES-GCM. The key comes from the family password (PBKDF2-SHA256) and is kept
// on this device after the first unlock, so relatives type it only once.
(() => {
  const te = new TextEncoder();
  const b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const norm = pw => pw.trim().replace(/\s+/g, ' ').toLowerCase();

  function idb() {
    return new Promise((res, rej) => {
      const r = indexedDB.open('family-app', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
  }
  async function kv(mode, fn) {
    const db = await idb();
    return new Promise((res, rej) => {
      const tx = db.transaction('kv', mode); const q = fn(tx.objectStore('kv'));
      tx.oncomplete = () => res(q && q.result); tx.onerror = () => rej(tx.error);
    });
  }
  const getRaw = () => kv('readonly', s => s.get('key')).catch(() => null);
  const setRaw = raw => kv('readwrite', s => s.put(raw, 'key'));
  const clearRaw = () => kv('readwrite', s => s.delete('key'));
  const tellSW = () => navigator.serviceWorker && navigator.serviceWorker.controller && navigator.serviceWorker.controller.postMessage('key-changed');

  let meta = null, dataBuf = null;
  async function load() {
    if (!meta) meta = await (await fetch('meta.json', { cache: 'no-cache' })).json();
    if (!dataBuf) dataBuf = new Uint8Array(await (await fetch('data.bin', { cache: 'no-cache' })).arrayBuffer());
  }
  async function openData(raw) {
    const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: dataBuf.slice(0, 12) }, key, dataBuf.slice(12));
    return JSON.parse(new TextDecoder().decode(plain));
  }
  async function derive(pw) {
    const base = await crypto.subtle.importKey('raw', te.encode(norm(pw)), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: b64(meta.salt), iterations: meta.iter }, base, 256);
    return new Uint8Array(bits);
  }

  async function swReady() {
    if (!('serviceWorker' in navigator)) throw new Error('nosw');
    await navigator.serviceWorker.register('sw.js', { scope: './' });
    await navigator.serviceWorker.ready;
    if (navigator.serviceWorker.controller) return;
    await new Promise(res => {
      const t = setTimeout(res, 4000);
      navigator.serviceWorker.addEventListener('controllerchange', () => { clearTimeout(t); res(); }, { once: true });
    });
    if (!navigator.serviceWorker.controller) { location.reload(); await new Promise(() => {}); }
  }

  let resolveReady;
  window.__appReady = new Promise(r => { resolveReady = r; });

  function lockScreen(msg) {
    let el = document.getElementById('lock-screen');
    if (!el) {
      el = document.createElement('div'); el.id = 'lock-screen';
      el.innerHTML = '<form class="lk"><div class="lk-mark" aria-hidden="true"></div><h1>Albero di famiglia</h1>' +
        '<p class="lk-sub">Questo archivio di famiglia è privato. Scrivi la password di famiglia per aprirlo.</p>' +
        '<input id="lk-pw" type="password" autocomplete="current-password" autocapitalize="none" placeholder="Password di famiglia" aria-label="Password di famiglia" required>' +
        '<button class="btn pri" id="lk-go" type="submit">Apri</button><p class="lk-err" id="lk-err" role="alert"></p>' +
        '<p class="lk-foot">Lo fai una volta sola su ogni dispositivo.</p></form>';
      document.body.appendChild(el);
      el.querySelector('form').addEventListener('submit', async ev => {
        ev.preventDefault();
        const go = document.getElementById('lk-go'), err = document.getElementById('lk-err');
        go.disabled = true; go.textContent = 'Apro…'; err.textContent = '';
        try {
          await load();
          const raw = await derive(document.getElementById('lk-pw').value);
          let data;
          try { data = await openData(raw); } catch (e) { throw new Error('wrong'); }
          await setRaw(raw); tellSW();
          await swReady();
          el.remove(); resolveReady(data);
        } catch (e) {
          err.textContent = e.message === 'wrong' ? 'Password sbagliata. Controllala e riprova.'
            : e.message === 'nosw' ? 'Questo browser non riesce ad aprire l’archivio. Prova Safari su iPhone o Chrome su Android.'
            : 'Non riesco ad aprire l’archivio. Controlla la connessione e riprova.';
          go.disabled = false; go.textContent = 'Apri';
        }
      });
    }
    document.getElementById('lk-err').textContent = msg || '';
    setTimeout(() => document.getElementById('lk-pw').focus(), 50);
  }

  async function start() {
    try {
      const swP = swReady();
      await load();
      const raw = await getRaw();
      if (raw) {
        try { const data = await openData(raw); await swP; resolveReady(data); return; }
        catch (e) { await clearRaw(); tellSW(); }
      }
      lockScreen();
    } catch (e) {
      lockScreen(e.message === 'nosw' ? 'Questo browser non riesce ad aprire l’archivio. Prova Safari su iPhone o Chrome su Android.'
        : 'Non riesco a raggiungere l’archivio. Controlla la connessione e riprova.');
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    const lb = document.getElementById('lock');
    if (lb) lb.onclick = async () => { await clearRaw(); tellSW(); location.reload(); };
    start();
  });
})();
