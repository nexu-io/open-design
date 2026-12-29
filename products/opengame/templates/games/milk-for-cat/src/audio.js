// A soft carton tap for each bend, glass chimes for deliveries and a brighter final pour.
export class DairyAudio {
  unlock() {
    try {
      const AudioEngine = window.AudioContext || window.webkitAudioContext;
      if (!AudioEngine) return;
      if (!this.context) {
        this.context = new AudioEngine();
        this.output = this.context.createGain();
        this.output.gain.value = .52;
        this.output.connect(this.context.destination);
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      // Audio can be unavailable in an embedded player.
    }
  }

  tone({ type, pitch, end = pitch, time, length, volume }) {
    const osc = this.context.createOscillator();
    const gain = this.context.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(pitch, time);
    osc.frequency.exponentialRampToValueAtTime(end, time + length * .68);
    gain.gain.setValueAtTime(.0001, time);
    gain.gain.exponentialRampToValueAtTime(volume, time + .008);
    gain.gain.exponentialRampToValueAtTime(.0001, time + length);
    osc.connect(gain);
    gain.connect(this.output);
    osc.start(time);
    osc.stop(time + length + .015);
    osc.onended = () => { osc.disconnect(); gain.disconnect(); };
  }

  glass(pitch, time, volume) {
    this.tone({ type: 'sine', pitch, time, length: .32, volume });
    this.tone({ type: 'sine', pitch: pitch * 2.76, time, length: .15, volume: volume * .22 });
  }

  play(event) {
    if (this.context?.state !== 'running' || !this.output) return;
    const now = this.context.currentTime;
    if (event.type === 'step') {
      if (now - (this.lastTap ?? -1) < .04) return;
      this.lastTap = now;
      const pitch = 184 + (event.pair ?? 0) * 23;
      this.tone({ type: 'triangle', pitch, end: pitch * .64, time: now, length: .075, volume: .062 });
    } else if (event.type === 'delivery') {
      const pitch = [392, 440, 523.25, 587.33, 659.25, 698.46, 783.99][event.pair];
      this.glass(pitch, now, .13);
      this.glass(pitch * 1.5, now + .076, .09);
      this.glass(pitch * 2, now + .145, .066);
    } else if (event.type === 'win') {
      [523.25, 659.25, 783.99, 1046.5].forEach((pitch, i) => this.glass(pitch, now + .21 + i * .096, .105));
    } else {
      this.glass(329.63, now, .07);
      this.glass(493.88, now + .06, .065);
    }
  }
}
