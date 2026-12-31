import { DrumControllers, drumChart } from './drum-engine.js?lab=2';
import {probe} from './drum-ir.js';
import { Round, levels, estimateGrid } from './beat-strike/engine.js';
import { Stage } from './drum-scene.js';

const $=id=>document.getElementById(id);
const pads=[...document.querySelectorAll('.pad')];
const names=['Rullante','Cassa','Piatto'];
const gestures=['↙ Sinistra','↓ Davanti in basso','↘ Destra'];
const stage=new Stage($('board'));
let audio,noise,source,origin,round,at=0,mode='menu',level=1,token=0,timer;
let song={title:'Neon Rush',bpm:120},session;
let hosted=false;
try{hosted=parent!==window && location.origin===parent.origin && !!parent.drumStageHost;}catch{}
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
// Each strike starts locally without waiting for the next rendering frame.
function drum(i){
  if(!audio)return;
  const t=audio.currentTime;
  function envelope(node,volume,seconds){
    const gain=audio.createGain();
    gain.gain.setValueAtTime(volume,t);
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
const miss=i=>stage.flash(i,'Mancato',false);
function strike(i){
  if(document.querySelector('dialog[open]') || !['menu','play'].includes(mode))return;
  void sound();drum(i);
  if(mode==='menu'){stage.flash(i,names[i]);return;}
  const hit=round.hit(i,judged(clock()),miss);
  stage.flash(i,hit?.label||names[i],hit?.ok??true);
}
function stop(){
  if(source){source.stop();source.disconnect();source=null;}
}
function play(from){
  stop();
  source=audio.createBufferSource();
  const gain=audio.createGain();
  gain.gain.value=.56;
  source.buffer=song.buffer;
  source.connect(gain).connect(audio.destination);
  origin=audio.currentTime+.055-from;
  source.start(origin+Math.max(0,from),Math.max(0,from));
  mode='play';
}
function menu(){
  token++;
  stop(); mode='menu';round=null;session=null;
  document.querySelectorAll('dialog[open]').forEach(d=>d.close());
  $('intro').hidden=$('deck').hidden=false;
  $('timeline').hidden=$('hud').hidden=$('pauseBtn').hidden=true;
  $('guide').hidden=$('connect').hidden=false;
  $('count').textContent='';
  $('start').disabled=$('uploadBtn').disabled=false;
  $('action').textContent='Gioca';
  stage.flashes=[];stage.dirty=true;
}
async function load(file){
  const key=++token;
  mode='loading';$('start').disabled=$('uploadBtn').disabled=true;
  $('action').textContent='Analisi…';
  try{
    await sound();
    if(file || !song.buffer){
      if(file?.size>65*1024*1024)throw Error('Scegli un file entro 65 MB.');
      const bytes=file?await file.arrayBuffer():await (await fetch('beat-strike/neon-rush.mp3')).arrayBuffer();
      const buffer=await audio.decodeAudioData(bytes);
      if(buffer.duration<5 || buffer.duration>600)throw Error('Scegli un brano da 5 secondi a 10 minuti.');
      if(key!==token)return;
      const grid=estimateGrid(buffer);
      if(!drumChart(buffer,grid,level).length)throw Error('Nessun ritmo chiaro. Prova un altro brano.');
      song={buffer,grid,bpm:grid.bpm,title:file?file.name.replace(/\.[^.]+$/,''):'Neon Rush'};
      $('trackName').textContent=song.title;
      $('meta').textContent=song.bpm?'Brano · '+Math.round(song.bpm)+' BPM':'Tempo incerto';
    }
    if(key!==token)return;
    if(file || document.hidden || document.querySelector('dialog[open]')){menu();return;}
    const notes=drumChart(song.buffer,song.grid,level);
    if(!notes.length)throw Error('Scegli un altro livello o brano.');
    round=new Round(notes,level);
    session=hosted?parent.drumStageHost.start():null;
    $('intro').hidden=$('deck').hidden=$('guide').hidden=$('connect').hidden=true;
    $('timeline').hidden=$('hud').hidden=$('pauseBtn').hidden=false;
    $('playing').textContent=song.title;
    stage.flashes=[];
    play(-Math.max(2.4,levels[level].lead));
  }catch(e){
    if(key!==token)return;
    menu();toast(e.name==='Error'?e.message:'Impossibile leggere il brano. Prova un MP3 o WAV.');
  }
}
function pause(lost=false){
  if(mode!=='play')return;
  at=Math.min(clock(),song.buffer.duration-.01);mode='paused';stop();
  $('reason').textContent=lost?'Joy-Con scollegato. Ricollegalo o usa F, G e J.':'Riprenderai dallo stesso punto.';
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
  if(!session || !round.score){
    $('saved').textContent=hosted?'Nessun punto da accreditare.':'Apri il gioco dalla home per entrare in classifica.';
    return;
  }
  const current=session;
  $('retry').hidden=true;
  $('saved').textContent='Salvataggio…';
  const state=await parent.drumStageHost.finish(current,round.score,round.maxCombo,round.accuracy);
  if(session!==current)return;
  $('saved').textContent={saved:'Punti aggiunti alla classifica.',guest:'Accedi dalla home per salvare i punti.',failed:'Salvataggio non confermato.'}[state];
  $('retry').hidden=state!=='failed';
}
function finish(){
  stop();mode='result';round.expire(Infinity);
  $('total').textContent=round.score.toLocaleString('it-IT')+' punti';
  $('stats').textContent='Precisione '+round.accuracy+'% · Combo massima '+round.maxCombo+' · '+round.perfect+' perfetti · '+round.good+' buoni · '+round.misses+' mancati';
  $('retry').hidden=true;
  $('result').showModal();void save();
}
function render(){
  const active=mode==='play';
  const now=active?clock():at;
  if(active){
    round.expire(judged(now),miss);
    $('count').textContent=now<0?Math.min(3,Math.ceil(-now/.84)):'';
    $('score').textContent=round.score.toLocaleString('it-IT');
    $('combo').textContent=round.combo+' ×'+round.multiplier;
    $('accuracy').textContent=round.cursor||round.score?round.accuracy+'%':'—';
    $('progress').value=Math.max(0,now/song.buffer.duration);
    const left=Math.max(0,Math.ceil(song.buffer.duration-Math.max(0,now)));
    $('time').textContent=Math.floor(left/60)+':'+String(left%60).padStart(2,'0');
    if(now>=song.buffer.duration)finish();
  }
  stage.draw(round,now,!!round);
  requestAnimationFrame(render);
}

const controllers=new DrumControllers({
  change:updateDevices,
  pause:lost=>lost?pause(true):toggle(),
  report:()=>{if($('settings').open)updateDevices();},
  error:msg=>{
    const text=msg.replace('F e J','F, G e J');
    $('warning').textContent=text;
    if(!$('settings').open && !$('breakPanel').open)toast(text);
  },
  hit:side=>{
    const hand=controllers.hands[side],lane=hand.motion.lane;
    hand.lastLane=lane;
    if($('settings').open){drum(lane);if(trial?.hand===hand)grade(lane);}
    else strike(lane);
  }
});
const key='tvgn.drum.profiles.v1';
let profiles=[null,null],trial=null,irAbort=null;
const results=[[],[]];
const sideName=['Sinistro','Destro'];
try{
  const saved=JSON.parse(localStorage.getItem(key));
  if(Array.isArray(saved) && saved.length===2){
    profiles=saved.map(set=>Array.isArray(set) && set.length===15 &&
      set.every((e,i)=>e?.lane===Math.floor(i/5) && ['axis','dir','tilt','path'].every(k=>
        Array.isArray(e[k]) && e[k].length===(k==='path'?24:3) && e[k].every(Number.isFinite)))?set:null);
    $('remember').checked=profiles.some(Boolean);
  }
}catch{}
function persist(){
  try{
    if($('remember').checked)localStorage.setItem(key,JSON.stringify(profiles));
    else localStorage.removeItem(key);
  }catch{$('warning').textContent='Memoria del browser non disponibile. Profilo attivo in questa pagina.';}
}
function displayQuality(hand){
  const zones=hand.motion.conflicts;
  const label=sideName[hand.side];
  if(zones.length){
    $('warning').textContent=label+' · Profili simili per '+zones.map(i=>names[i]).join(' e ')+'. Prova Verifica oppure scegli una zona da rifare con una diagonale più netta.';
  }else{
    $('warning').textContent=label+' · 15 colpi acquisiti. Premi Verifica per provare sei colpi nuovi.';
  }
}
controllers.configure=h=>{
  if(profiles[h.side])h.motion.install(profiles[h.side]);
  h.motion.onLearn=set=>{
    profiles[h.side]=set;
    results[h.side]=[];
    displayQuality(h);
    persist();
    $('coach').hidden=true;
  };
};
function cancelLab(){
  for(const h of controllers.hands)if(h?.motion.capture)h.motion.cancel();
  trial=null;
  $('coach').hidden=true;
}
function grade(lane){
  if(!trial || performance.now()<trial.after)return;
  const {hand,order}=trial,log=results[hand.side];
  const expected=order[log.length];
  log.push({expected,detected:lane});
  const correct=log.filter(e=>e.expected===e.detected).length;
  $('feedback').textContent=(lane===expected?'Corretto':names[expected]+' → '+(names[lane]||'perso'))+' · '+correct+'/'+log.length;
  trial.after=performance.now()+650;
  if(log.length===order.length){
    trial=null;$('coach').hidden=true;
    $('warning').textContent=sideName[hand.side]+' · '+correct+'/6 corretti. '+
      log.filter(e=>e.expected!==e.detected).map(e=>names[e.expected]+' → '+(names[e.detected]||'perso')).join(' · ');
  }
  updateDevices();
}
$('cancelTrial').onclick=()=>{cancelLab();updateDevices();};
$('skip').onclick=()=>grade(null);
$('remember').onchange=persist;
$('erase').onclick=()=>{
  cancelLab();
  for(const h of controllers.hands)if(h)h.motion.install?.([]);
  profiles=[null,null];results[0]=[];results[1]=[];
  $('remember').checked=false;
  $('warning').textContent='Profili cancellati.';
  persist();updateDevices();
};
$('export').onclick=()=>{
  const data={version:1,hands:['L','R'],lanes:names,profiles,results,sensitivity:$('sensitivity').valueAsNumber,ir:$('irResult').textContent};
  const link=document.createElement('a');
  link.href=URL.createObjectURL(new Blob([JSON.stringify(data)],{type:'application/json'}));
  link.download='Drum-Stage-prove.json';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),3000);
};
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
const devices=[0,1].map(side=>{
  const article=document.createElement('article');
  article.innerHTML='<div><b>Joy-Con '+(side?'destro':'sinistro')+'</b><small></small></div><button class="soft">Impara i colpi</button><button class="soft">Verifica</button><button class="soft">Collega</button>';
  $('devices').append(article);
  const [learn,check,connect]=article.querySelectorAll('button');
  const repeat=document.createElement('details');
  const summary=document.createElement('summary');
  summary.textContent='Rifai una zona';
  summary.style.cursor='pointer';
  repeat.append(summary);
  for(const [lane,name] of names.entries()){
    const b=document.createElement('button');
    b.className='soft';
    b.textContent=name;
    b.onclick=()=>{
      repeat.open=false;
      prepare().motion.begin(5,lane);
      updateDevices();
    };
    repeat.append(b);
  }
  article.append(repeat);
  function prepare(){
    void sound();cancelLab();
    $('warning').textContent='';$('feedback').textContent='';
    const h=controllers.hands[side];h.hits=0;h.lastLane=null;
    return h;
  }
  learn.onclick=()=>{prepare().motion.begin(5);updateDevices();};
  check.onclick=()=>{
    const hand=prepare();
    results[side]=[];
    trial={hand,order:[1,0,2,0,2,1],after:performance.now()+650};
    updateDevices();
  };
  connect.onclick=()=>{
    void sound();$('warning').textContent='';
    if(controllers.hands[side])void controllers.drop(side);
    else void controllers.connect(side);
  };
  return {learn,connect,check,repeat,status:article.querySelector('small')};
});
function updateDevices(){
  const hands=controllers.hands;
  if(trial && !hands.includes(trial.hand))trial=null;
  const active=trial?.hand||hands.find(h=>h?.motion.capture);
  $('erase').disabled=!!active;
  $('settings').querySelector('.closePanel').disabled=!!active;
  $('pairCount').textContent='Joy-Con '+hands.filter(Boolean).length+'/2';
  $('export').disabled=!profiles.some(Boolean) && !$('irResult').textContent;
  $('irTest').disabled=!controllers.hid || !!hands[1] || controllers.pending || !!irAbort || !!active;
  $('coach').hidden=!active;
  if(active){
    const m=active.motion,side=active.side;
    const n=trial?results[side].length:m.examples.length;
    const lane=trial?trial.order[n]:m.target;
    const go=trial?performance.now()>=trial.after:m.capture==='go';
    $('steps').max=trial?6:m.total;$('steps').value=n;
    const cue=sideName[side]+' · '+(go?'Ora '+gestures[lane]:'Torna al centro…')+' · '+(trial?(n+1)+'/6':(n%5+1)+'/5');
    if($('cue').textContent!==cue)$('cue').textContent=cue;
    $('skip').hidden=!trial;$('skip').disabled=!go;
    if(!trial){
      const progress=n+'/'+m.total+' acquisiti';
      const instruction=go?(m.waitingLong?'Scendi e frena in aria con il Joy-Con indicato.':names[lane]):
        (n?'Colpo preso. Torna al centro.':'Fermati con il polso alzato.');
      const text=progress+' · '+instruction;
      if($('feedback').textContent!==text)$('feedback').textContent=text;
    }
  }
  for(const [side,{learn,connect,check,repeat,status}] of devices.entries()){
    const hand=hands[side],m=hand?.motion;
    learn.hidden=!m?.ready || !!active;
    check.hidden=repeat.hidden=!m?.trained || !!active;
    learn.textContent=m?.trained?'Ricalibra tutto':'Impara i colpi';
    connect.textContent=hand?'Scollega':'Collega';
    connect.disabled=!controllers.hid || controllers.pending || !!irAbort;
    status.textContent=!m?.ready?(m?.status||(profiles[side]?'Profilo disponibile':'Non collegato')):
      m.trained?'Pronto · '+hand.hits+' colpi'+(hand.lastLane!=null?' · '+names[hand.lastLane]:'')+
      (results[side].length===6?' · '+results[side].filter(r=>r.expected===r.detected).length+'/6':''):
      m.capture?'Apprendimento':'Sensori pronti';
  }
}
function settings(){
  void sound();updateDevices();$('settings').showModal();
}
if(!controllers.hid)$('support').textContent='WebHID non disponibile. Per i Joy-Con usa Chrome su computer via HTTPS. Puoi suonare con F, G e J oppure toccare gli strumenti.';
$('settings').onclose=()=>{
  cancelLab();irAbort?.abort();
  if(controllers.hands.some(h=>h && !h.motion.trained) && mode==='menu')
    toast('Prima di suonare con un Joy-Con, completa «Impara i colpi» per quella mano.');
  updateDevices();
};
$('sensitivity').oninput=()=>{
  controllers.threshold=1.8-.015*$('sensitivity').valueAsNumber;
  $('sensValue').textContent=$('sensitivity').value+'%';
};
$('sensitivity').oninput();
$('offset').oninput=()=>$('offsetValue').textContent=$('offset').value+' ms';
$('home').onclick=()=>{
  irAbort?.abort();stop();void controllers.close();
  if(hosted)parent.drumStageHost.close();else location.href='./';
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
  if(file)void load(file);
};
document.querySelectorAll('.close,.closePanel').forEach(b=>b.onclick=()=>b.closest('dialog').close());
document.querySelectorAll('.menu').forEach(b=>b.onclick=menu);
document.querySelectorAll('.levels button').forEach((b,i,array)=>b.onclick=()=>{
  level=i;array.forEach(x=>x.setAttribute('aria-pressed',x===b));
});
pads.forEach((pad,i)=>{
  pad.onpointerdown=e=>{if(e.button===0)strike(i);};
  pad.onclick=e=>{if(e.detail===0)strike(i);};
});
$('breakPanel').oncancel=e=>{e.preventDefault();void resume();};
$('result').oncancel=menu;
window.addEventListener('keydown',e=>{
  if(e.repeat || e.altKey || e.ctrlKey || e.metaKey)return;
  if(document.querySelector('dialog[open]')) {
    if(e.code==='Space' && $('breakPanel').open && !$('settings').open){e.preventDefault();void resume();}
    return;
  }
  const lane=['KeyF','KeyG','KeyJ'].indexOf(e.code);
  if(lane>=0)strike(lane);
  if(mode==='play' && ['Space','Escape'].includes(e.code)){e.preventDefault();pause();}
});
window.addEventListener('blur',()=>pause());
document.addEventListener('visibilitychange',()=>{if(document.hidden)pause();});
window.addEventListener('pagehide',()=>{stop();void controllers.close();void audio?.close();});
updateDevices();
render();

if(new URLSearchParams(location.search).has('lab'))$('settings').showModal();
