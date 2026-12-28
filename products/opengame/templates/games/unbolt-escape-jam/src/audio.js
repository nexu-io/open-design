// A short noise ratchet drives the mechanism; a pair of detuned modes ring on impact.
export class LockAudio {
  constructor() {
    this.context = null;
    this.enabled = true;
  }

  wake() {
    if (!this.enabled || !window.AudioContext) return;
    if (!this.context) {
      try {
        this.context = new AudioContext();
      } catch {
        return;
      }
      this.output = this.context.createGain();
      this.output.gain.value = .45;
      this.output.connect(this.context.destination);
      this.grit = this.context.createBuffer(1, this.context.sampleRate * .09, this.context.sampleRate);
      const data = this.grit.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  toggle() {
    this.enabled = !this.enabled;
    if (this.enabled) this.wake();
    if (this.output) this.output.gain.setTargetAtTime(this.enabled ? .45 : 0, this.context.currentTime, .02);
  }

  ring(at, from, to, decay, volume, type = 'sine') {
    const osc = this.context.createOscillator();
    const envelope = this.context.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, at);
    osc.frequency.exponentialRampToValueAtTime(to, at + decay);
    envelope.gain.setValueAtTime(volume, at);
    envelope.gain.exponentialRampToValueAtTime(.001, at + decay);
    osc.connect(envelope).connect(this.output);
    osc.start(at);
    osc.stop(at + decay + .01);
  }

  gritClick(at, frequency, volume, duration = .045) {
    const burst = this.context.createBufferSource();
    burst.buffer = this.grit;
    const filter = this.context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = frequency;
    filter.Q.value = 1.5;
    const envelope = this.context.createGain();
    envelope.gain.setValueAtTime(volume, at);
    envelope.gain.exponentialRampToValueAtTime(.001, at + duration);
    burst.connect(filter).connect(envelope).connect(this.output);
    burst.start(at);
    burst.stop(at + duration);
  }

  play(type, chain = 1) {
    if (!this.enabled || this.context?.state !== 'running') return;
    const now = this.context.currentTime;
    if (type === 'select') {
      this.gritClick(now, 2100, .3);
      this.ring(now, 580, 380, .075, .12, 'triangle');
    } else if (type === 'move') {
      for (let i = 0; i < 4; i++) this.gritClick(now + i * .037, 1700 + i * 420, .28);
      this.ring(now + .19, 430, 210, .10, .21, 'triangle');
      this.ring(now + .19, 1174, 1060, .16, .08);
    } else if (type === 'drop') {
      const at = now + .24 + Math.min(chain - 1, 4) * .025;
      this.gritClick(at, 510, .42, .08);
      this.ring(at, 132, 44, .19, .33, 'triangle');
      this.ring(at, 610 + chain * 42, 570 + chain * 42, .22, .13);
      this.ring(at, 1011 + chain * 42, 1006 + chain * 42, .31, .06);
    } else if (type === 'reject' || type === 'loss') {
      this.gritClick(now, 420, .28, .075);
      this.ring(now, 154, 78, .19, .2, 'triangle');
    } else if (type === 'win') {
      for (const [i, frequency] of [392, 523, 659, 784].entries()) {
        this.ring(now + .57 + i * .105, frequency, frequency * .996, .36, .15, 'triangle');
      }
    } else if (type === 'undo' || type === 'start') {
      this.gritClick(now, 1400, .37);
      this.ring(now, 230, 580, .18, .16, 'triangle');
    }
  }
}
