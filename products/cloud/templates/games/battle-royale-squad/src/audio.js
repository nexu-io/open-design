export class BlitzAudio {
  constructor() {
    this.enabled = true;
    this.context = null;
    this.lastRivalShot = -1;
  }

  unlock() {
    if (!this.enabled) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!this.context) {
      try {
        this.context = new Audio();
        this.mix = this.context.createGain();
        this.mix.gain.value = .38;
        this.mix.connect(this.context.destination);
        const count = Math.floor(this.context.sampleRate * .28);
        this.noiseBuffer = this.context.createBuffer(1, count, this.context.sampleRate);
        const samples = this.noiseBuffer.getChannelData(0);
        for (let i = 0; i < count; i++) samples[i] = Math.random() * 2 - 1;
      } catch {
        this.context = null;
        return;
      }
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  toggle() {
    this.enabled = !this.enabled;
    if (this.mix) this.mix.gain.setTargetAtTime(this.enabled ? .38 : 0, this.context.currentTime, .015);
    if (this.enabled) {
      this.unlock();
      this.sound({ type: 'loot' });
    }
    return this.enabled;
  }

  tone(from, to, duration, gain, shape = 'sine', delay = 0) {
    const ctx = this.context;
    const start = ctx.currentTime + delay;
    const oscillator = ctx.createOscillator();
    const envelope = ctx.createGain();
    oscillator.type = shape;
    oscillator.frequency.setValueAtTime(from, start);
    oscillator.frequency.exponentialRampToValueAtTime(to, start + duration);
    envelope.gain.setValueAtTime(.0001, start);
    envelope.gain.exponentialRampToValueAtTime(gain, start + .006);
    envelope.gain.exponentialRampToValueAtTime(.0001, start + duration);
    oscillator.connect(envelope).connect(this.mix);
    oscillator.start(start);
    oscillator.stop(start + duration + .01);
  }

  noise(frequency, duration, volume) {
    const ctx = this.context;
    const start = ctx.currentTime;
    const source = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const envelope = ctx.createGain();
    source.buffer = this.noiseBuffer;
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(frequency, start);
    filter.frequency.exponentialRampToValueAtTime(frequency * .28, start + duration);
    filter.Q.value = .8;
    envelope.gain.setValueAtTime(volume, start);
    envelope.gain.exponentialRampToValueAtTime(.0001, start + duration);
    source.connect(filter).connect(envelope).connect(this.mix);
    source.start(start);
    source.stop(start + duration);
  }

  sound(event) {
    if (!this.enabled || !this.context || this.context.state !== 'running') return;
    switch (event.type) {
      case 'shot':
        if (event.friendly) {
          this.noise(event.color === '#d7a1ff' ? 3300 : 2000, .10, .26);
          this.tone(148, 46, .11, .26, 'triangle');
          this.tone(1100, 480, .032, .046, 'square', .022);
        } else if (this.context.currentTime - this.lastRivalShot > .08) {
          this.noise(1130, .075, .13);
          this.tone(97, 45, .07, .09, 'triangle');
          this.lastRivalShot = this.context.currentTime;
        }
        break;
      case 'impact':
        if (event.actor && event.friendly) this.tone(470, 195, .062, .13, 'triangle');
        break;
      case 'damage':
        this.noise(625, .13, .24);
        this.tone(108, 39, .15, .22);
        break;
      case 'loot':
        this.tone(472, 698, .13, .13, 'triangle');
        this.tone(698, 1048, .16, .13, 'triangle', .075);
        break;
      case 'kill':
        this.tone(258, 384, .12, .14, 'triangle');
        this.tone(514, 686, .16, .10, 'sine', .048);
        break;
      case 'ring':
        this.tone(176, 158, .24, .13, 'triangle');
        this.tone(176, 148, .26, .15, 'triangle', .29);
        break;
      case 'drop':
        this.noise(470, .23, .22);
        this.tone(76, 38, .28, .22, 'triangle');
        this.tone(442, 584, .14, .11, 'sine', .17);
        break;
      case 'victory':
        [262, 392, 523, 659, 784].forEach((pitch, i) => this.tone(pitch, pitch * 1.012, .42, .13, 'triangle', i * .085));
        this.tone(131, 131, .7, .18, 'sine', .15);
        break;
      case 'gameover':
        this.noise(356, .26, .19);
        [220, 165, 110].forEach((pitch, i) => this.tone(pitch, pitch * .88, .35, .18, 'triangle', i * .15));
        break;
    }
  }
}
