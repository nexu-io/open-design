const THEMES = {
  tools: [293.66, 369.99, 440, 587.33],
  flowers: [329.63, 392, 493.88, 659.25],
  decor: [261.63, 349.23, 440, 523.25],
};

export function createAudio() {
  let context;
  let output;
  let muted = false;

  function unlock() {
    const Audio = window.AudioContext ?? window.webkitAudioContext;
    if (!Audio || muted) return;
    try {
      if (!context) {
        context = new Audio();
        output = context.createGain();
        output.gain.value = .22;
        output.connect(context.destination);
      }
      if (context.state === 'suspended') context.resume().catch(() => {});
    } catch {
      context = null;
      output = null;
    }
  }

  function pluck(hz, when, decay, volume, character = 'sine') {
    const voice = context.createOscillator();
    const envelope = context.createGain();
    voice.type = character;
    voice.frequency.setValueAtTime(hz, when);
    envelope.gain.setValueAtTime(.0001, when);
    envelope.gain.exponentialRampToValueAtTime(volume, when + .009);
    envelope.gain.exponentialRampToValueAtTime(.0001, when + decay);
    voice.connect(envelope).connect(output);
    voice.start(when);
    voice.stop(when + decay + .012);
  }

  function play(event) {
    if (muted || context?.state !== 'running') return;
    const now = context.currentTime;
    const scale = THEMES[event.family] ?? THEMES.tools;
    if (event.type === 'supply' || event.type === 'move') {
      pluck(event.type === 'supply' ? scale[0]/2 : 177, now, .085, .26, 'triangle');
    } else if (event.type === 'merge') {
      const root = scale[Math.min(event.tier - 2, 3)];
      const lift = event.combo >= 3 ? 2 : 1;
      pluck(root * lift, now, .24, .31, 'triangle');
      pluck(root * 1.5 * lift, now + .045, .28, .27);
      pluck(root * 2 * lift, now + .095, .37, .16);
    } else if (event.type === 'order') {
      [1, 1.25, 1.5, 2].forEach((ratio, i) => pluck(scale[0] * ratio, now + i * .087, .43, .25, i < 2 ? 'triangle' : 'sine'));
      pluck(scale[0]/2, now + .16, .45, .18);
    }
  }

  return {
    unlock, play,
    toggle() {
      muted = !muted;
      if (output) output.gain.setTargetAtTime(muted ? 0 : .22, context.currentTime, .016);
      if (!muted) unlock();
      return muted;
    },
  };
}
