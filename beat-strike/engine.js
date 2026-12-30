export const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
export const levels = [
  { name: 'Facile', window: .195, lead: 2.45 },
  { name: 'Normale', window: .155, lead: 1.9 },
  { name: 'Esperto', window: .120, lead: 1.42 },
];

// Integrate speed so a tempo change never makes a visible block jump.
export function distance(time, now, duration, level) {
  const x = t => t + .18*Math.max(0, t-duration/3) + .20*Math.max(0, t-2*duration/3);
  return (x(time) - x(now)) / levels[level].lead;
}

export class Round {
  constructor(notes, level) {
    this.notes = notes;
    this.level = level;
    this.window = levels[level].window;
    this.perfect = this.good = this.misses = this.extra = 0;
    this.score = this.combo = this.maxCombo = this.cursor = 0;
  }
  get multiplier() { return Math.min(4, 1 + Math.floor(this.combo / 8)); }
  get accuracy() {
    return Math.round(100*(this.perfect + .65*this.good) /
      Math.max(1, this.perfect + this.good + this.misses + this.extra));
  }
  expire(now, onMiss) {
    while (this.cursor < this.notes.length) {
      const n = this.notes[this.cursor];
      if (!n.done && now <= n.time + (n.window ?? this.window)) break;
      if (!n.done) {
        this.misses++;
        this.combo = 0;
        n.done = true;
        onMiss?.(n.side);
      }
      this.cursor++;
    }
  }
  hit(side, now, onMiss) {
    this.expire(now, onMiss);
    let note;
    for (let i = this.cursor; i < this.notes.length; i++) {
      const n = this.notes[i];
      if (n.time > now + this.window) break;
      if (!n.done && n.side === side && Math.abs(n.time-now) <= (n.window ?? this.window) &&
          (!note || Math.abs(n.time-now) < Math.abs(note.time-now))) note = n;
    }
    if (!note) {
      if (now < this.notes[0].time - this.window || now > this.notes.at(-1).time + this.window) return;
      this.extra++;
      this.combo = 0;
      return { label: 'Fuori tempo', ok: false };
    }
    note.done = true;
    const delta = now-note.time;
    const exact = Math.abs(delta) <= (note.window ?? this.window) * .48;
    if (exact) this.perfect++; else this.good++;
    this.combo++;
    this.maxCombo = Math.max(this.combo, this.maxCombo);
    this.score += this.multiplier * (exact ? 100 : 65);
    return { label: exact ? 'Perfetto' : 'Bene', ok: true, delta };
  }
}

export function median(list) {
  const a = [...list].sort((a,b) => a-b);
  return (a[Math.floor(a.length/2)] + a[Math.floor((a.length-1)/2)])/2;
}

// Energy is summed across channels (a mono mix can cancel an out-of-phase bass).
// A frame boundary is always rounded from absolute sample time, never accumulated.
const fps = 200;
function attacks(buffer) {
  const step=buffer.sampleRate/fps, size=Math.floor(buffer.length/step);
  const low=new Float32Array(size), full=new Float32Array(size);
  const alpha=1-Math.exp(-2*Math.PI*165/buffer.sampleRate);
  const channels=buffer.numberOfChannels||1;
  for(let ch=0;ch<channels;ch++){
    const data=buffer.getChannelData(ch);
    let a=0,b=0;
    for(let i=0;i<size;i++){
      const end=Math.round((i+1)*step);
      let lo=0,all=0;
      for(let j=Math.round(i*step);j<end;j++){
        const x=data[j];
        a+=alpha*(x-a);
        b+=alpha*(a-b);
        lo+=b*b;
        all+=x*x;
      }
      low[i]+=lo/(step*channels);
      full[i]+=all/(step*channels);
    }
  }
  const flux=new Float32Array(size), bass=new Float32Array(size);
  const rms=(arr,i)=>Math.sqrt(((arr[i]||0)+(arr[i+1]||0)+(arr[i+2]||0)+(arr[i+3]||0))/4);
  // Compare adjacent 20 ms windows. Suppress steady tones and bass cycles.
  for(let i=0;i<size-3;i++){
    const l=rms(low,i), f=rms(full,i);
    const dl=Math.max(0,l-1.10*rms(low,i-4));
    const df=Math.max(0,f-1.10*rms(full,i-4));
    bass[i]=dl;
    flux[i]=dl*1.6+df;
  }
  const peaks=[];
  for(let i=0;i<size;i++){
    const v=flux[i];
    if(v<.002 || v<flux[i-1] || v<=flux[i+1])continue;
    let max=0, sum=0;
    const left=Math.max(0,i-150),right=Math.min(size,i+151);
    for(let k=left;k<right;k++){
      max=Math.max(max,flux[k]);
      sum+=flux[k];
    }
    const avg=sum/(right-left);
    if(v<Math.max(.115*max,2.1*avg))continue;
    const prev=peaks.at(-1);
    if(prev && i-prev.i<19){
      if(prev.raw>=v)continue;
      peaks.pop();
    }
    // Locate the leading edge for short clicks whose 20 ms maximum is flat.
    let edge=i;
    while(edge<i+3 && full[edge]<.04*rms(full,i)**2)edge++;
    const strength=v/max;
    const bassWeight=Math.min(1,2.6*bass[i]/v);
    const kick=bassWeight>.52 && rms(low,i)>.36*rms(full,i) && bass[i]>.36*rms(low,i);
    peaks.push({i, time:edge/fps,raw:v,strength,bassWeight,kick});
  }
  return peaks;
}

// Estimate a local pulse every second from weighted inter-onset intervals.
// The pulse guides selection. Note timestamps remain actual transients, even
// in a fill or a change of tempo. There are no synthetic notes in silence.
function localTempo(peaks,center,previous) {
  const votes=new Float64Array(244);
  for(let i=0;i<peaks.length;i++){
    const x=peaks[i];
    for(let j=i+1;j<peaks.length;j++){
      const y=peaks[j], delta=y.i-x.i;
      if(delta>400)break;
      const weight=Math.sqrt(x.strength*y.strength)*(1+x.bassWeight*y.bassWeight)/
        (1+Math.abs((x.time+y.time)*.5-center));
      for(let div=1;div<=4;div++){
        const period=delta/div;
        if(period<52 || period>240)continue;
        const radius=Math.max(3,period*.045);
        for(let t=Math.max(52,Math.ceil(period-radius));t<=Math.min(240,period+radius);t++)
          votes[t]+=weight*(1-Math.abs(t-period)/radius)/div;
      }
    }
  }
  let best=0,lag=previous;
  for(let i=52;i<=240;i++){
    const prior=(i>=65&&i<=171?1:.86)*(previous && Math.abs(i-previous)<5 ? 1.08:1);
    if(votes[i]*prior>best){best=votes[i]*prior;lag=i;}
  }
  return {lag,confidence:best};
}

export function estimateGrid(buffer) {
  const peaks=attacks(buffer);
  const beats=[],tempos=[];
  let lo=0,hi=0,next=0,lag=0;
  for(let sec=0;sec<buffer.length/buffer.sampleRate;sec++){
    const center=sec+.5;
    while(lo<peaks.length && peaks[lo].time<center-3)lo++;
    while(hi<peaks.length && peaks[hi].time<center+3)hi++;
    const nearby=peaks.slice(lo,hi);
    const tempo=localTempo(nearby,center,lag);
    lag=tempo.lag;
    if(tempo.confidence>.8 && lag)tempos.push(60*fps/lag);
    // Pick the strongest repeating phase for this neighbourhood.
    const support=x=>nearby.reduce((sum,y)=>{
      const gap=Math.abs(y.i-x.i)/lag;
      return sum+Math.max(0,1-Math.abs(gap-Math.round(gap))/.14)*y.strength*(1+y.bassWeight);
    },0);
    let anchor, best=0;
    if(lag)for(const p of nearby){
      const score=support(p);
      if(score>best){anchor=p;best=score;}
    }
    const typical=nearby.length ? median(nearby.map(p=>p.raw)) : 0;
    while(next<peaks.length && peaks[next].time<sec+1){
      const p=peaks[next++];
      p.period=lag/fps;
      p.accent=p.raw>1.3*typical;
      const d=anchor ? (p.i-anchor.i)/lag:0;
      p.beat=!!anchor && Math.abs(d-Math.round(d))<.14;
      p.priority=p.strength*(1+.75*p.bassWeight+.38*Number(p.kick)+.5*Number(p.beat));
      if(p.beat)beats.push(p.time);
    }
  }
  const bpm=tempos.length ? Math.round(median(tempos)*10)/10 : null;
  const sorted=tempos.sort((a,b)=>a-b);
  const range=[.1,.9].map(q=>Math.round(sorted[Math.floor(sorted.length*q)]||0));
  return {bpm,range,beats,peaks,phase:beats[0]??0,uncertain:!bpm || beats.length<5 || beats.length<peaks.length*.18};
}

export function chart(duration, analysis, level) {
  const candidates=analysis.peaks.filter(p=>p.time>=.55 && p.time<=duration-.62 &&
    (p.beat || p.kick || p.bassWeight>.45 || level===2) && p.priority>=[.68,.37,.18][level]);
  // Non-max suppression chooses the more salient hit when accents compete.
  const occupied=new Uint8Array(Math.ceil(duration*fps)+1);
  const chosen=[];
  for(const p of candidates.sort((a,b)=>Math.floor(b.priority*4)-Math.floor(a.priority*4))){
    const index=Math.round(p.time*fps);
    if(occupied[index])continue;
    const gap=Math.ceil(fps*Math.max([.46,.26,.16][level],p.period*[1.14,.61,.32][level]));
    occupied.fill(1,Math.max(0,index-gap+1),index+gap);
    chosen.push(p);
  }
  const notes=[],last=[-1,-1];
  chosen.sort((a,b)=>a.time-b.time);
  for(const [index,p] of chosen.entries()){
    const time=p.time;
    // Alternate on similar accents. Assign strong low-frequency attacks to
    // the left and higher attacks to the right when the timbre changes.
    const prev=notes.at(-1);
    let side=Number(p.bassWeight<.5);
    if(prev && (prev.bass===(p.bassWeight>=.5) || time-last[side]<.27))side=1-prev.side;
    if(time-last[side]<.27)side=1-side;
    const add=hand=>{
      if(time-last[hand]<.27)return;
      last[hand]=time;
      notes.push({time,side:hand,done:false,bass:p.bassWeight>=.5,
        window:Math.min(levels[level].window,Math.max(.09,(p.period||.5)*.4))});
    };
    add(side);
    if(level===2 && p.beat && p.kick && p.accent && p.priority>2.1 &&
       time-(prev?.time??-1)>.38 && (chosen[index+1]?.time??Infinity)-time>.30)add(1-side);
  }
  return notes;
}
