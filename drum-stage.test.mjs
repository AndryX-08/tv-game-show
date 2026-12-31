import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {DrumMotion,drumChart,DrumControllers} from './drum-engine.js';
import {estimateGrid,Round} from './beat-strike/engine.js';

function setup(m=new DrumMotion()){
  let ms=0;
  const hits=[];
  const step=(n,x=0,z=1,spin=0)=>{
    while(n-->0)if(m.sample([x,0,z],[0,0,spin],ms+=5,.9))hits.push(m.lane);
  };
  step(120);
  const strike=(x,spin=0)=>{step(12,x,.58,spin);step(6,-x,1.52);};
  const teach=(f)=>{
    m.begin();
    for(const i of [-1,0,1]){
      step(185);
      assert.equal(m.capture,'go');
      f(i);
    }
    assert.ok(m.trained);
    assert.deepEqual(hits,[]);
  };
  return {m,step,hits,strike,teach};
}
test('three directions work on both grips, including a lift and a rebound',()=>{
  for(const sign of [-1,1]){
    const {step,strike,teach,hits}=setup();
    teach(x=>strike(sign*x*.55));
    for(const x of [1,-1,0,1,0,-1]){
      step(42);
      step(9,0,1.36);
      step(5,0,.81);
      strike(sign*x*.41);
      step(4,0,.50);step(4,0,1.62);
    }
    assert.deepEqual(hits,[2,0,1,2,1,0]);
  }
});
test('repeating the same gesture during calibration does not teach a false zone',()=>{
  const {step,strike,m,hits}=setup();
  m.begin();step(190);strike(0);step(195);strike(0);
  assert.equal(m.templates.length,1);assert.match(m.hint,/simile/);
  assert.deepEqual(hits,[]);
});
test('learned wrist-only stroke, reverse lift and side-only movement',()=>{
  const {step,strike,teach,hits}=setup();
  teach(x=>x===0?step(18,0,1,300):strike(x*.55));
  step(65);step(15,0,1,-310);step(45);step(20,.65);step(20,-.65);step(45);
  assert.deepEqual(hits,[]);
  step(17,0,1,286);step(55);
  assert.deepEqual(hits,[1]);
});
test('controller packet path assigns separate templates to both hands',()=>{
  const old=globalThis.document;
  globalThis.document={hasFocus:()=>true};
  try{
    const hits=[];
    const c=new DrumControllers({report(){},change(){},hit:side=>hits.push([side,c.hands[side].motion.lane])});
    for(const side of [0,1]){
      const h=c.hands[side]={motion:null,side,hits:0};
      function feed(n,x=0,z=1){
        const p={buttonStatus:{},accelerometers:Array(3).fill({x:{acc:x},y:{acc:0},z:{acc:z}}),gyroscopes:Array(3).fill(Array(3).fill({dps:0}))};
        while(n-->0)c.packet(h,p);
      }
      feed(40);h.motion.begin();
      const direction=side?-1:1;
      for(const x of [-1,0,1]){
        feed(70);feed(5,x*direction*.55,.6);feed(3,-x*direction*.55,1.4);
      }
      feed(40);feed(5,.55,.6);feed(3,-.55,1.4);
    }
    assert.deepEqual(hits,[[0,2],[1,0]]);
  }finally{globalThis.document=old;}
});
test('notes follow bass, mid and high transients through a tempo change',()=>{
  const sampleRate=44100, duration=13, data=new Float32Array(sampleRate*duration);
  const attacks=[];
  for(let t=1;t<12;t+=t<6?.625:.375){
    const freq=[85,600,8000][attacks.length%3];
    attacks.push(t);
    for(let i=0;i<3500;i++)data[Math.round(sampleRate*t)+i]=Math.sin(i*2*Math.PI*freq/sampleRate)*Math.exp(-i/1450);
  }
  const b={numberOfChannels:1,sampleRate,duration,length:data.length,getChannelData:()=>data};
  const notes=drumChart(b,estimateGrid(b),2);
  assert.equal(notes.length,attacks.length);
  notes.forEach((n,i)=>{
    assert.ok(Math.abs(n.time-attacks[i])<.025);
    assert.equal(n.side,[1,0,2][i%3]);
  });
  const r=new Round(notes,2);
  assert.equal(r.hit(2,notes[0].time).ok,false);
  for(const n of notes)assert.equal(r.hit(n.side,n.time).label,'Perfetto');
  assert.equal(r.perfect,notes.length);
  assert.equal(r.extra,1);
});
test('home uses a single receipt and keeps score bound to the starting player',async()=>{
  const launch={},dialog={open:false,append(){},showModal(){this.open=true}};
  let calls=0,uid='u',events=0;
  const ctx=vm.createContext({crypto,window:{addEventListener(){}},players:[{uid,score:10}],beatStrikeAccount:()=>uid,
    document:{getElementById:id=>id==='drum-launch'?launch:dialog,body:{style:{}},createElement:()=>({style:{},focus(){}})},
    renderHomeLeaderboard(){},recordNightEvent(){events++;},
    async savePlayerScoreOnline(p,score,source,id){calls++;assert.equal(source,'drum-stage');assert.ok(id);return true;}
  });
  vm.runInContext(readFileSync(new URL('drum-host.js',import.meta.url),'utf8'),ctx);
  launch.onclick();
  const host=ctx.window.drumStageHost,id=host.start();
  await Promise.all([host.finish(id,100,1,100),host.finish(id,100,1,100)]);
  await host.finish(id,100,1,100);
  assert.equal(calls,1);assert.equal(events,1);assert.equal(ctx.players[0].score,110);
  const next=host.start();uid='other';
  assert.equal(await host.finish(next,100,1,100),'guest');
  assert.equal(calls,1);
});
test('WebHID raw 0x30 reports: learn three gestures, hit each zone and disconnect',async()=>{
  const old=globalThis.document;
  globalThis.document={hidden:false,hasFocus:()=>true};
  const device=Object.assign(new EventTarget(),{productId:0x2006,vendorId:0x057e,
    async open(){this.opened=true;},async close(){this.opened=false;},async sendReport(){}});
  const lanes=[];
  const ctl=new DrumControllers({report(){},change(){},pause(){},error:assert.fail,hit:i=>lanes.push(ctl.hands[i].motion.lane)});
  ctl.hid={requestDevice:async()=>[device]};
  function send(n,x=0,z=1){
    const data=new DataView(new ArrayBuffer(48));
    for(let i=0;i<3;i++){
      data.setInt16(12+12*i,Math.round(x*4096),true);
      data.setInt16(16+12*i,Math.round(z*4096),true);
    }
    while(n-->0)device.dispatchEvent(Object.assign(new Event('inputreport'),{data,reportId:48,device}));
  }
  try{
    await ctl.connect(0);
    send(40);
    const hand=ctl.hands[0];
    hand.motion.begin();
    for(let i=0;i<2;i++)for(const x of [-1,0,1]){
      send(70);hand.lastHit=-Infinity; // reports are replayed faster than real time
      send(4,x*.55,.6);send(3,-x*.55,1.42);
    }
    assert.deepEqual(lanes,[0,1,2]);
  }finally{await ctl.close();globalThis.document=old;}
  assert.equal(device.opened,false);
});
import {probe} from './drum-ir.js';
test('five examples per lane, independent new samples, persistence and cancellation',()=>{
  for(const sign of [-1,1]){
    const {m,step,strike,hits}=setup();
    m.begin(5);
    for(const lane of [-1,0,1])for(const amount of [.49,.52,.62,.56,.47]){
      step(155);strike(sign*amount*lane);
    }
    assert.equal(m.examples.length,15);
    assert.ok(m.trained);
    assert.equal(hits.length,0);
    const copy=setup();
    copy.m.install(JSON.parse(JSON.stringify(m.examples)));
    copy.m.begin(5);copy.m.cancel();
    for(const lane of [0,-1,1,-1,1,0]){
      copy.step(60);copy.step(6,0,1.3);copy.strike(lane*.43*sign);
    }
    assert.deepEqual(copy.hits,[1,0,2,0,2,1]);
  }
});
test('IR probe only accepts R, checks actual state and restores standard mode',async()=>{
  const calls=[];
  const device=Object.assign(new EventTarget(),{vendorId:0x057e,productId:0x2006,
    async open(){this.opened=true;},async close(){this.opened=false;},
    async sendReport(id,buf){
      calls.push([id,...buf.slice(9)]);
      if(id===17){
        const data=new DataView(new ArrayBuffer(56));data.setUint8(48,1);
        data.setUint8(55,calls.some(x=>x[1]===33)?5:1);
        this.dispatchEvent(Object.assign(new Event('inputreport'),{data,reportId:49}));
      }
    }});
  const signal=new AbortController().signal;
  await assert.rejects(probe(device,signal));assert.equal(calls.length,0);
  device.productId=0x2007;
  assert.deepEqual(await probe(device,signal),{mode:5,packets:3,restored:true});
  assert.deepEqual(calls.slice(-2),[[1,34,0],[1,3,48]]);
  assert.equal(device.opened,false);
});

test('two atypical first strikes cannot veto the next three, even at two strikes per second',()=>{
  for(const sign of [-1,1]){
    const {m,step,strike,hits}=setup();
    m.begin(5);
    step(85);
    for(const [index,x] of [.55,.55,-.55,-.55,-.55,0,0,0,0,0,.55,.55,.55,.55,.55].entries()){
      assert.equal(m.capture,'go');
      strike(sign*x);
      assert.equal(m.examples.length,index+1);
      step(82);
    }
    assert.ok(m.trained);
    assert.deepEqual(hits,[]);
    for(const x of [-.55,0,.55]){strike(sign*x);step(65);}
    assert.deepEqual(hits,[0,1,2]);
  }
});

test('overlapping zones finish, report ambiguity, and allow targeted repair or cancellation',()=>{
  const {m,step,strike,hits}=setup();
  let saves=0;
  m.onLearn=()=>saves++;
  m.begin(5);
  for(const x of [-.55,-.55,.55])for(let n=0;n<5;n++){step(160);strike(x);}
  assert.deepEqual(m.conflicts,[0,1]);
  assert.equal(saves,1);
  step(75);strike(-.55);
  assert.deepEqual(hits,[],'indistinguishable zones must not default to snare');
  const original=m.examples;
  m.begin(5,1);
  assert.equal(m.target,1);assert.equal(m.total,5);
  step(130);strike(0);
  m.cancel();
  assert.equal(m.examples,original);
  assert.equal(saves,1);
  m.begin(5,1);
  for(let n=0;n<5;n++){step(110);strike(0);}
  assert.equal(saves,2);
  assert.deepEqual(m.conflicts,[]);
  assert.deepEqual(m.examples.slice(0,5),original.slice(0,5));
  assert.deepEqual(m.examples.slice(10),original.slice(10));
  assert.equal(m.examples.length,15);
  for(const x of [-.55,0,.55]){step(60);strike(x);}
  assert.deepEqual(hits,[0,1,2]);
});

test('light gestures progress, rest and immediate recoil do not count as examples',()=>{
  const {m,step,hits}=setup();
  m.begin(5);
  step(560);
  assert.equal(m.examples.length,0);
  for(const x of [-.2,0,.2])for(let n=0;n<5;n++){
    step(12,x,.845);step(6,-x,1.155);
    const recorded=m.examples.length;
    step(8,0,.5);step(5,0,1.5);
    assert.equal(m.examples.length,recorded);
    step(105);
  }
  assert.ok(m.trained);
  assert.deepEqual(hits,[]);
  for(const x of [-.2,0,.2]){
    step(12,x,.845);step(6,-x,1.155);step(70);
  }
  assert.deepEqual(hits,[0,1,2]);
});

test('a slower wrist-only stroke accepted during teaching still works in play',()=>{
  const {m,step,strike,hits}=setup();
  m.begin(5);
  for(const x of [-.5,0,.5])for(let n=0;n<5;n++){
    step(155);
    if(x===0){step(21,0,1,87);step(4);}else strike(x);
  }
  assert.ok(m.trained);
  step(85);step(21,0,1,-87);step(55);
  assert.deepEqual(hits,[]);
  step(21,0,1,86);step(60);
  assert.deepEqual(hits,[1]);
});
