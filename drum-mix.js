// Drum Stage • live mix. No samples, model weights or network calls.
// Lane order is the same as the pads: snare, kick, cymbals.
import {estimateGrid,levels} from './beat-strike/engine.js';

const clamp=(x,lo,hi)=>Math.min(hi,Math.max(lo,x));
const frame=(t,rate)=>Math.round(t*rate);
const key=t=>Math.round(t*1e6);

// Tracks exported together share one time axis. Preserve the actual lane of
// each onset. Attacks not selected at this difficulty stay in the backing.
export function analyseParts([base,...parts]){
  if(parts.length!==3 || !base || parts.some(p=>!p || p.sampleRate!==base.sampleRate ||
      Math.abs(p.length-base.length)>.05*base.sampleRate))
    throw Error('Usa quattro tracce sincronizzate della stessa durata (tolleranza 50 ms).');
  // Measure the pulse across the whole kit. Each drum can play only a
  // fraction of the beats. Give the analyser separate channel views to
  // avoid phase cancellation and another full-length copy of the song.
  const channels=parts.flatMap(p=>Array.from({length:p.numberOfChannels},(_,c)=>p.getChannelData(c)));
  const kit=estimateGrid({
    sampleRate:base.sampleRate,length:Math.min(base.length,...parts.map(p=>p.length)),
    numberOfChannels:channels.length,getChannelData:i=>channels[i]
  });
  const grids=parts.map(estimateGrid);
  const hits=[];
  for(const [side,grid] of grids.entries()){
    if(!grid.peaks.length)throw Error('Nessun colpo riconoscibile nella traccia '+['rullante','cassa','piatti'][side]+'.');
    let k=0;
    grid.peaks.forEach((p,i)=>{
      while(kit.peaks[k+1]?.time<=p.time)k++;
      const pulse=kit.peaks[k];
      const period=pulse && Math.abs(pulse.time-p.time)<2 && pulse.period || p.period;
      hits.push({time:p.time,side,next:grid.peaks[i+1]?.time??base.duration,
        priority:p.strength*(p.beat?1.2:1)*(p.accent?1.1:1),period});
    });
  }
  const main=kit.bpm||grids[1].bpm||grids.find(g=>g.bpm)?.bpm;
  return {buffer:base,parts,hits,bpm:main};
}

export function partChart(song,level){
  const gap=[.46,.26,.19][level],out=[],last=[-1,-1,-1];
  // Prefer strong attacks and rotate ties so simultaneous kick + hats
  // don't force two buttons on the same Joy-Con.
  const sorted=song.hits.filter(h=>h.time>=.55 && h.time<song.buffer.duration-.62)
    .sort((a,b)=>a.time-b.time);
  for(let i=0;i<sorted.length;){
    const time=sorted[i].time;
    let best;
    const rank=h=>h.priority+(last[h.side]<time-1 ? .16 : 0);
    while(i<sorted.length && sorted[i].time<time+.055){
      const h=sorted[i++];
      if(h.time-last[h.side]<.255 || h.time-(out.at(-1)?.time??-1)<gap)continue;
      if(!best || rank(h)>rank(best))best=h;
    }
    if(!best)continue;
    last[best.side]=best.time;
    out.push({...best,window:Math.min(levels[level].window,Math.max(.09,(best.period||.5)*.4))});
  }
  return out;
}

// Radix-2 transform. The same sine window is used on analysis and synthesis.
// With a half-window hop the two squared windows sum to unity.
function transformPlan(n){
  const rev=new Uint16Array(n),cos=new Float64Array(n/2),sin=new Float64Array(n/2);
  const win=new Float32Array(n);
  for(let i=0;i<n;i++){
    rev[i]=(rev[i>>1]>>1)|((i&1)?n>>1:0);
    win[i]=Math.sin(Math.PI*(i+.5)/n);
    if(i<n/2){cos[i]=Math.cos(2*Math.PI*i/n);sin[i]=Math.sin(2*Math.PI*i/n);}
  }
  const re=new Float64Array(n),im=new Float64Array(n);
  function fft(inverse){
    for(let i=0;i<n;i++){
      const j=rev[i];
      if(j<=i)continue;
      let tmp=re[i];re[i]=re[j];re[j]=tmp;
      tmp=im[i];im[i]=im[j];im[j]=tmp;
    }
    for(let span=2;span<=n;span*=2){
      const half=span/2,stride=n/span;
      for(let base=0;base<n;base+=span){
        for(let i=base,k=0;i<base+half;i++,k+=stride){
          const j=i+half,c=cos[k],s=inverse?sin[k]:-sin[k];
          const r=c*re[j]-s*im[j],v=c*im[j]+s*re[j];
          re[j]=re[i]-r;im[j]=im[i]-v;re[i]+=r;im[i]+=v;
        }
      }
    }
  }
  return {win,re,im,fft};
}

// A single stereo mix is an estimate. Isolate *recorded* transient audio
// using local spectral change and lane masks, leaving sustained bins alone.
// Process only the neighbourhood of playable notes, not a full spectrogram.
function separator(rate){
  const n=2**clamp(Math.round(Math.log2(rate*.043)),9,13),hop=n>>1;
  const {win,re,im,fft}=transformPlan(n);
  const background=new Float64Array(hop+1);
  const weights=[0,1,2].map(lane=>Float32Array.from(background,(_,i)=>{
    const hz=i*rate/n;
    if(lane===1)return 1/(1+(hz/255)**6);
    if(lane===2)return 1/(1+(2400/Math.max(1,hz))**5);
    return 1/(1+(135/Math.max(1,hz))**6)/(1+(hz/7900)**4);
  }));
  function read(data,center){
    for(let i=0;i<n;i++)re[i]=(data[center-hop+i]||0)*win[i];
    im.fill(0);fft(false);
  }
  return (data,start,attack,lane,out)=>{
    background.fill(0);
    for(let j=1;j<=3;j++){
      read(data,attack-j*hop-frame(.019,rate));
      for(let k=0;k<=hop;k++)background[k]+=(re[k]**2+im[k]**2)/3;
    }
    const mask=weights[lane];
    for(let center=start;center<start+out.length+hop;center+=hop){
      read(data,center);
      const age=Math.max(0,(center-attack)/rate);
      const click=(lane===1 ? .54 : .22)*Math.exp(-age/.027);
      for(let k=0;k<=hop;k++){
        const power=re[k]**2+im[k]**2;
        const excess=clamp(1-1.08*background[k]/(power+1e-14),0,1);
        const gain=(mask[k]+(1-mask[k])*click)*excess;
        re[k]*=gain;im[k]*=gain;
        if(k>0 && k<hop){re[n-k]*=gain;im[n-k]*=gain;}
      }
      fft(true);
      const offset=center-hop-start;
      for(let i=Math.max(0,-offset);i<Math.min(n,out.length-offset);i++)
        out[offset+i]+=re[i]*win[i]/n;
    }
  };
}

const channel=(b,c)=>b.getChannelData(Math.min(c,b.numberOfChannels-1));
const yieldUI=()=>new Promise(resolve=>setTimeout(resolve,0));

export async function makeMix(ctx,song,notes,signal,progress=()=>{}){
  signal?.throwIfAborted();
  const {buffer,parts}=song,rate=buffer.sampleRate;
  const channels=Math.max(buffer.numberOfChannels,...(parts||[]).map(b=>b.numberOfChannels));
  const backing=ctx.createBuffer(channels,buffer.length,rate);
  const slices=new Map(),separate=parts?null:separator(rate);
  let stamp=performance.now();
  function check(){signal?.throwIfAborted();}
  check();
  // The backing and every gated slice come from the same decoded samples.
  // Summing them at the original times reconstructs the mix, sample for sample.
  for(let c=0;c<channels;c++){
    const dst=channel(backing,c);
    dst.set(channel(buffer,c));
    for(const part of parts||[]){
      const src=channel(part,c);
      const length=Math.min(dst.length,src.length);
      for(let i=0;i<length;i++)dst[i]+=src[i];
      await yieldUI();check();
    }
  }
  for(const [index,note] of notes.entries()){
    const lane=note.side,attack=frame(note.time,rate);
    const start=Math.max(0,attack-frame(.014,rate));
    const data=parts?parts[lane]:buffer;
    // Keep full tails on discrete stems up to the next attack in this lane.
    // On a mixed track stop before the next transient, even on easier levels.
    const endTime=parts?note.next:Math.min(note.time+[.18,.215,.30][lane],note.next??Infinity,
      notes[index+1]?.time??Infinity);
    let end=Math.min(data.length,backing.length,frame(endTime,rate)-frame(.014,rate));
    // A sparse isolated track can have minutes of silence following one
    // strike. Avoid making a copy of that entire silent interval.
    if(parts && end-attack>rate*.5){
      let tail=attack;
      for(let c=0;c<data.numberOfChannels;c++){
        const samples=channel(data,c);
        let j=end-1;
        while(j>tail && Math.abs(samples[j])<.00003)j--;
        tail=Math.max(tail,j);
      }
      end=Math.min(end,tail+frame(.012,rate));
    }
    if(end<=attack)throw Error('Attacchi troppo vicini per separare i colpi.');
    const clip=ctx.createBuffer(data.numberOfChannels,end-start,rate);
    const fadeIn=frame(.004,rate),fadeOut=Math.min(frame(parts ? .006 : .035,rate),(end-attack)>>1);
    for(let c=0;c<data.numberOfChannels;c++){
      const out=channel(clip,c),src=channel(data,c);
      if(parts)out.set(src.subarray(start,end));
      else separate(src,start,attack,lane,out);
      for(let j=0;j<fadeIn;j++)out[j]*=j/fadeIn;
      for(let j=0;j<fadeOut;j++)out[out.length-1-j]*=j/fadeOut;
    }
    for(let c=0;c<channels;c++){
      const dst=channel(backing,c),out=channel(clip,c);
      for(let j=0;j<out.length;j++)dst[start+j]-=out[j];
    }
    slices.set(key(note.time),{buffer:clip,start:start/rate,lane,time:note.time});
    if(performance.now()-stamp>14){
      progress((index+1)/notes.length);
      await yieldUI();check();stamp=performance.now();
    }
  }
  check();progress(1);
  return {backing,slices};
}

// One shared drum kit for the TV. Both players are judged separately.
// The first valid strike plays the slice exactly once, never a synth overlay.
export class LiveMix {
  constructor(ctx,mix){
    this.ctx=ctx;this.mix=mix;
    this.nodes=new Set();this.played=new Map();
  }
  schedule(buffer,time,offset=0){
    if(offset>=buffer.duration)return;
    const src=this.ctx.createBufferSource();
    src.buffer=buffer;src.connect(this.bus);this.nodes.add(src);
    src.onended=()=>{src.disconnect();this.nodes.delete(src);};
    src.start(time,offset);
  }
  play(from){
    this.stop();
    this.bus=this.ctx.createGain();
    this.bus.gain.value=.56;this.bus.connect(this.ctx.destination);
    this.origin=this.ctx.currentTime+.055-from;
    this.schedule(this.mix.backing,this.origin+Math.max(0,from),Math.max(0,from));
    // Restore the remaining tails and any accepted early hits after pause.
    for(const {buffer,start} of this.played.values()){
      if(start+buffer.duration>from)
        this.schedule(buffer,this.origin+Math.max(start,from),Math.max(0,from-start));
    }
    return this.origin;
  }
  strike(lane,judged,hit){
    if(!hit?.ok || !this.bus)return false;
    const id=key(judged-hit.delta),slice=this.mix.slices.get(id);
    if(!slice || slice.lane!==lane || this.played.has(id))return false;
    // Schedule early hits on the beat. For accepted late hits keep the
    // transient instead of seeking past the attack or rewinding the song.
    const when=Math.max(this.ctx.currentTime,this.origin+slice.start);
    const offset=Math.min(Math.max(0,when-this.origin-slice.start),
      Math.max(0,slice.time-slice.start-.006));
    this.schedule(slice.buffer,when,offset);
    this.played.set(id,{buffer:slice.buffer,start:when-this.origin-offset});
    return true;
  }
  stop(){
    for(const src of this.nodes){src.onended=null;src.stop();src.disconnect();}
    this.nodes.clear();this.bus?.disconnect();this.bus=null;
  }
}
