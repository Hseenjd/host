import express from 'express';
import {DatabaseSync} from 'node:sqlite';
import c from 'node:crypto';
import features from './features.js';
import more from './more.js';

const KEY=Buffer.from(process.env.CODE_KEY||'','hex');
if(KEY.length!==32) throw Error('CODE_KEY must be 64 hex characters');
const db=new DatabaseSync(process.env.DB||'store.db');
db.exec(`PRAGMA journal_mode=WAL;PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,username TEXT UNIQUE COLLATE NOCASE,email TEXT UNIQUE COLLATE NOCASE,pass TEXT,role TEXT DEFAULT 'user');
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user_id INT,expires INT);
CREATE TABLE IF NOT EXISTS products(id INTEGER PRIMARY KEY,name TEXT,description TEXT,category TEXT,region TEXT,price INT,old_price INT,image TEXT,active INT DEFAULT 1);
CREATE TABLE IF NOT EXISTS codes(id INTEGER PRIMARY KEY,product_id INT REFERENCES products,secret TEXT,hash TEXT UNIQUE,order_id INT);
CREATE TABLE IF NOT EXISTS coupons(code TEXT PRIMARY KEY,percent INT);
CREATE TABLE IF NOT EXISTS orders(id INTEGER PRIMARY KEY,number TEXT UNIQUE,user_id INT,total INT,method TEXT,proof TEXT,status TEXT DEFAULT 'pending',created TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS items(order_id INT,product_id INT,qty INT,price INT);
CREATE TABLE IF NOT EXISTS logs(id INTEGER PRIMARY KEY,admin_id INT,action TEXT,at TEXT DEFAULT CURRENT_TIMESTAMP);`);
const q=(s,...a)=>db.prepare(s).all(...a), one=(s,...a)=>db.prepare(s).get(...a), run=(s,...a)=>db.prepare(s).run(...a);

if(process.argv[2]==='make-admin'){
  console.log(run("UPDATE users SET role='admin' WHERE email=?",process.argv[3]).changes?'done':'no such user');
  process.exit();
}
const sha=s=>c.createHash('sha256').update(s).digest('hex');
const hashPass=(p,salt=c.randomBytes(16).toString('hex'))=>salt+':'+c.scryptSync(p,salt,64).toString('hex');
const okPass=(p,h)=>c.timingSafeEqual(Buffer.from(hashPass(p,h.split(':')[0])),Buffer.from(h));
const enc=t=>{const iv=c.randomBytes(12),x=c.createCipheriv('aes-256-gcm',KEY,iv),d=Buffer.concat([x.update(t),x.final()]);return Buffer.concat([iv,x.getAuthTag(),d]).toString('base64')};
const dec=s=>{const b=Buffer.from(s,'base64'),x=c.createDecipheriv('aes-256-gcm',KEY,b.subarray(0,12));x.setAuthTag(b.subarray(12,28));return Buffer.concat([x.update(b.subarray(28)),x.final()]).toString()};
const fail=(m,s=400)=>{throw Object.assign(Error(m),{status:s})};
const text=(v,max=200)=>typeof v==='string'&&v.trim()&&v.length<=max?v.trim():fail('تحقق من الحقول');
const int=(v,min=0,max=1e9)=>Number.isInteger(+v)&&+v>=min&&+v<=max?+v:fail('رقم غير صالح');
const image=v=>/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(v)&&v.length<2.8e6?v:fail('الصورة يجب أن تكون PNG أو JPG أو WEBP وأقل من 2MB');
const tx=f=>{db.exec('BEGIN IMMEDIATE');try{const r=f();db.exec('COMMIT');return r}catch(e){db.exec('ROLLBACK');throw e}};

const app=express();
app.use((req,res,next)=>{
  res.set({'Content-Security-Policy':"default-src 'self'; img-src 'self' data:; frame-ancestors 'none'",'X-Content-Type-Options':'nosniff'});
  // CSRF: SameSite cookie + JSON only
  if(req.method!=='GET'&&!req.is('application/json')) return res.status(415).json({error:'JSON only'});
  next();
});
app.use(express.json({limit:'3mb'}),express.static('public'));
app.use((req,res,next)=>{
  const t=/(?:^|; )sid=([a-f0-9]+)/.exec(req.headers.cookie||'')?.[1];
  if(t){req.token=sha(t);req.user=one('SELECT u.id,u.username,u.role FROM sessions s JOIN users u ON u.id=s.user_id WHERE token=? AND expires>?',req.token,Date.now())}
  next();
});
const auth=(req,res,next)=>req.user?next():res.status(401).json({error:'سجّل الدخول أولاً'});
const admin=(req,res,next)=>req.user?.role==='admin'?next():res.status(403).json({error:'غير مصرح'});
const tries=new Map();
const limit=(req,res,next)=>{const now=Date.now();let t=tries.get(req.ip);if(!t||t.until<now)tries.set(req.ip,t={n:0,until:now+9e5});++t.n>10?res.status(429).json({error:'محاولات كثيرة، انتظر 15 دقيقة'}):next()};
const login=(res,id)=>{const t=c.randomBytes(32).toString('hex');run('INSERT INTO sessions VALUES(?,?,?)',sha(t),id,Date.now()+6048e5);res.cookie('sid',t,{httpOnly:true,sameSite:'strict',secure:process.env.NODE_ENV==='production',maxAge:6048e5}).json({ok:1})};

app.post('/api/register',limit,(req,res)=>{
  const {username,email,password}=req.body;
  if(!/^\w{3,20}$/.test(username)||!/^\S+@\S+\.\S+$/.test(email)||typeof password!=='string'||password.length<8) fail('اسم المستخدم 3-20 حرفاً إنجليزياً، وكلمة المرور 8 أحرف على الأقل');
  if(one('SELECT 1 FROM users WHERE username=? OR email=?',username,email)) fail('الاسم أو البريد مستخدم');
  login(res,run('INSERT INTO users(username,email,pass) VALUES(?,?,?)',username,email,hashPass(password)).lastInsertRowid);
});
app.post('/api/login',limit,(req,res)=>{
  const u=one('SELECT * FROM users WHERE email=?',text(req.body.email));
  if(!u||u.blocked||!okPass(text(req.body.password),u.pass)) fail('بيانات الدخول غير صحيحة',401);
  login(res,u.id);
});
app.post('/api/logout',(req,res)=>{run('DELETE FROM sessions WHERE token=?',req.token||'');res.clearCookie('sid').json({ok:1})});
app.get('/api/me',(req,res)=>res.json(req.user||null));
app.get('/api/products',(req,res)=>res.json(q('SELECT p.*,(SELECT COUNT(*) FROM codes WHERE product_id=p.id AND order_id IS NULL) stock FROM products p WHERE active=1 ORDER BY id DESC')));

app.post('/api/orders',auth,(req,res)=>{
  const {items,method,coupon,proof}=req.body;
  if(!['zaincash','asiahawala'].includes(method)||!Array.isArray(items)||!items.length||items.length>30) fail('طلب غير صالح');
  res.json(tx(()=>{
    let total=0;
    const rows=items.map(i=>{const p=one('SELECT id,price FROM products WHERE id=? AND active=1',int(i.id))||fail('منتج غير متوفر');const n=int(i.qty,1,10);total+=p.price*n;return [p.id,n,p.price]});
    if(coupon){const k=one('SELECT percent FROM coupons WHERE code=?',text(coupon,30))||fail('كوبون غير صالح');total=Math.round(total*(100-k.percent)/100)}
    const number='NB-'+c.randomBytes(5).toString('hex').toUpperCase();
    const id=run('INSERT INTO orders(number,user_id,total,method,proof) VALUES(?,?,?,?,?)',number,req.user.id,total,method,image(proof)).lastInsertRowid;
    rows.forEach(r=>run('INSERT INTO items VALUES(?,?,?,?)',id,...r));
    return {number,total};
  }));
});
app.get('/api/orders',auth,(req,res)=>res.json(q('SELECT id,number,total,status,created FROM orders WHERE user_id=? ORDER BY id DESC',req.user.id).map(o=>({...o,codes:o.status==='paid'?q('SELECT p.name,k.secret FROM codes k JOIN products p ON p.id=k.product_id WHERE order_id=?',o.id).map(k=>({name:k.name,code:dec(k.secret)})):[]}))));

const log=(req,a)=>run('INSERT INTO logs(admin_id,action) VALUES(?,?)',req.user.id,a);
app.get('/api/admin',admin,(req,res)=>res.json({
  orders:q("SELECT o.id,number,total,method,proof,username FROM orders o JOIN users u ON u.id=user_id WHERE status='pending'"),
  sales:one("SELECT COALESCE(SUM(total),0) total,COUNT(*) count FROM orders WHERE status='paid'")}));
app.post('/api/admin/products',admin,(req,res)=>{const b=req.body;
  run('INSERT INTO products(name,description,category,region,price,old_price,image) VALUES(?,?,?,?,?,?,?)',text(b.name),text(b.description,1000),text(b.category),text(b.region),int(b.price,1),b.old_price?int(b.old_price):null,image(b.image));
  log(req,'add product '+b.name);res.json({ok:1})});
app.post('/api/admin/products/:id/hide',admin,(req,res)=>{run('UPDATE products SET active=0 WHERE id=?',int(req.params.id));log(req,'hide '+req.params.id);res.json({ok:1})});
app.post('/api/admin/codes',admin,(req,res)=>{const id=int(req.body.product_id,1),list=text(req.body.codes,20000).split('\n').map(s=>s.trim()).filter(Boolean);
  const added=tx(()=>list.reduce((n,k)=>n+Number(run('INSERT OR IGNORE INTO codes(product_id,secret,hash) VALUES(?,?,?)',id,enc(k),sha(k)).changes),0));
  log(req,`add ${added} codes to ${id}`);res.json({added})});
app.post('/api/admin/coupons',admin,(req,res)=>{run('INSERT OR REPLACE INTO coupons VALUES(?,?)',text(req.body.code,30),int(req.body.percent,1,90));log(req,'coupon '+req.body.code);res.json({ok:1})});
app.post('/api/admin/orders/:id',admin,(req,res)=>{
  tx(()=>{
    const o=one("SELECT id FROM orders WHERE id=? AND status='pending'",int(req.params.id))||fail('الطلب عولج سابقاً');
    if(req.body.approve===true) for(const i of q('SELECT * FROM items WHERE order_id=?',o.id)){
      const n=run('UPDATE codes SET order_id=? WHERE id IN (SELECT id FROM codes WHERE product_id=? AND order_id IS NULL LIMIT ?)',o.id,i.product_id,i.qty).changes;
      if(n<i.qty) fail('الأكواد غير كافية');
    }
    run('UPDATE orders SET status=? WHERE id=?',req.body.approve===true?'paid':'rejected',o.id);
    log(req,`order ${o.id} approve=${req.body.approve===true}`);
  });res.json({ok:1});
});
features(app,{db,q,one,run,auth,admin,fail,text,int,hashPass,okPass,limit});
more(app,{db,q,one,run,auth,admin,fail,text,int,image,hashPass});
app.use((e,req,res,next)=>{if(!e.status)console.error(e);res.status(e.status||500).json({error:e.status?e.message:'خطأ في الخادم'})});
app.listen(process.env.PORT||3000,()=>console.log('ready'));
