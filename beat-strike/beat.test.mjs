import test from 'node:test';
import assert from 'node:assert/strict';
import { Round, chart, distance, estimateGrid, median } from './engine.js';
import { Controllers, Motion, hasIRReport } from './controllers.js';
import { JoyConLeft } from './joy-con-webhid.js';
import { ShortRumble } from './rumble.js';

function fixture(times,sampleRate=44100,duration=20){
  const length=sampleRate*duration, signal=new Float32Array(length);
  for(const time of times) {
    const start=Math.round(time*sampleRate);
    for(let i=0;i<.14*sampleRate && start+i<length;i++){
      const t=i/sampleRate;
      signal[start+i]+=.9*Math.sin(2*Math.PI*62*t)*Math.exp(-t*23);
    }
  }
  return {sampleRate,length,numberOfChannels:2,getChannelData:i=>i?signal:new Float32Array(length)};
}

for (const bpm of [75,90,120,145,175]) {
  test('tempo and absolute hit times at '+bpm+' BPM, bass in right channel',()=>{
    const times=[];
    for(let t=.113;t<19.9;t+=60/bpm)times.push(t);
    const analysis=estimateGrid(fixture(times));
    assert.ok(Math.abs(analysis.bpm-bpm)<1.5,analysis.bpm);
    assert.ok(analysis.peaks.filter(p=>p.kick).length>=times.length*.9);
    assert.ok(Math.abs(analysis.phase-.113)<.016);
    for(let level=0;level<3;level++){
      const notes=chart(20,analysis,level);
      const r=new Round(notes,level),last=[-1,-1];
      assert.ok(notes.length>10);
      for(const n of notes){
        assert.ok(n.time-last[n.side]>=.27);
        last[n.side]=n.time;
        assert.equal(distance(n.time,n.time,20,level),0);
        const t=times.find(t=>Math.abs(t-n.time)<.016);
        assert.ok(t);
        assert.equal(r.hit(n.side,t).label,'Perfetto');
      }
      r.expire(Infinity);
      assert.equal(r.accuracy,100);
      assert.equal(r.combo,notes.length);
    }
  });
}
test('tempo switch beyond 95 seconds, silent break and extra syncopated kick',()=>{
  const times=[];
  for(let t=.1;t<98;t+=.625)times.push(t);
  for(let t=102.1;t<120;t+=.4)times.push(t);
  times.push(106.3);
  const a=estimateGrid(fixture(times,16000,120));
  const notes=chart(120,a,2);
  assert.ok(a.range[0]<=97 && a.range[1]>=149);
  assert.ok(!notes.some(n=>n.time>98 && n.time<102));
  assert.ok(notes.some(n=>Math.abs(n.time-106.3)<.016));
  for (const n of notes)assert.ok(times.some(t=>Math.abs(t-n.time)<.016));
  for (const t of times.filter(t=>t>=102.1 && t<119.3))assert.ok(notes.some(n=>Math.abs(t-n.time)<.016));
});
test('accelerando follows attacks and movement stays continuous',()=>{
  const times=[];
  for(let t=.3;t<19;t+=.63-.017*t)times.push(t);
  const a=estimateGrid(fixture(times,48000));
  const notes=chart(20,a,1);
  assert.ok(notes.length>=times.length*.9);
  for(const n of notes)assert.ok(times.some(t=>Math.abs(n.time-t)<.016));
  assert.ok(distance(44,43.5,49,1)>distance(3,2.5,49,1));
  assert.ok(distance(3,2.5,49,2)>distance(3,2.5,49,0));
});
test('no made-up pattern in silence',()=>{
  const a=estimateGrid(fixture([]));
  assert.equal(a.bpm,null);
  assert.equal(a.uncertain,true);
  assert.deepEqual(chart(20,a,1),[]);
});
test('two notes on the same beat must be hit independently',()=>{
  const r=new Round([{time:2,side:0},{time:2,side:1}],1);
  assert.equal(r.hit(1,1.98).ok,true);
  assert.equal(r.hit(1,2.02).ok,false);
  assert.equal(r.hit(0,2.12).label,'Bene');
  assert.equal(r.score,165);
  assert.equal(r.extra,1);
  assert.equal(r.maxCombo,1);
});
test('expired notes are penalised only once and reset combo',()=>{
  const r=new Round([{time:2,side:0},{time:3,side:1}],0);
  assert.equal(r.hit(0,-.8),undefined);
  r.hit(0,2);
  r.expire(3.21);
  r.expire(3.24);
  assert.equal(r.misses,1);
  assert.equal(r.combo,0);
  assert.equal(r.extra,0);
  assert.equal(r.accuracy,50);
});
test('tempo and phase estimation on synthetic timestamps and silence',()=>{
  const sampleRate=48000, length=sampleRate*18, data=new Float32Array(length);
  const buffer={length,sampleRate,getChannelData:()=>data};
  assert.equal(estimateGrid(buffer).uncertain,true);
  for (let i=sampleRate*.1;i<length;i+=sampleRate*.5) data.fill(.9,i,i+240);
  const grid=estimateGrid(buffer);
  assert.ok(Math.abs(grid.bpm-120)<.25);
  assert.ok(Math.abs(grid.phase-.1)<.018);
  assert.equal(median([.08,.085,.075,.29,-.20]),.08);
});
test('a pulsing bass at 120 BPM keeps its tempo at 44.1 kHz and 48 kHz',()=>{
  for (const sampleRate of [44100,48000]) {
    const data=new Float32Array(sampleRate*18);
    for (let i=0;i<data.length;i++) {
      const t=i/sampleRate, beat=(t+.4)%.5;
      data[i]=Math.sin(2*Math.PI*53*t)*(.24+.5*Math.exp(-beat*16));
    }
    const grid=estimateGrid({sampleRate,length:data.length,getChannelData:()=>data});
    assert.equal(grid.bpm,120);
    assert.ok(Math.abs(grid.phase-.1)<.015);
  }
});
test('gravity-referenced strikes require stable calibration and braking, not lateral, lift or rebound',()=>{
  for(const axis of [[0,0,1],[0,-1,0],[.6,0,-.8]]){
    const m=new Motion();
    let t=0, hits=0;
    function samples(scale,count,spin=0){
      for(let i=0;i<count;i++){
        if(m.sample(axis.map(v=>v*scale),[0,0,spin],t,1.05))hits++;
        t+=5;
      }
    }
    samples(1,99);samples(2,1);
    assert.equal(m.ready,false);
    samples(1,100);
    assert.ok(m.ready);
    samples(1,3,420); samples(1,55);
    samples(2,6);samples(.1,10);samples(1,55);
    samples(0,1);samples(2,1);samples(1,50);
    assert.equal(hits,0);
    samples(.3,9,140);samples(1.9,5);
    samples(.15,5);samples(2,4);
    assert.equal(hits,1);
    samples(1,45);samples(.1,9);samples(2.1,3);
    assert.equal(hits,2);
    assert.equal(m.direction,'Giù');
  }
  const m=new Motion();
  for(let i=0;i<100;i++)m.sample([0,0,1],[0,0,0],5*i,1.05);
  for(let i=0;i<10;i++)assert.equal(m.sample([i<5?2:-2,0,1],[40,0,0],500+5*i,1.05),false);
});
test('IR descriptor check is diagnostic only',()=>{
  assert.equal(hasIRReport({collections:[{inputReports:[{reportId:48}]}]}),false);
  assert.equal(hasIRReport({collections:[{children:[{inputReports:[{reportId:49}]}]}]}),true);
});
class HidPad extends EventTarget {
  constructor(productId) {
    super();
    this.vendorId=0x057e;
    this.productId=productId;
    this.opened=false;
    this.out=[];
  }
  async open(){this.opened=true;}
  async close(){this.opened=false;}
  async sendReport(id,bytes) {this.out.push([id,...bytes]);}
  input({g=1,keys=0,system=0,reportId=0x30,len=48}={}) {
    const data=new DataView(new ArrayBuffer(59),5,len);
    data.setUint8(1,0x80);
    data.setUint8(this.productId===0x2006?4:2,keys);
    data.setUint8(3,system);
    if(len>=48) for(let j=0;j<3;j++) data.setInt16(16+12*j,Math.round(g*4096),true);
    this.dispatchEvent(Object.assign(new Event('inputreport'),{data,reportId,device:this}));
  }
}
function setup(t,request) {
  const events=[];
  const hid=Object.assign(new EventTarget(),{requestDevice:request});
  Object.defineProperty(navigator,'hid',{configurable:true,value:hid});
  globalThis.document={hidden:false,hasFocus:()=>true};
  const c=new Controllers({
    hit:side=>events.push('hit'+side), pause:lost=>events.push(lost?'lost':'pause'),
    change:()=>{},report:()=>{},error:()=>events.push('error')
  });
  t.after(async()=>{ await c.close(); delete navigator.hid; delete globalThis.document; });
  return {c,events,hid};
}
test('HID parsing on two devices, short frames, unplug and reconnect',async t=>{
  const devices=[new HidPad(0x2006),new HidPad(0x2007)];
  const {c,hid,events}=setup(t,async ({filters})=>{
    const f=filters[0];
    assert.equal(filters.length,1);
    assert.equal(f.vendorId,0x057e);
    return devices.filter(d=>d.productId===f.productId);
  });
  await c.connect(0);
  await c.connect(1);
  for(const d of devices){
    assert.ok(d.out.some(a=>a[10]===0x40 && a[11]===1));
    assert.ok(d.out.some(a=>a[10]===0x03 && a[11]===0x30));
    assert.ok(!d.out.some(a=>a[10]===0x48 && a[11]===1));
    d.input({g:3,len:14});d.input({reportId:0x21});
    for(let i=0;i<36;i++)d.input();
  }
  assert.ok(c.hands.every(h=>h.motion.ready));
  for(const d of devices){d.input({keys:192});d.input({keys:0});}
  assert.deepEqual(events,[]);
  for(const d of devices){d.input({g:.2});d.input({g:.2});}
  await new Promise(resolve=>setTimeout(resolve,16));
  for(const d of devices){d.input({g:2});d.input({g:2});}
  assert.deepEqual(events,['hit0','hit1']);
  devices[1].input({system:2});devices[1].input({system:2});
  assert.equal(events.filter(x=>x==='pause').length,1);
  hid.dispatchEvent(Object.assign(new Event('disconnect'),{device:devices[0]}));
  assert.equal(c.hands[0],null);
  assert.ok(c.hands[1]);
  assert.ok(events.includes('lost'));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(devices[0].opened,false);
  await c.connect(0);
  devices[0].input({keys:128});
  devices[0].input({keys:128});
  assert.equal(events.filter(x=>x==='hit0').length,1);
  await c.close();
  assert.ok(devices.every(d=>!d.opened));
});
test('cancelled chooser or wrong product never opens a device',async t=>{
  const other=new HidPad(0x2007);
  const {c,events,hid}=setup(t,async()=>[]);
  await c.connect(0);
  assert.deepEqual(events,[]);
  hid.requestDevice=async()=>[other];
  await c.connect(0);
  assert.equal(other.opened,false);
  assert.equal(c.pending,false);
  assert.deepEqual(events,['error']);
});
test('HID rumble packet is neutral by default and after a single short pulse',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const device=new HidPad(0x2006);
  const rumble=new ShortRumble(new JoyConLeft(device));
  const neutral=[16,0,0,1,64,64,0,1,64,64];
  rumble.pulse();
  assert.equal(device.out.length,0);
  await rumble.arm();
  rumble.pulse();
  assert.notDeepEqual(device.out.at(-1),neutral);
  t.mock.timers.tick(45);
  assert.deepEqual(device.out.at(-1),neutral);
  await rumble.disarm();
  assert.ok(device.out.some(a=>a[10]===0x48 && a[11]===0));
  assert.equal(device.out.filter(a=>a[0]===16 && a[2]!==undefined && a[3]!==1).length,1);
});

// Motions which used to show activity in both meters without any hit.
function rig(){
  const m=new Motion();
  let time=0,count=0;
  function feed(n,z=1,x=0,spin=0,threshold=1.05){
    for(let i=0;i<n;i++,time+=5){
      if(m.sample([x,0,z],[0,0,spin],time,threshold))count++;
    }
  }
  feed(100);
  return {m,feed,hits:()=>count};
}
for(const [kind,trace] of Object.entries({
  gentle:[[11,.72],[9,1.36]],
  diagonal:[[9,.46,.88],[7,1.66,.84]],
  'fast wrist':[[3,1,0,420],[10,.28,.1,410],[9,1.72,.1,260]],
  'preparatory lift':[[10,1.69],[10,1.09],[14,.32],[7,.96],[7,1.65]],
})){
  test('one hit after '+kind+' gesture, no rebound',()=>{
    const r=rig();
    for(const args of trace)r.feed(...args);
    assert.equal(r.hits(),1);
    r.feed(7,.35);r.feed(6,1.8);r.feed(55);
    assert.equal(r.hits(),1);
  });
}
test('consecutive strokes on a moving hand without a stationary interval',()=>{
  const r=rig();
  for(let i=0;i<6;i++){
    r.feed(9,.25);r.feed(7,1.8);r.feed(38,1,0,90);
  }
  assert.equal(r.hits(),6);
});
test('adapts to a changing grip and rejects rotation without translation',()=>{
  const m=new Motion();
  let hits=0,t=0;
  const feed=(angle,omega,scale)=>{
    if(m.sample([0,Math.sin(angle)*scale,Math.cos(angle)*scale],[omega,0,0],t,1.05))hits++;
    t+=5;
  };
  for(let i=0;i<100;i++)feed(0,0,1);
  for(let i=1;i<=60;i++)feed(i*Math.PI/120,300,1);
  assert.equal(hits,0);
  for(let i=0;i<20;i++)feed(Math.PI/2,0,i<10?.58:1.55);
  assert.equal(hits,1);
});
test('per-hand wrist learning ignores training, reverse swing and duplicate braking',()=>{
  for(const sign of [-1,1]){
    const {m,feed,hits}=rig();
    m.learn();feed(62);
    assert.match(m.status,/Ora colpisci/);
    feed(20,1,0,sign*250);feed(90);
    assert.match(m.status,/gesto appreso/);
    feed(20,1,0,-sign*250);feed(50);
    assert.equal(hits(),0);
    feed(15,1,0,sign*250);feed(5);
    assert.equal(hits(),1);
    feed(6,.4);feed(5,1.8);feed(50);
    assert.equal(hits(),1);
    m.reset();assert.equal(m.profile,null);
  }
});
test('short linear gestures can be taught without a wrist flick',()=>{
  const {m,feed,hits}=rig();
  const light=()=>{feed(11,.84);feed(10,1.16);feed(90);};
  light();assert.equal(hits(),0);
  m.learn();feed(65);light();
  assert.ok(m.profile);
  assert.equal(hits(),0);
  light();assert.equal(hits(),1);
});
test('training expires if left idle, invalid IMU data cannot count',()=>{
  const {m,feed,hits}=rig();
  m.learn();feed(1450);
  assert.equal(m.training,null);assert.equal(m.profile,null);
  feed(80,0);assert.match(m.status,/Nessun dato/);
  feed(105);assert.ok(m.ready);assert.equal(hits(),0);
});
test('both controllers accept bunched Bluetooth packets including a preparatory lift',async t=>{
  const devices=[new HidPad(0x2006),new HidPad(0x2007)];
  const {c,events}=setup(t,async({filters})=>devices.filter(d=>d.productId===filters[0].productId));
  await c.connect(0);await c.connect(1);
  for(const d of devices){
    for(let i=0;i<36;i++)d.input();
    for(const g of [1.65,1.36,1.1,.72,.68,.71,1.0,1.38,1.45,1.05,.6,1.9])d.input({g});
  }
  assert.deepEqual(events,['hit0','hit1']);
});
test('a wind-up does not cancel the learned axis or consume a hit, even at a quick reversal',()=>{
  for(const sign of [-1,1]){
    const {m,feed,hits}=rig();
    m.learn();feed(62);
    feed(25,1,0,-sign*240);
    feed(20,1,0,sign*300);
    feed(95);
    assert.ok(m.profile && m.profile.axis[2]*sign>.9);
    for(const pause of [0,5,20,60]){
      const before=hits();
      feed(7,1.72,0,-sign*295);
      feed(8,.63,0,-sign*295);
      feed(4,1.42,0,-sign*160);
      feed(pause);
      assert.equal(hits(),before);
      feed(13,1,0,sign*340);
      feed(4,1,0,sign*90);
      feed(40);
      assert.equal(hits(),before+1);
    }
  }
});
