export function createAudio() {
  let context;
  let output;
  let engine;
  let engineFilter;
  let throttle;

  function unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!context) {
      try {
        context = new Audio();
        output = context.createGain();
        output.gain.value = .4;
        output.connect(context.destination);
        throttle = context.createGain();
        throttle.gain.value = 0;
        throttle.connect(output);
        engineFilter = context.createBiquadFilter();
        engineFilter.type = 'lowpass';
        engineFilter.Q.value = 1.4;
        engineFilter.connect(throttle);

        // Uneven exhaust pulses give the engine an audible twin-cylinder cadence.
        engine = context.createOscillator();
        const samples = Array.from({ length: 128 }, (_, i) =>
          Math.exp(-i / 4.5) + .72 * (i > 45 ? Math.exp(-(i - 45) / 6) : 0));
        const real = new Float32Array(19);
        const imaginary = new Float32Array(19);
        for (let harmonic = 1; harmonic < real.length; harmonic += 1) {
          for (const [index, sample] of samples.entries()) {
            const angle = 2 * Math.PI * harmonic * index / samples.length;
            real[harmonic] += sample * Math.cos(angle);
            imaginary[harmonic] += sample * Math.sin(angle);
          }
        }
        engine.setPeriodicWave(context.createPeriodicWave(real, imaginary));
        engine.frequency.value = 26;
        engine.connect(engineFilter);
        engine.start();
      } catch {
        context = undefined;
        return;
      }
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function motor(speed, turbo, active) {
    if (!engine || context?.state !== 'running') return;
    const now = context.currentTime;
    engine.frequency.setTargetAtTime(26 + speed * 1.35, now, .12);
    engineFilter.frequency.setTargetAtTime(180 + speed * 6 + (turbo ? 460 : 0), now, .12);
    throttle.gain.setTargetAtTime(active ? (turbo ? .20 : .12) : 0, now, .08);
  }

  function sweep(when, duration, from, to, volume, type) {
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(from, when);
    oscillator.frequency.exponentialRampToValueAtTime(to, when + duration);
    envelope.gain.setValueAtTime(.001, when);
    envelope.gain.exponentialRampToValueAtTime(volume, when + .012);
    envelope.gain.exponentialRampToValueAtTime(.001, when + duration);
    oscillator.connect(envelope).connect(output);
    oscillator.start(when);
    oscillator.stop(when + duration);
  }

  function crash(now) {
    sweep(now, .3, 135, 29, .38, 'triangle');
    const buffer = context.createBuffer(1, Math.floor(context.sampleRate * .33), context.sampleRate);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i += 1) {
      samples[i] = (Math.random() * 2 - 1) * (1 - i / samples.length) ** 2;
    }
    const noise = context.createBufferSource();
    noise.buffer = buffer;
    const filter = context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(2200, now);
    filter.frequency.exponentialRampToValueAtTime(170, now + .3);
    noise.connect(filter).connect(output);
    noise.start(now);
  }

  function play(event) {
    if (context?.state !== 'running') return;
    const now = context.currentTime;
    if (event.type === 'coin') {
      const base = 580 * 1.086 ** Math.min(event.combo - 1, 7);
      sweep(now, .1, base, base * 1.02, .22, 'sine');
      sweep(now + .055, .14, base * 1.52, base * 1.54, .16, 'triangle');
    } else if (event.type === 'boost') {
      sweep(now, .55, 110, 870, .16, 'sawtooth');
      sweep(now + .05, .48, 218, 1120, .09, 'triangle');
    } else if (event.type === 'crash') {
      crash(now);
    } else if (event.type === 'finish') {
      [392, 494, 587, 784].forEach((note, i) => sweep(now + i * .11, .29, note, note * 1.005, .19, 'triangle'));
    }
  }

  return { unlock, motor, play };
}
