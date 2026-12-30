import { clamp, levels, chart, Round, estimateGrid, median } from './engine.js';
import { Controllers } from './controllers.js?motion=3';
import { Stage } from './scene.js';

const $ = id => document.getElementById(id);
const $$ = selectors => [...document.querySelectorAll(selectors)];
const stage = new Stage($('scene'));
const dialogs = $$('dialog');
const stack=[];
const topDialog = () => stack.at(-1);
const timeText = n => Math.floor(n/60) + ':' + String(Math.floor(n%60)).padStart(2,'0');
const fmt = n => n.toLocaleString('it-IT');
const setIcon = (el,id) => el.querySelector('use').setAttribute('href','#'+id);
const text = (el,v) => { if (el.textContent !== String(v)) el.textContent = v; };
const stored = (key, fallback) => {
  try {
    const x = localStorage.getItem('tvgn.beat.'+key);
    return x !== null && Number.isFinite(+x) ? +x : fallback;
  } catch { return fallback; }
};
function storeNumber(key,value) {
  try { localStorage.setItem('tvgn.beat.'+key, String(value)); } catch {}
}
let toastTimer;
function notify(msg) {
  const toast = $('toast');
  (topDialog() || document.body).append(toast);
  toast.hidden = false;
  text(toast,msg);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(()=>toast.hidden=true, 4400);
}

// A single Web Audio timeline drives both the scrolling and the hit windows.
let audio, output, source, startTime, pausePosition, resumeAt, session=0;
let state = 'menu', round, level = 1, muted=false;
let builtIn, selected, draft, loadId=0, calibration;
const original = { name:'Neon Rush', bpm:120, duration:49, id:'neon' };
selected = original;

function context() {
  if (!audio) {
    audio = new AudioContext({latencyHint:'interactive'});
    output = audio.createGain();
    output.connect(audio.destination);
    volume();
    audio.addEventListener('statechange',()=>{
      if (audio.state === 'suspended' || audio.state === 'interrupted') loseFocus();
    });
  }
  return audio.resume();
}

async function defaultData() {
  const data = $('embeddedTrack');
  if (data) return Uint8Array.from(atob(data.textContent.trim()), c=>c.charCodeAt(0)).buffer;
  const r = await fetch('./neon-rush.mp3');
  if (!r.ok) throw Error('audio unavailable');
  return r.arrayBuffer();
}
function soundtrack(track) {
  if (track.buffer) return track.buffer;
  return builtIn ??= defaultData().then(data=>audio.decodeAudioData(data))
    .catch(e=>{builtIn=null;throw e;});
}
function stopAudio() {
  if (source) {
    source.onended = null;
    source.stop();
    source.disconnect();
    source = null;
  }
}
function play(buffer, from=0, delay=0, length=buffer.duration) {
  stopAudio();
  const node=audio.createBufferSource();
  node.buffer=buffer;
  node.connect(output);
  const when=audio.currentTime + .045 + delay;
  startTime=when-from;
  resumeAt=delay ? when : 0;
  node.start(when+Math.max(0,-from), Math.max(0,from), length);
  source=node;
}
function audibleTime() {
  // Estimate the sample at the speakers. Manual calibration accounts for
  // Bluetooth input latency and downstream TV audio processing.
  const stamp=audio.getOutputTimestamp?.();
  if (stamp?.contextTime>0 && audio.state==='running') {
    const age=(performance.now()-stamp.performanceTime)/1000;
    if (age>=0 && age<.1) return Math.min(audio.currentTime,stamp.contextTime+age);
  }
  const latency = (audio.outputLatency || 0) + (audio.baseLatency || 0);
  return audio.currentTime - clamp(latency,0,.4);
}
const position = () => audibleTime()-startTime;
const adjusted = time => time-Number($('offset').value)/1000;

async function prepare(track,consume) {
  const token=++session;
  try {
    await context();
    const buffer=await soundtrack(track);
    if (token !== session) return;
    if (document.hidden) { menu(); return; }
    consume(buffer);
  } catch (e) {
    if (token !== session) return;
    if (state === 'loading') menu();
    notify('Audio non disponibile. Riprova o scegli un file dal dispositivo.');
    console.warn(e);
  }
}
function volume() {
  const percent=Number($('gain').value);
  if (output) output.gain.setTargetAtTime(muted ? 0 : percent/100,audio.currentTime,.015);
  text($('gainValue'),percent+'%');
  setIcon($('mute'), muted || !percent ? 'muted':'volume');
  $('mute').setAttribute('aria-label', muted||!percent?'Attiva audio':'Disattiva audio');
}

function previewOff() {
  ++session;
  stopAudio();
  setIcon($('preview'),'play');
  $('preview').setAttribute('aria-label','Ascolta anteprima');
  $('preview').title='Ascolta anteprima';
}
$('preview').onclick=()=>{
  if (source) {previewOff();return;}
  prepare(selected,buffer=>{
    play(buffer,Math.min(16,buffer.duration*.32),0,13);
    source.onended=previewOff;
    setIcon($('preview'),'pause');
    $('preview').setAttribute('aria-label','Ferma anteprima');
    $('preview').title='Ferma anteprima';
  });
};

function showGrid(song) {
  draft=song;
  $('gridEdit').hidden=!song;
  if (!song) return;
  text($('fileName'),song.name);
  const {peaks,beats,range,bpm,uncertain}=song.analysis;
  const variable=range[1]-range[0]>6;
  const tempo=bpm ? (variable ? range.join('–') : String(bpm).replace('.',','))+' BPM' : 'Tempo incerto';
  text($('estimate'),tempo+' · '+beats.length+' battiti · '+peaks.filter(p=>p.kick).length+' possibili colpi di cassa');
  text($('analysisInfo'),uncertain?'Ritmo poco definito. La precisione può variare.':'Gli accenti dei bassi hanno la precedenza. Puoi regolare il ritardo in Calibra.');
}
function pick(song) {
  selected=song;
  text($('songName'),song.name);
  text($('songInfo'), (song.bpm ? '≈ '+String(song.bpm).replace('.',',')+' BPM' : 'Tempo variabile')+' · '+timeText(song.duration));
  dismiss($('music'));
}
$('original').onclick=()=>pick(original);
$('choose').onclick=()=>{ $('file').value=''; $('file').click(); };
$('file').onchange=async e=>{
  const file=e.target.files[0];
  if (!file) return;
  const id=++loadId;
  $('choose').disabled=true;
  text($('choose'),'Analisi in corso…');
  showGrid(null);
  try {
    if (file.size > 110*1024*1024) throw Error('Scegli un file sotto i 110 MB.');
    await context();
    const buffer=await audio.decodeAudioData(await file.arrayBuffer());
    if (id!==loadId) return;
    if (buffer.duration<10 || buffer.duration>600.1) throw Error('Scegli un brano da 10 secondi a 10 minuti.');
    const analysis=estimateGrid(buffer);
    if (!chart(buffer.duration,analysis,2).length) {
      notify('Nessun accento abbastanza chiaro. Prova con un altro brano.');
      return;
    }
    showGrid({name:file.name.replace(/\.[^.]+$/,''),duration:buffer.duration,buffer,bpm:analysis.bpm,analysis});
  } catch (err) {
    if (id===loadId) notify(err.message?.startsWith('Scegli') ? err.message : 'Non riesco a leggere il file. Prova con un MP3 o WAV.');
  } finally {
    if (id===loadId) chooseReady();
  }
};
function chooseReady() {
  $('choose').disabled=false;
  text($('choose'),'Apri file audio');
}
$('useTrack').onclick=()=>{ if (draft) pick(draft); };
for(const btn of $$('[data-level]')) {
  btn.onclick=()=>{
    level=Number(btn.dataset.level);
    $$('[data-level]').forEach(b=>b.setAttribute('aria-pressed',String(b===btn)));
  };
}

// A trained gesture and an ordinary key/button press use the same judgement.
const hands=[0,1].map(side=>{
  const el=$('handTemplate').content.firstElementChild.cloneNode(true);
  el.className=side?'pink':'cyan';
  el.querySelector('h3').textContent=side?'Destro · R':'Sinistro · L';
  el.querySelector('.pair').onclick=()=>{
    if (pads.hands[side]) void pads.drop(side); else void pads.connect(side);
  };
  el.querySelector('.learn').onclick=()=>{
    const h=pads.hands[side];
    if(!h?.motion.ready)return;
    if(h.motion.training)h.motion.training=null;
    else h.motion.learn();
    displayHand(h);
  };
  el.querySelector('.test').onclick=()=>pads.hands[side]?.rumble.pulse();
  $('hands').append(el);
  return el;
});
const pads=new Controllers({
  hit: side=>strike(side,true),
  pause: lost=>{ if (state==='playing') pause(lost); else if (!lost && state==='paused' && topDialog()===$('paused')) resume(); },
  report: displayHand, change: syncHands, error:notify
});
function displayHand(h) {
  if (!$('devices').open) return;
  const el=hands[h.side];
  const learn=el.querySelector('.learn');
  learn.hidden=!h.motion.ready;
  text(learn,h.motion.training?'Annulla':h.motion.profile?'Reimpara gesto':'Impara gesto');
  text(el.querySelector('.status'),h.seen?h.motion.status:'Attendo dati…');
  text(el.querySelector('.acc'),h.motion.g.toFixed(2)+' g');
  text(el.querySelector('.gyro'),Math.round(h.motion.spin)+' °/s');
  el.querySelector('.accBar').value=h.motion.g;
  el.querySelector('.gyroBar').value=h.motion.spin;
  text(el.querySelector('.hits'),h.hits+(h.hits===1?' colpo':' colpi')+(h.hits?' · '+h.motion.direction:''));
}
function syncHands() {
  const count=pads.hands.filter(Boolean).length;
  text($('connected'),count+'/2');
  $('connected').classList.toggle('ready',count>0);
  text($('connectText'),count?'Gestisci Joy-Con':'Collega Joy-Con');
  const right=pads.hands[1];
  $('irStatus').hidden=!right;
  if (right) text($('irStatus'),right.irReport
    ? 'Il browser elenca il canale IR del destro. Lettura del battito non verificata e disattivata.'
    : 'Il browser non espone il canale IR del destro. Misurazione non disponibile.');
  $('vibrate').checked=pads.vibrate;
  $('recenter').disabled=!count || pads.pending;
  $('kill').disabled=!count && !pads.vibrate;
  const supported=pads.hid && window.isSecureContext;
  $('vibrate').disabled=!supported;
  $('guideConnect').hidden=!supported;
  text($('guideConnect').querySelector('span'),$('connectText').textContent);
  if (!supported) {
    const help='Per i Joy-Con apri la pagina in Chrome su computer tramite HTTPS o localhost. Qui puoi giocare con F e J o con il tocco.';
    text($('pairInfo'),help);
    text($('guidePair'),help);
  }
  hands.forEach((el,side)=>{
    const h=pads.hands[side];
    if(!h){
      text(el.querySelector('.status'),'Non collegato');
      el.querySelector('.learn').hidden=true;
    }
    const button=el.querySelector('.pair');
    button.disabled=!supported || pads.pending || pads.closing.has(side);
    el.querySelector('.test').hidden=!h || !pads.vibrate || pads.pending;
    text(button,h?'Scollega':'Collega');
    if (h) displayHand(h);
    else {
      el.querySelectorAll('meter').forEach(m=>m.value=0);
      el.querySelectorAll('output').forEach(o=>text(o,'—'));
      text(el.querySelector('.hits'),'0 colpi');
    }
  });
}
function disableRumble() {
  pads.setVibration(false);
  notify('Vibrazione disattivata');
}
$('kill').onclick=disableRumble;
$('vibrate').onchange=()=>pads.setVibration($('vibrate').checked);
$('recenter').onclick=()=>{
  for (const h of pads.hands) if(h) {h.motion.reset();h.hits=0;}
  syncHands();
};
function setRange(id,value,fn) {
  const element=$(id);
  element.value=stored(id,value);
  element.oninput=()=>{storeNumber(id,element.value);fn(Number(element.value));};
  fn(Number(element.value));
}
setRange('sense',50,n=>{
  pads.threshold=1.8-.015*n;
  text($('senseValue'),n+'%');
});
setRange('offset',0,n=>text($('offsetValue'),(n>0?'+':'')+n+' ms'));
setRange('gain',80,()=>{muted=false;volume();});
$('mute').onclick=()=>{
  if (!$('gain').valueAsNumber) { $('gain').value=80; $('gain').oninput(); }
  else {muted=!muted;volume();}
};
$('full').hidden=!document.fullscreenEnabled;
$('full').onclick=async()=>{
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {notify('Schermo intero non disponibile.');}
};
syncHands();

function endCalibration(message) {
  calibration=null;
  previewOff();
  $('tap').hidden=true;
  $('tap').classList.remove('lit');
  text($('calibrate'),'Avvia prova a tempo');
  text($('calInfo'),message || 'Segui la cassa con i Joy-Con o premi F e J. La prova usa il brano incluso.');
}
$('calibrate').onclick=()=>{
  if (calibration) {endCalibration();return;}
  if (muted || !$('gain').valueAsNumber) {notify('Alza il volume per iniziare la prova.');return;}
  prepare(original,buffer=>{
    original.analysis ??= estimateGrid(buffer);
    calibration={taps:[],last:-1,beats:original.analysis.beats.filter(t=>t>.75 && t<12.5)};
    text($('calibrate'),'Interrompi prova');
    text($('calInfo'),'Segui la cassa per 12 colpi. Aspetta il primo lampo.');
    $('tap').hidden=false;
    text($('tap'),'Ascolta…');
    play(buffer,0,0,12.5);
    source.onended=()=>finishCalibration();
  });
};
function calibrationHit() {
  const t=position();
  if (t<.79 || t-calibration.last<.31) return;
  calibration.last=t;
  const offset=Number($('offset').value)/1000;
  const beat=calibration.beats.reduce((best,b)=>Math.abs(t-offset-b)<Math.abs(t-offset-best)?b:best,Infinity);
  if (!Number.isFinite(beat) || Math.abs(t-offset-beat)>.24 || beat===calibration.prev)return;
  calibration.prev=beat;
  calibration.taps.push(t-beat);
  text($('tap'),calibration.taps.length+' / 12');
  if (calibration.taps.length>=12) finishCalibration();
}
function finishCalibration() {
  if (!calibration) return;
  if (calibration.taps.length<6) return endCalibration('Servono almeno 6 colpi. Puoi riprovare.');
  const delta=calibration.taps;
  const m=median(delta);
  if (median(delta.map(d=>Math.abs(d-m)))>.086) return endCalibration('Colpi irregolari. Ripeti la prova tenendo il ritmo della cassa.');
  $('offset').value=clamp(Math.round(m*200)*5,-200,350);
  $('offset').oninput();
  endCalibration('Ritardo aggiornato a '+$('offset').value+' ms. Puoi rifinire il valore con il cursore.');
}
$('tap').onpointerdown=e=>{e.preventDefault();if(calibration)calibrationHit();};

// Keep focus inside the active dialog. A controller panel opened from Pause
// returns to Pause, never straight into a running song.
function openPanel(id) {
  if (state==='loading' || state==='playing') return;
  previewOff();
  const dialog=$(id);
  dialog.showModal();
  stack.push(dialog);
  if (id==='music') showGrid(selected===original ? null : selected);
  if (id==='devices') {
    syncHands();
    if (pads.vibrate) pads.setVibration(true);
  }
}
function dismiss(dialog) {
  if (!dialog?.open) return;
  if (dialog.id==='instructions') $('moreHelp').open=false;
  if (dialog.id==='settings') endCalibration();
  if (dialog.id==='music') { ++loadId; draft=null; chooseReady(); }
  if (dialog.id==='devices') {
    for(const h of pads.hands)if(h)h.motion.training=null;
    pads.silence();
  }
  $('toast').hidden=true;
  document.body.append($('toast'));
  dialog.close();
  stack.splice(stack.indexOf(dialog),1);
}
function closePanels() {
  while (stack.length) dismiss(stack.at(-1));
}
function closeTop() {
  if (stack.at(-1)===$('paused')) resume();
  else if (stack.at(-1)===$('end')) menu();
  else dismiss(stack.at(-1));
}
for(const dialog of dialogs) {
  dialog.oncancel=e=>{ e.preventDefault(); closeTop(); };
  if (['paused','end'].includes(dialog.id)) continue;
  const btn=document.createElement('button');
  btn.className='close';
  btn.setAttribute('aria-label','Chiudi');
  btn.innerHTML='<svg class="icon"><use href="#close"/></svg>';
  btn.onclick=()=>dismiss(dialog);
  dialog.querySelector('.paper').append(btn);
  dialog.onclick=e=>{if(e.target===dialog)dismiss(dialog);};
}
$$('[data-open]').forEach(b=>b.onclick=()=>openPanel(b.dataset.open));
$$('[data-close]').forEach(b=>b.onclick=closeTop);
$$('[data-menu]').forEach(b=>b.onclick=menu);
$('guideConnect').onclick=()=>{
  dismiss($('instructions'));
  openPanel('devices');
};

function layoutGame(active) {
  $('menu').hidden=active;
  document.body.classList.toggle('play',active);
  $('playfield').hidden=!active;
  $('how').hidden=active;
  $('pauseGame').hidden=!active;
  $('start').disabled=false;
  text($('start').querySelector('span'),'Gioca');
  $('toast').hidden=true;
}
function menu() {
  closePanels();
  previewOff();
  pads.silence();
  round=null;
  state='menu';
  layoutGame(false);
  $('start').focus({preventScroll:true});
}
function start() {
  if (state==='loading') return;
  closePanels();
  previewOff();
  state='loading';
  $('start').disabled=true;
  text($('start').querySelector('span'),'Carico…');
  const song=selected;
  prepare(song,buffer=>{
    song.analysis ??= estimateGrid(buffer);
    const notes=chart(buffer.duration,song.analysis,level);
    if (!notes.length) {menu();notify('Pochi accenti rilevati. Prova Esperto o cambia brano.');return;}
    round=new Round(notes,level);
    round.beats=song.analysis.beats;
    if (embedded) {
      round.id=crypto.randomUUID();
      send('start',{id:round.id});
    }
    stage.flashes=[null,null];
    stage.sparks.length=0;
    song.duration=buffer.duration;
    play(buffer,-1.5);
    state='playing';
    if (pads.vibrate) pads.setVibration(true);
    layoutGame(true);
    document.activeElement?.blur();
    window.scrollTo(0,0);
    hud(-1.5);
  });
}
function pause(lost=false) {
  if (state!=='playing') return;
  if (!resumeAt || audibleTime()>=resumeAt) pausePosition=position();
  stopAudio();
  pads.silence();
  state='paused';
  text($('pauseHint'),lost?'Controller scollegato. Puoi riconnetterlo o continuare con F e J.':selected.name+' · '+levels[level].name);
  openPanel('paused');
}
async function resume() {
  if (state!=='paused' || stack.at(-1)!==$('paused')) return;
  const token=++session;
  try {
    await context();
    const buffer=await soundtrack(selected);
    if (token!==session || document.hidden) return;
    closePanels();
    play(buffer,pausePosition,1.05);
    if (pads.vibrate) pads.setVibration(true);
    state='playing';
    document.activeElement?.blur();
  } catch {notify('Impossibile riprendere la riproduzione.');}
}
function togglePause() {
  if (state==='playing') pause();
  else if (state==='paused') resume();
}
$('pauseGame').onclick=togglePause;
$('resume').onclick=resume;
for (const id of ['start','restart','again']) $(id).onclick=start;
function missed(side) {stage.flash(side,'Perso',false);}
function strike(side,physical=false) {
  if (calibration) {calibrationHit();return;}
  if (state!=='playing' || document.hidden || !document.hasFocus() || audibleTime()<resumeAt) return;
  const out=round.hit(side,adjusted(position()),missed);
  if (out) {
    stage.flash(side,out.label,out.ok,out.delta);
    if (physical && out.ok && pads.vibrate) pads.hands[side]?.rumble.pulse();
    hud(position());
  }
}
$$('#touch button').forEach((el,side)=>{
  el.onpointerdown=e=>{e.preventDefault();strike(side);};
  el.onclick=e=>{ if(e.detail===0) strike(side); };
});

const embedded=window.parent !== window && location.protocol!=='file:';
function send(type,detail={}) {
  if (embedded) window.parent.postMessage({type:'beat-strike:'+type,...detail},location.origin);
}
function finish() {
  round.expire(Infinity);
  hud(selected.duration);
  state='done';
  stopAudio();
  pads.silence();
  const score=round.score;
  const id=selected.id ? 'best.'+selected.id+'.'+level : null;
  const best=id ? stored(id,0) : 0;
  if (id && score>best) storeNumber(id,score);
  text($('resultTrack'),selected.name+' · '+levels[level].name);
  text($('resultTitle'),id && score>best?'Nuovo record!':'Risultato');
  text($('total'),fmt(score));
  text($('best'),id ? 'Record su questo dispositivo · '+fmt(Math.max(best,score)) : 'Partita con brano locale');
  $('details').replaceChildren();
  for (const [label,value] of [
    ['Precisione',round.accuracy+'%'],['Combo massima',round.maxCombo],['Perfetti',round.perfect],
    ['Buoni',round.good],['Note perse',round.misses],['Fuori tempo',round.extra]]) {
    const box=document.createElement('div'), stat=document.createElement('strong'), title=document.createElement('small');
    text(stat,value);text(title,label);box.append(stat,title);$('details').append(box);
  }
  $('credit').hidden=!embedded;
  $('retryCredit').hidden=true;
  if (embedded) {
    text($('credit'),score?'Salvataggio in classifica…':'Nessun punto da aggiungere.');
    send('result',{id:round.id,score,accuracy:round.accuracy,combo:round.maxCombo,level});
  }
  openPanel('end');
}
function hud(t) {
  text($('score'),fmt(round.score));
  text($('combo'),round.combo);
  text($('factor'),'×'+round.multiplier);
  text($('accuracy'),round.perfect+round.good+round.misses+round.extra ? round.accuracy+'%':'—');
  text($('time'),timeText(Math.max(0,t))+' / '+timeText(selected.duration));
  $('elapsed').style.transform='scaleX('+clamp(t/selected.duration,0,1)+')';
  text($('count'),resumeAt && audibleTime()<resumeAt ? 'Pronto?' : t<0 ? Math.min(3,Math.ceil(-t*2)) : '');
}
function loseFocus() {
  if (state==='playing') return pause();
  if (state==='loading') return menu();
  pads.silence();
  if (calibration) endCalibration('Prova interrotta. Puoi riprovare.');
  else if (state==='menu') previewOff();
}
if (embedded) {
  $('exit').disabled=false;
  setIcon($('exitIcon'),'back');
  $('exit').title='Torna a TV Game Night';
  $('exit').onclick=async()=>{
    if (state==='playing') {pause();return;}
    previewOff();
    await pads.close();
    send('close');
  };
}
if (embedded) {
  $('retryCredit').onclick=()=>{
    if(state!=='done')return;
    $('retryCredit').hidden=true;
    text($('credit'),'Salvataggio in classifica…');
    send('retry',{id:round.id});
  };
  window.addEventListener('message',e=>{
    if(e.origin!==location.origin || e.source!==window.parent || e.data?.type!=='beat-strike:credit' ||
       state!=='done' || e.data.id!==round?.id)return;
    const messages={
      saved:'+'+fmt(round.score)+' punti nella classifica di TV Game Night',
      failed:'Salvataggio non confermato. Controlla la connessione e riprova.',
      guest:'Risultato locale. Per la classifica usa lo stesso account dall’inizio alla fine.'
    };
    text($('credit'),messages[e.data.status]||messages.failed);
    $('retryCredit').hidden=e.data.status!=='failed';
  });
  send('ready');
  window.addEventListener('message',e=>{
    if (e.source!==window.parent || e.origin!==location.origin || e.data?.type!=='beat-strike:escape') return;
    if (stack.length) closeTop();
    else if (state==='playing') pause();
    else if (state==='menu') $('exit').click();
  });
}
window.addEventListener('blur',loseFocus);
window.addEventListener('focus',()=>{
  if ($('devices').open && pads.vibrate && !document.hidden) pads.setVibration(true);
});
document.addEventListener('visibilitychange',()=>{if(document.hidden)loseFocus();});
window.addEventListener('pagehide',()=>{loseFocus();void pads.close();});
document.addEventListener('keydown',e=>{
  if (e.repeat || e.altKey || e.ctrlKey || e.metaKey || e.target.matches('input[type="number"]')) return;
  if (e.code==='Enter' && e.target===$('howTitle')) {e.preventDefault();closeTop();return;}
  if (e.code==='KeyV') {disableRumble();return;}
  if (e.code==='KeyF' || e.code==='KeyJ') {e.preventDefault();strike(Number(e.code==='KeyJ'));return;}
  if (e.code==='Escape' && state==='playing') {e.preventDefault();pause();return;}
  if (e.code==='Escape' && embedded && state==='menu' && !stack.length) {
    e.preventDefault(); $('exit').click(); return;
  }
  if (e.code==='Space' && (state==='playing' || stack.at(-1)===$('paused'))) {
    e.preventDefault();togglePause();return;
  }
  if (e.code==='Enter' && state==='menu' && !stack.length && !e.target.closest('button')) {
    e.preventDefault();start();
  }
});
let lastPaint=-Infinity;
function tick(ms) {
  requestAnimationFrame(tick);
  if (document.hidden) return;
  if (state==='playing') {
    const waiting=resumeAt && audibleTime()<resumeAt;
    const t=waiting ? pausePosition : position();
    if (!waiting) round.expire(adjusted(t),missed);
    stage.draw(ms,round,t,selected.duration);
    hud(t);
    if (t>=selected.duration) finish();
  } else if (ms-lastPaint>33 || ms<lastPaint) {
    if (calibration) {
      const t=position();
      $('tap').classList.toggle('lit',calibration.beats.some(b=>t>=b && t-b<.11));
    }
    stage.draw(ms,state==='paused'?round:null,pausePosition,selected.duration);
    lastPaint=ms;
  }
}
// Show the guide once per game entry, including standalone launches.
// Replaying or returning to the song menu keeps the current session.
openPanel('instructions');
requestAnimationFrame(tick);
