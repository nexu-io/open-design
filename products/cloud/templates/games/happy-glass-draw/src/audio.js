export function createAudio() {
  let context;
  let output;
  let splash;
  let muted = false;
  let lastDrop = -1;

  function unlock() {
    if (muted) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    try {
      if (!context) {
        context = new Audio();
        output = context.createGain();
        output.gain.value = .36;
        output.connect(context.destination);
        splash = context.createBuffer(1, Math.ceil(context.sampleRate * .17), context.sampleRate);
        const samples = splash.getChannelData(0);
        let smooth = 0;
        for (let i = 0; i < samples.length; i++) {
          smooth = .72 * smooth + .28 * (Math.random() * 2 - 1);
          samples[i] = smooth * (1 - i / samples.length) ** 2;
        }
      }
      if (context.state === 'suspended') context.resume().catch(() => {});
    } catch {
      // Audio is optional in embedded previews.
    }
  }

  function bubble(from, to, duration, volume, delay = 0) {
    const when = context.currentTime + delay;
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(from, when);
    oscillator.frequency.exponentialRampToValueAtTime(to, when + duration);
    envelope.gain.setValueAtTime(.0001, when);
    envelope.gain.exponentialRampToValueAtTime(volume, when + .012);
    envelope.gain.exponentialRampToValueAtTime(.0001, when + duration);
    oscillator.connect(envelope).connect(output);
    oscillator.start(when);
    oscillator.stop(when + duration);
  }

  function fizz(volume, frequency) {
    const noise = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const gain = context.createGain();
    noise.buffer = splash;
    filter.type = 'bandpass';
    filter.frequency.value = frequency;
    filter.Q.value = .8;
    gain.gain.value = volume;
    noise.connect(filter).connect(gain).connect(output);
    noise.start();
  }

  function event(name, game) {
    if (muted || context?.state !== 'running' || !splash) return;
    if (name === 'pour') {
      fizz(.45, 1450);
      bubble(630, 230, .19, .22);
    } else if (name === 'catch' && context.currentTime - lastDrop > .078) {
      lastDrop = context.currentTime;
      const pitch = 410 + game.caught * 11 + (game.caught % 3) * 40;
      bubble(pitch, pitch * .49, .087, .15);
      fizz(.2, 1700);
    } else if (name === 'win') {
      fizz(.5, 2060);
      [523, 659, 784, 1047].forEach((pitch, i) => bubble(pitch * 1.08, pitch, .33, .18, i * .074));
    } else if (name === 'loss') {
      bubble(375, 205, .16, .19);
      bubble(253, 111, .23, .17, .12);
    }
  }

  function setMuted(next) {
    muted = next;
    if (output) output.gain.setTargetAtTime(muted ? 0 : .36, context.currentTime, .015);
  }

  return { unlock, event, setMuted };
}
