export function createAudio(initialMuted = false) {
  let context;
  let master;
  let hum;
  let muted = initialMuted;

  function unlock() {
    const Audio = window.AudioContext ?? window.webkitAudioContext;
    if (!Audio || muted) return;
    try {
      if (!context) {
        context = new Audio();
        master = context.createGain();
        master.gain.value = .46;
        master.connect(context.destination);
      }
      if (context.state === 'suspended') context.resume().catch(() => {});
    } catch { /* Audio is optional in embedded browsers. */ }
  }

  // Inharmonic partials give the impacts their glass-like decay.
  function glass(frequency, delay, strength, length, ratio = 1) {
    const now = context.currentTime + delay;
    const wave = context.createOscillator();
    const volume = context.createGain();
    wave.type = 'sine';
    wave.frequency.setValueAtTime(frequency, now);
    wave.frequency.exponentialRampToValueAtTime(frequency * ratio, now + length);
    volume.gain.setValueAtTime(.0001, now);
    volume.gain.exponentialRampToValueAtTime(strength, now + .009);
    volume.gain.exponentialRampToValueAtTime(.0001, now + length);
    wave.connect(volume).connect(master);
    wave.start(now);
    wave.stop(now + length + .015);
  }

  function chime(frequency, delay = 0, volume = .20) {
    glass(frequency, delay, volume, .34);
    glass(frequency * 2.76, delay, volume * .31, .15, .994);
    glass(frequency * 5.41, delay + .005, volume * .10, .064);
  }

  function stopCharge() {
    if (!hum) return;
    const now = context.currentTime;
    hum.gain.gain.setTargetAtTime(.0001, now, .018);
    hum.wave.stop(now + .09);
    hum = null;
  }

  function charge(power, active) {
    if (!active || muted || context?.state !== 'running') {
      stopCharge();
      return;
    }
    if (!hum) {
      const wave = context.createOscillator();
      const gain = context.createGain();
      wave.type = 'triangle';
      gain.gain.value = .0001;
      wave.connect(gain).connect(master);
      wave.start();
      hum = { wave, gain };
    }
    const now = context.currentTime;
    hum.wave.frequency.setTargetAtTime(160 * 2 ** (power * 1.52), now, .034);
    hum.gain.gain.setTargetAtTime(.018 + power * .033, now, .035);
  }

  function play(type, data = {}) {
    if (muted || context?.state !== 'running') return;
    switch (type) {
      case 'start': chime(349, 0, .13); chime(523, .073, .10); break;
      case 'fire':
        stopCharge();
        glass(data.perfect ? 1046 : 460, 0, .20, .13, .40);
        if (data.perfect) chime(783, .035, .14);
        break;
      case 'bank': glass(859, 0, .092, .10, .86); break;
      case 'crack': glass(215, 0, .16, .16, .68); glass(1619, .01, .060, .09); break;
      case 'hit': chime(523 * 2 ** (Math.min(data.chain - 1, 6) * 2 / 12)); break;
      case 'miss': glass(163, 0, .11, .19, .58); break;
      case 'equip': chime(698, 0, .14); chime(1046, .077, .11); break;
      case 'victory': [523, 659, 784, 1046].forEach((note, i) => chime(note, .10 + i * .095, .16)); break;
      case 'loss': [349, 294, 220].forEach((note, i) => chime(note, i * .105, .095)); break;
    }
  }

  function toggle() {
    muted = !muted;
    if (muted) stopCharge();
    else unlock();
    if (master) master.gain.setTargetAtTime(muted ? .0001 : .46, context.currentTime, .025);
    return muted;
  }

  return { unlock, play, charge, toggle, get muted() { return muted; } };
}
