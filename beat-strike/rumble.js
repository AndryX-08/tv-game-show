// The driver's rumble() sets a motor state. It has no duration parameter.
// Keep the cut-off independent of report delivery and of the input frame rate.
export class ShortRumble {
  constructor(pad, onError = console.warn) {
    this.pad = pad;
    this.onError = onError;
    this.enabled = false;
    this.busy = false;
    this.last = -Infinity;
    this.generation = 0;
  }

  async arm() {
    if (this.enabled || this.arming) return;
    const generation = ++this.generation;
    this.arming = true;
    try {
      await this.pad.enableVibration();
      if (generation === this.generation) this.enabled = true;
    } catch (error) {
      this.onError(error);
      void this.disarm();
    } finally {
      this.arming = false;
    }
  }

  pulse() {
    const now = performance.now();
    if (!this.enabled || this.busy || now - this.last < 140) return;
    this.last = now;
    this.busy = true;
    const generation = ++this.generation;
    this.timer = setTimeout(() => this.stop(), 45);
    this.pad.rumble(160, 320, 0.18).then(() => {
      // If the write itself finished late, send the neutral packet again.
      if (this.generation !== generation) return this.neutral();
    }).catch((error) => {
      this.onError(error);
      if (this.enabled) void this.disarm();
    }).finally(() => { this.busy = false; });
  }

  neutral() {
    return this.pad.rumble(160, 320, 0);
  }

  stop() {
    if (this.timer == null) return;
    clearTimeout(this.timer);
    this.timer = null;
    ++this.generation;
    this.neutral().catch((error) => {
      this.onError(error);
      if (this.enabled) void this.disarm();
    });
  }

  disarm() {
    clearTimeout(this.timer);
    this.timer = null;
    ++this.generation;
    this.enabled = false;
    // Issue both writes immediately, even when the page is going away.
    return Promise.allSettled([this.neutral(), this.pad.disableVibration()])
      .then((results) => {
        for (const result of results) {
          if (result.status === 'rejected') this.onError(result.reason);
        }
      });
  }
}

// A held button appears in every 0x30 packet. Only act on a new press.
// Stop wins over start, even if both controls are pressed at the same time.
export function demoButtons(pad, rumble, visible) {
  let previous = {};
  return (buttons) => {
    const down = (...keys) => keys.some((key) => buttons[key]);
    const pressed = (...keys) =>
      down(...keys) && !keys.some((key) => previous[key]);
    if (visible()) {
      if (pressed('a', 'up')) pad.blinkLED(0).catch(console.warn);
      if (pressed('b', 'down')) pad.setLED(0).catch(console.warn);
      if (pressed('x', 'right')) pad.resetLED(0).catch(console.warn);
      if (pressed('home')) pad.setHomeLEDPattern(5, 1, 15, []).catch(console.warn);
      if (!down('y', 'left') || down('x', 'right')) rumble.stop();
      else if (pressed('y', 'left')) rumble.pulse();
    }
    previous = buttons;
  };
}
