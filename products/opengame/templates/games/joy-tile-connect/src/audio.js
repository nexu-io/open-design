const NOTES = [523.25, 587.33, 659.25, 783.99, 880, 987.77, 1046.5];

export function createAudio() {
  let context;
  let output;
  let muted = false;

  function unlock() {
    if (muted) return;
    try {
      if (!context) {
        const Audio = window.AudioContext || window.webkitAudioContext;
        if (!Audio) return;
        context = new Audio();
        output = context.createGain();
        output.gain.value = 0.58;
        const limiter = context.createDynamicsCompressor();
        limiter.threshold.value = -12;
        limiter.ratio.value = 8;
        output.connect(limiter);
        limiter.connect(context.destination);
      }
      if (context.state === 'suspended') context.resume().catch(() => {});
    } catch {
      // The puzzle stays playable when audio is unavailable.
    }
  }

  function tone(frequency, start, duration, strength, type = 'sine', endFrequency = frequency) {
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, start);
    oscillator.frequency.exponentialRampToValueAtTime(endFrequency, start + duration * 0.8);
    envelope.gain.setValueAtTime(0.0001, start);
    envelope.gain.exponentialRampToValueAtTime(strength, start + 0.009);
    envelope.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    oscillator.connect(envelope);
    envelope.connect(output);
    oscillator.start(start);
    oscillator.stop(start + duration + 0.015);
  }

  function ceramic(note, at, volume = 0.1) {
    tone(note, at, 0.23, volume, 'triangle');
    tone(note * 2.76, at, 0.07, volume * 0.23, 'sine', note * 2.72);
  }

  function play(event) {
    if (muted || context?.state !== 'running') return;
    const t = context.currentTime + 0.015;
    switch (event.type) {
      case 'select':
        tone(540 + event.size * 155, t, 0.08, 0.09, 'sine', 430 + event.size * 125);
        tone(1410 + event.size * 120, t, 0.035, 0.035, 'triangle', 1100);
        break;
      case 'match': {
        const offset = Math.min(4, event.combo - 1);
        for (let i = 0; i < event.tile.size; i++) ceramic(NOTES[offset + i], t + 0.055 * i);
        tone(180, t + 0.016, 0.17, 0.12, 'sine', 91);
        break;
      }
      case 'miss':
        tone(event.blocked ? 255 : 350, t, 0.11, 0.08, 'triangle', 170);
        break;
      case 'hint':
        ceramic(NOTES[3], t, 0.075);
        ceramic(NOTES[5], t + 0.1, 0.065);
        break;
      case 'mix':
        for (const [i, note] of [4, 2, 3, 0].entries()) ceramic(NOTES[note], t + i * 0.045, 0.062);
        break;
      case 'win':
        for (const [i, note] of [0, 2, 3, 6].entries()) ceramic(NOTES[note], t + 0.26 + 0.105 * i);
        tone(261.63, t + 0.56, 0.46, 0.11, 'sine');
        break;
      case 'loss':
        ceramic(NOTES[2], t, 0.08);
        ceramic(NOTES[0], t + 0.16, 0.06);
        break;
      case 'start':
        ceramic(NOTES[0], t, 0.065);
        ceramic(NOTES[3], t + 0.09, 0.08);
        break;
    }
  }

  return {
    unlock, play,
    mute(value) {
      muted = value;
      if (output) output.gain.setTargetAtTime(value ? 0 : 0.58, context.currentTime, 0.035);
    },
  };
}
