// The lagoon kit layers pitched wood, surf noise and short analog tones.
export class IslandAudio {
  constructor() {
    this.muted = false;
    this.last = {};
  }

  unlock() {
    try {
      if (!this.ctx) {
        const Audio = window.AudioContext || window.webkitAudioContext;
        if (!Audio) return;
        this.ctx = new Audio();
        this.bus = this.ctx.createGain();
        this.bus.gain.value = this.muted ? 0 : .45;
        this.bus.connect(this.ctx.destination);
        this.surf = this.ctx.createBuffer(1, this.ctx.sampleRate * .4, this.ctx.sampleRate);
        const data = this.surf.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      }
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    } catch {
      this.ctx = null;
    }
  }

  toggle() {
    this.muted = !this.muted;
    if (this.ctx && this.bus) this.bus.gain.setTargetAtTime(this.muted ? 0 : .45, this.ctx.currentTime, .018);
    return this.muted;
  }

  tone(start, end, length, volume, type = 'sine', delay = 0) {
    const ctx = this.ctx;
    const t = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(start, t);
    osc.frequency.exponentialRampToValueAtTime(end, t + length * .81);
    env.gain.setValueAtTime(.0001, t);
    env.gain.exponentialRampToValueAtTime(volume, t + .006);
    env.gain.exponentialRampToValueAtTime(.0001, t + length);
    osc.connect(env).connect(this.bus);
    osc.start(t);
    osc.stop(t + length);
  }

  spray(length, volume, frequency, type = 'bandpass') {
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const voice = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const env = ctx.createGain();
    voice.buffer = this.surf;
    filter.type = type;
    filter.frequency.setValueAtTime(frequency, t);
    filter.frequency.exponentialRampToValueAtTime(frequency * .32, t + length);
    env.gain.setValueAtTime(volume, t);
    env.gain.exponentialRampToValueAtTime(.0001, t + length);
    voice.connect(filter).connect(env).connect(this.bus);
    voice.start(t, Math.random() * .05);
    voice.stop(t + length);
  }

  motif(notes, step, length) {
    notes.forEach((note, i) => {
      this.tone(note, note * .99, length, .18, 'sine', i * step);
      this.tone(note * 2.02, note * 1.99, .069, .056, 'triangle', i * step);
    });
  }

  play(event) {
    if (!this.ctx || this.muted || this.ctx.state === 'closed') return;
    const now = this.ctx.currentTime;
    if (now - (this.last[event] ?? -1) < .045) return;
    this.last[event] = now;
    switch (event) {
      case 'shot': this.tone(189, 70, .073, .19, 'triangle'); this.spray(.093, .17, 3100); break;
      case 'hit': this.tone(610, 304, .049, .10, 'triangle'); break;
      case 'down': this.spray(.13, .21, 960); this.tone(260, 89, .13, .16); break;
      case 'flare': this.tone(389, 704, .14, .093, 'triangle'); break;
      case 'hurt': this.spray(.18, .26, 730, 'lowpass'); this.tone(139, 47, .27, .24); break;
      case 'pickup': this.tone(1046, 1320, .088, .09); break;
      case 'wave': this.motif([196, 294, 392], .108, .24); break;
      case 'upgrade': this.motif([392, 494, 587, 784], .088, .31); break;
      case 'chosen': this.motif([587, 880], .093, .22); break;
      case 'pulse':
        this.spray(.32, .5, 1080, 'lowpass');
        this.tone(105, 31, .35, .42, 'triangle');
        this.tone(690, 82, .29, .11, 'sine', .03);
        break;
      case 'victory': this.motif([392, 494, 587, 784, 988], .12, .31); break;
      case 'loss': this.motif([330, 294, 196], .18, .31); this.spray(.32, .18, 540, 'lowpass'); break;
    }
  }
}
