import test from 'node:test';
import assert from 'node:assert/strict';
import {duel,drumChart} from './drum-engine.js';
import {estimateGrid} from './beat-strike/engine.js';
import {analyseParts,partChart,makeMix,LiveMix} from './drum-mix.js';

const rate=44100;
function createBuffer(channels=1,length=6*rate,sampleRate=rate){
  const data=Array.from({length:channels},()=>new Float32Array(length));
  return {sampleRate,numberOfChannels:channels,length,duration:length/sampleRate,getChannelData:i=>data[i]};
}
function pulse(buffer,t,hz,amplitude=.45){
  const sr=buffer.sampleRate;
  for(let c=0;c<buffer.numberOfChannels;c++){
    const data=buffer.getChannelData(c);
    for(let i=0;i<sr*.085;i++)data[Math.round(sr*t)+i]+=
      Math.sin(2*Math.PI*hz*i/sr)*Math.exp(-i/(sr*.027))*amplitude*(c?-.8:1);
  }
}
function sustained(b){
  for(let c=0;c<b.numberOfChannels;c++){
    const row=b.getChannelData(c);
    for(let i=0;i<b.length;i++)row[i]=.055*Math.cos(2*Math.PI*1480*i/b.sampleRate);
  }
}
function rebuild({backing,slices},c){
  const data=backing.getChannelData(c).slice();
  for(const s of slices.values()){
    const src=s.buffer.getChannelData(Math.min(s.buffer.numberOfChannels-1,c));
    const offset=Math.round(s.start*backing.sampleRate);
    for(let i=0;i<src.length;i++)data[offset+i]+=src[i];
  }
  return data;
}
function maxError(a,b){
  let err=0;
  for(let i=0;i<a.length;i++)err=Math.max(err,Math.abs(a[i]-b[i]));
  return err;
}
for(const sr of [44100,48000])test('mixed stereo '+sr+' Hz: remove matching attacks while retaining sustained audio, then null-test',async()=>{
  const base=createBuffer(2,6*sr,sr);sustained(base);
  const buffer=createBuffer(2,6*sr,sr);sustained(buffer);
  for(let i=0;i<9;i++)pulse(buffer,1+i*.5,[80,660,8500][i%3]);
  const notes=drumChart(buffer,estimateGrid(buffer),2);
  assert.deepEqual(notes.map(n=>n.side),[1,0,2,1,0,2,1,0,2]);
  const mix=await makeMix({createBuffer},{buffer},notes);
  for(let c=0;c<2;c++){
    const a=buffer.getChannelData(c),bed=base.getChannelData(c),minus=mix.backing.getChannelData(c);
    assert.ok(maxError(a,rebuild(mix,c))<2e-7);
    for(const n of notes){
      let before=0,after=0;
      for(let j=Math.round(n.time*sr);j<(n.time+.07)*sr;j++){
        before+=(a[j]-bed[j])**2;after+=(minus[j]-bed[j])**2;
      }
      assert.ok(after<before*.08,'residual fraction '+after/before+' lane '+n.side);
    }
    assert.equal(maxError(a.slice(0,sr*.8),minus.slice(0,sr*.8)),0);
  }
});
function stems(){
  const files=[createBuffer(2),createBuffer(),createBuffer(2),createBuffer()];
  sustained(files[0]);
  for(let i=0;i<9;i++)pulse(files[1+i%3],1+i*.5,[680,80,9000][i%3]);
  return files;
}
test('alternating instruments share a 120 BPM pulse even though each plays once every 1.5 s',()=>{
  const song=analyseParts(stems());
  assert.equal(song.bpm,120);
  const notes=partChart(song,1);
  assert.equal(notes.length,9);
  for(const [i,n] of notes.entries()){
    assert.ok(Math.abs(n.time-(1+i*.5))<=.005);
    assert.equal(n.side,i%3);
    assert.equal(n.period,.5);
  }
});
test('real stem mode: correct track muted, other simultaneous lane and skipped hits preserved',async()=>{
  const files=stems();
  pulse(files[3],1,8000,.12);
  pulse(files[1],1.2,680);
  const song=analyseParts(files),notes=partChart(song,0);
  assert.equal(notes.length,9);
  assert.equal(notes[0].side,0);
  const mix=await makeMix({createBuffer},song,notes);
  for(let c=0;c<2;c++){
    const summed=files[0].getChannelData(c).slice();
    for(const part of files.slice(1)){
      const ch=part.getChannelData(c%part.numberOfChannels);
      for(let i=0;i<ch.length;i++)summed[i]+=ch[i];
    }
    const minus=mix.backing.getChannelData(c);
    assert.ok(maxError(summed,rebuild(mix,c))<2e-7);
    for(let i=rate;i<1.08*rate;i++){
      const expected=files[0].getChannelData(c)[i]+files[3].getChannelData(0)[i];
      assert.ok(Math.abs(minus[i]-expected)<2e-7);
    }
    const skipped=Math.floor(rate*1.2);
    assert.equal(maxError(minus.slice(skipped,skipped+3000),summed.slice(skipped,skipped+3000)),0);
  }
});
test('reject misaligned stems and cancel work without modifying original samples',async()=>{
  const files=stems();
  assert.throws(()=>analyseParts([...files.slice(0,3),createBuffer(1,7*rate)]),/sincronizzate/);
  const song=analyseParts(files),before=files[0].getChannelData(0).slice();
  const ctrl=new AbortController();
  const job=makeMix({createBuffer},song,partChart(song,1),ctrl.signal);
  ctrl.abort();
  await assert.rejects(job,{name:'AbortError'});
  assert.equal(maxError(before,files[0].getChannelData(0)),0);
});
function mockAudio(){
  const sources=[];
  return {createBuffer,currentTime:0,sources,destination:{},createGain(){return {gain:{},connect(){},disconnect(){}};},
    createBufferSource(){return {connect(){},disconnect(){},stop(){this.stopped=true;},
      start(when,offset){sources.push(Object.assign(this,{when,offset}));}};}};
}
test('duel: off-time and wrong lane stay silent, both scores count, one sound, no replay after pause',async()=>{
  const ctx=mockAudio(),song=analyseParts(stems()),notes=partChart(song,1);
  const mix=await makeMix(ctx,song,notes);
  const live=new LiveMix(ctx,mix),pair=duel(notes,1);
  const origin=live.play(-2.4);
  const strike=(player,lane,t)=>live.strike(lane,t,pair[player].hit(lane,t));
  assert.equal(ctx.sources.length,1);
  assert.equal(strike(0,2,notes[0].time),false);
  assert.equal(strike(1,0,notes[0].time+.23),false);
  assert.equal(ctx.sources.length,1);
  const n=notes[1];
  ctx.currentTime=origin+n.time-.08;
  assert.equal(strike(0,n.side,n.time-.08),true);
  assert.equal(strike(1,n.side,n.time),false);
  assert.ok(pair.every(r=>r.score>0));
  assert.equal(ctx.sources.length,2);
  assert.ok(Math.abs(ctx.sources[1].when-(origin+n.time-.014))<.0001);
  live.stop();assert.ok(ctx.sources.every(src=>src.stopped));
  ctx.currentTime+=7;
  live.play(n.time-.06);
  assert.equal(ctx.sources.length,4);
  assert.equal(ctx.sources[3].buffer,ctx.sources[1].buffer);
  assert.equal(ctx.sources[3].offset,0);
  const last=notes.at(-1),late=last.time+.09;
  ctx.currentTime=live.origin+late;
  assert.equal(strike(1,last.side,late),true);
  assert.equal(ctx.sources.at(-1).when,ctx.currentTime);
  assert.ok(ctx.sources.at(-1).offset<.014);
  live.stop();
  const retry=new LiveMix(ctx,mix);
  retry.play(-2);
  assert.equal(retry.strike(n.side,n.time,{ok:true,delta:0}),true);
});
