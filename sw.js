// غيّر رقم النسخة كل ما تحدّث الملفات
const V="pixel-v24",SHELL=["./","index.html","config.js","manifest.json","icon-192.png","icon-512.png"];
const PRIVATE=/\/(panel-|admin-)/; // ملفات الإدارة ما تنخزن أبداً بذاكرة المتصفح المشتركة
self.addEventListener("install",e=>{e.waitUntil(caches.open(V).then(c=>Promise.allSettled(SHELL.map(u=>c.add(u)))).then(()=>self.skipWaiting()));});
self.addEventListener("activate",e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(n=>n!==V).map(n=>caches.delete(n)))).then(()=>self.clients.claim()));});
self.addEventListener("fetch",e=>{
  const r=e.request,u=new URL(r.url);
  if(r.method!=="GET"||u.origin!==location.origin||PRIVATE.test(u.pathname))return;
  e.respondWith(fetch(r).then(res=>{if(res.ok){const c=res.clone();caches.open(V).then(x=>x.put(r,c));}return res;}).catch(()=>caches.match(r).then(m=>m||caches.match("index.html"))));
});
