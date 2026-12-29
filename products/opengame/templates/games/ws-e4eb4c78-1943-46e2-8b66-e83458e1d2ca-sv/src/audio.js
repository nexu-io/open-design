export function createAudio() {
  let context, master, texture;
  let enabled = true;

  function unlock() {
    if (!enabled) return;
    try {
      if (!context) {
        context = new AudioContext();
        master = context.createGain();
        master.gain.value = .24;
        master.connect(context.destination);
        texture = context.createBuffer(1, Math.floor(context.sampleRate * .24), context.sampleRate);
        const data = texture.getChannelData(0);
        for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
      }
      if (context.state === 'suspended') context.resume().catch(() => {});
    } catch {
      // Browsers without audio support can still run the game.
    }
  }

  function voice(at, shape, pitch, endPitch, strength, length) {
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = shape;
    oscillator.frequency.setValueAtTime(pitch, at);
    oscillator.frequency.exponentialRampToValueAtTime(endPitch, at + length);
    envelope.gain.setValueAtTime(.001, at);
    envelope.gain.linearRampToValueAtTime(strength, at + .006);
    envelope.gain.exponentialRampToValueAtTime(.001, at + length);
    oscillator.connect(envelope).connect(master);
    oscillator.start(at);
    oscillator.stop(at + length);
  }

  function slap(at, frequency, strength, length) {
    const noise = context.createBufferSource();
    const band = context.createBiquadFilter();
    const envelope = context.createGain();
    noise.buffer = texture;
    band.type = 'bandpass';
    band.frequency.setValueAtTime(frequency, at);
    band.frequency.exponentialRampToValueAtTime(frequency * .37, at + length);
    band.Q.value = .86;
    envelope.gain.setValueAtTime(strength, at);
    envelope.gain.exponentialRampToValueAtTime(.001, at + length);
    noise.connect(band).connect(envelope).connect(master);
    noise.start(at);
    noise.stop(at + length);
  }

  function play(type) {
    if (!enabled || !master || context.state !== 'running') return;
    const now = context.currentTime + .012;
    if (type === 'light' || type === 'heavy') {
      const heavy = type === 'heavy';
      slap(now, heavy ? 2150 : 3750, heavy ? .72 : .46, heavy ? .16 : .07);
      voice(now, 'triangle', heavy ? 137 : 278, heavy ? 42 : 122, heavy ? .79 : .45, heavy ? .19 : .09);
      if (heavy) voice(now + .018, 'square', 76, 44, .21, .10);
    } else if (type === 'block') {
      voice(now, 'triangle', 724, 593, .33, .13);
      voice(now, 'sine', 1098, 833, .23, .21);
      slap(now, 4400, .24, .06);
    } else if (type === 'fight' || type === 'win' || type === 'loss') {
      const notes = type === 'win' ? [392, 494, 587, 784] : type === 'loss' ? [330, 262, 196] : [294, 440, 587];
      notes.forEach((pitch, index) => {
        const at = now + index * .085;
        voice(at, 'triangle', pitch, pitch * .985, .31, index === notes.length - 1 ? .29 : .13);
        voice(at, 'sine', pitch * .5, pitch * .5, .17, .14);
      });
    } else if (type === 'jump') voice(now, 'sine', 205, 408, .31, .12);
  }

  return {
    unlock, play,
    toggle() {
      enabled = !enabled;
      if (master) master.gain.value = enabled ? .24 : 0;
      if (enabled) unlock();
      return enabled;
    },
  };
}
