// Experimental optical pulse estimation. Protocol references:
// https://github.com/CTCaer/jc_toolkit/blob/master/jctool/jctool.cpp (IR mode 7)
// https://github.com/dekuNukem/Nintendo_Switch_Reverse_Engineering
// No network, persistence, or game score access. Only complete real IR frames count.
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const neutral=[0,1,64,64,0,1,64,64];
export function crc(bytes){
  let x=0;
  for(const byte of bytes){
    x^=byte;
    for(let i=0;i<8;i++)x=((x<<1)^((x&128)?7:0))&255;
  }
  return x;
}
export function packet(id,seq,payload){
  const b=new Uint8Array(48);
  b.set([seq&15,...neutral,...payload]);
  if(id===1 && payload[0]===0x21)b[47]=crc(b.subarray(11,47));
  if(id===0x11 && payload[0]===3){
    b[46]=crc(b.subarray(10,46));b[47]=255;
  }
  return b;
}
export class Frames {
  constructor(){this.pixels=new Uint8Array(1200);this.reset();}
  reset(){this.next=0;this.previous=-1;this.pixels.fill(0);}
  add(reportId,data,t){
    if(reportId!==0x31 || data.byteLength<358 || data.getUint8(48)!==3)return null;
    const frag=data.getUint8(51);
    if(frag>3)return null;
    if(frag===this.previous)return {frag};
    this.previous=frag;
    if(frag===0)this.next=0;
    if(frag!==this.next){this.next=0;return {frag};}
    this.pixels.set(new Uint8Array(data.buffer,data.byteOffset+58,300),frag*300);
    this.next++;
    if(frag!==3)return {frag};
    this.next=0;
    const sample=frameStats(this.pixels,t);
    this.pixels.fill(0);
    return {frag,sample};
  }
}
// 30x40 pixels: 12 fixed 10x10 regions. Dark surroundings must not
// invalidate the usable reflection; no pixel arrays leave this function.
export function frameStats(pixels,t){
  const blocks=Array.from({length:12},()=>({value:0,dark:0,bright:0}));
  for(let i=0;i<1200;i++){
    const v=pixels[i],b=blocks[Math.floor(i/300)*3+Math.floor(i%30/10)];
    b.value+=v/100;b.dark+=(v<5)/100;b.bright+=(v>250)/100;
  }
  return {t,...combine(blocks),blocks};
}
const mean=v=>v.reduce((a,b)=>a+b,0)/v.length;
const combine=blocks=>Object.fromEntries(['value','dark','bright'].map(k=>[k,mean(blocks.map(b=>b[k]))]));
// Choose only blocks with usable light consistently over the calibration
// window. The selection is frozen during recording, not adjusted per frame.
export function chooseRegion(frames){
  if(frames.length<8)return [];
  const candidates=[];
  for(let i=0;i<12;i++){
    const b=frames.map(s=>s.blocks[i]),m=combine(b);
    const good=b.filter(x=>x.value>=15 && x.value<=238 && x.dark<.25 && x.bright<.25).length/b.length;
    const spread=Math.max(...b.map(x=>x.value))-Math.min(...b.map(x=>x.value));
    if(good>=.85 && spread<Math.max(9,m.value*.15))
      candidates.push({i,score:Math.abs(m.value-110)/150+m.dark+m.bright+spread/100});
  }
  candidates.sort((a,b)=>a.score-b.score);
  return candidates.length>=2?candidates.slice(0,6).map(x=>x.i):[];
}
export function regionSample(s,region){
  return {t:s.t,...combine(region.map(i=>s.blocks[i]))};
}
// Bounded, programmable exposure, with alternate directions when
// the image has both black and white areas. Maximum 600 microseconds.
export const exposures=[35,80,150,300,450,600];
export function exposureOrder(frames,current,used){
  const avg=combine(frames);
  const darker=avg.bright>avg.dark || avg.value>125;
  return exposures.filter(x=>!used.has(x)).sort((a,b)=>{
    const score=x=>Math.abs(Math.log(x/current))+((darker?x>current:x<current)?1.5:0);
    return score(a)-score(b);
  });
}
const reject=reason=>({ok:false,reason});
// Work with timestamped, interpolated samples; remove slow baseline drift.
// Two independent time windows must agree, with a coherent periodic component.
export function estimatePulse(samples){
  if(samples.length<160)return reject('Troppi pochi fotogrammi IR.');
  const span=samples.at(-1).t-samples[0].t;
  if(span<19 || (samples.length-1)/span<8)return reject('Frequenza delle immagini insufficiente.');
  const good=s=>s.value>=8 && s.value<=245 && s.bright<.35 && s.dark<.65;
  if(samples.filter(good).length/samples.length<.90)return reject('Immagine troppo scura o satura: riposiziona il dito.');
  if(samples.some((s,i)=>i && (s.t<=samples[i-1].t || s.t-samples[i-1].t>.4)))return reject('Flusso IR discontinuo.');
  const rate=12, raw=[];
  let j=0;
  for(let t=samples[0].t;t<samples.at(-1).t;t+=1/rate){
    while(j<samples.length-2 && samples[j+1].t<t)j++;
    const a=samples[j],b=samples[j+1];
    raw.push(a.value+(b.value-a.value)*(t-a.t)/(b.t-a.t));
  }
  const base=mean(raw);
  if(raw.some((v,i)=>i && Math.abs(v-raw[i-1])>Math.max(4,base*.09)))return reject('Movimento del dito o luce instabile.');
  const y=raw.map((v,i)=>v-mean(raw.slice(Math.max(0,i-rate),i+rate+1))).slice(rate,-rate);
  function analyse(y){
    const rms=Math.sqrt(mean(y.map(v=>v*v)));
    if(rms<.055 || rms>base*.075)return null;
    const n=y.length, windowed=y.map((v,i)=>v*(.5-.5*Math.cos(2*Math.PI*i/(n-1))));
    let powers=[];
    for(let f=.60;f<=3.35;f+=.01){
      let re=0,im=0;
      for(let i=0;i<n;i++){const a=2*Math.PI*f*i/rate;re+=windowed[i]*Math.cos(a);im+=windowed[i]*Math.sin(a);}
      powers.push({f,p:re*re+im*im});
    }
    const peak=powers.reduce((a,b)=>a.p>b.p?a:b);
    const others=powers.filter(v=>Math.abs(v.f-peak.f)>.22);
    const next=Math.max(...others.map(v=>v.p));
    if(peak.p<next*2.7 || peak.p<mean(powers.map(v=>v.p))*4)return null;
    const lag=Math.round(rate/peak.f);
    let dot=0,a=0,b=0;
    for(let i=lag;i<n;i++){dot+=y[i]*y[i-lag];a+=y[i]**2;b+=y[i-lag]**2;}
    if(dot/Math.sqrt(a*b)<.50)return null;
    // Reject peaks pinned to the search boundary.
    if(peak.f<.63 || peak.f>3.32)return null;
    return peak.f;
  }
  const all=analyse(y),a=analyse(y.slice(0,Math.floor(y.length/2))),b=analyse(y.slice(Math.floor(y.length/2)));
  if(!all || !a || !b || Math.abs(a-b)>.12 || Math.abs(all-a)>.12 || Math.abs(all-b)>.12)
    return reject('Nessuna pulsazione ottica stabile. Riprova mantenendo il dito fermo.');
  return {ok:true,bpm:Math.round(all*60)};
}

export async function capturePulse(device,signal,progress=()=>{},clock={}){
  const now=clock.now||(()=>performance.now()/1000),sleep=clock.sleep||delay;
  if(device.vendorId!==0x057e || device.productId!==0x2007 || device.opened)throw Error('Serve un Joy-Con R libero.');
  let seq=0,mode=null,waiting=null,stream=false,writing=false,pending=null,fault=null,last=0;
  const frames=new Frames(),samples=[];
  let started=0,opened=false;
  let phase="calibrate",region=[],recent=[],latest=null,received=0;
  // Both image acknowledgements and register commands share the same HID
  // output channel. Serialize writes so live exposure cannot overtake an ACK.
  let output=Promise.resolve();
  function send(id,...payload){
    const task=output.then(async()=>{
      let timer;
      try{
        await Promise.race([device.sendReport(id,packet(id,seq++,payload)),new Promise((_,reject)=>{
          timer=setTimeout(()=>reject(Error('Timeout Bluetooth')),750);
        })]);
      }finally{clearTimeout(timer);}
    });
    output=task.catch(()=>{});
    return task;
  }
  async function ack(frag){
    pending=frag;
    if(writing)return;
    writing=true;
    try{
      while(stream && pending!==null){
        const f=pending;pending=null;
        await send(0x11,3,0,0,0,f);
      }
    }catch(e){fault=e;}
    finally{writing=false;}
  }
  const bytes=(d,i)=>i<d.byteLength?d.getUint8(i):-1;
  const input=({reportId,data})=>{
    if(reportId===0x21 && (bytes(data,12)&128) && waiting?.match(data))waiting.done=true;
    if(reportId!==0x31)return;
    const type=bytes(data,48);
    if(type===1)mode=bytes(data,55);
    if(!stream)return;
    const time=now();
    const part=frames.add(reportId,data,time);
    if(part){
      last=part.frag;
      if(part.sample){
        latest=part.sample;received++;
        if(phase==='calibrate'){
          recent.push(part.sample);if(recent.length>24)recent.shift();
        }else if(phase==='measure' && time-started>=1){
          samples.push(regionSample(part.sample,region));
        }
      }
      void ack(last);
    }else if(type===0xff || type===0)void ack(last);
  };
  async function command(payload,match){
    for(let i=0;i<3;i++){
      signal.throwIfAborted();
      waiting={match,done:false};
      await send(1,...payload);
      if(payload[0]===0x21 && payload[1]===0x23 && payload[2]===4){
        await sleep(35);
        await send(0x11,3,2);
      }
      for(let j=0;j<20 && !waiting.done;j++){signal.throwIfAborted();await sleep(35);}
      if(waiting.done){waiting=null;return;}
    }
    waiting=null;throw Error('Il Joy-Con non conferma il comando IR.');
  }
  const sub=n=>d=>bytes(d,13)===n;
  const config=(...codes)=>d=>bytes(d,13)===0x21 && codes.includes(bytes(d,14));
  async function poll(target){
    for(let i=0;i<25;i++){
      signal.throwIfAborted();if(mode===target)return;
      await send(0x11,1);await sleep(100);
    }
    throw Error('Modalità IR non confermata.');
  }
  const regs=(...r)=>[0x21,0x23,4,r.length/3,...r];
  try{
    signal.throwIfAborted();
    await device.open();opened=true;
    device.addEventListener('inputreport',input);
    progress({stage:'init'});
    await command([0x48,0],sub(0x48)); // explicitly disable rumble
    async function configure(us){
      // Initial setup or a full, bounded restart after a stalled transfer.
      mode=null;frames.reset();recent=[];latest=null;last=0;
      await command([3,0x31],sub(3));
      await command([0x22,1],sub(0x22));
      await poll(1);
      await command([0x21,0x21,0,5],config(1));
      await poll(5);
      await command([0x21,0x23,1,7,3,0,5,0,0x18],config(0x0b));
      const ticks=Math.round(us*31.2);
      await command(regs(0,0x2e,0x69,1,0x30,ticks&255,1,0x31,ticks>>8,1,0x32,0,
        0,0x10,0x10,1,0x2e,0x20,1,0x2f,0,0,0x0e,0,1,0x43,0xc8),config(0x13,0x23));
      await command(regs(0,0x11,4,0,0x12,4,0,0x2d,0,1,0x67,0,1,0x68,0x23,
        1,0x69,0x44,0,4,0x2d,0,7,1),config(0x13,0x23));
      phase='calibrate';
      stream=true;void ack(0);
    }
    async function restart(us){
      stream=false;pending=null;
      for(let i=0;i<10 && writing;i++)await sleep(80);
      if(writing || fault)throw fault||Error('Canale immagini occupato.');
      await command([0x22,0],sub(0x22));
      await sleep(180);
      await configure(us);
    }
    async function setExposure(us){
      // Live auto-exposure uses only the register write, not the IR mode
      // status request (0x11 03 02). Keep acknowledging the actual fragment
      // number; resetting ACK to zero stalls some firmware on fragments 1–3.
      phase='settle';recent=[];latest=null;
      const ticks=Math.round(us*31.2);
      await send(1,...regs(1,0x30,ticks&255,1,0x31,ticks>>8,0,7,1));
      await sleep(650);
      signal.throwIfAborted();if(fault)throw fault;
      phase='calibrate';recent=[];
    }
    const used=new Set();
    let exposure=300;
    await configure(exposure);
    // Each exposure is given a real settling interval; select a stable region
    // only after multiple complete frames. Never use calibration samples for BPM.
    for(let attempt=0;attempt<exposures.length;attempt++){
      used.add(exposure);
      async function collect(recovering=false){
        const begin=now();
        while(now()-begin<3.6){
          signal.throwIfAborted();if(fault)throw fault;
          const elapsed=now()-begin;
          if(elapsed<.6)recent=[];
          const s=latest;
          progress({stage:'calibrate',attempt:attempt+1,exposure,count:received,recovering,
            light:s?.value??null,dark:s?.dark??null,bright:s?.bright??null});
          // Re-send the current acknowledgement only if the camera is silent.
          if(elapsed>1 && (!s || now()-s.t>.4))void ack(last);
          await sleep(200);
        }
      }
      await collect();
      if(recent.length<8 || !latest || now()-latest.t>.6){
        progress({stage:'calibrate',attempt:attempt+1,exposure,count:received,recovering:true,light:null});
        await restart(exposure);
        await collect(true);
      }
      if(!recent.length)throw Error('Flusso IR fermo a '+exposure+' µs anche dopo il riavvio del sensore. Fotogrammi precedenti: '+received+'.');
      region=chooseRegion(recent);
      if(region.length)break;
      const next=exposureOrder(recent,exposure,used)[0];
      if(next===undefined)break;
      exposure=next;
      await setExposure(exposure);
    }
    if(!region.length){
      const s=latest;
      return reject('Calibrazione IR non riuscita. '+(s?'Luminosità '+s.value.toFixed(0)+'/255, scuro '+Math.round(s.dark*100)+'%, saturo '+Math.round(s.bright*100)+'%. ':'')+
        'Sposta il dito di pochi millimetri davanti alla finestrella IR e riprova.');
    }
    // Same exposure and same spatial region for the entire recording.
    phase='measure';recent=[];started=now();
    while(now()-started<26){
      signal.throwIfAborted();if(fault)throw fault;
      const elapsed=now()-started;
      if(latest && now()-latest.t>.4)void ack(last);
      if(elapsed>6 && !samples.length)throw Error('Nessuna immagine IR completa ricevuta durante la misura.');
      const s=samples.at(-1);
      progress({stage:'capture',seconds:Math.max(0,Math.ceil(26-elapsed)),count:samples.length,
        fps:samples.length/Math.max(1,elapsed-1),exposure,region:region.length,
        light:s?.value??null,dark:s?.dark??null,bright:s?.bright??null,
        clipped:s && (s.value<8 || s.value>245 || s.bright>.35 || s.dark>.65)});
      await sleep(200);
    }
    signal.throwIfAborted();
    return estimatePulse(samples);
  }finally{
    stream=false;pending=null;
    samples.length=0;recent=[];latest=null;region=[];frames.reset();
    if(opened){
      device.removeEventListener('inputreport',input);
      for(let i=0;i<8 && writing;i++)await sleep(100);
      // Always disable MCU/LEDs and restore normal input, even on cancellation.
      for(const p of [[0x22,0],[3,0x30],[0x48,0]]){try{await send(1,...p);}catch{}}
      await device.close().catch(()=>{});
    }
  }
}
