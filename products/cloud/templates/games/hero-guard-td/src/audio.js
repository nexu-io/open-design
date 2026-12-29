const MOTIF = [146.83, 220, 293.66, 0, 261.63, 196, 174.61, 0, 146.83, 220, 349.23, 293.66, 261.63, 0, 196, 0];

export function createAudio() {
  let context, master, noise, muted = false, nextNote = 0, beat = 0;
  const recent = new Map();

  function unlock() {
    if (muted) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!context) {
      context = new Audio();
      master = context.createGain();
      master.gain.value = .44;
      const limiter = context.createDynamicsCompressor();
      limiter.threshold.value = -19;
      limiter.ratio.value = 8;
      master.connect(limiter).connect(context.destination);
      noise = context.createBuffer(1, context.sampleRate * .32, context.sampleRate);
      const samples = noise.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = (Math.random() * 2 - 1) * (1 - i / samples.length);
    }
    if (context.state !== 'running') context.resume().catch(() => {});
  }

  function note(start, hz, tail, span, level, type, attack = .005) {
    const voice = context.createOscillator();
    const envelope = context.createGain();
    voice.type = type;
    voice.frequency.setValueAtTime(hz, start);
    voice.frequency.exponentialRampToValueAtTime(tail, start + span);
    envelope.gain.setValueAtTime(.0001, start);
    envelope.gain.exponentialRampToValueAtTime(level, start + attack);
    envelope.gain.exponentialRampToValueAtTime(.0001, start + span);
    voice.connect(envelope).connect(master);
    voice.start(start);
    voice.stop(start + span + .02);
  }

  function grit(start, hz, span, volume, filterType = 'bandpass') {
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const gain = context.createGain();
    source.buffer = noise;
    filter.type = filterType;
    filter.frequency.value = hz;
    filter.Q.value = .95;
    gain.gain.setValueAtTime(volume, start);
    gain.gain.exponentialRampToValueAtTime(.0001, start + span);
    source.connect(filter).connect(gain).connect(master);
    source.start(start);
    source.stop(start + span);
  }

  function play(type) {
    if (muted || context?.state !== 'running') return;
    const t = context.currentTime;
    if (t - (recent.get(type) ?? -1) < .045) return;
    recent.set(type, t);
    switch (type) {
      case 'shoot':
        grit(t, 2800, .105, .135);
        note(t, 390, 133, .115, .09, 'triangle');
        break;
      case 'turret':
        grit(t, 740, .086, .14);
        note(t, 174, 73, .14, .16, 'triangle');
        break;
      case 'hit':
        grit(t, 1140, .061, .11);
        note(t, 168, 105, .067, .08, 'triangle');
        break;
      case 'kill':
        note(t, 420, 392, .14, .07, 'sine');
        note(t + .036, 587, 587, .185, .044, 'triangle');
        break;
      case 'build':
        for (let i = 0; i < 3; i++) {
          grit(t + i * .063, 1100 + i * 930, .082, .18);
          note(t + i * .063, 190 + i * 156, 122 + i * 147, .18, .11, 'triangle');
        }
        break;
      case 'breach':
        grit(t, 373, .26, .23, 'lowpass');
        note(t, 94, 36, .31, .25, 'triangle');
        break;
      case 'pulse':
        grit(t + .057, 1440, .28, .28);
        note(t, 56, 93, .21, .24, 'sine');
        note(t + .08, 220, 820, .33, .16, 'triangle');
        note(t + .098, 329, 1234, .48, .085, 'sine');
        break;
      case 'draft': case 'upgrade': case 'win': case 'loss': {
        const pitches = type === 'loss' ? [261.63, 196, 146.83] : [293.66, 440, 587.33, 659.25];
        pitches.forEach((pitch, i) => note(t + i * .11, pitch, pitch * .998, .52, .105, 'triangle', .018));
        break;
      }
    }
  }

  return {
    unlock, play,
    setMuted(value) {
      muted = value;
      if (context) master.gain.setTargetAtTime(muted ? 0 : .44, context.currentTime, .045);
      if (!muted) unlock();
    },
    music(active, intense) {
      if (muted || context?.state !== 'running' || !active) {
        nextNote = 0;
        return;
      }
      const t = context.currentTime;
      if (nextNote < t) nextNote = t + .025;
      if (nextNote > t + .075) return;
      const index = beat++ % MOTIF.length;
      const pitch = MOTIF[index];
      if (pitch) {
        note(nextNote, pitch * 2, pitch * 1.998, .42, .035, 'triangle', .012);
        note(nextNote + .035, pitch * 3, pitch * 3, .29, .011, 'sine', .012);
      }
      if (index % 4 === 0) {
        note(nextNote, index === 8 ? 87.31 : 73.42, index === 8 ? 87 : 73, 1.08, .083, 'sine', .16);
        if (intense) grit(nextNote, 180, .16, .095, 'lowpass');
      }
      nextNote += intense ? .276 : .35;
    }
  };
}
