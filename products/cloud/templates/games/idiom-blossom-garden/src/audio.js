// A plucked silk-string voice and a ceramic bell share one small room.
export function createAudio() {
  let ctx;
  let master;
  let muted = false;
  let echo;
  const scale = [261.63, 293.66, 329.63, 392, 440, 523.25, 587.33, 659.25, 783.99];

  function unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio || muted) return;
    if (!ctx) {
      try {
        ctx = new Audio();
        master = ctx.createGain();
        master.gain.value = .26;
        master.connect(ctx.destination);
        echo = ctx.createDelay(.4);
        echo.delayTime.value = .115;
        const reflection = ctx.createGain();
        reflection.gain.value = .19;
        echo.connect(reflection).connect(master);
      } catch {
        return;
      }
    }
    if (master && ctx.state === 'suspended') ctx.resume().catch(() => {});
  }

  function voice(frequency, time, amplitude, bell) {
    const ratios = bell ? [1, 2.41, 4.7] : [1, 2.006, 3.02, 4.09];
    for (const [i, ratio] of ratios.entries()) {
      const tone = ctx.createOscillator();
      const envelope = ctx.createGain();
      const duration = (bell ? 1.2 : .65) / (1 + i * .9);
      tone.frequency.setValueAtTime(frequency * ratio * (bell ? 1 : 1.012), time);
      if (!bell) tone.frequency.exponentialRampToValueAtTime(frequency * ratio, time + .047);
      envelope.gain.setValueAtTime(.0001, time);
      envelope.gain.exponentialRampToValueAtTime(amplitude / (1 + i * i * 1.2), time + .012);
      envelope.gain.exponentialRampToValueAtTime(.0001, time + duration);
      tone.connect(envelope).connect(master);
      envelope.connect(echo);
      tone.start(time);
      tone.stop(time + duration + .025);
    }
  }

  function play(type, combo = 0) {
    if (muted || !master || !echo || ctx.state === 'closed') return;
    const now = ctx.currentTime + .006;
    if (type === 'correct') voice(scale[Math.min(combo + 1, scale.length - 1)], now, .35, false);
    if (type === 'select') voice(scale[1], now, .075, false);
    if (type === 'miss') {
      voice(184.1, now, .22, false);
      voice(146.83, now + .08, .16, false);
    }
    if (type === 'start' || type === 'move') {
      [0, 2, 3].forEach((note, i) => voice(scale[note], now + i * .075, .21, false));
    }
    if (type === 'bloom') {
      [0, 2, 4, 6, 7].forEach((note, i) => voice(scale[note], now + i * .1, .28, i > 1));
    }
  }

  return {
    unlock,
    play,
    setMuted(value) {
      muted = value;
      if (master) master.gain.setTargetAtTime(muted ? 0 : .26, ctx.currentTime, .025);
    },
  };
}
