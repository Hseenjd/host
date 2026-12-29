import c from 'node:crypto';
export default function more(app,{db,q,one,run,auth,admin,fail,text,int,image,hashPass}){
for(const col of ['blocked INT DEFAULT 0','avatar TEXT']) try{db.exec('ALTER TABLE users ADD '+col)}catch{}
const log=(req,a)=>run('INSERT INTO logs(admin_id,action) VALUES(?,?)',req.user.id,a);
app.get('/api/profile',auth,(req,res)=>res.json(one('SELECT username,email,avatar FROM users WHERE id=?',req.user.id)));
app.post('/api/profile',auth,(req,res)=>{const {username,email,avatar}=req.body,id=req.user.id;
 if(!/^\w{3,20}$/.test(username)||!/^\S+@\S+\.\S+$/.test(email)) fail('اسم المستخدم أو البريد غير صالح');
 if(one('SELECT 1 FROM users WHERE (username=? OR email=?) AND id<>?',username,email,id)) fail('الاسم أو البريد مستخدم');
 run('UPDATE users SET username=?,email=?,avatar=COALESCE(?,avatar) WHERE id=?',username,email,avatar?image(avatar):null,id);res.json({ok:1})});
app.get('/api/admin/manage',admin,(req,res)=>res.json({users:q('SELECT id,username,email,role,blocked FROM users'),reviews:q('SELECT r.*,username FROM reviews r JOIN users u ON u.id=r.user_id')}));
app.post('/api/admin/edit',admin,(req,res)=>{const b=req.body,id=int(b.id,1);
 run('UPDATE products SET name=COALESCE(?,name),description=COALESCE(?,description),price=COALESCE(?,price),old_price=?,active=1 WHERE id=?',b.name?text(b.name):null,b.description?text(b.description,1000):null,b.price?int(b.price,1):null,b.old_price?int(b.old_price):null,id);
 log(req,'edit product '+id);res.json({ok:1})});
const target=req=>{const u=one("SELECT id FROM users WHERE id=? AND role<>'admin'",int(req.body.id,1))||fail('لا يمكن تنفيذ العملية على هذا الحساب');run('DELETE FROM sessions WHERE user_id=?',u.id);return u.id};
app.post('/api/admin/block',admin,(req,res)=>{const id=target(req);run('UPDATE users SET blocked=1-blocked WHERE id=?',id);log(req,'toggle block '+id);res.json({ok:1})});
app.post('/api/admin/reset',admin,(req,res)=>{const id=target(req),password=c.randomBytes(9).toString('base64url');run('UPDATE users SET pass=? WHERE id=?',hashPass(password),id);log(req,'reset password '+id);res.json({password})});
app.post('/api/admin/unreview',admin,(req,res)=>{run('DELETE FROM reviews WHERE user_id=? AND product_id=?',int(req.body.user),int(req.body.product));log(req,'delete review');res.json({ok:1})});
}
