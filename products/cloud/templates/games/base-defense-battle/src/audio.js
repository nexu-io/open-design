export class OutpostAudio {
  constructor() {
    this.muted = false;
    this.lastShot = -Infinity;
  }

  arm() {
    try {
      if (!this.ctx) {
        const Audio = window.AudioContext || window.webkitAudioContext;
        if (!Audio) return;
        this.ctx = new Audio();
        this.output = this.ctx.createGain();
        this.output.gain.value = this.muted ? 0 : .38;
        this.output.connect(this.ctx.destination);
        this.noise = this.ctx.createBuffer(1, this.ctx.sampleRate * .45, this.ctx.sampleRate);
        const data = this.noise.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      }
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    } catch {
      // Audio can be unavailable in a preview iframe.
    }
  }

  mute(muted) {
    this.muted = muted;
    if (this.output) this.output.gain.setTargetAtTime(muted ? 0 : .38, this.ctx.currentTime, .018);
  }

  tone(start, from, to, length, volume, type = 'sine') {
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, start);
    osc.frequency.exponentialRampToValueAtTime(to, start + length);
    gain.gain.setValueAtTime(.001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + .008);
    gain.gain.exponentialRampToValueAtTime(.001, start + length);
    osc.connect(gain).connect(this.output);
    osc.start(start);
    osc.stop(start + length + .01);
  }

  burst(start, hz, length, volume, type = 'lowpass') {
    const source = this.ctx.createBufferSource();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    source.buffer = this.noise;
    filter.type = type;
    filter.frequency.setValueAtTime(hz, start);
    filter.frequency.exponentialRampToValueAtTime(hz * .38, start + length);
    gain.gain.setValueAtTime(volume, start);
    gain.gain.exponentialRampToValueAtTime(.001, start + length);
    source.connect(filter).connect(gain).connect(this.output);
    source.start(start);
    source.stop(start + length);
  }

  play(event) {
    if (this.muted || this.ctx?.state !== 'running') return;
    const t = this.ctx.currentTime;
    switch (event.kind) {
      case 'shot':
        if (t - this.lastShot < .071) break;
        this.lastShot = t;
        if (event.type === 'rocket') {
          this.burst(t, 1100, .18, .26);
          this.tone(t, 136, 44, .19, .15, 'triangle');
        } else {
          this.burst(t, 3100, .058, .22, 'bandpass');
          this.tone(t, 122, 54, .059, .13, 'square');
        }
        break;
      case 'kill':
      case 'breach':
      case 'strike': {
        const heavy = event.kind !== 'kill' || event.heavy;
        this.burst(t, heavy ? 950 : 1700, heavy ? .42 : .13, heavy ? .46 : .17);
        this.tone(t, heavy ? 79 : 126, heavy ? 24 : 49, heavy ? .36 : .15, heavy ? .33 : .12);
        break;
      }
      case 'incoming':
        this.tone(t, 330, 1150, .38, .11, 'triangle');
        this.burst(t, 2100, .36, .12, 'bandpass');
        break;
      case 'emp':
        this.tone(t, 740, 90, .43, .20, 'sawtooth');
        this.tone(t + .043, 1120, 180, .39, .14, 'triangle');
        break;
      case 'build':
      case 'resupply':
        this.burst(t, 3700, .075, .13, 'bandpass');
        this.tone(t + .03, 410, 410, .15, .12, 'triangle');
        this.tone(t + .10, 620, 620, .15, .10, 'triangle');
        break;
      case 'wave':
        for (let i = 0; i < (event.boss ? 3 : 2); i++) {
          this.tone(t + i * .17, event.boss ? 139 : 292, event.boss ? 138 : 294, .15, .13, 'triangle');
        }
        break;
      case 'win':
      case 'loss': {
        const notes = event.kind === 'win' ? [262, 330, 392, 523] : [220, 185, 130];
        notes.forEach((pitch, i) => this.tone(t + i * .15, pitch, pitch * .999, .35, .18, 'triangle'));
        break;
      }
    }
  }
}
