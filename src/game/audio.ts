import type { PowerUpId, ProjectileStyle, SupplyCrateTier, WeaponClass } from '../types/game';

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;

    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;

      try {
        this.ctx = new AudioCtx();
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = this.muted ? 0 : 0.72;
        this.masterGain.connect(this.ctx.destination);
        this.noiseBuffer = this.createNoiseBuffer(this.ctx, 1.5);
      } catch {
        return null;
      }
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }

    return this.ctx;
  }

  private createNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const sampleRate = ctx.sampleRate;
    const length = Math.floor(sampleRate * durationSec);
    const buffer = ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  public unlock(): void {
    this.ensureContext();
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.72, now, 0.015);
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  private playTone(
    ctx: AudioContext,
    freqStart: number,
    freqEnd: number,
    duration: number,
    type: OscillatorType,
    volume: number,
    delay = 0
  ): void {
    if (!this.masterGain) return;
    const start = ctx.currentTime + delay;
    const end = start + duration;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, freqStart), start);
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), end);
    }

    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(volume, start + Math.min(0.01, duration * 0.2));
    gain.gain.exponentialRampToValueAtTime(0.0001, end);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(start);
    osc.stop(end + 0.02);
  }

  private playNoise(
    ctx: AudioContext,
    duration: number,
    filterFreqStart: number,
    filterFreqEnd: number,
    filterType: BiquadFilterType,
    volume: number,
    q = 1.2,
    delay = 0
  ): void {
    if (!this.masterGain || !this.noiseBuffer) return;
    const start = ctx.currentTime + delay;
    const end = start + duration;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.Q.value = q;
    filter.frequency.setValueAtTime(Math.max(60, filterFreqStart), start);
    if (filterFreqEnd !== filterFreqStart) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(60, filterFreqEnd), end);
    }

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(volume, start + Math.min(0.012, duration * 0.18));
    gain.gain.exponentialRampToValueAtTime(0.0001, end);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);

    src.start(start);
    src.stop(end + 0.02);
  }

  public playShot(weaponClass: WeaponClass, style: ProjectileStyle): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    const jitter = 0.94 + Math.random() * 0.12;

    if (style === 'laser') {
      switch (weaponClass) {
        case 'pistol':
          this.playTone(ctx, 1180 * jitter, 240, 0.1, 'triangle', 0.24);
          this.playTone(ctx, 1760 * jitter, 420, 0.06, 'sine', 0.11);
          break;
        case 'smg':
          this.playTone(ctx, 1480 * jitter, 340, 0.065, 'sawtooth', 0.13);
          this.playNoise(ctx, 0.04, 2400, 900, 'highpass', 0.06, 1.0);
          break;
        case 'rifle':
          this.playTone(ctx, 980 * jitter, 170, 0.14, 'sawtooth', 0.2);
          this.playTone(ctx, 1520 * jitter, 260, 0.11, 'square', 0.07);
          this.playNoise(ctx, 0.08, 1800, 480, 'bandpass', 0.09, 1.5);
          break;
        case 'shotgun':
          this.playTone(ctx, 760 * jitter, 110, 0.18, 'sawtooth', 0.26);
          this.playTone(ctx, 1280 * jitter, 190, 0.13, 'triangle', 0.16);
          this.playNoise(ctx, 0.17, 1600, 320, 'bandpass', 0.22, 0.9);
          break;
        case 'heavy':
          this.playTone(ctx, 520 * jitter, 58, 0.28, 'sawtooth', 0.3);
          this.playTone(ctx, 260 * jitter, 42, 0.3, 'sine', 0.28);
          this.playNoise(ctx, 0.22, 900, 180, 'lowpass', 0.22, 1.0);
          break;
      }
      return;
    }

    // Juicy paintball pop-thwack
    switch (weaponClass) {
      case 'pistol':
        this.playTone(ctx, 290 * jitter, 92, 0.095, 'sine', 0.3);
        this.playTone(ctx, 640 * jitter, 210, 0.04, 'triangle', 0.11);
        this.playNoise(ctx, 0.065, 1900 * jitter, 650, 'bandpass', 0.18, 2.2);
        break;
      case 'smg':
        this.playTone(ctx, 340 * jitter, 125, 0.065, 'sine', 0.22);
        this.playNoise(ctx, 0.05, 2200 * jitter, 900, 'bandpass', 0.16, 2.6);
        break;
      case 'rifle':
        this.playTone(ctx, 250 * jitter, 76, 0.125, 'sine', 0.32);
        this.playTone(ctx, 510 * jitter, 150, 0.055, 'triangle', 0.12);
        this.playNoise(ctx, 0.09, 1450 * jitter, 450, 'bandpass', 0.22, 1.8);
        break;
      case 'shotgun':
        this.playTone(ctx, 195 * jitter, 52, 0.19, 'sine', 0.36);
        this.playNoise(ctx, 0.16, 1300 * jitter, 280, 'bandpass', 0.3, 1.1);
        this.playNoise(ctx, 0.08, 2800 * jitter, 1100, 'highpass', 0.14, 1.6, 0.02);
        break;
      case 'heavy':
        this.playTone(ctx, 165 * jitter, 38, 0.28, 'sine', 0.42);
        this.playTone(ctx, 360 * jitter, 82, 0.16, 'triangle', 0.2);
        this.playNoise(ctx, 0.24, 980 * jitter, 220, 'lowpass', 0.32, 1.1);
        break;
    }
  }

  public playHit(isCrit = false): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    if (isCrit) {
      this.playTone(ctx, 1680, 2240, 0.06, 'triangle', 0.18);
      this.playTone(ctx, 2400, 1920, 0.08, 'sine', 0.16, 0.035);
      this.playNoise(ctx, 0.04, 3400, 1600, 'highpass', 0.11, 1.4);
    } else {
      this.playTone(ctx, 1120, 820, 0.045, 'triangle', 0.13);
      this.playNoise(ctx, 0.028, 2800, 1400, 'bandpass', 0.08, 2.0);
    }
  }

  public playElimination(): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    this.playTone(ctx, 240, 62, 0.2, 'sine', 0.28);
    this.playTone(ctx, 523.25, 523.25, 0.09, 'triangle', 0.18, 0.02);
    this.playTone(ctx, 659.25, 659.25, 0.1, 'triangle', 0.18, 0.08);
    this.playTone(ctx, 1046.5, 1174.66, 0.22, 'sine', 0.2, 0.14);
    this.playNoise(ctx, 0.11, 2400, 900, 'highpass', 0.1, 1.5, 0.03);
  }

  public playShieldBreak(): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    this.playTone(ctx, 1420, 280, 0.28, 'sawtooth', 0.18);
    this.playTone(ctx, 1880, 620, 0.18, 'triangle', 0.15, 0.04);
    this.playTone(ctx, 980, 190, 0.24, 'sine', 0.2, 0.07);
    this.playNoise(ctx, 0.26, 4200, 680, 'bandpass', 0.24, 1.4);
  }

  public playDamageTaken(): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    this.playTone(ctx, 145, 48, 0.18, 'sine', 0.34);
    this.playTone(ctx, 195, 72, 0.12, 'sawtooth', 0.12);
    this.playNoise(ctx, 0.12, 460, 140, 'lowpass', 0.22, 1.0);
  }

  public playOverheat(): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    this.playNoise(ctx, 0.55, 2200, 780, 'bandpass', 0.22, 2.1);
    this.playTone(ctx, 880, 740, 0.09, 'square', 0.09, 0.0);
    this.playTone(ctx, 740, 560, 0.11, 'square', 0.09, 0.12);
  }

  public playCooldownReset(): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    this.playTone(ctx, 920, 260, 0.18, 'sine', 0.14);
    this.playTone(ctx, 660, 990, 0.12, 'triangle', 0.15, 0.12);
    this.playTone(ctx, 1320, 1320, 0.18, 'sine', 0.16, 0.2);
  }

  public playPowerUp(id: PowerUpId): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    switch (id) {
      case 'flashbang':
        this.playTone(ctx, 320, 80, 0.12, 'triangle', 0.24);
        this.playNoise(ctx, 0.24, 3800, 1100, 'highpass', 0.28, 1.0);
        // Tasteful high-pitch stun ring
        this.playTone(ctx, 3150, 2950, 0.85, 'sine', 0.07, 0.04);
        break;
      case 'frag':
        this.playTone(ctx, 140, 32, 0.52, 'sine', 0.45);
        this.playNoise(ctx, 0.55, 920, 110, 'lowpass', 0.42, 0.9);
        // Crackle bursts
        this.playNoise(ctx, 0.14, 2400, 620, 'bandpass', 0.16, 2.0, 0.16);
        this.playNoise(ctx, 0.12, 1800, 480, 'bandpass', 0.14, 2.2, 0.28);
        this.playNoise(ctx, 0.1, 2900, 800, 'bandpass', 0.12, 2.4, 0.4);
        break;
      case 'smoke':
        this.playTone(ctx, 260, 140, 0.1, 'triangle', 0.14);
        this.playNoise(ctx, 1.15, 1650, 620, 'bandpass', 0.26, 0.85, 0.02);
        this.playNoise(ctx, 0.9, 980, 420, 'lowpass', 0.16, 0.7, 0.18);
        break;
      case 'cooldown':
        // Power-down cryo sweep into bright ready chime
        this.playTone(ctx, 1280, 240, 0.28, 'sine', 0.18);
        this.playNoise(ctx, 0.32, 3200, 1200, 'bandpass', 0.16, 2.5);
        this.playTone(ctx, 784, 784, 0.11, 'triangle', 0.16, 0.22);
        this.playTone(ctx, 1046.5, 1046.5, 0.16, 'triangle', 0.18, 0.3);
        this.playTone(ctx, 1568, 1568, 0.22, 'sine', 0.14, 0.38);
        break;
    }
  }

  public playBossWarning(): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    for (let i = 0; i < 2; i++) {
      const d = i * 0.42;
      this.playTone(ctx, 185, 110, 0.36, 'sawtooth', 0.22, d);
      this.playTone(ctx, 277.18, 164.81, 0.34, 'triangle', 0.16, d);
      this.playTone(ctx, 554.37, 440, 0.24, 'square', 0.07, d + 0.05);
    }
    this.playNoise(ctx, 0.75, 420, 140, 'lowpass', 0.14, 1.0);
  }

  public playWaveClear(): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, idx) => {
      this.playTone(ctx, freq, freq, 0.24, 'triangle', 0.18, idx * 0.08);
      this.playTone(ctx, freq * 2, freq * 2, 0.18, 'sine', 0.07, idx * 0.08 + 0.02);
    });
    this.playNoise(ctx, 0.12, 3600, 1800, 'highpass', 0.06, 1.2, 0.24);
  }

  public playUiClick(): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    this.playTone(ctx, 760, 1080, 0.045, 'triangle', 0.14);
    this.playTone(ctx, 1520, 1120, 0.03, 'sine', 0.07, 0.01);
  }

  public playCrateOpen(rarity: SupplyCrateTier): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    // Initial crate latch pop
    this.playTone(ctx, 220, 95, 0.12, 'sine', 0.24);
    this.playNoise(ctx, 0.1, 2000, 640, 'bandpass', 0.18, 1.5);

    switch (rarity) {
      case 'common':
        this.playTone(ctx, 523.25, 587.33, 0.18, 'triangle', 0.18, 0.08);
        this.playTone(ctx, 659.25, 659.25, 0.22, 'sine', 0.16, 0.16);
        break;
      case 'rare':
        this.playTone(ctx, 523.25, 523.25, 0.16, 'triangle', 0.18, 0.08);
        this.playTone(ctx, 659.25, 659.25, 0.18, 'triangle', 0.18, 0.15);
        this.playTone(ctx, 783.99, 1046.5, 0.28, 'sine', 0.2, 0.22);
        break;
      case 'epic':
        [440, 554.37, 659.25, 880, 1108.73].forEach((freq, idx) => {
          this.playTone(ctx, freq, freq, 0.28, 'triangle', 0.17, 0.08 + idx * 0.065);
        });
        this.playNoise(ctx, 0.24, 3800, 1600, 'highpass', 0.09, 1.4, 0.14);
        break;
      case 'legendary':
        this.playTone(ctx, 130.81, 65.41, 0.45, 'sine', 0.34, 0.06);
        this.playNoise(ctx, 0.35, 3600, 1200, 'highpass', 0.14, 1.2, 0.1);
        [523.25, 659.25, 783.99, 1046.5, 1318.5, 1567.98].forEach((freq, idx) => {
          this.playTone(ctx, freq, freq, 0.38, 'triangle', 0.2, 0.12 + idx * 0.06);
          this.playTone(ctx, freq * 1.5, freq * 1.5, 0.24, 'sine', 0.07, 0.16 + idx * 0.06);
        });
        break;
    }
  }
}

export const soundEngine = new SoundEngine();
