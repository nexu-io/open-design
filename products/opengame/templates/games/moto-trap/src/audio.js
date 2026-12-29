// An exhaust pulse and filtered road hiss follow the bike's actual speed.
export function createAudio() {
  let context;
  let output;
  let exhaust;
  let engineGain;
  let roadGain;
  let noiseBuffer;
  let muted = false;

  function unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!context) {
      context = new Audio();
      output = context.createGain();
      output.gain.value = muted ? 0 : 0.62;
      output.connect(context.destination);
      engineGain = context.createGain();
      engineGain.gain.value = 0;
      const body = context.createBiquadFilter();
      body.type = 'lowpass';
      body.frequency.value = 430;
      body.Q.value = 1.6;
      exhaust = context.createOscillator();
      exhaust.setPeriodicWave(context.createPeriodicWave(
        new Float32Array(8),
        Float32Array.of(0, 1, 0.26, 0.64, 0.2, 0.43, 0.1, 0.23),
      ));
      exhaust.connect(body).connect(engineGain).connect(output);
      exhaust.start();

      noiseBuffer = context.createBuffer(1, context.sampleRate, context.sampleRate);
      const samples = noiseBuffer.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      const road = context.createBufferSource();
      road.buffer = noiseBuffer;
      road.loop = true;
      const tires = context.createBiquadFilter();
      tires.type = 'bandpass';
      tires.frequency.value = 760;
      roadGain = context.createGain();
      roadGain.gain.value = 0;
      road.connect(tires).connect(roadGain).connect(output);
      road.start();
    }
    if (context.state === 'suspended') void context.resume().catch(() => {});
  }

  function update(state) {
    if (!context) return;
    const t = context.currentTime;
    const running = state.phase === 'playing';
    exhaust.frequency.setTargetAtTime(30 + state.speed * 1.62 + (state.boost > 0 ? 19 : 0), t, 0.08);
    engineGain.gain.setTargetAtTime(running ? 0.085 : 0, t, 0.09);
    roadGain.gain.setTargetAtTime(running ? 0.045 + state.speed * 0.0014 : 0, t, 0.12);
  }

  function blip(from, to, delay, duration, volume, shape = 'triangle') {
    const t = context.currentTime + delay;
    const tone = context.createOscillator();
    const gain = context.createGain();
    tone.type = shape;
    tone.frequency.setValueAtTime(from, t);
    tone.frequency.exponentialRampToValueAtTime(to, t + duration);
    gain.gain.setValueAtTime(0.001, t);
    gain.gain.exponentialRampToValueAtTime(volume, t + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, t + duration);
    tone.connect(gain).connect(output);
    tone.start(t);
    tone.stop(t + duration + 0.02);
  }

  function scrape(frequency, duration, volume) {
    const time = context.currentTime;
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const gain = context.createGain();
    source.buffer = noiseBuffer;
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(frequency, time);
    filter.frequency.exponentialRampToValueAtTime(130, time + duration);
    gain.gain.setValueAtTime(volume, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + duration);
    source.connect(filter).connect(gain).connect(output);
    source.start(time, Math.random() * 0.3);
    source.stop(time + duration);
  }

  function events(list) {
    if (!context || context.state !== 'running' || muted) return;
    for (const { type, combo } of list) {
      if (type === 'start') blip(53, 119, 0, 0.26, 0.22, 'sawtooth');
      if (type === 'jump') {
        scrape(850, 0.11, 0.13);
        blip(120, 220, 0, 0.13, 0.1);
      }
      if (type === 'charge' || type === 'clear') {
        const pitch = type === 'clear' ? 440 : 520 + Math.min(combo, 8) * 32;
        blip(pitch, pitch * 1.04, 0, 0.17, 0.16);
        blip(pitch * 1.5, pitch * 2, 0.055, 0.19, 0.12);
      }
      if (type === 'boost') {
        scrape(1750, 0.68, 0.24);
        blip(54, 195, 0, 0.57, 0.17, 'sawtooth');
      }
      if (type === 'hit') {
        scrape(1050, 0.34, 0.43);
        blip(102, 34, 0, 0.31, 0.25);
      }
      if (type === 'win') [330, 440, 550, 660].forEach((pitch, i) => blip(pitch, pitch * 1.1, i * 0.09, 0.27, 0.16));
      if (type === 'loss') blip(176, 47, 0, 0.58, 0.16, 'sawtooth');
    }
  }

  function setMuted(value) {
    muted = value;
    if (context) output.gain.setTargetAtTime(value ? 0 : 0.62, context.currentTime, 0.04);
  }

  return { unlock, update, events, setMuted };
}
