export class PoolAudio {
  enabled = true;

  unlock() {
    if (!this.enabled || !window.AudioContext) return;
    try {
      if (!this.ctx) {
        this.ctx = new AudioContext();
        this.master = this.ctx.createGain();
        this.master.gain.value = .42;
        this.master.connect(this.ctx.destination);
        const length = Math.floor(this.ctx.sampleRate * .16);
        this.noise = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
        const samples = this.noise.getChannelData(0);
        for (let i = 0; i < length; i++) samples[i] = Math.random() * 2 - 1;
      }
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    } catch {
      this.enabled = false;
    }
  }

  setEnabled(enabled) {
    this.enabled = enabled;
    if (enabled) this.unlock();
    if (this.master) this.master.gain.value = this.enabled ? .42 : 0;
  }

  tap(time, frequency, duration, volume, type = 'sine', end = frequency) {
    const wave = this.ctx.createOscillator(), gain = this.ctx.createGain();
    wave.type = type;
    wave.frequency.setValueAtTime(frequency, time);
    wave.frequency.exponentialRampToValueAtTime(end, time + duration);
    gain.gain.setValueAtTime(.0001, time);
    gain.gain.exponentialRampToValueAtTime(Math.max(.0002, volume), time + .002);
    gain.gain.exponentialRampToValueAtTime(.0001, time + duration);
    wave.connect(gain).connect(this.master);
    wave.start(time);
    wave.stop(time + duration + .008);
  }

  knock(time, tone, resonance, length, volume) {
    const grain = this.ctx.createBufferSource(), filter = this.ctx.createBiquadFilter(), gain = this.ctx.createGain();
    grain.buffer = this.noise;
    filter.type = 'bandpass';
    filter.frequency.value = tone;
    filter.Q.value = resonance;
    gain.gain.setValueAtTime(volume, time);
    gain.gain.exponentialRampToValueAtTime(.0001, time + length);
    grain.connect(filter).connect(gain).connect(this.master);
    grain.start(time);
    grain.stop(time + length);
  }

  play({ type, strength = 1 }) {
    if (!this.enabled || this.ctx?.state !== 'running') return;
    const now = this.ctx.currentTime;
    if (type === 'strike') {
      this.knock(now, 1220, .75, .065, .37 + strength * .4);
      this.tap(now, 227, .056, .12 + strength * .15, 'triangle', 126);
    } else if (type === 'clack') {
      this.knock(now, 3700, 2.1, .029, strength * .78);
      this.tap(now, 1260, .025, strength * .35, 'sine', 890);
    } else if (type === 'rail') {
      this.knock(now, 370, 1.6, .063, strength * .36);
    } else if (type === 'pot' || type === 'scratch') {
      this.knock(now, 750, 1.3, .095, .48);
      this.tap(now + .023, 176, .13, .37, 'triangle', 68);
      if (type === 'pot') this.tap(now + .069, 392 * 2 ** ((strength - 1) / 6), .25, .24, 'sine');
      else this.tap(now + .05, 186, .23, .23, 'triangle', 82);
    } else if (type === 'victory' || type === 'gameover' || type === 'tiebreak') {
      const notes = type === 'victory' ? [392, 494, 587, 784] : type === 'tiebreak' ? [330, 440, 523] : [392, 330, 262];
      notes.forEach((note, i) => this.tap(now + i * .105, note, .39, i === notes.length - 1 ? .29 : .21, 'triangle'));
    }
  }
}
