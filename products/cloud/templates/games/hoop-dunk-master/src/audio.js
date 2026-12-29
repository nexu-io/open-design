export function createAudio() {
  let context;
  let master;
  let noise;
  let charge;
  let enabled = true;

  function unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!context) {
      try { context = new Audio(); } catch { return; }
      master = context.createGain();
      master.gain.value = enabled ? .65 : 0;
      master.connect(context.destination);
      noise = context.createBuffer(1, context.sampleRate / 3 | 0, context.sampleRate);
      const data = noise.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function tone(from, to, duration, volume, type = 'sine', delay = 0) {
    const at = context.currentTime + delay;
    const osc = context.createOscillator();
    const gain = context.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, at);
    osc.frequency.exponentialRampToValueAtTime(to, at + duration);
    gain.gain.setValueAtTime(.001, at);
    gain.gain.exponentialRampToValueAtTime(volume, at + .012);
    gain.gain.exponentialRampToValueAtTime(.001, at + duration);
    osc.connect(gain).connect(master);
    osc.start(at);
    osc.stop(at + duration);
  }

  function scrape(from, to, duration, volume, delay = 0) {
    const at = context.currentTime + delay;
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const gain = context.createGain();
    source.buffer = noise;
    filter.type = 'bandpass';
    filter.Q.value = .9;
    filter.frequency.setValueAtTime(from, at);
    filter.frequency.exponentialRampToValueAtTime(to, at + duration);
    gain.gain.setValueAtTime(volume, at);
    gain.gain.exponentialRampToValueAtTime(.001, at + duration);
    source.connect(filter).connect(gain).connect(master);
    source.start(at);
    source.stop(at + duration);
  }

  function stopCharge() {
    if (!charge) return;
    const at = context.currentTime;
    charge.gain.gain.setTargetAtTime(.001, at, .018);
    charge.osc.stop(at + .08);
    charge = null;
  }

  function event({ type, streak }) {
    if (!context) return;
    if (type === 'charge') {
      stopCharge();
      const osc = context.createOscillator();
      const gain = context.createGain();
      const at = context.currentTime;
      osc.type = 'triangle';
      osc.frequency.value = 90;
      gain.gain.value = .001;
      gain.gain.setTargetAtTime(.055, at, .04);
      osc.connect(gain).connect(master);
      osc.start();
      charge = { osc, gain };
    }
    if (type === 'cancel' || type === 'release') stopCharge();
    if (type === 'release') {
      tone(141, 49, .13, .23);
      scrape(850, 270, .12, .11);
    }
    if (type === 'swish' || type === 'rim') {
      if (type === 'rim') {
        tone(960, 830, .16, .15, 'triangle');
        tone(1473, 1400, .09, .06);
      }
      const delay = type === 'rim' ? .045 : 0;
      scrape(3200, 670, .24, .32, delay);
      scrape(1850, 520, .15, .12, delay + .055);
      const pitch = 392 * 2 ** (Math.min(streak, 6) / 12);
      tone(pitch, pitch, .18, .075, 'triangle', delay + .065);
      tone(pitch * 1.5, pitch * 1.5, .22, .068, 'sine', delay + .115);
    }
    if (type === 'short' || type === 'long') {
      tone(112, 56, .16, .2);
      tone(83, 45, .13, .1, 'sine', .17);
      scrape(540, 160, .16, .09);
    }
    if (type === 'start') {
      tone(104, 55, .18, .22);
      scrape(1000, 310, .12, .09);
    }
    if (type === 'victory') {
      [392, 494, 587, 784].forEach((pitch, index) => tone(pitch, pitch, .29, .11, 'triangle', index * .09));
    }
    if (type === 'gameover') {
      tone(185, 123, .22, .10, 'triangle');
      tone(123, 82, .29, .08, 'sine', .15);
    }
  }

  function update(power) {
    if (charge) charge.osc.frequency.setTargetAtTime(90 + power * 285, context.currentTime, .035);
  }

  function toggle() {
    enabled = !enabled;
    if (master) master.gain.setTargetAtTime(enabled ? .65 : 0, context.currentTime, .03);
    return enabled;
  }

  return { unlock, event, stopCharge, update, toggle };
}
