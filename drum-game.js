import { DrumControllers, drumChart, duel, winner, mapping, keyboard } from './drum-engine.js?duel=1';
import { starter, catalog, filterTracks, searchCommons, readTrack } from './drum-library.js?duel=1';
import { probe } from './drum-ir.js';
import { capturePulse } from './drum-pulse.js?cal=3';
import { levels, estimateGrid } from './beat-strike/engine.js';
import { LiveMix, makeMix, analyseParts, partChart } from './drum-mix.js?mix=2';
import { Stage } from './drum-scene.js';

const $=id=>document.getElementById(id);
const names=['Rullante','Cassa','Piatto'];
const players=mapping.map(({keys,buttons},side)=>{
  const panel=$('player').content.firstElementChild.cloneNode(true);
  const el=name=>panel.querySelector('.'+name);
  const label='G'+(side+1)+' · Joy-Con '+(side?'R':'L');
  panel.setAttribute('aria-label',label);
  el('playerName').textContent=label;
  names.forEach((name,lane)=>{
    const pad=document.createElement('button');
    pad.className='pad';
    pad.innerHTML='<span><kbd>'+buttons[lane]+'</kbd>'+name+'</span><small data-key="'+keys[lane]+'">Tasto '+keys[lane]+'</small>';
    pad.setAttribute('aria-label',label+' · '+name+' · '+buttons[lane]+' · '+keys[lane]);
    pad.onpointerdown=e=>{if(e.button===0)strike(side,lane);};
    pad.onclick=e=>{if(e.detail===0)strike(side,lane);};
    el('pads').append(pad);
  });
  $('stage').append(panel);
  const stage=new Stage(panel.querySelector('canvas'));
  return {stage,miss:i=>stage.flash(i,'Mancato',false),label,connection:el('connection'),
    points:el('points'),score:el('score'),combo:el('combo'),accuracy:el('accuracy')};
});
let audio,noise,mixer,origin,rounds,at=0,mode='menu',level=1,timer;
let song={...starter,bpm:120},session,owner=0,loading,search,irAbort;
let host,consent;
try{
  if(parent!==window && location.origin===parent.origin){
    host=parent.drumStageHost;
    consent=parent.TVGNConsent;
  }
}catch{}
function toast(message){
  clearTimeout(timer);
  $('toast').textContent=message;
  $('toast').hidden=false;
  timer=setTimeout(()=>$('toast').hidden=true,3500);
}
function sound(){
  if(!audio){
    audio=new AudioContext({latencyHint:'interactive'});
    noise=audio.createBuffer(1,audio.sampleRate,audio.sampleRate);
    const samples=noise.getChannelData(0);
    for(let i=0;i<samples.length;i++)samples[i]=Math.random()*2-1;
  }
  if(audio.state!=='running')return audio.resume();
  return Promise.resolve();
}
// Synthesized pad preview only in the menu and controller settings.
function drum(i){
  if(!audio)return;
  const t=audio.currentTime;
  function envelope(node,volume,seconds){
    const gain=audio.createGain();
    gain.gain.setValueAtTime(volume*.72,t);
    gain.gain.exponentialRampToValueAtTime(.0001,t+seconds);
    node.connect(gain).connect(audio.destination);
  }
  if(i<2){
    const osc=audio.createOscillator();
    osc.frequency.setValueAtTime(i===1?162:290,t);
    osc.frequency.exponentialRampToValueAtTime(i===1?43:164,t+(i===1 ? .085:.038));
    envelope(osc,i===1 ? .72:.38,i===1 ? .48:.16);
    osc.start(t);osc.stop(t+.5);
  }
  if(i===2){
    // Inharmonic cymbal resonances above the short noise attack.
    for(const hz of [3131,4657,6143,7883,9109]){
      const ring=audio.createOscillator();
      ring.frequency.value=hz;
      envelope(ring,.033,.42+hz*.00004);
      ring.start(t);ring.stop(t+.8);
    }
  }
  const hiss=audio.createBufferSource(),filter=audio.createBiquadFilter();
  hiss.buffer=noise;
  filter.type=i===1?'lowpass':'highpass';
  filter.frequency.value=[1350,1200,5360][i];
  hiss.connect(filter);envelope(filter,[.54,.35,.33][i],[.26,.035,.92][i]);
  hiss.start(t);hiss.stop(t+1);
}
function clock(){
  const stamp=audio.getOutputTimestamp?.();
  const elapsed=stamp?(performance.now()-stamp.performanceTime)/1000:1;
  const heard=stamp?.contextTime>0 && elapsed>=0 && elapsed<.1
    ?Math.min(audio.currentTime,stamp.contextTime+elapsed)
    :audio.currentTime-Math.min(.45,(audio.baseLatency||0)+(audio.outputLatency||0));
  return heard-origin;
}
const judged=t=>t-$('offset').valueAsNumber/1000;
function strike(side,lane){
  if(document.querySelector('dialog[open]') || !['menu','play'].includes(mode))return;
  const player=players[side];
  const time=mode==='play'?judged(clock()):0;
  const hit=mode==='play'?rounds[side].hit(lane,time,player.miss):null;
  if(lane===-1){player.stage.flash(1,'Un tasto solo',false);return;}
  if(mode==='play'){
    mixer.strike(lane,time,hit);
    player.stage.flash(lane,hit?.label||'Fuori tempo',!!hit?.ok);
  }else{
    void sound();drum(lane);
    player.stage.flash(lane,names[lane],true);
  }
}
function stop(){mixer?.stop();}
function play(from){
  origin=mixer.play(from);
  mode='play';
}
function layout(playing){
  $('intro').hidden=$('deck').hidden=$('guide').hidden=$('connect').hidden=playing;
  $('timeline').hidden=$('pauseBtn').hidden=!playing;
  for(const p of players){
    p.points.hidden=!playing;
    p.connection.hidden=playing;
    p.stage.flashes=[];
    p.stage.dirty=true;
  }
}
function menu(){
  loading?.abort();loading=null;
  stop();mixer=null;mode='menu';rounds=null;session=null;updateDevices();
  document.querySelectorAll('dialog[open]').forEach(d=>d.close());
  $('count').textContent='';
  layout(false);
}
function busy(value){
  $('start').disabled=$('browse').disabled=$('uploadBtn').disabled=value;
  for(const button of document.querySelectorAll('.levels button,#connect,#guide,#partsForm input,#partsForm button'))button.disabled=value;
  $('action').textContent=value?'Analisi…':'Sfida';
}
async function decode(choice,signal){
  const bytes=await readTrack(choice,signal);
  signal.throwIfAborted();
  const buffer=await audio.decodeAudioData(bytes);
  signal.throwIfAborted();
  if(buffer.duration<5 || buffer.duration>600)throw Error('Scegli un brano da 5 secondi a 10 minuti.');
  if(buffer.numberOfChannels>2)throw Error('Usa un file mono o stereo.');
  return buffer;
}
function chartFor(song,level){
  if(song.parts)return partChart(song,level);
  const hits=drumChart(song.buffer,song.grid,level);
  // Limit each extracted tail to the next attack in the original audio,
  // even when a simpler level skips that attack.
  const peaks=song.grid.peaks;
  let i=0;
  for(const n of hits){
    while(i<peaks.length && peaks[i].time<=n.time)i++;
    n.next=peaks[i]?.time;
  }
  return hits;
}
async function load(track){
  if(mode!=='menu')return;
  const request=loading=new AbortController();
  request.external=track?.source==='CC0';
  request.fromLibrary=$('library').open;
  request.parts=!!track?.files;
  const signal=AbortSignal.any([request.signal,AbortSignal.timeout(request.parts?120000:60000)]);
  mode='loading';busy(true);
  try{
    await sound();
    if(track || !song.buffer){
      const choice=track||starter;
      if(choice.source==='CC0' && !externalAllowed())throw Error('Abilita i contenuti esterni per Wikimedia.');
      signal.throwIfAborted();
      let candidate;
      if(choice.files){
        const buffers=[];
        for(const file of choice.files){
          $('partsStatus').textContent='Analisi traccia '+(buffers.length+1)+' di 4…';
          const buffer=await decode({file},signal);
          buffers.push(buffer);
        }
        candidate=analyseParts(buffers);
      }else{
        const buffer=await decode(choice,signal);
        const grid=estimateGrid(buffer);
        candidate={buffer,grid,bpm:grid.bpm};
      }
      signal.throwIfAborted();
      if(!chartFor(candidate,level).length)throw Error('Nessun ritmo chiaro. Prova un altro brano.');
      song={...candidate,title:choice.title,src:choice.src,source:choice.source};
      $('trackName').textContent=song.title;
      $('meta').textContent=(song.parts?'4 tracce':'Mix automatico')+' · '+(song.bpm?Math.round(song.bpm)+' BPM':'Tempo incerto');
    }
    if(track || document.hidden || document.querySelector('dialog[open]')){
      if(request.parts)$('multitrack').close();
      if(track && $('library').open)$('library').close();
      return;
    }
    const notes=chartFor(song,level);
    if(!notes.length)throw Error('Scegli un altro livello o brano.');
    if(song.mixLevel!==level){
      song.mix=null;song.mixLevel=null;
      const prepared=await makeMix(audio,song,notes,signal,ratio=>{
        $('action').textContent='Mix '+Math.round(ratio*100)+'%';
      });
      signal.throwIfAborted();
      song.mix=prepared;song.mixLevel=level;
    }
    if(document.hidden || document.querySelector('dialog[open]'))return;
    mixer=new LiveMix(audio,song.mix);
    rounds=duel(notes,level);
    owner=Number($('owner').value);
    session=host?.start();
    layout(true);
    $('playing').textContent=song.title;
    play(-Math.max(2.4,levels[level].lead));
  }catch(e){
    if(request.signal.aborted)return;
    if(rounds){stop();rounds=null;session=null;layout(false);}
    const msg=e.name==='Error'?e.message:e.name==='TimeoutError'?'Tempo scaduto. Riprova.':
      'Impossibile leggere il brano. Scegline un altro o carica un MP3.';
    if($('multitrack').open)$('partsStatus').textContent=msg;
    else if($('library').open)$('notice').textContent=msg;
    else toast(msg);
  }finally{
    if(loading===request){
      loading=null;busy(false);
      if(mode==='loading')mode='menu';
      setLibraryBusy(false);
    }
  }
}
function pause(lost=false){
  if(mode!=='play')return;
  at=clock();mode='paused';stop();
  $('reason').textContent=lost?'Joy-Con scollegato. Ricollegalo o usa la tastiera.':'Riprenderete dallo stesso punto.';
  $('breakPanel').showModal();
}
async function resume(){
  if(mode!=='paused' || $('settings').open)return;
  await sound();
  if(mode!=='paused')return;
  $('breakPanel').close();
  play(at);
}
function toggle(){if(mode==='paused')void resume();else pause();}
async function save(){
  const round=rounds[owner],label='G'+(owner+1);
  if(!session || !round.score){
    $('saved').textContent=host?label+' · Nessun punto da accreditare.':'Apri il gioco dalla home per entrare in classifica.';
    return;
  }
  const current=session;
  $('retry').hidden=true;
  $('saved').textContent='Salvataggio…';
  const state=await host.finish(current,round.score,round.maxCombo,round.accuracy);
  if(session!==current)return;
  $('saved').textContent={saved:'Punti di '+label+' aggiunti alla classifica.',guest:'Accedi dalla home per salvare i punti.',failed:'Salvataggio non confermato.'}[state];
  $('retry').hidden=state!=='failed';
}
function finish(){
  stop();mode='result';updateDevices();
  const best=winner(rounds);
  $('finishTitle').textContent=best===null?'Pareggio!':'Vince G'+(best+1)+'!';
  $('totals').replaceChildren(...rounds.map((r,i)=>{
    r.expire(Infinity);
    const card=document.createElement('div');
    if(i===best)card.className='won';
    card.innerHTML='<b>'+players[i].label+'</b><strong class="resultScore">'+r.score.toLocaleString('it-IT')+'</strong>'+
      r.accuracy+'% precisione<br>'+r.maxCombo+' combo max<br>'+r.perfect+' perfetti<br>'+r.good+' buoni<br>'+r.misses+' mancati';
    return card;
  }));
  $('retry').hidden=true;
  $('result').showModal();void save();
}
function render(){
  const active=mode==='play';
  const now=active?clock():at;
  if(active){
    const t=judged(now);
    $('count').textContent=now<0?Math.min(3,Math.ceil(-now/.84)):'';
    rounds.forEach((r,side)=>{
      const p=players[side];
      r.expire(t,p.miss);
      p.score.textContent=r.score.toLocaleString('it-IT');
      p.combo.textContent='Combo '+r.combo+' ×'+r.multiplier;
      p.accuracy.textContent=r.cursor||r.score?r.accuracy+'%':'—';
    });
    $('progress').value=Math.min(1,Math.max(0,now/song.buffer.duration));
    const left=Math.max(0,Math.ceil(song.buffer.duration-Math.max(0,now)));
    $('time').textContent=Math.floor(left/60)+':'+String(left%60).padStart(2,'0');
    const last=rounds[0].notes.at(-1);
    if(now>=song.buffer.duration && t>last.time+(last.window??rounds[0].window))finish();
  }
  if(mode!=='result')players.forEach((p,i)=>p.stage.draw(rounds?.[i],now,!!rounds));
  requestAnimationFrame(render);
}

const items=catalog(host?.tracks?.());
const externalAllowed=()=>!consent || consent.allows('external');
function setLibraryBusy(value){
  $('openParts').disabled=value;
  $('query').disabled=value;
  $('finder').querySelector('button').disabled=value || !!search;
  $('tracks').querySelectorAll('button').forEach(button=>button.disabled=value);
}
function displayTracks(list,notice){
  $('notice').textContent=notice || (list.length?list.length+' brani':'Nessun brano trovato. Prova un altro titolo.');
  $('preferences').hidden=externalAllowed();
  $('tracks').replaceChildren(...list.map(track=>{
    const row=document.createElement('button');
    row.innerHTML='<span><strong></strong><small></small></span><b></b><svg><use href="#notes"/></svg>';
    row.querySelector('strong').textContent=track.title;
    row.querySelector('small').textContent=track.artist;
    row.querySelector('b').textContent=track.source;
    row.onclick=()=>{
      if(track.source==='CC0' && !externalAllowed()){
        $('notice').textContent='Per Wikimedia, abilita i contenuti esterni nelle preferenze.';
        $('preferences').hidden=false;
        return;
      }
      search?.abort();search=null;
      $('notice').textContent='Analisi di '+track.title+'…';
      setLibraryBusy(true);
      void load(track);
    };
    return row;
  }));
  $('tracks').scrollTop=0;
}
function filter(){
  search?.abort();search=null;
  setLibraryBusy(false);
  displayTracks(filterTracks(items,$('query').value));
}
$('query').oninput=filter;
$('browse').onclick=()=>{
  filter();$('library').showModal();$('query').select();
};
$('openParts').onclick=()=>{
  search?.abort();search=null;setLibraryBusy(false);
  $('partsStatus').textContent='';
  $('multitrack').showModal();
};
$('partsForm').onsubmit=e=>{
  e.preventDefault();
  const files=Array.from($('partsForm').querySelectorAll('input'),input=>input.files[0]);
  if(new Set(files.map(f=>[f.name,f.lastModified,f.size].join('/'))).size!==4){
    $('partsStatus').textContent='Seleziona quattro file diversi.';return;
  }
  void load({files,source:'Tracce',title:files[0].name.replace(/\.[^.]+$/,'')});
};
$('multitrack').onclose=()=>{
  if(loading?.parts){loading.abort();loading=null;mode='menu';busy(false);}
  $('partsForm').reset();$('partsStatus').textContent='';
};
$('preferences').onclick=()=>consent?.open();
$('finder').onsubmit=async e=>{
  e.preventDefault();
  const q=$('query').value.trim();
  if(!q){filter();$('notice').textContent='Scrivi un titolo, un genere o un artista.';return;}
  if(!externalAllowed()){
    $('notice').textContent='Abilita i contenuti esterni per cercare su Wikimedia.';
    $('preferences').hidden=false;
    return;
  }
  search?.abort();
  const request=search=new AbortController();
  const matches=filterTracks(items,q);
  $('notice').textContent='Cerco su Wikimedia Commons…';
  $('finder').querySelector('button').disabled=true;
  try{
    const found=await searchCommons(q,AbortSignal.any([request.signal,AbortSignal.timeout(12000)]));
    if(request!==search)return;
    const merged=new Map([...matches,...found].map(t=>[t.src,t]));
    displayTracks([...merged.values()],merged.size>matches.length?undefined:'Nessun altro audio CC0. Prova un altro titolo o artista.');
  }catch{
    if(request===search)displayTracks(matches,'Wikimedia non risponde. Puoi scegliere i brani in elenco.');
  }finally{if(request===search){search=null;setLibraryBusy(false);}}
};
$('library').onclose=()=>{
  search?.abort();search=null;
  if(loading?.fromLibrary){loading.abort();loading=null;mode='menu';busy(false);}
};
function consentChanged(){
  if(!externalAllowed()){
    search?.abort();search=null;
    if($('library').open && loading?.external){loading.abort();$('notice').textContent='Caricamento interrotto.';}
  }
  if($('library').open && !loading)filter();
}
if(consent)parent.addEventListener('tvgn:consentchange',consentChanged);

let lastToggle=-Infinity;
const controllers=new DrumControllers({
  change:updateDevices,
  pause:lost=>{
    if(lost){pause(true);return;}
    if(mode!=='play' && (mode!=='paused' || $('settings').open))return;
    const now=performance.now();
    if(now-lastToggle<300)return;
    lastToggle=now;
    toggle();
  },
  error:msg=>{
    $('warning').textContent=msg;
    if(!$('settings').open && !$('breakPanel').open)toast(msg);
  },
  hit:(side,lane)=>{
    if($('pulsePanel').open)return;
    if($('settings').open){
      if(lane===-1){devices[side].status.textContent='Prova un tasto alla volta';return;}
      drum(lane);
      devices[side].status.textContent=mapping[side].buttons[lane]+' · '+names[lane];
    }else strike(side,lane);
  }
});
$('irTest').onclick=async()=>{
  if(controllers.hands[1] || controllers.pending || irAbort)return;
  const abort=irAbort=new AbortController();
  const out=$('irResult');
  updateDevices();
  out.textContent='Seleziona il Joy-Con R…';
  try{
    const [device]=await navigator.hid.requestDevice({filters:[{vendorId:0x057e,productId:0x2007}]});
    if(!device || abort.signal.aborted){out.textContent='Annullato';return;}
    out.textContent='Verifica del canale IR…';
    const {mode,packets,restored}=await probe(device,abort.signal);
    out.textContent=(mode===5?'Modalità IR confermata. Immagini non verificate.':
      'Modalità IR non confermata. Stato '+(mode??'assente')+'.')+' Pacchetti 0x31 ricevuti: '+packets+
      (restored?'':' · Riconnetti il controller via Bluetooth.');
  }catch{out.textContent='Test interrotto o non supportato. Se R non risponde, riconnettilo via Bluetooth.';}
  finally{irAbort=null;updateDevices();}
};
const pulsePanel=$('pulsePanel'), pulseConsent=$('pulseConsent');
function pulseButtons(){
  $('pulseStart').disabled=!!irAbort || !pulseConsent.checked || !controllers.hid;
  $('pulseStop').hidden=!irAbort;
  pulseConsent.disabled=!!irAbort;
}
function openPulse(){
  if(irAbort || !['menu','result'].includes(mode))return;
  pulseConsent.checked=false;
  $('pulseStatus').textContent='';
  $('pulseQuality').textContent='';
  $('pulseProgress').hidden=true;
  pulseButtons();
  pulsePanel.showModal();
}
$('pulseTest').onclick=$('pulseFinish').onclick=openPulse;
pulseConsent.onchange=pulseButtons;
$('pulseStop').onclick=()=>irAbort?.abort();
pulsePanel.onclose=()=>{
  irAbort?.abort();pulseConsent.checked=false;
  $('pulseStatus').textContent='';$('pulseQuality').textContent='';$('pulseProgress').hidden=true;
};
$('pulseStart').onclick=async()=>{
  if(irAbort || !pulseConsent.checked || !controllers.hid || !['menu','result'].includes(mode))return;
  const abort=irAbort=new AbortController(),status=$('pulseStatus'),bar=$('pulseProgress');
  const attached=controllers.hands[1]?.device;
  updateDevices();pulseButtons();
  status.textContent='Seleziona il Joy-Con destro…';
  bar.value=0;bar.hidden=false;$('pulseQuality').textContent='';
  try{
    const device=attached || (await controllers.hid.requestDevice({filters:[{vendorId:0x057e,productId:0x2007}]}))[0];
    abort.signal.throwIfAborted();
    if(!device)throw Error('Nessun Joy-Con selezionato.');
    if(attached)await controllers.drop(1);
    const result=await capturePulse(device,abort.signal,p=>{
      if(!pulsePanel.open || abort.signal.aborted)return;
      if(p.stage==='init'){status.textContent='Attivazione fotocamera IR…';return;}
      const detail=p.light===null?'Attendo fotogrammi IR…':
        'Luminosità '+Math.round(p.light)+'/255 · scuro '+Math.round(p.dark*100)+'% · saturo '+Math.round(p.bright*100)+'%';
      $('pulseQuality').textContent=detail+' · esposizione '+p.exposure+' µs'+
        (p.region?' · '+p.region+' zone utili':'');
      if(p.stage==='calibrate'){
        status.textContent=(p.recovering?'Ripristino flusso IR · ':'Calibrazione automatica ')+ '('+p.attempt+'/6) · '+p.count+' fotogrammi. Tieni il dito fermo.';
        return;
      }
      bar.value=26-p.seconds;
      status.textContent=p.seconds+' s · '+p.count+' fotogrammi completi · '+p.fps.toFixed(1)+' fps. '+
        (p.light===null?'Attendo immagini…':p.clipped?'Luce insufficiente o eccessiva: mantieni la posizione; se fallisce riprova.':'Mantieni il dito fermo.');
    });
    if(!pulsePanel.open || abort.signal.aborted)return;
    bar.value=26;
    status.textContent=(result.ok?'Stima sperimentale: '+result.bpm+' BPM.':result.reason)+
      ' Nessun dato salvato. Ricollega R da «Gestisci Joy-Con» per giocare.';
  }catch(e){
    if(pulsePanel.open)status.textContent=abort.signal.aborted?'Misura interrotta.':
      (e.message || 'Misura non disponibile.')+' Nessun BPM calcolato. Ricollega R se necessario.';
  }finally{
    irAbort=null;updateDevices();pulseButtons();
  }
};
const devices=players.map(({label},side)=>{
  const article=document.createElement('article');
  article.innerHTML='<div><b>'+label+'</b><small></small></div><button class="soft">Collega</button>';
  $('devices').append(article);
  const connect=article.querySelector('button');
  connect.onclick=()=>{
    void sound();$('warning').textContent='';
    if(controllers.hands[side])void controllers.drop(side);
    else void controllers.connect(side);
  };
  return {connect,status:article.querySelector('small')};
});
function updateDevices(){
  const hands=controllers.hands;
  $('pairCount').textContent='Joy-Con '+hands.filter(h=>h?.ready).length+'/2';
  $('pulseTest').disabled=$('pulseFinish').disabled=!controllers.hid || controllers.pending || controllers.closing.has(1) || !!irAbort || !['menu','result'].includes(mode);
  $('irTest').disabled=!controllers.hid || !!hands[1] || controllers.pending || controllers.closing.has(1) || !!irAbort;
  for(const [side,{connect,status}] of devices.entries()){
    const h=hands[side];
    connect.textContent=h?'Scollega':'Collega';
    connect.disabled=!controllers.hid || controllers.pending || controllers.closing.has(side) || !!irAbort;
    status.textContent=h?.ready?'Pronto · '+mapping[side].buttons.join('  '):h?'Connessione…':'Non collegato';
    players[side].connection.textContent=(h?.ready?'● Collegato':mapping[side].keys.join(' · '))+
      (host && Number($('owner').value)===side?' · Account':'');
  }
}
function settings(){
  void sound();updateDevices();
  $('owner').disabled=mode!=='menu';
  $('settings').showModal();
}
$('ownerRow').hidden=!host;
$('owner').onchange=updateDevices;
if(!controllers.hid)$('support').textContent='WebHID non disponibile. Usa Chrome su computer via HTTPS oppure gioca con A S D e J K L.';
$('settings').onclose=()=>{irAbort?.abort();updateDevices();};
$('offset').oninput=()=>$('offsetValue').textContent=$('offset').value+' ms';
$('home').onclick=()=>{
  irAbort?.abort();loading?.abort();stop();void controllers.close();
  if(host)host.close();else location.href='./';
};
$('connect').onclick=$('adjust').onclick=settings;
$('guide').onclick=()=>$('instructions').showModal();
$('start').onclick=()=>load();
$('again').onclick=()=>{menu();void load();};
$('retry').onclick=save;
$('pauseBtn').onclick=()=>pause();
$('resume').onclick=resume;
$('uploadBtn').onclick=()=>$('file').click();
$('file').onchange=e=>{
  const file=e.target.files[0];e.target.value='';
  if(file)void load({file,title:file.name.replace(/\.[^.]+$/,''),source:'Mac'});
};
document.querySelectorAll('.close,.closePanel').forEach(b=>b.onclick=()=>b.closest('dialog').close());
document.querySelectorAll('.menu').forEach(b=>b.onclick=menu);
document.querySelectorAll('.levels button').forEach((b,i,array)=>b.onclick=()=>{
  level=i;array.forEach(x=>x.setAttribute('aria-pressed',x===b));
});
$('breakPanel').oncancel=e=>{e.preventDefault();void resume();};
$('result').oncancel=menu;
window.addEventListener('keydown',e=>{
  if(e.repeat || e.altKey || e.ctrlKey || e.metaKey)return;
  if(document.querySelector('dialog[open]')){
    if(e.code==='Space' && $('breakPanel').open && !$('settings').open){e.preventDefault();void resume();}
    return;
  }
  const key=keyboard(e.code);
  if(key){e.preventDefault();strike(...key);}
  if(mode==='play' && ['Space','Escape'].includes(e.code)){e.preventDefault();pause();}
});
window.addEventListener('blur',()=>pause());
document.addEventListener('visibilitychange',()=>{if(document.hidden){irAbort?.abort();pause();}});
window.addEventListener('pagehide',()=>{
  if(consent)parent.removeEventListener('tvgn:consentchange',consentChanged);
  irAbort?.abort();search?.abort();loading?.abort();stop();void controllers.close();void audio?.close();
});
updateDevices();
render();
if(new URLSearchParams(location.search).has('lab'))settings();
