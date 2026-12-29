export function createAudio() {
  let audio;
  let output;
  let grit;
  let muted = false;

  async function unlock() {
    try {
      if (!audio) {
        const Audio = window.AudioContext || window.webkitAudioContext;
        if (!Audio) return;
        audio = new Audio();
        output = audio.createGain();
        output.gain.value = muted ? 0 : .55;
        const limiter = audio.createDynamicsCompressor();
        output.connect(limiter).connect(audio.destination);
        const frames = audio.sampleRate / 2;
        grit = audio.createBuffer(1, frames, audio.sampleRate);
        const data = grit.getChannelData(0);
        for (let i = 0; i < frames; i++) data[i] = Math.random() * 2 - 1;
      }
      if (audio.state === 'suspended') await audio.resume();
    } catch {
      // The arena remains playable if audio is unavailable.
    }
  }

  function motor(type, from, to, length, volume, delay = 0) {
    const time = audio.currentTime + delay;
    const oscillator = audio.createOscillator();
    const envelope = audio.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(from, time);
    oscillator.frequency.exponentialRampToValueAtTime(to, time + length);
    envelope.gain.setValueAtTime(.001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + .012);
    envelope.gain.exponentialRampToValueAtTime(.001, time + length);
    oscillator.connect(envelope).connect(output);
    oscillator.start(time);
    oscillator.stop(time + length);
  }

  function metal(frequency, length, volume, delay = 0) {
    const time = audio.currentTime + delay;
    const source = audio.createBufferSource();
    const filter = audio.createBiquadFilter();
    const envelope = audio.createGain();
    source.buffer = grit;
    filter.type = 'bandpass';
    filter.Q.value = .78;
    filter.frequency.setValueAtTime(frequency, time);
    filter.frequency.exponentialRampToValueAtTime(frequency * .24, time + length);
    envelope.gain.setValueAtTime(volume, time);
    envelope.gain.exponentialRampToValueAtTime(.001, time + length);
    source.connect(filter).connect(envelope).connect(output);
    source.start(time);
    source.stop(time + length);
  }

  function play(event) {
    if (!output || muted) return;
    switch (event) {
      case 'punch':
        motor('triangle', 410, 68, .13, .22);
        metal(1600, .13, .24);
        break;
      case 'impact': case 'hurt': case 'block':
        motor('triangle', event === 'block' ? 587 : 125, event === 'block' ? 370 : 42, .17, .28);
        metal(event === 'block' ? 2600 : 540, .13, .37);
        break;
      case 'missile':
        for (let i = 0; i < 3; i++) {
          metal(2800, .23, .32, i * .09);
          motor('sawtooth', 130, 260, .17, .09, i * .09);
        }
        break;
      case 'explode':
        metal(670, .43, .53);
        motor('sine', 93, 29, .38, .42);
        break;
      case 'enemyFire':
        motor('square', 221, 107, .115, .075);
        metal(1900, .1, .12);
        break;
      case 'ultimate':
        motor('sawtooth', 65, 540, .32, .15);
        motor('sine', 74, 24, .6, .57, .13);
        metal(3400, .45, .5, .16);
        break;
      case 'deploy': case 'charge': case 'win': case 'loss': {
        const motif = event === 'win' ? [220, 330, 440, 554] : event === 'loss' ? [200, 148, 76] :
          event === 'charge' ? [330, 495, 660] : [110, 165];
        motif.forEach((note, i) => motor('triangle', note, note * .99, .28, .17, i * .11));
        break;
      }
    }
  }

  function toggle() {
    muted = !muted;
    if (output) output.gain.value = muted ? 0 : .55;
    return muted;
  }

  return { unlock, play, toggle };
}
