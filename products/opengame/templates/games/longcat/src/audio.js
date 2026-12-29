const NOTES = [523.25, 622.25, 698.46, 783.99, 932.33];

export function createAudio(initiallyMuted) {
  let context;
  let mix;
  let muted = initiallyMuted;

  function wake() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio || muted) return;
    try {
      if (!context) {
        context = new Audio();
        mix = context.createGain();
        mix.gain.value = 0.36;
        mix.connect(context.destination);
      }
      if (context.state === 'suspended') context.resume().catch(() => {});
    } catch {
      context = null;
    }
  }

  function voice({ time, from, to = from, life, volume, type = 'sine', tremolo = 0 }) {
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(from, time);
    oscillator.frequency.exponentialRampToValueAtTime(to, time + life * 0.74);
    envelope.gain.setValueAtTime(0.0001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + 0.012);
    envelope.gain.exponentialRampToValueAtTime(0.0001, time + life);
    oscillator.connect(envelope).connect(mix);
    if (tremolo) {
      const purr = context.createOscillator();
      const depth = context.createGain();
      purr.frequency.value = tremolo;
      depth.gain.setValueAtTime(volume * 0.43, time);
      depth.gain.exponentialRampToValueAtTime(0.0001, time + life);
      purr.connect(depth).connect(envelope.gain);
      purr.start(time);
      purr.stop(time + life);
    }
    oscillator.start(time);
    oscillator.stop(time + life + 0.008);
  }

  function drop(frequency, time, volume = 0.24) {
    voice({ time, from: frequency, life: 0.36, volume, type: 'triangle' });
    voice({ time, from: frequency * 2.01, to: frequency * 1.997, life: 0.19, volume: volume * 0.35 });
    voice({ time, from: frequency * 3, life: 0.093, volume: volume * 0.14 });
  }

  function play(type, combo = 1) {
    if (!context || context.state !== 'running' || muted) return;
    const time = context.currentTime + 0.01;
    if (type === 'sun') {
      drop(NOTES[(combo - 1) % NOTES.length] * (combo > NOTES.length ? 2 : 1), time);
    } else if (type === 'slide') {
      voice({ time, from: 158, to: 239, life: 0.16, volume: 0.12, type: 'triangle', tremolo: 32 });
    } else if (type === 'bump') {
      voice({ time, from: 103, to: 63, life: 0.1, volume: 0.2, type: 'triangle' });
    } else if (type === 'undo') {
      voice({ time, from: 410, to: 245, life: 0.18, volume: 0.14, tremolo: 22 });
    } else if (type === 'win') {
      [0, 1, 3, 4, 0].forEach((note, index) => {
        drop(NOTES[note] * (index === 4 ? 2 : 1), time + index * 0.104, 0.18);
      });
      voice({ time, from: 118, to: 92, life: 0.65, volume: 0.115, type: 'triangle', tremolo: 29 });
    } else if (type === 'loss') {
      voice({ time, from: 370, to: 190, life: 0.24, volume: 0.15, type: 'triangle', tremolo: 19 });
      voice({ time: time + 0.15, from: 153, to: 98, life: 0.29, volume: 0.12, tremolo: 25 });
    }
  }

  return {
    wake, play,
    setMuted(value) {
      muted = value;
      if (context && mix) mix.gain.setTargetAtTime(value ? 0 : 0.36, context.currentTime, 0.02);
      if (!value) wake();
    },
  };
}
