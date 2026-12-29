// الشبكة أولاً حتى تظهر التحديثات، والنسخة المحفوظة عند انقطاع الإنترنت
self.addEventListener('fetch',e=>{
  if(e.request.method!=='GET'||!e.request.url.startsWith(self.location.origin))return;
  e.respondWith(fetch(e.request).then(r=>{if(r.ok){const c=r.clone();caches.open('nabd').then(x=>x.put(e.request,c))}return r}).catch(()=>caches.match(e.request)));
});
