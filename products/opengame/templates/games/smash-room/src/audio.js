import { PROPS } from './config.js';

export function createAudio() {
  let ctx;
  let output;
  let grit;
  let muted = false;

  function unlock() {
    if (muted) return;
    const AudioEngine = window.AudioContext || window.webkitAudioContext;
    if (!AudioEngine) return;
    if (!ctx) {
      ctx = new AudioEngine();
      output = ctx.createGain();
      output.gain.value = .54;
      output.connect(ctx.destination);
      grit = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * .38), ctx.sampleRate);
      const data = grit.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  }

  function note(type, start, end, delay, duration, volume) {
    const now = ctx.currentTime + delay;
    const node = ctx.createOscillator();
    const gain = ctx.createGain();
    node.type = type;
    node.frequency.setValueAtTime(start, now);
    node.frequency.exponentialRampToValueAtTime(end, now + duration);
    gain.gain.setValueAtTime(.001, now);
    gain.gain.linearRampToValueAtTime(volume, now + .005);
    gain.gain.exponentialRampToValueAtTime(.001, now + duration);
    node.connect(gain).connect(output);
    node.start(now);
    node.stop(now + duration);
  }

  function noise(type, frequency, end, delay, duration, volume) {
    const now = ctx.currentTime + delay;
    const source = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    source.buffer = grit;
    filter.type = type;
    filter.frequency.setValueAtTime(frequency, now);
    filter.frequency.exponentialRampToValueAtTime(end, now + duration);
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(.001, now + duration);
    source.connect(filter).connect(gain).connect(output);
    source.start(now);
    source.stop(now + duration);
  }

  function impact(event) {
    if (!ctx || muted) return;
    const { sound } = PROPS[event.prop.kind];
    const smash = Boolean(event.points);
    if (event.primary) {
      noise('bandpass', 220 + event.tool * 160, 1180, 0, .055, .36);
      note('sine', 111 - event.tool * 13, 37, .013, .18, .55);
    }
    if (sound === 'glass') {
      noise('highpass', 4200, 2150, .018, smash ? .22 : .08, .57);
      for (let i = 0; i < (smash ? 4 : 1); i++) {
        const frequency = 1160 + Math.random() * 2000;
        note('sine', frequency, frequency * .9, .02 + i * .024, .11, .13);
      }
    } else if (sound === 'wood') {
      noise('lowpass', 2630, 260, .02, .16, .59);
      note('triangle', 260, 104, .017, .09, .23);
      if (smash) noise('bandpass', 1800, 740, .06, .21, .35);
    } else {
      noise('bandpass', 1770, 385, .015, .2, .52);
      for (const frequency of [353, 587, 971]) {
        note('triangle', frequency, frequency * .94, .018, smash ? .29 : .12, .095);
      }
    }
    if (smash && event.combo > 1) {
      const pitch = 370 * 2 ** ((event.combo + 1) / 12);
      note('sine', pitch, pitch, .06, .19, .21);
    }
  }

  function cue(name) {
    if (!ctx || muted) return;
    const phrases = {
      load: [108, 165],
      victory: [220, 330, 440, 554],
      gameover: [155, 110, 73],
    };
    phrases[name]?.forEach((pitch, i) => note('triangle', pitch, pitch * .998, i * .087, .22, .23));
  }

  function toggle() {
    muted = !muted;
    if (output) output.gain.setTargetAtTime(muted ? 0 : .54, ctx.currentTime, .016);
    if (!muted) unlock();
    return muted;
  }

  return { unlock, impact, cue, toggle };
}
