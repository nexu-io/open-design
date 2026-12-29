export function createAudio() {
  let context;
  let bus;
  let noise;
  let engine;
  let muted = false;

  function unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!context) {
      context = new Audio();
      bus = context.createGain();
      bus.gain.value = muted ? 0 : .36;
      bus.connect(context.destination);
      noise = context.createBuffer(1, context.sampleRate / 2, context.sampleRate);
      const samples = noise.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function tone(from, to, duration, volume, type = 'sine', offset = 0) {
    if (!context || muted) return;
    const now = context.currentTime + offset;
    const voice = context.createOscillator();
    const envelope = context.createGain();
    voice.type = type;
    voice.frequency.setValueAtTime(from, now);
    voice.frequency.exponentialRampToValueAtTime(to, now + duration);
    envelope.gain.setValueAtTime(.001, now);
    envelope.gain.linearRampToValueAtTime(volume, now + .012);
    envelope.gain.exponentialRampToValueAtTime(.001, now + duration);
    voice.connect(envelope).connect(bus);
    voice.start(now);
    voice.stop(now + duration);
  }

  function scuff(frequency, duration, volume) {
    if (!context || muted) return;
    const now = context.currentTime;
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    source.buffer = noise;
    filter.type = 'bandpass';
    filter.frequency.value = frequency;
    filter.Q.value = .9;
    envelope.gain.setValueAtTime(volume, now);
    envelope.gain.exponentialRampToValueAtTime(.001, now + duration);
    source.connect(filter).connect(envelope).connect(bus);
    source.start(now);
    source.stop(now + duration);
  }

  function release() {
    if (!engine) return;
    const now = context.currentTime;
    engine.envelope.gain.setTargetAtTime(.0001, now, .031);
    engine.voice.stop(now + .15);
    engine = null;
  }

  function grab(heavy) {
    if (!context || muted) return;
    release();
    const voice = context.createOscillator();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    const idle = heavy ? 48 : 66;
    voice.type = 'sawtooth';
    voice.frequency.value = idle;
    filter.type = 'lowpass';
    filter.frequency.value = 210;
    envelope.gain.value = 0;
    voice.connect(filter).connect(envelope).connect(bus);
    voice.start();
    engine = { voice, envelope, idle };
    scuff(680, .065, .11);
  }

  function throttle(speed) {
    if (!engine) return;
    const now = context.currentTime;
    const rev = Math.min(1, Math.abs(speed) * 2);
    engine.voice.frequency.setTargetAtTime(engine.idle + rev * 84, now, .04);
    engine.envelope.gain.setTargetAtTime(.025 + rev * .14, now, .045);
  }

  return {
    unlock, grab, throttle, release,
    mute(value) {
      muted = value;
      if (muted) release();
      if (bus) bus.gain.setTargetAtTime(muted ? 0 : .36, context.currentTime, .025);
    },
    start() {
      tone(53, 114, .19, .16, 'triangle');
      tone(133, 76, .23, .12, 'triangle', .12);
      scuff(290, .17, .10);
    },
    park(heavy) {
      scuff(heavy ? 280 : 470, .16, heavy ? .35 : .26);
      tone(heavy ? 93 : 131, 52, .15, .28, 'triangle');
    },
    bump() {
      scuff(205, .10, .29);
      tone(71, 39, .11, .24, 'triangle');
    },
    clearLane() {
      tone(528, 524, .24, .14, 'sine');
      tone(704, 700, .28, .14, 'sine', .11);
    },
    escape() {
      scuff(890, .48, .25);
      tone(78, 179, .38, .18, 'triangle');
      for (const [i, pitch] of [392, 494, 587, 784].entries()) {
        tone(pitch * 1.006, pitch, .38, .16, 'triangle', .11 + i * .10);
      }
    },
  };
}
