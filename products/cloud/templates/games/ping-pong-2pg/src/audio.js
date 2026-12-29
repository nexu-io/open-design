export function createAudio() {
  let context;
  let output;
  let clickBuffer;
  let muted = false;

  function unlock() {
    if (muted) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    try {
      if (!context) {
        context = new Audio();
        output = context.createGain();
        output.gain.value = .46;
        output.connect(context.destination);

        clickBuffer = context.createBuffer(1, Math.ceil(context.sampleRate * .075), context.sampleRate);
        const samples = clickBuffer.getChannelData(0);
        for (let i = 0; i < samples.length; i++) {
          samples[i] = (Math.random() * 2 - 1) * Math.exp(-i / (context.sampleRate * .009));
        }
      }
      if (context.state === 'suspended') context.resume().catch(() => {});
    } catch {
      // The game remains playable when audio is unavailable.
    }
  }

  function resonator(frequency, duration, volume, when, type = 'sine', pitchDrop = .56) {
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, when);
    oscillator.frequency.exponentialRampToValueAtTime(frequency * pitchDrop, when + duration);
    envelope.gain.setValueAtTime(.0001, when);
    envelope.gain.exponentialRampToValueAtTime(volume, when + .004);
    envelope.gain.exponentialRampToValueAtTime(.0001, when + duration);
    oscillator.connect(envelope).connect(output);
    oscillator.start(when);
    oscillator.stop(when + duration + .01);
  }

  function impact(when, frequency, volume, filterType) {
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const gain = context.createGain();
    source.buffer = clickBuffer;
    filter.type = filterType;
    filter.frequency.value = frequency;
    gain.gain.value = volume;
    source.connect(filter).connect(gain).connect(output);
    source.start(when);
  }

  function play(type, event = {}) {
    if (!context || muted || context.state !== 'running') return;
    const now = context.currentTime;
    if (type === 'hit') {
      const pitch = (event.index === 0 ? 265 : 326) + Math.abs(event.offset) * 140;
      impact(now, pitch * 7, .29, 'bandpass');
      resonator(pitch, .13, .42, now, 'triangle');
      resonator(pitch * 3.1, .055, .10, now);
    }
    if (type === 'rail') {
      impact(now, 1300, .16, 'lowpass');
      resonator(165, .095, .22, now, 'triangle');
    }
    if (type === 'serve') resonator(490, .15, .14, now, 'sine', .85);
    if (type === 'point') {
      const pitches = event.index === 0 ? [440, 660] : [294, 196];
      pitches.forEach((pitch, i) => resonator(pitch, .23, .20, now + i * .09, 'triangle', .98));
    }
    if (type === 'win' || type === 'loss') {
      const pitches = type === 'win' ? [392, 523, 659, 784] : [392, 294, 220];
      pitches.forEach((pitch, i) => resonator(pitch, .32, .16, now + .2 + i * .115, 'triangle', .995));
    }
  }

  function toggle() {
    muted = !muted;
    if (!muted) unlock();
    if (output) {
      output.gain.cancelScheduledValues(context.currentTime);
      output.gain.setTargetAtTime(muted ? 0 : .46, context.currentTime, .015);
    }
    return muted;
  }

  return { unlock, play, toggle };
}
