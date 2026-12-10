export async function observeHorn(page) {
  await page.addInitScript(() => {
    window.hornPulses = [];
    const recordings = new WeakMap();
    const { start, stop } = OscillatorNode.prototype;
    OscillatorNode.prototype.start = function (time) {
      const pulse = { time, visual: document.querySelector('.twin-claxon')?.hidden === false, stops: [] };
      recordings.set(this, pulse);
      window.hornPulses.push(pulse);
      this.addEventListener('ended', () => { pulse.ended = true; }, { once: true });
      return start.call(this, time);
    };
    OscillatorNode.prototype.stop = function (time) {
      recordings.get(this)?.stops.push(time ?? this.context.currentTime);
      return stop.call(this, time);
    };
  });
}

export const readHorn = page => page.evaluate(() => window.hornPulses);
