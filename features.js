export default function features(app,{db,q,one,run,auth,admin,fail,text,int,hashPass,okPass,limit}){
db.exec(`CREATE TABLE IF NOT EXISTS favorites(user_id INT,product_id INT,UNIQUE(user_id,product_id));
CREATE TABLE IF NOT EXISTS reviews(user_id INT,product_id INT,stars INT,body TEXT,UNIQUE(user_id,product_id));
CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY,user_id INT,from_admin INT DEFAULT 0,body TEXT,at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS notices(id INTEGER PRIMARY KEY,user_id INT,body TEXT,at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TRIGGER IF NOT EXISTS order_notice AFTER UPDATE OF status ON orders BEGIN
 INSERT INTO notices(user_id,body) VALUES(NEW.user_id,'الطلب '||NEW.number||CASE NEW.status WHEN 'paid' THEN ' مكتمل، أكوادك في صفحة حسابك' ELSE ' مرفوض، راسل الدعم' END);END;`);
app.get('/api/public',(req,res)=>res.json({
 best:q("SELECT product_id id FROM items JOIN orders o ON o.id=order_id WHERE status='paid' GROUP BY product_id ORDER BY SUM(qty) DESC LIMIT 4").map(r=>r.id),
 reviews:q('SELECT r.product_id,stars,body,username FROM reviews r JOIN users u ON u.id=r.user_id')}));
app.get('/api/mine',auth,(req,res)=>{const id=req.user.id;res.json({
 favorites:q('SELECT product_id FROM favorites WHERE user_id=?',id).map(r=>r.product_id),
 points:Math.floor(one("SELECT COALESCE(SUM(total),0) t FROM orders WHERE user_id=? AND status='paid'",id).t/1000),
 notices:q('SELECT body,at FROM notices WHERE user_id=? ORDER BY id DESC LIMIT 10',id),
 messages:q('SELECT from_admin,body FROM messages WHERE user_id=? ORDER BY id',id)})});
app.post('/api/favorites',auth,(req,res)=>{const a=[req.user.id,int(req.body.id,1)];
 if(!run('DELETE FROM favorites WHERE user_id=? AND product_id=?',...a).changes) run('INSERT INTO favorites VALUES(?,?)',...a);
 res.json({ok:1})});
app.post('/api/reviews',auth,(req,res)=>{const id=int(req.body.product_id,1);
 if(!one("SELECT 1 FROM items JOIN orders o ON o.id=order_id WHERE user_id=? AND product_id=? AND status='paid'",req.user.id,id)) fail('التقييم متاح بعد شراء المنتج');
 run('INSERT OR REPLACE INTO reviews VALUES(?,?,?,?)',req.user.id,id,int(req.body.stars,1,5),text(req.body.body,500));res.json({ok:1})});
app.post('/api/support',auth,(req,res)=>{run('INSERT INTO messages(user_id,body) VALUES(?,?)',req.user.id,text(req.body.body,1000));res.json({ok:1})});
app.post('/api/password',auth,limit,(req,res)=>{const {old,next}=req.body;
 if(!okPass(text(old),one('SELECT pass FROM users WHERE id=?',req.user.id).pass)) fail('كلمة المرور الحالية غير صحيحة');
 if(typeof next!=='string'||next.length<8) fail('كلمة المرور الجديدة 8 أحرف على الأقل');
 run('UPDATE users SET pass=? WHERE id=?',hashPass(next),req.user.id);
 run('DELETE FROM sessions WHERE user_id=? AND token<>?',req.user.id,req.token);res.json({ok:1})});
app.get('/api/admin/extra',admin,(req,res)=>{
 const since=d=>one("SELECT COALESCE(SUM(total),0) total,COUNT(*) count FROM orders WHERE status='paid' AND created>=datetime('now',?)",d);
 res.json({day:since('-1 day'),week:since('-7 days'),month:since('-30 days'),
 messages:q('SELECT m.user_id,username,from_admin,body FROM messages m JOIN users u ON u.id=m.user_id ORDER BY m.id DESC LIMIT 50'),
 logs:q('SELECT action,at FROM logs ORDER BY id DESC LIMIT 20')})});
app.post('/api/admin/reply',admin,(req,res)=>{run('INSERT INTO messages(user_id,from_admin,body) VALUES(?,1,?)',int(req.body.user_id,1),text(req.body.body,1000));res.json({ok:1})});
}
