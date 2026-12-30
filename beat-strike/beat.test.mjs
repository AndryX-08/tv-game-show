import test from 'node:test';
import assert from 'node:assert/strict';
import { Round, chart, distance, estimateGrid, median } from './engine.js';
import { Controllers, Motion } from './controllers.js';
import { JoyConLeft } from './joy-con-webhid.js';
import { ShortRumble } from './rumble.js';

for (const [level, count] of [54,94,115].entries()) {
  test('Neon Rush · full run at level '+level, () => {
    const notes=chart(49,120,0,level);
    const r=new Round(notes,level);
    assert.equal(notes.length,count);
    for(const n of notes) {
      assert.equal(distance(n.time,n.time,49,level),0);
      assert.equal(r.hit(n.side,n.time).label,'Perfetto');
    }
    r.expire(Infinity);
    assert.equal(r.accuracy,100);
    assert.equal(r.misses,0);
    assert.equal(r.combo,count);
    assert.equal(r.multiplier,4);
    assert.equal(r.score,[17100,33100,41500][level]);
  });
}
test('first beat, offsets, tempo and scroll acceleration',()=>{
  const notes=chart(49,120,.117,1);
  assert.equal(notes[0].time,2.117);
  assert.ok(distance(44,43.5,49,1)>distance(3,2.5,49,1));
  assert.ok(distance(3,2.5,49,2)>distance(3,2.5,49,0));
  for (const bpm of [50,79,120,150,175,223,230]) {
    const last=[-10,-10];
    for (const n of chart(50,bpm,.135,2)) {
      assert.ok(n.time-last[n.side]>=.235);
      last[n.side]=n.time;
      assert.ok(n.time<=49.52);
    }
  }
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
  const r=new Round(chart(49,120,0,0),0);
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
test('reject motion during calibration, tolerate tilt, suppress rebound, then re-arm',()=>{
  const m=new Motion();
  const sample=(t,g=[0,0,1],w=[0,0,0])=>m.sample(g,w,t,1.05);
  for(let i=0;i<99;i++) assert.equal(sample(i*5),false);
  assert.equal(sample(495,[0,0,3]),false);
  assert.equal(m.ready,false);
  for(let i=0;i<100;i++)sample(500+i*5);
  assert.ok(m.ready);
  for(let i=0;i<150;i++){
    const t=i*.008;
    assert.equal(sample(1000+i*5,[0,Math.sin(t),Math.cos(t)],[0,92,0]),false);
  }
  assert.equal(sample(1750,[0,3,1]),true);
  assert.equal(sample(1790,[0,-3,1]),false);
  for(let i=0;i<50;i++)sample(1800+i*5);
  assert.equal(sample(2050,[0,1.3,1.32],[0,0,270]),true);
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
  for(const d of devices){d.input({g:3});d.input({g:3});}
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
  assert.equal(events.filter(x=>x==='hit0').length,2);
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
