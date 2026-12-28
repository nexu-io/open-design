import { sdkStorage } from './sdk.js';
const BASS = [43, 43, 46, 43, 39, 39, 41, 41];
const LEAD = [67, null, 70, 74, null, 72, 67, null, 65, null, 70, 74, 72, null, 65, null];
const pitch = note => 440 * 2 ** ((note - 69) / 12);

export function createAudio() {
  let context;
  let master;
  let engine;
  let harmonic;
  let engineGain;
  let engineFilter;
  let noise;
  let tireFilter;
  let tireGain;
  let nextBeat = 0;
  let beat = 0;
  let muted = false;

  try {
    muted = sdkStorage.getItem('apex-drift-muted') === 'true';
  } catch {
    // Storage may be unavailable inside a host frame.
  }

  function unlock() {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    if (!context) {
      try {
        context = new AudioContext();
        master = context.createGain();
        master.gain.value = muted ? 0 : 0.45;
        master.connect(context.destination);
        engine = context.createOscillator();
        engine.type = 'sawtooth';
        engine.frequency.value = 48;
        engineGain = context.createGain();
        engineGain.gain.value = 0;
        engineFilter = context.createBiquadFilter();
        engineFilter.type = 'lowpass';
        engineFilter.frequency.value = 155;
        engine.connect(engineFilter).connect(engineGain).connect(master);
        engine.start();
        harmonic = context.createOscillator();
        const harmonicGain = context.createGain();
        harmonic.type = 'triangle';
        harmonicGain.gain.value = 0.45;
        harmonic.connect(harmonicGain).connect(engineFilter);
        harmonic.start();
        noise = context.createBuffer(1, context.sampleRate * 0.55, context.sampleRate);
        const samples = noise.getChannelData(0);
        for (let index = 0; index < samples.length; index += 1) samples[index] = Math.random() * 2 - 1;
        const tire = context.createBufferSource();
        tire.buffer = noise;
        tire.loop = true;
        tireFilter = context.createBiquadFilter();
        tireFilter.type = 'bandpass';
        tireFilter.Q.value = 4.8;
        tireGain = context.createGain();
        tireGain.gain.value = 0;
        tire.connect(tireFilter).connect(tireGain).connect(master);
        tire.start();
      } catch {
        context = undefined;
        return;
      }
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function tone(frequency, time, length, volume, type = 'triangle', end = frequency) {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, time);
    oscillator.frequency.exponentialRampToValueAtTime(end, time + length);
    gain.gain.setValueAtTime(0.001, time);
    gain.gain.exponentialRampToValueAtTime(volume, time + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, time + length);
    oscillator.connect(gain).connect(master);
    oscillator.start(time);
    oscillator.stop(time + length + 0.018);
    oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
  }

  function burst(type, time) {
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const gain = context.createGain();
    const crash = type === 'crash';
    const turbo = type === 'perfect';
    const length = crash ? 0.50 : turbo ? 0.48 : 0.17;
    source.buffer = noise;
    filter.type = crash ? 'lowpass' : 'bandpass';
    filter.frequency.setValueAtTime(crash ? 850 : turbo ? 460 : 1280, time);
    filter.frequency.exponentialRampToValueAtTime(crash ? 52 : turbo ? 3850 : 570, time + length);
    gain.gain.setValueAtTime(crash ? 0.34 : turbo ? 0.21 : 0.13, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + length);
    source.connect(filter).connect(gain).connect(master);
    source.start(time);
    source.stop(time + length);
    source.onended = () => { source.disconnect(); filter.disconnect(); gain.disconnect(); };
  }

  function play(event) {
    if (!context || context.state !== 'running' || muted) return;
    const time = context.currentTime;
    if (event === 'drift' || event === 'crash' || event === 'perfect') burst(event, time);
    if (event === 'crash') tone(90, time, 0.38, 0.16, 'triangle', 30);
    if (event === 'orb') tone(1060, time, 0.085, 0.039, 'sine', 1560);
    if (event === 'perfect') tone(126, time, 0.33, 0.07, 'sine', 730);
    if (event === 'perfect' || event === 'finish') {
      const melody = event === 'perfect' ? [72, 79, 84] : [67, 74, 79, 83, 86];
      melody.forEach((note, index) => tone(pitch(note), time + index * 0.068, 0.19, 0.10));
    }
    if (event === 'start') tone(260, time, 0.16, 0.10, 'triangle', 440);
  }

  function update(state, speed, drift, boost) {
    if (!context || context.state !== 'running') return;
    const time = context.currentTime;
    const playing = state === 'playing';
    engineGain.gain.setTargetAtTime(playing ? 0.105 + drift * 0.016 : 0, time, 0.08);
    const rpm = 29 + speed * 1.36 + boost * 22;
    engine.frequency.setTargetAtTime(rpm, time, 0.06);
    harmonic.frequency.setTargetAtTime(rpm * 1.98, time, 0.06);
    tireFilter.frequency.setTargetAtTime(730 + speed * 13 + Math.sin(time * 18) * 90, time, 0.08);
    tireGain.gain.setTargetAtTime(playing ? drift ** 1.8 * 0.33 : 0, time, 0.065);
    engineFilter.frequency.setTargetAtTime(105 + speed * 4.2 + boost * 160, time, 0.12);
    if (!playing || muted) {
      nextBeat = 0;
      return;
    }
    if (!nextBeat || nextBeat < time - 0.25) nextBeat = time + 0.04;
    while (nextBeat < time + 0.1) {
      if (beat % 2 === 0) {
        tone(pitch(BASS[Math.floor(beat / 2) % BASS.length]), nextBeat, 0.18, 0.051);
      }
      const note = LEAD[beat % LEAD.length];
      if (note !== null) tone(pitch(note), nextBeat, 0.28, 0.026, 'sine');
      if (beat % 4 === 0) tone(100, nextBeat, 0.12, 0.083, 'sine', 43);
      nextBeat += 0.227;
      beat += 1;
    }
  }

  return {
    unlock, play, update,
    isMuted: () => muted,
    toggle() {
      muted = !muted;
      if (context) master.gain.setTargetAtTime(muted ? 0 : 0.45, context.currentTime, 0.045);
      try { sdkStorage.setItem('apex-drift-muted', String(muted)); } catch {}
      return muted;
    },
  };
}
