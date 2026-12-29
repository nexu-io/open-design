// A tire hum under load, with tuned gear chimes and short metallic impacts.
export function createAudio() {
  let context;
  let output;
  let motor;
  let motorGain;
  let grit;
  let muted = false;

  function unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    try {
      if (!context) {
        context = new Audio();
        const limiter = context.createDynamicsCompressor();
        limiter.threshold.value = -15;
        limiter.ratio.value = 12;
        limiter.connect(context.destination);
        output = context.createGain();
        output.gain.value = muted ? 0 : 0.55;
        output.connect(limiter);

        grit = context.createBuffer(1, context.sampleRate * 0.46, context.sampleRate);
        const channel = grit.getChannelData(0);
        for (let i = 0; i < channel.length; i++) channel[i] = Math.random() * 2 - 1;

        motor = context.createOscillator();
        motor.type = 'triangle';
        motor.frequency.value = 39;
        motorGain = context.createGain();
        motorGain.gain.value = 0;
        motor.connect(motorGain).connect(output);
        motor.start();
      }
      if (context.state === 'suspended') context.resume().catch(() => {});
    } catch {
      // The game remains playable on devices with unavailable audio.
    }
  }

  function tone(hz, end, length, volume, type, delay = 0) {
    const start = context.currentTime + delay;
    const voice = context.createOscillator();
    const amp = context.createGain();
    voice.type = type;
    voice.frequency.setValueAtTime(hz, start);
    voice.frequency.exponentialRampToValueAtTime(end, start + length);
    amp.gain.setValueAtTime(0.001, start);
    amp.gain.exponentialRampToValueAtTime(volume, start + Math.min(0.016, length / 3));
    amp.gain.exponentialRampToValueAtTime(0.001, start + length);
    voice.connect(amp).connect(output);
    voice.start(start);
    voice.stop(start + length + 0.01);
  }

  function scrape(length, frequency, volume) {
    const start = context.currentTime;
    const voice = context.createBufferSource();
    voice.buffer = grit;
    const filter = context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(frequency, start);
    filter.frequency.exponentialRampToValueAtTime(Math.max(180, frequency / 4), start + length);
    filter.Q.value = 1.2;
    const amp = context.createGain();
    amp.gain.setValueAtTime(volume, start);
    amp.gain.exponentialRampToValueAtTime(0.001, start + length);
    voice.connect(filter).connect(amp).connect(output);
    voice.start(start);
    voice.stop(start + length);
  }

  function cue(kind, combo = 1) {
    if (!motor || context.state !== 'running' || muted) return;
    switch (kind) {
      case 'playing':
        tone(95, 175, 0.22, 0.16, 'triangle');
        break;
      case 'gear':
        [392, 587, 784].forEach((note, i) => tone(note, note * 1.01, 0.17, 0.15, 'sine', i * 0.045));
        break;
      case 'smash': {
        const hz = 136 + Math.min(combo, 5) * 22;
        scrape(0.24, 2200, 0.34);
        tone(110, 35, 0.24, 0.31, 'triangle');
        tone(hz * 5.2, hz * 4.8, 0.17, 0.085, 'triangle');
        break;
      }
      case 'hit':
        scrape(0.36, 1470, 0.42);
        tone(96, 28, 0.26, 0.28, 'sawtooth');
        break;
      case 'boost':
        scrape(0.42, 3600, 0.24);
        tone(64, 270, 0.4, 0.24, 'triangle');
        break;
      case 'shift':
        scrape(0.075, 3100, 0.1);
        break;
      case 'victory':
        [294, 392, 494, 587, 784].forEach((note, i) => tone(note, note, 0.24, 0.13, 'triangle', i * 0.075));
        break;
      case 'gameover':
        tone(129, 53, 0.38, 0.17, 'triangle', 0.09);
        break;
    }
  }

  function drive(active, speed, boost) {
    if (!motor) return;
    const now = context.currentTime;
    motorGain.gain.setTargetAtTime(active ? (boost ? 0.085 : 0.049) : 0, now, 0.07);
    motor.frequency.setTargetAtTime(28 + speed * 0.94 + (boost ? 18 : 0), now, 0.1);
  }

  function setMuted(value) {
    muted = value;
    if (output) output.gain.setTargetAtTime(muted ? 0 : 0.55, context.currentTime, 0.025);
  }

  return { unlock, cue, drive, setMuted };
}
