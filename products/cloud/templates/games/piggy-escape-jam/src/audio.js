export function createAudio() {
  let context;
  let output;
  let muted = false;

  function arm() {
    if (muted) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!context) {
      context = new Audio();
      output = context.createGain();
      output.gain.value = .28;
      output.connect(context.destination);
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function voice(at, { wave, from, to, length, gain, formant }) {
    const osc = context.createOscillator();
    const envelope = context.createGain();
    osc.type = wave;
    osc.frequency.setValueAtTime(from, at);
    osc.frequency.exponentialRampToValueAtTime(to, at + length);
    envelope.gain.setValueAtTime(.001, at);
    envelope.gain.exponentialRampToValueAtTime(gain, at + Math.min(.018, length / 3));
    envelope.gain.exponentialRampToValueAtTime(.001, at + length);
    if (formant) {
      const nose = context.createBiquadFilter();
      nose.type = 'bandpass';
      nose.Q.value = 2.2;
      nose.frequency.setValueAtTime(formant, at);
      nose.frequency.exponentialRampToValueAtTime(formant * .63, at + length);
      osc.connect(nose).connect(envelope);
    } else {
      osc.connect(envelope);
    }
    envelope.connect(output);
    osc.start(at);
    osc.stop(at + length + .01);
  }

  function play(kind, combo = 1) {
    if (!context || muted) return;
    const at = context.currentTime + .005;
    if (kind === 'release') {
      const pitch = 1 + (combo - 1) * .085;
      voice(at, { wave: 'sawtooth', from: 165 * pitch, to: 274 * pitch, length: .105, gain: .2, formant: 730 });
      voice(at + .08, { wave: 'sawtooth', from: 250 * pitch, to: 127 * pitch, length: .14, gain: .18, formant: 590 });
      for (let hoof = 0; hoof < 4; hoof++) {
        voice(at + .16 + hoof * .052, { wave: 'triangle', from: 148 - hoof * 8, to: 69, length: .043, gain: .16 - hoof * .03 });
      }
    } else if (kind === 'blocked') {
      voice(at, { wave: 'triangle', from: 162, to: 62, length: .13, gain: .25 });
      voice(at + .05, { wave: 'sawtooth', from: 124, to: 82, length: .22, gain: .16, formant: 560 });
    } else if (kind === 'gameover' || kind === 'victory') {
      const notes = kind === 'victory' ? [392, 494, 587, 784, 880] : [393, 330, 294];
      notes.forEach((note, i) => {
        voice(at + .12 * i, { wave: 'triangle', from: note * 1.013, to: note, length: .22, gain: .18 });
        voice(at + .12 * i, { wave: 'sine', from: note * 2.01, to: note * 2, length: .12, gain: .05 });
      });
    } else if (kind === 'hint' || kind === 'start') {
      voice(at, { wave: 'sine', from: 565, to: 694, length: .105, gain: .13 });
      voice(at + .088, { wave: 'sine', from: 705, to: 930, length: .14, gain: .11 });
    }
  }

  function toggle() {
    muted = !muted;
    if (!muted) arm();
    if (output) output.gain.setTargetAtTime(muted ? 0 : .28, context.currentTime, .015);
    return muted;
  }

  return { arm, play, toggle };
}
