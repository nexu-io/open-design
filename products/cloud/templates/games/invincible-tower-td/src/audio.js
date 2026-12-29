export function createAudio() {
  let context;
  let output;
  let noise;
  let muted = false;
  const recent = new Map();

  function unlock() {
    const Engine = window.AudioContext || window.webkitAudioContext;
    if (!Engine) return;
    if (!context) {
      try {
        context = new Engine();
      } catch {
        return;
      }
      output = context.createGain();
      output.gain.value = muted ? 0 : .58;
      output.connect(context.destination);
      noise = context.createBuffer(1, context.sampleRate / 2 | 0, context.sampleRate);
      const data = noise.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function tone(at, length, start, end, volume, type = 'sine') {
    const voice = context.createOscillator();
    const envelope = context.createGain();
    voice.type = type;
    voice.frequency.setValueAtTime(start, at);
    voice.frequency.exponentialRampToValueAtTime(end, at + length);
    envelope.gain.setValueAtTime(.001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + .012);
    envelope.gain.exponentialRampToValueAtTime(.001, at + length);
    voice.connect(envelope).connect(output);
    voice.start(at);
    voice.stop(at + length);
  }

  function dust(at, length, frequency, volume, type = 'lowpass') {
    const voice = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    voice.buffer = noise;
    filter.type = type;
    filter.frequency.setValueAtTime(frequency, at);
    filter.frequency.exponentialRampToValueAtTime(frequency * .34, at + length);
    envelope.gain.setValueAtTime(volume, at);
    envelope.gain.exponentialRampToValueAtTime(.001, at + length);
    voice.connect(filter).connect(envelope).connect(output);
    voice.start(at);
    voice.stop(at + length);
  }

  const motifs = {
    build: [392, 587, 784],
    wave: [147, 147, 196],
    clear: [330, 440, 587],
    win: [392, 494, 587, 784],
    loss: [262, 196, 147, 98],
  };

  function play(type) {
    if (!context || muted || context.state !== 'running') return;
    const at = context.currentTime;
    if (at - (recent.get(type) ?? -1) < (type === 'kill' ? .105 : .075)) return;
    recent.set(type, at);
    if (motifs[type]) {
      motifs[type].forEach((pitch, index) => tone(at + index * .105, .26, pitch, pitch * .996, .09, 'triangle'));
    } else if (type === 'spark') {
      tone(at, .08, 840, 215, .07, 'triangle');
    } else if (type === 'frost') {
      dust(at, .20, 3500, .09, 'bandpass');
      tone(at, .25, 1250, 880, .045);
      tone(at + .04, .22, 1640, 1410, .03);
    } else if (type === 'ember') {
      dust(at, .24, 1200, .21);
      tone(at, .20, 128, 44, .23, 'triangle');
    } else if (type === 'hero') {
      dust(at, .45, 1900, .31);
      tone(at, .42, 178, 31, .36, 'triangle');
      [554, 740, 932].forEach((pitch, i) => tone(at + .055 * i, .34, pitch, pitch * .7, .055));
    } else if (type === 'kill') {
      tone(at, .075, 970, 1430, .033);
    } else if (type === 'leak') {
      tone(at, .29, 170, 53, .24, 'triangle');
    }
  }

  return {
    unlock,
    play,
    mute(value) {
      muted = value;
      if (context) output.gain.setTargetAtTime(muted ? 0 : .58, context.currentTime, .025);
    },
  };
}
