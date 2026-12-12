import type { EngineSpec } from '../data/engines';

export class EngineAudioController {
  private ctx: AudioContext | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private analyser: AnalyserNode | null = null;
  private masterGain: GainNode | null = null;
  private isRunning = false;
  private isInitializing = false;
  private currentEngine: EngineSpec | null = null;

  public async start(engine: EngineSpec, initialCrankDeg: number): Promise<boolean> {
    if (this.isInitializing) return this.isRunning;
    this.currentEngine = engine;

    if (!this.ctx) {
      this.isInitializing = true;
      try {
        const AudioCtx = window.AudioContext;
        const ctx = new AudioCtx({ latencyHint: 'interactive' });
        await ctx.audioWorklet.addModule('/engine-synth-worklet.js');

        const worklet = new AudioWorkletNode(ctx, 'engine-synth-processor', {
          numberOfInputs: 0,
          numberOfOutputs: 1,
          outputChannelCount: [2],
        });

        const analyser = ctx.createAnalyser();
        analyser.fftSize = 1024;
        analyser.smoothingTimeConstant = 0.72;

        const masterGain = ctx.createGain();
        masterGain.gain.value = 0.85;

        worklet.connect(analyser);
        analyser.connect(masterGain);
        masterGain.connect(ctx.destination);

        this.ctx = ctx;
        this.workletNode = worklet;
        this.analyser = analyser;
        this.masterGain = masterGain;
      } catch (err) {
        console.error('Failed to initialize EngineAudioController:', err);
        this.isInitializing = false;
        return false;
      }
      this.isInitializing = false;
    }

    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }

    this.configureEngine(engine);
    this.syncCrankAngle(initialCrankDeg);
    this.setActive(true);
    this.isRunning = true;
    return true;
  }

  public stop(): void {
    this.setActive(false);
    this.isRunning = false;
    if (this.ctx && this.ctx.state === 'running') {
      void this.ctx.suspend();
    }
  }

  public configureEngine(engine: EngineSpec): void {
    this.currentEngine = engine;
    if (!this.workletNode) return;
    this.workletNode.port.postMessage({
      type: 'config',
      firingOffsetsDeg: [...engine.firingOffsetsDeg],
      compressionRatio: engine.compressionRatio,
      displacementCc: engine.displacementCc,
      acoustics: { ...engine.acoustics },
    });
  }

  public syncCrankAngle(crankDeg: number): void {
    if (!this.workletNode) return;
    this.workletNode.port.postMessage({
      type: 'syncAngle',
      crankDeg,
    });
  }

  public updateParams(rpm: number, throttle: number, active: boolean): void {
    if (!this.ctx || !this.workletNode) return;
    const now = this.ctx.currentTime;
    const params = this.workletNode.parameters;
    params.get('rpm')?.setValueAtTime(rpm, now);
    params.get('throttle')?.setValueAtTime(throttle, now);
    params.get('active')?.setValueAtTime(active && this.isRunning ? 1 : 0, now);
  }

  private setActive(active: boolean): void {
    if (!this.ctx || !this.workletNode) return;
    const now = this.ctx.currentTime;
    this.workletNode.parameters.get('active')?.setValueAtTime(active ? 1 : 0, now);
    if (this.masterGain) {
      this.masterGain.gain.setTargetAtTime(active ? 0.85 : 0.0, now, 0.02);
    }
  }

  public getAnalyser(): AnalyserNode | null {
    return this.analyser;
  }

  public getIsRunning(): boolean {
    return this.isRunning;
  }

  public getCurrentEngine(): EngineSpec | null {
    return this.currentEngine;
  }

  public dispose(): void {
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
      this.workletNode = null;
      this.analyser = null;
      this.masterGain = null;
      this.isRunning = false;
    }
  }
}
