(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  const IMAGE_MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp' };
  const ALLOWED_EXT = new Set([...Object.keys(IMAGE_MIME), 'pdf', 'doc', 'docx', 'ppt', 'pptx', 'xls', 'xlsx', 'txt', 'zip']);
  const MAX_FILE = 5 * 1024 * 1024;   // 5 ميجا (الملفات تتخزن بـ Firestore مقسّمة، فنحافظ على الحصة المجانية)
  const CHUNK = 800000;               // حجم الجزء (حروف base64)، لازم أقل من حد Firestore
  const EMAIL_DOMAIN = 'dafter.invalid'; // Firebase Auth يحتاج إيميل، فنحوّل اسم المستخدم لإيميل وهمي ما يتراسل

  const state = { me: null, current: null, convs: [], blocked: new Set(), file: null, mode: 'login', sending: false, search: [] };
  let privKey = null;                  // المفتاح الخاص (غير قابل للتصدير، ما يطلع من الجهاز)
  let busy = false;                    // أثناء التسجيل/الدخول نتجاهل onAuthStateChanged
  const keyCache = new Map();
  const profiles = new Map();
  const blobCache = new Map();
  let unsubChats = null, unsubMsgs = null, unsubBlocks = null;
  let rendered = new Set();
  let lastTime = 0;
  let convSeq = 0;
  let chain = Promise.resolve();

  /* ---------- التحقق من الإعدادات ---------- */
  const cfgOk = typeof firebaseConfig !== 'undefined' && firebaseConfig.apiKey && !/PASTE/i.test(firebaseConfig.apiKey + firebaseConfig.projectId);
  let auth = null, db = null, FV = null;
  if (cfgOk) {
    firebase.initializeApp(firebaseConfig);
    if (window.APPCHECK_SITE_KEY) {
      try { firebase.appCheck().activate(window.APPCHECK_SITE_KEY, true); } catch (e) { console.warn('AppCheck', e); }
    }
    auth = firebase.auth();
    db = firebase.firestore();
    FV = firebase.firestore.FieldValue;
  }

  /* ---------- تخزين المفتاح الخاص بالجهاز (IndexedDB) حتى ما تحتاج تدخل الباسورد كل مرة ---------- */
  const idb = {
    open: () => new Promise((res, rej) => {
      const r = indexedDB.open('dafter', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('keys');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    }),
    async run(mode, fn) {
      const d = await this.open();
      return new Promise((res, rej) => {
        const q = fn(d.transaction('keys', mode).objectStore('keys'));
        q.onsuccess = () => res(q.result);
        q.onerror = () => rej(q.error);
      });
    },
    get: (k) => idb.run('readonly', (s) => s.get(k)),
    put: (k, v) => idb.run('readwrite', (s) => s.put(v, k)),
    del: (k) => idb.run('readwrite', (s) => s.delete(k)),
  };

  /* ---------- أدوات ---------- */
  const fmtTime = (t) => new Date(t).toLocaleTimeString('ar-IQ', { hour: 'numeric', minute: '2-digit' });
  const fmtDay = (t) => new Date(t).toLocaleDateString('ar-IQ', { weekday: 'long', day: 'numeric', month: 'long' });
  const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();
  const fmtSize = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + ' ميجا' : Math.max(1, Math.round(n / 1024)) + ' كيلو');
  const initial = (name) => (name || '?').trim().charAt(0).toUpperCase();
  const extOf = (name) => (String(name).split('.').pop() || '').toLowerCase().slice(0, 5);
  const safeName = (n) => String(n || 'ملف').replace(/[\\/\u0000-\u001f]/g, '_').slice(0, 120);
  const emailOf = (u) => u.toLowerCase() + '@' + EMAIL_DOMAIN;
  const chatIdOf = (a, b) => [a, b].sort().join('_');
  const millis = (t) => (t && t.toMillis ? t.toMillis() : Date.now());

  function errText(e) {
    const m = {
      'auth/email-already-in-use': 'اسم المستخدم محجوز، اختار غيره',
      'auth/invalid-credential': 'اسم المستخدم أو كلمة المرور غلط',
      'auth/invalid-login-credentials': 'اسم المستخدم أو كلمة المرور غلط',
      'auth/wrong-password': 'اسم المستخدم أو كلمة المرور غلط',
      'auth/user-not-found': 'اسم المستخدم أو كلمة المرور غلط',
      'auth/too-many-requests': 'محاولات كثيرة، جرّب بعد شوية',
      'auth/network-request-failed': 'ماكو اتصال بالإنترنت',
      'auth/operation-not-allowed': 'لازم تفعّل تسجيل الدخول بالإيميل/الباسورد من Firebase Console',
      'auth/invalid-email': 'اسم المستخدم غير صالح',
      'permission-denied': 'ما تكدر تسوي هذا الإجراء (ممكن الشخص حاظرك أو انتهت الجلسة)',
      'unavailable': 'ماكو اتصال بالسيرفر',
    };
    const code = (e && e.code) || '';
    const key = code.replace(/^firestore\//, '');
    return m[code] || m[key] || (e && e.message && /[\u0600-\u06FF]/.test(e.message) ? e.message : 'صار خطأ، جرّب مرة ثانية');
  }

  /* ---------- التشفير ---------- */
  // AAD يربط الرسالة بالمرسل والمستلم: السيرفر ما يكدر يقلب اتجاه الرسالة أو ينقلها لمحادثة ثانية
  const aad = (s, r, file) => `${s}>${r}${file ? ':file' : ''}`;
  const ends = (mine, peerId) => (mine ? [state.me.id, peerId] : [peerId, state.me.id]);
  async function keyFor(peer) {
    const id = peer.id + ':' + peer.publicKey;
    if (!keyCache.has(id)) keyCache.set(id, E2E.sharedKey(privKey, peer.publicKey));
    return keyCache.get(id);
  }

  async function getProfile(uid, fresh) {
    if (!fresh && profiles.has(uid)) return profiles.get(uid);
    const s = await db.collection('users').doc(uid).get();
    if (!s.exists) return null;
    const d = s.data();
    const p = { id: uid, username: d.username, displayName: d.displayName, publicKey: d.publicKey };
    profiles.set(uid, p);
    return p;
  }

  /* ---------- شاشة الدخول ---------- */
  function showAuth(err) {
    $('#app').hidden = true;
    $('#auth').hidden = false;
    authError(err || '');
  }
  function authError(t) {
    const e = $('#auth-error');
    e.textContent = t || '';
    e.hidden = !t;
  }
  function setMode(mode) {
    state.mode = mode;
    const reg = mode === 'register';
    $('#tab-login').setAttribute('aria-selected', String(!reg));
    $('#tab-register').setAttribute('aria-selected', String(reg));
    $('#name-wrap').hidden = !reg;
    $('#auth-hint').hidden = !reg;
    $('#auth-submit').textContent = reg ? 'إنشاء الحساب' : 'دخول';
    $('#f-pass').autocomplete = reg ? 'new-password' : 'current-password';
    authError('');
  }
  $('#tab-login').onclick = () => setMode('login');
  $('#tab-register').onclick = () => setMode('register');

  $('#auth-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    authError('');
    const btn = $('#auth-submit');
    const label = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'جاري التشفير...';
    busy = true;
    try {
      const username = $('#f-user').value.trim();
      const password = $('#f-pass').value;
      const reg = state.mode === 'register';
      if (!/^[A-Za-z0-9_]{3,20}$/.test(username)) throw new Error('اسم المستخدم 3 إلى 20 حرف إنكليزي أو أرقام أو _');
      const displayName = $('#f-name').value.trim();
      if (reg && (displayName.length < 2 || displayName.length > 40)) throw new Error('الاسم الظاهر من 2 إلى 40 حرف');
      if (reg && password.length < 8) throw new Error('كلمة المرور لازم تكون 8 أحرف أو أكثر');
      const sec = await E2E.deriveSecrets(username, password);
      let uid;
      if (reg) {
        const idn = await E2E.createIdentity(sec.wrapKey);
        const cred = await auth.createUserWithEmailAndPassword(emailOf(username), sec.auth);
        uid = cred.user.uid;
        const lower = username.toLowerCase();
        const batch = db.batch();
        batch.set(db.collection('usernames').doc(lower), { uid });
        batch.set(db.collection('users').doc(uid), {
          username, usernameLower: lower, displayName, publicKey: idn.publicKey, createdAt: FV.serverTimestamp(),
        });
        batch.set(db.collection('keys').doc(uid), { encPrivateKey: idn.encPrivateKey });
        try { await batch.commit(); } catch (ex) { await cred.user.delete().catch(() => {}); throw ex; }
        privKey = idn.privateKey;
      } else {
        const cred = await auth.signInWithEmailAndPassword(emailOf(username), sec.auth);
        uid = cred.user.uid;
        const ks = await db.collection('keys').doc(uid).get();
        if (!ks.exists) { await auth.signOut(); throw new Error('الحساب غير مكتمل'); }
        privKey = await E2E.openIdentity(sec.wrapKey, ks.data().encPrivateKey);
      }
      await idb.put('priv', { userId: uid, privateKey: privKey }).catch(() => {});
      $('#f-pass').value = '';
      busy = false;
      await start(auth.currentUser);
    } catch (ex) {
      busy = false;
      authError(errText(ex));
    } finally { busy = false; btn.disabled = false; btn.textContent = label; }
  });

  $('#logout').onclick = async () => {
    stopListeners();
    try { await idb.del('priv').catch(() => {}); await auth.signOut(); } finally { location.reload(); }
  };

  function stopListeners() {
    [unsubChats, unsubMsgs, unsubBlocks].forEach((u) => u && u());
    unsubChats = unsubMsgs = unsubBlocks = null;
  }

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
    if (extra && extra.unread) b.append(el('span', 'badge', 'جديد'));
    b.onclick = () => openChat(u);
    return b;
  }

  function isSearching() { return $('#search').value.trim().length >= 2; }

  function renderList() {
    const ul = $('#list');
    ul.replaceChildren();
    if (isSearching()) {
      ul.append(el('li', 'section-title', state.search.length ? 'نتائج البحث' : 'ماكو أحد بهذا الاسم'));
      state.search.forEach((u) => { const li = el('li'); li.append(rowFor(u)); ul.append(li); });
      $('#list-empty').hidden = true;
      return;
    }
    const convs = state.convs.filter((c) => !state.blocked.has(c.id)).sort((a, b) => b.lastAt - a.lastAt);
    convs.forEach((c) => {
      const li = el('li');
      li.append(rowFor(c, { preview: c.preview, time: fmtTime(c.lastAt), unread: c.unread }));
      ul.append(li);
    });
    $('#list-empty').hidden = convs.length > 0;
  }

  async function previewOf(peer, cipher, mine) {
    try {
      const [s, r] = ends(mine, peer.id);
      const o = await E2E.decryptJSON(await keyFor(peer), cipher, aad(s, r));
      if (o.f) return 'ملف: ' + safeName(o.f.n) + (o.t ? ' — ' + o.t : '');
      return o.t || '';
    } catch (e) { return 'رسالة مشفّرة'; }
  }

  function listenChats() {
    unsubChats = db.collection('chats').where('members', 'array-contains', state.me.id).onSnapshot(async (snap) => {
      const seq = ++convSeq;
      const items = await Promise.all(snap.docs.map(async (d) => {
        try {
          const c = d.data({ serverTimestamps: 'estimate' });
          const peerId = c.members.find((m) => m !== state.me.id);
          const p = await getProfile(peerId);
          if (!p) return null;
          const lastAt = millis(c.lastAt);
          const mine = c.lastSender === state.me.id;
          const readAt = c.readAt && c.readAt[state.me.id] ? millis(c.readAt[state.me.id]) : 0;
          return { ...p, lastAt, preview: await previewOf(p, c.lastBody, mine), unread: !mine && readAt < lastAt };
        } catch (e) { return null; }
      }));
      if (seq !== convSeq) return; // نتيجة قديمة
      state.convs = items.filter(Boolean);
      renderList();
      // إذا المحادثة المفتوحة وصلتها رسالة جديدة ونحن نشوفها، نعلّمها مقروءة
      const cur = state.current && state.convs.find((c) => c.id === state.current.id);
      if (cur && cur.unread && !document.hidden) markRead();
    }, (err) => console.error('chats', err));
  }

  function listenBlocks() {
    unsubBlocks = db.collection('blocks').where('blocker', '==', state.me.id).onSnapshot((snap) => {
      state.blocked = new Set(snap.docs.map((d) => d.data().blocked));
      renderList();
    }, (err) => console.error('blocks', err));
  }

  let searchT;
  $('#search').addEventListener('input', () => {
    clearTimeout(searchT);
    const q = $('#search').value.trim().toLowerCase();
    if (q.length < 2) { state.search = []; renderList(); return; }
    searchT = setTimeout(async () => {
      try {
        const snap = await db.collection('users').where('usernameLower', '>=', q).where('usernameLower', '<=', q + '\uf8ff').limit(20).get();
        if ($('#search').value.trim().toLowerCase() !== q) return;
        state.search = snap.docs
          .filter((d) => d.id !== state.me.id && !state.blocked.has(d.id))
          .map((d) => { const x = d.data(); const p = { id: d.id, username: x.username, displayName: x.displayName, publicKey: x.publicKey }; profiles.set(d.id, p); return p; });
        renderList();
      } catch (e) { /* نتجاهل */ }
    }, 250);
  });

  /* ---------- المحادثة ---------- */
  function openChat(u) {
    if (unsubMsgs) { unsubMsgs(); unsubMsgs = null; }
    state.current = u;
    rendered = new Set();
    lastTime = 0;
    $('#search').value = '';
    state.search = [];
    $('#msgs').replaceChildren();
    $('#chat-placeholder').hidden = true;
    $('#chat-view').hidden = false;
    $('#chat-avatar').textContent = initial(u.displayName);
    $('#chat-name').textContent = u.displayName;
    $('#chat-user').textContent = '@' + u.username;
    showSendError('');
    clearFile();
    $('#app').classList.add('in-chat');
    renderList();
    const chatId = chatIdOf(state.me.id, u.id);
    unsubMsgs = db.collection('chats').doc(chatId).collection('messages').orderBy('t', 'desc').limit(100)
      .onSnapshot((snap) => { chain = chain.then(() => renderSnap(u, snap)).catch((e) => console.error(e)); },
        (err) => { if (state.current && state.current.id === u.id) showSendError(errText(err)); });
    $('#text').focus({ preventScroll: true });
  }

  $('#back').onclick = () => {
    if (unsubMsgs) { unsubMsgs(); unsubMsgs = null; }
    $('#app').classList.remove('in-chat');
    state.current = null;
    $('#chat-view').hidden = true;
    $('#chat-placeholder').hidden = false;
    renderList();
  };

  function markRead() {
    const u = state.current;
    if (!u) return;
    db.collection('chats').doc(chatIdOf(state.me.id, u.id))
      .update({ ['readAt.' + state.me.id]: FV.serverTimestamp() }).catch(() => {});
  }

  async function decryptMsg(peer, d) {
    const x = d.data({ serverTimestamps: 'estimate' });
    const mine = x.from === state.me.id;
    let obj = null;
    try {
      const [s, r] = ends(mine, peer.id);
      obj = await E2E.decryptJSON(await keyFor(peer), x.body, aad(s, r));
    } catch (e) { /* يبقى null */ }
    return { id: d.id, mine, createdAt: millis(x.t), chunks: x.chunks || 0, pending: d.metadata.hasPendingWrites, obj };
  }

  async function fetchPlainFile(peer, m) {
    if (blobCache.has(m.id)) return blobCache.get(m.id);
    const snap = await db.collection('chats').doc(chatIdOf(state.me.id, peer.id))
      .collection('messages').doc(m.id).collection('chunks').get();
    const b64 = snap.docs.map((d) => d.data().d).join('');
    const [s, r] = ends(m.mine, peer.id);
    const plain = await E2E.decryptBytes(await keyFor(peer), E2E.unb64(b64), aad(s, r, true));
    blobCache.set(m.id, plain);
    return plain;
  }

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

  function msgNode(peer, m) {
    const d = el('div', 'msg' + (m.mine ? ' mine' : ''));
    d.dataset.id = m.id;
    if (!m.obj) {
      d.classList.add('bad');
      d.append('تعذّر فك تشفير هذه الرسالة');
      d.append(el('span', 't', fmtTime(m.createdAt)));
      return d;
    }
    const o = m.obj;
    if (o.f && m.chunks) {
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
    if (m.pending) d.dataset.pending = '1';
    return d;
  }

  async function renderSnap(peer, snap) {
    if (!state.current || state.current.id !== peer.id) return;
    const box = $('#msgs');
    const docs = snap.docs.slice().reverse();
    // رسايل كانت "قيد الإرسال" واختفت (انرفضت بالقواعد) نشيلها، والمؤكدة نشيل علامة الانتظار
    const present = new Map(docs.map((d) => [d.id, d]));
    box.querySelectorAll('.msg[data-pending="1"]').forEach((n) => {
      const d = present.get(n.dataset.id);
      if (!d) { rendered.delete(n.dataset.id); n.remove(); }
      else if (!d.metadata.hasPendingWrites) delete n.dataset.pending;
    });
    const fresh = docs.filter((d) => !rendered.has(d.id));
    if (!fresh.length) return;
    const msgs = await Promise.all(fresh.map((d) => decryptMsg(peer, d)));
    if (!state.current || state.current.id !== peer.id) return;
    const nearBottom = !box.children.length || box.scrollHeight - box.scrollTop - box.clientHeight < 140;
    msgs.forEach((m) => {
      if (rendered.has(m.id)) return;
      if (!lastTime || !sameDay(lastTime, m.createdAt)) box.append(el('div', 'day', fmtDay(m.createdAt)));
      box.append(msgNode(peer, m));
      rendered.add(m.id);
      lastTime = m.createdAt;
    });
    if (nearBottom) box.scrollTop = box.scrollHeight;
    if (msgs.some((m) => !m.mine) && !document.hidden) markRead();
  }

  function showSendError(t) {
    const e = $('#send-error');
    e.textContent = t || '';
    e.hidden = !t;
  }

  /* ---------- الإرسال والملفات ---------- */
  function clearFile() {
    state.file = null;
    $('#file').value = '';
    $('#chip').hidden = true;
  }

  // الصور الكبيرة نصغّرها قبل التشفير (توفير حصة Firebase المجانية وأسرع للطلاب)
  async function prepareFile(file) {
    const ext = extOf(file.name);
    if (['jpg', 'jpeg', 'png', 'webp'].includes(ext) && file.size > 700 * 1024 && window.createImageBitmap) {
      try {
        const bmp = await createImageBitmap(file);
        const sc = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(bmp.width * sc));
        c.height = Math.max(1, Math.round(bmp.height * sc));
        c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
        const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.82));
        if (blob && blob.size < file.size) return { blob, name: file.name.replace(/\.[^.]+$/, '') + '.jpg' };
      } catch (e) { /* نرسل الأصلي */ }
    }
    return { blob: file, name: file.name };
  }

  $('#attach').onclick = () => $('#file').click();
  $('#file').onchange = async () => {
    const f = $('#file').files[0];
    if (!f) return;
    if (!ALLOWED_EXT.has(extOf(f.name))) { showSendError('نوع الملف مو مدعوم (صور، PDF، Word، PowerPoint، Excel، txt، zip)'); clearFile(); return; }
    showSendError('');
    $('#chip-name').textContent = 'جاري تجهيز الملف...';
    $('#chip').hidden = false;
    const p = await prepareFile(f);
    if (p.blob.size > MAX_FILE) { showSendError('حجم الملف أكبر من 5 ميجا'); clearFile(); return; }
    state.file = p;
    $('#chip-name').textContent = p.name + ' (' + fmtSize(p.blob.size) + ')';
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
    const me = state.me.id;
    state.sending = true;
    showSendError('');
    try {
      const key = await keyFor(peer);
      const cipher = await E2E.encryptJSON(key, { v: 1, t: text, f: file ? { n: file.name, s: file.blob.size } : null }, aad(me, peer.id));
      let parts = [];
      if (file) {
        const enc = await E2E.encryptBytes(key, await file.blob.arrayBuffer(), aad(me, peer.id, true));
        const s = E2E.b64(enc);
        for (let i = 0; i < s.length; i += CHUNK) parts.push(s.slice(i, i + CHUNK));
        if (parts.length > 12) throw new Error('الملف كبير');
      }
      const chatRef = db.collection('chats').doc(chatIdOf(me, peer.id));
      const msgRef = chatRef.collection('messages').doc();
      const ts = FV.serverTimestamp();
      const batch = db.batch();
      batch.set(chatRef, {
        members: [me, peer.id].sort(), lastAt: ts, lastBody: cipher, lastSender: me, lastHasFile: !!file, readAt: { [me]: ts },
      }, { merge: true });
      const msg = { from: me, body: cipher, t: ts };
      if (parts.length) msg.chunks = parts.length;
      batch.set(msgRef, msg);
      parts.forEach((d, i) => batch.set(msgRef.collection('chunks').doc(String(i).padStart(3, '0')), { d }));
      // ما ننتظر تأكيد السيرفر: الرسالة تظهر فوراً، وإذا انرفضت (مثلاً حظر) تختفي ويطلع خطأ
      batch.commit().catch((ex) => showSendError(errText(ex)));
      ta.value = '';
      ta.style.height = 'auto';
      clearFile();
    } catch (ex) {
      showSendError(errText(ex));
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
    if (!confirm(`تريد تحظر ${u.displayName}؟ ما راح يكدر يراسلك، وراح تختفي المحادثة من قائمتك.`)) return;
    try {
      await db.collection('blocks').doc(state.me.id + '_' + u.id).set({ blocker: state.me.id, blocked: u.id });
      $('#back').click();
    } catch (ex) { showSendError(errText(ex)); }
  };

  /* ---------- تثبيت التطبيق (مثل أي تطبيق على الشاشة الرئيسية) ---------- */
  let deferredInstall = null;
  const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstall = e;
    $('#install-auth').hidden = false;
    $('#install-app').hidden = false;
  });
  window.addEventListener('appinstalled', () => { $('#install-auth').hidden = true; $('#install-app').hidden = true; });
  const doInstall = async () => {
    if (!deferredInstall) return;
    deferredInstall.prompt();
    try { await deferredInstall.userChoice; } catch (e) { /* */ }
    deferredInstall = null;
    $('#install-auth').hidden = true;
    $('#install-app').hidden = true;
  };
  $('#install-auth').onclick = doInstall;
  $('#install-app').onclick = doInstall;
  if (/iphone|ipad|ipod/i.test(navigator.userAgent) && !standalone) $('#ios-hint').hidden = false;

  /* ---------- البداية ---------- */
  async function start(user) {
    const prof = await getProfile(user.uid, true);
    if (!prof) { await auth.signOut(); return showAuth('الحساب غير مكتمل، سوّي حساب جديد.'); }
    if (!privKey) {
      const rec = await idb.get('priv').catch(() => null);
      if (rec && rec.userId === user.uid) privKey = rec.privateKey;
      else { await auth.signOut(); return showAuth('سجّل دخولك من جديد حتى يتفعّل التشفير على هذا الجهاز.'); }
    }
    state.me = prof;
    $('#auth').hidden = true;
    $('#app').hidden = false;
    $('#me-name').textContent = prof.displayName;
    $('#me-user').textContent = '@' + prof.username;
    stopListeners();
    listenBlocks();
    listenChats();
  }

  (() => {
    if (!cfgOk) {
      $('#auth').hidden = false;
      $('#auth-submit').disabled = true;
      authError('لازم تحط إعدادات Firebase بملف config.js أول (شوف SETUP.md).');
      return;
    }
    if (!window.E2E || !E2E.available) {
      $('#auth').hidden = false;
      $('#auth-submit').disabled = true;
      authError('التشفير ما يشتغل على هذا الرابط. لازم تفتح الموقع عبر HTTPS (أو localhost).');
      return;
    }
    auth.onAuthStateChanged(async (user) => {
      if (busy) return;
      if (!user) { stopListeners(); return showAuth(); }
      try { await start(user); } catch (e) { showAuth(errText(e)); }
    });
    if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
  })();
})();
