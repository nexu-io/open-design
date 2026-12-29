const NOTE = { d: 146.83, f: 174.61, a: 220, c: 261.63, high: 293.66 };

export class BattleAudio {
  constructor() {
    this.muted = false;
  }

  arm() {
    if (this.muted) return;
    try {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      if (!this.context) {
        this.context = new Audio();
        this.master = this.context.createGain();
        this.master.gain.value = .52;
        this.master.connect(this.context.destination);
        this.noise = this.context.createBuffer(1, Math.round(this.context.sampleRate*.24), this.context.sampleRate);
        const samples = this.noise.getChannelData(0);
        for (let i=0; i<samples.length; i++) samples[i] = Math.random()*2-1;
      }
      if (this.context.state !== 'running') this.context.resume().catch(() => {});
    } catch {
      // Audio can be unavailable in embedded or restricted previews.
    }
  }

  mute() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.setTargetAtTime(this.muted ? 0 : .52,this.context.currentTime,.02);
    if (!this.muted) this.arm();
    return this.muted;
  }

  voice(hz, length, volume, delay = 0, end = hz, type = 'sine') {
    const { context } = this;
    const time = context.currentTime + delay;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(hz,time);
    oscillator.frequency.exponentialRampToValueAtTime(end,time+length);
    gain.gain.setValueAtTime(.0001,time);
    gain.gain.exponentialRampToValueAtTime(volume,time+Math.min(.026,length/4));
    gain.gain.exponentialRampToValueAtTime(.0001,time+length);
    oscillator.connect(gain).connect(this.master);
    oscillator.start(time);
    oscillator.stop(time+length);
  }

  grit(hz, span, volume) {
    const { context } = this;
    const time = context.currentTime;
    const noise = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const gain = context.createGain();
    noise.buffer = this.noise;
    filter.type = 'bandpass';
    filter.frequency.value = hz;
    filter.Q.value = .85;
    gain.gain.setValueAtTime(volume,time);
    gain.gain.exponentialRampToValueAtTime(.0001,time+span);
    noise.connect(filter).connect(gain).connect(this.master);
    noise.start(time);
    noise.stop(time+span);
  }

  play(kind) {
    if (this.muted || this.context?.state !== 'running') return;
    if (kind === 'horn' || kind === 'victory' || kind === 'defeat') {
      const phrase = kind === 'victory' ? [NOTE.d,NOTE.f,NOTE.a,NOTE.high]
        : kind === 'defeat' ? [NOTE.a,NOTE.f,NOTE.d] : [NOTE.d,NOTE.a,NOTE.high];
      phrase.forEach((hz,i) => {
        this.voice(hz,.42,.14,i*.15,hz*.993,'triangle');
        this.voice(hz*2,.46,.035,i*.15+.025);
        this.voice(hz*.5,.38,.065,i*.15);
      });
    } else if (kind === 'hit' || kind === 'fall') {
      this.grit(kind === 'hit' ? 2800 : 460,.13,.16);
      this.voice(117,.16,.14,0,49,'triangle');
      if (kind === 'hit') this.voice(836,.19,.045,0,680);
    } else if (['spell','guard','bolt'].includes(kind)) {
      const root = kind === 'guard' ? NOTE.d : NOTE.a;
      [2,3,4.02,6].forEach((harmonic,i) => this.voice(root*harmonic,.30,.051,i*.035,root*harmonic*1.08));
      if (kind !== 'guard') this.grit(1330,.20,.08);
    } else if (kind === 'move' || kind === 'round') {
      this.voice(kind === 'move' ? 135 : NOTE.c,.12,.075,0,kind === 'move' ? 68 : NOTE.high,'triangle');
      if (kind === 'move') this.grit(540,.09,.09);
    }
  }
}
