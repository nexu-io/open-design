// A till bell, paper slips, and a short storefront fanfare form the sound palette.
export function createAudio() {
  let context;
  let output;
  let paper;
  let muted = false;
  let lastBell = 0;

  async function unlock() {
    if (!context) {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      context = new Audio();
      output = context.createGain();
      output.gain.value = muted ? 0 : .32;
      output.connect(context.destination);
      paper = context.createBuffer(1, Math.round(context.sampleRate * .13), context.sampleRate);
      const samples = paper.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = (Math.random() * 2 - 1) * (1 - i / samples.length);
    }
    if (context.state === 'suspended') await context.resume();
  }

  function tone(hz, at, length, gain, type = 'sine', fall = 1) {
    const voice = context.createOscillator();
    const env = context.createGain();
    voice.type = type;
    voice.frequency.setValueAtTime(hz, at);
    voice.frequency.exponentialRampToValueAtTime(hz * fall, at + length);
    env.gain.setValueAtTime(.001, at);
    env.gain.exponentialRampToValueAtTime(gain, at + .009);
    env.gain.exponentialRampToValueAtTime(.001, at + length);
    voice.connect(env).connect(output);
    voice.start(at);
    voice.stop(at + length + .012);
  }

  function receipt(at) {
    const voice = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const env = context.createGain();
    voice.buffer = paper;
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(2500, at);
    filter.frequency.exponentialRampToValueAtTime(900, at + .1);
    env.gain.value = .3;
    voice.connect(filter).connect(env).connect(output);
    voice.start(at);
  }

  function play(type, combo = 1) {
    if (muted || context?.state !== 'running') return;
    const now = context.currentTime;
    if (type === 'deposit' || type === 'ready') {
      if (now - lastBell < .27) return;
      lastBell = now;
      tone(type === 'ready' ? 1046 : 784, now, .12, .075, 'triangle');
    } else if (type === 'collect') {
      const root = 784 * 2 ** ((combo - 1) / 12);
      receipt(now);
      tone(root, now, .22, .20, 'triangle');
      tone(root * 1.5, now + .052, .28, .15);
      tone(root * 2.76, now + .057, .12, .055);
    } else if (type === 'victory') {
      [523, 659, 784, 1046, 1319].forEach((note, i) => tone(note, now + i * .09, .32, .16, 'triangle'));
      tone(262, now, .6, .16);
    } else if (type === 'gameover') {
      [440, 330, 247].forEach((note, i) => tone(note, now + i * .13, .28, .15, 'triangle'));
    } else if (type === 'hire' || type === 'upgrade' || type === 'open' || type === 'start') {
      receipt(now);
      const base = type === 'hire' ? 440 : 523;
      [1, 1.25, 1.5].forEach((ratio, i) => tone(base * ratio, now + i * .046, .18, .14, 'triangle'));
    }
  }

  return {
    unlock,
    play,
    get muted() { return muted; },
    toggle() {
      muted = !muted;
      if (output) output.gain.setTargetAtTime(muted ? 0 : .32, context.currentTime, .02);
      return muted;
    },
  };
}
