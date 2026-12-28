export function createAudio(muted = false) {
  let context;
  let output;
  let grit;
  let lastMark = -1;

  function unlock() {
    if (muted || !globalThis.AudioContext) return;
    if (!context) {
      context = new AudioContext();
      output = context.createGain();
      output.gain.value = .42;
      output.connect(context.destination);
      grit = context.createBuffer(1, Math.floor(context.sampleRate * .17), context.sampleRate);
      const samples = grit.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function pluck(hz, delay, length, volume, glide = 1, type = 'sine') {
    if (!context || muted) return;
    const now = context.currentTime + delay;
    const tone = context.createOscillator();
    const envelope = context.createGain();
    tone.type = type;
    tone.frequency.setValueAtTime(hz, now);
    tone.frequency.exponentialRampToValueAtTime(hz * glide, now + length);
    envelope.gain.setValueAtTime(.001, now);
    envelope.gain.exponentialRampToValueAtTime(volume, now + .008);
    envelope.gain.exponentialRampToValueAtTime(.001, now + length);
    tone.connect(envelope).connect(output);
    tone.start(now);
    tone.stop(now + length);
  }

  function brush(hz, duration, gain) {
    if (!context || muted) return;
    const now = context.currentTime;
    const noise = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    noise.buffer = grit;
    filter.type = 'bandpass';
    filter.frequency.value = hz;
    filter.Q.value = 1.5;
    envelope.gain.setValueAtTime(gain, now);
    envelope.gain.exponentialRampToValueAtTime(.001, now + duration);
    noise.connect(filter).connect(envelope).connect(output);
    noise.start(now);
    noise.stop(now + duration);
  }

  function mark(fraction) {
    if (!context || muted || context.currentTime - lastMark < .045) return;
    lastMark = context.currentTime;
    brush(650 + fraction * 1480, .06, .072);
    pluck(306 + fraction * 210, 0, .045, .016, .9, 'triangle');
  }

  function cue(type, event = {}) {
    if (type === 'seal') {
      [392, 587, 784].forEach((hz, i) => pluck(hz, i * .029, .25, .12));
    } else if (type === 'block') {
      const rock = event.kind === 'rock';
      const hz = rock ? 124 : event.kind === 'dart' ? 640 : 320;
      brush(rock ? 430 : 1200, .09, .14);
      pluck(hz * Math.min(1.5, 1 + (event.combo - 1) * .075), 0, .17, .18, .74, 'triangle');
      pluck(hz * 2.51, .013, .13, .05);
    } else if (type === 'victory') {
      [392, 494, 587, 784, 988].forEach((hz, i) => pluck(hz, i * .083, .43, .12));
      pluck(196, .17, .55, .13);
    } else if (type === 'gameover') {
      brush(250, .16, .16);
      pluck(294, 0, .28, .11, .76, 'triangle');
      pluck(139, .09, .36, .12, .63);
    } else if (type === 'tap') {
      pluck(520, 0, .1, .08, 1.12);
    }
  }

  function setMuted(next) {
    muted = next;
    if (output) output.gain.value = muted ? 0 : .42;
    if (!muted) unlock();
  }

  return { unlock, mark, cue, setMuted };
}
