import type { SurfaceMaterial, VehiclePhysicsState, WeatherType } from './types';

export class OffroadAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private engineOscMain: OscillatorNode | null = null;
  private engineOscSub: OscillatorNode | null = null;
  private engineGain: GainNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private tireNoiseGain: GainNode | null = null;
  private tireNoiseFilter: BiquadFilterNode | null = null;
  private ambientGain: GainNode | null = null;
  private ambientFilter: BiquadFilterNode | null = null;

  private initialized = false;
  private muted = false;
  private paused = true;
  private lastGear = 1;
  private thunderTimer = 7;

  public unlock(): void {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return;
    }
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.42;
      master.connect(ctx.destination);
      this.masterGain = master;

      // Diesel / V8 dual-oscillator engine synth through dynamic lowpass filter
      const engFilter = ctx.createBiquadFilter();
      engFilter.type = 'lowpass';
      engFilter.frequency.value = 240;
      engFilter.Q.value = 2.2;

      const engGain = ctx.createGain();
      engGain.gain.value = 0.0;

      const oscMain = ctx.createOscillator();
      oscMain.type = 'sawtooth';
      oscMain.frequency.value = 46;

      const oscSub = ctx.createOscillator();
      oscSub.type = 'triangle';
      oscSub.frequency.value = 23;

      oscMain.connect(engFilter);
      oscSub.connect(engFilter);
      engFilter.connect(engGain);
      engGain.connect(master);

      oscMain.start();
      oscSub.start();

      this.engineOscMain = oscMain;
      this.engineOscSub = oscSub;
      this.engineFilter = engFilter;
      this.engineGain = engGain;

      // Shared white noise buffer for tires, water splash & wind/rain ambience
      const bufSize = ctx.sampleRate * 2;
      const noiseBuf = ctx.createBuffer(1, bufSize, ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < bufSize; i++) {
        data[i] = Math.random() * 2 - 1;
      }

      // Tire surface friction loop (gravel / mud / water)
      const tireSrc = ctx.createBufferSource();
      tireSrc.buffer = noiseBuf;
      tireSrc.loop = true;
      const tireFilter = ctx.createBiquadFilter();
      tireFilter.type = 'bandpass';
      tireFilter.frequency.value = 600;
      tireFilter.Q.value = 1.1;
      const tireGain = ctx.createGain();
      tireGain.gain.value = 0;
      tireSrc.connect(tireFilter);
      tireFilter.connect(tireGain);
      tireGain.connect(master);
      tireSrc.start();

      this.tireNoiseFilter = tireFilter;
      this.tireNoiseGain = tireGain;

      // Environmental wind & rain ambience loop
      const ambSrc = ctx.createBufferSource();
      ambSrc.buffer = noiseBuf;
      ambSrc.loop = true;
      const ambFilter = ctx.createBiquadFilter();
      ambFilter.type = 'lowpass';
      ambFilter.frequency.value = 420;
      const ambGain = ctx.createGain();
      ambGain.gain.value = 0;
      ambSrc.connect(ambFilter);
      ambFilter.connect(ambGain);
      ambGain.connect(master);
      ambSrc.start();

      this.ambientFilter = ambFilter;
      this.ambientGain = ambGain;
      this.initialized = true;
    } catch {
      // Headless or restricted audio contexts silently no-op
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.42, this.ctx.currentTime, 0.05);
    }
  }

  public setPaused(paused: boolean): void {
    this.paused = paused;
    if (!this.ctx || !this.engineGain || !this.tireNoiseGain || !this.ambientGain) return;
    if (paused) {
      const now = this.ctx.currentTime;
      this.engineGain.gain.setTargetAtTime(0, now, 0.06);
      this.tireNoiseGain.gain.setTargetAtTime(0, now, 0.06);
      this.ambientGain.gain.setTargetAtTime(0, now, 0.08);
    }
  }

  public playImpact(magnitude: number): void {
    if (!this.ctx || !this.masterGain || this.muted || this.paused) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    const baseFreq = 95 + Math.random() * 25;
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(28, now + 0.18);

    const vol = Math.min(0.65, 0.14 + magnitude * 0.055);
    gain.gain.setValueAtTime(vol, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.24);
  }

  public playGearShift(): void {
    if (!this.ctx || !this.masterGain || this.muted || this.paused) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(160, now);
    osc.frequency.exponentialRampToValueAtTime(65, now + 0.055);
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.07);
  }

  public playCheckpointChime(completed = false): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const freqs = completed ? [523.25, 659.25, 783.99, 1046.5] : [587.33, 880];
    freqs.forEach((f, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now + idx * 0.08);
      gain.gain.setValueAtTime(0.14, now + idx * 0.08);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.08 + 0.28);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now + idx * 0.08);
      osc.stop(now + idx * 0.08 + 0.3);
    });
  }

  private playDistantThunder(): void {
    if (!this.ctx || !this.masterGain || this.muted || this.paused) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(48, now);
    osc.frequency.exponentialRampToValueAtTime(24, now + 1.8);
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 110;
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.18, now + 0.25);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 2.0);
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 2.1);
  }

  public update(
    state: VehiclePhysicsState,
    weather: WeatherType,
    isInteriorCamera: boolean,
    dt: number
  ): void {
    if (!this.initialized || !this.ctx || this.paused || this.muted) return;
    const now = this.ctx.currentTime;

    // Gear shift mechanical clunk
    if (state.gear !== this.lastGear) {
      this.lastGear = state.gear;
      this.playGearShift();
    }

    // Impact thud
    if (state.lastImpactMagnitude > 2.4) {
      this.playImpact(state.lastImpactMagnitude);
    }

    // Engine pitch & tone react to RPM, throttle load & camera position (muffled inside cabin)
    const rpmHz = 36 + (state.rpm / 6200) * 145;
    this.engineOscMain?.frequency.setTargetAtTime(rpmHz, now, 0.04);
    this.engineOscSub?.frequency.setTargetAtTime(rpmHz * 0.5, now, 0.04);

    const cabFilterScale = isInteriorCamera ? 0.58 : 1.0;
    const filterFreq = (170 + (state.rpm / 6200) * 580 + state.throttle * 260) * cabFilterScale;
    this.engineFilter?.frequency.setTargetAtTime(filterFreq, now, 0.05);
    const engVol = (0.09 + state.throttle * 0.13) * (isInteriorCamera ? 0.72 : 1.0);
    this.engineGain?.gain.setTargetAtTime(engVol, now, 0.05);

    // Surface-reactive tire noise (gravel crunch, mud squelch, water splash)
    const surf: SurfaceMaterial = state.dominantSurface;
    const speedFactor = Math.min(1, state.speedKmh / 48);
    let tireFreq = 720;
    let tireVol = speedFactor * 0.11;
    if (surf === 'mud') {
      tireFreq = 320;
      tireVol = speedFactor * 0.18;
    } else if (surf === 'water') {
      tireFreq = 1150;
      tireVol = speedFactor * 0.24;
    } else if (surf === 'sand') {
      tireFreq = 860;
      tireVol = speedFactor * 0.14;
    } else if (surf === 'rock') {
      tireFreq = 540;
      tireVol = speedFactor * 0.09;
    }
    this.tireNoiseFilter?.frequency.setTargetAtTime(tireFreq * cabFilterScale, now, 0.08);
    this.tireNoiseGain?.gain.setTargetAtTime(tireVol * cabFilterScale, now, 0.06);

    // Wind & storm rain ambience
    const ambVol = weather === 'rain' ? 0.16 : 0.03 + speedFactor * 0.05;
    const ambFreq = weather === 'rain' ? 980 : 340 + speedFactor * 300;
    this.ambientFilter?.frequency.setTargetAtTime(ambFreq * cabFilterScale, now, 0.15);
    this.ambientGain?.gain.setTargetAtTime(ambVol * cabFilterScale, now, 0.15);

    if (weather === 'rain') {
      this.thunderTimer -= dt;
      if (this.thunderTimer <= 0) {
        this.thunderTimer = 11 + Math.random() * 14;
        this.playDistantThunder();
      }
    }
  }

  public dispose(): void {
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.initialized = false;
  }
}
