import test from 'node:test';
import assert from 'node:assert/strict';
import { Frames, estimatePulse, packet, crc, capturePulse, frameStats, chooseRegion, regionSample, exposureOrder } from './drum-pulse.js';
function fragment(n,value=100){
  const b=new Uint8Array(361);b[48]=3;b[51]=n;b.fill(value,58,358);
  return new DataView(b.buffer);
}
test('real IR frames require four unique consecutive fragments, not button reports',()=>{
  const f=new Frames();
  assert.equal(f.add(0x30,fragment(0),0),null);
  for(const n of [0,1,1,3])assert.equal(f.add(0x31,fragment(n),1).sample,undefined);
  for(const n of [0,1,2])assert.equal(f.add(0x31,fragment(n),2).sample,undefined);
  const {blocks,...sample}=f.add(0x31,fragment(3),2).sample;
  assert.deepEqual(sample,{t:2,value:100,dark:0,bright:0});
  assert.equal(blocks.length,12);
  assert.equal(f.add(0x31,fragment(3),2).sample,undefined);
  assert.equal(f.add(0x31,new DataView(new ArrayBuffer(55)),2),null);
});
test('output packet uses neutral rumble, IR checksum and fragment offset',()=>{
  const b=packet(1,17,[0x21,0x21,0,5]);
  assert.equal(b.length,48);assert.equal(b[0],1);assert.equal(b[12],5);
  assert.equal(b[47],crc(b.slice(11,47)));
  const a=packet(0x11,2,[3,0,0,0,3]);
  assert.equal(a[13],3);assert.equal(a[46],crc(a.slice(10,46)));assert.equal(a[47],255);
});
function signal(bpm){
  return Array.from({length:280},(_,i)=>{
    const t=i/12+.003*Math.sin(i);
    return {t,value:105+.9*Math.sin(2*Math.PI*bpm*t/60)+.2*Math.sin(t*.4)+.04*Math.sin(i*2.7),dark:0,bright:0};
  });
}
for(const bpm of [55,76,118,155])test('periodic test signal '+bpm,()=>{
  const r=estimatePulse(signal(bpm));
  assert.equal(r.ok,true,JSON.stringify(r));assert.ok(Math.abs(r.bpm-bpm)<=2);
});
test('no BPM from flat, clipping, missing, motion or inconsistent signals',()=>{
  const s=signal(80);
  const variants=[
    s.map(x=>({...x,value:100})),
    s.map(x=>({...x,value:255,bright:1})),
    s.filter((_,i)=>i%3===0),
    s.filter((_,i)=>i<100||i>110),
    s.map((x,i)=>({...x,value:x.value+(i>140?25:0)})),
    s.map((x,i)=>({...x,value:100+.8*Math.sin(2*Math.PI*(i<140?1:2.2)*x.t)})),
    s.map((x,i)=>({...x,value:100+.6*Math.sin(i*i*924.6)}))
  ];
  for(const v of variants)assert.equal(estimatePulse(v).ok,false);
});
test('cancelled session performs no hardware access',async()=>{
  const abort=new AbortController();abort.abort();
  let called=false;
  await assert.rejects(capturePulse({vendorId:0x057e,productId:0x2007,open(){called=true;}},abort.signal));
  assert.equal(called,false);
});
test('IR failure restores standard mode and closes device',async()=>{
  const abort=new AbortController(),writes=[];
  const dev={vendorId:0x057e,productId:0x2007,opened:false,
    async open(){this.opened=true;},
    addEventListener(){},removeEventListener(){},
    async sendReport(id,b){writes.push([id,b[9],b[10]]);abort.abort();},
    async close(){this.opened=false;}
  };
  await assert.rejects(capturePulse(dev,abort.signal));
  assert.equal(dev.opened,false);
  assert.deepEqual(writes.slice(-3),[[1,0x22,0],[1,3,0x30],[1,0x48,0]]);
});

test('calibration ignores clipped background and freezes usable blocks',()=>{
  const pixels=new Uint8Array(1200);
  // Two real usable zones with a predominantly black background.
  for(let y=10;y<20;y++)for(let x=10;x<30;x++)pixels[y*30+x]=100;
  const frames=Array.from({length:16},(_,i)=>frameStats(pixels,i/12));
  assert.ok(frames[0].dark>.65);
  const region=chooseRegion(frames);
  assert.deepEqual([...region].sort((a,b)=>a-b),[4,5]);
  assert.deepEqual(regionSample(frames[0],region),{t:0,value:100,dark:0,bright:0});
  assert.deepEqual(chooseRegion(Array.from({length:16},(_,i)=>frameStats(new Uint8Array(1200).fill(255),i/12))),[]);
  assert.deepEqual(chooseRegion(Array.from({length:16},(_,i)=>frameStats(new Uint8Array(1200),i/12))),[]);
});
test('exposure adapts in the right direction without exceeding safe range or repeating settings',()=>{
  const dark=[frameStats(new Uint8Array(1200),0)];
  const bright=[frameStats(new Uint8Array(1200).fill(255),0)];
  assert.equal(exposureOrder(dark,300,new Set([300]))[0],450);
  assert.equal(exposureOrder(bright,300,new Set([300]))[0],150);
  const tried=new Set([300,150,80,35,450]);
  assert.deepEqual(exposureOrder(bright,300,tried),[600]);
  assert.equal(exposureOrder(bright,300,new Set([...tried,600])).length,0);
});
test('selected region remains usable when dark background would reject whole image',()=>{
  const arr=signal(82).map(s=>{
    const pix=new Uint8Array(1200);
    // Fractional intensity recovered by averaging real 8-bit pixels.
    for(let y=10;y<20;y++)for(let x=10;x<30;x++){
      const n=(y-10)*20+x-10;
      pix[y*30+x]=Math.floor(s.value)+(n%100<Math.round(s.value%1*100)?1:0);
    }
    return frameStats(pix,s.t);
  });
  const region=chooseRegion(arr.slice(0,20));
  assert.deepEqual([...region].sort((a,b)=>a-b),[4,5]);
  assert.equal(estimatePulse(arr).ok,false);
  const r=estimatePulse(arr.map(s=>regionSample(s,region)));
  assert.equal(r.ok,true,JSON.stringify(r));
  assert.ok(Math.abs(r.bpm-82)<=2);
});
