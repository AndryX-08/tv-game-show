const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const read=name=>fs.readFileSync(__dirname+'/'+name,'utf8');
const key='tvgn-cookie-consent';
const record=fields=>JSON.stringify({version:1,at:Date.now(),analytics:false,external:false,...fields});
function boot(data){
  const events={},scripts=[],controls={},calls=[],cookies=[];
  let active=false,src=null,reloads=0;
  const dialog={
    setAttribute(){},addEventListener:(k,cb)=>events[k]=cb,
    querySelector:k=>controls[k]??={setAttribute(){},focus(){}},
    showModal(){this.open=true;},close(){this.open=false;events.close();}
  };
  const frame={id:'frame',dataset:{cookieSrc:'https://example.test/embedded'},
    closest:()=>({classList:{contains:()=>active}}),
    getAttribute:()=>src,hasAttribute:()=>src!==null,removeAttribute:()=>src=null,
    set src(url){src=url;}};
  const document={readyState:'complete',currentScript:{src:'https://example.org/tv-game-show/cookie-consent.js'},
    addEventListener:(k,cb)=>events[k]=cb,
    createElement:t=>t==='dialog'?dialog:{remove(){}},
    body:{append(){}},head:{append:s=>scripts.push(s)},
    querySelectorAll:s=>s.startsWith('iframe')?[frame]:[],getElementById:()=>null,
    get cookie(){return '_ga=first; _ga_6LYXHB8VCJ=second; login=keep';},set cookie(x){cookies.push(x);}};
  const location=new URL('https://example.org/tv-game-show/');
  location.reload=()=>reloads++;
  const firebase={};
  const window={firebase,dispatchEvent(){},addEventListener:(k,cb)=>events[k]=cb};
  const ctx={location,document,window,firebase,URL,URLSearchParams,CustomEvent:class {},
    localStorage:{getItem:k=>data,setItem:(k,v)=>{assert.equal(k,key);data=v;}}};
  vm.runInNewContext(read('cookie-consent.js'),ctx);
  const api=window.TVGNConsent;
  api.attachFirebase({});
  return {api,events,dialog,controls,scripts,cookies,calls,
    click:k=>controls['[data-consent-'+k+']'].onclick(),
    active:v=>{active=v;api.updateEmbeds();},src:()=>src,value:()=>data,reloads:()=>reloads,
    storage:v=>{data=v;events.storage({key});},
    load:()=>{firebase.analytics=()=>({setAnalyticsCollectionEnabled:v=>calls.push(v)});scripts.at(-1).onload();}};
}
test('first access, malformed, expired or non-boolean choices fail closed',()=>{
  for(const initial of [null,'bad',record({analytics:'true'}),record({at:0,analytics:true}),record({version:0})]){
    const b=boot(initial);
    assert.ok(b.dialog.open);
    b.active(true);
    assert.equal(b.src(),null);
    assert.equal(b.scripts.length,0);
    b.events.cancel({preventDefault(){}});
    assert.equal(JSON.parse(b.value()).analytics,false);
    assert.ok(!boot(b.value()).dialog.open);
  }
});
test('external-only choice gates active screens and can be revoked in another tab',()=>{
  const b=boot(null);
  b.click('custom');
  b.controls['#tvgn-consent-external'].checked=true;
  b.click('save');
  assert.equal(b.src(),null);
  b.active(true);assert.ok(b.src());
  b.active(false);assert.equal(b.src(),null);
  b.active(true);b.storage(record({}));
  assert.equal(b.src(),null);
  assert.equal(b.scripts.length,0);
});
test('analytics requires opt-in, then stops and clears only analytics cookies on withdrawal',async()=>{
  const b=boot(null);
  b.click('accept');
  assert.equal(b.scripts.length,1);
  b.load();
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(b.calls,[true]);
  b.api.open();b.click('reject');
  assert.deepEqual(b.calls,[true,false]);
  assert.equal(b.reloads(),1);
  assert.ok(b.cookies.some(v=>v.startsWith('_ga=; Max-Age=0; Path=/;')));
  assert.ok(!b.cookies.some(v=>v.startsWith('login=')));
  assert.equal(boot(b.value()).scripts.length,0);
});
test('late analytics callback cannot override a newer refusal',async()=>{
  const b=boot(record({analytics:true}));
  b.storage(record({}));b.load();
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(b.calls,[]);
});
test('entry pages cannot preload optional tracking or remote games',()=>{
  for(const name of ['index.html','404.html','index-before-glass-tv-studio.html','privacy-policy.html','termini-condizioni.html']){
    assert.doesNotMatch(read(name),/googlesyndication|firebase-analytics-compat|<iframe[^>]+\ssrc=|fonts.googleapis/i);
  }
});
