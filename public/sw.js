const prefix='sitefold:'+self.registration.scope+':'
const key=prefix+'BUILD_ID'
const pages=APP_ASSETS
self.addEventListener('install',e=>e.waitUntil(caches.open(key).then(c=>c.addAll(pages))))
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith(prefix)&&k!==key).map(k=>caches.delete(k))))))
self.addEventListener('fetch',e=>{
  if(e.request.method==='GET'&&pages.some(p=>new URL(p,self.registration.scope).href===e.request.url)){
    e.respondWith(caches.open(key).then(c=>c.match(e.request)).then(response=>response||fetch(e.request)))
  }
})
