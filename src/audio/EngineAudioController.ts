export class EngineAudioController {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private firingOsc: OscillatorNode | null = null;
  private firingGain: GainNode | null = null;
  private harmonicOsc: OscillatorNode | null = null;
  private harmonicGain: GainNode | null = null;
  private knockOsc: OscillatorNode | null = null;
  private knockGain: GainNode | null = null;
  private noiseFilter: BiquadFilterNode | null = null;
  private noiseGain: GainNode | null = null;
  private isRunning = false;
  private muted = false;

  public start(): void {
    if (this.isRunning) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) {
      return;
    }

    const ctx = new AudioCtx();
    const masterGain = ctx.createGain();
    masterGain.gain.value = this.muted ? 0 : 0.16;
    masterGain.connect(ctx.destination);

    // Primary firing pulse oscillator
    const firingOsc = ctx.createOscillator();
    firingOsc.type = 'sawtooth';
    firingOsc.frequency.value = 55;

    const firingGain = ctx.createGain();
    firingGain.gain.value = 0.08;

    // Secondary harmonic / exhaust ring oscillator
    const harmonicOsc = ctx.createOscillator();
    harmonicOsc.type = 'triangle';
    harmonicOsc.frequency.value = 110;

    const harmonicGain = ctx.createGain();
    harmonicGain.gain.value = 0.04;

    // Low-frequency knock / lugging thump oscillator
    const knockOsc = ctx.createOscillator();
    knockOsc.type = 'square';
    knockOsc.frequency.value = 34;

    const knockGain = ctx.createGain();
    knockGain.gain.value = 0.0;

    // Filtered white noise for exhaust/intake rush & shift transient
    const bufferSize = ctx.sampleRate * 1.5;
    const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    const noiseSource = ctx.createBufferSource();
    noiseSource.buffer = noiseBuffer;
    noiseSource.loop = true;

    const noiseFilter = ctx.createBiquadFilter();
    noiseFilter.type = 'bandpass';
    noiseFilter.frequency.value = 420;
    noiseFilter.Q.value = 1.4;

    const noiseGain = ctx.createGain();
    noiseGain.gain.value = 0.02;

    firingOsc.connect(firingGain);
    firingGain.connect(masterGain);

    harmonicOsc.connect(harmonicGain);
    harmonicGain.connect(masterGain);

    knockOsc.connect(knockGain);
    knockGain.connect(masterGain);

    noiseSource.connect(noiseFilter);
    noiseFilter.connect(noiseGain);
    noiseGain.connect(masterGain);

    firingOsc.start();
    harmonicOsc.start();
    knockOsc.start();
    noiseSource.start();

    this.ctx = ctx;
    this.masterGain = masterGain;
    this.firingOsc = firingOsc;
    this.firingGain = firingGain;
    this.harmonicOsc = harmonicOsc;
    this.harmonicGain = harmonicGain;
    this.knockOsc = knockOsc;
    this.knockGain = knockGain;
    this.noiseFilter = noiseFilter;
    this.noiseGain = noiseGain;
    this.isRunning = true;
  }

  public stop(): void {
    if (!this.isRunning) {
      return;
    }
    try {
      this.firingOsc?.stop();
      this.harmonicOsc?.stop();
      this.knockOsc?.stop();
      void this.ctx?.close();
    } catch {
      // Ignore already-stopped audio nodes
    }
    this.ctx = null;
    this.masterGain = null;
    this.firingOsc = null;
    this.firingGain = null;
    this.harmonicOsc = null;
    this.harmonicGain = null;
    this.knockOsc = null;
    this.knockGain = null;
    this.noiseFilter = null;
    this.noiseGain = null;
    this.isRunning = false;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.16, this.ctx.currentTime, 0.02);
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public update(params: {
    rpm: number;
    throttle: number;
    cylinderCount: number;
    strokeCycles: 2 | 4;
    baseToneHz: number;
    isStalled?: boolean;
    luggingIndexPct?: number;
    shiftCutActive?: boolean;
  }): void {
    if (!this.isRunning || !this.ctx || !this.firingOsc || !this.firingGain || !this.harmonicOsc || !this.harmonicGain || !this.noiseFilter || !this.noiseGain || !this.knockOsc || !this.knockGain) {
      return;
    }

    const now = this.ctx.currentTime;
    const isStalled = params.isStalled ?? false;
    const luggingRatio = Math.max(0, Math.min(1, (params.luggingIndexPct ?? 0) / 100));
    const shiftCutActive = params.shiftCutActive ?? false;

    if (isStalled || params.rpm <= 10) {
      this.firingGain.gain.setTargetAtTime(0.0005, now, 0.04);
      this.harmonicGain.gain.setTargetAtTime(0.0005, now, 0.04);
      this.knockGain.gain.setTargetAtTime(0.0005, now, 0.04);
      this.noiseGain.gain.setTargetAtTime(0.0005, now, 0.04);
      return;
    }

    const cyclesPerRev = params.strokeCycles === 2 ? 1 : 0.5;
    const firingHz = Math.max(
      18,
      Math.min(480, (params.rpm / 60) * params.cylinderCount * cyclesPerRev * 0.5 + params.baseToneHz * 0.25),
    );

    // Ragged low-frequency knock / chug when lugging under load
    const knockHz = Math.max(18, firingHz * 0.48 + luggingRatio * 14);
    const knockLevel = luggingRatio * (0.04 + params.throttle * 0.09);

    // Shift cut dips throttle/firing energy briefly for crisp shift transient
    const cutScale = shiftCutActive ? 0.28 : 1.0;

    this.firingOsc.frequency.setTargetAtTime(firingHz, now, 0.025);
    this.harmonicOsc.frequency.setTargetAtTime(firingHz * (1.98 + luggingRatio * 0.14), now, 0.025);
    this.knockOsc.frequency.setTargetAtTime(knockHz, now, 0.025);

    const baseGain = (0.055 + params.throttle * 0.095) * cutScale;
    this.firingGain.gain.setTargetAtTime(baseGain, now, 0.03);
    this.harmonicGain.gain.setTargetAtTime(baseGain * (0.45 + luggingRatio * 0.25), now, 0.03);
    this.knockGain.gain.setTargetAtTime(knockLevel * cutScale, now, 0.025);

    const filterCutoff = 260 + (params.rpm / 10000) * 2400 + params.throttle * 1100 + luggingRatio * 650;
    this.noiseFilter.frequency.setTargetAtTime(filterCutoff, now, 0.03);
    this.noiseGain.gain.setTargetAtTime(
      (0.015 + params.throttle * 0.05 + luggingRatio * 0.045) * (shiftCutActive ? 1.35 : 1.0),
      now,
      0.03,
    );
  }
}
