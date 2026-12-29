// Glass taps climb in pitch as the player links discoveries.
export function createAudio() {
  let audio;
  let opening;
  let muted = false;

  function unlock() {
    if (muted) return;
    try {
      const Context = window.AudioContext ?? window.webkitAudioContext;
      if (!Context) return;
      audio ??= new Context();
      if (audio.state === 'suspended') {
        opening ??= audio.resume().catch(() => {}).finally(() => { opening = null; });
      }
    } catch { /* Play remains available if audio initialization fails. */ }
  }

  function note(freq, offset, length, volume, type = 'sine', end = freq) {
    const time = audio.currentTime + offset;
    const tone = audio.createOscillator();
    const gain = audio.createGain();
    tone.type = type;
    tone.frequency.setValueAtTime(freq, time);
    tone.frequency.exponentialRampToValueAtTime(end, time + length);
    gain.gain.setValueAtTime(.0001, time);
    gain.gain.exponentialRampToValueAtTime(volume, time + .014);
    gain.gain.exponentialRampToValueAtTime(.0001, time + length);
    tone.connect(gain).connect(audio.destination);
    tone.start(time);
    tone.stop(time + length + .02);
  }

  function play(event) {
    if (!audio || muted) return;
    if (audio.state !== 'running') {
      if (opening) opening.then(() => play(event));
      return;
    }
    switch (event.type) {
      case 'start': note(392, 0, .14, .09, 'triangle'); note(587, .07, .18, .07); break;
      case 'find': {
        const pitch = [523, 587, 659, 784, 880][Math.min(4, event.combo - 1)];
        note(pitch, 0, .22, .12, 'triangle');
        note(pitch * 2.01, .024, .17, .055);
        break;
      }
      case 'miss': note(185, 0, .19, .12, 'triangle', 82); break;
      case 'hint': note(920, 0, .23, .07, 'sine', 735); note(920, .09, .23, .05); break;
      case 'win': [523, 659, 784, 1047].forEach((freq, i) => note(freq, .13 + i * .095, .4, .09, 'triangle')); break;
      case 'loss': [392, 330, 247].forEach((freq, i) => note(freq, .1 + i * .13, .34, .07)); break;
    }
  }

  return {
    unlock, play,
    toggle() {
      muted = !muted;
      if (!muted) unlock();
      return muted;
    }
  };
}
