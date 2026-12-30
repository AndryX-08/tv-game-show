importScripts('https://www.gstatic.com/firebasejs/9.23.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/9.23.0/firebase-messaging-compat.js');

const firebaseConfig = {
  apiKey: "AIzaSyAs9kwrZnnBTOaBzkLn6ZhLN5mfWWmXcl4",
  authDomain: "tv-game-night.firebaseapp.com",
  databaseURL: "https://tv-game-night-default-rtdb.europe-west1.firebasedatabase.app",
  projectId: "tv-game-night",
  storageBucket: "tv-game-night.firebasestorage.app",
  messagingSenderId: "570468387403",
  appId: "1:570468387403:web:1bcd29c85f8e8d00539bce",
  measurementId: "G-6LYXHB8VCJ"
};

try{
  firebase.initializeApp(firebaseConfig);
  const messaging=firebase.messaging();
  messaging.onBackgroundMessage(payload=>{
    const title=payload.notification?.title||payload.data?.title||'Nuovo invito';
    const body=payload.notification?.body||payload.data?.body||'Apri per partecipare.';
    self.registration.showNotification(title,{
      body,
      icon:'./Icone/icon-192.png',
      badge:'./Icone/favicon.svg',
      tag:payload.data?.inviteId?`game-invite-${payload.data.inviteId}`:'game-invite',
      renotify:true,
      data:{
        url:payload.data?.inviteId?`./?inviteId=${encodeURIComponent(payload.data.inviteId)}`:(payload.data?.url||'./'),
        inviteId:payload.data?.inviteId||''
      }
    });
  });
}catch(err){
  console.warn('Firebase Messaging non inizializzato nel service worker:',err);
}

const CACHE_NAME = 'tv-game-night-v43';
const ROOT = new URL('./', self.registration.scope);
const APP_SHELL = [
  './',
  './index.html',
  './404.html',
  './script.js',
  './cookie-consent.js',
  './cookie-consent.css',
  './style.css',
  './BebasNeue-Regular.ttf',
  './Nunito-Variable.ttf',
  './beat-strike/body.woff',
  './beat-strike/title.woff',
  './beat-strike/impact.woff',
  './beat-strike/host.js',
  './manifest.webmanifest',
  './Icone/favicon.svg',
  './Icone/logo.png',
  './Icone/icon-192.png',
  './Icone/apple-touch-icon.png',
  './Icone_syst/home.png',
  './Icone_syst/replay.png',
  './Icone_syst/terminal.png',
  './Icone_syst/wireless-symbol.png',
  './host.html',
  './play.html',
  './privacy-policy.html',
  './termini-condizioni.html'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys
        .filter(key => key.startsWith('tv-game-night-') && key !== CACHE_NAME)
        .map(key => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const url=event.notification.data?.url||'./';
  const inviteId=event.notification.data?.inviteId||'';
  event.waitUntil(
    clients.matchAll({type:'window',includeUncontrolled:true}).then(clientList=>{
      const target=clientList.find(client=>client.url.includes(self.location.origin));
      if(target){
        target.postMessage({type:'gameInviteClick',inviteId});
        target.focus();
        return target.navigate?target.navigate(url):undefined;
      }
      return clients.openWindow(url);
    })
  );
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;

  const url=new URL(event.request.url);
  // Optional external resources must never be intercepted or cached here.
  if(url.origin!==ROOT.origin || !url.pathname.startsWith(ROOT.pathname))return;
  event.respondWith((async()=>{
    const cache=await caches.open(CACHE_NAME);
    const navigation=event.request.mode==='navigate';
    const relative=url.pathname.slice(ROOT.pathname.length);
    // Keep privacy, host and game pages separate from the cached home.
    const key=navigation && (!relative || relative==='index.html')
      ? new URL('index.html',ROOT).href : event.request;
    if(!navigation){
      const cached=await cache.match(key);
      if(cached)return cached;
    }
    let response;
    try {
      response=await fetch(event.request);
    }catch{
      const cached=await cache.match(key);
      if(cached)return cached;
      if(navigation && relative && !relative.includes('.')){
        // The local 404 bridge validates the app route and restores its base.
        return (await cache.match(new URL('404.html',ROOT).href)) || Response.error();
      }
      return Response.error();
    }
    if(response.status===200 && !response.redirected){
      try { await cache.put(key,response.clone()); } catch { /* storage unavailable */ }
    }
    return response;
  })());
});
