/*
  التشفير طرف لطرف (E2EE) باستخدام Web Crypto المدمج بالمتصفح.

  - من الباسورد نشتق بالمتصفح (PBKDF2) مفتاحين مختلفين: واحد للدخول (يروح للسيرفر)
    وواحد لفك مفتاحك الخاص (ما يطلع من جهازك أبداً).
  - كل مستخدم عنده زوج مفاتيح ECDH P-256. المفتاح الخاص يُخزّن على السيرفر مشفّراً بباسوردك.
  - بين كل شخصين يتولّد مفتاح مشترك (ECDH + HKDF) يُستخدم لتشفير الرسايل والملفات بـ AES-256-GCM.
*/
(function (root) {
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  const subtle = root.crypto && root.crypto.subtle;
  const ITERATIONS = 600000;
  const EMPTY = new Uint8Array(0);

  const b64 = (buf) => {
    const u = new Uint8Array(buf);
    let s = '';
    for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
    return btoa(s);
  };
  const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
  const concat = (a, b) => { const o = new Uint8Array(a.length + b.length); o.set(a, 0); o.set(b, a.length); return o; };
  const rand = (n) => root.crypto.getRandomValues(new Uint8Array(n));

  async function deriveSecrets(username, password) {
    const base = await subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
    const master = await subtle.deriveBits(
      { name: 'PBKDF2', hash: 'SHA-256', iterations: ITERATIONS, salt: enc.encode('dafter-v1:' + username.toLowerCase()) },
      base, 256);
    const hk = await subtle.importKey('raw', master, 'HKDF', false, ['deriveBits', 'deriveKey']);
    const authBits = await subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: EMPTY, info: enc.encode('auth') }, hk, 256);
    const wrapKey = await subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: EMPTY, info: enc.encode('wrap') },
      hk, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    return { auth: hex(authBits), wrapKey };
  }

  const importPrivate = (pkcs8) =>
    subtle.importKey('pkcs8', pkcs8, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);

  async function createIdentity(wrapKey) {
    const kp = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const publicKey = b64(await subtle.exportKey('spki', kp.publicKey));
    const pkcs8 = await subtle.exportKey('pkcs8', kp.privateKey);
    const iv = rand(12);
    const ct = await subtle.encrypt({ name: 'AES-GCM', iv }, wrapKey, pkcs8);
    return {
      publicKey,
      encPrivateKey: b64(concat(iv, new Uint8Array(ct))),
      privateKey: await importPrivate(pkcs8), // غير قابل للتصدير
    };
  }

  async function openIdentity(wrapKey, encPrivateKey) {
    const raw = unb64(encPrivateKey);
    const pkcs8 = await subtle.decrypt({ name: 'AES-GCM', iv: raw.subarray(0, 12) }, wrapKey, raw.subarray(12));
    return importPrivate(pkcs8);
  }

  async function sharedKey(privateKey, peerPublicB64) {
    const pub = await subtle.importKey('spki', unb64(peerPublicB64), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    const bits = await subtle.deriveBits({ name: 'ECDH', public: pub }, privateKey, 256);
    const hk = await subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
    return subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: EMPTY, info: enc.encode('dafter-chat-v1') },
      hk, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }

  async function encryptBytes(key, bytes, aad) {
    const iv = rand(12);
    const ct = await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(aad) }, key, bytes);
    return concat(iv, new Uint8Array(ct));
  }
  async function decryptBytes(key, data, aad) {
    const u = new Uint8Array(data);
    return subtle.decrypt({ name: 'AES-GCM', iv: u.subarray(0, 12), additionalData: enc.encode(aad) }, key, u.subarray(12));
  }
  async function encryptJSON(key, obj, aad) {
    return b64(await encryptBytes(key, enc.encode(JSON.stringify(obj)), aad));
  }
  async function decryptJSON(key, str, aad) {
    return JSON.parse(dec.decode(await decryptBytes(key, unb64(str), aad)));
  }

  // رمز الأمان: يتأكد الطرفين انهم يشوفون نفس المفاتيح (قارنوه وجهاً لوجه أو بمكالمة)
  async function fingerprint(pubA, pubB) {
    const [x, y] = [pubA, pubB].sort();
    const h = new Uint8Array(await subtle.digest('SHA-256', enc.encode(x + '|' + y)));
    const groups = [];
    for (let i = 0; i < 24; i += 4) {
      const n = ((h[i] << 24) | (h[i + 1] << 16) | (h[i + 2] << 8) | h[i + 3]) >>> 0;
      groups.push(String(n % 100000).padStart(5, '0'));
    }
    return groups.join(' ');
  }

  root.E2E = {
    available: !!subtle,
    deriveSecrets, createIdentity, openIdentity, sharedKey,
    encryptBytes, decryptBytes, encryptJSON, decryptJSON, fingerprint,
    b64, unb64,
  };
})(typeof self !== 'undefined' ? self : globalThis);
