import { DrumControllers, drumChart } from './drum-engine.js';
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
    if($('settings').open)drum(lane);
    else strike(lane);
  }
});
const devices=[0,1].map(side=>{
  const article=document.createElement('article');
  article.innerHTML='<div><b>Joy-Con '+(side?'destro':'sinistro')+'</b><small></small></div><button class="soft">Impara i colpi</button><button class="soft">Collega</button>';
  $('devices').append(article);
  const [learn,connect]=article.querySelectorAll('button');
  learn.onclick=()=>{
    const hand=controllers.hands[side];
    for(const other of controllers.hands)if(other && other!==hand)other.motion.capture=null;
    hand.hits=0; hand.lastLane=null;
    hand.motion.begin();updateDevices();
  };
  connect.onclick=()=>{
    $('warning').textContent='';
    if(controllers.hands[side])void controllers.drop(side);
    else void controllers.connect(side);
  };
  return {learn,connect,status:article.querySelector('small')};
});
function updateDevices(){
  const count=controllers.hands.filter(Boolean).length;
  $('pairCount').textContent='Joy-Con '+count+'/2';
  for(const [side,{learn,connect,status}] of devices.entries()){
    const hand=controllers.hands[side],m=hand?.motion;
    learn.hidden=!m?.ready;
    learn.textContent=m?.trained?'Ricalibra':m?.capture?'Ricomincia':'Impara i colpi';
    connect.textContent=hand?'Scollega':'Collega';
    connect.disabled=!controllers.hid || controllers.pending;
    if(!m?.ready){status.textContent=m?.status||'Non collegato';continue;}
    const n=m.templates.length;
    status.textContent=m.capture==='still'?(m.hint||'Torna al centro e resta fermo…'):
      m.capture==='go'?'Ora '+(n+1)+'/3 · '+gestures[n]+(m.waitingLong?' · Frena il colpo in aria o aumenta la sensibilità.':''):
      m.trained?'Pronto · '+hand.hits+' colpi'+(hand.lastLane!=null?' · '+names[hand.lastLane]:''):'Sensori pronti · insegna i tre gesti';
  }
}
function settings(){
  void sound();updateDevices();$('settings').showModal();
}
if(!controllers.hid)$('support').textContent='WebHID non disponibile. Per i Joy-Con usa Chrome su computer via HTTPS. Puoi suonare con F, G e J oppure toccare gli strumenti.';
$('settings').onclose=()=>{
  for(const hand of controllers.hands)if(hand?.motion.capture)hand.motion.capture=null;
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
  stop();void controllers.close();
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
