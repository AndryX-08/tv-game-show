import { JoyConLeft, JoyConRight } from './joy-con-webhid.js';
import { ShortRumble } from './rumble.js';

// Raw per-sample values in g and degrees/s. The library's "actual" fields
// have already been multiplied by a time interval. Keep the three samples.
export class Motion {
  constructor() { this.reset(); }
  reset() {
    this.samples = this.noise = this.quiet = this.down = 0;
    this.base = [0,0,0];
    this.armed = false;
    this.g = this.spin = 0;
    this.last = -Infinity;
    this.direction = '';
  }
  get ready() { return this.samples >= 100; }
  sample(a, omega, ms, threshold) {
    this.spin = Math.hypot(...omega);
    const norm = Math.hypot(...a);
    if (!Number.isFinite(norm + this.spin)) { this.reset(); return false; }
    if (!this.ready) {
      // Only learn gravity and sensor noise from half a second at rest.
      if (norm < .80 || norm > 1.20 || this.spin > 28 ||
          (this.samples && Math.hypot(...a.map((v,k)=>v-this.base[k])) > .13)) {
        this.reset();
        return false;
      }
      this.samples++;
      for (let k=0;k<3;k++) {
        const d=a[k]-this.base[k];
        this.base[k] += d/this.samples;
        this.noise += d*(a[k]-this.base[k]);
      }
      this.armed = this.ready;
      return false;
    }
    const linear = a.map((v,k)=>v-this.base[k]);
    this.g = Math.hypot(...linear);
    const gravity = Math.hypot(...this.base);
    if (gravity < .55) { this.reset(); return false; }
    // Resting specific force points up in sensor coordinates, even if the
    // Joy-Con is inverted. A strike unloads that axis, then brakes at the bottom.
    const vertical = linear.reduce((sum,v,i)=>sum + v*this.base[i],0)/gravity;
    const floor = Math.max(.19, 5*Math.sqrt(this.noise/this.samples), .32*threshold);
    const resting = Math.abs(norm-gravity)<.15 && this.spin<75;
    if (resting && !this.down) {
      for (let i=0;i<3;i++) this.base[i]+=.075*linear[i];
    }
    if (!this.armed) {
      this.quiet = resting && this.g < .21 ? this.quiet+1 : 0;
      if (this.quiet>=8 && ms-this.last>=175) this.armed=true;
      return false;
    }
    if (this.down && (ms-this.begin>230 || ms-this.prev>40)) {
      this.lock(ms);
      return false;
    }
    this.prev=ms;
    if (vertical < -floor && -vertical > .65*this.g && (norm<gravity-.10 || vertical< -1.35)) {
      if (!this.down) this.begin=ms;
      this.down++;
    } else if (this.down<3) {
      this.down=0;
      // Do not mistake deceleration of an upward lift for a downstroke.
      if (vertical > .48 || this.spin>320 || this.g>1.3) this.lock(ms);
    } else if (vertical > Math.max(.28,.50*threshold) && vertical > .53*this.g) {
      if (ms-this.begin<15) return false;
      this.direction = 'Giù';
      this.lock(ms);
      return true;
    }
    return false;
  }
  lock(ms) { this.armed=false; this.last=ms; this.quiet=this.down=0; }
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
    h.seen = now;
    if (document.hidden || !document.hasFocus()) { h.motion.lock(now); return; }
    const b = p.buttonStatus;
    const pause = b.plus || b.minus;
    let struck = false;
    if (pause && !h.paused) this.pause();
    h.paused = pause;
    const ready = h.motion.ready;
    for (let k=0;k<3;k++) {
      const a = p.accelerometers[k];
      const g = p.gyroscopes[k];
      if (h.motion.sample([a.x.acc,a.y.acc,a.z.acc], g.map(axis => axis.dps),
        now-(2-k)*5, this.threshold)) struck = true;
    }
    if (struck && !pause && now-(h.lastHit ?? -Infinity)>145) {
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
