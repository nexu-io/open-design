const XiangqiAudio = (() => {
  class CourtAudio {
    constructor() {
      this.muted = false;
      this.context = null;
    }

    unlock() {
      if (!this.context) {
        const Audio = window.AudioContext || window.webkitAudioContext;
        if (!Audio) return;
        try { this.context = new Audio(); } catch { return; }
        const { context } = this;
        this.output = context.createGain();
        this.output.gain.value = this.muted ? 0 : .55;
        this.output.connect(context.destination);
        this.noise = context.createBuffer(1, Math.ceil(context.sampleRate * .095), context.sampleRate);
        const data = this.noise.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    }

    mute(value) {
      this.muted = value;
      if (this.context) this.output.gain.setTargetAtTime(value ? 0 : .55, this.context.currentTime, .02);
    }

    resonance(time, frequency, volume, length, wave = 'sine') {
      const { context, output } = this;
      const voice = context.createOscillator(), envelope = context.createGain();
      voice.type = wave;
      voice.frequency.setValueAtTime(frequency, time);
      envelope.gain.setValueAtTime(.0001, time);
      envelope.gain.exponentialRampToValueAtTime(volume, time + .004);
      envelope.gain.exponentialRampToValueAtTime(.0001, time + length);
      voice.connect(envelope).connect(output);
      voice.start(time);
      voice.stop(time + length + .008);
    }

    knock(time, pitch, weight) {
      const { context, output } = this;
      const tap = context.createBufferSource(), filter = context.createBiquadFilter(), envelope = context.createGain();
      tap.buffer = this.noise;
      filter.type = 'bandpass';
      filter.frequency.value = pitch * 5.2;
      filter.Q.value = 1.1;
      envelope.gain.setValueAtTime(.2 * weight, time);
      envelope.gain.exponentialRampToValueAtTime(.0001, time + .058);
      tap.connect(filter).connect(envelope).connect(output);
      tap.start(time);
      this.resonance(time, pitch, .18 * weight, .13, 'triangle');
      this.resonance(time, pitch * 2.73, .062 * weight, .074);
      this.resonance(time, pitch * 4.31, .027 * weight, .047);
    }

    struckBell(time, pitch, weight) {
      this.resonance(time, pitch, .13 * weight, .56);
      this.resonance(time, pitch * 2.01, .052 * weight, .32);
      this.resonance(time, pitch * 3.48, .019 * weight, .25);
    }

    play(event) {
      if (this.muted || this.context?.state !== 'running') return;
      const time = this.context.currentTime + .012;
      if (event.type === 'select') this.knock(time, 470, .29);
      if (event.type === 'move') {
        const pitch = event.piece.side === 1 ? 362 : 244;
        this.knock(time, pitch, event.captured ? 1.14 : .68);
        if (event.captured) this.knock(time + .035, pitch * .63, .56);
        if (event.check) this.struckBell(time + .08, 523.25, .48);
      }
      if (event.type === 'victory') [440, 523.25, 659.25, 880].forEach((pitch, i) => this.struckBell(time + .14 + i * .115, pitch, .67));
      if (event.type === 'gameover') [392, 329.63, 261.63].forEach((pitch, i) => this.struckBell(time + .13 + i * .15, pitch, .55));
    }
  }

  return { CourtAudio };
})();
