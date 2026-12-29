const note = midi => 440 * 2 ** ((midi - 69) / 12);
const tune = [76, 79, 81, 79, 74, 76, 72, 0, 74, 77, 79, 77, 72, 74, 67, 0];
const bass = [48, 48, 45, 45, 50, 50, 43, 43];

export class DuckAudio {
  constructor() {
    this.muted = false;
    this.beat = 0;
    this.next = 0;
  }

  unlock() {
    if (!this.context) {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      this.context = new Audio();
      this.master = this.context.createGain();
      this.master.gain.value = this.muted ? 0 : 0.32;
      this.master.connect(this.context.destination);
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  mute(muted) {
    this.muted = muted;
    if (this.context) this.master.gain.setTargetAtTime(muted ? 0 : 0.32, this.context.currentTime, 0.025);
  }

  tone(hz, to, offset, length, volume, type = 'triangle', absolute = false) {
    if (!this.context || this.context.state !== 'running' || this.muted) return;
    const a = this.context;
    const start = absolute ? offset : a.currentTime + offset;
    const voice = a.createOscillator();
    const envelope = a.createGain();
    voice.type = type;
    voice.frequency.setValueAtTime(hz, start);
    voice.frequency.exponentialRampToValueAtTime(to, start + length);
    envelope.gain.setValueAtTime(0.0001, start);
    envelope.gain.exponentialRampToValueAtTime(volume, start + 0.012);
    envelope.gain.exponentialRampToValueAtTime(0.0001, start + length);
    voice.connect(envelope).connect(this.master);
    voice.start(start);
    voice.stop(start + length + 0.015);
  }

  dust(offset, duration, volume, cutoff) {
    if (!this.context || this.context.state !== 'running' || this.muted) return;
    const a = this.context;
    const start = a.currentTime + offset;
    const buffer = a.createBuffer(1, Math.ceil(a.sampleRate * duration), a.sampleRate);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    const source = a.createBufferSource();
    source.buffer = buffer;
    const filter = a.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(cutoff, start);
    filter.frequency.exponentialRampToValueAtTime(cutoff * 0.42, start + duration);
    const envelope = a.createGain();
    envelope.gain.setValueAtTime(volume, start);
    envelope.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    source.connect(filter).connect(envelope).connect(this.master);
    source.start(start);
  }

  chime(notes, spacing, volume, length = 0.2) {
    notes.forEach((midi, i) => {
      const fundamental = note(midi);
      this.tone(fundamental, fundamental, i * spacing, length, volume);
      this.tone(fundamental * 2.006, fundamental * 2, i * spacing, length * 0.63, volume * 0.19, 'sine');
    });
  }

  play(events) {
    for (const { type, value } of events) {
      switch (type) {
        case 'start': this.chime([72, 76, 79], 0.064, 0.17); break;
        case 'jump':
          this.tone(170, 510, 0, 0.12, 0.19);
          this.tone(285, 700, 0.018, 0.09, 0.045, 'square');
          break;
        case 'dash': this.dust(0, 0.24, 0.42, 2800); this.tone(580, 145, 0, 0.19, 0.11); break;
        case 'land': this.dust(0, 0.084, 0.16, 610); break;
        case 'coin': this.chime([84, 91], 0.047, 0.13, 0.15); break;
        case 'stomp':
          this.tone(170, 64, 0, 0.12, 0.26, 'sine');
          this.dust(0, 0.09, 0.17, 970);
          this.chime([77 + Math.min(8, value / 250), 84 + Math.min(8, value / 250)], 0.066, 0.11);
          break;
        case 'hurt':
          this.tone(390, 153, 0, 0.15, 0.15, 'sawtooth');
          this.tone(290, 98, 0.09, 0.15, 0.13, 'triangle');
          break;
        case 'checkpoint': this.chime([72, 77, 81, 84], 0.064, 0.16, 0.23); break;
        case 'win': this.chime([72, 76, 79, 84, 88, 91, 96], 0.09, 0.21, 0.33); break;
        case 'loss': this.chime([72, 69, 65, 60], 0.15, 0.18, 0.3); break;
      }
    }
  }

  music(playing, stage) {
    if (!this.context || this.context.state !== 'running') return;
    const now = this.context.currentTime;
    if (!playing || this.muted) {
      this.next = 0;
      return;
    }
    if (this.next < now - 0.12) this.next = now;
    while (this.next < now + 0.09) {
      const transpose = [0, 0, 2, 5, 2, -2, 0, 5, -2, 7][stage];
      const lead = tune[this.beat % tune.length];
      if (lead) {
        const hz = note(lead + transpose);
        this.tone(hz, hz, this.next, 0.15, 0.032, 'triangle', true);
      }
      if (this.beat % 4 === 0) {
        const hz = note(bass[(this.beat / 4) % bass.length] + transpose);
        this.tone(hz, hz * 0.997, this.next, 0.38, 0.062, 'sine', true);
      }
      this.beat++;
      this.next += 0.204 - stage * 0.003;
    }
  }
}
