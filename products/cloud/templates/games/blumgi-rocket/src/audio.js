export function createAudio() {
  let context;
  let master;
  let exhaust;
  let engine;
  let engineGain;
  let exhaustGain;
  let noise;
  let muted = false;

  function unlock() {
    if (!context) {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      try {
        context = new Audio();
      } catch {
        return;
      }
      master = context.createGain();
      master.gain.value = muted ? 0 : 0.46;
      master.connect(context.destination);
      noise = context.createBuffer(1, context.sampleRate, context.sampleRate);
      const samples = noise.getChannelData(0);
      let previous = 0;
      for (let i = 0; i < samples.length; i++) {
        previous = (previous + (Math.random() * 2 - 1) * 0.09) / 1.09;
        samples[i] = previous * 3;
      }
      const loop = context.createBufferSource();
      loop.buffer = noise;
      loop.loop = true;
      exhaust = context.createBiquadFilter();
      exhaust.type = 'bandpass';
      exhaust.Q.value = 0.84;
      exhaustGain = context.createGain();
      exhaustGain.gain.value = 0;
      loop.connect(exhaust).connect(exhaustGain).connect(master);
      loop.start();
      engine = context.createOscillator();
      const fundamental = new Float32Array([0, 0.75, 0.24, 0.31, 0, 0.12]);
      engine.setPeriodicWave(context.createPeriodicWave(fundamental, new Float32Array(fundamental.length)));
      engineGain = context.createGain();
      engineGain.gain.value = 0;
      engine.connect(engineGain).connect(master);
      engine.start();
    }
    if (context.state !== 'running') context.resume().catch(() => {});
  }

  function motor(s) {
    if (context?.state !== 'running') return;
    const now = context.currentTime;
    const active = s.phase === 'playing' && !muted;
    const air = s.car.ground < 0;
    engine.frequency.setTargetAtTime(42 + s.car.vx * 0.19 + s.charge * 135, now, 0.085);
    engineGain.gain.setTargetAtTime(active ? 0.035 + s.charge * 0.045 : 0, now, 0.085);
    exhaust.frequency.setTargetAtTime(210 + s.car.vx * 1.18 + s.charge * 1800, now, 0.085);
    exhaustGain.gain.setTargetAtTime(active ? (air ? 0.12 : 0.043) + s.charge * 0.125 : 0, now, 0.085);
  }

  function tone(from, to, duration, gain, wave = 'triangle', offset = 0) {
    const now = context.currentTime + offset;
    const osc = context.createOscillator();
    const envelope = context.createGain();
    osc.type = wave;
    osc.frequency.setValueAtTime(from, now);
    osc.frequency.exponentialRampToValueAtTime(to, now + duration);
    envelope.gain.setValueAtTime(0.001, now);
    envelope.gain.exponentialRampToValueAtTime(gain, now + 0.018);
    envelope.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(envelope).connect(master);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  function rush(low, high, length, volume) {
    const now = context.currentTime;
    const source = context.createBufferSource();
    source.buffer = noise;
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(high, now);
    filter.frequency.exponentialRampToValueAtTime(low, now + length);
    envelope.gain.setValueAtTime(volume, now);
    envelope.gain.exponentialRampToValueAtTime(0.001, now + length);
    source.connect(filter).connect(envelope).connect(master);
    source.start(now);
    source.stop(now + length);
  }

  function play(events, combo) {
    if (muted || context?.state !== 'running') return;
    for (const event of events) {
      switch (event.type) {
        case 'start':
          tone(185, 246, 0.19, 0.16);
          tone(294, 392, 0.28, 0.14, 'triangle', 0.08);
          break;
        case 'launch':
        case 'burst':
          rush(135, 2300 + (event.charge ?? 0.45) * 2400, 0.37, 0.44);
          tone(115, 49, 0.25, 0.25, 'sine');
          break;
        case 'land':
          rush(90, 580, 0.2, Math.min(0.32, 0.045 + event.impact * 0.00055));
          tone(84, 39, 0.13, 0.17, 'sine');
          break;
        case 'ring': {
          const note = 659 * (1.19 ** Math.min(4, Math.max(0, combo - 1)));
          tone(note, note, 0.18, 0.14, 'sine');
          tone(note * 1.5, note * 1.5, 0.21, 0.095, 'triangle', 0.035);
          break;
        }
        case 'crash':
          rush(75, 1300, 0.48, 0.42);
          tone(129, 35, 0.41, 0.25);
          break;
        case 'finish':
          [392, 494, 587, 784].forEach((note, i) => tone(note, note, 0.48, 0.17, 'triangle', i * 0.075));
          break;
      }
    }
  }

  function setMuted(value) {
    muted = value;
    if (master) master.gain.setTargetAtTime(muted ? 0 : 0.46, context.currentTime, 0.045);
  }

  return { unlock, motor, play, setMuted };
}
