const phrases = [
  { bass: 50, notes: [62, 69, 74, 77, 76, 74] },
  { bass: 46, notes: [65, 70, 74, 77, 74, null] },
  { bass: 48, notes: [64, 67, 72, 76, 72, 67] },
  { bass: 45, notes: [64, 69, 73, 76, 73, null] },
];

const cadences = {
  place: [69], unlock: [62, 74], merge: [62, 69, 74, 81, 86],
  refresh: [64, 67], heal: [72, 76], battle: [50, 57, 62],
  win: [62, 65, 69, 74, 81], loss: [62, 57, 53, 50],
};
const hz = note => 440 * 2 ** ((note - 69) / 12);

export function createAudio() {
  let context;
  let master;
  let music;
  let noise;
  let muted = false;
  let nextNote = 0;
  let index = 0;
  const strings = new Map();

  function gain(value) {
    const node = context.createGain();
    node.gain.value = value;
    return node;
  }

  function unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    try {
      if (!context) {
        context = new Audio();
        master = gain(muted ? 0 : .65);
        const compressor = context.createDynamicsCompressor();
        master.connect(compressor).connect(context.destination);
        music = gain(.53);
        music.connect(master);
        const room = context.createDelay(.2);
        room.delayTime.value = .098;
        music.connect(room).connect(gain(.19)).connect(master);
        noise = context.createBuffer(1, Math.ceil(context.sampleRate * .4), context.sampleRate);
        const samples = noise.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      }
      if (context.state === 'suspended' || context.state === 'interrupted') context.resume().catch(() => {});
    } catch {
      // Audio is optional on devices that deny Web Audio access.
    }
  }

  function burst(start, duration) {
    const source = context.createBufferSource();
    source.buffer = noise;
    source.start(start, Math.random() * .1, duration);
    return source;
  }

  function stringBuffer(note, soft) {
    const key = soft ? -note : note;
    if (strings.has(key)) return strings.get(key);
    const rate = context.sampleRate;
    const period = rate / hz(note) - .5;
    const delay = Math.floor(period);
    const fraction = period - delay;
    const output = context.createBuffer(1, Math.ceil(rate * .78), rate);
    const samples = output.getChannelData(0);
    const exciter = noise.getChannelData(0);
    const damping = soft ? .994 : .982;
    let previous = 0;
    for (let i = 0; i < samples.length; i++) {
      if (i <= delay) {
        samples[i] = exciter[i + note * 7] * (.5 - .5 * Math.cos(i / delay * 2 * Math.PI));
      } else {
        const delayed = samples[i - delay] * (1 - fraction) + samples[i - delay - 1] * fraction;
        samples[i] = (delayed + previous) * .5 * damping;
        previous = delayed;
      }
    }
    strings.set(key, output);
    return output;
  }

  function pluck(note, start, volume, output, soft = false) {
    const source = context.createBufferSource();
    source.buffer = stringBuffer(note, soft);
    const body = context.createBiquadFilter();
    body.type = 'peaking';
    body.frequency.value = soft ? 235 : 540;
    body.gain.value = 4;
    body.Q.value = .85;
    const level = gain(volume);
    level.gain.setValueAtTime(volume, start);
    level.gain.exponentialRampToValueAtTime(.0001, start + .77);
    source.connect(body).connect(level).connect(output);
    source.start(start);
    source.onended = () => { source.disconnect(); body.disconnect(); level.disconnect(); };
  }

  function scrape(start, duration, from, to, volume) {
    const filter = context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = .65;
    filter.frequency.setValueAtTime(from, start);
    filter.frequency.exponentialRampToValueAtTime(to, start + duration);
    const level = gain(volume);
    level.gain.setValueAtTime(volume, start);
    level.gain.exponentialRampToValueAtTime(.0001, start + duration);
    const source = burst(start, duration);
    source.connect(filter).connect(level).connect(master);
    source.onended = () => { source.disconnect(); filter.disconnect(); level.disconnect(); };
  }

  function clang(start, pitch, strength) {
    scrape(start, .07, 3700, 900, strength * .65);
    for (const [ratio, amplitude, decay] of [[1, .48, .16], [1.59, .21, .21], [2.14, .15, .13], [2.77, .09, .09], [4.05, .06, .045]]) {
      const partial = context.createOscillator();
      const envelope = gain(strength * amplitude);
      partial.frequency.value = pitch * ratio;
      envelope.gain.setValueAtTime(strength * amplitude, start);
      envelope.gain.exponentialRampToValueAtTime(.0001, start + decay);
      partial.connect(envelope).connect(master);
      partial.start(start);
      partial.stop(start + decay);
      partial.onended = () => { partial.disconnect(); envelope.disconnect(); };
    }
  }

  return {
    unlock,
    toggle() {
      muted = !muted;
      if (master) master.gain.setTargetAtTime(muted ? 0 : .65, context.currentTime, .018);
      return muted;
    },
    effect(event) {
      if (context?.state !== 'running' || muted) return;
      const { kind, action, crit, blocked, boss } = event;
      const start = context.currentTime + .008;
      if (cadences[kind]) {
        cadences[kind].forEach((note, i) => pluck(note, start + i * .053, kind === 'merge' ? .36 : .24, master));
      }
      if (kind === 'enemyHit' && (action === 'slash' || crit)) clang(start, crit ? 780 : 590, crit ? .22 : .12);
      if (kind === 'heroHit') clang(start, blocked ? 570 : 150, .18);
      if (kind === 'slash') scrape(start, .105, 1600, 480, .14);
      if (kind === 'arrow') scrape(start, .078, 2350, 730, .15);
      if (kind === 'frost') pluck(81, start, .25, master);
      if (kind === 'enemyAttack' && action !== 'melee') scrape(start, .18, action === 'fire' ? 390 : 1900, 250, .19);
      if (kind === 'enemyDown' && boss) {
        clang(start, 115, .24);
        scrape(start, .3, 610, 115, .33);
      }
    },
    tick(active) {
      if (context?.state !== 'running' || muted || !active) return;
      const now = context.currentTime;
      if (nextNote < now) nextNote = now + .024;
      if (nextNote > now + .11) return;
      const position = index % 6;
      const phrase = phrases[Math.floor(index / 6) % phrases.length];
      const note = phrase.notes[position];
      if (note) pluck(note, nextNote, position % 3 ? .16 : .24, music);
      if (position % 3 === 0) pluck(phrase.bass + (position ? 7 : 0), nextNote, .33, music, true);
      index++;
      nextNote += .236;
    },
  };
}
