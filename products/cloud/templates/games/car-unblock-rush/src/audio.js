const FLOOR = .0001;

function voice(context, harmonics) {
  return context.createPeriodicWave(new Float32Array(harmonics.length), new Float32Array(harmonics));
}

export class TrafficAudio {
  constructor(muted = false) {
    this.muted = muted;
    this.context = null;
  }

  unlock() {
    if (!this.context) {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (!AudioContext) return;
      try {
        const context = new AudioContext();
        const output = context.createGain();
        output.gain.value = this.muted ? 0 : .55;
        output.connect(context.destination);
        this.horn = voice(context, [0, 1, .42, .19, .07]);
        this.brass = voice(context, [0, 1, .56, .34, .25, .17, .10]);
        this.motor = voice(context, [0, 1, .1, .66, .18, .3, .09]);
        const noise = context.createBuffer(1, Math.ceil(context.sampleRate * .68), context.sampleRate);
        const samples = noise.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
        this.noise = noise;
        this.output = output;
        this.context = context;
      } catch {
        return;
      }
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  mute(value) {
    this.muted = value;
    if (this.context) this.output.gain.setTargetAtTime(value ? 0 : .55, this.context.currentTime, .025);
  }

  envelope(source, at, duration, gain, attack) {
    const envelope = this.context.createGain();
    envelope.gain.setValueAtTime(FLOOR, at);
    envelope.gain.exponentialRampToValueAtTime(gain, at + attack);
    envelope.gain.setValueAtTime(gain, at + duration * .58);
    envelope.gain.exponentialRampToValueAtTime(FLOOR, at + duration);
    source.connect(envelope);
    envelope.connect(this.output);
    return envelope;
  }

  note(wave, from, to, at, duration, gain, attack = .015) {
    const source = this.context.createOscillator();
    if (wave) source.setPeriodicWave(wave);
    source.frequency.setValueAtTime(from, at);
    source.frequency.exponentialRampToValueAtTime(to, at + duration);
    this.envelope(source, at, duration, gain, attack);
    source.start(at);
    source.stop(at + duration);
  }

  air(type, from, to, at, duration, gain, attack) {
    const source = this.context.createBufferSource();
    const filter = this.context.createBiquadFilter();
    source.buffer = this.noise;
    filter.type = type;
    filter.frequency.setValueAtTime(from, at);
    filter.frequency.exponentialRampToValueAtTime(to, at + duration);
    source.connect(filter);
    this.envelope(filter, at, duration, gain, attack);
    source.start(at);
    source.stop(at + duration);
  }

  drive(at, reverse) {
    this.note(this.motor, 57, reverse ? 137 : 183, at, .49, .105, .10);
    this.air('bandpass', 350, 1550, at + .025, .61, .074, .14);
    this.note(null, 740, 1045, at + .16, .17, .038);
  }

  collision(at) {
    const impact = at + .13;
    this.note(null, 130, 42, impact, .185, .20, .008);
    this.air('lowpass', 900, 170, impact, .12, .24, .008);
    for (const [offset, duration] of [[.022, .105], [.14, .15]]) {
      this.note(this.horn, 414, 401, impact + offset, duration, .071);
      this.note(this.horn, 523, 508, impact + offset, duration, .061);
    }
  }

  fanfare(at) {
    const melody = [392, 523.25, 659.25, 783.99];
    melody.forEach((pitch, index) => {
      this.note(this.brass, pitch * .989, pitch, at + index * .12, index === 3 ? .46 : .19, .075, .025);
    });
    for (const pitch of [261.63, 392, 523.25, 659.25]) {
      this.note(this.brass, pitch, pitch, at + .36, .5, .033, .042);
    }
  }

  play(type, reverse = false) {
    if (this.muted || this.context?.state !== 'running') return;
    const at = this.context.currentTime + .008;
    if (type === 'exit') this.drive(at, reverse);
    else if (type === 'bump') this.collision(at);
    else if (type === 'victory') this.fanfare(at);
    else if (type === 'hint') {
      this.note(null, 660, 660, at, .13, .048);
      this.note(null, 880, 880, at + .07, .16, .037);
    }
  }
}
