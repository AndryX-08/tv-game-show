import { JoyConLeft, JoyConRight } from './joy-con-webhid.js';
import { ShortRumble } from './rumble.js';

// Inputs are the three individual 5 ms IMU samples, in g and degrees/s.
// Use the sample cadence for integration, not the jittery Bluetooth arrival time.
const dt = .005;
const dot = (a,b) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const length = v => Math.hypot(...v);
const clampTo = (x,lo,hi) => Math.min(hi,Math.max(lo,x));

export class Motion {
  constructor() { this.reset(); }
  reset() {
    this.samples = this.noise = this.g = this.spin = this.zeros = 0;
    this.base = [0,0,0];
    this.bias = [0,0,0];
    this.last = this.prev = this.lift = -Infinity;
    this.profile = this.training = null;
    this.message = this.direction = '';
    this.clearStroke();
  }
  clearStroke() {
    this.down = this.brake = this.turn = this.peakRate = this.angle = 0;
    this.start = this.turnStart = null;
  }
  get ready() { return this.samples>=100; }
  lock(ms) { this.last=ms; this.clearStroke(); }
  learn() {
    if (!this.ready) return;
    this.clearStroke();
    this.message='';
    this.training={quiet:0,waiting:0,count:0,still:0,down:0,up:0,swing:null,stroke:null};
  }
  get status() {
    if (this.zeros>=50) return 'Nessun dato IMU · riconnetti';
    if (!this.ready) return 'Fermo · '+this.samples+'%';
    if (this.training) return this.training.quiet<60 ? 'Tienilo fermo…' : 'Ora colpisci ↓';
    return this.message || (this.profile ? 'Pronto · gesto appreso' : 'Pronto');
  }
  train(vertical, gyro, ms) {
    const t=this.training;
    const still=this.g<.13 && this.spin<42;
    if (++t.waiting>1400) {
      this.training=null;
      this.message='Tempo scaduto · riprova';
      return;
    }
    if(t.quiet<60) {
      t.quiet=still ? t.quiet+1 : 0;
      return;
    }
    if(!t.count && this.g<.14 && this.spin<68)return;
    t.count++;
    t.down=Math.max(t.down,-vertical);
    if(t.down>.12)t.up=Math.max(t.up,vertical);
    // Split on reversal. Integrating a wind-up and equally large downstroke
    // together would cancel the axis; the last substantial swing is the hit.
    if(this.spin>45){
      if(!t.swing || dot(gyro,t.swing.axis)<0)t.swing={axis:[0,0,0],rate:0};
      const swing=t.swing;
      swing.rate=Math.max(swing.rate,this.spin);
      for(let i=0;i<3;i++)swing.axis[i]+=gyro[i]*dt;
      if(length(swing.axis)>=8 && swing.rate>=80)t.stroke=swing;
    }
    t.still=still?t.still+1:0;
    if(t.count<160 && t.still<42)return;
    const wrist=t.stroke;
    const angle=wrist?length(wrist.axis):0;
    if(wrist || (t.down>.12 && t.up>.11)) {
      this.profile={
        axis:wrist?wrist.axis.map(v=>v/angle):null,
        angle:clampTo(.32*angle,3,14),
        rate:wrist?clampTo(.36*wrist.rate,48,210):0,
        down:clampTo(.42*t.down,.10,.21),
        up:clampTo(.36*t.up,.09,.22)
      };
      this.message='';
    }else this.message='Gesto debole · riprova';
    this.training=null;
    this.lock(ms);
  }
  sample(a,omega,ms,threshold=1.05) {
    const norm=length(a);
    this.spin=length(omega);
    if(!Number.isFinite(norm+this.spin)) {this.reset();return false;}
    this.zeros=norm===0 && this.spin===0 ? this.zeros+1 : 0;
    if(this.zeros===50){
      this.reset();
      this.zeros=50;
      return false;
    }
    if(!this.ready) {
      // Estimate both the gravity vector and the stationary gyroscope offsets.
      if(norm<.70 || norm>1.30 || this.spin>40 ||
         (this.samples && length(a.map((v,k)=>v-this.base[k]))>.16)){
        this.samples=this.noise=0;
        return false;
      }
      this.samples++;
      for(let k=0;k<3;k++){
        const d=a[k]-this.base[k];
        this.base[k]+=d/this.samples;
        this.noise+=d*(a[k]-this.base[k]);
        this.bias[k]+=(omega[k]-this.bias[k])/this.samples;
      }
      if(this.ready){
        this.gravity=length(this.base);
        this.noise=Math.sqrt(this.noise/this.samples);
      }
      return false;
    }
    if(ms-this.prev>110)this.clearStroke();
    this.prev=ms;
    const gyro=omega.map((v,i)=>v-this.bias[i]);
    this.spin=length(gyro);
    // Rotate gravity into the current sensor frame. Correct drift with the
    // accelerometer only under near-gravity loads, never during a strike.
    const [x,y,z]=this.base,[p,q,r]=gyro;
    const rad=dt*Math.PI/180;
    const predicted=[x+(y*r-z*q)*rad,y+(z*p-x*r)*rad,z+(x*q-y*p)*rad];
    const correction=Math.abs(norm-this.gravity)<.12 && this.spin<100 ? .055 : 0;
    const mixed=predicted.map((v,k)=>v+correction*(a[k]-v));
    const scale=this.gravity/length(mixed);
    this.base=mixed.map(v=>v*scale);
    const linear=a.map((v,k)=>v-this.base[k]);
    this.g=length(linear);
    const vertical=dot(linear,this.base)/this.gravity;
    if(this.training){ this.train(vertical,gyro,ms);return false; }
    // A refractory period suppresses bounce. A new complete impulse can
    // follow immediately afterwards without needing 40 ms of perfect rest.
    if(ms-this.last<155)return false;
    const gain=clampTo(threshold/1.05,.52,1.7);
    const floor=Math.max(this.noise*3.5,(this.profile?.down??.20)*gain);
    const stop=Math.max(this.noise*3,(this.profile?.up??.22)*gain);
    let flick=false;
    const speed=this.profile?.axis ? dot(gyro,this.profile.axis) : 0;
    if(this.profile?.axis){
      const minRate=this.profile.rate*gain;
      // Do not credit braking on the way up. A direction reversal immediately
      // clears this guard, even when the player never stops at the top.
      if(speed<-minRate && -speed>this.spin*.60)this.lift=ms;
      if(speed>minRate)this.lift=-Infinity;
      if(speed>minRate && speed>this.spin*.66){
        if(this.turnStart===null)this.turnStart=ms;
        this.turn++;
        this.angle+=speed*dt;
        this.peakRate=Math.max(speed,this.peakRate);
      }
      if(this.turnStart!==null){
        flick=this.turn>=3 && this.angle>=this.profile.angle*gain &&
              speed<this.peakRate*.61 && ms-this.turnStart<=300;
        if(speed<=0 || ms-this.turnStart>300){
          this.turnStart=null;
          this.turn=this.angle=this.peakRate=0;
        }
      }
    }
    // Accumulate sustained unloading, then look for the stop at the bottom.
    // A preparatory lift, tilt or fast turn must not lock out the next stroke.
    if(this.start!==null && ms-this.start>340){
      this.start=null;
      this.down=this.brake=0;
    }
    if(-vertical>=floor && -vertical>=.32*this.g){
      if(this.start===null)this.start=ms;
      this.down++;
      this.brake=0;
    }else if(this.down<3){
      this.down=0;
      this.start=null;
    }else if(vertical>stop && vertical>.30*this.g) {
      this.brake++;
    }else this.brake=0;
    const impact=this.brake>=2 && ms-this.start>=15 && ms-this.lift>85;
    if(!impact && !flick)return false;
    this.direction='Giù';
    this.message='';
    this.lock(ms);
    return true;
  }
}

// Descriptor presence alone does not establish access to a working IR stream.
export function hasIRReport(device) {
  const hasReport = c => c.inputReports?.some(r=>r.reportId===0x31) || c.children?.some(hasReport);
  return !!device?.collections?.some(hasReport);
}

const products = [0x2006, 0x2007];
const vendorId = 0x057e;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
// Bluetooth permission prompts are user-paced. Only time out device writes.
async function setupCommand(command) {
  let timer;
  try {
    await Promise.race([command, new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(Error('Joy-Con timeout')),2200);
    })]);
  } finally { clearTimeout(timer); }
}
export class Controllers {
  constructor({hit, pause, report, change, error}) {
    Object.assign(this,{hit,pause,report,change,error});
    this.hands = [null,null];
    this.closing = new Set();
    this.threshold = 1.05;
    this.vibrate = false;
    this.pending = false;
    this.hid = globalThis.navigator?.hid;
    this.hid?.addEventListener('disconnect', ({device}) => {
      const side = this.hands.findIndex(h => h?.device === device);
      if (side !== -1) this.drop(side, true);
    });
  }
  async connect(side) {
    if (!this.hid || this.hands[side] || this.pending || this.closing.has(side)) return;
    this.pending = true;
    this.change();
    let h;
    try {
      const productId = products[side];
      const [device] = await this.hid.requestDevice({filters: [{vendorId, productId}]});
      if (!device) return;
      if (device.vendorId !== vendorId || device.productId !== productId) throw Error('Modello non compatibile');
      const pad = side === 0 ? new JoyConLeft(device) : new JoyConRight(device);
      const rumble = new ShortRumble(pad, () => {
        if (this.hands[side] === h && this.vibrate) {
          this.setVibration(false);
          this.error('Vibrazione disattivata. Il controller non risponde.');
        }
      });
      h = {side,device,pad,rumble,motion:new Motion(), hits:0, seen:0, paused:false, irReport:side===1 && hasIRReport(device)};
      this.hands[side] = h;
      if (!device.opened) await device.open();
      if (this.hands[side] !== h) { await device.close(); return; }
      // Register an explicit removable listener instead of open()'s anonymous
      // bind, to keep one parser per controller across repeated pairings.
      h.input = e => {
        if (e.reportId !== 0x30 || !e.data || e.data.byteLength < 48) return;
        const data = e.data.byteOffset || e.data.byteLength !== e.data.buffer.byteLength
          ? new DataView(e.data.buffer.slice(e.data.byteOffset, e.data.byteOffset+e.data.byteLength))
          : e.data;
        pad._onInputReport({data, reportId:e.reportId, device});
      };
      h.onPacket = e => this.packet(h,e.detail);
      pad.on('hidinput', h.onPacket);
      device.addEventListener('inputreport', h.input);
      await setupCommand(rumble.disarm());
      // Stagger the Bluetooth setup commands. Only declare motion ready
      // after real 0x30 frames and a stable resting gravity measurement.
      for (const action of [() => pad.enableStandardFullMode(), () => pad.enableIMUMode(), () => pad.setLED(side)]) {
        if (this.hands[side] !== h) return;
        await setupCommand(action());
        await sleep(40);
      }
      if (this.hands[side] !== h) return;
      if (this.vibrate && !document.hidden) void rumble.arm();
      h.watch = setInterval(() => {
        if (document.hidden || performance.now()-(h.seen||h.opened) < 2800) return;
        this.drop(side, true);
      }, 700);
      h.opened = performance.now();
    } catch (e) {
      if (h && this.hands[side] === h) await this.drop(side);
      if (e.name !== 'NotFoundError') this.error('Connessione non riuscita. Chiudi altre app che usano il Joy-Con e riprova.');
    } finally {
      this.pending = false;
      this.change();
    }
  }

  packet(h,p) {
    if (this.hands[h.side] !== h) return;
    const now = performance.now();
    if(!h.seen || now-h.seen>110){
      h.clock=now-15;
      h.motion.clearStroke();
    }
    h.seen = now;
    if (document.hidden || !document.hasFocus()) { h.motion.lock(h.clock); h.clock+=15; return; }
    const b = p.buttonStatus;
    const pause = b.plus || b.minus;
    let struck = false;
    if (pause && !h.paused) this.pause();
    h.paused = pause;
    const ready = h.motion.ready;
    for (let k=0;k<3;k++) {
      const a = p.accelerometers[k];
      const g = p.gyroscopes[k];
      h.clock+=5;
      if (h.motion.sample([a.x.acc,a.y.acc,a.z.acc], g.map(axis => axis.dps),
        h.clock, this.threshold)) struck = true;
    }
    if (struck && !pause && now-(h.lastHit ?? -Infinity)>110) {
      h.hits++;
      h.lastHit = now;
      this.hit(h.side);
    }
    if (ready !== h.motion.ready) this.change();
    if (struck || now-(h.lastDisplay||0)>60) {
      h.lastDisplay = now;
      this.report(h);
    }
  }
  setVibration(value) {
    this.vibrate = value;
    for (const h of this.hands) if (h) {
      if (value) void h.rumble.arm();
      else void h.rumble.disarm();
    }
    this.change();
  }
  silence() {
    for (const h of this.hands) if (h) void h.rumble.disarm();
  }
  async drop(side, lost = false) {
    const h = this.hands[side];
    if (!h) return;
    this.closing.add(side);
    this.hands[side] = null;
    clearInterval(h.watch);
    if (h.input) h.device.removeEventListener('inputreport',h.input);
    if (h.onPacket) h.pad.removeEventListener('hidinput',h.onPacket);
    if (lost) {
      this.pause(true);
      this.error('Joy-Con ' + (side ? 'destro' : 'sinistro') + ' scollegato. Riconnettilo o continua con F e J.');
    }
    this.change();
    try {
      if (!h.device.opened) return;
      await Promise.race([h.rumble.disarm(),sleep(150)]);
      await Promise.race([h.pad.disableIMUMode().catch(()=>{}),sleep(150)]);
      await Promise.race([h.device.close().catch(()=>{}),sleep(400)]);
    } finally {
      this.closing.delete(side);
      this.change();
    }
  }
  close() { return Promise.all([this.drop(0),this.drop(1)]); }
}
