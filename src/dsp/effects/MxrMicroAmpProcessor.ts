import { BiquadFilter } from '../filters/BiquadFilter';
import { NOMINAL_0VU_INTERNAL } from '../preamps/TascamPreamp';
import type { StereoSamplePair } from './ProcessorRegistry';

/**
 * MXR MICRO AMP (M133, 1978)
 * ============================================================================
 * Faithful schematic reconstruction of the single-stage non-inverting BIFET
 * op-amp clean booster powered from a 9V DC rail biased to V_ref = 4.5V:
 *
 *   Input -> [C1 0.1 µF] -> [R1=22 MΩ || R2=10 MΩ bias to 4.5V] -> [R3=1 kΩ]
 *     -> (+) Non-Inverting Input of U1 [TL061 / LF351 BIFET Op-Amp @ 9V DC]
 *     -> Feedback Network: R4 = 56 kΩ || C2 = 47 pF (f_c ≈ 60.5 kHz)
 *     -> Shunt Gain Leg to Ground: R5 (500 kΩ C-taper Gain pot) + R6 (2.7 kΩ) + C3 (4.7 µF)
 *     -> Output: [R9 = 470 Ω] -> [C5 = 15 µF] -> [R10 = 10 kΩ] -> Output
 *
 * Circuit Analysis & Calibrated Behavior:
 *  - Input Impedance: R1 || R2 = 22 MΩ || 10 MΩ ≈ 6.88 MΩ (zero pickup loading,
 *    preserving full high-frequency clarity and transient definition).
 *  - Input & Output Coupling Poles:
 *      C1 = 0.1 µF into 6.88 MΩ -> f_c ≈ 0.23 Hz
 *      C5 = 15 µF into 10 kΩ    -> f_c ≈ 1.06 Hz
 *  - Gain Transfer Function:
 *      H(s) = 1 + [ R4 / (1 + s * R4 * C2) ] * [ s * C3 / (1 + s * R_s * C3) ]
 *      where R_s = R_pot(gain) + R6 (2.7 kΩ .. 502.7 kΩ).
 *    - At Gain = 0.00 (CCW): R_s = 502.7 kΩ -> A_v = 1 + 56k / 502.7k ≈ 1.111× (+0.92 dB).
 *    - At Gain = 1.00 (CW):  R_s = 2.7 kΩ   -> A_v = 1 + 56k / 2.7k  ≈ 21.74× (+26.74 dB).
 *    - Reverse-log (C500k) taper spreads gain smoothly across the dial (~+8.7 dB at noon).
 *    - Gain-dependent LF shelf pole f_p = 1 / (2π * R_s * C3) ranges from 0.07 Hz (min)
 *      to 12.54 Hz (max gain), keeping 20 Hz–20 kHz remarkably flat and open.
 *  - 9V TL061 BIFET Headroom & Saturation:
 *    Strong negative feedback keeps THD ultra-low across normal clean boost levels,
 *    with smooth C^5 op-amp rail saturation (subtle positive/negative rail asymmetry)
 *    only when pushed past the 9V battery swing.
 */

export const MXR_MICRO_AMP_SCHEMATIC_SPECS = {
  supplyVolts: 9.0,
  opAmpRef: 'TL061 (BIFET) / LF351',
  r1PulldownOhms: 22_000_000,
  r2BiasOhms: 10_000_000,
  r3SeriesOhms: 1_000,
  r4FeedbackOhms: 56_000,
  r5GainPotOhms: 500_000,
  r6MinGainOhms: 2_700,
  r7DividerTopOhms: 100_000,
  r8DividerBottomOhms: 100_000,
  r9OutputOhms: 470,
  r10OutputPulldownOhms: 10_000,
  c1InFarads: 0.1e-6,
  c2CompFarads: 47e-12,
  c3GainFarads: 4.7e-6,
  c4VrefFarads: 1.0e-6,
  c5OutFarads: 15e-6,
  nominalInputImpedanceOhms: 6_875_000,
  nominalOutputImpedanceOhms: 540,
  minStageGainLinear: 1 + 56_000 / (500_000 + 2_700), // ~1.1114x (+0.92 dB)
  maxStageGainLinear: 1 + 56_000 / 2_700, // ~21.7407x (+26.74 dB)
} as const;

export interface MxrMicroAmpParams {
  gain: number; // 0 .. 1 (C500k reverse-log taper)
}

export const DEFAULT_MXR_MICRO_AMP_PARAMS: Readonly<MxrMicroAmpParams & { mix: number }> = {
  gain: 0.42,
  mix: 1.0,
};

interface Butterworth6State {
  z1_0: number;
  z2_0: number;
  z1_1: number;
  z2_1: number;
  z1_2: number;
  z2_2: number;
}

interface Butterworth6Coeffs {
  b0: [number, number, number];
  b1: [number, number, number];
  b2: [number, number, number];
  a1: [number, number, number];
  a2: [number, number, number];
}

function createButterworth6State(): Butterworth6State {
  return { z1_0: 0, z2_0: 0, z1_1: 0, z2_1: 0, z1_2: 0, z2_2: 0 };
}

function designButterworth6Lpf(cutoffHz: number, osRate: number): Butterworth6Coeffs {
  const qs: [number, number, number] = [0.5176380902050415, Math.SQRT1_2, 1.9318516525781366];
  const w0 = (2 * Math.PI * cutoffHz) / osRate;
  const cosW0 = Math.cos(w0);
  const sinW0 = Math.sin(w0);

  const b0: [number, number, number] = [0, 0, 0];
  const b1: [number, number, number] = [0, 0, 0];
  const b2: [number, number, number] = [0, 0, 0];
  const a1: [number, number, number] = [0, 0, 0];
  const a2: [number, number, number] = [0, 0, 0];

  for (let i = 0; i < 3; i++) {
    const alpha = sinW0 / (2 * qs[i]);
    const invA0 = 1 / (1 + alpha);
    b0[i] = (1 - cosW0) * 0.5 * invA0;
    b1[i] = (1 - cosW0) * invA0;
    b2[i] = b0[i];
    a1[i] = -2 * cosW0 * invA0;
    a2[i] = (1 - alpha) * invA0;
  }

  return { b0, b1, b2, a1, a2 };
}

function processButterworth6Sample(x: number, s: Butterworth6State, c: Butterworth6Coeffs): number {
  const y0 = c.b0[0] * x + s.z1_0;
  s.z1_0 = c.b1[0] * x - c.a1[0] * y0 + s.z2_0;
  s.z2_0 = c.b2[0] * x - c.a2[0] * y0;

  const y1 = c.b0[1] * y0 + s.z1_1;
  s.z1_1 = c.b1[1] * y0 - c.a1[1] * y1 + s.z2_1;
  s.z2_1 = c.b2[1] * y0 - c.a2[1] * y1;

  const y2 = c.b0[2] * y1 + s.z1_2;
  s.z1_2 = c.b1[2] * y1 - c.a1[2] * y2 + s.z2_2;
  s.z2_2 = c.b2[2] * y1 - c.a2[2] * y2;

  return y2;
}

interface MicroAmpChannelState {
  readonly inputCouplingHpf: BiquadFilter;
  readonly outputCouplingHpf: BiquadFilter;
  c3TptState: number;
  c2LpState: number;
  readonly upFilter: Butterworth6State;
  readonly dsFilter: Butterworth6State;
  dcPrevIn: number;
  dcPrevOut: number;
}

function createChannelState(sampleRate: number): MicroAmpChannelState {
  return {
    inputCouplingHpf: new BiquadFilter(sampleRate),
    outputCouplingHpf: new BiquadFilter(sampleRate),
    c3TptState: 0,
    c2LpState: 0,
    upFilter: createButterworth6State(),
    dsFilter: createButterworth6State(),
    dcPrevIn: 0,
    dcPrevOut: 0,
  };
}

export class MxrMicroAmpDsp {
  public readonly sampleRate: number;
  private readonly chL: MicroAmpChannelState;
  private readonly chR: MicroAmpChannelState;

  private readonly osLpfCoeffs: Butterworth6Coeffs;
  private readonly c2TptGain: number;
  private readonly dcCoeff: number;
  private readonly opAmpRailCeiling: number;
  private readonly paramSmoothAlpha: number;

  private targetGainPot = 0.42;
  private smoothedGainPot = 0.42;

  constructor(sampleRate: number) {
    this.sampleRate = Math.max(8000, sampleRate);
    this.chL = createChannelState(this.sampleRate);
    this.chR = createChannelState(this.sampleRate);

    // 4x oversampled 6th-order Butterworth upsampling & anti-imaging LPF
    const osRate = this.sampleRate * 4;
    const lpCutoff = Math.min(22000, this.sampleRate * 0.455);
    this.osLpfCoeffs = designButterworth6Lpf(lpCutoff, osRate);

    // R4 (56k) || C2 (47 pF) compensation pole (~60.47 kHz) evaluated in 4x oversampled domain
    const fComp = 1 / (2 * Math.PI * MXR_MICRO_AMP_SCHEMATIC_SPECS.r4FeedbackOhms * MXR_MICRO_AMP_SCHEMATIC_SPECS.c2CompFarads);
    const gC2 = Math.tan((Math.PI * Math.min(fComp, osRate * 0.45)) / osRate);
    this.c2TptGain = gC2 / (1 + gC2);

    // Sub-audio DC servo after asymmetric rail clipping
    this.dcCoeff = Math.exp((-2 * Math.PI * 3.0) / this.sampleRate);
    // 9V TL061 rail swing (~+/- 3.4V peak -> generous ~+23.2 dB headroom above NOMINAL_0VU_INTERNAL = 0.1)
    this.opAmpRailCeiling = NOMINAL_0VU_INTERNAL * 14.5;
    this.paramSmoothAlpha = 1.0 - Math.exp(-1.0 / (0.012 * this.sampleRate));

    this.initFilters();
    this.configure(DEFAULT_MXR_MICRO_AMP_PARAMS, true);
  }

  private initFilters(): void {
    const nyq = this.sampleRate * 0.45;
    // C1 = 0.1 uF into 6.875 MOhm (f_c ~ 0.23 Hz) & C5 = 15 uF into 10 kOhm (f_c ~ 1.06 Hz)
    const fInHpf = Math.min(nyq, 1.5);
    const fOutHpf = Math.min(nyq, 2.0);

    const apply = (ch: MicroAmpChannelState) => {
      ch.inputCouplingHpf.setParameters('highpass', fInHpf, 0.707, 0, true);
      ch.outputCouplingHpf.setParameters('highpass', fOutHpf, 0.707, 0, true);
    };
    apply(this.chL);
    apply(this.chR);
  }

  /**
   * Reverse-log (C-taper) 500 kOhm potentiometer law in series with R6 = 2.7 kOhm.
   */
  private computeShuntResistanceOhms(dial: number): number {
    const k = 5.5;
    const denom = Math.exp(k) - 1;
    const potFrac = (Math.exp(k * (1 - dial)) - 1) / denom;
    return MXR_MICRO_AMP_SCHEMATIC_SPECS.r6MinGainOhms + MXR_MICRO_AMP_SCHEMATIC_SPECS.r5GainPotOhms * potFrac;
  }

  public configure(params: Partial<MxrMicroAmpParams>, immediate = false): void {
    const gain = Number.isFinite(params.gain)
      ? Math.max(0, Math.min(1, params.gain!))
      : DEFAULT_MXR_MICRO_AMP_PARAMS.gain;

    this.targetGainPot = gain;
    if (immediate) {
      this.smoothedGainPot = gain;
    }
  }

  public reset(): void {
    const resetState6 = (s: Butterworth6State) => {
      s.z1_0 = 0;
      s.z2_0 = 0;
      s.z1_1 = 0;
      s.z2_1 = 0;
      s.z1_2 = 0;
      s.z2_2 = 0;
    };
    const resetCh = (ch: MicroAmpChannelState) => {
      ch.inputCouplingHpf.resetState();
      ch.outputCouplingHpf.resetState();
      ch.c3TptState = 0;
      ch.c2LpState = 0;
      resetState6(ch.upFilter);
      resetState6(ch.dsFilter);
      ch.dcPrevIn = 0;
      ch.dcPrevOut = 0;
    };
    resetCh(this.chL);
    resetCh(this.chR);
    this.smoothedGainPot = this.targetGainPot;
  }

  /**
   * TL061 BIFET 9V op-amp rail saturation curve:
   * - C^5 continuous at 0 (zero crossover distortion, ultra-clean < 0.05% THD in normal range)
   * - Smooth 6th-order soft-saturation at the 9V battery rails with slight real BIFET rail asymmetry
   */
  private evalTl061OpAmpRail(normX: number): number {
    if (normX >= 0) {
      const u2 = normX * normX;
      return normX / Math.pow(1 + u2 * u2 * u2, 1 / 6);
    }
    const scaled = -normX / 1.07;
    const u2 = scaled * scaled;
    return normX / Math.pow(1 + u2 * u2 * u2, 1 / 6);
  }

  private processChannel(
    ch: MicroAmpChannelState,
    sampleIn: number,
    shuntOhms: number,
    c3TptGain: number
  ): number {
    // 1. High-Z input coupling (6.88 MOhm || C1 0.1 uF)
    const inputCoupled = ch.inputCouplingHpf.processSample(sampleIn);

    // 2. Non-inverting op-amp feedback network with C3 = 4.7 uF gain shelf
    const v3 = (inputCoupled - ch.c3TptState) * c3TptGain;
    const yLp3 = v3 + ch.c3TptState;
    ch.c3TptState = yLp3 + v3;
    const yHp3 = inputCoupled - yLp3;

    const feedbackBoostTerm = (MXR_MICRO_AMP_SCHEMATIC_SPECS.r4FeedbackOhms / shuntOhms) * yHp3;
    const linearAmpTarget = inputCoupled + feedbackBoostTerm;

    // 3. Zero-stuffed 4x oversampled R4 || C2 feedback pole + TL061 9V rail limiting
    const targetNorm = linearAmpTarget / this.opAmpRailCeiling;
    let c2State = ch.c2LpState;
    let y = 0;

    for (let k = 0; k < 4; k++) {
      const upSample = processButterworth6Sample(k === 0 ? targetNorm * 4 : 0, ch.upFilter, this.osLpfCoeffs);
      const v2 = (upSample - c2State) * this.c2TptGain;
      const filtered = v2 + c2State;
      c2State = filtered + v2;

      const shaped = this.evalTl061OpAmpRail(filtered);
      y = processButterworth6Sample(shaped, ch.dsFilter, this.osLpfCoeffs);
    }

    ch.c2LpState = c2State;

    const opAmpOut = y * this.opAmpRailCeiling;

    // 4. DC blocking & C5 (15 uF) / R10 (10 kOhm) output stage
    const dcBlocked = opAmpOut - ch.dcPrevIn + this.dcCoeff * ch.dcPrevOut;
    ch.dcPrevIn = opAmpOut;
    ch.dcPrevOut = dcBlocked;

    const out = ch.outputCouplingHpf.processSample(dcBlocked);
    return Number.isFinite(out) ? out : sampleIn;
  }

  private getCurrentNetworkCoeffs(): { shuntOhms: number; c3TptGain: number } {
    const shuntOhms = this.computeShuntResistanceOhms(this.smoothedGainPot);
    const fPole = 1 / (2 * Math.PI * shuntOhms * MXR_MICRO_AMP_SCHEMATIC_SPECS.c3GainFarads);
    const g = Math.tan((Math.PI * Math.min(fPole, this.sampleRate * 0.45)) / this.sampleRate);
    return {
      shuntOhms,
      c3TptGain: g / (1 + g),
    };
  }

  public process(inL: number, inR: number, wetOut: StereoSamplePair): void {
    this.smoothedGainPot += this.paramSmoothAlpha * (this.targetGainPot - this.smoothedGainPot);
    const { shuntOhms, c3TptGain } = this.getCurrentNetworkCoeffs();
    wetOut.left = this.processChannel(this.chL, inL, shuntOhms, c3TptGain);
    wetOut.right = this.processChannel(this.chR, inR, shuntOhms, c3TptGain);
  }

  public processMono(sample: number): number {
    this.smoothedGainPot += this.paramSmoothAlpha * (this.targetGainPot - this.smoothedGainPot);
    const { shuntOhms, c3TptGain } = this.getCurrentNetworkCoeffs();
    return this.processChannel(this.chL, sample, shuntOhms, c3TptGain);
  }
}
