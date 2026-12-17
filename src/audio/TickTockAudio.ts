/**
 * Procedural Web Audio synthesizer inspired by Hans Zimmer's "Tick-Tock":
 * a crisp cosmic clock tick paired with a warm evolving D-minor organ pad
 * whose harmonic tension swells as you journey from 2 toward M136279841 and infinity.
 */
export class TickTockAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private droneFilter: BiquadFilterNode | null = null;
  private droneGain: GainNode | null = null;
  private enabled = false;
  private tickTimer = 0;
  private tickIndex = 0;

  public isEnabled(): boolean {
    return this.enabled;
  }

  public enable(): void {
    if (!this.enabled) {
      this.start();
    } else {
      this.resumeIfNeeded();
    }
  }

  public resumeIfNeeded(): void {
    if (this.enabled && this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  public toggle(): boolean {
    if (!this.enabled) {
      this.start();
    } else {
      this.stop();
    }
    return this.enabled;
  }

  private start(): void {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.0001;
      this.masterGain.connect(this.ctx.destination);

      // Deep Interstellar-style D-minor organ drone (D2, A2, D3, F3)
      this.droneFilter = this.ctx.createBiquadFilter();
      this.droneFilter.type = 'lowpass';
      this.droneFilter.frequency.value = 260;
      this.droneFilter.Q.value = 1.4;

      this.droneGain = this.ctx.createGain();
      this.droneGain.gain.value = 0.16;
      this.droneFilter.connect(this.droneGain);
      this.droneGain.connect(this.masterGain);

      const freqs = [73.42, 110.0, 146.83, 220.0];
      freqs.forEach((f, idx) => {
        if (!this.ctx || !this.droneFilter) return;
        const osc = this.ctx.createOscillator();
        osc.type = idx % 2 === 0 ? 'sawtooth' : 'triangle';
        osc.frequency.value = f;
        osc.detune.value = (idx - 1.5) * 4.5;
        const g = this.ctx.createGain();
        g.gain.value = idx === 0 ? 0.36 : 0.18;
        osc.connect(g);
        g.connect(this.droneFilter);
        osc.start();
      });
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.cancelScheduledValues(this.ctx.currentTime);
      this.masterGain.gain.setTargetAtTime(0.32, this.ctx.currentTime, 0.25);
    }
    this.enabled = true;
  }

  private stop(): void {
    this.enabled = false;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.cancelScheduledValues(this.ctx.currentTime);
      this.masterGain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.15);
    }
  }

  /**
   * Called each frame with journey progress `t` in [0, 1].
   */
  public update(dt: number, journeyT: number): void {
    if (!this.enabled || !this.ctx || !this.droneFilter || !this.droneGain) return;

    // Swell harmonic brightness toward the M136279841 monolith (t ~ 0.8), soften at horizon
    const tension = Math.sin(Math.min(1, journeyT / 0.85) * Math.PI * 0.85);
    const targetFreq = 220 + tension * 980;
    this.droneFilter.frequency.setTargetAtTime(targetFreq, this.ctx.currentTime, 0.2);

    // Rhythmic clockwork Tick-Tock (~0.625s interval, slightly quickening in the digit spiral)
    const interval = journeyT > 0.32 && journeyT < 0.72 ? 0.48 : 0.62;
    this.tickTimer += dt;
    if (this.tickTimer >= interval) {
      this.tickTimer = 0;
      this.playTick(this.tickIndex % 2 === 0, journeyT);
      this.tickIndex++;
    }
  }

  private playTick(isPrimary: boolean, journeyT: number): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(isPrimary ? 1680 : 1220, now);
    osc.frequency.exponentialRampToValueAtTime(isPrimary ? 240 : 180, now + 0.032);

    const vol = (isPrimary ? 0.14 : 0.085) * (0.75 + journeyT * 0.4);
    gain.gain.setValueAtTime(vol, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.045);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.05);
  }

  /**
   * Plays a delicate glassy chime when clicking or jumping to a prime.
   */
  public playSelectChime(mod30: number): void {
    if (!this.enabled || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const scale = [293.66, 329.63, 349.23, 440.0, 523.25, 587.33, 659.25, 880.0];
    const freq = scale[Math.abs(mod30) % scale.length];

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now);

    gain.gain.setValueAtTime(0.11, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.65);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.68);
  }
}
