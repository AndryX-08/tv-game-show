import {levels} from './beat-strike/engine.js';
export const colors=['#37e6ff','#ff548e','#ffcf39'];
const tau=2*Math.PI;
function oval(c,x,y,w,h,fill,edge,width=1){
  c.beginPath();c.ellipse(x,y,w,h,0,0,tau);
  if(fill){c.fillStyle=fill;c.fill();}
  if(edge){c.strokeStyle=edge;c.lineWidth=width;c.stroke();}
}
function gradient(c,x,y,x2,y2,...colors){
  const g=c.createLinearGradient(x,y,x2,y2);
  colors.forEach((v,i)=>g.addColorStop(i/(colors.length-1),v));
  return g;
}
function box(c,x,y,w,h,r,fill){
  c.fillStyle=fill;c.beginPath();c.roundRect(x,y,w,h,r);c.fill();
}
function metal(c,w){return gradient(c,-w,0,w,0,'#50678a','#e3ffff','#8994b9','#303354','#838bb2','#e1eaff','#4c5681');}
function instrument(c,lane){
  const col=colors[lane];
  c.save();
  if(lane===0){
    c.rotate(.08);
    // Snare shell, tension rods and two chrome hoops.
    const chrome=metal(c,90);
    oval(c,0,32,89,29,chrome,'#131d3b',3);
    c.fillStyle=gradient(c,-88,0,88,0,'#134178','#13c1da','#136087','#092c67','#155387','#41dcef','#0d3d5a');
    c.fillRect(-87,-14,174,42);oval(c,0,27,87,28,c.fillStyle);
    oval(c,0,22,87,27,null,'#32daff60',2);
    for(let i=-3;i<=3;i++){
      const x=Math.sin(i*.47)*85,y=Math.cos(i*.47)*28;
      box(c,x-4,y-15,8,47,3,'#151834');
      box(c,x-3,y-14,6,45,2,gradient(c,x-3,0,x+3,0,'#3e5b7d','white','#687799'));
      box(c,x-5,y-2,10,16,2,chrome);
    }
    oval(c,0,-12,91,32,chrome,'#363e70',2);
    oval(c,0,-17,91,31,'#195778','#c0ffff',3);
    oval(c,0,-15,84,26,gradient(c,0,-42,0,12,'#6582b3','#e6fbff','#83d9ef'),'#47edff',2);
    oval(c,0,-15,77,22,null,'#46689b6b');
    box(c,-13,23,26,14,4,'#123657');box(c,-9,27,18,3,1,col);
  }else if(lane===1){
    for(const dir of [-1,1]){
      c.save();c.scale(dir,1);c.rotate(-.27);
      box(c,49,21,7,66,2,'#acb8d7');box(c,45,78,15,12,4,'#070824');c.restore();
    }
    oval(c,0,-14,72,69,gradient(c,-62,-71,62,-4,'#ffb4e8','#860e4c','#fd4a95','#660c4d'));
    oval(c,0,0,75,73,metal(c,74),'#10132e',3);
    oval(c,0,0,70,68,'#831650','#f14593',4);
    oval(c,0,0,64,62,gradient(c,0,-60,32,70,'#65204a','#281137','#0c0b22'),'#ffc1d9',2);
    oval(c,0,0,58,56,null,'#ee417351',2);
    for(let i=0;i<10;i++){
      const x=70*Math.cos(tau*i/10),y=68*Math.sin(tau*i/10);
      oval(c,x,y,5,5,'#272043','#e6c6d9',2);oval(c,x,y,2,2,'#fff');
    }
    c.fillStyle=col;c.textAlign='center';c.font='30px "Bebas Neue"';c.fillText('TVGN',0,9);
    oval(c,26,31,10,10,'#0c091d','#cd5e85',2);
  }else{
    box(c,-4,-27,8,98,2,metal(c,4));box(c,-8,24,16,13,3,'#8188ab');
    c.rotate(-.12);c.translate(0,-11);
    oval(c,0,4,99,29,'#895117','#e59a1e',2);
    c.save();c.scale(1,.30);
    const brass=c.createConicGradient(.35,0,0);
    ['#e3911b','#fff5a8','#d57c0b','#ffdd58','#fffcd1','#b26c10','#ffcf43','#fff59d','#e3911b'].forEach((v,i)=>brass.addColorStop(i/8,v));
    oval(c,0,0,99,99,brass,'#ffe97b',3);
    for(let i=29;i<97;i+=3)oval(c,0,0,i,i,null,'#833c103d',1.2);
    c.restore();
    oval(c,0,-4,25,11,gradient(c,-24,0,24,0,'#995514','#ffdf46','#fff5b1','#bf7113'));
    oval(c,0,-12,11,5,'#372132');box(c,-3,-25,6,13,2,metal(c,3));
    box(c,-10,-22,20,5,2,'#e2dbbc');
  }
  c.restore();
}

export class Stage {
  constructor(canvas){
    this.canvas=canvas; this.c=canvas.getContext('2d');
    this.flashes=[]; this.dirty=true;
    new ResizeObserver(()=>this.dirty=true).observe(canvas);
    document.fonts.ready.then(()=>this.dirty=true);
  }
  flash(i,label,ok=true){this.flashes[i]={label,ok,start:performance.now()};}
  resize(){
    const {width:w,height:h}=this.canvas.getBoundingClientRect();
    const d=Math.min(2,devicePixelRatio);
    this.canvas.width=w*d;this.canvas.height=h*d;
    this.w=w;this.h=h;this.d=d;this.dirty=false;
    this.c.setTransform(d,0,0,d,0,0);
    this.lane=Math.min(w*.97,1080)/3;
    this.scale=Math.min(this.lane/260,h/490,1.35);
    this.y=h-Math.min(h*.36,Math.max(64,h*.18)+64*this.scale);
    this.bg=document.createElement('canvas');
    this.bg.width=this.canvas.width;this.bg.height=this.canvas.height;
    const c=this.bg.getContext('2d');c.scale(d,d);
    for(let i=0;i<160;i++){
      c.fillStyle=i%2?'#ffffff49':'#af8cff50';
      c.fillRect(w*(i*.618%1),h*(i*.2419%1)*.86,1+i%3*.45,1+i%3*.45);
    }
    for(let i=0;i<3;i++){
      const col=colors[i], bottom=this.x(i,1), top=this.x(i,0);
      const a=this.lane*.43,b=a*.45;
      c.beginPath();c.moveTo(top-b,0);c.lineTo(top+b,0);c.lineTo(bottom+a,this.y);c.lineTo(bottom-a,this.y);c.closePath();
      c.fillStyle=gradient(c,0,0,0,this.y,col+'00',col+'12',col+'21');c.fill();
      c.strokeStyle=gradient(c,0,0,0,this.y,col+'00',col+'4d',col+'b5');c.lineWidth=1.6;c.stroke();
      for(let j=1;j<10;j++){
        const t=(j/10)**1.4,l=this.x(i,t),r=b+(a-b)*t;
        c.fillStyle=col+'1d';c.fillRect(l-r,t*this.y,2*r,1.4);
      }
      c.save();c.translate(bottom,this.y);c.scale(this.scale,this.scale);
      c.shadowColor=col;c.shadowBlur=27*d;
      oval(c,0,0,118,39,col+'4a',col,4);
      oval(c,0,0,126,44,null,col+'55',1.5);
      c.restore();
    }
  }
  x(i,t){return this.w*.5+(i-1)*this.lane*(.45+.55*t);}
  tile(i,t){
    const c=this.c,col=colors[i];
    c.save();c.translate(this.x(i,t),this.y*t);c.scale(this.scale*(.52+.55*t),this.scale*(.52+.55*t));
    c.globalAlpha=Math.max(0,Math.min(1,t*6,1-(t-1)*10));c.shadowColor=col;c.shadowBlur=20*this.d;
    box(c,-55,-13,110,30,9,col);c.shadowBlur=0;
    box(c,-52,-11,104,23,6,gradient(c,0,-11,0,12,'#fff',col,col));
    box(c,-16,-2,32,4,2,'#170d236e');c.restore();
  }
  draw(round,now,active){
    // Redraw the idle kit only on a resize, a strike, or a mode change.
    const transition=this.previous!==round;
    this.previous=round;
    if(!round && !this.dirty && !transition && !this.animating &&
       !this.flashes.some(f=>performance.now()-f.start<530))return;
    if(this.dirty)this.resize();
    const c=this.c,ms=performance.now();
    this.animating=this.flashes.some(f=>ms-f.start<530);
    c.clearRect(0,0,this.w,this.h);c.drawImage(this.bg,0,0,this.w,this.h);
    if(!round){
      [0.48,.24,.63].forEach((t,i)=>this.tile(i,t));
      this.tile(2,.12);
    }
    for(let i=0;i<3;i++){
      const f=this.flashes[i],age=f?(ms-f.start):1000;
      const pulse=f?.ok?Math.max(0,1-age/210):0;
      const x=this.x(i,1);
      c.save();c.translate(x,this.y);
      c.scale(this.scale,this.scale);
      if(pulse){
        oval(c,0,0,118+25*(1-pulse),39+16*(1-pulse),colors[i]+'48',colors[i],4*pulse);
        for(let j=0;j<10;j++)oval(c,Math.sin(j*3.83)*95*(1-pulse),-30-(68+j*4)*(1-pulse),3*pulse,3*pulse,colors[i]);
      }
      c.globalAlpha=active ? .56 : 1;
      c.translate(0,8*pulse);if(i===2)c.rotate(.18*pulse);
      instrument(c,i);c.restore();
      if(age<520){
        c.save();c.fillStyle=f.ok?colors[i]:'#fff';c.textAlign='center';
        c.font='900 '+Math.max(13,Math.round(this.scale*22))+'px Nunito';
        c.globalAlpha=Math.min(1,(520-age)/180);
        c.fillText(f.label,x,this.y-this.scale*88-14*age/520);c.restore();
      }
    }
    // The block crosses the ring at the exact attack time, then travels past.
    if(round){
      for(let j=round.cursor;j<round.notes.length;j++){
        const n=round.notes[j],t=1-(n.time-now)/levels[round.level].lead;
        if(t<0)break;
        if(!n.done)this.tile(n.side,t);
      }
    }
  }
}
