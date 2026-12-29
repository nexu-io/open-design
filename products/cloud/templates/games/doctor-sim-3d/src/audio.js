export function createClinicAudio() {
  let context;
  let output;

  function unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!context) {
      context = new Audio();
      output = context.createGain();
      output.gain.value = .32;
      output.connect(context.destination);
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function tone(from, to, offset, length, gain, wave = 'sine') {
    const at = context.currentTime + offset;
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(from, at);
    oscillator.frequency.exponentialRampToValueAtTime(to, at + length);
    envelope.gain.setValueAtTime(.001, at);
    envelope.gain.exponentialRampToValueAtTime(gain, at + .012);
    envelope.gain.exponentialRampToValueAtTime(.001, at + length);
    oscillator.connect(envelope).connect(output);
    oscillator.start(at);
    oscillator.stop(at + length + .02);
  }

  function swish(offset, length, from, to, volume) {
    const at = context.currentTime + offset;
    const buffer = context.createBuffer(1, Math.ceil(context.sampleRate * length), context.sampleRate);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i += 1) {
      samples[i] = (Math.random() * 2 - 1) * Math.sin(Math.PI * i / samples.length) ** 2;
    }
    const source = context.createBufferSource();
    source.buffer = buffer;
    const filter = context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(from, at);
    filter.frequency.exponentialRampToValueAtTime(to, at + length);
    const envelope = context.createGain();
    envelope.gain.value = volume;
    source.connect(filter).connect(envelope).connect(output);
    source.start(at);
  }

  function play(cue) {
    if (context?.state !== 'running') return;
    switch (cue) {
      case 'scope':
        [0, .19, .39].forEach((beat) => {
          tone(86, 44, beat, .105, .38);
          tone(68, 36, beat + .078, .088, .24);
        });
        break;
      case 'scanner':
        [0, .13, .26].forEach((pulse, i) => tone(770 + i * 190, 1050 + i * 170, pulse, .085, .10, 'triangle'));
        break;
      case 'wipe':
        swish(0, .25, 980, 3300, .55);
        swish(.27, .28, 3100, 810, .4);
        break;
      case 'balm':
        tone(210, 460, 0, .14, .3);
        tone(460, 187, .22, .16, .22);
        swish(.38, .23, 1500, 500, .26);
        break;
      case 'patch':
        swish(0, .15, 2100, 3800, .65);
        tone(510, 130, .26, .09, .28);
        break;
      case 'complete':
        tone(660, 715, 0, .16, .17, 'triangle');
        tone(880, 970, .07, .24, .15);
        break;
      case 'miss':
        tone(290, 135, 0, .2, .23, 'triangle');
        break;
      case 'victory':
        [523, 659, 784, 1047].forEach((note, i) => tone(note, note * 1.008, i * .095, .33, .15, 'triangle'));
        break;
      case 'start':
        tone(330, 440, 0, .13, .12);
        tone(660, 830, .09, .19, .12, 'triangle');
        break;
    }
  }

  return { unlock, play };
}
