import type { RevLimiterStyle } from '../data/engines';
import { getSharedRevLimiterState } from '../physics/drivetrain';
import type { EngineRunState, ShiftGrade } from '../physics/drivetrain';
import { EXHAUST_PROFILES, resolveExhaustAcoustics } from '../data/exhausts';
import type { ExhaustProfile } from '../data/exhausts';

export interface ExhaustPopEvent {
  intensity: number;
  isBlueFlame: boolean;
}

export interface EnvironmentalAcousticsState {
  slapbackMix: number; // 0..0.18 (Western Ghats cliff wall or passing bus/lorry)
  slapbackPan: number; // -1 (left wall/bus) .. +1 (right wall/bus)
  monsoonRainActive: boolean;
}

export interface AudioUpdateParams {
  rpm: number;
  throttle: number;
  cylinderCount: number;
  strokeCycles: 2 | 4;
  baseToneHz: number;
  speedMps?: number;
  dt?: number;
  runState?: EngineRunState;
  crankTimerSec?: number;
  luggingIndexPct?: number;
  shiftCutActive?: boolean;
  stallEventOccurred?: boolean;
  isOverrunDecel?: boolean;
  ecuCutActive?: boolean;
  revLimiterStyle?: RevLimiterStyle;
  lastShiftGrade?: ShiftGrade | null;
  exhaust?: ExhaustProfile;
  dbKillerInstalled?: boolean;
  onExhaustPop?: (event: ExhaustPopEvent) => void;
}

const SMOOTH_GAIN_RAMP_SEC = 0.002; // 2ms click-free gain ramp
const SLAPBACK_DELAY_SEC = 0.028; // 28ms acoustic slapback off cliff walls & bus panels
const SLAPBACK_BANDPASS_HZ = 1400; // 1.4 kHz reflection formant

let sharedEnvAcoustics: EnvironmentalAcousticsState = {
  slapbackMix: 0,
  slapbackPan: 0,
  monsoonRainActive: false,
};

export function setEnvironmentalAcousticsState(
  patch: Partial<EnvironmentalAcousticsState>,
): void {
  sharedEnvAcoustics = {
    slapbackMix:
      patch.slapbackMix !== undefined
        ? Math.max(0, Math.min(0.18, patch.slapbackMix))
        : sharedEnvAcoustics.slapbackMix,
    slapbackPan:
      patch.slapbackPan !== undefined
        ? Math.max(-1, Math.min(1, patch.slapbackPan))
        : sharedEnvAcoustics.slapbackPan,
    monsoonRainActive:
      patch.monsoonRainActive !== undefined
        ? patch.monsoonRainActive
        : sharedEnvAcoustics.monsoonRainActive,
  };
}

export function getEnvironmentalAcousticsState(): Readonly<EnvironmentalAcousticsState> {
  return sharedEnvAcoustics;
}

function createTanhCurve(drive: number, samples = 1024): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(new ArrayBuffer(samples * 4));
  const k = Math.max(1, drive * 8);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / (samples - 1) - 1;
    curve[i] = Math.tanh(k * x) / Math.tanh(k);
  }
  return curve;
}

function createPinkNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * durationSec);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const out = buffer.getChannelData(0);
  // Paul Kellet pink-noise approximation for natural rain patter
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;
  for (let i = 0; i < length; i++) {
    const white = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.969 * b2 + white * 0.153852;
    b3 = 0.8665 * b3 + white * 0.3104856;
    b4 = 0.55 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.016898;
    out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
    b6 = white * 0.115926;
  }
  return buffer;
}

function rampGainSmooth(
  gainParam: AudioParam,
  target: number,
  now: number,
  rampSec = SMOOTH_GAIN_RAMP_SEC,
): void {
  const safeCurrent = Math.max(0.0005, gainParam.value);
  const safeTarget = Math.max(0.0005, target);
  gainParam.cancelScheduledValues(now);
  gainParam.setValueAtTime(safeCurrent, now);
  gainParam.linearRampToValueAtTime(safeTarget, now + rampSec);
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

  // Aerodynamic wind-rush + subtle tire road hum
  private windFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;
  private tireHumOsc: OscillatorNode | null = null;
  private tireHumGain: GainNode | null = null;

  // Environmental layers: 28ms Ghat/Bus slapback reflection + Monsoon pink-noise rain patter
  private slapbackGain: GainNode | null = null;
  private slapbackPanner: StereoPannerNode | null = null;
  private rainFilter: BiquadFilterNode | null = null;
  private rainGain: GainNode | null = null;

  // Acoustic exhaust waveguide & material formant chain
  private exhaustBus: GainNode | null = null;
  private cleanDriveGain: GainNode | null = null;
  private satDriveGain: GainNode | null = null;
  private subBassFilter: BiquadFilterNode | null = null;
  private metallicRingFilter: BiquadFilterNode | null = null;
  private mufflerLowPass: BiquadFilterNode | null = null;
  private pipeDelay: DelayNode | null = null;
  private pipeFeedbackGain: GainNode | null = null;
  private pipeWetGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private popCooldownSec = 0;
  private prevEcuCutActive = false;
  private lastPerfectShiftSeq = 0;
  private prevShiftGrade: ShiftGrade | null = null;
  private limiterPhaseDeg = 0;
  private limiterCylinderStep = 0;
  private lastAirThumpTimeSec = 0;
  private lastEventPopTimeSec = 0;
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

    const exhaustBus = ctx.createGain();
    exhaustBus.gain.value = 1.0;

    const cleanDriveGain = ctx.createGain();
    cleanDriveGain.gain.value = 0.85;

    const satDriveGain = ctx.createGain();
    satDriveGain.gain.value = 0.15;

    const waveShaper = ctx.createWaveShaper();
    waveShaper.curve = createTanhCurve(0.85);
    waveShaper.oversample = '2x';

    const subBassFilter = ctx.createBiquadFilter();
    subBassFilter.type = 'peaking';
    subBassFilter.frequency.value = 150;
    subBassFilter.Q.value = 1.3;
    subBassFilter.gain.value = 0;

    const metallicRingFilter = ctx.createBiquadFilter();
    metallicRingFilter.type = 'peaking';
    metallicRingFilter.frequency.value = 1100;
    metallicRingFilter.Q.value = 6.2;
    metallicRingFilter.gain.value = 0.6;

    const mufflerLowPass = ctx.createBiquadFilter();
    mufflerLowPass.type = 'lowpass';
    mufflerLowPass.frequency.value = 680;
    mufflerLowPass.Q.value = 1.1;

    const pipeDelay = ctx.createDelay(0.08);
    pipeDelay.delayTime.value = (4 * 0.95) / 520;

    const pipeDamping = ctx.createBiquadFilter();
    pipeDamping.type = 'lowpass';
    pipeDamping.frequency.value = 2400;

    const pipeFeedbackGain = ctx.createGain();
    pipeFeedbackGain.gain.value = 0.25;

    const pipeWetGain = ctx.createGain();
    pipeWetGain.gain.value = 0.42;

    // 28ms stereo slapback reflection (1.4 kHz bandpass) for Ghat cliff walls & bus/lorry overtakes
    const slapbackDelay = ctx.createDelay(0.06);
    slapbackDelay.delayTime.value = SLAPBACK_DELAY_SEC;

    const slapbackFilter = ctx.createBiquadFilter();
    slapbackFilter.type = 'bandpass';
    slapbackFilter.frequency.value = SLAPBACK_BANDPASS_HZ;
    slapbackFilter.Q.value = 1.35;

    const slapbackGain = ctx.createGain();
    slapbackGain.gain.value = 0.0005;

    let slapbackPanner: StereoPannerNode | null = null;
    if (typeof ctx.createStereoPanner === 'function') {
      slapbackPanner = ctx.createStereoPanner();
      slapbackPanner.pan.value = 0;
    }

    exhaustBus.connect(cleanDriveGain);
    exhaustBus.connect(waveShaper);
    waveShaper.connect(satDriveGain);

    cleanDriveGain.connect(subBassFilter);
    satDriveGain.connect(subBassFilter);

    subBassFilter.connect(metallicRingFilter);
    metallicRingFilter.connect(mufflerLowPass);

    mufflerLowPass.connect(masterGain);
    mufflerLowPass.connect(pipeDelay);
    pipeDelay.connect(pipeDamping);
    pipeDamping.connect(pipeFeedbackGain);
    pipeFeedbackGain.connect(pipeDelay);
    pipeDamping.connect(pipeWetGain);
    pipeWetGain.connect(masterGain);

    // Wire exhaust slapback reflection branch
    mufflerLowPass.connect(slapbackDelay);
    slapbackDelay.connect(slapbackFilter);
    slapbackFilter.connect(slapbackGain);
    if (slapbackPanner) {
      slapbackGain.connect(slapbackPanner);
      slapbackPanner.connect(masterGain);
    } else {
      slapbackGain.connect(masterGain);
    }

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

    const starterOsc = ctx.createOscillator();
    starterOsc.type = 'sawtooth';
    starterOsc.frequency.value = 420;
    const starterGain = ctx.createGain();
    starterGain.gain.value = 0.001;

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

    // Aerodynamic wind-rush bandpass noise
    const windSource = ctx.createBufferSource();
    windSource.buffer = noiseBuffer;
    windSource.loop = true;

    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 320;
    windFilter.Q.value = 0.75;

    const windGain = ctx.createGain();
    windGain.gain.value = 0.0005;

    // Monsoon Downpour pink-noise rain patter (smoothly ducked behind exhaust)
    const pinkNoiseBuffer = createPinkNoiseBuffer(ctx, 2.0);
    const rainSource = ctx.createBufferSource();
    rainSource.buffer = pinkNoiseBuffer;
    rainSource.loop = true;

    const rainFilter = ctx.createBiquadFilter();
    rainFilter.type = 'bandpass';
    rainFilter.frequency.value = 1350;
    rainFilter.Q.value = 0.65;

    const rainGain = ctx.createGain();
    rainGain.gain.value = 0.0005;

    // Subtle tire road hum (85..210 Hz triangle)
    const tireHumOsc = ctx.createOscillator();
    tireHumOsc.type = 'triangle';
    tireHumOsc.frequency.value = 85;
    const tireHumFilter = ctx.createBiquadFilter();
    tireHumFilter.type = 'lowpass';
    tireHumFilter.frequency.value = 220;
    const tireHumGain = ctx.createGain();
    tireHumGain.gain.value = 0.0005;

    firingOsc.connect(firingGain);
    firingGain.connect(exhaustBus);

    harmonicOsc.connect(harmonicGain);
    harmonicGain.connect(exhaustBus);

    noiseSource.connect(noiseFilter);
    noiseFilter.connect(noiseGain);
    noiseGain.connect(exhaustBus);

    windSource.connect(windFilter);
    windFilter.connect(windGain);
    windGain.connect(masterGain);

    rainSource.connect(rainFilter);
    rainFilter.connect(rainGain);
    rainGain.connect(masterGain);

    tireHumOsc.connect(tireHumFilter);
    tireHumFilter.connect(tireHumGain);
    tireHumGain.connect(masterGain);

    starterOsc.connect(starterGain);
    starterGain.connect(masterGain);

    knockOsc.connect(knockGain);
    knockGain.connect(masterGain);

    firingOsc.start();
    harmonicOsc.start();
    starterOsc.start();
    knockOsc.start();
    noiseSource.start();
    windSource.start();
    rainSource.start();
    tireHumOsc.start();

    if (ctx.state === 'suspended') {
      void ctx.resume();
    }

    this.ctx = ctx;
    this.masterGain = masterGain;
    this.exhaustBus = exhaustBus;
    this.cleanDriveGain = cleanDriveGain;
    this.satDriveGain = satDriveGain;
    this.subBassFilter = subBassFilter;
    this.metallicRingFilter = metallicRingFilter;
    this.mufflerLowPass = mufflerLowPass;
    this.pipeDelay = pipeDelay;
    this.pipeFeedbackGain = pipeFeedbackGain;
    this.pipeWetGain = pipeWetGain;
    this.noiseBuffer = noiseBuffer;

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
    this.windFilter = windFilter;
    this.windGain = windGain;
    this.tireHumOsc = tireHumOsc;
    this.tireHumGain = tireHumGain;
    this.slapbackGain = slapbackGain;
    this.slapbackPanner = slapbackPanner;
    this.rainFilter = rainFilter;
    this.rainGain = rainGain;
    this.isRunning = true;
  }

  public triggerOverrunPop(intensity: number, metallicRingHz: number): void {
    if (!this.isRunning || !this.ctx || !this.exhaustBus || !this.noiseBuffer || this.muted) {
      return;
    }
    const now = this.ctx.currentTime;
    const safeIntensity = Math.max(0.25, Math.min(1.0, intensity));

    const burst = this.ctx.createBufferSource();
    burst.buffer = this.noiseBuffer;

    const crackleFilter = this.ctx.createBiquadFilter();
    crackleFilter.type = 'bandpass';
    crackleFilter.frequency.setValueAtTime(
      Math.max(450, Math.min(2400, metallicRingHz * (0.85 + Math.random() * 0.4))),
      now,
    );
    crackleFilter.Q.value = 1.6;

    const burstGain = this.ctx.createGain();
    burstGain.gain.setValueAtTime(0.0005, now);
    burstGain.gain.linearRampToValueAtTime(0.45 * safeIntensity, now + SMOOTH_GAIN_RAMP_SEC);
    burstGain.gain.exponentialRampToValueAtTime(0.001, now + 0.065 + safeIntensity * 0.045);

    const thumpOsc = this.ctx.createOscillator();
    thumpOsc.type = 'triangle';
    thumpOsc.frequency.setValueAtTime(145, now);
    thumpOsc.frequency.exponentialRampToValueAtTime(48, now + 0.075);

    const thumpGain = this.ctx.createGain();
    thumpGain.gain.setValueAtTime(0.0005, now);
    thumpGain.gain.linearRampToValueAtTime(0.28 * safeIntensity, now + SMOOTH_GAIN_RAMP_SEC);
    thumpGain.gain.exponentialRampToValueAtTime(0.001, now + 0.085);

    burst.connect(crackleFilter);
    crackleFilter.connect(burstGain);
    burstGain.connect(this.exhaustBus);

    thumpOsc.connect(thumpGain);
    thumpGain.connect(this.exhaustBus);

    burst.start(now, Math.random() * 0.8, 0.14);
    thumpOsc.start(now);
    thumpOsc.stop(now + 0.09);
  }

  private triggerCompressedAirThump(rpm: number, fastMode: boolean): void {
    if (!this.isRunning || !this.ctx || !this.exhaustBus || !this.noiseBuffer || this.muted) {
      return;
    }

    const now = this.ctx.currentTime;
    const minIntervalSec = fastMode ? 0.016 : 0.024;
    if (now - this.lastAirThumpTimeSec < minIntervalSec) {
      return;
    }
    this.lastAirThumpTimeSec = now;

    const airBurst = this.ctx.createBufferSource();
    airBurst.buffer = this.noiseBuffer;

    const airFilter = this.ctx.createBiquadFilter();
    airFilter.type = 'bandpass';
    airFilter.frequency.setValueAtTime(
      Math.max(480, Math.min(1300, 560 + (rpm / 11000) * 520)),
      now,
    );
    airFilter.Q.value = 1.8;

    const airGain = this.ctx.createGain();
    airGain.gain.setValueAtTime(0.0005, now);
    airGain.gain.linearRampToValueAtTime(fastMode ? 0.082 : 0.07, now + SMOOTH_GAIN_RAMP_SEC);
    airGain.gain.exponentialRampToValueAtTime(0.0008, now + (fastMode ? 0.019 : 0.026));

    const thumpOsc = this.ctx.createOscillator();
    thumpOsc.type = 'sine';
    thumpOsc.frequency.setValueAtTime(fastMode ? 102 : 84, now);
    thumpOsc.frequency.exponentialRampToValueAtTime(42, now + 0.022);

    const thumpGain = this.ctx.createGain();
    thumpGain.gain.setValueAtTime(0.0005, now);
    thumpGain.gain.linearRampToValueAtTime(fastMode ? 0.065 : 0.075, now + SMOOTH_GAIN_RAMP_SEC);
    thumpGain.gain.exponentialRampToValueAtTime(0.0005, now + 0.024);

    airBurst.connect(airFilter);
    airFilter.connect(airGain);
    airGain.connect(this.exhaustBus);

    thumpOsc.connect(thumpGain);
    thumpGain.connect(this.exhaustBus);

    airBurst.start(now, Math.random() * 0.7, 0.04);
    thumpOsc.start(now);
    thumpOsc.stop(now + 0.028);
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
      this.tireHumOsc?.stop();
      void this.ctx?.close();
    } catch {
      // Ignore already-stopped nodes
    }
    this.ctx = null;
    this.masterGain = null;
    this.exhaustBus = null;
    this.cleanDriveGain = null;
    this.satDriveGain = null;
    this.subBassFilter = null;
    this.metallicRingFilter = null;
    this.mufflerLowPass = null;
    this.pipeDelay = null;
    this.pipeFeedbackGain = null;
    this.pipeWetGain = null;
    this.noiseBuffer = null;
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
    this.windFilter = null;
    this.windGain = null;
    this.tireHumOsc = null;
    this.tireHumGain = null;
    this.slapbackGain = null;
    this.slapbackPanner = null;
    this.rainFilter = null;
    this.rainGain = null;
    this.prevEcuCutActive = false;
    this.lastPerfectShiftSeq = 0;
    this.prevShiftGrade = null;
    this.limiterPhaseDeg = 0;
    this.limiterCylinderStep = 0;
    this.lastAirThumpTimeSec = 0;
    this.lastEventPopTimeSec = 0;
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
      !this.cleanDriveGain ||
      !this.satDriveGain ||
      !this.subBassFilter ||
      !this.metallicRingFilter ||
      !this.mufflerLowPass ||
      !this.pipeDelay ||
      !this.pipeFeedbackGain ||
      !this.pipeWetGain ||
      !this.firingOsc ||
      !this.firingGain ||
      !this.harmonicOsc ||
      !this.harmonicGain ||
      !this.starterOsc ||
      !this.starterGain ||
      !this.knockOsc ||
      !this.knockGain ||
      !this.noiseFilter ||
      !this.noiseGain ||
      !this.windFilter ||
      !this.windGain ||
      !this.tireHumOsc ||
      !this.tireHumGain ||
      !this.slapbackGain ||
      !this.rainFilter ||
      !this.rainGain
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
    const dt = Math.max(0.004, Math.min(0.05, params.dt ?? 0.016));
    const exhaust = params.exhaust ?? EXHAUST_PROFILES[0];
    const dbKillerInstalled = params.dbKillerInstalled ?? true;
    const acoustics = resolveExhaustAcoustics(exhaust, dbKillerInstalled);

    // Aerodynamic wind-rush noise (v_mps^2) + subtle tire road hum
    const speedMps = Math.abs(params.speedMps ?? 0);
    const windRatio = Math.min(1, (speedMps * speedMps) / (44 * 44));
    this.windFilter.frequency.setTargetAtTime(260 + windRatio * 1550, now, 0.05);
    this.windGain.gain.setTargetAtTime(0.0005 + windRatio * 0.125, now, 0.05);

    const tireRatio = Math.min(1, speedMps / 38);
    this.tireHumOsc.frequency.setTargetAtTime(68 + tireRatio * 135, now, 0.05);
    this.tireHumGain.gain.setTargetAtTime(
      speedMps > 1.5 ? 0.003 + tireRatio * 0.022 : 0.0005,
      now,
      0.05,
    );

    // Environmental Acoustic Immersion:
    // 1) Ghat Wall & Bus/Lorry-Pass 28ms 1.4kHz Stereo Slapback (up to 18% exhaust reflection)
    const env = sharedEnvAcoustics;
    this.slapbackGain.gain.setTargetAtTime(Math.max(0.0005, env.slapbackMix), now, 0.035);
    if (this.slapbackPanner) {
      this.slapbackPanner.pan.setTargetAtTime(env.slapbackPan, now, 0.04);
    }

    // 2) Monsoon Downpour soft pink-noise rain patter shifting pitch subtly with helmet wind speed
    if (env.monsoonRainActive) {
      const windPitchRatio = Math.min(1, speedMps / 42);
      const duckFactor = 1 - Math.min(0.35, params.throttle * 0.35);
      this.rainFilter.frequency.setTargetAtTime(1150 + windPitchRatio * 1450, now, 0.08);
      this.rainGain.gain.setTargetAtTime((0.055 + windPitchRatio * 0.03) * duckFactor, now, 0.08);
    } else {
      this.rainGain.gain.setTargetAtTime(0.0005, now, 0.08);
    }

    const loudnessGainBoost = Math.pow(10, acoustics.loudnessOffsetDb / 36);
    const targetMaster = this.muted ? 0 : Math.min(0.56, 0.34 * loudnessGainBoost);
    this.masterGain.gain.setTargetAtTime(targetMaster, now, 0.025);

    this.pipeDelay.delayTime.setTargetAtTime(acoustics.delaySec, now, 0.035);
    this.pipeFeedbackGain.gain.setTargetAtTime(acoustics.feedbackGain, now, 0.035);
    this.pipeWetGain.gain.setTargetAtTime(exhaust.catInstalled ? 0.28 : 0.48, now, 0.035);

    const driveWet = Math.max(0.08, Math.min(0.92, acoustics.distortionDrive));
    this.satDriveGain.gain.setTargetAtTime(driveWet, now, 0.03);
    this.cleanDriveGain.gain.setTargetAtTime(1 - driveWet * 0.55, now, 0.03);

    this.subBassFilter.frequency.setTargetAtTime(acoustics.subBassHz, now, 0.03);
    this.subBassFilter.gain.setTargetAtTime(acoustics.subBassBoostDb, now, 0.03);

    this.metallicRingFilter.frequency.setTargetAtTime(acoustics.metallicRingHz, now, 0.03);
    this.metallicRingFilter.gain.setTargetAtTime(acoustics.metallicRingGain * 13.5, now, 0.03);

    const runState: EngineRunState = params.runState ?? (params.rpm > 10 ? 'RUNNING' : 'OFF');
    const luggingRatio = Math.max(0, Math.min(1, (params.luggingIndexPct ?? 0) / 100));
    const shiftCutActive = params.shiftCutActive ?? false;
    const crankT = params.crankTimerSec ?? now;

    if (runState === 'CRANKING') {
      this.prevEcuCutActive = false;
      const compPulse = 0.5 + 0.5 * Math.sin(crankT * Math.PI * 2 * 3.5);
      this.starterOsc.frequency.setTargetAtTime(390 + compPulse * 70, now, 0.02);
      this.starterGain.gain.setTargetAtTime(0.14 + compPulse * 0.08, now, 0.02);

      this.mufflerLowPass.frequency.setTargetAtTime(220 + compPulse * 140, now, 0.02);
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
      this.prevEcuCutActive = false;
      this.firingGain.gain.setTargetAtTime(0.001, now, 0.04);
      this.harmonicGain.gain.setTargetAtTime(0.001, now, 0.04);
      this.knockGain.gain.setTargetAtTime(0.001, now, 0.04);
      this.noiseGain.gain.setTargetAtTime(0.001, now, 0.04);
      return;
    }

    const sharedState = getSharedRevLimiterState();
    const ecuCutActive = params.ecuCutActive ?? sharedState.ecuCutActive;
    const revLimiterStyle: RevLimiterStyle = params.revLimiterStyle ?? sharedState.style;
    const currentShiftGrade: ShiftGrade | null =
      params.lastShiftGrade !== undefined ? params.lastShiftGrade : sharedState.lastShiftGrade;

    const ecuCutUnlatched = this.prevEcuCutActive && !ecuCutActive;
    this.prevEcuCutActive = ecuCutActive;

    const perfectShiftTriggered =
      sharedState.perfectShiftSeq > this.lastPerfectShiftSeq ||
      (currentShiftGrade === 'PERFECT' && this.prevShiftGrade !== 'PERFECT');
    this.lastPerfectShiftSeq = sharedState.perfectShiftSeq;
    this.prevShiftGrade = currentShiftGrade;

    const cyclesPerRev = params.strokeCycles === 2 ? 1 : 0.5;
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

    const dynamicCutoff = Math.min(
      9000,
      acoustics.lowPassHz * (0.48 + (params.rpm / 10500) * 0.45 + params.throttle * 0.42),
    );
    this.mufflerLowPass.frequency.setTargetAtTime(dynamicCutoff, now, 0.028);

    this.firingOsc.frequency.setTargetAtTime(firingHz, now, 0.025);
    this.harmonicOsc.frequency.setTargetAtTime(firingHz * (1.98 + luggingRatio * 0.14), now, 0.025);
    this.knockOsc.frequency.setTargetAtTime(knockHz, now, 0.02);

    const decelBurbleScale = params.isOverrunDecel ? 0.88 : 1.0;
    const baseGain =
      (0.15 + params.throttle * 0.22) * cutScale * lugIrregularity * decelBurbleScale;
    const harmonicBaseGain = baseGain * (0.55 + luggingRatio * 0.25);
    const normalNoiseGain =
      (0.035 + params.throttle * 0.09 + luggingRatio * 0.07) * (shiftCutActive ? 1.4 : 1.0);

    // Track firing events for rev-limiter cylinder-skip cadence
    const cycleSpanDeg = params.strokeCycles === 2 ? 360 : 720;
    const firingIntervalDeg = cycleSpanDeg / Math.max(1, params.cylinderCount);
    this.limiterPhaseDeg += (params.rpm / 60) * 360 * dt;
    let firingEventTriggered = false;
    while (this.limiterPhaseDeg >= firingIntervalDeg) {
      this.limiterPhaseDeg -= firingIntervalDeg;
      this.limiterCylinderStep = (this.limiterCylinderStep + 1) % 64;
      firingEventTriggered = true;
    }

    if (ecuCutActive) {
      if (revLimiterStyle === 'single' || revLimiterStyle === 'single-fast') {
        rampGainSmooth(this.firingGain.gain, 0.0008, now, SMOOTH_GAIN_RAMP_SEC);
        rampGainSmooth(this.harmonicGain.gain, 0.0008, now, SMOOTH_GAIN_RAMP_SEC);
        rampGainSmooth(this.noiseGain.gain, 0.02, now, SMOOTH_GAIN_RAMP_SEC);
        this.knockGain.gain.setTargetAtTime(0.0008, now, 0.01);
        this.noiseFilter.frequency.setTargetAtTime(
          revLimiterStyle === 'single-fast' ? 1120 : 840,
          now,
          0.015,
        );

        if (firingEventTriggered) {
          this.triggerCompressedAirThump(params.rpm, revLimiterStyle === 'single-fast');
        }
      } else {
        let isCutCylinder = false;
        if (revLimiterStyle === 'twin-alt') {
          const cylIdx = this.limiterCylinderStep % 2;
          const skippedCyl = Math.floor(this.limiterCylinderStep / 2) % 2;
          isCutCylinder = cylIdx === skippedCyl;
        } else {
          const cylIdx = this.limiterCylinderStep % 4;
          const cutSlotA = Math.floor(this.limiterCylinderStep / 4) % 4;
          const cutSlotB = (cutSlotA + 2) % 4;
          isCutCylinder = cylIdx === cutSlotA || cylIdx === cutSlotB;
        }

        if (isCutCylinder) {
          rampGainSmooth(this.firingGain.gain, 0.001, now, SMOOTH_GAIN_RAMP_SEC);
          rampGainSmooth(this.harmonicGain.gain, 0.001, now, SMOOTH_GAIN_RAMP_SEC);
          rampGainSmooth(this.noiseGain.gain, 0.026, now, SMOOTH_GAIN_RAMP_SEC);
          if (firingEventTriggered) {
            this.triggerCompressedAirThump(params.rpm, true);
          }
        } else {
          rampGainSmooth(
            this.firingGain.gain,
            Math.max(0.002, baseGain * 0.92),
            now,
            SMOOTH_GAIN_RAMP_SEC,
          );
          rampGainSmooth(
            this.harmonicGain.gain,
            Math.max(0.002, harmonicBaseGain * 0.92),
            now,
            SMOOTH_GAIN_RAMP_SEC,
          );
          rampGainSmooth(
            this.noiseGain.gain,
            0.035 + params.throttle * 0.085,
            now,
            SMOOTH_GAIN_RAMP_SEC,
          );
        }

        this.knockGain.gain.setTargetAtTime(Math.max(0.001, knockLevel * 0.35), now, 0.015);
        this.noiseFilter.frequency.setTargetAtTime(
          420 + (params.rpm / 10000) * 2400 + params.throttle * 1100,
          now,
          0.02,
        );
      }
    } else {
      if (ecuCutUnlatched || shiftCutActive) {
        rampGainSmooth(
          this.firingGain.gain,
          Math.max(0.002, baseGain),
          now,
          SMOOTH_GAIN_RAMP_SEC,
        );
        rampGainSmooth(
          this.harmonicGain.gain,
          Math.max(0.002, harmonicBaseGain),
          now,
          SMOOTH_GAIN_RAMP_SEC,
        );
        rampGainSmooth(this.noiseGain.gain, normalNoiseGain, now, SMOOTH_GAIN_RAMP_SEC);
      } else {
        this.firingGain.gain.setTargetAtTime(Math.max(0.002, baseGain), now, 0.025);
        this.harmonicGain.gain.setTargetAtTime(Math.max(0.002, harmonicBaseGain), now, 0.025);
        this.noiseGain.gain.setTargetAtTime(normalNoiseGain, now, 0.03);
      }

      this.knockGain.gain.setTargetAtTime(Math.max(0.001, knockLevel * cutScale), now, 0.02);
      this.noiseFilter.frequency.setTargetAtTime(
        340 + (params.rpm / 10000) * 2400 + params.throttle * 1200 + luggingRatio * 750,
        now,
        0.03,
      );
    }

    // Free-flow exhaust pop on ECU limiter unlatch or PERFECT high-RPM upshift
    if (
      !exhaust.catInstalled &&
      (ecuCutUnlatched || perfectShiftTriggered) &&
      now - this.lastEventPopTimeSec >= 0.045
    ) {
      this.lastEventPopTimeSec = now;
      const popIntensity = perfectShiftTriggered
        ? Math.min(1.0, 0.8 + (params.rpm / 12000) * 0.2)
        : Math.min(1.0, 0.72 + (params.rpm / 12000) * 0.28);
      this.triggerOverrunPop(popIntensity, acoustics.metallicRingHz);
      const isBlueFlame = exhaust.id === 'sc-project-crt' || acoustics.baffleRemoved;
      params.onExhaustPop?.({
        intensity: popIntensity,
        isBlueFlame,
      });
    }

    this.popCooldownSec = Math.max(0, this.popCooldownSec - dt);
    if (params.isOverrunDecel && params.rpm > 3400 && this.popCooldownSec <= 0) {
      const rpmIntensity = Math.max(0.25, Math.min(1.0, (params.rpm - 3200) / 5500));
      const popRatePerSec = acoustics.popProbability * (4.2 + rpmIntensity * 6.5);
      if (Math.random() < popRatePerSec * dt) {
        const popIntensity = Math.min(1.0, 0.45 + rpmIntensity * 0.55);
        this.triggerOverrunPop(popIntensity, acoustics.metallicRingHz);
        this.popCooldownSec = 0.075 + Math.random() * 0.14;
        const isBlueFlame =
          !exhaust.catInstalled && (exhaust.id === 'sc-project-crt' || acoustics.baffleRemoved);
        params.onExhaustPop?.({
          intensity: popIntensity,
          isBlueFlame,
        });
      }
    }
  }
}
