let pub={best:[],reviews:[]},mine={favorites:[],notices:[],messages:[],points:0};
const area=(n,label)=>`<textarea name="${n}" aria-label="${label}" placeholder="${label}" required></textarea>`;
const names=ids=>ids.map(id=>products.find(p=>p.id===id)).filter(Boolean);
const row=(title,items)=>items.length?`<h2>${title}</h2><div class="grid">${items.map(p=>`<div class="card"><img src="${esc(p.image)}" alt=""><h3>${esc(p.name)}</h3><b>${money(p.price)}</b><br><button data-add="${p.id}" ${p.stock?'':'disabled'}>أضف إلى السلة</button></div>`).join('')}</div>`:'';
views.help=()=>`<h2>الأسئلة الشائعة</h2><h3>متى يصلني الكود؟</h3><p>بعد أن تتأكد الإدارة من وصول المبلغ، ويظهر في صفحة حسابك.</p><h3>هل يعمل الكود في كل الدول؟</h3><p>راجع المنطقة الجغرافية المكتوبة على المنتج قبل الشراء.</p>
<h2>الاسترجاع والاستبدال</h2><p>الكود الذي تم عرضه لا يُسترجع، إلا إذا كان غير صالح أو مختلفاً عما طلبت. راسل الدعم مع رقم الطلب.</p>
<h2>شروط الاستخدام والخصوصية</h2><p>نحفظ اسم المستخدم والبريد والطلبات وصور إثبات الدفع لتنفيذ مشترياتك. أنت مسؤول عن سرية حسابك.</p>`;
views.support=()=>me?`<h2>الدعم الفني</h2>${mine.messages.map(m=>`<p class="card">${m.from_admin?'الدعم':'أنت'}: ${esc(m.body)}</p>`).join('')}${form('support',area('body','رسالتك'),'إرسال')}`:'<p>سجّل الدخول لمراسلة الدعم.</p>';
const baseList=list;
list=()=>{baseList();document.querySelectorAll('#list .card').forEach(card=>{const id=+card.querySelector('[data-add]').dataset.add,r=pub.reviews.filter(r=>r.product_id===id);
 card.insertAdjacentHTML('beforeend',(me?` <button data-fav="${id}">${mine.favorites.includes(id)?'إزالة من المفضلة':'أضف للمفضلة'}</button>`:'')+(r.length?`<details><summary>★ ${(r.reduce((s,x)=>s+x.stars,0)/r.length).toFixed(1)} (${r.length})</summary>${r.map(x=>`<p>${esc(x.username)}: ${x.stars}/5، ${esc(x.body)}</p>`).join('')}</details>`:''))})};
const baseRender=render;
render=async()=>{
 [pub,me]=await Promise.all([api('public'),api('me')]);
 if(me)mine=await api('mine');else mine={favorites:[],notices:[],messages:[],points:0};
 await baseRender();
 const v=location.hash.slice(1)||'home',app=$('#app');
 $('#nav').insertAdjacentHTML('afterbegin','<a href="#support">الدعم</a><a href="#help">المساعدة</a>');
 if(v==='home')app.insertAdjacentHTML('beforeend',row('عروض وتخفيضات',products.filter(p=>p.old_price>p.price).slice(0,4))+row('وصل حديثاً',products.slice(0,4))+row('الأكثر مبيعاً',names(pub.best)));
 if(v==='account'&&me){const level=mine.points>=500?'ذهبي':mine.points>=100?'فضي':'برونزي';
  app.insertAdjacentHTML('afterbegin',`<p class="card">نقاطك: ${mine.points}، مستواك: ${level}</p>`+mine.notices.map(n=>`<p>${esc(n.body)}</p>`).join('')+row('المفضلة',names(mine.favorites)));
  app.insertAdjacentHTML('beforeend',`<h2>قيّم مشترياتك</h2>${form('reviews',`<select name="product_id">${products.map(p=>`<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select>${field('stars','النجوم من 1 إلى 5','number','required min="1" max="5"')}${area('body','رأيك')}`,'نشر التقييم')}<h2>تغيير كلمة المرور</h2>${form('password',field('old','الحالية','password')+field('next','الجديدة','password'),'تغيير')}`)}
 if(v==='admin'&&me?.role==='admin'){const d=await api('admin/extra');
  app.insertAdjacentHTML('beforeend',`<h3>المبيعات حسب تاريخ الطلب</h3>${[['آخر 24 ساعة',d.day],['آخر 7 أيام',d.week],['آخر 30 يوماً',d.month]].map(([t,s])=>`<p>${t}: ${money(s.total)} (${s.count})</p>`).join('')}<h3>رسائل الدعم</h3>${d.messages.map(m=>`<p class="card">${m.from_admin?'رد إلى':'من'} ${esc(m.username)} (رقم ${m.user_id}): ${esc(m.body)}</p>`).join('')}${form('admin/reply',field('user_id','رقم المستخدم','number')+area('body','الرد'),'إرسال الرد')}<h3>سجل الإدارة</h3>${d.logs.map(l=>`<p>${esc(l.at)}: ${esc(l.action)}</p>`).join('')}`)}
};
addEventListener('click',e=>{const id=e.target.dataset.fav;if(id)act(()=>api('favorites',{id}))});

