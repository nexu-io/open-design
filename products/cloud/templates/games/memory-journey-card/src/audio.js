const NOTES = [392, 440, 493.88, 523.25, 587.33, 659.25];

export class PostcardAudio {
  enabled = true;

  unlock() {
    if (!this.enabled || !window.AudioContext) return;
    try {
      this.context ??= new AudioContext();
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      // Audio is optional on devices that restrict playback.
    }
  }

  play(event) {
    const context = this.context;
    if (!this.enabled || context?.state !== 'running') return;
    const now = context.currentTime;
    if (event.type === 'flip') {
      const length = Math.floor(context.sampleRate * .08);
      const buffer = context.createBuffer(1, length, context.sampleRate);
      const samples = buffer.getChannelData(0);
      for (let i = 0; i < length; i++) samples[i] = (Math.random() * 2 - 1) * Math.sin(Math.PI * i / length) ** 3;
      const paper = context.createBufferSource();
      const filter = context.createBiquadFilter();
      const volume = context.createGain();
      paper.buffer = buffer;
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(3400, now);
      filter.frequency.exponentialRampToValueAtTime(850, now + .08);
      volume.gain.value = .105;
      paper.connect(filter).connect(volume).connect(context.destination);
      paper.start(now);
      return;
    }
    if (event.type === 'match') {
      const note = NOTES[Math.min(event.combo - 1, NOTES.length - 1)];
      this.bell(note, now, .28, .085);
      this.bell(note * 1.5, now + .09, .37, .07);
    }
    if (event.type === 'miss') this.bell(196, now, .19, .045);
    if (event.type === 'win') [392, 493.88, 587.33, 783.99].forEach((note, i) => this.bell(note, now + i * .10, .60, .055));
    if (event.type === 'loss') [392, 293.66, 196].forEach((note, i) => this.bell(note, now + i * .13, .48, .05));
  }

  bell(frequency, time, decay, volume) {
    const context = this.context;
    for (const [ratio, strength] of [[1, 1], [2, .19], [3.01, .11]]) {
      const tone = context.createOscillator();
      const envelope = context.createGain();
      tone.frequency.value = frequency * ratio;
      envelope.gain.setValueAtTime(.0001, time);
      envelope.gain.exponentialRampToValueAtTime(volume * strength, time + .012);
      envelope.gain.exponentialRampToValueAtTime(.0001, time + decay / Math.sqrt(ratio));
      tone.connect(envelope).connect(context.destination);
      tone.start(time);
      tone.stop(time + decay);
    }
  }
}
