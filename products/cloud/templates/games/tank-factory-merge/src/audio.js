export function createAudio() {
  let context;
  let master;
  let grit;
  let muted = false;
  let lastImpact = -Infinity;

  function unlock() {
    if (!context) {
      if (!window.AudioContext) return;
      context = new AudioContext();
      master = context.createGain();
      const limiter = context.createDynamicsCompressor();
      master.gain.value = muted ? 0 : .36;
      master.connect(limiter).connect(context.destination);
      const length = Math.ceil(context.sampleRate * .33);
      grit = context.createBuffer(1, length, context.sampleRate);
      const data = grit.getChannelData(0);
      let rough = 0;
      for (let i = 0; i < length; i++) {
        rough = rough * .6 + (Math.random() * 2 - 1) * .4;
        data[i] = rough;
      }
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function setMuted(value) {
    muted = value;
    if (context) master.gain.setTargetAtTime(muted ? 0 : .36, context.currentTime, .012);
  }

  function tone(at, type, from, to, length, volume) {
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(from, at);
    oscillator.frequency.exponentialRampToValueAtTime(to, at + length);
    envelope.gain.setValueAtTime(.001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + .008);
    envelope.gain.exponentialRampToValueAtTime(.001, at + length);
    oscillator.connect(envelope).connect(master);
    oscillator.start(at);
    oscillator.stop(at + length + .01);
  }

  function metal(at, frequency, length, volume) {
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    source.buffer = grit;
    filter.type = 'bandpass';
    filter.Q.value = .75;
    filter.frequency.setValueAtTime(frequency, at);
    filter.frequency.exponentialRampToValueAtTime(frequency * .31, at + length);
    envelope.gain.setValueAtTime(volume, at);
    envelope.gain.exponentialRampToValueAtTime(.001, at + length);
    source.connect(filter).connect(envelope).connect(master);
    source.start(at);
    source.stop(at + length + .01);
  }

  function motif(at, notes, gap = .075) {
    notes.forEach((hz, index) => {
      tone(at + index * gap, 'triangle', hz, hz * .995, .2, .19);
      tone(at + index * gap, 'sine', hz * 2.01, hz * 2, .12, .074);
    });
  }

  function event({ type, tier, heavy }) {
    if (!context || muted || context.state !== 'running') return;
    const at = context.currentTime;
    switch (type) {
      case 'fire':
        if (tier === 4) {
          tone(at, 'triangle', 1300, 113, .19, .16);
          metal(at, 3000, .14, .28);
        } else {
          tone(at, 'sine', 128 - tier * 15, 38, .14 + tier * .025, .23);
          metal(at, 1250 - tier * 155, .115, .36);
        }
        break;
      case 'impact':
        if (at - lastImpact < .055) break;
        lastImpact = at;
        metal(at, tier > 2 ? 730 : 1220, .083, .14);
        break;
      case 'kill':
      case 'breach':
        metal(at, heavy ? 480 : 710, .265, .43);
        tone(at, 'sine', type === 'breach' ? 81 : 127, 36, .24, .27);
        break;
      case 'merge':
        metal(at, 2080, .082, .38);
        motif(at + .032, [196, 293.66, 392, 587.32].map((hz) => hz * (1 + tier * .086)));
        break;
      case 'supply':
        metal(at, 1350, .09, .27);
        tone(at + .035, 'triangle', 432, 298, .105, .17);
        break;
      case 'place':
        metal(at, 650, .07, .29);
        break;
      case 'wave':
        motif(at, [98, 98, 146.83], .15);
        break;
      case 'start':
        motif(at, [130.81, 196, 261.63]);
        break;
      case 'victory':
        motif(at, [146.83, 220, 293.66, 369.99, 440], .12);
        break;
      case 'gameover':
        motif(at, [146.83, 130.81, 82.41], .19);
        break;
    }
  }

  return { unlock, setMuted, event };
}
