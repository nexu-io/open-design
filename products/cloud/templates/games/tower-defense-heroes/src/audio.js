const FANFARES = {
  wave: [[146.8, 0], [220, .12], [293.7, .24]],
  clear: [[392, 0], [493.9, .09], [659.3, .18]],
  upgrade: [[523.3, 0], [659.3, .06], [880, .12]],
  win: [[293.7, 0], [392, .13], [587.3, .26], [740, .41], [880, .55]],
  loss: [[196, 0], [164.8, .19], [110, .4]],
};

export class BattleAudio {
  muted = false;
  lastHit = 0;

  unlock() {
    if (this.muted) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    try {
      if (!this.context) {
        this.context = new Audio();
        this.bus = this.context.createGain();
        this.bus.gain.value = .24;
        const compressor = this.context.createDynamicsCompressor();
        this.bus.connect(compressor).connect(this.context.destination);
        const frames = Math.round(this.context.sampleRate * .3);
        this.noise = this.context.createBuffer(1, frames, this.context.sampleRate);
        const samples = this.noise.getChannelData(0);
        for (let i = 0; i < frames; i += 1) samples[i] = Math.random() * 2 - 1;
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      this.context = null;
    }
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.context) this.bus.gain.setTargetAtTime(muted ? .0001 : .24, this.context.currentTime, .025);
    if (!muted) this.unlock();
  }

  note(frequency, end, delay, length, volume, shape = 'triangle') {
    const t = this.context.currentTime + delay;
    const voice = this.context.createOscillator();
    const gain = this.context.createGain();
    voice.type = shape;
    voice.frequency.setValueAtTime(frequency, t);
    voice.frequency.exponentialRampToValueAtTime(end, t + length);
    gain.gain.setValueAtTime(.0001, t);
    gain.gain.exponentialRampToValueAtTime(volume, t + .012);
    gain.gain.exponentialRampToValueAtTime(.0001, t + length);
    voice.connect(gain).connect(this.bus);
    voice.start(t);
    voice.stop(t + length);
  }

  texture(frequency, duration, volume) {
    const t = this.context.currentTime;
    const noise = this.context.createBufferSource();
    const filter = this.context.createBiquadFilter();
    const gain = this.context.createGain();
    noise.buffer = this.noise;
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(frequency, t);
    filter.frequency.exponentialRampToValueAtTime(frequency * .4, t + duration);
    gain.gain.setValueAtTime(volume, t);
    gain.gain.exponentialRampToValueAtTime(.0001, t + duration);
    noise.connect(filter).connect(gain).connect(this.bus);
    noise.start(t);
    noise.stop(t + duration);
  }

  react({ type, kind }) {
    if (this.muted || this.context?.state !== 'running') return;
    if (FANFARES[type]) {
      for (const [pitch, delay] of FANFARES[type]) {
        this.note(pitch, pitch * .997, delay, .24, .22);
        this.note(pitch * 2, pitch * 1.994, delay + .008, .16, .075, 'sine');
      }
      return;
    }
    if (type === 'attack') {
      const now = this.context.currentTime;
      if (now - this.lastHit < .085) return;
      this.lastHit = now;
      if (kind === 'archer') {
        this.texture(2400, .095, .18);
        this.note(230, 118, 0, .073, .11);
      } else if (kind === 'mage') {
        this.note(510, 904, 0, .13, .17, 'sine');
        this.note(1200, 860, .027, .19, .09);
      } else {
        this.texture(880, .14, .24);
        this.note(143, 58, 0, .12, .28);
      }
    } else if (type === 'deploy') {
      this.note(220, 183, 0, .13, .27);
      this.note(587, 570, .05, .15, .14, 'sine');
    } else if (type === 'breach') {
      this.texture(480, .26, .35);
      this.note(92, 37, 0, .29, .47, 'sawtooth');
    } else if (type === 'defeat') {
      this.note(700, 1080, 0, .08, .065, 'sine');
    }
  }
}
