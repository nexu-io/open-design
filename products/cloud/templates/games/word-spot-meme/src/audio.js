export function createAudio() {
  let context;

  function unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    try {
      context ??= new Audio();
      if (context.state === 'suspended') context.resume().catch(() => {});
    } catch {
      // The round stays playable when audio is unavailable.
    }
  }

  // An ink-block tap with a bright, quickly decaying wooden overtone.
  function block(at, pitch, strength, length = 0.18) {
    [[1, strength, length], [2.76, strength * 0.32, length * 0.22]].forEach(([ratio, volume, decay]) => {
      const voice = context.createOscillator();
      const envelope = context.createGain();
      voice.type = 'sine';
      voice.frequency.setValueAtTime(pitch * ratio, at);
      voice.frequency.exponentialRampToValueAtTime(pitch * ratio * 0.91, at + decay);
      envelope.gain.setValueAtTime(0.001, at);
      envelope.gain.exponentialRampToValueAtTime(volume, at + 0.006);
      envelope.gain.exponentialRampToValueAtTime(0.001, at + decay);
      voice.connect(envelope).connect(context.destination);
      voice.start(at);
      voice.stop(at + decay + 0.02);
    });
  }

  function play(cue, streak = 1) {
    if (context?.state !== 'running') return;
    const now = context.currentTime;
    const lift = 1 + Math.min(streak - 1, 4) * 0.055;
    const phrases = {
      start: [[392, 0], [523, 0.08]],
      hit: [[587 * lift, 0], [784 * lift, 0.07], [988 * lift, 0.14]],
      miss: [[172, 0], [124, 0.06]],
      hurry: [[440, 0]],
      loss: [[330, 0], [262, 0.11], [196, 0.23]],
      finale: [[523, 0], [659, 0.09], [784, 0.18], [1047, 0.28]],
    };
    phrases[cue].forEach(([pitch, offset]) => {
      block(now + offset, pitch, cue === 'hurry' ? 0.035 : 0.105);
    });
  }

  return { unlock, play };
}
