const en={'المتجر':'Store','دخول':'Sign in','الإدارة':'Admin','خروج':'Sign out','الدعم':'Support','المساعدة':'Help','ألعابك وبطاقاتك الرقمية':'Your digital games and cards','كل الأقسام':'All categories','أضف إلى السلة':'Add to cart','نفد':'Sold out','السلة':'Cart','السلة فارغة، اختر منتجاً من المتجر.':'Your cart is empty.','تأكيد الطلب':'Place order','زين كاش':'Zain Cash','آسيا حوالة':'AsiaHawala','كوبون الخصم':'Coupon','صورة إثبات التحويل':'Transfer receipt','حساب جديد':'New account','إنشاء الحساب':'Create account','البريد':'Email','كلمة المرور':'Password','اسم المستخدم':'Username','مشترياتي':'My purchases','المفضلة':'Favorites','أضف للمفضلة':'Add to favorites','إزالة من المفضلة':'Remove favorite','عروض وتخفيضات':'Deals','وصل حديثاً':'New arrivals','الأكثر مبيعاً':'Best sellers','منتجات مشابهة':'Similar products','الملف الشخصي':'Profile','حفظ':'Save','حذف':'Remove','إرسال':'Send','الدعم الفني':'Customer support'};
const ph={'ابحث عن لعبة أو بطاقة':'Search games and cards','أعلى سعر':'Max price','رسالتك':'Your message'};
let lang=localStorage.lang||'ar',slide=0;
function translate(){document.documentElement.lang=lang;document.documentElement.dir=lang==='en'?'ltr':'rtl';if(lang!=='en')return;
 const w=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);let n;while((n=w.nextNode())){const t=n.data.trim();if(en[t]&&!n.parentElement.closest('.card p,h3'))n.data=en[t]}
 document.querySelectorAll('[placeholder]').forEach(e=>e.placeholder=ph[e.placeholder]||e.placeholder)}
const slides=()=>{const d=products.filter(p=>p.old_price>p.price);return d.length?d.map(p=>`${esc(p.name)}: <s>${money(p.old_price)}</s> ${money(p.price)}`):[lang==='en'?'Games, cards and subscriptions':'ألعاب وبطاقات واشتراكات']};
setInterval(()=>{const b=$('#banner');if(b){const s=slides();b.innerHTML=s[++slide%s.length]}},5000);
const prevList=list;
list=()=>{prevList();document.querySelectorAll('#list .card').forEach(card=>{const id=+card.querySelector('[data-add]').dataset.add,p=products.find(p=>p.id===id),s=products.filter(x=>x.category===p.category&&x.id!==id).slice(0,3);
 if(s.length)card.insertAdjacentHTML('beforeend',`<details><summary>منتجات مشابهة</summary>${s.map(x=>`<p>${esc(x.name)}، ${money(x.price)} <button data-add="${x.id}" ${x.stock?'':'disabled'}>أضف إلى السلة</button></p>`).join('')}</details>`)});translate()};
const prevRender=render;
render=async()=>{await prevRender();const v=location.hash.slice(1)||'home',app=$('#app');
 $('#nav').insertAdjacentHTML('beforeend',`<button data-lang>${lang==='ar'?'English':'العربية'}</button>`);
 if(v==='home')app.insertAdjacentHTML('afterbegin',`<div class="card banner" id="banner">${slides()[0]}</div>`);
 if(v==='account'&&me){const u=await api('profile');app.insertAdjacentHTML('afterbegin',`<h2>الملف الشخصي</h2>${u.avatar?`<img class="avatar" src="${esc(u.avatar)}" alt="">`:''}${form('profile',field('username','اسم المستخدم','text',`required value="${esc(u.username)}"`)+field('email','البريد','email',`required value="${esc(u.email)}"`)+field('avatar','الصورة الشخصية','file','accept="image/png,image/jpeg,image/webp"'),'حفظ')}`)}
 if(v==='admin'&&me?.role==='admin'){const d=await api('admin/manage');app.insertAdjacentHTML('beforeend',`<h3>تعديل منتج (يعيد إظهاره إن كان مخفياً)</h3>${form('admin/edit',field('id','رقم المنتج','number')+field('name','الاسم الجديد','text','')+field('description','الوصف الجديد','text','')+field('price','السعر الجديد','number','')+field('old_price','السعر قبل الخصم (فارغ = بلا خصم)','number',''),'حفظ')}<p>${products.map(p=>`${p.id}: ${esc(p.name)}`).join('<br>')}</p><h3>المستخدمون</h3>${d.users.map(u=>`<p>${u.id}: ${esc(u.username)} (${esc(u.email)}) ${u.role==='admin'?'مدير':`<button data-block="${u.id}">${u.blocked?'إلغاء الحظر':'حظر'}</button> <button data-reset="${u.id}">كلمة مرور مؤقتة</button>`}</p>`).join('')}<h3>التقييمات</h3>${d.reviews.map(r=>`<p>${esc(r.username)}، ${r.stars}/5: ${esc(r.body)} <button data-rev="${r.user_id}" data-product="${r.product_id}">حذف</button></p>`).join('')}`)}
 translate()};
addEventListener('click',e=>{const d=e.target.dataset;
 if('lang' in d){lang=lang==='ar'?'en':'ar';localStorage.lang=lang;act(()=>{})}
 if(d.block)act(()=>api('admin/block',{id:d.block}));
 if(d.reset)act(async()=>{const r=await api('admin/reset',{id:d.reset});say('كلمة المرور المؤقتة (أرسلها لصاحب الحساب): '+r.password)});
 if(d.rev)act(()=>api('admin/unreview',{user:d.rev,product:d.product}))});
act(()=>{});
