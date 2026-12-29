const COURT_SCALE = [392, 440, 523.25, 587.33, 659.25, 784, 880];

export function createAudio(muted = false) {
  let context;
  let output;
  let silent = muted;

  function unlock() {
    if (silent) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    try {
      if (!context) {
        context = new Audio();
        const master = context.createDynamicsCompressor();
        output = context.createGain();
        output.gain.value = .32;
        output.connect(master).connect(context.destination);
      }
      if (context.state === 'suspended') context.resume().catch(() => {});
    } catch {
      // Gameplay remains available if this preview cannot start Web Audio.
    }
  }

  function tone(time, frequency, volume, length, shape = 'sine', bend = frequency) {
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = shape;
    oscillator.frequency.setValueAtTime(frequency, time);
    oscillator.frequency.exponentialRampToValueAtTime(bend, time + length * .7);
    envelope.gain.setValueAtTime(.0001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + .008);
    envelope.gain.exponentialRampToValueAtTime(.0001, time + length);
    oscillator.connect(envelope).connect(output);
    oscillator.start(time);
    oscillator.stop(time + length + .01);
  }

  function jade(time, note, volume) {
    const frequency = COURT_SCALE[note];
    tone(time, frequency, volume, .39, 'triangle');
    tone(time, frequency * 2.76, volume * .27, .18);
    tone(time, frequency * 5.41, volume * .09, .07);
  }

  function play(event) {
    if (silent || !context || !output || context.state !== 'running') return;
    const now = context.currentTime;
    switch (event.type) {
      case 'start':
        [0, 2, 4].forEach((note, i) => jade(now + i * .075, note, .12));
        break;
      case 'single':
        tone(now, 220, .11, .075, 'triangle', 135);
        break;
      case 'pop': {
        const size = event.group.length;
        const index = Math.min(4, size - 2);
        tone(now, 155 + index * 24, .22, .105, 'sine', 62);
        jade(now + .022, index, .24);
        if (size >= 5) jade(now + .09, index + 2, .15);
        if (event.bonus) jade(now + .16, 6, .16);
        break;
      }
      case 'win':
        tone(now, 131, .2, .8, 'triangle', 124);
        [0, 2, 3, 5, 6].forEach((note, i) => jade(now + i * .105, note, .21));
        break;
      case 'loss':
        [4, 2, 0].forEach((note, i) => jade(now + i * .14, note, .12));
        break;
    }
  }

  function mute(value) {
    silent = value;
    if (output) output.gain.setTargetAtTime(value ? 0 : .32, context.currentTime, .025);
  }

  return { unlock, play, mute };
}
