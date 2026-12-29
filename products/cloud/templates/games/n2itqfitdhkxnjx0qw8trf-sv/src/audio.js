const SCALE = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24, 26, 28, 31, 33, 36];

export function createAudio() {
  let context;
  let output;
  let muted = false;

  function unlock() {
    if (muted || !window.AudioContext) return;
    try {
      if (!context) {
        context = new AudioContext();
        output = context.createGain();
        output.gain.value = .6;
        output.connect(context.destination);
      }
      if (context.state === 'suspended') context.resume().catch(() => {});
    } catch {
      // Keep the garden playable if the browser cannot start audio.
    }
  }

  function voice(note, start, velocity, release, type) {
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = type;
    oscillator.frequency.value = 440 * 2 ** ((note - 69) / 12);
    envelope.gain.setValueAtTime(.0001, start);
    envelope.gain.exponentialRampToValueAtTime(velocity, start + .022);
    envelope.gain.exponentialRampToValueAtTime(.0001, start + release);
    oscillator.connect(envelope).connect(output);
    oscillator.start(start);
    oscillator.stop(start + release + .02);
    oscillator.onended = () => { oscillator.disconnect(); envelope.disconnect(); };
  }

  function play(gesture, stage) {
    if (!output || muted || context.state === 'closed') return;
    const now = context.currentTime;
    const note = stage.root + SCALE[Math.floor(gesture.depth * (SCALE.length - 1))];
    voice(note, now, .065, .44, 'sine');
    voice(note + 12, now + .012, .012 + gesture.combo * .0015, .24, 'triangle');
    if (gesture.bloom) {
      voice(stage.root + 12, now + .08, .047, .95, 'sine');
      voice(stage.root + 19, now + .17, .038, .85, 'sine');
      voice(stage.root + 24, now + .27, .025, .75, 'triangle');
    }
  }

  function toggle() {
    muted = !muted;
    if (!muted) unlock();
    if (output) output.gain.setTargetAtTime(muted ? 0 : .6, context.currentTime, .025);
    return !muted;
  }

  return { unlock, play, toggle };
}
