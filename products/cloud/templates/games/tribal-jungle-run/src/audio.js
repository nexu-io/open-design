const SCALE = [220, 261.63, 293.66, 329.63, 392, 440, 523.25, 587.33];
const MOTIF = [0, null, 2, null, 4, 3, null, 2, 1, null, 3, null, 5, 4, null, 2];

export function createAudio() {
  let context;
  let master;
  let texture;
  let muted = false;
  let beat = 0;
  let next = 0;
  let cue = false;

  function unlock() {
    try {
      if (!context) {
        const AudioEngine = globalThis.AudioContext || globalThis.webkitAudioContext;
        if (!AudioEngine) return;
        context = new AudioEngine();
        master = context.createGain();
        master.gain.value = muted ? 0 : .38;
        master.connect(context.destination);
        texture = context.createBuffer(1, Math.ceil(context.sampleRate * .27), context.sampleRate);
        const samples = texture.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      }
      if (context.state === 'suspended') context.resume().catch(() => {});
    } catch {
      return;
    }
  }

  function tone(frequency, end, gain, duration, when, shape = 'sine') {
    const wave = context.createOscillator();
    const envelope = context.createGain();
    wave.type = shape;
    wave.frequency.setValueAtTime(frequency, when);
    wave.frequency.exponentialRampToValueAtTime(end, when + duration * .72);
    envelope.gain.setValueAtTime(.0001, when);
    envelope.gain.exponentialRampToValueAtTime(gain, when + Math.min(.012, duration / 5));
    envelope.gain.exponentialRampToValueAtTime(.0001, when + duration);
    wave.connect(envelope).connect(master);
    wave.start(when);
    wave.stop(when + duration);
  }

  function brush(frequency, gain, duration, when) {
    const noise = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    noise.buffer = texture;
    filter.type = 'bandpass';
    filter.frequency.value = frequency;
    filter.Q.value = .72;
    envelope.gain.setValueAtTime(gain, when);
    envelope.gain.exponentialRampToValueAtTime(.0001, when + duration);
    noise.connect(filter).connect(envelope).connect(master);
    noise.start(when);
    noise.stop(when + duration);
  }

  function bar(frequency, gain, when) {
    tone(frequency * 1.013, frequency, gain, .27, when);
    tone(frequency * 2.76, frequency * 2.72, gain * .22, .1, when);
  }

  function update(playing, speed) {
    if (!context || context.state !== 'running' || muted || !playing) {
      next = 0;
      return;
    }
    const now = context.currentTime;
    if (cue) {
      cue = false;
      [0, 3, 5].forEach((note, i) => bar(SCALE[note], .23, now + i * .073));
    }
    if (next < now - .05) next = now + .025;
    if (next > now + .07) return;
    const note = MOTIF[beat % MOTIF.length];
    if (note !== null) bar(SCALE[note] * (beat % 32 < 16 ? 1 : .75), .072, next);
    if (beat % 4 === 0 || beat % 8 === 6) tone(144, 49, .21, .17, next);
    if (beat % 2 === 1) brush(beat % 4 === 1 ? 3670 : 1920, .12, .084, next);
    beat++;
    next += .23 * 330 / speed;
  }

  function play(type, combo = 1) {
    if (!context || context.state !== 'running' || muted) return;
    const now = context.currentTime;
    switch (type) {
      case 'win':
      case 'relic': {
        const notes = type === 'relic' ? [3, 5, 7] : [0, 2, 4, 5, 7];
        notes.forEach((note, i) => bar(SCALE[note] * (type === 'relic' ? 2 : 1), .23, now + i * .073));
        break;
      }
      case 'coin':
        bar(SCALE[(combo - 1) % SCALE.length] * 2, .19, now);
        break;
      case 'jump':
      case 'double':
        tone(type === 'double' ? 350 : 220, type === 'double' ? 820 : 470, .11, .16, now, 'triangle');
        brush(type === 'double' ? 3300 : 2000, .1, .11, now);
        break;
      case 'slide':
        brush(1290, .41, .24, now);
        tone(147, 63, .1, .18, now);
        break;
      case 'land':
        brush(590, .12, .08, now);
        break;
      case 'hit':
        tone(114, 37, .36, .23, now, 'triangle');
        brush(720, .41, .22, now);
        break;
      case 'loss':
        [3, 1, 0].forEach((note, i) => bar(SCALE[note] / 2, .19, now + .1 + i * .12));
        break;
    }
  }

  return {
    unlock, update, play,
    begin() {
      beat = 0;
      next = 0;
      cue = !muted;
      unlock();
    },
    setMuted(value) {
      muted = value;
      if (master) master.gain.setTargetAtTime(value ? 0 : .38, context.currentTime, .018);
    },
  };
}
