const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
const money=n=>n.toLocaleString('en')+' د.ع';
const cats=['ألعاب PC','ألعاب Steam','ألعاب PlayStation','ألعاب Xbox','بطاقات Steam','بطاقات PlayStation','بطاقات Xbox','بطاقات Google Play','بطاقات Apple','اشتراكات','مفاتيح تفعيل','إضافات DLC','بطاقات هدايا','ألعاب مجانية'];
const options=cats.map(c=>`<option>${c}</option>`).join('');
let me,products=[],cart=JSON.parse(localStorage.cart||'[]');
const api=async(url,body)=>{const r=await fetch('/api/'+url,body&&{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const d=await r.json();if(!r.ok)throw Error(d.error);return d};
const say=t=>$('#msg').textContent=t;
const save=()=>{localStorage.cart=JSON.stringify(cart)};
const file=f=>new Promise(r=>{const x=new FileReader();x.onload=()=>r(x.result);x.readAsDataURL(f)});
const field=(n,label,type='text',extra='required')=>`<label for="${n}">${label}</label><input id="${n}" name="${n}" type="${type}" ${extra}>`;
const form=(id,html,btn)=>`<form data-f="${id}">${html}<button>${btn}</button></form>`;

const views={
home(){return `<h1>ألعابك وبطاقاتك الرقمية</h1><input id="q" placeholder="ابحث عن لعبة أو بطاقة"><select id="cat"><option value="">كل الأقسام</option>${options}</select><input id="max" type="number" placeholder="أعلى سعر"><div class="grid" id="list"></div>`},
cart(){const rows=cart.map(i=>{const p=products.find(p=>p.id===i.id);return p?`<p>${esc(p.name)} × ${i.qty}: ${money(p.price*i.qty)} <button data-del="${p.id}">حذف</button></p>`:''}).join('');
 const total=cart.reduce((s,i)=>s+(products.find(p=>p.id===i.id)?.price||0)*i.qty,0);
 return `<h2>السلة</h2>${rows||'<p>السلة فارغة، اختر منتجاً من المتجر.</p>'}<h3>المجموع قبل الكوبون: ${money(total)}</h3>`+(rows?form('order',`<select name="method"><option value="zaincash">زين كاش</option><option value="asiahawala">آسيا حوالة</option></select>${field('coupon','كوبون الخصم','text','')}${field('proof','صورة إثبات التحويل','file','required accept="image/png,image/jpeg,image/webp"')}`,'تأكيد الطلب'):'')},
account(){return me?'<div id="orders"></div>':`<h2>دخول</h2>${form('login',field('email','البريد','email')+field('password','كلمة المرور','password'),'دخول')}<h2>حساب جديد</h2>${form('register',field('username','اسم المستخدم')+field('email','البريد','email')+field('password','كلمة المرور','password'),'إنشاء الحساب')}`},
admin(){return `<h2>لوحة الإدارة</h2><div id="panel"></div><h3>منتج جديد</h3>${form('products',field('name','الاسم')+field('description','الوصف')+`<select name="category">${options}</select>`+field('region','المنطقة الجغرافية')+field('price','السعر','number')+field('old_price','السعر قبل الخصم','number','')+field('image','الصورة','file'),'إضافة المنتج')}<h3>أكواد التفعيل</h3>${form('codes',`<select name="product_id">${products.map(p=>`<option value="${p.id}">${esc(p.name)} (${p.stock})</option>`).join('')}</select><textarea name="codes" placeholder="كود في كل سطر" required></textarea>`,'إضافة الأكواد')}<h3>كوبون</h3>${form('coupons',field('code','الرمز')+field('percent','نسبة الخصم','number'),'حفظ الكوبون')}`}};

function list(){const s=$('#q').value.toLowerCase(),c=$('#cat').value,m=+$('#max').value||Infinity;
 $('#list').innerHTML=products.filter(p=>p.name.toLowerCase().includes(s)&&(!c||p.category===c)&&p.price<=m).map(p=>`<article class="card"><img src="${esc(p.image)}" alt="${esc(p.name)}"><h3>${esc(p.name)}</h3><p>${esc(p.description)}</p><p>${esc(p.category)}، ${esc(p.region)}</p><p>${p.old_price?`<s>${money(p.old_price)}</s> `:''}<b>${money(p.price)}</b></p><button data-add="${p.id}" ${p.stock?'':'disabled'}>${p.stock?'أضف إلى السلة':'نفد'}</button>${me?.role==='admin'?` <button data-hide="${p.id}">إخفاء</button>`:''}</article>`).join('')||'<p>لا توجد منتجات مطابقة.</p>'}

async function render(){
 [me,products]=await Promise.all([api('me'),api('products')]);
 let v=location.hash.slice(1);if(!views[v]||(v==='admin'&&me?.role!=='admin'))v='home';
 $('#nav').innerHTML=`<a href="#home">المتجر</a><a href="#cart">السلة (${cart.length})</a><a href="#account">${me?esc(me.username):'دخول'}</a>${me?.role==='admin'?'<a href="#admin">الإدارة</a>':''}${me?'<button data-out>خروج</button>':''}`;
 $('#app').innerHTML=views[v]();
 if(v==='home')list();
 if(v==='account'&&me){const o=await api('orders');$('#orders').innerHTML='<h2>مشترياتي</h2>'+(o.map(o=>`<div class="card"><b>${o.number}</b><p>${money(o.total)}، ${{pending:'قيد المراجعة',paid:'مكتمل',rejected:'مرفوض'}[o.status]}</p>${o.codes.map(c=>`<p>${esc(c.name)}: <code>${esc(c.code)}</code></p>`).join('')}</div>`).join('')||'<p>لا توجد طلبات بعد.</p>')}
 if(v==='admin'){const d=await api('admin');$('#panel').innerHTML=`<p>المبيعات: ${money(d.sales.total)} من ${d.sales.count} طلب</p>`+d.orders.map(o=>`<div class="card"><b>${o.number}</b> ${esc(o.username)}، ${money(o.total)}، ${o.method}<br><img src="${esc(o.proof)}" alt="إثبات التحويل"><br><button data-ok="${o.id}">قبول</button> <button data-no="${o.id}">رفض</button></div>`).join('')}
}
const act=async f=>{try{say('');await f();await render()}catch(e){say(e.message)}};
addEventListener('hashchange',()=>act(()=>{}));
addEventListener('input',e=>{if(['q','cat','max'].includes(e.target.id))list()});
addEventListener('click',e=>{const d=e.target.dataset;
 if(d.add)act(()=>{const i=cart.find(i=>i.id===+d.add);i?i.qty=Math.min(10,i.qty+1):cart.push({id:+d.add,qty:1});save();say('أضيف إلى السلة')});
 if(d.del)act(()=>{cart=cart.filter(i=>i.id!==+d.del);save()});
 if(d.hide)act(()=>api(`admin/products/${d.hide}/hide`,{}));
 if(d.ok||d.no)act(()=>api('admin/orders/'+(d.ok||d.no),{approve:!!d.ok}));
 if('out' in d)act(()=>api('logout',{}))});
addEventListener('submit',e=>{e.preventDefault();const f=e.target,id=f.dataset.f;act(async()=>{
 const b=Object.fromEntries(new FormData(f));
 for(const k of ['image','proof'])if(b[k])b[k]=await file(b[k]);
 if(id==='order'){const r=await api('orders',{...b,items:cart});cart=[];save();say(`استلمنا طلبك ${r.number}. حوّل ${money(r.total)}، وتظهر الأكواد بعد مراجعة الدفع.`)}
 else{await api(['products','codes','coupons'].includes(id)?'admin/'+id:id,b);say('تم الحفظ')}})});

