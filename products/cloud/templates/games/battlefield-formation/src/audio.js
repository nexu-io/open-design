export function createAudio() {
  let context;
  let master;
  let noise;
  let muted = false;
  let lastClash = -Infinity;

  function unlock() {
    if (muted) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!context) {
      context = new Audio();
      master = context.createGain();
      master.gain.value = .29;
      master.connect(context.destination);
      noise = context.createBuffer(1, Math.ceil(context.sampleRate * .24), context.sampleRate);
      const samples = noise.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = 2 * Math.random() - 1;
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function tone(from, to, duration, volume, start, type = 'sine') {
    const voice = context.createOscillator();
    const envelope = context.createGain();
    voice.type = type;
    voice.frequency.setValueAtTime(from, start);
    voice.frequency.exponentialRampToValueAtTime(to, start + duration);
    envelope.gain.setValueAtTime(.001, start);
    envelope.gain.linearRampToValueAtTime(volume, start + .012);
    envelope.gain.exponentialRampToValueAtTime(.001, start + duration);
    voice.connect(envelope).connect(master);
    voice.start(start);
    voice.stop(start + duration);
  }

  function scrape(frequency, duration, volume, start) {
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    source.buffer = noise;
    filter.type = 'bandpass';
    filter.frequency.value = frequency;
    filter.Q.value = .85;
    envelope.gain.setValueAtTime(volume, start);
    envelope.gain.exponentialRampToValueAtTime(.001, start + duration);
    source.connect(filter).connect(envelope).connect(master);
    source.start(start);
    source.stop(start + duration);
  }

  function event(hit) {
    if (!context || muted || context.state !== 'running') return;
    const now = context.currentTime;
    switch (hit.type) {
      case 'move':
        tone(148, 59, .13, .19, now, 'triangle');
        scrape(465, .15, .15, now);
        break;
      case 'merge':
        for (const [i, note] of [330, 440, 554, 660].entries()) {
          tone(note, note, .29, .15, now + i * .065, 'triangle');
          tone(note * 2.03, note * 2, .22, .045, now + i * .065);
        }
        break;
      case 'battle':
        for (const [i, note] of [69, 61, 55].entries()) {
          tone(note * 2.4, note, .35, .36, now + i * .16);
          scrape(440, .16, .24, now + i * .16);
        }
        tone(147, 151, .64, .12, now + .18, 'triangle');
        tone(220, 224, .57, .10, now + .26, 'triangle');
        break;
      case 'hit':
        if (now - lastClash < .065) break;
        lastClash = now;
        if (hit.ranged) {
          scrape(1800, .10, .14, now);
          tone(450, 183, .10, .11, now, 'triangle');
        } else {
          scrape(hit.fallen ? 1450 : 2720, .16, .20, now);
          tone(770, 494, .14, .085, now, 'triangle');
          tone(132, 52, .16, .22, now);
        }
        break;
      case 'win':
      case 'loss': {
        const notes = hit.type === 'win' ? [196, 247, 294, 392] : [196, 165, 130];
        notes.forEach((note, i) => {
          tone(note, note * .996, .52, .22, now + i * .16, 'triangle');
          tone(note / 2, note / 2, .48, .14, now + i * .16);
        });
        break;
      }
    }
  }

  return {
    event, unlock,
    setActive(active) {
      if (!context) return;
      if (active) unlock();
      else if (context.state === 'running') context.suspend().catch(() => {});
    },
    toggle() {
      muted = !muted;
      if (master) master.gain.setTargetAtTime(muted ? 0 : .29, context.currentTime, .025);
      if (!muted) unlock();
      return muted;
    },
  };
}
