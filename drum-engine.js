import { JoyConLeft, JoyConRight } from './beat-strike/joy-con-webhid.js';
import { ShortRumble } from './beat-strike/rumble.js';
import { chart, median, Round } from './beat-strike/engine.js';

// One chart, two independent sets of "done" flags and score counters.
export function duel(notes,level){
  return [0,1].map(()=>new Round(notes.map(note=>({...note,done:false})),level));
}
export function winner(rounds){
  const diff=rounds[0].score-rounds[1].score;
  return diff===0?null:diff>0?0:1;
}
export const mapping=[
  {buttons:['↑','→','↓'],keys:['A','S','D'],bits:[2,4,1]},
  {buttons:['B','Y','X'],keys:['J','K','L'],bits:[4,1,2]}
];
export function keyboard(code){
  for(const [side,{keys}] of mapping.entries()){
    const lane=keys.findIndex(k=>code==='Key'+k);
    if(lane>=0)return [side,lane];
  }
}

const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function send(write){
  let timer;
  try{
    await Promise.race([write,new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(Error('Timeout HID')),2200);
    })]);
  }finally{clearTimeout(timer);}
}

// Standard 0x30 Bluetooth reports. WebHID removes the report ID, so the
// R, shared and L button bytes start at offsets 2, 3 and 4 respectively.
export class DrumControllers {
  constructor({hit,pause,change,error},hid=globalThis.navigator?.hid){
    Object.assign(this,{hit,pause,change,error,hid});
    this.hands=[null,null];
    this.pending=false;
    this.closing=new Set();
    this.lost=({device})=>{
      const side=this.hands.findIndex(h=>h?.device===device);
      if(side>=0)void this.drop(side,true);
    };
    hid?.addEventListener('disconnect',this.lost);
  }
  input(h,{reportId,data}){
    if(this.hands[h.side]!==h || reportId!==0x30 || !data || data.byteLength<5)return;
    const first=!h.ready;
    h.ready=true;
    h.seen=performance.now();
    const mask=data.getUint8(h.side?2:4);
    const paused=!!(data.getUint8(3)&(h.side?2:1));
    const pressed=mask & ~h.mask & 7;
    const toggle=paused && !h.paused;
    h.mask=mask;
    h.paused=paused;
    if(first)this.change();
    if(document.hidden || !document.hasFocus())return;
    if(toggle)this.pause(false);
    if(paused)return;
    // Charts contain one drum per onset. A chord in one report is
    // a single wrong input, never three attempts on the same note.
    if(pressed)this.hit(h.side,mapping[h.side].bits.indexOf(pressed));
  }
  async connect(side){
    if(!this.hid || this.hands[side] || this.pending || this.closing.has(side))return;
    this.pending=true;
    this.change();
    let h;
    try{
      const vendorId=0x057e,productId=side?0x2007:0x2006;
      const [device]=await this.hid.requestDevice({filters:[{vendorId,productId}]});
      if(!device || this.closed)return;
      if(device.vendorId!==vendorId || device.productId!==productId)throw Error('Joy-Con errato');
      const pad=side?new JoyConRight(device):new JoyConLeft(device);
      h=this.hands[side]={side,device,mask:0,rumble:new ShortRumble(pad)};
      if(!device.opened)await device.open();
      if(this.hands[side]!==h){await device.close();return;}
      h.listen=event=>this.input(h,event);
      device.addEventListener('inputreport',h.listen);
      for(const action of [()=>h.rumble.disarm(),()=>pad.disableIMUMode(),()=>pad.enableStandardFullMode(),()=>pad.setLED(side)]){
        if(this.hands[side]!==h)return;
        await send(action());
        await delay(40);
      }
      if(this.hands[side]!==h)return;
      h.seen=performance.now();
      h.watch=setInterval(()=>{
        if(!document.hidden && performance.now()-h.seen>3000)void this.drop(side,true);
      },750);
    }catch(e){
      if(h && this.hands[side]===h)await this.drop(side);
      if(e.name!=='NotFoundError')this.error('Collegamento non riuscito. Controlla il Bluetooth e riprova.');
    }finally{this.pending=false;this.change();}
  }
  async drop(side,lost=false){
    const h=this.hands[side];
    if(!h)return;
    this.hands[side]=null;
    this.closing.add(side);
    clearInterval(h.watch);
    if(h.listen)h.device.removeEventListener('inputreport',h.listen);
    if(lost){
      this.pause(true);
      this.error('Joy-Con '+(side?'R':'L')+' scollegato. Puoi ricollegarlo o usare la tastiera.');
    }
    this.change();
    try{
      if(h.device.opened){
        await Promise.race([h.rumble.disarm(),delay(150)]);
        await Promise.race([h.device.close().catch(()=>{}),delay(400)]);
      }
    }finally{this.closing.delete(side);this.change();}
  }
  close(){
    this.closed=true;
    this.hid?.removeEventListener('disconnect',this.lost);
    return Promise.all([this.drop(0),this.drop(1)]);
  }
}
// Retain Beat Strike's transient times and local tempo. Spectral brightness
// over the first 45 ms splits the treble attacks from the low drum sounds.
function brightness(buffer,time){
  const start=Math.floor(time*buffer.sampleRate);
  const end=Math.min(buffer.length,start+Math.floor(.045*buffer.sampleRate));
  let highs=0,all=0;
  const alpha=1-Math.exp(-2*Math.PI*3200/buffer.sampleRate);
  for(let c=0;c<buffer.numberOfChannels;c++){
    const data=buffer.getChannelData(c);
    let low=0;
    for(let i=start;i<end;i++){
      low+=alpha*(data[i]-low);
      highs+=(data[i]-low)**2;
      all+=data[i]**2;
    }
  }
  return highs/Math.max(1e-8,all);
}
export function drumChart(buffer,grid,level){
  const chosen=new Map(chart(buffer.duration,grid,level).map(n=>[n.time,n]));
  const hits=grid.peaks.filter(p=>chosen.has(p.time)).map(p=>({...p,high:brightness(buffer,p.time)}));
  if(!hits.length)return [];
  const sorted=hits.map(p=>p.high).sort((a,b)=>a-b);
  const bright=Math.max(.012,sorted[Math.floor(sorted.length*.68)],median(sorted)*1.22);
  const bass=median(hits.map(p=>p.bassWeight));
  const result=[];
  for(const p of hits){
    const cymbal=p.high>=bright && p.bassWeight<.65;
    const kick=p.kick && p.bassWeight>=Math.min(.78,Math.max(.52,bass));
    const side=cymbal?2:kick?1:0;
    const prev=result.at(-1);
    if(prev && p.time-prev.time<(prev.side===side ? .255 : .19))continue;
    result.push({...chosen.get(p.time),side});
  }
  return result;
}
