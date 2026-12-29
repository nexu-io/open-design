export function createAudio() {
  let context;
  let output;
  let muted = false;

  function unlock() {
    if (muted || !window.AudioContext) return;
    if (!context) {
      context = new AudioContext();
      output = context.createGain();
      output.gain.value = .58;
      output.connect(context.destination);
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function mode(frequency, amplitude, decay, time, bend = 1, shape = 'sine') {
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = shape;
    oscillator.frequency.setValueAtTime(frequency, time);
    if (bend !== 1) oscillator.frequency.exponentialRampToValueAtTime(frequency * bend, time + decay * .65);
    envelope.gain.setValueAtTime(.0001, time);
    envelope.gain.exponentialRampToValueAtTime(amplitude, time + .007);
    envelope.gain.exponentialRampToValueAtTime(.0001, time + decay);
    oscillator.connect(envelope).connect(output);
    oscillator.start(time);
    oscillator.stop(time + decay + .01);
  }

  function block(time, strength = 1) {
    mode(122, .25 * strength, .2, time, .67, 'triangle');
    mode(385, .17 * strength, .095, time, .83);
    mode(938, .075 * strength, .065, time, .92);
  }

  function string(time, frequency, strength = 1) {
    mode(frequency, .105 * strength, .39, time, .996, 'triangle');
    mode(frequency * 2.99, .04 * strength, .13, time);
    mode(frequency * 5.03, .012 * strength, .08, time);
  }

  function gong(time, strength = 1) {
    block(time, strength);
    for (const [pitch, amount, decay] of [[152, .09, .76], [246, .07, 1.16], [381, .044, .85], [569, .022, .63], [886, .013, .46]]) {
      mode(pitch, amount * strength, decay, time + .014, .987);
    }
  }

  function play({ type, combo = 1 }) {
    if (!context || context.state === 'closed' || muted) return;
    const time = context.currentTime + .015;
    switch (type) {
      case 'open': block(time, .58); gong(time + .15, .42); break;
      case 'select': block(time, .18); break;
      case 'correct': {
        const scale = [293.66, 329.63, 392, 440, 523.25];
        string(time, scale[Math.max(0, Math.min(scale.length - 1, combo - 1))], .83);
        break;
      }
      case 'hint': string(time, 392, .56); string(time + .11, 293.66, .47); break;
      case 'word': string(time + .08, 440, .64); string(time + .16, 587.33, .62); break;
      case 'wrong': block(time, .71); break;
      case 'loss': string(time + .18, 196, .68); break;
      case 'win':
        gong(time + .10, .77);
        [293.66, 392, 440, 587.33].forEach((pitch, i) => string(time + .2 + i * .115, pitch, .7));
        break;
      default: break;
    }
  }

  function setMuted(value) {
    muted = value;
    if (output) output.gain.setTargetAtTime(muted ? 0 : .58, context.currentTime, .035);
    if (!muted) unlock();
  }

  return { unlock, play, setMuted };
}
