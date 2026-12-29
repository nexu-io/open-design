const TONES = [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.66, 1318.51];

export class StudioAudio {
  muted = false;
  lastBrush = -1;

  unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio || this.muted) return;
    try {
      if (!this.ctx) {
        this.ctx = new Audio();
        this.output = this.ctx.createGain();
        this.output.gain.value = .35;
        this.output.connect(this.ctx.destination);
        const rate = this.ctx.sampleRate;
        this.grain = this.ctx.createBuffer(1, Math.round(rate * .15), rate);
        const samples = this.grain.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      }
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    } catch {
      // Audio is optional when the host does not provide an output device.
    }
  }

  toggle() {
    this.muted = !this.muted;
    if (this.output) this.output.gain.setTargetAtTime(this.muted ? 0 : .35, this.ctx.currentTime, .018);
    if (!this.muted) this.unlock();
    return this.muted;
  }

  mallet(at, tone, duration, volume) {
    const envelope = this.ctx.createGain();
    envelope.gain.setValueAtTime(.0001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + .009);
    envelope.gain.exponentialRampToValueAtTime(.0001, at + duration);
    envelope.connect(this.output);
    const partials = [1, 2.004];
    partials.forEach((ratio, index) => {
      const osc = this.ctx.createOscillator();
      const weight = this.ctx.createGain();
      weight.gain.value = index === 0 ? .92 : .08;
      osc.type = index === 0 ? 'triangle' : 'sine';
      osc.frequency.value = tone * ratio;
      osc.connect(weight).connect(envelope);
      osc.start(at);
      osc.stop(at + duration);
      osc.addEventListener('ended', () => {
        osc.disconnect();
        weight.disconnect();
        if (index === 1) envelope.disconnect();
      }, { once: true });
    });
  }

  paper(at, tool) {
    const source = this.ctx.createBufferSource();
    const filter = this.ctx.createBiquadFilter();
    const envelope = this.ctx.createGain();
    source.buffer = this.grain;
    filter.type = 'bandpass';
    filter.frequency.value = tool === 'eraser' ? 460 : tool === 'fill' ? 920 : 1360;
    filter.Q.value = .7;
    envelope.gain.setValueAtTime(.0001, at);
    envelope.gain.exponentialRampToValueAtTime(.085, at + .013);
    envelope.gain.exponentialRampToValueAtTime(.0001, at + .115);
    source.connect(filter).connect(envelope).connect(this.output);
    source.start(at);
    source.addEventListener('ended', () => {
      source.disconnect();
      filter.disconnect();
      envelope.disconnect();
    }, { once: true });
  }

  play(type, data = {}) {
    if (!this.output || this.muted || this.ctx.state !== 'running') return;
    const at = this.ctx.currentTime;
    const tone = TONES[data.color ?? 2];
    if (type === 'dab') {
      if (at - this.lastBrush < .075) return;
      this.lastBrush = at;
      if (data.tool === 'stamp') this.mallet(at, tone, .16, .16);
      else this.paper(at, data.tool);
    } else if (type === 'color') {
      this.mallet(at, tone, .22, .22);
      this.mallet(at + .065, tone * (data.combo > 1 ? 1.5 : 1.25), .23, .13);
    } else if (type === 'finish') {
      [0, 2, 3, 5, 7].forEach((note, i) => this.mallet(at + i * .09, TONES[note], .33, .19));
    } else {
      this.mallet(at, tone / 2, .15, .1);
    }
  }
}
