export function createAudio() {
  let context, mix, noise, muted = false, lastHit = 0;

  function unlock() {
    if (!window.AudioContext) return;
    if (!context) {
      context = new AudioContext();
      mix = context.createGain();
      mix.gain.value = muted ? 0 : .54;
      const limiter = context.createDynamicsCompressor();
      limiter.threshold.value = -19;
      mix.connect(limiter).connect(context.destination);
      noise = context.createBuffer(1, Math.floor(context.sampleRate * .45), context.sampleRate);
      const samples = noise.getChannelData(0);
      let filtered = 0;
      for (let i = 0; i < samples.length; i += 1) {
        filtered = .73 * filtered + .27 * (Math.random() * 2 - 1);
        samples[i] = filtered;
      }
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function glide(at, duration, from, to, volume, wave = 'sine') {
    const tone = context.createOscillator();
    const envelope = context.createGain();
    tone.type = wave;
    tone.frequency.setValueAtTime(from, at);
    tone.frequency.exponentialRampToValueAtTime(to, at + duration);
    envelope.gain.setValueAtTime(.001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + .009);
    envelope.gain.exponentialRampToValueAtTime(.001, at + duration);
    tone.connect(envelope).connect(mix);
    tone.start(at);
    tone.stop(at + duration);
  }

  function debris(at, duration, cutoff, volume) {
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    source.buffer = noise;
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(cutoff, at);
    filter.frequency.exponentialRampToValueAtTime(120, at + duration);
    envelope.gain.setValueAtTime(volume, at);
    envelope.gain.exponentialRampToValueAtTime(.001, at + duration);
    source.connect(filter).connect(envelope).connect(mix);
    source.start(at);
    source.stop(at + duration);
  }

  function event(type, item = {}) {
    if (!context || context.state !== 'running' || muted) return;
    const t = context.currentTime;
    switch (type) {
      case 'fire':
        glide(t, .105, 890, 182, .105, 'triangle');
        glide(t + .012, .075, 1680, 720, .029);
        break;
      case 'hit':
        if (t - lastHit > .055) {
          lastHit = t;
          debris(t, .09, 1900, .24);
          glide(t, .075, 420, 165, .095);
        }
        break;
      case 'destroy': {
        const note = 540 * 1.1 ** Math.min(7, item.combo);
        debris(t, .29, 2450, .55);
        glide(t, .22, 114, 44, .23, 'triangle');
        glide(t + .035, .22, note, note * .97, .105);
        break;
      }
      case 'breach':
        debris(t, .4, 1050, .82);
        glide(t, .39, 107, 33, .42, 'triangle');
        glide(t + .035, .29, 244, 71, .11, 'sawtooth');
        break;
      case 'wave':
        glide(t, .26, 135, 198, .13, 'triangle');
        glide(t + .1, .36, 295, 392, .095);
        break;
      case 'clear':
      case 'upgrade':
      case 'victory':
      case 'gameover': {
        const notes = type === 'gameover' ? [330, 262, 147] :
          type === 'victory' ? [392, 494, 587, 784] : [392, 523, 659];
        notes.forEach((f, i) => {
          glide(t + i * .087, .29, f, f * .996, .14, 'triangle');
          glide(t + i * .087, .21, f * 2, f * 1.99, .04);
        });
        break;
      }
    }
  }

  function toggle() {
    muted = !muted;
    if (mix) mix.gain.setTargetAtTime(muted ? 0 : .54, context.currentTime, .025);
    if (!muted) unlock();
    return muted;
  }

  return { unlock, event, toggle };
}
