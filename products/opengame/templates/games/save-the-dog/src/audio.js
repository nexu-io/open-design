export function createAudio() {
  let audio;
  let output;
  let compressor;
  let swarm;
  let muted = false;
  let lastImpact = -1;

  function unlock() {
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return;
    if (!audio) {
      audio = new Context();
      compressor = audio.createDynamicsCompressor();
      output = audio.createGain();
      output.gain.value = muted ? 0 : .62;
      compressor.connect(output).connect(audio.destination);
    }
    if (audio.state === 'suspended') audio.resume().catch(() => {});
  }

  function note(at, duration, from, to, amplitude, shape = 'sine') {
    const osc = audio.createOscillator();
    const volume = audio.createGain();
    osc.type = shape;
    osc.frequency.setValueAtTime(from, at);
    osc.frequency.exponentialRampToValueAtTime(to, at + duration);
    volume.gain.setValueAtTime(.0001, at);
    volume.gain.exponentialRampToValueAtTime(amplitude, at + .012);
    volume.gain.exponentialRampToValueAtTime(.0001, at + duration);
    osc.connect(volume).connect(compressor);
    osc.start(at);
    osc.stop(at + duration);
  }

  function effect({ type, combo = 1 }) {
    if (!audio || muted || audio.state !== 'running') return;
    const now = audio.currentTime;
    switch (type) {
      case 'ink':
        note(now, .09, 490, 265, .035, 'triangle');
        break;
      case 'seal':
        note(now, .17, 330, 680, .068, 'triangle');
        note(now + .03, .25, 660, 990, .053);
        break;
      case 'bounce': {
        if (now - lastImpact < .05) break;
        lastImpact = now;
        const pitch = 413 * 2 ** (Math.min(9, combo - 1) / 12);
        note(now, .104, pitch, pitch * .55, .055, 'triangle');
        note(now, .047, 145, 71, .064);
        break;
      }
      case 'sting':
        note(now, .29, 205, 62, .071, 'sawtooth');
        note(now + .06, .31, 285, 104, .06, 'triangle');
        break;
      case 'win':
        [392, 494, 587, 784].forEach((pitch, index) => {
          note(now + .092 * index, .42, pitch, pitch * 1.002, .058, 'triangle');
          note(now + .092 * index, .20, pitch * 2, pitch * 2, .022);
        });
        break;
    }
  }

  function buzz(count, progress) {
    if (!audio || audio.state !== 'running') return;
    const now = audio.currentTime;
    if (!count || muted) {
      if (!swarm) return;
      swarm.level.gain.setTargetAtTime(.0001, now, .028);
      for (const osc of swarm.oscs) osc.stop(now + .15);
      swarm = null;
      return;
    }
    if (!swarm) {
      const wings = audio.createOscillator();
      const harmony = audio.createOscillator();
      const flutter = audio.createOscillator();
      const wobble = audio.createGain();
      const level = audio.createGain();
      const filter = audio.createBiquadFilter();
      wings.type = 'sawtooth';
      harmony.type = 'triangle';
      flutter.frequency.value = 22;
      wobble.gain.value = 7;
      filter.type = 'lowpass';
      filter.frequency.value = 580;
      level.gain.value = .0001;
      flutter.connect(wobble).connect(wings.frequency);
      wings.connect(filter);
      harmony.connect(filter);
      filter.connect(level).connect(compressor);
      const oscs = [wings, harmony, flutter];
      for (const osc of oscs) osc.start(now);
      swarm = { wings, harmony, flutter, level, oscs };
    }
    swarm.wings.frequency.setTargetAtTime(134 + progress * 38, now, .09);
    swarm.harmony.frequency.setTargetAtTime(140 + count * 2.1, now, .09);
    swarm.flutter.frequency.setTargetAtTime(18 + count * .7, now, .15);
    swarm.level.gain.setTargetAtTime(Math.min(.047, .011 + count * .0022), now, .09);
  }

  function setMuted(value) {
    muted = value;
    if (!audio) return;
    output.gain.setTargetAtTime(muted ? 0 : .62, audio.currentTime, .035);
    if (muted) buzz(0, 0);
  }

  return { unlock, effect, buzz, setMuted };
}
