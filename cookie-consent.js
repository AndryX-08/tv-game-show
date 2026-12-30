(() => {
  'use strict';
  const KEY = 'tvgn-cookie-consent';
  const VERSION = 1;
  const MAX_AGE = 185 * 24 * 60 * 60 * 1000;
  const base = new URL('./', document.currentScript.src);
  const denied = () => ({analytics:false, external:false});
  function read() {
    try {
      const item = JSON.parse(localStorage.getItem(KEY));
      if (!item || item.version !== VERSION ||
          !Number.isFinite(item.at) || item.at > Date.now() ||
          Date.now() - item.at >= MAX_AGE ||
          typeof item.analytics !== 'boolean' || typeof item.external !== 'boolean') return null;
      return item;
    } catch { return null; }
  }

  let choice = read(), inMemoryOnly = false;
  let dialog, more, stats, external, lastFocus;
  let analyticsStarted = false, analyticsLoading = null;
  let firebaseApp = null;
  // No Google analytics script or consent-mode network pings are loaded by default.
  window['ga-disable-G-6LYXHB8VCJ'] = !choice?.analytics;

  function clearAnalyticsCookies() {
    // Remove known first-party analytics cookies, keeping authentication
    // and functional preferences intact. Third-party/HttpOnly cookies
    // cannot be deleted from this origin.
    const names = document.cookie.split(';').map(c=>c.split('=')[0].trim())
      .filter(n=>/^(_ga(?:_|$)|_gid$|_gat(?:_|$)|_gac_|_gcl_)/.test(n));
    const host = location.hostname;
    const domains = ['', host];
    const parts = host.split('.');
    for (let i=1;i<parts.length-1;i++) domains.push(parts.slice(i).join('.'));
    const paths = new Set(['/']);
    const segments = location.pathname.split('/').filter(Boolean);
    for(let i=1;i<=segments.length;i++) {
      const p='/'+segments.slice(0,i).join('/');
      paths.add(p); paths.add(p+'/');
    }
    paths.add(base.pathname);
    for (const n of names) for (const path of paths) for (const domain of domains) {
      document.cookie = n+'=; Max-Age=0; Path='+path+(domain?'; Domain='+domain:'')+'; SameSite=Lax';
    }
  }

  function enableAnalytics() {
    if (!choice?.analytics || !firebaseApp || analyticsLoading || analyticsStarted) return;
    if (!window.firebase) return;
    if (typeof firebase.analytics === 'function') { initializeAnalytics(); return; }
    const script = document.createElement('script');
    script.src = 'https://www.gstatic.com/firebasejs/9.23.0/firebase-analytics-compat.js';
    script.async = true;
    analyticsLoading = script;
    script.onload = () => {
      analyticsLoading = null;
      if (choice?.analytics) initializeAnalytics();
      else script.remove();
    };
    script.onerror = () => { analyticsLoading = null; script.remove(); };
    document.head.append(script);
  }
  function initializeAnalytics() {
    if (!choice?.analytics || analyticsStarted) return;
    try {
      // isSupported resolves asynchronously. Recheck the latest preference
      // before constructing the SDK or permitting any collection.
      Promise.resolve(firebase.analytics.isSupported?.() ?? true).then(supported=>{
        if (!supported || !choice?.analytics || analyticsStarted) return;
        window['ga-disable-G-6LYXHB8VCJ'] = false;
        const analytics = firebase.analytics(firebaseApp);
        analyticsStarted = true;
        analytics.setAnalyticsCollectionEnabled(true);
      }).catch(e=>console.warn('Analytics non disponibile:',e));
    } catch (e) { console.warn('Analytics non disponibile:',e); }
  }

  function apply(previous) {
    const allow = choice?.analytics === true;
    window['ga-disable-G-6LYXHB8VCJ'] = !allow;
    if (!allow) {
      if (analyticsLoading) { analyticsLoading.remove(); analyticsLoading = null; }
      if (analyticsStarted) {
        try { firebase.analytics(firebaseApp).setAnalyticsCollectionEnabled(false); } catch {}
      }
      try { clearAnalyticsCookies(); } catch { /* cookies disabled by browser */ }
    } else enableAnalytics();
    updateEmbeds();
    window.dispatchEvent(new CustomEvent('tvgn:consentchange',{detail:{...(choice||denied())}}));
    // A full reload on analytics revocation removes the loaded vendor JS,
    // intervals and event hooks. The preference has already been saved.
    if (!allow && !inMemoryOnly && (analyticsStarted || previous?.analytics) && document.visibilityState!=='prerender') location.reload();
  }

  function updateEmbeds() {
    for (const frame of document.querySelectorAll('iframe[data-cookie-src]')) {
      const active = frame.closest('.screen')?.classList.contains('active');
      const allowed = choice?.external === true && active;
      if (allowed) {
        if (frame.getAttribute('src') !== frame.dataset.cookieSrc) frame.src = frame.dataset.cookieSrc;
        frame.hidden = false;
      } else {
        if (frame.hasAttribute('src')) frame.removeAttribute('src');
        frame.hidden = true;
      }
      const placeholder = document.getElementById(frame.id+'-consent');
      if (placeholder) placeholder.hidden = choice?.external === true;
    }
  }
  function open() {
    if (!dialog || dialog.open) return;
    lastFocus = document.activeElement;
    stats.checked = choice?.analytics === true;
    external.checked = choice?.external === true;
    more.hidden = true;
    dialog.querySelector('[data-consent-save]').hidden=true;
    dialog.querySelector('[data-consent-custom]').setAttribute('aria-expanded','false');
    dialog.showModal();
  }
  function save(analytics, externalContent) {
    const previous = choice;
    choice = {version:VERSION,at:Date.now(),analytics:!!analytics,external:!!externalContent};
    try {
      localStorage.setItem(KEY, JSON.stringify(choice));
      inMemoryOnly=false;
    } catch {
      inMemoryOnly=true;
      try { localStorage.removeItem(KEY); } catch {}
    }
    const url=new URL(location.href);
    if(url.searchParams.get('cookies')==='1'){
      url.searchParams.delete('cookies');
      history.replaceState(history.state,'',url);
    }
    if (dialog?.open) dialog.close();
    if (lastFocus?.isConnected) lastFocus.focus({preventScroll:true});
    apply(previous);
  }
  function render() {
    if (dialog) return;
    const el = document.createElement('dialog');
    el.id = 'tvgn-consent';
    el.setAttribute('aria-labelledby','tvgn-consent-title');
    el.setAttribute('aria-describedby','tvgn-consent-description');
    el.innerHTML = `
      <div class="consent-panel">
        <div class="consent-brand"><span class="consent-shield" aria-hidden="true">✓</span> TV GAME NIGHT</div>
        <h2 id="tvgn-consent-title">La tua privacy</h2>
        <p id="tvgn-consent-description">Usiamo strumenti necessari per il login e il gioco. Con il tuo consenso possiamo misurare le visite con Google Analytics e mostrare contenuti di servizi esterni.</p>
        <p class="consent-note">Puoi giocare anche scegliendo solo i necessari. Gli annunci pubblicitari sono disattivati.</p>
        <div class="consent-options" id="tvgn-consent-options" hidden>
          <div class="consent-option"><div><strong>Necessari</strong><small>Accesso, partite, preferenze e memoria del consenso.</small></div><span class="consent-required">Sempre attivi</span></div>
          <label class="consent-option"><span><strong>Statistiche</strong><small>Google Firebase Analytics per capire come viene usato il sito.</small></span><input type="checkbox" id="tvgn-consent-analytics" role="switch"></label>
          <label class="consent-option"><span><strong>Contenuti esterni</strong><small>Giochi di ed0.it e dialed.gg e immagini di Unsplash e TMDB. I fornitori possono ricevere dati tecnici e usare propri cookie.</small></span><input type="checkbox" id="tvgn-consent-external" role="switch"></label>
        </div>
        <div class="consent-actions">
          <button type="button" class="consent-choice" data-consent-reject>Solo necessari</button>
          <button type="button" class="consent-choice" data-consent-custom aria-controls="tvgn-consent-options" aria-expanded="false">Personalizza</button>
          <button type="button" class="consent-choice" data-consent-accept>Accetta tutti</button>
          <button type="button" class="consent-choice consent-save" data-consent-save hidden>Salva preferenze</button>
        </div>
        <a class="consent-privacy" href="${new URL('privacy-policy.html#cookie',base)}">Informativa privacy e cookie</a>
      </div>`;
    document.body.append(el);
    dialog=el;
    more=el.querySelector('.consent-options');
    stats=el.querySelector('#tvgn-consent-analytics');
    external=el.querySelector('#tvgn-consent-external');
    const custom=el.querySelector('[data-consent-custom]');
    const saveButton=el.querySelector('[data-consent-save]');
    el.addEventListener('cancel',e=>{ e.preventDefault(); save(false,false); });
    el.querySelector('[data-consent-reject]').onclick=()=>save(false,false);
    el.querySelector('[data-consent-accept]').onclick=()=>save(true,true);
    saveButton.onclick=()=>save(stats.checked,external.checked);
    custom.onclick=()=>{
      more.hidden=!more.hidden;
      saveButton.hidden=more.hidden;
      custom.setAttribute('aria-expanded',String(!more.hidden));
      if(!more.hidden)stats.focus();
    };
    el.addEventListener('close',()=>{saveButton.hidden=true;});
    for (const a of document.querySelectorAll('[data-cookie-policy]')) a.href = new URL('privacy-policy.html#cookie',base);
    if (!choice || new URLSearchParams(location.search).get('cookies')==='1') open();
    apply(choice);
  }
  window.TVGNConsent = Object.freeze({
    allows:category => ['analytics','external'].includes(category)&&choice?.[category]===true,
    open,
    updateEmbeds,
    attachFirebase(app) { firebaseApp=app; enableAnalytics(); }
  });
  document.addEventListener('click',e=>{
    if(e.target.closest('[data-cookie-settings]')) {e.preventDefault();open();}
  });
  window.addEventListener('storage',e=>{
    if(e.key!==KEY && e.key!==null)return;
    const previous=choice;
    choice=read();
    inMemoryOnly=false;
    if (choice && dialog?.open)dialog.close();
    if (!choice)open();
    apply(previous);
  });
  // A restored tab can miss storage notifications while frozen.
  function refreshConsent() {
    if(inMemoryOnly)return;
    const saved=read();
    if(JSON.stringify(saved)===JSON.stringify(choice))return;
    const previous=choice;
    choice=saved;
    if(!choice)open();
    else if(dialog?.open)dialog.close();
    apply(previous);
  }
  window.addEventListener('pageshow',refreshConsent);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshConsent();});
  if (document.readyState==='loading') document.addEventListener('DOMContentLoaded',render,{once:true});
  else render();
})();
