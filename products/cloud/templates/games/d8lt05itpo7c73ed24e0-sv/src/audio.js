export function createAudio() {
  let context;
  let bus;
  let thruster;
  let rumble;

  function unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    try {
      if (!context) {
        context = new Audio();
        bus = context.createDynamicsCompressor();
        bus.connect(context.destination);
        rumble = context.createBuffer(1, Math.floor(context.sampleRate * .34), context.sampleRate);
        const samples = rumble.getChannelData(0);
        let previous = 0;
        for (let i = 0; i < samples.length; i++) {
          previous = .84 * previous + .16 * (Math.random() * 2 - 1);
          samples[i] = previous;
        }
      }
      if (context.state === 'suspended') context.resume().catch(() => {});
    } catch {
      context = null;
    }
  }

  function voice(from, to, length, volume, type, delay = 0) {
    const start = context.currentTime + delay;
    const osc = context.createOscillator();
    const gain = context.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, start);
    osc.frequency.exponentialRampToValueAtTime(to, start + length);
    gain.gain.setValueAtTime(.001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + .014);
    gain.gain.exponentialRampToValueAtTime(.001, start + length);
    osc.connect(gain).connect(bus);
    osc.start(start);
    osc.stop(start + length + .01);
  }

  function holding(active, velocity = 0) {
    if (context?.state !== 'running') return;
    const now = context.currentTime;
    if (active && !thruster) {
      const carrier = context.createOscillator();
      const filter = context.createBiquadFilter();
      const gain = context.createGain();
      carrier.type = 'sawtooth';
      carrier.frequency.value = 70;
      filter.type = 'lowpass';
      filter.frequency.value = 240;
      filter.Q.value = 2;
      gain.gain.value = .001;
      carrier.connect(filter).connect(gain).connect(bus);
      carrier.start(now);
      thruster = { carrier, gain, filter };
    }
    if (active && thruster) {
      thruster.carrier.frequency.setTargetAtTime(77 - velocity * .092, now, .07);
      thruster.filter.frequency.setTargetAtTime(278 - velocity * .24, now, .08);
      thruster.gain.gain.setTargetAtTime(.032, now, .035);
    }
    if (!active && thruster) {
      thruster.gain.gain.setTargetAtTime(.001, now, .026);
      thruster.carrier.stop(now + .13);
      thruster = null;
    }
  }

  function hit() {
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const gain = context.createGain();
    source.buffer = rumble;
    const now = context.currentTime;
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1850, now);
    filter.frequency.exponentialRampToValueAtTime(140, now + .32);
    gain.gain.setValueAtTime(.52, now);
    gain.gain.exponentialRampToValueAtTime(.001, now + .33);
    source.connect(filter).connect(gain).connect(bus);
    source.start(now);
  }

  function respond(event) {
    if (context?.state !== 'running') return;
    switch (event.type) {
      case 'launch':
        voice(117, 285, .24, .13, 'triangle');
        voice(440, 660, .19, .062, 'sine', .085);
        break;
      case 'pickup': {
        const scale = [523.25, 659.25, 783.99, 987.77, 1046.5, 1318.51, 1567.98];
        const tone = scale[Math.min(event.combo - 1, scale.length - 1)];
        voice(tone * .97, tone, .13, .096, 'sine');
        voice(tone * 1.5, tone * 1.49, .18, .042, 'triangle', .026);
        if (event.prism) voice(tone * 2, tone * 2.03, .28, .057, 'sine', .06);
        break;
      }
      case 'crash':
        hit();
        voice(140, 36, .36, .19, 'triangle');
        break;
      case 'clear':
        [392, 494, 587, 784].forEach((tone, i) => voice(tone, tone * 1.01, .33, .10, 'triangle', i * .085));
        break;
    }
  }

  return { unlock, holding, respond };
}
