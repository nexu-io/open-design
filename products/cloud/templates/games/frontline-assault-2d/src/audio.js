export class FieldAudio {
  constructor() {
    this.muted = false;
    this.lastShot = 0;
  }

  unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!this.context) {
      try {
        this.context = new Audio();
        this.master = this.context.createGain();
        this.master.gain.value = this.muted ? 0 : .36;
        this.master.connect(this.context.destination);
        this.noise = this.context.createBuffer(1, this.context.sampleRate / 2, this.context.sampleRate);
        const samples = this.noise.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      } catch {
        this.context = null;
        return;
      }
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  toggle() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.setTargetAtTime(this.muted ? 0 : .36, this.context.currentTime, .02);
  }

  envelope(source, time, duration, volume) {
    const gain = this.context.createGain();
    gain.gain.setValueAtTime(.0001, time);
    gain.gain.exponentialRampToValueAtTime(volume, time + .008);
    gain.gain.exponentialRampToValueAtTime(.0001, time + duration);
    source.connect(gain);
    gain.connect(this.master);
  }

  tone(time, start, end, duration, volume, wave = 'triangle') {
    const source = this.context.createOscillator();
    source.type = wave;
    source.frequency.setValueAtTime(start, time);
    source.frequency.exponentialRampToValueAtTime(end, time + duration);
    this.envelope(source, time, duration, volume);
    source.start(time);
    source.stop(time + duration);
  }

  grit(time, start, end, duration, volume, type = 'bandpass') {
    const source = this.context.createBufferSource();
    const filter = this.context.createBiquadFilter();
    source.buffer = this.noise;
    filter.type = type;
    filter.frequency.setValueAtTime(start, time);
    filter.frequency.exponentialRampToValueAtTime(end, time + duration);
    source.connect(filter);
    this.envelope(filter, time, duration, volume);
    source.start(time);
    source.stop(time + duration);
  }

  play(events) {
    if (this.context?.state !== 'running' || this.muted) return;
    const t = this.context.currentTime;
    for (const { type, heavy, combo } of events) {
      switch (type) {
        case 'start':
        case 'wave':
          this.tone(t, 185, 185, .16, .14, 'square');
          this.tone(t + .18, 277, 277, .25, .13, 'square');
          break;
        case 'select': this.tone(t, 410, 711, .06, .07); break;
        case 'deny': this.tone(t, 190, 103, .13, .12, 'square'); break;
        case 'deploy':
          this.grit(t, 850, 320, .18, .29);
          this.tone(t + .034, 260, 117, .13, .24);
          break;
        case 'shot':
          if (t - this.lastShot < .068) break;
          this.lastShot = t;
          this.grit(t, heavy ? 1040 : 1850, 460, heavy ? .098 : .056, heavy ? .38 : .29);
          this.tone(t, heavy ? 99 : 156, 54, .06, .16, 'sine');
          break;
        case 'lob': this.tone(t, 370, 540, .17, .10, 'sine'); break;
        case 'flyover':
          this.grit(t, 830, 180, .45, .35, 'lowpass');
          this.tone(t, 290, 92, .49, .28, 'sawtooth');
          break;
        case 'grenade':
        case 'airstrike':
        case 'breach':
          this.grit(t, 1200, 92, .42, .65, 'lowpass');
          this.tone(t, type === 'airstrike' ? 61 : 87, 32, .39, .56, 'sine');
          break;
        case 'defeat':
          if (combo > 1) this.tone(t, 350 + Math.min(8, combo) * 54, 286 + combo * 44, .14, .09);
          break;
        case 'regroup': this.tone(t, 240, 180, .3, .15); break;
        case 'win':
          [220, 277, 330, 440].forEach((pitch, i) => this.tone(t + i * .12, pitch, pitch, .31, .18));
          break;
        case 'loss':
          this.tone(t, 177, 82, .46, .23);
          this.tone(t + .17, 110, 45, .41, .2, 'sine');
          break;
      }
    }
  }
}
