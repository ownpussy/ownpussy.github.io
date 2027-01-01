/* Liberty Circle service worker: keeps the app page itself available offline.
   - Same-origin GET of the app page only. Cross-origin requests (feeds, maps, chat relays) are never touched or cached here.
   - Network first (you always get the newest app when online); the saved copy is used only when the network fails.
   - It stores no personal data: the page is the encrypted app shell. Feed data is saved by the app in its own encrypted store.
   - Scope is the folder this worker was registered from, so /liberty-circle/ stays under that path. */
const CACHE='liberty-circle-shell-v7';
const keyOf=u=>{const x=new URL(u);return x.origin+x.pathname};
self.addEventListener('install',e=>{self.skipWaiting()});
self.addEventListener('activate',e=>{e.waitUntil((async()=>{for(const k of await caches.keys())if((k.startsWith('fst-shell-')||k.startsWith('liberty-circle-shell-'))&&k!==CACHE)await caches.delete(k);await self.clients.claim()})())});
/* the page asks the worker to save the page it is showing right now (the first visit happens before the worker controls the page) */
self.addEventListener('message',e=>{const d=e.data;if(!d||d.t!=='cache'||typeof d.u!=='string')return;let u;try{u=new URL(d.u)}catch(x){return}if(u.origin!==self.location.origin)return;
  e.waitUntil((async()=>{try{const res=await fetch(u.origin+u.pathname,{cache:'reload'});if(res&&res.ok&&res.type==='basic'&&/text\/html/.test(res.headers.get('content-type')||''))await(await caches.open(CACHE)).put(keyOf(u.href),res)}catch(x){}})())});
self.addEventListener('fetch',e=>{const r=e.request;if(r.method!=='GET')return;const u=new URL(r.url);if(u.origin!==self.location.origin)return;
  const isPage=r.mode==='navigate'||/\/(index\.html)?$/.test(u.pathname)||/\.html$/.test(u.pathname);
  const isHelper=/\/(family-place|trip|trip-ui|share-gate|share-ui|bitchat|ux|cams|family-route|family-route-ui|trip-plan|trip-plan-ui)\.js$/.test(u.pathname);
  if(!isPage&&!isHelper)return;
  e.respondWith((async()=>{const c=await caches.open(CACHE);
    try{const res=await Promise.race([fetch(r),new Promise((_,rej)=>setTimeout(()=>rej(new Error('slow')),8000))]);
      if(res&&res.ok&&res.type==='basic'&&(isHelper||/text\/html/.test(res.headers.get('content-type')||'')))c.put(keyOf(r.url),res.clone()).catch(()=>{});return res}
    catch(err){const base=new URL('./',self.location).href;const m=await c.match(keyOf(r.url))||(r.mode==='navigate'?await c.match(base):null)||(r.mode==='navigate'?await c.match(new URL('index.html',base).href):null);if(m)return m;throw err}})())});
