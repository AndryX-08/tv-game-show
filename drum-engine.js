import { Motion, Controllers } from './beat-strike/controllers.js?motion=3';
import { chart, median } from './beat-strike/engine.js';

const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
const norm=a=>Math.hypot(...a);
const unit=(a,min=.0001)=>a.map(v=>v/Math.max(min,norm(a)));
const sum=(a,b)=>a.map((v,i)=>v+b[i]);
const zero=()=>[0,0,0];

// Short, signed impulses in the controller frame are repeatable with the
// same grip. Never integrate position between hits. Horizontal acceleration,
// rotation and tilt distinguish strokes that have the same vertical braking.
export class DrumMotion extends Motion {
  reset(){
    super.reset();
    this.templates=[];
    this.examples=[];
    this.capture=null;
    this.previousSet=null;
    this.repeats=1;
    this.rejected=0;
    this.lane=null;
    this.clearTrace();
  }
  clearTrace(){this.trace=[];this.peak=0;this.quiet=0;}
  get trained(){return !this.capture && this.templates.length===3;}
  get target(){return Math.floor(this.examples.length/this.repeats);}
  cancel(){
    if(!this.capture)return;
    this.capture=null;
    this.install(this.previousSet||[]);
    this.previousSet=null;
    this.clearTrace();
  }
  install(examples){
    this.examples=examples;
    // Learn the light end of the player's range, with a noise floor still
    // enforced by Motion. Limit adaptation to completed profiles.
    const vertical=examples.filter(e=>e.down>.1 && e.up>.09);
    this.profile=examples.length===15 && vertical.length>=5 ? {
      down:Math.min(.20,Math.max(.105,median(vertical.map(e=>e.down))*.37)),
      up:Math.min(.22,Math.max(.095,median(vertical.map(e=>e.up))*.34))
    }:null;
    this.templates=[0,1,2].map(i=>examples.filter(e=>e.lane===i)).filter(group=>group.length);
  }
  begin(repeats=1){
    this.cancel();
    this.previousSet=this.examples;
    this.repeats=repeats;
    this.install([]);
    this.capture='still';
    this.clearTrace();
    this.clearStroke();
    this.hint='';
  }
  describe(){
    const recent=this.trace.slice(-28);
    // Take the approach, stopping just before the braking impulse. For a
    // wrist flick, isolate the last swing so the preparatory lift cancels out.
    let peak=recent.at(-1), turn=zero(), push=zero(), count=0;
    for(const f of recent)if(f.speed>peak.speed)peak=f;
    for(const f of recent.slice().reverse()){
      if(f.v<-.075){push=sum(push,f.linear);count++;}
      else if(count>=3)break;
    }
    const last=recent.findLast(f=>f.speed>Math.max(45,peak.speed*.35));
    if(last)for(const f of recent.slice().reverse()){
      if(dot(f.w,last.w)<0)break;
      turn=sum(turn,f.w);
    }
    const dir=unit(push,Math.max(.35,count*.18));
    const axis=unit(turn,1000);
    const tilt=unit(recent.at(-1).gravity);
    // Align the traces at the brake. Compare 4 windows of 30 ms, scaling
    // acceleration and rotation independently so strength can vary.
    const bins=[];
    for(let b=0;b<4;b++){
      const frames=recent.slice(Math.max(0,recent.length-24+6*b),Math.max(0,recent.length-18+6*b));
      for(const field of ['linear','w']){
        const mean=frames.reduce((a,f)=>sum(a,f[field]),zero());
        bins.push(...mean.map(x=>x/Math.max(1,frames.length)));
      }
    }
    const scale=[.25,85];
    bins.forEach((v,i)=>{const j=Math.floor(i/3)%2;scale[j]=Math.max(scale[j],Math.abs(v));});
    const path=bins.map((x,i)=>x/scale[Math.floor(i/3)%2]);
    const down=Math.max(0,...recent.map(f=>-f.v));
    const up=Math.max(0,...recent.slice(-4).map(f=>f.v));
    return {dir,axis,tilt,path,down,up,rate:peak.speed,angle:norm(turn)*.005};
  }
  sample(a,omega,ms,threshold){
    const wasReady=this.ready, gap=ms-this.prev>110;
    const impact=super.sample(a,omega,ms,threshold);
    if(!wasReady || !this.ready)return false;
    if(gap)this.clearTrace();
    const w=omega.map((v,i)=>v-this.bias[i]);
    const linear=a.map((v,i)=>v-this.base[i]);
    const v=dot(linear,this.base)/this.gravity;
    const still=this.g<.13 && this.spin<38;
    this.quiet=still?this.quiet+1:0;
    if(this.capture==='still'){
      if(this.quiet>=54 && ms-this.last>620){this.capture='go';this.promptAt=ms;this.clearTrace();this.clearStroke();}
      return false;
    }
    this.waitingLong=this.capture==='go' && ms-this.promptAt>4800;
    if(!impact && ms-this.last<165){this.clearTrace();return false;}
    this.trace.push({linear,w,v,speed:this.spin,gravity:this.base});
    if(this.trace.length>32)this.trace.shift();
    this.peak=Math.max(this.peak,this.spin);
    const minimumRate=Math.min(170,Math.max(76,110*threshold));
    const slow=this.peak>minimumRate && this.spin<this.peak*.50;
    if(!impact && !slow)return false;
    const gesture=this.describe();
    this.peak=0;
    if(!impact && (gesture.angle<7 || gesture.rate<minimumRate))return false;
    // During a wrist wind-up the first impulse points up. Its braking can
    // resemble a downstroke. Wait for the reversal instead of firing early.
    if(!impact){
      const start=this.trace.find(f=>f.speed>minimumRate*.6);
      if(start && start.v>.16 && dot(start.w,gesture.axis)>0)return false;
    }
    if(this.capture==='go'){
      const lane=this.target;
      const own=this.templates[lane]||[];
      const others=this.templates.slice(0,lane);
      const near=others.some(group=>scoreGroup(gesture,group).d<.075);
      if(near || (own.length>=2 && scoreGroup(gesture,own).d>1.3)){
        this.hint=near?'Troppo simile. Allarga il gesto.':'Gesto diverso. Ripeti il colpo.';
      }else{
        this.install([...this.examples,{...gesture,lane}]);
        this.hint='';
      }
      this.capture=this.examples.length===3*this.repeats?null:'still';
      if(!this.capture){this.previousSet=null;this.rejected=0;this.onLearn?.(this.examples);}
      this.lock(ms); this.clearTrace();
      return false;
    }
    if(!this.trained)return false;
    const matches=this.templates.map((group,lane)=>({lane,...scoreGroup(gesture,group)})).sort((a,b)=>a.d-b.d);
    const best=matches[0];
    const ambiguous=best.d>.045 && matches[1].d<best.d*1.16;
    if(ambiguous || best.d>1.15 || (!impact && (dot(gesture.axis,best.t.axis)<.48 ||
       gesture.angle<best.t.angle*.32 || gesture.rate<best.t.rate*.32))){
      if(impact)this.rejected++;
      return false;
    }
    this.lane=best.lane;
    this.lock(ms);this.clearTrace();
    return true;
  }
}
function scoreGroup(gesture,group){
  const ranked=group.map(t=>({t,d:difference(gesture,t)})).sort((a,b)=>a.d-b.d);
  // A single mislabeled hit must not win against three consistent examples.
  const neighbors=ranked.slice(0,3);
  return {t:ranked[0].t,d:neighbors.reduce((s,n)=>s+n.d,0)/neighbors.length};
}
function difference(a,b){
  const squared=(u,v)=>u.reduce((s,x,i)=>s+(x-v[i])**2,0);
  return .90*squared(a.dir,b.dir)+.72*squared(a.axis,b.axis)+1.4*squared(a.tilt,b.tilt)+.045*squared(a.path,b.path);
}
export class DrumControllers extends Controllers {
  packet(hand,packet){
    if(!(hand.motion instanceof DrumMotion)){
      hand.motion=new DrumMotion();
      this.configure?.(hand);
    }
    super.packet(hand,packet);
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
