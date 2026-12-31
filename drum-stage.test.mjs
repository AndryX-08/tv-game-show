import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {duel,winner,keyboard,drumChart,DrumControllers} from './drum-engine.js';
import {estimateGrid,Round} from './beat-strike/engine.js';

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
import {probe} from './drum-ir.js';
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

import {catalog,filterTracks,searchCommons,readTrack} from './drum-library.js';

test('identical lanes and windows, independent hits, high combos, misses and tie',()=>{
  for(const level of [0,1,2]){
    const notes=Array.from({length:12},(_,i)=>({time:i*.5,side:i%3}));
    const pair=duel(notes,level),[a,b]=pair;
    assert.deepEqual(a.notes,b.notes);
    assert.equal(winner(pair),null);
    for(const n of notes){
      a.hit(n.side,n.time);
      assert.equal(b.notes[notes.indexOf(n)].done,false);
      b.hit(n.side,n.time);
    }
    assert.equal(a.maxCombo,12);
    assert.equal(b.score,a.score);
    assert.equal(winner(pair),null);
    assert.ok(notes.every(n=>n.done===undefined));
    for(const side of [0,1]){
      const next=duel(notes,level);
      next[side].hit(0,0);
      next[1-side].hit(1,0);
      next.forEach(r=>r.expire(Infinity));
      assert.equal(winner(next),side);
      assert.equal(next[side].misses,11);
      assert.equal(next[1-side].misses,12);
      assert.equal(next[side].extra,0);
    }
  }
});
test('keyboard uses distinct halves',()=>{
  assert.deepEqual([... 'ASDJKL'].map(k=>keyboard('Key'+k)),[[0,0],[0,1],[0,2],[1,0],[1,1],[1,2]]);
  assert.equal(keyboard('KeyF'),undefined);
});
test('WebHID L and R, no motion, no repeated hits while held, pause, disconnect and re-pair',async()=>{
  const old=globalThis.document;
  globalThis.document={hidden:false,hasFocus:()=>true};
  const hid=new EventTarget(),writes=[],hits=[],pauses=[];
  const devices=[0x2006,0x2007].map(productId=>Object.assign(new EventTarget(),{
    vendorId:0x057e,productId,async open(){this.opened=true;},async close(){this.opened=false;},
    async sendReport(id,buf){if(id===1)writes.push([...buf.slice(9)]);}
  }));
  hid.requestDevice=async({filters})=>devices.filter(d=>d.productId===filters[0].productId);
  const c=new DrumControllers({hit:(...args)=>hits.push(args),pause:x=>pauses.push(x),error:()=>{},change(){}},hid);
  function input(side,bits=0,shared=0,id=48){
    const data=new DataView(new ArrayBuffer(60),3,48);
    data.setUint8(side?2:4,bits);data.setUint8(3,shared);data.setInt16(12,30000,true);
    devices[side].dispatchEvent(Object.assign(new Event('inputreport'),{data,reportId:id}));
  }
  try{
    await c.connect(0);await c.connect(1);
    assert.equal(writes.filter(([k,v])=>k===64 && v===0).length,2);
    assert.ok(!writes.some(([k,v])=>(k===64||k===72)&&v===1));
    for(const side of [0,1]){
      input(side);input(side,0xff,0,49);
      for(const bit of side?[4,1,2]:[2,4,1]){
        input(side,bit);input(side,bit);input(side,bit);input(side);
      }
      input(side,0xf8);input(side,7,side?2:1);input(side,7,side?2:1);input(side);
    }
    assert.deepEqual(hits,[[0,0],[0,1],[0,2],[1,0],[1,1],[1,2]]);
    assert.deepEqual(pauses,[false,false]);
    input(0,2);input(1,4);input(0,6);input(1,5);
    assert.deepEqual(hits.slice(-4),[[0,0],[1,0],[0,1],[1,1]]);
    input(0);input(0,7);input(0,7);
    assert.deepEqual(hits.pop(),[0,-1]);
    globalThis.document.hidden=true;input(0);input(0,1);
    globalThis.document.hidden=false;input(0,1);
    assert.equal(hits.length,10);
    hid.dispatchEvent(Object.assign(new Event('disconnect'),{device:devices[0]}));
    assert.equal(pauses.at(-1),true);assert.equal(c.hands[0],null);
    input(0,2);
    await c.drop(1);await c.connect(1);input(1,2);
    assert.equal(hits.length,11);
  }finally{await c.close();globalThis.document=old;}
  assert.ok(devices.every(d=>!d.opened));
});
test('Sarabanda, local search and allowed CC0 audio only',async()=>{
  const list=catalog([{title:'Città',artist:'ABC',src:'Sarabanda/citta.mp3'},{src:'https://example.com/song'}]);
  assert.equal(filterTracks(list,'ABC cittA')[0].source,'Sarabanda');
  assert.equal(list.filter(t=>t.source==='Sarabanda').length,1);
  assert.equal(filterTracks(list,'Roller Fever')[0].source,'CC0');
  const save=globalThis.fetch;
  try{
    const url='https://upload.wikimedia.org/wikipedia/commons/1/11/Example.ogg';
    const page=(license,src=url)=>({title:'File:Example.ogg',imageinfo:[{url:src,mime:'application/ogg',size:2000,
      extmetadata:{LicenseShortName:{value:license}}}]});
    globalThis.fetch=async (href,options)=>{
      assert.equal(options.credentials,'omit');
      assert.ok(new URL(href).searchParams.get('gsrsearch').includes('incategory:CC-Zero'));
      return Response.json({query:{pages:[page('CC0'),page('CC BY'),page('CC0','https://example.com/file')]}});
    };
    assert.deepEqual((await searchCommons('beat')).map(t=>t.src),[url]);
    globalThis.fetch=async()=>new Response('fail',{status:404});
    await assert.rejects(readTrack(list[0]));
    globalThis.fetch=async()=>new Response('fail',{headers:{'Content-Length':1e9}});
    await assert.rejects(readTrack(list[0]));
    globalThis.fetch=async()=>new Response(new Uint8Array([5,9]));
    assert.deepEqual([...new Uint8Array(await readTrack(list[0]))],[5,9]);
  }finally{globalThis.fetch=save;}
});
