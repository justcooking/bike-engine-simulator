/**
 * Sample-Accurate Procedural Motorcycle Exhaust & Intake AudioWorkletProcessor
 * 100% real-time physical synthesis — zero audio samples.
 */
class EngineSynthProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'rpm', defaultValue: 1200, minValue: 0, maxValue: 16000, automationRate: 'k-rate' },
      { name: 'throttle', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'active', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
    ];
  }

  constructor() {
    super();
    this.crankDeg = 0;
    this.firingOffsets = [0];
    this.compressionRatio = 9.5;
    this.displacementCc = 348.4;

    // Acoustic profile
    this.waveguideDelayMs = 5.4;
    this.waveguideFeedback = 0.62;
    this.lowpassHz = 270;
    this.resonanceHz = 115;
    this.resonanceQ = 2.6;
    this.saturationDrive = 1.8;
    this.intakeGain = 0.14;
    this.valvetrainGain = 0.08;
    this.overrunCrackle = 0.05;

    // Delay line buffer (max 50ms at 192kHz -> 9600 samples)
    this.delayBuffer = new Float32Array(9600);
    this.delayWriteIdx = 0;

    // Active blowdown pulse envelopes per cylinder (up to 4)
    this.pulseEnv = new Float32Array(4);
    this.pulsePhase = new Float32Array(4);
    this.overrunEnv = 0;
    this.overrunPopTimer = 0;

    // Simple PRNG state
    this.rngState = 123456789;

    // Filter states
    this.lpZ1 = 0;
    this.lpZ2 = 0;
    this.bpX1 = 0;
    this.bpX2 = 0;
    this.bpY1 = 0;
    this.bpY2 = 0;
    this.intakeLp = 0;
    this.valveEnv = 0;
    this.dcPrevX = 0;
    this.dcPrevY = 0;

    this.port.onmessage = (event) => {
      const msg = event.data;
      if (msg && msg.type === 'config') {
        this.firingOffsets = Array.isArray(msg.firingOffsetsDeg) ? msg.firingOffsetsDeg : [0];
        this.compressionRatio = msg.compressionRatio ?? 9.5;
        this.displacementCc = msg.displacementCc ?? 348.4;
        if (msg.acoustics) {
          this.waveguideDelayMs = msg.acoustics.waveguideDelayMs ?? 4.0;
          this.waveguideFeedback = msg.acoustics.waveguideFeedback ?? 0.55;
          this.lowpassHz = msg.acoustics.lowpassHz ?? 400;
          this.resonanceHz = msg.acoustics.resonanceHz ?? 160;
          this.resonanceQ = msg.acoustics.resonanceQ ?? 2.2;
          this.saturationDrive = msg.acoustics.saturationDrive ?? 2.0;
          this.intakeGain = msg.acoustics.intakeGain ?? 0.18;
          this.valvetrainGain = msg.acoustics.valvetrainGain ?? 0.1;
          this.overrunCrackle = msg.acoustics.overrunCrackle ?? 0.1;
        }
      } else if (msg && msg.type === 'syncAngle') {
        this.crankDeg = ((msg.crankDeg % 720) + 720) % 720;
      }
    };
  }

  nextNoise() {
    this.rngState = (this.rngState * 1664525 + 1013904223) >>> 0;
    return (this.rngState / 2147483648) - 1;
  }

  process(_inputs, outputs, parameters) {
    const output = outputs[0];
    if (!output || output.length === 0) return true;
    const outL = output[0];
    const outR = output[1] || outL;

    const rpm = parameters.rpm[0];
    const throttle = parameters.throttle[0];
    const active = parameters.active[0];

    if (active < 0.5 || rpm < 50) {
      outL.fill(0);
      if (outR !== outL) outR.fill(0);
      return true;
    }

    const sr = sampleRate;
    // Degrees per sample: (rpm / 60) * 360 / sr
    const degPerSample = (rpm * 6.0) / sr;
    const numCyl = Math.min(4, this.firingOffsets.length);

    // Exhaust Valve Opening ~135° ATDC Power stroke
    const evoDeg = 135;

    // Precompute waveguide delay in samples
    const delaySamples = Math.max(4, Math.min(4000, (this.waveguideDelayMs / 1000) * sr));
    const delayInt = Math.floor(delaySamples);
    const delayFrac = delaySamples - delayInt;
    const bufLen = this.delayBuffer.length;

    // Low-pass filter coefficient (2-pole cascaded)
    const lpAlpha = Math.min(0.95, (2 * Math.PI * this.lowpassHz) / (sr + 2 * Math.PI * this.lowpassHz));

    // Resonant bandpass coefficients (biquad)
    const w0 = (2 * Math.PI * Math.min(sr * 0.4, this.resonanceHz)) / sr;
    const alphaBp = Math.sin(w0) / (2 * Math.max(0.5, this.resonanceQ));
    const cosW0 = Math.cos(w0);
    const a0Inv = 1 / (1 + alphaBp);
    const b0 = alphaBp * a0Inv;
    const b2 = -alphaBp * a0Inv;
    const a1 = -2 * cosW0 * a0Inv;
    const a2 = (1 - alphaBp) * a0Inv;

    const compScale = 0.65 + (this.compressionRatio - 8.5) * 0.085;
    const dispScale = Math.min(1.35, Math.max(0.75, Math.pow(this.displacementCc / 350, 0.25)));
    const pulseDecay = Math.exp(-1 / (sr * (0.012 + (this.waveguideDelayMs * 0.0022))));
    const valveDecay = Math.exp(-1 / (sr * 0.0022));
    const overrunDecay = Math.exp(-1 / (sr * 0.018));

    for (let i = 0; i < outL.length; i++) {
      const prevCrank = this.crankDeg;
      let nextCrank = prevCrank + degPerSample;
      const wrapped = nextCrank >= 720;
      if (wrapped) nextCrank -= 720;
      this.crankDeg = nextCrank;

      let blowdownSum = 0;

      for (let c = 0; c < numCyl; c++) {
        const evoAngle = (this.firingOffsets[c] + evoDeg) % 720;
        const prevRel = ((prevCrank - evoAngle) + 720) % 720;
        const nextRel = ((nextCrank - evoAngle) + 720) % 720;

        // Detect crossing EVO (prevRel was near 720, nextRel wrapped past 0)
        if (prevRel > 600 && nextRel < 120) {
          const loadFactor = 0.32 + 0.68 * throttle;
          this.pulseEnv[c] = loadFactor * compScale * dispScale;
          this.pulsePhase[c] = 0;
          this.valveEnv = Math.min(1.0, this.valveEnv + 0.65);
        }

        if (this.pulseEnv[c] > 0.0005) {
          this.pulsePhase[c] += (180 + rpm * 0.018) / sr;
          // Asymmetric pressure impulse: sharp positive blowdown + negative rarefaction
          const p = this.pulsePhase[c];
          const wave = p < 1.0 ? Math.sin(p * Math.PI * 1.4) : Math.sin(p * Math.PI) * 0.35;
          blowdownSum += this.pulseEnv[c] * wave;
          this.pulseEnv[c] *= pulseDecay;
        }
      }

      // Off-throttle deceleration overrun pops above 6,000 RPM
      if (throttle < 0.08 && rpm > 6000 && this.overrunCrackle > 0.05) {
        this.overrunPopTimer -= 1 / sr;
        if (this.overrunPopTimer <= 0) {
          const prob = this.overrunCrackle * ((rpm - 6000) / 5000);
          if ((this.nextNoise() + 1) * 0.5 < prob * 0.25) {
            this.overrunEnv = 0.55 + 0.45 * ((this.nextNoise() + 1) * 0.5);
          }
          this.overrunPopTimer = 0.025 + ((this.nextNoise() + 1) * 0.5) * 0.065;
        }
      }

      let overrunSample = 0;
      if (this.overrunEnv > 0.001) {
        overrunSample = this.overrunEnv * this.nextNoise() * 1.4;
        this.overrunEnv *= overrunDecay;
      }

      // Waveguide resonator (interpolated delay line + feedback + saturation)
      const readIdxA = (this.delayWriteIdx - delayInt + bufLen) % bufLen;
      const readIdxB = (readIdxA - 1 + bufLen) % bufLen;
      const delayed = this.delayBuffer[readIdxA] * (1 - delayFrac) + this.delayBuffer[readIdxB] * delayFrac;

      const waveguideInput = blowdownSum + overrunSample * 0.75 + delayed * this.waveguideFeedback;
      const saturated = Math.tanh(waveguideInput * this.saturationDrive * 0.65);

      this.delayBuffer[this.delayWriteIdx] = saturated;
      this.delayWriteIdx = (this.delayWriteIdx + 1) % bufLen;

      // 2-pole low-pass muffler damping
      this.lpZ1 += lpAlpha * (saturated - this.lpZ1);
      this.lpZ2 += lpAlpha * (this.lpZ1 - this.lpZ2);

      // Resonant muffler chamber bandpass
      const bpOut =
        b0 * saturated +
        b2 * this.bpX2 -
        a1 * this.bpY1 -
        a2 * this.bpY2;
      this.bpX2 = this.bpX1;
      this.bpX1 = saturated;
      this.bpY2 = this.bpY1;
      this.bpY1 = bpOut;

      const exhaustOut = this.lpZ2 * 0.78 + bpOut * 0.45;

      // Intake air-box induction noise (proportional to throttle + RPM)
      const white = this.nextNoise();
      this.intakeLp += 0.12 * (white - this.intakeLp);
      const intakeOut = this.intakeLp * this.intakeGain * (0.15 + 0.85 * throttle) * Math.min(1.2, rpm / 6000);

      // Mechanical valvetrain tick harmonics
      const valveOut = white * this.valveEnv * this.valvetrainGain * Math.min(1.0, rpm / 4500);
      this.valveEnv *= valveDecay;

      // Combine and soft-clip master output
      const rawMix = (exhaustOut * 0.85 + intakeOut + valveOut) * 0.55;

      // DC blocker
      const dcBlocked = rawMix - this.dcPrevX + 0.995 * this.dcPrevY;
      this.dcPrevX = rawMix;
      this.dcPrevY = dcBlocked;

      const finalSample = Math.tanh(dcBlocked * 1.15) * 0.75;
      outL[i] = finalSample;
      if (outR !== outL) outR[i] = finalSample;
    }

    return true;
  }
}

registerProcessor('engine-synth-processor', EngineSynthProcessor);
