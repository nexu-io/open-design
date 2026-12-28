export function createAudio() {
  let audio;
  let bus;
  let muted = false;

  function unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!audio) {
      audio = new Audio();
      bus = audio.createGain();
      bus.gain.value = muted ? 0 : .68;
      bus.connect(audio.destination);
    }
    if (audio.state === 'suspended') audio.resume().catch(() => {});
  }

  function setMuted(value) {
    muted = value;
    if (audio) bus.gain.setTargetAtTime(muted ? 0 : .68, audio.currentTime, .025);
  }

  function tone(t, from, to, duration, volume, wave) {
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = wave;
    osc.frequency.setValueAtTime(from, t);
    osc.frequency.exponentialRampToValueAtTime(to, t + duration * .86);
    gain.gain.setValueAtTime(.0001, t);
    gain.gain.exponentialRampToValueAtTime(volume, t + .012);
    gain.gain.exponentialRampToValueAtTime(.0001, t + duration);
    osc.connect(gain).connect(bus);
    osc.start(t);
    osc.stop(t + duration + .01);
  }

  function hiss(t, center, duration, volume) {
    const buffer = audio.createBuffer(1, Math.floor(audio.sampleRate * duration), audio.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const source = audio.createBufferSource();
    const filter = audio.createBiquadFilter();
    const gain = audio.createGain();
    source.buffer = buffer;
    filter.type = 'bandpass';
    filter.frequency.value = center;
    filter.Q.value = 1.35;
    gain.gain.setValueAtTime(volume, t);
    gain.gain.exponentialRampToValueAtTime(.0001, t + duration);
    source.connect(filter).connect(gain).connect(bus);
    source.start(t);
  }

  function play(event) {
    if (!audio || muted || audio.state !== 'running') return;
    const t = audio.currentTime + .008;
    if (event.type === 'sale') {
      if (event.plant === 0) {
        hiss(t, 1350, .16, .27);
        tone(t, 160, 62, .15, .27, 'triangle');
        tone(t + .016, 422, 299, .12, .075, 'square');
      } else if (event.plant === 1) {
        hiss(t, 720, .22, .21);
        tone(t, 143, 430, .12, .22, 'sine');
        tone(t + .064, 358, 244, .18, .13, 'triangle');
      } else {
        tone(t, 285, 1180, .18, .115, 'triangle');
        tone(t + .064, 570, 1730, .18, .07, 'sine');
        hiss(t + .05, 3100, .10, .16);
      }
      const reward = 460 * 2 ** (Math.min(event.combo - 1, 8) / 12);
      tone(t + .12, reward, reward * 1.014, .16, .10, 'sine');
    } else if (event.type === 'start' || event.type === 'upgrade' || event.type === 'victory') {
      const pitches = event.type === 'victory' ? [196, 247, 294, 392, 494] : [131, 196, 262];
      hiss(t, 490, .27, .2);
      pitches.forEach((pitch, i) => tone(t + i * .083, pitch, pitch * 1.02, .28, .16, 'triangle'));
    } else if (event.type === 'expiry' || event.type === 'gameover' || event.type === 'wrong') {
      const failure = event.type !== 'wrong';
      tone(t, failure ? 200 : 117, failure ? 72 : 90, failure ? .42 : .11, .14, 'triangle');
      if (failure) hiss(t, 330, .32, .21);
    }
  }

  return { unlock, setMuted, play };
}
