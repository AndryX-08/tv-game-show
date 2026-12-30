import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';

const read=file=>readFileSync(new URL(file,import.meta.url),'utf8');
const app=read('../script.js');
const scoring=app.slice(app.indexOf('function beatStrikeAccount'),app.indexOf('function recordGameStats'));
const id='a0429b80-5db5-416f-953f-fc7907b69a18';
function fixture(){
  // Model transaction rollback and the repository's create-only scoreEvents rule.
  const docs=new Map([['users/u',{totalScore:44}],['leaderboard/u',{totalScore:44}]]);
  const snap=path=>({data:()=>docs.get(path)});
  const db={
    collection:name=>({doc:key=>({path:name+'/'+key,get:async()=>snap(name+'/'+key)})}),
    async runTransaction(fn){
      const writes=[];
      const created=await fn({get:async r=>snap(r.path),set:(r,value)=>writes.push([r.path,value])});
      if(this.offline)throw Error('offline');
      if(writes.some(([k])=>k.startsWith('scoreEvents/') && docs.has(k)))throw Error('duplicate');
      for(const [k,v] of writes){
        const prev=docs.get(k)||{};
        if(v.totalScore)v.totalScore=prev.totalScore+v.totalScore.increment;
        docs.set(k,{...prev,...v});
      }
      return created;
    }
  };
  const ctx=vm.createContext({currentUser:{uid:'u'},db,window:{db},players:[{uid:'u',name:'Player',score:4}],
    renderHomeLeaderboard(){},firebase:{firestore:{FieldValue:{increment:n=>({increment:n}),serverTimestamp:()=>1}}}});
  vm.runInContext(scoring,ctx);
  return {ctx,docs,db};
}
test('duplicate, delayed replay and a new round update both original totals exactly once',async()=>{
  const {ctx,docs}=fixture();
  for(const key of [id,id,'another',id])assert.equal(await ctx.creditBeatStrike('u',key,165),'saved');
  assert.equal(docs.get('users/u').totalScore,374);
  assert.equal(docs.get('leaderboard/u').totalScore,374);
  assert.equal(ctx.players[0].score,334);
  assert.equal(docs.size,4);
  assert.equal(docs.get('scoreEvents/beat-strike-u-'+id).points,165);
});
test('failed save rolls back, changed accounts cannot claim a round, retry succeeds',async()=>{
  const {ctx,db,docs}=fixture();
  db.offline=true;
  await assert.rejects(ctx.creditBeatStrike('u',id,100));
  assert.equal(docs.get('users/u').totalScore,44);
  assert.equal(docs.size,2);
  db.offline=false;
  ctx.currentUser={uid:'other'};
  assert.equal(await ctx.creditBeatStrike('u',id,100),'guest');
  assert.equal(docs.size,2);
  ctx.currentUser={uid:'u'};
  assert.equal(await ctx.creditBeatStrike('u',id,100),'saved');
  assert.equal(docs.get('leaderboard/u').totalScore,144);
});
test('host binds identity at start, rejects other origins, spoofed frames and repeated results',async()=>{
  const {ctx,docs}=fixture();
  const origin='https://example.test',handlers={},acks=[],events=[];
  const launch={addEventListener:(type,fn)=>launch[type]=fn,focus(){}};
  const frame={style:{},focus(){},contentWindow:{postMessage:msg=>acks.push(msg)}};
  const modal={style:{},setAttribute(){},append(){},showModal(){},close:()=>modal.onclose(),remove(){}};
  Object.assign(ctx.window,{addEventListener:(type,fn)=>handlers[type]=fn,removeEventListener:type=>delete handlers[type]});
  Object.assign(ctx,{URL,location:{origin},document:{body:{style:{},append(){}},currentScript:{src:origin+'/tv-game-show/beat-strike/host.js'},
    getElementById:name=>name==='beat-strike-launch'?launch:null,
    createElement:t=>({dialog:modal,button:{style:{},remove(){}},iframe:frame})[t]},
    recordNightEvent:(kind,detail)=>events.push(detail)});
  vm.runInContext(read('host.js'),ctx);
  launch.click();
  const send=(type,extra={},props={})=>handlers.message({source:frame.contentWindow,origin,
    data:{type:'beat-strike:'+type,id,score:300,accuracy:83,combo:3,...extra},...props});
  send('result');send('ready');send('result');send('start');
  send('result',{},{origin:'https://other.invalid'});
  send('result',{},{source:{}});
  send('result',{accuracy:200});send('result',{id:'x'});
  assert.equal(events.length,0);
  send('result');send('retry');send('result');send('start');send('result');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(events.length,1);
  assert.equal(acks.length,1);
  assert.equal(acks[0].status,'saved');
  assert.equal(docs.get('leaderboard/u').totalScore,344);
  send('close');
  assert.equal(handlers.message,undefined);
});
