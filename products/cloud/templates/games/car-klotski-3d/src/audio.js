export function createAudio() {
  let context;
  let bus;
  let muted = false;

  function unlock() {
    if (muted) return;
    try {
      if (!context) {
        const Audio = window.AudioContext || window.webkitAudioContext;
        if (!Audio) return;
        context = new Audio();
        bus = context.createGain();
        bus.gain.value = 0.55;
        bus.connect(context.destination);
      }
      if (context.state === 'suspended') void context.resume().catch(() => {});
    } catch {
      // Sound is optional when the device cannot start an audio context.
    }
  }

  function voice(type, start, end, time, duration, peak, filterFrequency) {
    const wave = context.createOscillator();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    wave.type = type;
    wave.frequency.setValueAtTime(start, time);
    wave.frequency.exponentialRampToValueAtTime(end, time + duration);
    filter.type = 'lowpass';
    filter.frequency.value = filterFrequency;
    envelope.gain.setValueAtTime(0.001, time);
    envelope.gain.exponentialRampToValueAtTime(peak, time + 0.015);
    envelope.gain.exponentialRampToValueAtTime(0.001, time + duration);
    wave.connect(filter).connect(envelope).connect(bus);
    wave.start(time);
    wave.stop(time + duration + 0.012);
  }

  function play(cue, cells = 1) {
    if (!context || !bus || muted) return;
    const now = context.currentTime;
    if (cue === 'slide' || cue === 'undo') {
      const roll = Math.min(0.28, 0.07 + cells * 0.04);
      voice('sawtooth', cue === 'slide' ? 72 : 106, cue === 'slide' ? 103 : 68, now, roll, 0.16, 240);
      voice('triangle', 780, 230, now + roll * 0.72, 0.075, 0.13, 1100);
    } else if (cue === 'blocked') {
      voice('triangle', 108, 63, now, 0.08, 0.14, 360);
    } else if (cue === 'clear') {
      voice('sine', 620, 621, now, 0.12, 0.12, 1500);
      voice('sine', 830, 831, now + 0.09, 0.17, 0.11, 1500);
    } else if (cue === 'exit') {
      voice('sawtooth', 48, 168, now, 0.46, 0.19, 310);
      voice('triangle', 87, 226, now + 0.06, 0.49, 0.09, 450);
    } else if (cue === 'win') {
      [392, 493.88, 587.33, 783.99].forEach((pitch, beat) =>
        voice('triangle', pitch, pitch, now + beat * 0.085, 0.28, 0.10, 2200));
    }
  }

  function setMuted(value) {
    muted = value;
    if (bus) bus.gain.setTargetAtTime(muted ? 0 : 0.55, context.currentTime, 0.025);
    if (!muted) unlock();
  }

  return { unlock, play, setMuted, get muted() { return muted; } };
}
