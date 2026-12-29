export function createAudio(enabled = true) {
  let context;
  let master;
  let sizzleBuffer;

  function unlock() {
    if (!enabled) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    try {
      if (!context) {
        context = new Audio();
        master = context.createGain();
        master.gain.value = .58;
        master.connect(context.destination);
        const length = Math.floor(context.sampleRate * .30);
        sizzleBuffer = context.createBuffer(1, length, context.sampleRate);
        const samples = sizzleBuffer.getChannelData(0);
        for (let i = 0; i < length; i++) {
          const crackle = Math.random() > .92 ? 1 : .21;
          samples[i] = (Math.random() * 2 - 1) * crackle;
        }
      }
      if (context.state === 'suspended') context.resume().catch(() => {});
    } catch { /* Audio is optional in sandboxed and unsupported browsers. */ }
  }

  function tone(hz, start, duration, volume, type = 'sine', end = hz) {
    const voice = context.createOscillator();
    const gain = context.createGain();
    voice.type = type;
    voice.frequency.setValueAtTime(hz, start);
    voice.frequency.exponentialRampToValueAtTime(end, start + duration);
    gain.gain.setValueAtTime(.0001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + .009);
    gain.gain.exponentialRampToValueAtTime(.0001, start + duration);
    voice.connect(gain).connect(master);
    voice.start(start);
    voice.stop(start + duration);
  }

  function sizzle(at, recipe) {
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const gain = context.createGain();
    source.buffer = sizzleBuffer;
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime([4400, 2900, 1800][recipe], at);
    filter.frequency.exponentialRampToValueAtTime(1050, at + .28);
    gain.gain.setValueAtTime(.42, at);
    gain.gain.exponentialRampToValueAtTime(.0001, at + .29);
    source.connect(filter).connect(gain).connect(master);
    source.start(at);
    tone([210, 290, 345][recipe], at, .11, .13, 'triangle', [118, 185, 230][recipe]);
  }

  function bell(hz, at, strength = 1) {
    tone(hz, at, .34, .23 * strength);
    tone(hz * 2.71, at, .12, .065 * strength);
  }

  function play(event) {
    if (!enabled || !sizzleBuffer || context.state !== 'running') return;
    const at = context.currentTime + .012;
    switch (event.type) {
      case 'start': bell(660, at, .7); bell(880, at + .13, .65); break;
      case 'guest': tone(420, at, .14, .075, 'triangle', 585); break;
      case 'cook': sizzle(at, event.recipe); break;
      case 'ready': bell([784, 880, 988][event.recipe], at, .66); break;
      case 'serve':
        bell(650 + Math.min(event.combo, 6) * 46, at);
        tone(1280, at + .07, .18, .09, 'triangle', 1550);
        break;
      case 'upgrade': [523, 784, 1047].forEach((hz, i) => bell(hz, at + i * .075, .65)); break;
      case 'miss': tone(370, at, .28, .13, 'triangle', 155); break;
      case 'broke':
      case 'hint': tone(280, at, .1, .065, 'triangle', 220); break;
      case 'win': [523, 659, 784, 988, 1047].forEach((hz, i) => bell(hz, at + i * .105, .75)); break;
      case 'loss': [392, 311, 262].forEach((hz, i) => bell(hz, at + i * .13, .48)); break;
    }
  }

  return {
    get enabled() { return enabled; },
    toggle() {
      enabled = !enabled;
      if (master) master.gain.value = enabled ? .58 : 0;
      if (enabled) unlock();
      return enabled;
    },
    unlock, play,
  };
}
