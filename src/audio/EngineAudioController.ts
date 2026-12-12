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
    if (this.isRunning) {
      if (this.ctx && this.ctx.state === 'suspended') {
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
    masterGain.gain.value = this.muted ? 0 : 0.17;
    masterGain.connect(ctx.destination);

    const firingOsc = ctx.createOscillator();
    firingOsc.type = 'sawtooth';
    firingOsc.frequency.value = 55;
    const firingGain = ctx.createGain();
    firingGain.gain.value = 0.0005;

    const harmonicOsc = ctx.createOscillator();
    harmonicOsc.type = 'triangle';
    harmonicOsc.frequency.value = 110;
    const harmonicGain = ctx.createGain();
    harmonicGain.gain.value = 0.0005;

    // Starter motor electric gear whine (~420 Hz)
    const starterOsc = ctx.createOscillator();
    starterOsc.type = 'triangle';
    starterOsc.frequency.value = 420;
    const starterGain = ctx.createGain();
    starterGain.gain.value = 0.0005;

    // Metallic knock / ping oscillator (700-1100 Hz under lugging)
    const knockOsc = ctx.createOscillator();
    knockOsc.type = 'square';
    knockOsc.frequency.value = 840;
    const knockGain = ctx.createGain();
    knockGain.gain.value = 0.0005;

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
    noiseFilter.Q.value = 1.5;

    const noiseGain = ctx.createGain();
    noiseGain.gain.value = 0.0005;

    firingOsc.connect(firingGain);
    firingGain.connect(masterGain);

    harmonicOsc.connect(harmonicGain);
    harmonicGain.connect(masterGain);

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

    this.ctx = ctx;
    this.masterGain = masterGain;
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
    const now = this.ctx.currentTime;

    // Damped low-frequency crankcase thud + metallic decompression clack
    const thudOsc = this.ctx.createOscillator();
    thudOsc.type = 'sine';
    thudOsc.frequency.setValueAtTime(92, now);
    thudOsc.frequency.exponentialRampToValueAtTime(28, now + 0.19);

    const thudGain = this.ctx.createGain();
    thudGain.gain.setValueAtTime(0.32, now);
    thudGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.21);

    const clackOsc = this.ctx.createOscillator();
    clackOsc.type = 'square';
    clackOsc.frequency.setValueAtTime(920, now + 0.04);
    clackOsc.frequency.exponentialRampToValueAtTime(240, now + 0.11);

    const clackGain = this.ctx.createGain();
    clackGain.gain.setValueAtTime(0.09, now + 0.04);
    clackGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.12);

    thudOsc.connect(thudGain);
    thudGain.connect(this.masterGain);
    clackOsc.connect(clackGain);
    clackGain.connect(this.masterGain);

    thudOsc.start(now);
    thudOsc.stop(now + 0.22);
    clackOsc.start(now + 0.04);
    clackOsc.stop(now + 0.13);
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
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.17, this.ctx.currentTime, 0.02);
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public update(params: AudioUpdateParams): void {
    if (
      !this.isRunning ||
      !this.ctx ||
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

    if (params.stallEventOccurred) {
      this.triggerStallClunk();
    }

    const now = this.ctx.currentTime;
    const runState: EngineRunState = params.runState ?? (params.rpm > 10 ? 'RUNNING' : 'OFF');
    const luggingRatio = Math.max(0, Math.min(1, (params.luggingIndexPct ?? 0) / 100));
    const shiftCutActive = params.shiftCutActive ?? false;
    const crankT = params.crankTimerSec ?? now;

    if (runState === 'CRANKING') {
      // 3.5 Hz compression stroke pulse modulating starter motor whine (~420 Hz)
      const compPulse = 0.5 + 0.5 * Math.sin(crankT * Math.PI * 2 * 3.5);
      const starterFreq = 390 + compPulse * 65;
      this.starterOsc.frequency.setTargetAtTime(starterFreq, now, 0.02);
      this.starterGain.gain.setTargetAtTime(0.055 + compPulse * 0.035, now, 0.02);

      // Low compression chug puffs
      this.firingOsc.frequency.setTargetAtTime(24 + compPulse * 14, now, 0.02);
      this.firingGain.gain.setTargetAtTime(0.03 + compPulse * 0.045, now, 0.02);
      this.harmonicGain.gain.setTargetAtTime(0.0005, now, 0.03);
      this.knockGain.gain.setTargetAtTime(0.0005, now, 0.03);
      this.noiseFilter.frequency.setTargetAtTime(220 + compPulse * 350, now, 0.02);
      this.noiseGain.gain.setTargetAtTime(0.015 + compPulse * 0.035, now, 0.02);
      return;
    }

    // Silence starter motor outside CRANKING
    this.starterGain.gain.setTargetAtTime(0.0005, now, 0.025);

    if (runState === 'STALLED' || runState === 'OFF' || params.rpm <= 12) {
      this.firingGain.gain.setTargetAtTime(0.0005, now, 0.045);
      this.harmonicGain.gain.setTargetAtTime(0.0005, now, 0.045);
      this.knockGain.gain.setTargetAtTime(0.0005, now, 0.045);
      this.noiseGain.gain.setTargetAtTime(0.0005, now, 0.045);
      return;
    }

    const cyclesPerRev = params.strokeCycles === 2 ? 1 : 0.5;
    const firingHz = Math.max(
      18,
      Math.min(
        520,
        (params.rpm / 60) * params.cylinderCount * cyclesPerRev * 0.5 + params.baseToneHz * 0.25,
      ),
    );

    // Amplitude irregularity + metallic 700-1100 Hz detonation knock under lugging
    const lugIrregularity =
      luggingRatio > 0.35
        ? 0.72 + 0.28 * Math.sin(now * Math.PI * 2 * (11 + luggingRatio * 8))
        : 1.0;
    const knockHz = 700 + luggingRatio * 400 + Math.sin(now * 63) * 85;
    const knockLevel =
      luggingRatio > 0.35 ? (luggingRatio - 0.35) * 1.4 * (0.03 + params.throttle * 0.08) : 0.0005;

    const cutScale = shiftCutActive ? 0.22 : 1.0;

    this.firingOsc.frequency.setTargetAtTime(firingHz, now, 0.025);
    this.harmonicOsc.frequency.setTargetAtTime(firingHz * (1.98 + luggingRatio * 0.14), now, 0.025);
    this.knockOsc.frequency.setTargetAtTime(knockHz, now, 0.02);

    const baseGain = (0.055 + params.throttle * 0.095) * cutScale * lugIrregularity;
    this.firingGain.gain.setTargetAtTime(Math.max(0.001, baseGain), now, 0.025);
    this.harmonicGain.gain.setTargetAtTime(
      Math.max(0.001, baseGain * (0.45 + luggingRatio * 0.25)),
      now,
      0.025,
    );
    this.knockGain.gain.setTargetAtTime(Math.max(0.0005, knockLevel * cutScale), now, 0.02);

    const filterCutoff =
      260 + (params.rpm / 10000) * 2400 + params.throttle * 1100 + luggingRatio * 750;
    this.noiseFilter.frequency.setTargetAtTime(filterCutoff, now, 0.03);
    this.noiseGain.gain.setTargetAtTime(
      (0.015 + params.throttle * 0.05 + luggingRatio * 0.045) * (shiftCutActive ? 1.4 : 1.0),
      now,
      0.03,
    );
  }
}
