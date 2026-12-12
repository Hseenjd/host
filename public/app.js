(() => {
  const $ = (s) => document.querySelector(s);
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  const IMAGE_MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp' };
  const ALLOWED_EXT = new Set([...Object.keys(IMAGE_MIME), 'pdf', 'doc', 'docx', 'ppt', 'pptx', 'xls', 'xlsx', 'txt', 'zip']);
  const MAX_FILE = 10 * 1024 * 1024;

  const state = { me: null, current: null, lastId: 0, convs: [], file: null, mode: 'login', sending: false };
  let privKey = null;               // المفتاح الخاص (غير قابل للتصدير، ما يطلع من الجهاز)
  const keyCache = new Map();
  let pollTimer = null;

  /* ---------- تخزين المفتاح الخاص بالجهاز (IndexedDB) حتى ما تحتاج تدخل الباسورد كل مرة ---------- */
  const idb = {
    open: () => new Promise((res, rej) => {
      const r = indexedDB.open('dafter', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('keys');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    }),
    async run(mode, fn) {
      const db = await this.open();
      return new Promise((res, rej) => {
        const q = fn(db.transaction('keys', mode).objectStore('keys'));
        q.onsuccess = () => res(q.result);
        q.onerror = () => rej(q.error);
      });
    },
    get: (k) => idb.run('readonly', (s) => s.get(k)),
    put: (k, v) => idb.run('readwrite', (s) => s.put(v, k)),
    del: (k) => idb.run('readwrite', (s) => s.delete(k)),
  };

  /* ---------- طلبات السيرفر ---------- */
  async function api(url, opts = {}) {
    const r = await fetch(url, { credentials: 'same-origin', ...opts });
    let data = null;
    try { data = await r.json(); } catch (e) { /* ما كو JSON */ }
    if (r.status === 401 && state.me) { location.reload(); return; }
    if (!r.ok) throw new Error((data && data.error) || 'صار خطأ، جرّب مرة ثانية');
    return data;
  }
  const post = (url, body) => api(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}),
  });

  /* ---------- أدوات ---------- */
  const fmtTime = (t) => new Date(t).toLocaleTimeString('ar-IQ', { hour: 'numeric', minute: '2-digit' });
  const fmtDay = (t) => new Date(t).toLocaleDateString('ar-IQ', { weekday: 'long', day: 'numeric', month: 'long' });
  const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();
  const fmtSize = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + ' ميجا' : Math.max(1, Math.round(n / 1024)) + ' كيلو');
  const initial = (name) => (name || '?').trim().charAt(0).toUpperCase();
  const extOf = (name) => (String(name).split('.').pop() || '').toLowerCase().slice(0, 5);
  const safeName = (n) => String(n || 'ملف').replace(/[\\/\u0000-\u001f]/g, '_').slice(0, 120);

  /* ---------- التشفير ---------- */
  // AAD يربط الرسالة بالمرسل والمستلم: السيرفر ما يكدر يقلب اتجاه الرسالة أو ينقلها لمحادثة ثانية
  const aad = (s, r, file) => `${s}>${r}${file ? ':file' : ''}`;
  async function keyFor(peer) {
    const id = peer.id + ':' + peer.publicKey;
    if (!keyCache.has(id)) keyCache.set(id, E2E.sharedKey(privKey, peer.publicKey));
    return keyCache.get(id);
  }
  const ends = (mine, peerId) => (mine ? [state.me.id, peerId] : [peerId, state.me.id]);

  async function decryptMsg(peer, m) {
    try {
      const [s, r] = ends(m.mine, peer.id);
      return await E2E.decryptJSON(await keyFor(peer), m.body, aad(s, r));
    } catch (e) { return null; }
  }

  async function fetchPlainFile(peer, m) {
    const res = await fetch(`/api/files/${m.id}`, { credentials: 'same-origin' });
    if (!res.ok) throw new Error('فشل جلب الملف');
    const [s, r] = ends(m.mine, peer.id);
    return E2E.decryptBytes(await keyFor(peer), await res.arrayBuffer(), aad(s, r, true));
  }

  /* ---------- الدخول والتسجيل ---------- */
  function setMode(mode) {
    state.mode = mode;
    const reg = mode === 'register';
    $('#tab-login').setAttribute('aria-selected', String(!reg));
    $('#tab-register').setAttribute('aria-selected', String(reg));
    $('#name-wrap').hidden = !reg;
    $('#auth-hint').hidden = !reg;
    $('#auth-submit').textContent = reg ? 'إنشاء الحساب' : 'دخول';
    $('#f-pass').autocomplete = reg ? 'new-password' : 'current-password';
    $('#auth-error').hidden = true;
  }
  $('#tab-login').onclick = () => setMode('login');
  $('#tab-register').onclick = () => setMode('register');

  function authError(t) {
    const err = $('#auth-error');
    err.textContent = t || '';
    err.hidden = !t;
  }

  $('#auth-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    authError('');
    const btn = $('#auth-submit');
    const label = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'جاري التشفير...';
    try {
      const username = $('#f-user').value.trim();
      const password = $('#f-pass').value;
      const reg = state.mode === 'register';
      if (reg && password.length < 8) throw new Error('كلمة المرور لازم تكون 8 أحرف أو أكثر');
      const sec = await E2E.deriveSecrets(username, password);
      let user;
      if (reg) {
        const idn = await E2E.createIdentity(sec.wrapKey);
        user = await post('/api/register', {
          username, displayName: $('#f-name').value.trim(), auth: sec.auth,
          publicKey: idn.publicKey, encPrivateKey: idn.encPrivateKey,
        });
        privKey = idn.privateKey;
      } else {
        user = await post('/api/login', { username, auth: sec.auth });
        privKey = await E2E.openIdentity(sec.wrapKey, user.encPrivateKey);
      }
      await idb.put('priv', { userId: user.id, privateKey: privKey }).catch(() => {});
      $('#f-pass').value = '';
      await start();
    } catch (ex) {
      authError(ex.message);
    } finally { btn.disabled = false; btn.textContent = label; }
  });

  $('#logout').onclick = async () => {
    try { await idb.del('priv').catch(() => {}); await post('/api/logout'); } finally { location.reload(); }
  };

  /* ---------- قائمة المحادثات + البحث ---------- */
  function rowFor(u, extra) {
    const b = el('button', 'row');
    b.type = 'button';
    if (state.current && state.current.id === u.id) b.setAttribute('aria-current', 'true');
    b.append(el('div', 'avatar', initial(u.displayName)));
    const meta = el('div', 'meta');
    const top = el('div', 'top');
    top.append(el('span', 'name', u.displayName));
    if (extra && extra.time) top.append(el('span', 'time', extra.time));
    meta.append(top, el('div', 'preview', extra ? extra.preview : '@' + u.username));
    b.append(meta);
    if (extra && extra.unread) b.append(el('span', 'badge', String(extra.unread)));
    b.onclick = () => openChat(u);
    return b;
  }

  function renderList(searchResults) {
    const ul = $('#list');
    ul.replaceChildren();
    if (searchResults) {
      ul.append(el('li', 'section-title', searchResults.length ? 'نتائج البحث' : 'ماكو أحد بهذا الاسم'));
      searchResults.forEach((u) => { const li = el('li'); li.append(rowFor(u)); ul.append(li); });
      $('#list-empty').hidden = true;
      return;
    }
    state.convs.forEach((c) => {
      const li = el('li');
      li.append(rowFor(c, { preview: c.preview, time: fmtTime(c.lastAt), unread: c.unread }));
      ul.append(li);
    });
    $('#list-empty').hidden = state.convs.length > 0;
  }

  async function previewOf(c) {
    try {
      const [s, r] = ends(c.lastMine, c.id);
      const o = await E2E.decryptJSON(await keyFor(c), c.lastBody, aad(s, r));
      if (o.f) return 'ملف: ' + safeName(o.f.n) + (o.t ? ' — ' + o.t : '');
      return o.t || '';
    } catch (e) { return 'رسالة مشفّرة'; }
  }

  async function loadConvs() {
    if ($('#search').value.trim().length >= 2) return;
    const convs = await api('/api/conversations');
    await Promise.all(convs.map(async (c) => { c.preview = await previewOf(c); }));
    state.convs = convs;
    if ($('#search').value.trim().length < 2) renderList();
  }

  let searchT;
  $('#search').addEventListener('input', () => {
    clearTimeout(searchT);
    const q = $('#search').value.trim();
    if (q.length < 2) { renderList(); return; }
    searchT = setTimeout(async () => {
      try {
        const res = await api('/api/users?q=' + encodeURIComponent(q));
        if ($('#search').value.trim() === q) renderList(res);
      } catch (e) { /* نتجاهل */ }
    }, 250);
  });

  /* ---------- المحادثة ---------- */
  function openChat(u) {
    state.current = u;
    state.lastId = 0;
    $('#search').value = '';
    $('#msgs').replaceChildren();
    delete $('#msgs').dataset.lastTime;
    $('#chat-placeholder').hidden = true;
    $('#chat-view').hidden = false;
    $('#chat-avatar').textContent = initial(u.displayName);
    $('#chat-name').textContent = u.displayName;
    $('#chat-user').textContent = '@' + u.username;
    $('#send-error').hidden = true;
    clearFile();
    $('#app').classList.add('in-chat');
    loadMessages(true).then(loadConvs).catch(() => {});
    renderList();
    $('#text').focus({ preventScroll: true });
  }

  $('#back').onclick = () => {
    $('#app').classList.remove('in-chat');
    state.current = null;
    $('#chat-view').hidden = true;
    $('#chat-placeholder').hidden = false;
    loadConvs().catch(() => {});
  };

  async function downloadFile(peer, m, name, a) {
    a.setAttribute('aria-busy', 'true');
    try {
      const plain = await fetchPlainFile(peer, m);
      const url = URL.createObjectURL(new Blob([plain], { type: 'application/octet-stream' }));
      const dl = el('a');
      dl.href = url; dl.download = name;
      document.body.append(dl); dl.click(); dl.remove();
      setTimeout(() => URL.revokeObjectURL(url), 15000);
    } catch (e) { showSendError('تعذّر فك تشفير الملف'); }
    finally { a.removeAttribute('aria-busy'); }
  }

  function msgNode(peer, m, o) {
    const d = el('div', 'msg' + (m.mine ? ' mine' : ''));
    if (!o) {
      d.classList.add('bad');
      d.append('تعذّر فك تشفير هذه الرسالة');
      d.append(el('span', 't', fmtTime(m.createdAt)));
      return d;
    }
    if (o.f && m.hasFile) {
      const name = safeName(o.f.n);
      const ext = extOf(name);
      if (IMAGE_MIME[ext]) {
        const img = el('img');
        img.alt = name;
        d.append(img);
        fetchPlainFile(peer, m).then((plain) => {
          img.src = URL.createObjectURL(new Blob([plain], { type: IMAGE_MIME[ext] }));
        }).catch(() => { img.replaceWith(el('span', 'hint', 'تعذّر عرض الصورة')); });
      }
      const a = el('a', 'file');
      a.href = '#';
      a.append(el('span', 'ext', ext.slice(0, 4)), el('span', 'fn', name),
        el('span', 'dl', 'تنزيل ' + (Number.isFinite(o.f.s) ? fmtSize(o.f.s) : '')));
      a.onclick = (e) => { e.preventDefault(); downloadFile(peer, m, name, a); };
      d.append(a);
    }
    if (o.t) d.append(document.createTextNode(String(o.t)));
    d.append(el('span', 't', fmtTime(m.createdAt)));
    return d;
  }

  // نخلي التحميلات متسلسلة حتى ما تتكرر الرسايل
  let chain = Promise.resolve();
  function loadMessages(initial) {
    chain = chain.then(() => doLoad(initial)).catch(() => {});
    return chain;
  }

  async function doLoad(initial) {
    const u = state.current;
    if (!u) return;
    let msgs;
    try {
      msgs = await api(`/api/messages/${u.id}?after=${state.lastId}`);
    } catch (e) {
      if (initial) showSendError(e.message);
      return;
    }
    if (!msgs || !msgs.length) return;
    const plain = await Promise.all(msgs.map((m) => decryptMsg(u, m)));
    if (!state.current || state.current.id !== u.id) return;
    const box = $('#msgs');
    const nearBottom = initial || box.scrollHeight - box.scrollTop - box.clientHeight < 120;
    let prevTime = Number(box.dataset.lastTime || 0);
    msgs.forEach((m, i) => {
      if (!prevTime || !sameDay(prevTime, m.createdAt)) box.append(el('div', 'day', fmtDay(m.createdAt)));
      box.append(msgNode(u, m, plain[i]));
      prevTime = m.createdAt;
      state.lastId = Math.max(state.lastId, m.id);
    });
    box.dataset.lastTime = String(prevTime);
    if (nearBottom) box.scrollTop = box.scrollHeight;
  }

  function showSendError(t) {
    const e = $('#send-error');
    e.textContent = t;
    e.hidden = !t;
  }

  /* ---------- الإرسال والملفات ---------- */
  function clearFile() {
    state.file = null;
    $('#file').value = '';
    $('#chip').hidden = true;
  }
  $('#attach').onclick = () => $('#file').click();
  $('#file').onchange = () => {
    const f = $('#file').files[0];
    if (!f) return;
    if (!ALLOWED_EXT.has(extOf(f.name))) { showSendError('نوع الملف مو مدعوم (صور، PDF، Word، PowerPoint، Excel، txt، zip)'); clearFile(); return; }
    if (f.size > MAX_FILE) { showSendError('حجم الملف أكبر من 10 ميجا'); clearFile(); return; }
    showSendError('');
    state.file = f;
    $('#chip-name').textContent = f.name + ' (' + fmtSize(f.size) + ')';
    $('#chip').hidden = false;
  };
  $('#chip-x').onclick = clearFile;

  const ta = $('#text');
  ta.addEventListener('input', () => {
    ta.style.height = 'auto';
    ta.style.height = Math.min(ta.scrollHeight, 140) + 'px';
  });
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && window.matchMedia('(hover: hover)').matches) {
      e.preventDefault();
      $('#composer').requestSubmit();
    }
  });

  $('#composer').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (state.sending || !state.current) return;
    const text = ta.value.trim();
    const file = state.file;
    if (!text && !file) return;
    const peer = state.current;
    state.sending = true;
    showSendError('');
    try {
      const key = await keyFor(peer);
      const payload = { v: 1, t: text, f: file ? { n: file.name, s: file.size } : null };
      const fd = new FormData();
      fd.append('body', await E2E.encryptJSON(key, payload, aad(state.me.id, peer.id)));
      if (file) {
        const enc = await E2E.encryptBytes(key, await file.arrayBuffer(), aad(state.me.id, peer.id, true));
        fd.append('file', new Blob([enc]), 'f');
      }
      await api('/api/messages/' + peer.id, { method: 'POST', body: fd });
      ta.value = '';
      ta.style.height = 'auto';
      clearFile();
      await loadMessages(true);
      await loadConvs();
    } catch (ex) {
      showSendError(ex.message);
    } finally { state.sending = false; }
  });

  /* ---------- رمز الأمان ---------- */
  $('#verify').onclick = async () => {
    const u = state.current;
    if (!u) return;
    $('#verify-name').textContent = u.displayName;
    $('#verify-code').textContent = await E2E.fingerprint(state.me.publicKey, u.publicKey);
    $('#verify-dialog').showModal();
  };

  /* ---------- حظر ---------- */
  $('#block').onclick = async () => {
    const u = state.current;
    if (!u) return;
    if (!confirm(`تريد تحظر ${u.displayName}؟ ما راح تكدرون تراسلون بعض.`)) return;
    try {
      await post('/api/block/' + u.id);
      $('#back').click();
    } catch (ex) { showSendError(ex.message); }
  };

  /* ---------- تحديث تلقائي كل 3 ثواني ---------- */
  function poll() {
    clearInterval(pollTimer);
    pollTimer = setInterval(() => {
      if (document.hidden) return;
      loadConvs().catch(() => {});
      loadMessages(false);
    }, 3000);
  }

  /* ---------- البداية ---------- */
  async function start() {
    state.me = await api('/api/me');
    if (!privKey) {
      const rec = await idb.get('priv').catch(() => null);
      if (rec && rec.userId === state.me.id) privKey = rec.privateKey;
      else {
        state.me = null;
        await post('/api/logout').catch(() => {});
        throw new Error('KEY_MISSING');
      }
    }
    $('#auth').hidden = true;
    $('#app').hidden = false;
    $('#me-name').textContent = state.me.displayName;
    $('#me-user').textContent = '@' + state.me.username;
    await loadConvs();
    poll();
  }

  (async () => {
    if (!window.E2E || !E2E.available) {
      $('#auth').hidden = false;
      $('#auth-submit').disabled = true;
      authError('التشفير ما يشتغل على هذا الرابط. لازم تفتح الموقع عبر HTTPS (أو localhost).');
      return;
    }
    try { await start(); } catch (e) {
      $('#auth').hidden = false;
      if (e.message === 'KEY_MISSING') authError('سجّل دخولك من جديد حتى يتفعّل التشفير على هذا الجهاز.');
    }
  })();

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
})();
