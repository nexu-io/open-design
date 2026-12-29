/**
 * SafeAudioKit — first-gesture Web Audio manager with DynamicsCompressor anti-clipping,
 * non-stacking BGM/SFX buses, automatic background pause, and live audio health telemetry.
 */

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

const SFX_PRESETS = {
  tap: { freq: 520, endFreq: 680, duration: 0.06, type: 'triangle', gain: 0.16 },
  collect: { freq: 660, endFreq: 990, duration: 0.11, type: 'sine', gain: 0.2 },
  combo: { freq: 740, endFreq: 1320, duration: 0.16, type: 'triangle', gain: 0.22 },
  hit: { freq: 180, endFreq: 75, duration: 0.12, type: 'sawtooth', gain: 0.2 },
  win: { freq: 523.25, endFreq: 1046.5, duration: 0.28, type: 'triangle', gain: 0.24 },
  fail: { freq: 310, endFreq: 140, duration: 0.26, type: 'sawtooth', gain: 0.18 },
  cta: { freq: 587.33, endFreq: 880, duration: 0.14, type: 'sine', gain: 0.2 },
};

export class SafeAudioKit {
  constructor(options = {}) {
    this.masterVolume = clamp(Number.isFinite(options.masterVolume) ? options.masterVolume : 0.78, 0, 0.85);
    this.bgmVolume = clamp(Number.isFinite(options.bgmVolume) ? options.bgmVolume : 0.26, 0, 0.6);
    this.sfxVolume = clamp(Number.isFinite(options.sfxVolume) ? options.sfxVolume : 0.7, 0, 0.85);
    this.maxVoices = Math.max(4, Math.min(24, Number(options.maxVoices) || 12));

    this.ctx = null;
    this.masterGain = null;
    this.bgmGain = null;
    this.sfxGain = null;
    this.compressor = null;
    this.analyser = null;
    this.streamDestination = null;

    this.unlocked = false;
    this.muted = false;
    this.paused = false;
    this.contextsCreated = 0;
    this.activeVoices = 0;
    this.peakLinear = 0;
    this.clippedSamples = 0;
    this.bgmRunning = false;
    this._bgmTimer = null;
    this._bgmElement = null;
    this._bgmStep = 0;
    this._sampleBuffer = null;

    if (typeof globalThis !== 'undefined') {
      globalThis.__omAudioKit = this;
    }
  }

  _ensureContext() {
    if (this.ctx) return this.ctx;
    const AudioCtx = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!AudioCtx) return null;
    const ctx = new AudioCtx();
    this.contextsCreated += 1;

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -6;
    compressor.knee.value = 6;
    compressor.ratio.value = 12;
    compressor.attack.value = 0.003;
    compressor.release.value = 0.12;

    const masterGain = ctx.createGain();
    masterGain.gain.value = this.muted ? 0 : this.masterVolume;

    const bgmGain = ctx.createGain();
    bgmGain.gain.value = this.bgmVolume;

    const sfxGain = ctx.createGain();
    sfxGain.gain.value = this.sfxVolume;

    const analyser = typeof ctx.createAnalyser === 'function' ? ctx.createAnalyser() : null;
    if (analyser) {
      analyser.fftSize = 256;
      this._sampleBuffer = new Float32Array(analyser.fftSize);
    }

    bgmGain.connect(compressor);
    sfxGain.connect(compressor);
    compressor.connect(masterGain);
    if (analyser) {
      masterGain.connect(analyser);
      analyser.connect(ctx.destination);
    } else {
      masterGain.connect(ctx.destination);
    }

    this.ctx = ctx;
    this.compressor = compressor;
    this.masterGain = masterGain;
    this.bgmGain = bgmGain;
    this.sfxGain = sfxGain;
    this.analyser = analyser;
    return ctx;
  }

  /** Call on the player's first gesture to unlock audio cleanly without creating duplicate contexts. */
  unlock() {
    const ctx = this._ensureContext();
    if (!ctx) return false;
    this.unlocked = true;
    if (!this.paused && ctx.state === 'suspended') {
      void ctx.resume?.().catch(() => {});
    }
    this._syncGains();
    return true;
  }

  /** Optional MediaStream tap for in-page trailer audio capture (zero external soundcard dependency). */
  getMediaStream() {
    const ctx = this._ensureContext();
    if (!ctx || typeof ctx.createMediaStreamDestination !== 'function') return null;
    if (!this.streamDestination) {
      this.streamDestination = ctx.createMediaStreamDestination();
      this.masterGain?.connect(this.streamDestination);
    }
    return this.streamDestination.stream;
  }

  _syncGains() {
    if (!this.masterGain || !this.ctx) return;
    const target = this.muted || this.paused ? 0 : this.masterVolume;
    try {
      this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.015);
    } catch {
      this.masterGain.gain.value = target;
    }
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    this._syncGains();
    if (this._bgmElement) this._bgmElement.muted = this.muted;
    return this.muted;
  }

  toggleMute() {
    return this.setMuted(!this.muted);
  }

  setPaused(paused) {
    this.paused = Boolean(paused);
    this._syncGains();
    if (this.ctx) {
      if (this.paused && this.ctx.state === 'running') {
        void this.ctx.suspend?.().catch(() => {});
      } else if (!this.paused && this.unlocked && this.ctx.state === 'suspended') {
        void this.ctx.resume?.().catch(() => {});
      }
    }
    if (this._bgmElement) {
      if (this.paused) this._bgmElement.pause?.();
      else if (this.bgmRunning && this.unlocked && !this.muted) void this._bgmElement.play?.().catch(() => {});
    }
  }

  playTone(spec = {}) {
    if (!this.unlocked || this.muted || this.paused) return false;
    const ctx = this._ensureContext();
    if (!ctx || !this.sfxGain) return false;
    if (this.activeVoices >= this.maxVoices) return false;

    const now = ctx.currentTime;
    const duration = clamp(Number(spec.duration) || 0.1, 0.02, 1.5);
    const freq = clamp(Number(spec.freq) || 440, 50, 4000);
    const endFreq = clamp(Number(spec.endFreq ?? freq), 50, 4000);
    const gainValue = clamp(Number(spec.gain) || 0.18, 0.01, 0.38);

    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = spec.type || 'triangle';
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== freq) osc.frequency.exponentialRampToValueAtTime(endFreq, now + duration);

    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(gainValue, now + Math.min(0.015, duration * 0.25));
    env.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(env);
    env.connect(spec.bus === 'bgm' && this.bgmGain ? this.bgmGain : this.sfxGain);

    this.activeVoices += 1;
    osc.onended = () => {
      this.activeVoices = Math.max(0, this.activeVoices - 1);
      try { osc.disconnect(); env.disconnect(); } catch {}
    };
    osc.start(now);
    osc.stop(now + duration + 0.02);
    this.sampleMeter();
    return true;
  }

  playSfx(name = 'tap', overrides = {}) {
    const preset = SFX_PRESETS[name] || SFX_PRESETS.tap;
    return this.playTone({ ...preset, ...overrides, bus: 'sfx' });
  }

  /** Starts a non-stacking procedural 8-bar Web Audio BGM fallback loop. */
  startSynthBgm(options = {}) {
    if (this.bgmRunning) return true;
    if (!this.unlocked) return false;
    const bpm = clamp(Number(options.bpm) || 116, 70, 180);
    const stepMs = Math.round((60000 / bpm) / 2);
    const notes = Array.isArray(options.notes) && options.notes.length
      ? options.notes
      : [261.63, 329.63, 392.0, 523.25, 392.0, 329.63, 293.66, 392.0, 329.63, 392.0, 440.0, 523.25, 392.0, 329.63, 293.66, 261.63];
    this.bgmRunning = true;
    this._bgmStep = 0;
    const tick = () => {
      if (!this.bgmRunning) return;
      if (this.unlocked && !this.muted && !this.paused) {
        const note = notes[this._bgmStep % notes.length];
        this._bgmStep += 1;
        this.playTone({ freq: note, endFreq: note, duration: Math.min(0.24, stepMs / 1000 * 0.8), type: 'sine', gain: 0.14, bus: 'bgm' });
      }
    };
    tick();
    this._bgmTimer = globalThis.setInterval(tick, stepMs);
    return true;
  }

  /** Plays a looping generated BGM track cleanly without stacking duplicates on replay. */
  startAudioTrack(url) {
    if (!url || !this.unlocked) return false;
    if (this._bgmElement && this._bgmElement.dataset?.srcUrl === url) {
      this.bgmRunning = true;
      if (!this.paused && !this.muted) void this._bgmElement.play?.().catch(() => {});
      return true;
    }
    this.stopBgm();
    if (typeof globalThis.Audio !== 'function') return this.startSynthBgm();
    const audio = new globalThis.Audio(url);
    audio.loop = true;
    audio.volume = this.bgmVolume;
    audio.muted = this.muted;
    if (audio.dataset) audio.dataset.srcUrl = url;
    this._bgmElement = audio;
    this.bgmRunning = true;
    if (!this.paused) void audio.play?.().catch(() => {});
    return true;
  }

  stopBgm() {
    this.bgmRunning = false;
    if (this._bgmTimer !== null) {
      globalThis.clearInterval(this._bgmTimer);
      this._bgmTimer = null;
    }
    if (this._bgmElement) {
      try {
        this._bgmElement.pause?.();
        this._bgmElement.currentTime = 0;
      } catch {}
    }
  }

  sampleMeter() {
    if (!this.analyser || !this._sampleBuffer || typeof this.analyser.getFloatTimeDomainData !== 'function') {
      return this.peakLinear;
    }
    this.analyser.getFloatTimeDomainData(this._sampleBuffer);
    let peak = 0;
    for (let i = 0; i < this._sampleBuffer.length; i += 1) {
      const abs = Math.abs(this._sampleBuffer[i]);
      if (abs > peak) peak = abs;
      if (abs >= 0.995) this.clippedSamples += 1;
    }
    if (peak > this.peakLinear) this.peakLinear = peak;
    return peak;
  }

  getAudioHealth() {
    this.sampleMeter();
    const peakDb = this.peakLinear > 1e-6 ? +(20 * Math.log10(this.peakLinear)).toFixed(2) : -120;
    return {
      unlocked: this.unlocked,
      muted: this.muted,
      paused: this.paused,
      bgmRunning: this.bgmRunning,
      activeVoices: this.activeVoices,
      contextsCreated: this.contextsCreated,
      peakLinear: +this.peakLinear.toFixed(4),
      peakDb,
      clippedSamples: this.clippedSamples,
      contextState: this.ctx?.state ?? 'uninitialized',
    };
  }

  dispose() {
    this.stopBgm();
    if (this.ctx && typeof this.ctx.close === 'function') {
      void this.ctx.close().catch(() => {});
    }
    this.ctx = null;
  }
}
