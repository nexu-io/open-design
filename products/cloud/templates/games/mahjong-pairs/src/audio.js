const NOTES = [294, 330, 392, 440, 523, 587];

export class TileAudio {
  enabled = true;

  unlock() {
    if (!this.enabled || typeof AudioContext !== 'function') return;
    if (!this.context) {
      try {
        this.context = new AudioContext();
      } catch {
        return;
      }
      const ctx = this.context;
      this.out = ctx.createGain();
      this.out.gain.value = .44;
      this.out.connect(ctx.destination);
      this.grain = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * .17), ctx.sampleRate);
      const samples = this.grain.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  ring(at, pitch, volume, decay, type = 'sine') {
    const ctx = this.context;
    const wave = ctx.createOscillator();
    const envelope = ctx.createGain();
    wave.type = type;
    wave.frequency.setValueAtTime(pitch * 1.013, at);
    wave.frequency.exponentialRampToValueAtTime(pitch, at + .026);
    envelope.gain.setValueAtTime(.0001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + .005);
    envelope.gain.exponentialRampToValueAtTime(.0001, at + decay);
    wave.connect(envelope).connect(this.out);
    wave.start(at);
    wave.stop(at + decay);
  }

  scrape(at, color, volume, decay) {
    const ctx = this.context;
    const source = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const envelope = ctx.createGain();
    source.buffer = this.grain;
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(color, at);
    filter.frequency.exponentialRampToValueAtTime(color * .47, at + decay);
    filter.Q.value = .7;
    envelope.gain.setValueAtTime(volume, at);
    envelope.gain.exponentialRampToValueAtTime(.0001, at + decay);
    source.connect(filter).connect(envelope).connect(this.out);
    source.start(at);
    source.stop(at + decay);
  }

  ceramic(at, pitch, weight) {
    this.ring(at, pitch, weight, .11, 'triangle');
    this.ring(at, pitch * 2.71, weight * .33, .052);
    this.scrape(at, pitch * 4, weight * .43, .023);
  }

  event({ type, tile, combo }) {
    const ctx = this.context;
    if (!this.enabled || ctx?.state !== 'running') return;
    const at = ctx.currentTime + .007;
    if (type === 'tap') this.ceramic(at, 470 + (tile.charCodeAt(0) % 7) * 43, .075);
    if (type === 'slide') {
      this.scrape(at, 470, .24, .14);
      this.ceramic(at + .10, 335, .12);
    }
    if (type === 'pair') {
      const note = NOTES[Math.min(NOTES.length - 1, combo - 1)];
      this.ceramic(at, 640, .18);
      this.ring(at + .035, note, .13, .18);
      this.ring(at + .09, note * 1.5, .10, .22);
    }
    if (type === 'shuffle') {
      for (let i = 0; i < 6; i++) this.ceramic(at + .035 * i, 430 + (i % 3) * 77, .11);
      this.scrape(at, 1050, .20, .16);
    }
    if (type === 'hint') this.ring(at, 784, .08, .15);
    if (type === 'victory') [392, 523, 587, 784].forEach((pitch, i) => this.ring(at + .16 + i * .085, pitch, .15, .35));
    if (type === 'gameover') [370, 294, 220].forEach((pitch, i) => this.ring(at + i * .08, pitch, .09, .24, 'triangle'));
  }
}
