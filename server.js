const express = require('express');
const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');

const PORT = process.env.PORT || 3000;
const COOKIE_SECURE = process.env.COOKIE_SECURE === '1'; // فعّلها لما ترفع الموقع على HTTPS
const MAX_FILE_MB = 10;
const SESSION_DAYS = 30;

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data'); // على الاستضافة نحطه على القرص الدائم
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

/* ---------- قاعدة البيانات ---------- */
const db = new Database(path.join(DATA_DIR, 'app.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  public_key TEXT NOT NULL,
  enc_private_key TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY,
  sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  receiver_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,          -- نص مشفّر (base64)، السيرفر ما يكدر يقراه
  file_stored TEXT,            -- ملف مشفّر
  file_size INTEGER,
  created_at INTEGER NOT NULL,
  read_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_msg_pair ON messages(sender_id, receiver_id, id);
CREATE INDEX IF NOT EXISTS idx_msg_recv ON messages(receiver_id, read_at);
CREATE TABLE IF NOT EXISTS blocks (
  blocker_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (blocker_id, blocked_id)
);
`);

/* ---------- رفع الملفات: السيرفر يستلم بيانات مشفّرة بس (ما يعرف اسم الملف ولا نوعه) ---------- */
const ENC_OVERHEAD = 28; // 12 IV + 16 وسم GCM
const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOAD_DIR,
    filename: (req, file, cb) => cb(null, crypto.randomBytes(16).toString('hex')),
  }),
  limits: { fileSize: MAX_FILE_MB * 1024 * 1024 + ENC_OVERHEAD, files: 1 },
});
const B64 = /^[A-Za-z0-9+/]+={0,2}$/;

/* ---------- أدوات مساعدة ---------- */
const now = () => Date.now();
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function parseCookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach((p) => {
    const i = p.indexOf('=');
    if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  });
  return out;
}

function setSession(res, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expires = now() + SESSION_DAYS * 864e5;
  db.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').run(sha(token), userId, expires);
  res.setHeader('Set-Cookie',
    `sid=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_DAYS * 86400}${COOKIE_SECURE ? '; Secure' : ''}`);
}

function auth(req, res, next) {
  const token = parseCookies(req).sid;
  if (token) {
    const row = db.prepare(
      'SELECT u.id, u.username, u.display_name, u.public_key FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash=? AND s.expires_at>?'
    ).get(sha(token), now());
    if (row) { req.user = row; return next(); }
  }
  res.status(401).json({ error: 'سجّل دخولك أول' });
}

// حد المحاولات (حماية من تخمين الباسورد)
const attempts = new Map();
function limiter(max, windowMs) {
  return (req, res, next) => {
    const key = req.ip + req.path;
    const t = now();
    const rec = (attempts.get(key) || []).filter((x) => t - x < windowMs);
    if (rec.length >= max) return res.status(429).json({ error: 'محاولات كثيرة، جرّب بعد شوية' });
    rec.push(t);
    attempts.set(key, rec);
    next();
  };
}
setInterval(() => {
  const t = now();
  for (const [k, v] of attempts) if (!v.some((x) => t - x < 3600e3)) attempts.delete(k);
  db.prepare('DELETE FROM sessions WHERE expires_at<?').run(t);
}, 10 * 60e3).unref();

const isBlocked = (a, b) =>
  !!db.prepare('SELECT 1 FROM blocks WHERE (blocker_id=? AND blocked_id=?) OR (blocker_id=? AND blocked_id=?)').get(a, b, b, a);

/* ---------- التطبيق ---------- */
const app = express();
app.disable('x-powered-by');
app.get('/healthz', (req, res) => res.type('text').send('ok')); // فحص الصحة للاستضافة
if (process.env.TRUST_PROXY === '1') app.set('trust proxy', 1);

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy',
    "default-src 'self'; img-src 'self' data: blob:; style-src 'self' https://fonts.googleapis.com; " +
    "font-src https://fonts.gstatic.com; script-src 'self'; connect-src 'self'; frame-ancestors 'none'");
  next();
});
app.use(express.json({ limit: '20kb' }));
app.use(express.static(path.join(__dirname, 'public'), { maxAge: 0 }));

/* ----- حسابات -----
   ملاحظة: "auth" مو الباسورد نفسه، هو قيمة مشتقة منه بالمتصفح (السيرفر ما يشوف الباسورد الحقيقي). */
app.post('/api/register', limiter(10, 3600e3), wrap((req, res) => {
  const username = String(req.body.username || '').trim();
  const displayName = String(req.body.displayName || '').trim();
  const auth = String(req.body.auth || '');
  const publicKey = String(req.body.publicKey || '');
  const encPrivateKey = String(req.body.encPrivateKey || '');
  if (!/^[A-Za-z0-9_]{3,20}$/.test(username))
    return res.status(400).json({ error: 'اسم المستخدم 3 إلى 20 حرف إنكليزي أو أرقام أو _' });
  if (displayName.length < 2 || displayName.length > 40)
    return res.status(400).json({ error: 'الاسم الظاهر من 2 إلى 40 حرف' });
  if (!/^[0-9a-f]{64}$/.test(auth) || !B64.test(publicKey) || publicKey.length > 200 ||
      !B64.test(encPrivateKey) || encPrivateKey.length > 600)
    return res.status(400).json({ error: 'بيانات التسجيل غير صالحة' });
  if (db.prepare('SELECT 1 FROM users WHERE username=?').get(username))
    return res.status(409).json({ error: 'اسم المستخدم محجوز، اختار غيره' });
  const hash = bcrypt.hashSync(auth, 11);
  const info = db.prepare(`INSERT INTO users(username,display_name,password_hash,public_key,enc_private_key,created_at)
    VALUES(?,?,?,?,?,?)`).run(username, displayName, hash, publicKey, encPrivateKey, now());
  setSession(res, info.lastInsertRowid);
  res.json({ id: info.lastInsertRowid, username, displayName, publicKey, encPrivateKey });
}));

app.post('/api/login', limiter(10, 15 * 60e3), wrap((req, res) => {
  const username = String(req.body.username || '').trim();
  const auth = String(req.body.auth || '');
  const u = db.prepare('SELECT * FROM users WHERE username=?').get(username);
  const ok = /^[0-9a-f]{64}$/.test(auth) && u && bcrypt.compareSync(auth, u.password_hash);
  if (!ok) return res.status(401).json({ error: 'اسم المستخدم أو كلمة المرور غلط' });
  setSession(res, u.id);
  res.json({ id: u.id, username: u.username, displayName: u.display_name,
    publicKey: u.public_key, encPrivateKey: u.enc_private_key });
}));

app.post('/api/logout', wrap((req, res) => {
  const token = parseCookies(req).sid;
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash=?').run(sha(token));
  res.setHeader('Set-Cookie', 'sid=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
  res.json({ ok: true });
}));

app.get('/api/me', auth, (req, res) =>
  res.json({ id: req.user.id, username: req.user.username, displayName: req.user.display_name,
    publicKey: req.user.public_key }));

/* ----- البحث عن مستخدمين ----- */
app.get('/api/users', auth, (req, res) => {
  const q = String(req.query.q || '').trim().replace(/[%_]/g, '');
  if (q.length < 2) return res.json([]);
  const rows = db.prepare(`
    SELECT id, username, display_name AS displayName, public_key AS publicKey FROM users
    WHERE id != @me AND (username LIKE @q OR display_name LIKE @q)
      AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id=@me AND b.blocked_id=users.id) OR (b.blocker_id=users.id AND b.blocked_id=@me))
    ORDER BY username LIMIT 20`).all({ me: req.user.id, q: `%${q}%` });
  res.json(rows);
});

/* ----- قائمة المحادثات ----- */
app.get('/api/conversations', auth, (req, res) => {
  const rows = db.prepare(`
    SELECT u.id, u.username, u.display_name AS displayName, u.public_key AS publicKey,
           m.body AS lastBody, m.sender_id = @me AS lastMine, m.file_stored IS NOT NULL AS lastHasFile, m.created_at AS lastAt,
           (SELECT COUNT(*) FROM messages x WHERE x.sender_id=u.id AND x.receiver_id=@me AND x.read_at IS NULL) AS unread
    FROM users u
    JOIN messages m ON m.id = (
      SELECT MAX(id) FROM messages
      WHERE (sender_id=@me AND receiver_id=u.id) OR (sender_id=u.id AND receiver_id=@me))
    WHERE u.id != @me
      AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id=@me AND b.blocked_id=u.id) OR (b.blocker_id=u.id AND b.blocked_id=@me))
    ORDER BY m.id DESC`).all({ me: req.user.id });
  res.json(rows.map((r) => ({ ...r, lastMine: !!r.lastMine, lastHasFile: !!r.lastHasFile })));
});

/* ----- الرسايل (كلها مشفّرة، السيرفر ينقلها بس) ----- */
const shapeMsg = (m, me) => ({
  id: m.id,
  mine: m.sender_id === me,
  body: m.body,
  createdAt: m.created_at,
  hasFile: !!m.file_stored,
});

app.get('/api/messages/:uid', auth, (req, res) => {
  const other = parseInt(req.params.uid, 10);
  const me = req.user.id;
  if (!other || !db.prepare('SELECT 1 FROM users WHERE id=?').get(other)) return res.status(404).json({ error: 'المستخدم مو موجود' });
  if (isBlocked(me, other)) return res.status(403).json({ error: 'ما تكدر تراسل هذا الشخص' });
  const after = parseInt(req.query.after, 10) || 0;
  const rows = db.prepare(`
    SELECT * FROM (
      SELECT * FROM messages
      WHERE id > @after AND ((sender_id=@me AND receiver_id=@o) OR (sender_id=@o AND receiver_id=@me))
      ORDER BY id DESC LIMIT 200
    ) ORDER BY id ASC`).all({ me, o: other, after });
  db.prepare('UPDATE messages SET read_at=? WHERE receiver_id=? AND sender_id=? AND read_at IS NULL').run(now(), me, other);
  res.json(rows.map((m) => shapeMsg(m, me)));
});

app.post('/api/messages/:uid', auth, limiter(60, 60e3), (req, res) => {
  upload.single('file')(req, res, (err) => {
    const cleanup = () => req.file && fs.unlink(req.file.path, () => {});
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: `حجم الملف أكبر من ${MAX_FILE_MB} ميجا` });
      return res.status(400).json({ error: 'فشل رفع الملف' });
    }
    const other = parseInt(req.params.uid, 10);
    const me = req.user.id;
    const body = String((req.body && req.body.body) || '');
    if (!other || other === me || !db.prepare('SELECT 1 FROM users WHERE id=?').get(other)) { cleanup(); return res.status(404).json({ error: 'المستخدم مو موجود' }); }
    if (isBlocked(me, other)) { cleanup(); return res.status(403).json({ error: 'ما تكدر تراسل هذا الشخص' }); }
    if (!B64.test(body) || body.length < 24 || body.length > 16000) { cleanup(); return res.status(400).json({ error: 'رسالة غير صالحة' }); }
    const f = req.file;
    const info = db.prepare(`INSERT INTO messages(sender_id,receiver_id,body,file_stored,file_size,created_at)
      VALUES(?,?,?,?,?,?)`).run(me, other, body, f ? f.filename : null, f ? f.size : null, now());
    res.json({ id: info.lastInsertRowid });
  });
});

/* ----- جلب الملف المشفّر (بس للطرفين). يُفك تشفيره بالمتصفح ----- */
app.get('/api/files/:mid', auth, (req, res) => {
  const m = db.prepare('SELECT * FROM messages WHERE id=?').get(parseInt(req.params.mid, 10));
  if (!m || !m.file_stored || (m.sender_id !== req.user.id && m.receiver_id !== req.user.id))
    return res.status(404).json({ error: 'الملف مو موجود' });
  const file = path.join(UPLOAD_DIR, m.file_stored);
  if (!fs.existsSync(file)) return res.status(404).json({ error: 'الملف مو موجود' });
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', 'attachment; filename="encrypted.bin"');
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.sendFile(file);
});

/* ----- حظر ----- */
app.post('/api/block/:uid', auth, (req, res) => {
  const other = parseInt(req.params.uid, 10);
  if (!other || other === req.user.id) return res.status(400).json({ error: 'طلب غير صالح' });
  db.prepare('INSERT OR IGNORE INTO blocks(blocker_id,blocked_id) VALUES(?,?)').run(req.user.id, other);
  res.json({ ok: true });
});

app.use('/api', (req, res) => res.status(404).json({ error: 'غير موجود' }));
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'صار خطأ بالسيرفر' });
});

const server = app.listen(PORT, () => console.log(`شغّال على http://localhost:${PORT}`));
// إغلاق نظيف عند إعادة التشغيل حتى ما تتأذى قاعدة البيانات
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => server.close(() => { try { db.close(); } catch (e) { /* */ } process.exit(0); }));
}
