const CACHE_NAME='nabd-shell-v5-premium-store';
const APP_SHELL=['./','./index.html','./nabd-store.css','./manifest.json','./icon.svg'];
self.addEventListener('install',event=>{
 event.waitUntil((async()=>{
  const cache=await caches.open(CACHE_NAME);
  await Promise.all(APP_SHELL.map(async path=>{try{const response=await fetch(path,{cache:'reload'});if(response.ok)await cache.put(path,response)}catch(_){}}));
  await self.skipWaiting();
 })());
});
self.addEventListener('activate',event=>{
 event.waitUntil((async()=>{
  const keys=await caches.keys();
  await Promise.all(keys.filter(key=>key.startsWith('nabd-')&&key!==CACHE_NAME).map(key=>caches.delete(key)));
  await self.clients.claim();
 })());
});
self.addEventListener('fetch',event=>{
 const request=event.request;
 if(request.method!=='GET'||new URL(request.url).origin!==self.location.origin)return;
 if(request.mode==='navigate'){
  event.respondWith((async()=>{
   try{
    const response=await fetch(request);
    if(response.ok){const cache=await caches.open(CACHE_NAME);cache.put('./index.html',response.clone())}
    return response;
   }catch(_){
    return (await caches.match(request))||(await caches.match('./index.html'))||new Response('أنت غير متصل بالإنترنت. افتح المتجر بعد عودة الاتصال.',{status:503,headers:{'Content-Type':'text/plain;charset=utf-8'}});
   }
  })());
  return;
 }
 event.respondWith((async()=>{
  const cached=await caches.match(request);
  try{
   const response=await fetch(request);
   if(response.ok){const cache=await caches.open(CACHE_NAME);cache.put(request,response.clone())}
   return response;
  }catch(_){return cached||new Response('',{status:504})}
 })());
});
