const NOTES = [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.66, 1318.51];

// Short bell partials and filtered air give drops and merges different textures.
export class CloudAudio {
  context = null;
  muted = false;

  unlock() {
    if (this.muted) return;
    try {
      if (!this.context) {
        this.context = new AudioContext();
        this.air = this.context.createBuffer(1, Math.floor(this.context.sampleRate * .18), this.context.sampleRate);
        const data = this.air.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      this.context = null;
    }
  }

  bell(time, frequency, length, volume, bend = 1) {
    const context = this.context;
    for (const [ratio, strength, decay] of [[1, 1, 1], [2.01, .19, .62], [3.98, .075, .31]]) {
      const oscillator = context.createOscillator();
      const envelope = context.createGain();
      oscillator.frequency.setValueAtTime(frequency * ratio, time);
      oscillator.frequency.exponentialRampToValueAtTime(frequency * ratio * bend, time + length * decay);
      envelope.gain.setValueAtTime(.0001, time);
      envelope.gain.exponentialRampToValueAtTime(volume * strength, time + .014);
      envelope.gain.exponentialRampToValueAtTime(.0001, time + length * decay);
      oscillator.connect(envelope).connect(context.destination);
      oscillator.start(time);
      oscillator.stop(time + length * decay);
    }
  }

  puff(time, frequency, volume) {
    const context = this.context;
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    source.buffer = this.air;
    filter.type = 'bandpass';
    filter.Q.value = .9;
    filter.frequency.setValueAtTime(frequency, time);
    filter.frequency.exponentialRampToValueAtTime(frequency * .49, time + .12);
    envelope.gain.setValueAtTime(.0001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + .021);
    envelope.gain.exponentialRampToValueAtTime(.0001, time + .15);
    source.connect(filter).connect(envelope).connect(context.destination);
    source.start(time);
  }

  play(event) {
    if (this.muted || this.context?.state !== 'running') return;
    const time = this.context.currentTime + .008;
    if (event.type === 'land') {
      this.puff(time, 640, .13);
      this.bell(time, 235 + event.column * 28, .14, .055, .75);
    } else if (event.type === 'merge') {
      const step = Math.min(NOTES.length - 1, Math.log2(event.value) - 2 + event.chain - 1);
      this.puff(time, 1700 + step * 140, .075);
      this.bell(time, NOTES[step], .3, .10);
      this.bell(time + .048, NOTES[step] * 1.5, .28, .052);
    } else if (event.type === 'start' || event.type === 'victory') {
      const phrase = event.type === 'start' ? [0, 2, 3] : [0, 2, 3, 5, 7];
      phrase.forEach((note, i) => this.bell(time + i * .083, NOTES[note], .38, .069));
    } else if (event.type === 'gameover') {
      this.bell(time, 392, .26, .055);
      this.bell(time + .14, 261.63, .36, .055);
    } else if (event.type === 'blocked') {
      this.puff(time, 440, .11);
    }
  }
}
