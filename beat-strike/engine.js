export const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
export const levels = [
  { name: 'Facile', window: .195, lead: 2.45 },
  { name: 'Normale', window: .155, lead: 1.9 },
  { name: 'Esperto', window: .120, lead: 1.42 },
];

// Each character is an eighth note. X is a chord that requires two independent hits.
const bars = [
  ['L...R...', 'R...L...', 'L...L...', 'R...R...', 'L...R...', 'L.R.L...', 'R.L.R...', 'X.......'],
  ['L.R.L.R.', 'R.L.R.L.', 'L.L.R.R.', 'L.R.X...', 'R.L.R.L.', 'R.R.L.L.', 'L.R.L.R.', 'X...R.L.'],
  ['L.R.LR.L', 'R.L.R.L.', 'LR.LR.L.', 'R.L.X...', 'R.L.RL.R', 'L.R.L.R.', 'LRLRLRLR', 'X...X...'],
];

export function chart(duration, bpm, phase, level) {
  const beat = 60 / bpm;
  const notes = [];
  const first = phase + Math.max(0, Math.ceil((1.8 - phase) / (4 * beat))) * 4 * beat;
  const add = (time, side) => {
    // At fast tempos keep individual hand movements physically separated.
    if (notes.slice(-3).some(n => n.side === side && time - n.time < .235)) return;
    notes.push({ time, side, done: false });
  };
  for (let b = 0; first + 4*b*beat < duration - .48; b++) {
    const pattern = bars[level][b % 8];
    const flip = Math.floor(b / 8) % 2;
    for (let i = 0; i < 8; i++) {
      const time = first + (4*b + i/2)*beat;
      if (time > duration - .48) break;
      if (pattern[i] === 'L' || pattern[i] === 'X') add(time, flip);
      if (pattern[i] === 'R' || pattern[i] === 'X') add(time, 1-flip);
    }
  }
  return notes;
}

// Integrate speed so a tempo change never makes a visible block jump.
export function distance(time, now, duration, level) {
  const x = t => t + .18*Math.max(0, t-duration/3) + .20*Math.max(0, t-2*duration/3);
  return (x(time) - x(now)) / levels[level].lead;
}

export class Round {
  constructor(notes, level) {
    this.notes = notes;
    this.level = level;
    this.window = levels[level].window;
    this.perfect = this.good = this.misses = this.extra = 0;
    this.score = this.combo = this.maxCombo = this.cursor = 0;
  }
  get multiplier() { return Math.min(4, 1 + Math.floor(this.combo / 8)); }
  get accuracy() {
    return Math.round(100*(this.perfect + .65*this.good) /
      Math.max(1, this.perfect + this.good + this.misses + this.extra));
  }
  expire(now, onMiss) {
    while (this.cursor < this.notes.length) {
      const n = this.notes[this.cursor];
      if (!n.done && now <= n.time + this.window) break;
      if (!n.done) {
        this.misses++;
        this.combo = 0;
        n.done = true;
        onMiss?.(n.side);
      }
      this.cursor++;
    }
  }
  hit(side, now, onMiss) {
    this.expire(now, onMiss);
    let note;
    for (let i = this.cursor; i < this.notes.length; i++) {
      const n = this.notes[i];
      if (n.time > now + this.window) break;
      if (!n.done && n.side === side &&
          (!note || Math.abs(n.time-now) < Math.abs(note.time-now))) note = n;
    }
    if (!note) {
      if (now < this.notes[0].time - this.window || now > this.notes.at(-1).time + this.window) return;
      this.extra++;
      this.combo = 0;
      return { label: 'Fuori tempo', ok: false };
    }
    note.done = true;
    const delta = now-note.time;
    const exact = Math.abs(delta) <= this.window * .48;
    if (exact) this.perfect++; else this.good++;
    this.combo++;
    this.maxCombo = Math.max(this.combo, this.maxCombo);
    this.score += this.multiplier * (exact ? 100 : 65);
    return { label: exact ? 'Perfetto' : 'Bene', ok: true, delta };
  }
}

// Estimate a constant tempo and phase for locally selected files. Detect attacks
// across bass and full-band energy, then refine the beat grid over the full clip.
export function estimateGrid(buffer) {
  const audio = buffer.getChannelData(0);
  // At 44.1 kHz a 5 ms window spans 220.5 samples. Rounding the length
  // once would bias the correlation at multiples of the beat. Round the
  // absolute boundaries instead so cumulative timing error stays below 1 sample.
  const rate = 200;
  const step = buffer.sampleRate / rate;
  const size = Math.floor(Math.min(buffer.length, buffer.sampleRate * 95) / step);
  const env = new Float32Array(size);
  const attack = new Float32Array(size);
  const alpha = 1 - Math.exp(-2 * Math.PI * 135 / buffer.sampleRate);
  let low = 0, power = 0;
  for (let i = 0; i < size; i++) {
    let v = 0;
    const from = Math.round(i*step), to = Math.round((i+1)*step);
    for (let k=from; k<to; k++) {
      low += alpha*(audio[k]-low);
      v += low*low + .22*audio[k]*audio[k];
    }
    env[i] = Math.sqrt(v/(to-from));
  }
  // Suppress pitch cycles in the bass before looking for sharp transients.
  const smooth = i => ((env[i-1] || 0) + 2*(env[i] || 0) + (env[i+1] || 0)) / 4;
  for (let i=0; i<size; i++) {
    attack[i] = Math.max(0, smooth(i) - smooth(i-3));
    power += attack[i]**2;
  }
  if (power < .002) return { bpm: 120, phase: 0, uncertain: true };
  const similarity = shift => {
    let sum = 0;
    for (let j = shift; j<size; j++) sum += attack[j]*attack[j-shift];
    return sum/power;
  };
  let best = -1, lag = 0;
  for (let t = Math.ceil(60*rate/180); t <= 60*rate/78; t++) {
    const score = similarity(t) + .5*similarity(t*2) + .25*similarity(t*4);
    if (score > best) { lag = t; best = score; }
  }
  let max = -1, bpm = 120, phase = 0;
  const center = 60*rate/lag;
  for (let k = Math.round(center*10)-19; k <= Math.round(center*10)+19; k++) {
    const period = 600*rate/k;
    const slots = new Float32Array(100);
    for (let j=0; j<size; j++) slots[Math.floor((j%period)*100/period)] += attack[j];
    for (let j=0; j<100; j++) {
      let strength = 0;
      for (let n=-4; n<=4; n++) strength += slots[(j+100+n)%100]*(5-Math.abs(n));
      if (strength > max) {
        max = strength;
        bpm = k/10;
        phase = j/100 * 60/bpm;
      }
    }
  }
  return { bpm, phase, uncertain: best < .35 };
}

export function median(list) {
  const a = [...list].sort((a,b) => a-b);
  return (a[Math.floor(a.length/2)] + a[Math.floor((a.length-1)/2)])/2;
}
