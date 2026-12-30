import { clamp, distance } from './engine.js';

const colors = ['#27eaff','#ff437c'];
const TAU = Math.PI*2;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const surface = (w,h) => Object.assign(document.createElement('canvas'), {width:w, height:h});

function path(c, points, fill, stroke, weight=1) {
  c.beginPath();
  points.forEach(([x,y],i) => i ? c.lineTo(x,y) : c.moveTo(x,y));
  if (fill) {c.fillStyle=fill; c.fill();}
  if (stroke) {c.strokeStyle=stroke; c.lineWidth=weight; c.stroke();}
}
function gradient(c,y0,y1,stops) {
  const g = c.createLinearGradient(0,y0,0,y1);
  stops.forEach(([x,color])=>g.addColorStop(x,color));
  return g;
}
function glow(c,x,y,r,color) {
  const g = c.createRadialGradient(x,y,0,x,y,r);
  g.addColorStop(0,color);
  g.addColorStop(1,color.slice(0,7)+'00');
  c.fillStyle=g;
  c.fillRect(x-r,y-r,2*r,2*r);
}
function palm(c,x,y,height,dir,rand) {
  c.save();
  c.translate(x,y);
  c.scale(dir*height/220,height/220);
  const dark='#080822';
  c.fillStyle=dark;
  c.beginPath();
  c.moveTo(-10,6); c.quadraticCurveTo(-3,-111,40,-220);
  c.lineTo(46,-220); c.quadraticCurveTo(13,-113,10,6); c.fill();
  c.translate(42,-218);
  for (let j=0;j<13;j++) {
    const sign=j%2 ? -1 : 1, angle=((j/2|0)-2.7)*.36+rand()*.28;
    const length=75+rand()*62;
    c.save();
    c.scale(sign,1);
    c.rotate(angle);
    const pt=t=>[t*length,(t*t-.64*t)*length*.92];
    path(c,Array.from({length:24},(_,i)=>pt(i/23)),null,dark,3.8);
    for(let i=0;i<34;i++){
      const t=i/34, [sx,sy]=pt(t);
      const n=(1-t)*length*(.15+.18*rand())+2;
      path(c,[[sx-3,sy],[sx+6,sy-1],[sx+n*.46,sy+n*.42],[sx+n*.59,sy+n]],dark);
    }
    c.restore();
  }
  c.restore();
}

// Draw the skyline once per viewport. Only the road and stars move each frame.
function skyline(w,h) {
  let seed=8127;
  const rand=()=>((seed=(seed*1664525+1013904223)>>>0)/4294967296);
  const s=surface(w,h), c=s.getContext('2d');
  const end=h*.672, unit=Math.min(h,w/.86);
  c.fillStyle=gradient(c,0,h,[[0,'#060626'],[.27,'#28115f'],[.47,'#762388'],[.60,'#fb517e'],[.675,'#f99e72'],[.68,'#431b71'],[.83,'#150d3c'],[1,'#060921']]);
  c.fillRect(0,0,w,h);
  glow(c,w*.5,end-unit*.17,unit*.55,'#ff496a69');
  glow(c,w*.12,h*.43,unit*.46,'#3b40f94a');
  glow(c,w*.93,h*.45,unit*.51,'#b52ee235');
  for(let i=0;i<w*h/2400;i++){
    const x=rand()*w,y=rand()*end,r=(.36+rand()**5*1.6)*unit/800;
    c.fillStyle='rgba(236,245,255,'+(.18+rand()*.66)+')';
    c.fillRect(x,y,r,r);
    if(rand()>.944){
      glow(c,x,y,9*r,'#72bcff70');
      path(c,[[x-r*4,y],[x,y-r*.6],[x+r*4,y],[x,y+r*.6]],'#ecffff');
      path(c,[[x,y-r*5],[x-r*.6,y],[x,y+r*5],[x+r*.6,y]],'#ecffff');
    }
  }
  const r=Math.min(w*.33,unit*.275), cy=end-r*.87;
  glow(c,w/2,cy,r*1.6,'#ff713780');
  c.save();
  c.beginPath(); c.arc(w*.5,cy,r,0,TAU); c.clip();
  c.fillStyle=gradient(c,cy-r,cy+r,[[0,'#fff686'],[.25,'#ffb451'],[.63,'#ff506f'],[1,'#ee1c87']]);
  c.fillRect(0,cy-r,w,r*.73);
  for(let i=0;i<16;i++) c.fillRect(0,cy+r*(-.27+i*.082),w,r*(.078-i*.0036));
  c.restore();
  for(let i=0;i<88;i++){
    const x=rand()*w,y=(.32+rand()*.28)*h;
    c.fillStyle=i%3?'#ffc7f21a':'#60145f35';
    c.fillRect(x,y,w*(.02+.18*rand()),unit*rand()**3*.004+.6);
  }
  // Three planes of low-poly mountains recede into the haze.
  for(let layer=0;layer<3;layer++){
    const step=unit*(.047+layer*.009);
    let prev=[-1,end];
    for(let i=0;i<w/step+1;i++){
      const x=i*step, side=Math.abs(x/w-.5)*2;
      const y=end-unit*(.055+.16*side+.105*rand()-.056*layer);
      const next=[x,y], foot=[x+step*1.45,end];
      const shade=['#733198','#3c287f','#251654'][layer];
      path(c,[prev,next,foot,[prev[0]-step,end]],shade);
      path(c,[prev,next,foot],['#96358a','#542277','#332270'][layer]);
      path(c,[prev,next],null,['#ffabd37c','#b68bff8c','#797fff7f'][layer],1.6);
      prev=next;
    }
  }
  for(let layer=0;layer<3;layer++){
    let left=-2;
    while(left<w){
      const size=unit*(.006+rand()*.027)*(layer+1)*.62;
      const far=Math.abs(left/w-.5)*2;
      const tall=unit*(.012+(.044+far*.22)*(rand()**1.8))*(1.12-.13*layer);
      const top=end-tall;
      const ink=['#492469','#231959','#101038'][layer];
      c.fillStyle=ink;
      c.fillRect(left,top,size,tall+1);
      const tone=rand()<.5?'#5decff':'#ff82cf';
      c.fillStyle=tone+'9a'; c.fillRect(left,top,size,1.3);
      c.fillRect(left+(left<w/2?size-1:0),top,1.15,tall*.8);
      if (rand()<.23){
        c.fillStyle=ink;c.fillRect(left+.2*size,top-size*.31,size*.6,size*.33);
        c.fillRect(left+size*.5,top-size*1.2,1.7,size);
        c.fillStyle='#ff70c2';c.fillRect(left+size*.5-1,top-size*1.2,3,3);
      }
      const dx=Math.max(3,unit*.006);
      for (let i=left+dx*.6;i<left+size-dx*.7;i+=dx) for(let j=top+dx;j<end-dx;j+=dx*1.45) {
        if(rand()<.43){
          c.fillStyle=rand()<.3?'#ffcf8080':tone+(rand()<.4?'66':'bc');
          c.fillRect(i,j,dx*.46,dx*.6);
        }
      }
      left+=size+rand()*unit*.004;
    }
  }
  for(const d of [-1,1]) {
    const edge=d===1?0:w;
    palm(c,edge+d*w*.055,end,unit*(d===1?.36:.31),d,rand);
    palm(c,edge+d*w*.135,end,unit*.18,d,rand);
    palm(c,edge+d*w*.226,end,unit*.11,-d,rand);
  }
  const road=h-end;
  for(let x=-32;x<=32;x++){
    const dx=x*unit*.135;
    path(c,[[w/2+dx*.033,end],[w/2+dx,h]],null,'#9256fa88',1.45);
  }
  for(const d of [-1,1]){
    for (let i=0;i<4;i++){
      const dx=unit*(.43+.033*i)*d;
      c.shadowColor= d<0?'#42c9ff':'#ff43c7';
      c.shadowBlur=8;
      path(c,[[w/2+dx*.12,end],[w/2+dx*1.9,end+road]],null, i===1?'#fff5ff':(d<0?'#6dafff':'#eb5bde'),i===1?2:1.4);
      c.shadowBlur=0;
    }
  }
  c.shadowBlur=12;c.shadowColor='#ff34bc'; c.fillStyle='#ff8bed'; c.fillRect(0,end-1,w,2);
  c.shadowBlur=0;
  c.fillStyle=gradient(c,0,h,[[0,'#04031c55'],[.2,'#09033000'],[.66,'#05032000'],[1,'#02021da4']]);
  c.fillRect(0,0,w,h);
  return s;
}

export class Stage {
  constructor(canvas) {
    this.canvas=canvas;
    this.ctx=canvas.getContext('2d',{alpha:false});
    this.flashes=[null,null];
    this.sparks=[];
    this.resize();
    window.addEventListener('resize',()=>this.resize());
  }
  resize() {
    this.w=innerWidth; this.h=innerHeight;
    const scale=Math.min(2,devicePixelRatio,2200/this.w);
    this.canvas.width=Math.round(this.w*scale);
    this.canvas.height=Math.round(this.h*scale);
    this.ctx.setTransform(scale,0,0,scale,0,0);
    this.sky=skyline(this.canvas.width,this.canvas.height);
    this.width=Math.min(this.w*.40,this.h*.217,188);
    this.floor=this.h*.807;
  }
  flash(side,label,ok,delta) {
    this.flashes[side]={label,ok,delta,at:performance.now()};
    if (reduced.matches || !ok) return;
    for(let i=0;i<26;i++){
      const a=Math.random()*TAU, speed=70+Math.random()*240;
      this.sparks.push({side,vx:Math.cos(a)*speed,vy:Math.sin(a)*speed-85,
        life:.16+Math.random()*.32,at:performance.now()});
    }
  }
  background(ms) {
    const {w,h,ctx:c}=this;
    c.drawImage(this.sky,0,0,w,h);
    const shift=reduced.matches ? 0 : (ms/1850)%1;
    for(let i=0;i<13;i++){
      const u=(i+shift)/13,y=h*(.672+.328*Math.pow(u,2.4));
      c.fillStyle='rgba(158,81,255,'+(.68-u*.45)+')';
      c.fillRect(0,y,w,1+u*.58);
    }
    if (!reduced.matches) {
      for(let i=0;i<7;i++){
        const v=(((ms/7000+i*.323)%1)*1.5)-.25;
        if(v<0 || v>1)continue;
        const x=(i%2?.2:.8)*w + Math.sin(i*18)*w*.15 - v*w*.2, y=h*(.1+.4*v);
        c.globalAlpha=Math.sin(v*Math.PI)*.65;
        const len=h*.05;
        const g=c.createLinearGradient(x,y,x+len,y-len*.5);
        g.addColorStop(0,'#ffffff');g.addColorStop(1,'#83ceff00');
        path(c,[[x,y],[x+len,y-len*.5],[x+2,y+1]],g);
        c.globalAlpha=1;
      }
    }
  }
  draw(ms,round,time,duration) {
    this.background(ms);
    if (!round) return;
    const {w,h,ctx:c,width:lane,floor}=this;
    const center=side=>w*.5+(side-.5)*lane;
    const beats=round.beats;
    let left=0,right=beats.length;
    while(left<right){
      const mid=(left+right)>>1;
      if(beats[mid]<=time)left=mid+1; else right=mid;
    }
    const age=left ? time-beats[left-1] : Infinity;
    const pulse=reduced.matches?0:Math.pow(Math.max(0,1-age/.4),3);
    const size=Math.min(lane*.59,h*.115);
    c.fillStyle='#04042050';c.fillRect(0,0,w,h);
    c.fillStyle=gradient(c,0,h,[[0,'#030423ec'],[.74,'#0b0925ee'],[1,'#080622e8']]);
    c.fillRect(w/2-lane,0,lane*2,h);
    for(const side of [0,1]){
      const x=center(side), color=colors[side];
      c.fillStyle=color+'10';c.fillRect(x-lane*.5,0,lane,h);
      const edge=x+(side-.5)*lane;
      c.fillStyle=color;c.shadowBlur=12;c.shadowColor=color;c.fillRect(edge-1,0,2,h);c.shadowBlur=0;
      glow(c,x,floor,lane*.87,color+(pulse>.4?'3b':'22'));
    }
    c.fillStyle='#ffffff38';c.fillRect(w/2-1,0,2,h);
    for(let j=left;j<beats.length && beats[j]<time+3;j++){
      const y=floor*(1-distance(beats[j],time,duration,round.level));
      c.fillStyle=j%4?'#b0a7ff25':'#c3abff4a';
      c.fillRect(w*.5-lane,y,lane*2,j%4?1:2);
    }
    for(const side of [0,1]){
      const x=center(side), color=colors[side], flash=this.flashes[side];
      const active=flash && ms-flash.at<112;
      const r=size*(.61+.022*pulse);
      c.shadowColor=color;c.shadowBlur=active?30:10;
      c.beginPath(); c.roundRect(x-r,floor-r,2*r,2*r,14);
      c.fillStyle=active?color+'a0':color+'14';c.fill();
      c.strokeStyle=active?'white':color;c.lineWidth=3.5;c.stroke();c.shadowBlur=0;
      c.fillStyle='#ffffffba';c.fillRect(x-lane*.47,floor,lane*.47-r,2);c.fillRect(x+r,floor,lane*.47-r,2);
      c.textAlign='center';c.textBaseline='middle';
      c.font='bold '+size*.47+'px ImpactTV, sans-serif';c.fillStyle='#ffffffbc';
      c.fillText(side?'J':'F',x,floor);
      c.font='bold '+clamp(h*.019,11,17)+'px Space, sans-serif';c.fillStyle=color;
      c.fillText(side?'DESTRA':'SINISTRA',x,h*.938);
    }
    for(let k=round.cursor;k<round.notes.length;k++) {
      const n=round.notes[k];
      const y=floor*(1-distance(n.time,time,duration,round.level));
      if (y < -size) break;
      if (n.done) continue;
      const x=center(n.side), color=colors[n.side], r=size*.5;
      c.fillStyle=gradient(c,y-size*1.8,y,[[0,color+'00'],[1,color+'65']]);
      c.fillRect(x-r,y-size*1.8,size,1.8*size);
      c.save();c.translate(x,y);
      c.shadowColor=color;c.shadowBlur=16;
      c.fillStyle=gradient(c,-r,r,[[0,n.side?'#ff94a0':'#95ffff'],[.25,color],[1,n.side?'#dc1657':'#0183ff']]);
      c.beginPath();c.roundRect(-r,-r,size,size,size*.15);c.fill();
      c.shadowBlur=0;c.lineWidth=2;c.strokeStyle='#fffb';c.stroke();
      c.beginPath();c.roundRect(-r+5,-r+5,size-10,size-10,7);c.strokeStyle='#31095745';c.stroke();
      for(const mid of [-.09,.12]){
        path(c,[[-r*.49,(mid-.12)*size],[0,(mid+.06)*size],[r*.49,(mid-.12)*size]],null,'#160d3be0',size*.083);
      }
      c.restore();
    }
    for (const p of this.sparks) {
      const t=(ms-p.at)/1000;
      if (t>p.life) continue;
      c.globalAlpha=1-t/p.life;c.fillStyle=colors[p.side];
      c.fillRect(center(p.side)+p.vx*t,floor+p.vy*t+300*t*t,4,4);
    }
    this.sparks=this.sparks.filter(p=>(ms-p.at)<p.life*1000);
    c.globalAlpha=1;
    this.flashes.forEach((f,side)=>{
      if(!f || ms-f.at>440) return;
      const u=(ms-f.at)/440;
      c.globalAlpha=clamp(2-u*2,0,1);
      c.fillStyle=f.ok?'#fff291':'#fff';c.shadowColor='#04001a';c.shadowBlur=6;
      c.font='bold '+clamp(lane*.185,16,36)+'px ImpactTV, sans-serif';
      const y=floor-size*(1.05+u*.48);
      c.fillText(f.label.toUpperCase(),center(side),y,lane*.97);
      c.shadowBlur=0;c.globalAlpha=1;
    });
  }
}
