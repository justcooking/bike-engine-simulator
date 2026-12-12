import { EngineRunState } from '../physics/drivetrain';

export interface AudioUpdateParams {
  rpm: number;
  throttle: number;
  cylinderCount: number;
  strokeCycles: 2 | 4;
  baseToneHz: number;
  runState?: EngineRunState;
  crankTimerSec?: number;
  luggingIndexPct?: number;
  shiftCutActive?: boolean;
  stallEventOccurred?: boolean;
}

export class EngineAudioController {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private exhaustFilter: BiquadFilterNode | null = null;
  private firingOsc: OscillatorNode | null = null;
  private firingGain: GainNode | null = null;
  private harmonicOsc: OscillatorNode | null = null;
  private harmonicGain: GainNode | null = null;
  private starterOsc: OscillatorNode | null = null;
  private starterGain: GainNode | null = null;
  private knockOsc: OscillatorNode | null = null;
  private knockGain: GainNode | null = null;
  private noiseFilter: BiquadFilterNode | null = null;
  private noiseGain: GainNode | null = null;
  private isRunning = false;
  private muted = false;

  public start(): void {
    if (this.isRunning && this.ctx) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) {
      return;
    }

    const ctx = new AudioCtx();
    const masterGain = ctx.createGain();
    masterGain.gain.value = this.muted ? 0 : 0.36;
    masterGain.connect(ctx.destination);

    // Warm exhaust/muffler lowpass filter for rich thump & exhaust note
    const exhaustFilter = ctx.createBiquadFilter();
    exhaustFilter.type = 'lowpass';
    exhaustFilter.frequency.value = 340;
    exhaustFilter.Q.value = 1.8;
    exhaustFilter.connect(masterGain);

    const firingOsc = ctx.createOscillator();
    firingOsc.type = 'sawtooth';
    firingOsc.frequency.value = 55;
    const firingGain = ctx.createGain();
    firingGain.gain.value = 0.001;

    const harmonicOsc = ctx.createOscillator();
    harmonicOsc.type = 'triangle';
    harmonicOsc.frequency.value = 110;
    const harmonicGain = ctx.createGain();
    harmonicGain.gain.value = 0.001;

    // Starter motor electric gear whine (~420 Hz)
    const starterOsc = ctx.createOscillator();
    starterOsc.type = 'sawtooth';
    starterOsc.frequency.value = 420;
    const starterGain = ctx.createGain();
    starterGain.gain.value = 0.001;

    // Metallic knock / ping oscillator (700-1100 Hz under lugging)
    const knockOsc = ctx.createOscillator();
    knockOsc.type = 'square';
    knockOsc.frequency.value = 840;
    const knockGain = ctx.createGain();
    knockGain.gain.value = 0.001;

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
    noiseFilter.frequency.value = 480;
    noiseFilter.Q.value = 1.2;

    const noiseGain = ctx.createGain();
    noiseGain.gain.value = 0.001;

    firingOsc.connect(firingGain);
    firingGain.connect(exhaustFilter);

    harmonicOsc.connect(harmonicGain);
    harmonicGain.connect(exhaustFilter);

    starterOsc.connect(starterGain);
    starterGain.connect(masterGain);

    knockOsc.connect(knockGain);
    knockGain.connect(masterGain);

    noiseSource.connect(noiseFilter);
    noiseFilter.connect(noiseGain);
    noiseGain.connect(masterGain);

    firingOsc.start();
    harmonicOsc.start();
    starterOsc.start();
    knockOsc.start();
    noiseSource.start();

    if (ctx.state === 'suspended') {
      void ctx.resume();
    }

    this.ctx = ctx;
    this.masterGain = masterGain;
    this.exhaustFilter = exhaustFilter;
    this.firingOsc = firingOsc;
    this.firingGain = firingGain;
    this.harmonicOsc = harmonicOsc;
    this.harmonicGain = harmonicGain;
    this.starterOsc = starterOsc;
    this.starterGain = starterGain;
    this.knockOsc = knockOsc;
    this.knockGain = knockGain;
    this.noiseFilter = noiseFilter;
    this.noiseGain = noiseGain;
    this.isRunning = true;
  }

  public triggerStallClunk(): void {
    if (!this.isRunning || !this.ctx || !this.masterGain || this.muted) {
      return;
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    const now = this.ctx.currentTime;

    const thudOsc = this.ctx.createOscillator();
    thudOsc.type = 'sine';
    thudOsc.frequency.setValueAtTime(105, now);
    thudOsc.frequency.exponentialRampToValueAtTime(28, now + 0.22);

    const thudGain = this.ctx.createGain();
    thudGain.gain.setValueAtTime(0.45, now);
    thudGain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);

    const clackOsc = this.ctx.createOscillator();
    clackOsc.type = 'square';
    clackOsc.frequency.setValueAtTime(920, now + 0.04);
    clackOsc.frequency.exponentialRampToValueAtTime(240, now + 0.12);

    const clackGain = this.ctx.createGain();
    clackGain.gain.setValueAtTime(0.14, now + 0.04);
    clackGain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);

    thudOsc.connect(thudGain);
    thudGain.connect(this.masterGain);
    clackOsc.connect(clackGain);
    clackGain.connect(this.masterGain);

    thudOsc.start(now);
    thudOsc.stop(now + 0.25);
    clackOsc.start(now + 0.04);
    clackOsc.stop(now + 0.14);
  }

  public stop(): void {
    if (!this.isRunning) {
      return;
    }
    try {
      this.firingOsc?.stop();
      this.harmonicOsc?.stop();
      this.starterOsc?.stop();
      this.knockOsc?.stop();
      void this.ctx?.close();
    } catch {
      // Ignore already-stopped nodes
    }
    this.ctx = null;
    this.masterGain = null;
    this.exhaustFilter = null;
    this.firingOsc = null;
    this.firingGain = null;
    this.harmonicOsc = null;
    this.harmonicGain = null;
    this.starterOsc = null;
    this.starterGain = null;
    this.knockOsc = null;
    this.knockGain = null;
    this.noiseFilter = null;
    this.noiseGain = null;
    this.isRunning = false;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.36, this.ctx.currentTime, 0.02);
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public update(params: AudioUpdateParams): void {
    if (
      !this.isRunning ||
      !this.ctx ||
      !this.masterGain ||
      !this.exhaustFilter ||
      !this.firingOsc ||
      !this.firingGain ||
      !this.harmonicOsc ||
      !this.harmonicGain ||
      !this.starterOsc ||
      !this.starterGain ||
      !this.knockOsc ||
      !this.knockGain ||
      !this.noiseFilter ||
      !this.noiseGain
    ) {
      return;
    }

    if (this.ctx.state === 'suspended' && !this.muted) {
      void this.ctx.resume();
    }

    if (params.stallEventOccurred) {
      this.triggerStallClunk();
    }

    const now = this.ctx.currentTime;
    this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.36, now, 0.02);

    const runState: EngineRunState = params.runState ?? (params.rpm > 10 ? 'RUNNING' : 'OFF');
    const luggingRatio = Math.max(0, Math.min(1, (params.luggingIndexPct ?? 0) / 100));
    const shiftCutActive = params.shiftCutActive ?? false;
    const crankT = params.crankTimerSec ?? now;

    if (runState === 'CRANKING') {
      const compPulse = 0.5 + 0.5 * Math.sin(crankT * Math.PI * 2 * 3.5);
      const starterFreq = 390 + compPulse * 70;
      this.starterOsc.frequency.setTargetAtTime(starterFreq, now, 0.02);
      this.starterGain.gain.setTargetAtTime(0.14 + compPulse * 0.08, now, 0.02);

      this.exhaustFilter.frequency.setTargetAtTime(190 + compPulse * 140, now, 0.02);
      this.firingOsc.frequency.setTargetAtTime(28 + compPulse * 16, now, 0.02);
      this.firingGain.gain.setTargetAtTime(0.08 + compPulse * 0.12, now, 0.02);
      this.harmonicGain.gain.setTargetAtTime(0.001, now, 0.03);
      this.knockGain.gain.setTargetAtTime(0.001, now, 0.03);
      this.noiseFilter.frequency.setTargetAtTime(260 + compPulse * 350, now, 0.02);
      this.noiseGain.gain.setTargetAtTime(0.04 + compPulse * 0.06, now, 0.02);
      return;
    }

    this.starterGain.gain.setTargetAtTime(0.001, now, 0.025);

    if (runState === 'STALLED' || runState === 'OFF' || params.rpm <= 12) {
      this.firingGain.gain.setTargetAtTime(0.001, now, 0.04);
      this.harmonicGain.gain.setTargetAtTime(0.001, now, 0.04);
      this.knockGain.gain.setTargetAtTime(0.001, now, 0.04);
      this.noiseGain.gain.setTargetAtTime(0.001, now, 0.04);
      return;
    }

    const cyclesPerRev = params.strokeCycles === 2 ? 1 : 0.5;
    // Fundamental firing/exhaust pulse frequency
    const firingHz = Math.max(
      22,
      Math.min(
        460,
        (params.rpm / 60) * params.cylinderCount * cyclesPerRev * 0.65 + params.baseToneHz * 0.25,
      ),
    );

    const lugIrregularity =
      luggingRatio > 0.35
        ? 0.68 + 0.32 * Math.sin(now * Math.PI * 2 * (11 + luggingRatio * 8))
        : 1.0;
    const knockHz = 700 + luggingRatio * 400 + Math.sin(now * 63) * 85;
    const knockLevel =
      luggingRatio > 0.35 ? (luggingRatio - 0.35) * 1.5 * (0.06 + params.throttle * 0.14) : 0.001;

    const cutScale = shiftCutActive ? 0.22 : 1.0;

    const mufflerCutoff =
      220 + (params.rpm / 10000) * 1800 + params.throttle * 1200 + luggingRatio * 550;
    this.exhaustFilter.frequency.setTargetAtTime(mufflerCutoff, now, 0.025);

    this.firingOsc.frequency.setTargetAtTime(firingHz, now, 0.025);
    this.harmonicOsc.frequency.setTargetAtTime(firingHz * (1.98 + luggingRatio * 0.14), now, 0.025);
    this.knockOsc.frequency.setTargetAtTime(knockHz, now, 0.02);

    const baseGain = (0.16 + params.throttle * 0.22) * cutScale * lugIrregularity;
    this.firingGain.gain.setTargetAtTime(Math.max(0.002, baseGain), now, 0.025);
    this.harmonicGain.gain.setTargetAtTime(
      Math.max(0.002, baseGain * (0.55 + luggingRatio * 0.25)),
      now,
      0.025,
    );
    this.knockGain.gain.setTargetAtTime(Math.max(0.001, knockLevel * cutScale), now, 0.02);

    this.noiseFilter.frequency.setTargetAtTime(
      340 + (params.rpm / 10000) * 2400 + params.throttle * 1200 + luggingRatio * 750,
      now,
      0.03,
    );
    this.noiseGain.gain.setTargetAtTime(
      (0.035 + params.throttle * 0.09 + luggingRatio * 0.07) * (shiftCutActive ? 1.4 : 1.0),
      now,
      0.03,
    );
  }
}
