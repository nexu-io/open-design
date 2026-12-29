// Short wooden mallets, seed clicks and a soft leaf swish for the orchard.
export class OrchardAudio {
  constructor() {
    this.enabled = true;
  }

  unlock() {
    if (!this.enabled) return;
    const AudioEngine = window.AudioContext || window.webkitAudioContext;
    if (!AudioEngine) return;
    if (!this.context) {
      try {
        this.context = new AudioEngine();
      } catch {
        return;
      }
      this.output = this.context.createGain();
      this.output.gain.value = .44;
      this.output.connect(this.context.destination);
      this.seeds = this.context.createBuffer(1, this.context.sampleRate / 3, this.context.sampleRate);
      const samples = this.seeds.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  setEnabled(enabled) {
    this.enabled = enabled;
    if (enabled) this.unlock();
    if (this.output) this.output.gain.setTargetAtTime(enabled ? .44 : 0, this.context.currentTime, .015);
  }

  mallet(hz, start, length, volume) {
    for (const [ratio, amplitude, decay] of [[1, 1, 1], [2.76, .27, .42], [4.08, .12, .17]]) {
      const bell = this.context.createOscillator();
      const envelope = this.context.createGain();
      bell.type = 'sine';
      bell.frequency.setValueAtTime(hz * ratio, start);
      envelope.gain.setValueAtTime(.0001, start);
      envelope.gain.exponentialRampToValueAtTime(volume * amplitude, start + .007);
      const end = start + length * decay;
      envelope.gain.exponentialRampToValueAtTime(.0001, end);
      bell.connect(envelope).connect(this.output);
      bell.start(start);
      bell.stop(end + .012);
    }
  }

  rustle(start, duration, hz, volume) {
    const seeds = this.context.createBufferSource();
    const filter = this.context.createBiquadFilter();
    const envelope = this.context.createGain();
    seeds.buffer = this.seeds;
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(hz, start);
    filter.frequency.exponentialRampToValueAtTime(hz * .45, start + duration);
    filter.Q.value = .9;
    envelope.gain.setValueAtTime(.0001, start);
    envelope.gain.exponentialRampToValueAtTime(volume, start + .012);
    envelope.gain.exponentialRampToValueAtTime(.0001, start + duration);
    seeds.connect(filter).connect(envelope).connect(this.output);
    seeds.start(start);
    seeds.stop(start + duration);
  }

  play({ type, fruit = 0, combo = 1 }) {
    if (!this.enabled || this.context?.state !== 'running') return;
    const now = this.context.currentTime;
    const notes = [523.25, 587.33, 659.25, 698.46, 783.99, 880];
    const pitch = notes[(fruit + Math.min(2, combo - 1)) % notes.length];
    const phrase = (pitches, gap, length, volume) => pitches.forEach((hz, i) =>
      this.mallet(hz, now + i * gap, length, volume));
    switch (type) {
      case 'pick': this.mallet(pitch * .75, now, .11, .12); break;
      case 'match':
        phrase([pitch, pitch * 1.5, pitch * 2], .042, .24, .16);
        this.rustle(now, .105, 2600, .19);
        break;
      case 'miss': this.rustle(now, .1, 440, .18); break;
      case 'hint': phrase([659.25, 987.77], .105, .25, .11); break;
      case 'shuffle': this.rustle(now, .29, 1450, .24); break;
      case 'start': phrase([392, 523.25, 659.25], .06, .21, .13); break;
      case 'win': phrase([523.25, 659.25, 783.99, 1046.5, 1318.51], .105, .51, .14); break;
      case 'loss': phrase([392, 349.23, 261.63], .125, .39, .13); break;
    }
  }
}
