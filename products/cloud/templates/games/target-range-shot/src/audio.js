// The click and short springy plate resonance are synthesized independently.
export class RangeAudio {
  enabled = true;

  unlock() {
    if (!this.enabled) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    try {
      if (!this.ctx) {
        this.ctx = new Audio();
        this.noise = this.ctx.createBuffer(1, Math.floor(this.ctx.sampleRate * .12), this.ctx.sampleRate);
        const data = this.noise.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length) ** 2;
        this.master = this.ctx.createGain();
        this.master.gain.value = .52;
        this.master.connect(this.ctx.destination);
      }
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    } catch {
      this.enabled = false;
    }
  }

  tone(time, from, to, length, volume, type = 'sine') {
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, time);
    osc.frequency.exponentialRampToValueAtTime(to, time + length);
    gain.gain.setValueAtTime(volume, time);
    gain.gain.exponentialRampToValueAtTime(.0001, time + length);
    osc.connect(gain).connect(this.master);
    osc.start(time);
    osc.stop(time + length);
  }

  shot({ ring, streak }) {
    this.unlock();
    if (!this.enabled || !this.ctx || !this.noise) return;
    const time = this.ctx.currentTime;
    const snap = this.ctx.createBufferSource();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    snap.buffer = this.noise;
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(2250, time);
    filter.frequency.exponentialRampToValueAtTime(450, time + .10);
    filter.Q.value = .82;
    gain.gain.value = .62;
    snap.connect(filter).connect(gain).connect(this.master);
    snap.start(time);
    this.tone(time, 135, 46, .09, .25, 'triangle');
    if (ring) {
      const pitch = ring === 10 ? 760 + Math.min(streak, 7) * 48 : 330 + ring * 24;
      this.tone(time + .036, pitch, pitch * .96, .21, .18, 'triangle');
      this.tone(time + .038, pitch * 2.77, pitch * 2.69, .13, .085);
      if (ring === 10) this.tone(time + .09, pitch * 1.5, pitch * 1.47, .25, .14);
    }
  }

  toggle() {
    this.enabled = !this.enabled;
    if (this.master) this.master.gain.value = this.enabled ? .52 : 0;
    if (this.enabled) this.unlock();
    return this.enabled;
  }
}
