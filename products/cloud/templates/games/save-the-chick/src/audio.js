export function createAudio() {
  let context;
  let bus;
  let muted = false;

  function unlock() {
    if (muted || !window.AudioContext) return;
    try {
      if (!context) {
        context = new AudioContext();
        bus = context.createGain();
        bus.gain.value = .31;
        bus.connect(context.destination);
      }
      if (context.state === 'suspended') void context.resume().catch(() => {});
    } catch {
      // Sound is optional on restricted previews.
    }
  }

  function tone(from, to, duration, volume, shape = 'sine', delay = 0) {
    const t = context.currentTime + delay;
    const voice = context.createOscillator();
    const envelope = context.createGain();
    voice.type = shape;
    voice.frequency.setValueAtTime(from, t);
    voice.frequency.exponentialRampToValueAtTime(to, t + duration);
    envelope.gain.setValueAtTime(.001, t);
    envelope.gain.exponentialRampToValueAtTime(volume, t + Math.min(.02, duration * .3));
    envelope.gain.exponentialRampToValueAtTime(.001, t + duration);
    voice.connect(envelope).connect(bus);
    voice.start(t);
    voice.stop(t + duration + .005);
  }

  function cedarTap(pitch, delay = 0) {
    tone(pitch * 2.67, pitch, .047, .16, 'triangle', delay);
    tone(pitch * 4.3, pitch * 2, .023, .057, 'sine', delay);
  }

  function play(type, combo = 1) {
    if (muted || !bus || context.state !== 'running') return;
    switch (type) {
      case 'release':
        cedarTap(230);
        tone(1150, 1730, .062, .105, 'sine', .025);
        tone(1650, 1100, .084, .085, 'sine', .095);
        break;
      case 'fork':
        cedarTap(310);
        cedarTap(375, .062);
        break;
      case 'gate':
      case 'bridge':
        cedarTap(type === 'gate' ? 160 : 245);
        cedarTap(200, .034);
        cedarTap(145, .085);
        break;
      case 'roll':
        cedarTap(400);
        break;
      case 'rescue': {
        const lift = 2 ** ((Math.min(combo, 4) - 1) / 6);
        [622, 784, 932].forEach((note, i) => {
          tone(note * lift, note * lift * 1.016, .24, .13, 'sine', i * .05);
          tone(note * lift * 2, note * lift * 2.03, .09, .05, 'triangle', i * .05);
        });
        break;
      }
      case 'win':
        [392, 494, 587, 784].forEach((note, i) =>
          tone(note, note * 1.007, .34, .108, 'triangle', .18 + i * .09));
        break;
      case 'loss':
        cedarTap(175);
        tone(247, 120, .31, .12, 'triangle', .035);
        tone(520, 365, .18, .075, 'sine', .085);
        break;
      default:
        break;
    }
  }

  return {
    unlock, play,
    setMuted(value) {
      muted = value;
      if (bus) bus.gain.setTargetAtTime(value ? 0 : .31, context.currentTime, .018);
      if (!value) unlock();
    },
  };
}
