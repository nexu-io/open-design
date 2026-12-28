export function createAudio() {
  let audio;
  let output;
  let scratch;
  let muted = false;

  async function unlock() {
    const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!Audio) return;
    try {
      if (!audio) {
        audio = new Audio();
        output = audio.createGain();
        output.gain.value = muted ? 0 : .52;
        output.connect(audio.destination);
        scratch = audio.createBuffer(1, Math.ceil(audio.sampleRate * .1), audio.sampleRate);
        const samples = scratch.getChannelData(0);
        let previous = 0;
        for (let i = 0; i < samples.length; i++) {
          const white = Math.random() * 2 - 1;
          samples[i] = (white - previous) * .5;
          previous = white;
        }
      }
      if (audio.state === 'suspended') await audio.resume();
    } catch {
      // The proofreader remains playable on hosts that disable audio.
    }
  }

  function paper(at, duration, frequency, volume) {
    const source = audio.createBufferSource();
    const filter = audio.createBiquadFilter();
    const gain = audio.createGain();
    source.buffer = scratch;
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(frequency, at);
    filter.frequency.exponentialRampToValueAtTime(frequency * .57, at + duration);
    filter.Q.value = .8;
    gain.gain.setValueAtTime(volume, at);
    gain.gain.exponentialRampToValueAtTime(.001, at + duration);
    source.connect(filter).connect(gain).connect(output);
    source.start(at, 0, duration);
  }

  function tone(at, from, to, duration, volume, shape = 'sine') {
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();
    oscillator.type = shape;
    oscillator.frequency.setValueAtTime(from, at);
    oscillator.frequency.exponentialRampToValueAtTime(to, at + duration);
    gain.gain.setValueAtTime(.001, at);
    gain.gain.linearRampToValueAtTime(volume, at + .008);
    gain.gain.exponentialRampToValueAtTime(.001, at + duration);
    oscillator.connect(gain).connect(output);
    oscillator.start(at);
    oscillator.stop(at + duration);
  }

  function play(cue, combo = 1) {
    if (!audio || audio.state !== 'running' || muted) return;
    const now = audio.currentTime + .009;
    switch (cue) {
      case 'reset':
        paper(now, .09, 1900, .19);
        paper(now + .035, .052, 1050, .11);
        break;
      case 'hit': {
        const pitch = 450 * 2 ** (Math.min(combo - 1, 5) / 12);
        paper(now, .046, 2800, .24);
        tone(now + .015, pitch, pitch * 1.45, .085, .18, 'triangle');
        break;
      }
      case 'miss':
        paper(now, .068, 920, .33);
        tone(now + .008, 175, 83, .11, .16, 'triangle');
        break;
      case 'win':
        paper(now, .08, 1600, .23);
        [523, 659, 784, 1047].forEach((pitch, index) => {
          tone(now + index * .076, pitch, pitch * .997, .28, .17);
          tone(now + index * .076, pitch * 2.01, pitch * 2, .12, .03);
        });
        break;
      case 'loss':
        paper(now, .09, 950, .2);
        tone(now, 230, 170, .19, .17, 'triangle');
        tone(now + .14, 142, 100, .3, .12);
        break;
    }
  }

  function toggle() {
    muted = !muted;
    if (output) output.gain.setTargetAtTime(muted ? 0 : .52, audio.currentTime, .015);
    return muted;
  }

  return { unlock, play, toggle };
}
