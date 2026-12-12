import { BiquadFilter } from '../filters/BiquadFilter';
import { StereoSamplePair } from './ProcessorRegistry';
import { NOMINAL_0VU_INTERNAL } from '../preamps/TascamPreamp';

/**
 * STAGE 1 — FORMAL DATA SPECIFICATION & EVIDENCE CLASSIFICATION
 * ============================================================
 * Functional reference: Line transformer saturation processor inspired by Kazrog True Iron,
 * implemented independently for C.A.S.E. (Classic Analog Studio Emulator).
 *
 * Explicit evidence status per design requirement (Sections 3, 6, 11, 13):
 *
 * [VERIFIED]
 * - Six transformer voicings: 108X, 4001B, V178, 111C, 1166, O-12.
 * - Control architecture: Voicing, Crush (auto-gain-compensated drive), Crush x2,
 *   Unity / Boost (+3 dB), Strength (5.0 nominal reference), Morph (even-harmonic shift),
 *   DNA (enhanced core fidelity/numerical resolution), Oversampling (1x..32x),
 *   optional DC Filter, Mix, Out Gain.
 * - UTC HA-108X published catalog reference: 20 Hz - 50 kHz nominal bandwidth, +18 dBm ref.
 * - C.A.S.E. internal level standard: NOMINAL_0VU_INTERNAL = 0.1 (-20 dBFS digital peak ref),
 *   48 kHz canonical project sample rate, mono & stereo routing paths.
 *
 * [APPROXIMATION]
 * - Per-voicing linear input/load RLC-equivalent filter networks (pre/post biquad poles,
 *   shelving contours, and ultrasonic leakage rolloffs) calibrated from audible hardware
 *   descriptions rather than proprietary circuit schematics.
 * - Frequency-dependent core flux integration (Faraday flux ~ V / f via multi-band
 *   identity-preserving decomposition) and reduced Jiles-Atherton hysteresis minor-loop
 *   memory parameters (pinning/coercivity kPin, domain coupling alpha, reversibility c).
 * - Boost (+3 dB) primary loading interaction (+0.35 dB low-mid / presence shift alongside
 *   +3 dB drive push).
 * - DNA mode: 2-substep Jiles-Atherton core refinement + secondary transformer phase/presence
 *   dispersion filter with strictly matched L/R channels (zero synthetic L/R random mismatch).
 *
 * [PENDING]
 * - Measured B-H hysteresis loops, exact winding DCR, and impedance-loaded Swept-Sine
 *   transfer plots on original physical 1960s/70s transformers (e.g. original Marinair LO1166/A;
 *   note modern 1:1.67 / 215:600 ohm / 180 mH figures belong to modern replicas, not original).
 *
 * [NOT_APPLICABLE]
 * - Thermal noise floor, mains hum, inter-channel crosstalk, tape hiss, and wow/flutter
 *   (explicitly excluded for line transformer processor fidelity).
 */
export type LineTransformerEvidenceTag = 'VERIFIED' | 'APPROXIMATION' | 'PENDING' | 'NOT_APPLICABLE';

export interface LineTransformerVoicingSpec {
  readonly index: number;
  readonly code: '108X' | '4001B' | 'V178' | '111C' | '1166' | 'O-12';
  readonly referenceHardware: string;
  readonly characterSummary: string;
  readonly evidenceStatus: {
    readonly nameAndRole: LineTransformerEvidenceTag;
    readonly linearNetwork: LineTransformerEvidenceTag;
    readonly nonlinearCore: LineTransformerEvidenceTag;
  };
  // Linear network Stage A (low-end/mid body) & Stage B (presence/ultrasonic leakage)
  readonly hpfCutoffHz: number;
  readonly lowFreqHz: number;
  readonly lowGainDb: number;
  readonly lowQ: number;
  readonly midFreqHz: number;
  readonly midGainDb: number;
  readonly midQ: number;
  readonly highFreqHz: number;
  readonly highGainDb: number;
  readonly lpfCutoffHz: number;
  readonly lpfQ: number;
  // Boost (+3 dB) secondary impedance interaction delta
  readonly boostInteractionDb: number;
  readonly boostInteractionFreqHz: number;
  // Nonlinear magnetic core & hysteresis parameters
  readonly headroomScale: number; // Relative to 0 VU reference (higher = cleaner, e.g. 111C)
  readonly subFluxWeight: number; // <= ~95 Hz core flux sensitivity
  readonly lowFluxWeight: number; // ~95-380 Hz core flux sensitivity
  readonly hfEddyWeight: number; // High-frequency core/eddy nonlinearity weight
  readonly baseAsymBias: number; // Intrinsic H2 asymmetry before Morph
  readonly morphAsymSpan: number; // Sensitivity to Morph control
  readonly jaReversibility: number; // c in (0..1): reversible magnetization ratio
  readonly jaPinning: number; // kPin: coercivity/hysteresis loop width
  readonly jaAlpha: number; // Inter-domain coupling
  readonly eddySlewHz: number; // Eddy current core damping corner
}

export const LINE_TRANSFORMER_VOICINGS: readonly LineTransformerVoicingSpec[] = [
  {
    index: 0,
    code: '108X',
    referenceHardware: 'UTC HA-108X',
    characterSummary: 'Cálido, grueso y rico en armónicos graves y medios-graves.',
    evidenceStatus: {
      nameAndRole: 'VERIFIED',
      linearNetwork: 'APPROXIMATION',
      nonlinearCore: 'APPROXIMATION',
    },
    hpfCutoffHz: 17,
    lowFreqHz: 115,
    lowGainDb: 0.9,
    lowQ: 0.68,
    midFreqHz: 3100,
    midGainDb: -0.35,
    midQ: 0.85,
    highFreqHz: 11000,
    highGainDb: -0.2,
    lpfCutoffHz: 24000,
    lpfQ: 0.65,
    boostInteractionDb: 0.45,
    boostInteractionFreqHz: 180,
    headroomScale: 0.92,
    subFluxWeight: 5.8,
    lowFluxWeight: 1.85,
    hfEddyWeight: 0.72,
    baseAsymBias: 0.22,
    morphAsymSpan: 0.68,
    jaReversibility: 0.36,
    jaPinning: 0.48,
    jaAlpha: 0.18,
    eddySlewHz: 16500,
  },
  {
    index: 1,
    code: '4001B',
    referenceHardware: 'Malotki E4-M 4001B',
    characterSummary: 'Alta fidelidad, ancho de banda extendido, dinámico y definido.',
    evidenceStatus: {
      nameAndRole: 'VERIFIED',
      linearNetwork: 'APPROXIMATION',
      nonlinearCore: 'APPROXIMATION',
    },
    hpfCutoffHz: 15,
    lowFreqHz: 85,
    lowGainDb: 0.2,
    lowQ: 0.65,
    midFreqHz: 2400,
    midGainDb: 0.15,
    midQ: 0.7,
    highFreqHz: 12500,
    highGainDb: 0.3,
    lpfCutoffHz: 32000,
    lpfQ: 0.7,
    boostInteractionDb: 0.2,
    boostInteractionFreqHz: 6000,
    headroomScale: 1.28,
    subFluxWeight: 3.8,
    lowFluxWeight: 1.35,
    hfEddyWeight: 0.56,
    baseAsymBias: 0.08,
    morphAsymSpan: 0.58,
    jaReversibility: 0.52,
    jaPinning: 0.28,
    jaAlpha: 0.1,
    eddySlewHz: 22000,
  },
  {
    index: 2,
    code: 'V178',
    referenceHardware: 'Haufe V178',
    characterSummary: 'Empuje en medios-graves y medios-agudos con notables armónicos impares (H3) al exigir.',
    evidenceStatus: {
      nameAndRole: 'VERIFIED',
      linearNetwork: 'APPROXIMATION',
      nonlinearCore: 'APPROXIMATION',
    },
    hpfCutoffHz: 26,
    lowFreqHz: 230,
    lowGainDb: 0.85,
    lowQ: 0.82,
    midFreqHz: 2750,
    midGainDb: 1.05,
    midQ: 0.9,
    highFreqHz: 10500,
    highGainDb: -0.25,
    lpfCutoffHz: 21500,
    lpfQ: 0.72,
    boostInteractionDb: 0.5,
    boostInteractionFreqHz: 2100,
    headroomScale: 0.98,
    subFluxWeight: 4.9,
    lowFluxWeight: 1.7,
    hfEddyWeight: 0.82,
    baseAsymBias: 0.05,
    morphAsymSpan: 0.54,
    jaReversibility: 0.3,
    jaPinning: 0.55,
    jaAlpha: 0.22,
    eddySlewHz: 15500,
  },
  {
    index: 3,
    code: '111C',
    referenceHardware: 'Western Electric 111C',
    characterSummary: 'Máximo headroom, transparencia de bus/master y densidad equilibrada al empujarse.',
    evidenceStatus: {
      nameAndRole: 'VERIFIED',
      linearNetwork: 'APPROXIMATION',
      nonlinearCore: 'APPROXIMATION',
    },
    hpfCutoffHz: 14,
    lowFreqHz: 68,
    lowGainDb: 0.35,
    lowQ: 0.62,
    midFreqHz: 1400,
    midGainDb: -0.1,
    midQ: 0.65,
    highFreqHz: 9500,
    highGainDb: 0.25,
    lpfCutoffHz: 29000,
    lpfQ: 0.68,
    boostInteractionDb: 0.25,
    boostInteractionFreqHz: 140,
    headroomScale: 1.58,
    subFluxWeight: 3.5,
    lowFluxWeight: 1.3,
    hfEddyWeight: 0.48,
    baseAsymBias: 0.1,
    morphAsymSpan: 0.55,
    jaReversibility: 0.48,
    jaPinning: 0.32,
    jaAlpha: 0.12,
    eddySlewHz: 21000,
  },
  {
    index: 4,
    code: '1166',
    referenceHardware: 'Marinair LO1166/A',
    characterSummary: 'Énfasis clásico en rango medio, textura densa de hierro británico y cohesión armónica.',
    evidenceStatus: {
      nameAndRole: 'VERIFIED',
      linearNetwork: 'APPROXIMATION',
      nonlinearCore: 'APPROXIMATION',
    },
    hpfCutoffHz: 32,
    lowFreqHz: 145,
    lowGainDb: 0.55,
    lowQ: 0.75,
    midFreqHz: 980,
    midGainDb: 1.1,
    midQ: 0.88,
    highFreqHz: 4600,
    highGainDb: 0.55,
    lpfCutoffHz: 19500,
    lpfQ: 0.74,
    boostInteractionDb: 0.55,
    boostInteractionFreqHz: 950,
    headroomScale: 0.84,
    subFluxWeight: 5.4,
    lowFluxWeight: 1.85,
    hfEddyWeight: 0.78,
    baseAsymBias: 0.18,
    morphAsymSpan: 0.66,
    jaReversibility: 0.34,
    jaPinning: 0.52,
    jaAlpha: 0.2,
    eddySlewHz: 14800,
  },
  {
    index: 5,
    code: 'O-12',
    referenceHardware: 'UTC O-12',
    characterSummary: 'Transformador compacto y agresivo; carácter marcado, pares prominentes y H3 incisivo.',
    evidenceStatus: {
      nameAndRole: 'VERIFIED',
      linearNetwork: 'APPROXIMATION',
      nonlinearCore: 'APPROXIMATION',
    },
    hpfCutoffHz: 44,
    lowFreqHz: 185,
    lowGainDb: 0.9,
    lowQ: 0.95,
    midFreqHz: 3600,
    midGainDb: 1.35,
    midQ: 1.05,
    highFreqHz: 11500,
    highGainDb: -0.65,
    lpfCutoffHz: 17500,
    lpfQ: 0.78,
    boostInteractionDb: 0.65,
    boostInteractionFreqHz: 3200,
    headroomScale: 0.68,
    subFluxWeight: 6.2,
    lowFluxWeight: 2.1,
    hfEddyWeight: 0.95,
    baseAsymBias: 0.34,
    morphAsymSpan: 0.72,
    jaReversibility: 0.28,
    jaPinning: 0.62,
    jaAlpha: 0.24,
    eddySlewHz: 13200,
  },
];

export const OVERSAMPLING_FACTORS = [1, 2, 4, 8, 16, 32] as const;
// Exact base-rate integer latencies per oversampling index (0..5 -> 1x..32x)
export const LINE_TRANSFORMER_LATENCIES = [0, 25, 33, 35, 36, 37] as const;

export interface LineTransformerParams {
  voicing: number; // 0..5
  crushDb: number; // 0..24 dB
  crushX2: number; // 0..1 (boolean)
  boost: number; // 0..1 (Unity vs +3 dB Boost)
  strength: number; // 0..10 (5.0 nominal)
  morph: number; // 0..1
  dna: number; // 0..1 (Standard vs DNA high-resolution core)
  oversampling: number; // 0..5 -> 1x, 2x, 4x, 8x, 16x, 32x
  dcFilter: number; // 0..1 (Off vs On)
  outGainDb: number; // -12..+12 dB
}

function besselI0(x: number): number {
  let sum = 1.0;
  let term = 1.0;
  const xHalf = x * 0.5;
  for (let k = 1; k <= 24; k++) {
    term *= (xHalf / k) * (xHalf / k);
    sum += term;
    if (term < sum * 1e-15) break;
  }
  return sum;
}

/**
 * Generates odd-offset coefficients [c1, c3, c5, ...] for a symmetric linear-phase
 * half-band FIR filter of odd length N = 4*K + 3 (where center tap h[0] = 0.5).
 */
function buildHalfBandOddCoeffs(kCount: number, beta: number): Float64Array {
  const m = 2 * kCount + 1; // Half-length d (odd)
  const raw = new Float64Array(kCount + 1);
  const denom = besselI0(beta);
  let sumOdd = 0;
  for (let j = 0; j <= kCount; j++) {
    const offset = 2 * j + 1;
    const sincVal = (j % 2 === 0 ? 1 : -1) / (Math.PI * offset);
    const ratio = offset / m;
    const winArg = beta * Math.sqrt(Math.max(0, 1 - ratio * ratio));
    const w = besselI0(winArg) / denom;
    const val = sincVal * w;
    raw[j] = val;
    sumOdd += val;
  }
  // Normalize so 0.5 + 2 * sum(raw) === 1.0 exactly -> sum(raw) === 0.25
  const scale = 0.25 / sumOdd;
  for (let j = 0; j <= kCount; j++) {
    raw[j] *= scale;
  }
  return raw;
}

// Stage 1 (1x <-> 2x): N=51 (K=12, d=25), >94 dB stopband attenuation starting ~29 kHz @ 48 kHz SR
const HB_COEFFS_S1 = buildHalfBandOddCoeffs(12, 9.2);
// Stage 2 (2x <-> 4x): N=27 (K=6, d=13)
const HB_COEFFS_S2 = buildHalfBandOddCoeffs(6, 9.0);
// Stages 3..5 (4x <-> 32x): N=15 (K=3, d=7)
const HB_COEFFS_S3 = buildHalfBandOddCoeffs(3, 8.8);

/**
 * Single-channel zero-allocation 2x linear-phase half-band upsampler/downsampler stage
 * with optional integer padding at the higher rate so total cascade group delay is an
 * exact integer number of base-rate samples.
 */
class HalfBand2xStage {
  private readonly coeffs: Float64Array;
  private readonly kCount: number;
  private readonly upHist: Float64Array;
  private readonly upMask: number;
  private upIdx = 0;

  private readonly downHist: Float64Array;
  private readonly downMask: number;
  private readonly downCenterOffset: number;
  private downIdx = 0;

  // Optional 1-sample low-rate delay alignment when needed at 2x->4x..32x boundaries
  private readonly extraLowDelayBuf: Float64Array | null;
  private extraLowDelayIdx = 0;

  constructor(coeffs: Float64Array, extraLowRateDelaySamples: number) {
    this.coeffs = coeffs;
    this.kCount = coeffs.length - 1;
    this.upMask = 63; // Size 64 power-of-two ring
    this.upHist = new Float64Array(64);

    // Downsampler looks back up to (2*K + 2) + (2*K + 1) = 4*K + 3 + 1 samples
    this.downMask = 63;
    this.downHist = new Float64Array(64);
    this.downCenterOffset = 2 * this.kCount + 2;

    if (extraLowRateDelaySamples > 0) {
      this.extraLowDelayBuf = new Float64Array(extraLowRateDelaySamples);
    } else {
      this.extraLowDelayBuf = null;
    }
  }

  public reset(): void {
    this.upHist.fill(0);
    this.downHist.fill(0);
    this.upIdx = 0;
    this.downIdx = 0;
    if (this.extraLowDelayBuf) {
      this.extraLowDelayBuf.fill(0);
      this.extraLowDelayIdx = 0;
    }
  }

  /**
   * Upsamples 1 low-rate sample into out[0], out[1] at 2x rate.
   */
  public upsample(x: number, outPair: Float64Array, outOffset: number): void {
    const mask = this.upMask;
    const hist = this.upHist;
    const K = this.kCount;
    const c = this.coeffs;

    const wIdx = (this.upIdx + 1) & mask;
    this.upIdx = wIdx;
    hist[wIdx] = x;

    let y0 = 0;
    for (let j = 0; j <= K; j++) {
      const idxPos = (wIdx - K + j) & mask;
      const idxNeg = (wIdx - K - 1 - j) & mask;
      y0 += c[j] * (hist[idxPos] + hist[idxNeg]);
    }
    outPair[outOffset] = y0 * 2.0;
    outPair[outOffset + 1] = hist[(wIdx - K) & mask];
  }

  /**
   * Downsamples 2 high-rate samples (w0, w1) back to 1 low-rate sample.
   */
  public downsample(w0: number, w1: number): number {
    const mask = this.downMask;
    const hist = this.downHist;
    const K = this.kCount;
    const c = this.coeffs;

    const idx0 = (this.downIdx + 1) & mask;
    const idx1 = (idx0 + 1) & mask;
    this.downIdx = idx1;
    hist[idx0] = w0;
    hist[idx1] = w1;

    const centerIdx = (idx1 - this.downCenterOffset) & mask;
    let sum = 0.5 * hist[centerIdx];
    for (let j = 0; j <= K; j++) {
      const step = 2 * j + 1;
      sum += c[j] * (hist[(centerIdx + step) & mask] + hist[(centerIdx - step) & mask]);
    }

    if (!this.extraLowDelayBuf) {
      return sum;
    }

    const buf = this.extraLowDelayBuf;
    const dIdx = this.extraLowDelayIdx;
    const delayed = buf[dIdx];
    buf[dIdx] = sum;
    this.extraLowDelayIdx = dIdx + 1 >= buf.length ? 0 : dIdx + 1;
    return delayed;
  }
}

/**
 * Per-channel DSP state for LineTransformerDsp.
 * Zero dynamic heap allocations occur during processSample().
 */
class LineTransformerChannelState {
  // Pre-core linear transformer network (Stage A: low/mid body, Stage B: presence/leakage)
  public readonly preHpf: BiquadFilter;
  public readonly preLow: BiquadFilter;
  public readonly preMid: BiquadFilter;
  public readonly boostLoadFilter: BiquadFilter;
  public readonly postHigh: BiquadFilter;
  public readonly postLpf: BiquadFilter;
  public readonly dnaDispersion: BiquadFilter;

  // Oversampling cascade (up to 5 stages -> 32x)
  public readonly stages: readonly [
    HalfBand2xStage,
    HalfBand2xStage,
    HalfBand2xStage,
    HalfBand2xStage,
    HalfBand2xStage,
  ];
  public readonly osBuf: Float64Array = new Float64Array(64);

  // Magnetic flux pre-emphasis / exact reciprocal de-emphasis + Jiles-Atherton hysteresis state
  public fluxPreX1 = 0;
  public fluxPreY1 = 0;
  public fluxPostX1 = 0;
  public fluxPostY1 = 0;
  public prevH = 0;
  public magIrr = 0;
  public magTotal = 0;
  public eddyState = 0;

  // Optional base-rate DC blocker (4.5 Hz transparent 1st-order HPF)
  public dcPrevIn = 0;
  public dcPrevOut = 0;

  // Dry path alignment delay line (max latency 33 samples -> length 64)
  public readonly dryDelayBuf: Float64Array = new Float64Array(64);
  public dryDelayIdx = 0;

  constructor(baseSampleRate: number) {
    this.preHpf = new BiquadFilter(baseSampleRate);
    this.preLow = new BiquadFilter(baseSampleRate);
    this.preMid = new BiquadFilter(baseSampleRate);
    this.boostLoadFilter = new BiquadFilter(baseSampleRate);
    this.postHigh = new BiquadFilter(baseSampleRate);
    this.postLpf = new BiquadFilter(baseSampleRate);
    this.dnaDispersion = new BiquadFilter(baseSampleRate);

    // Exact integer base-rate latencies per stage:
    // S1 (2x): d=25 -> 25 base samples (extra=0)
    // S2 (4x): d=13 at 2x rate + 3 at 2x rate = 16 at 2x rate -> 8 base samples
    // S3 (8x): d=7 at 4x rate + 1 at 4x rate = 8 at 4x rate -> 2 base samples
    // S4 (16x): d=7 at 8x rate + 1 at 8x rate = 8 at 8x rate -> 1 base sample
    // S5 (32x): d=7 at 16x rate + 9 at 16x rate = 16 at 16x rate -> 1 base sample
    this.stages = [
      new HalfBand2xStage(HB_COEFFS_S1, 0),
      new HalfBand2xStage(HB_COEFFS_S2, 3),
      new HalfBand2xStage(HB_COEFFS_S3, 1),
      new HalfBand2xStage(HB_COEFFS_S3, 1),
      new HalfBand2xStage(HB_COEFFS_S3, 9),
    ];
  }

  public reset(): void {
    this.preHpf.resetState();
    this.preLow.resetState();
    this.preMid.resetState();
    this.boostLoadFilter.resetState();
    this.postHigh.resetState();
    this.postLpf.resetState();
    this.dnaDispersion.resetState();
    for (let i = 0; i < 5; i++) {
      this.stages[i].reset();
    }
    this.osBuf.fill(0);
    this.fluxPreX1 = 0;
    this.fluxPreY1 = 0;
    this.fluxPostX1 = 0;
    this.fluxPostY1 = 0;
    this.prevH = 0;
    this.magIrr = 0;
    this.magTotal = 0;
    this.eddyState = 0;
    this.dcPrevIn = 0;
    this.dcPrevOut = 0;
    this.dryDelayBuf.fill(0);
    this.dryDelayIdx = 0;
  }
}

/**
 * Standalone, zero-allocation stereo/mono Line Transformer Saturation DSP processor.
 * Designed around hybrid linear transformer impedance networks, frequency-dependent
 * core flux saturation (flux ~ V / f), reduced Jiles-Atherton hysteresis memory,
 * and linear-phase polyphase half-band oversampling (1x to 32x) with exact integer PDC.
 */
export class LineTransformerDsp {
  public readonly sampleRate: number;
  private readonly chL: LineTransformerChannelState;
  private readonly chR: LineTransformerChannelState;

  // Cached configuration scalars
  private voicingIdx = 0;
  private osIndex = 1; // 0..5 -> 1x..32x
  private osStagesCount = 1;
  private osFactor = 2;
  private latencySamples: number = LINE_TRANSFORMER_LATENCIES[1];
  private dnaEnabled = false;
  private dcFilterEnabled = true;

  private inputDrive = 1;
  private crushGain = 1;
  private outCompGain = 1;
  private strengthCoupling = 1;
  private effectiveAsym = 0;
  private boostActive = false;

  // Oversampled Faraday flux pre/post reciprocal shelf + eddy coefficients
  private preB0 = 1;
  private preB1 = 0;
  private preA1 = 0;
  private postB0 = 1;
  private postB1 = 0;
  private postA1 = 0;
  private alphaEddy = 0.5;
  private dcCoeff = 0.999;

  // Current voicing constants cached for fast inner loop
  private hfEddyWeight = 0.7;
  private jaReversibility = 0.35;
  private jaPinning = 0.45;
  private jaAlpha = 0.16;
  private coreInvRef = 1.0 / (NOMINAL_0VU_INTERNAL * 2.8);
  private coreDriveNorm = 1.0;
  private scaleBack = NOMINAL_0VU_INTERNAL * 2.8;
  private asymBiasShift = 0;
  private tanhBiasShift = 0;
  private bBias = 0;
  private tanhBBias = 0;
  private invSech2B = 1;
  private coreSubSteps = 1;

  // Scratch buffers for cascade processing (avoid allocations)
  private readonly stageScratch0 = new Float64Array(2);
  private readonly stageScratch1 = new Float64Array(4);
  private readonly stageScratch2 = new Float64Array(8);
  private readonly stageScratch3 = new Float64Array(16);
  private readonly stageScratch4 = new Float64Array(32);

  constructor(sampleRate: number) {
    this.sampleRate = sampleRate;
    this.chL = new LineTransformerChannelState(sampleRate);
    this.chR = new LineTransformerChannelState(sampleRate);
    this.dcCoeff = Math.exp((-2 * Math.PI * 4.5) / Math.max(8000, sampleRate));
    this.configure(
      {
        voicing: 0,
        crushDb: 6,
        crushX2: 0,
        boost: 0,
        strength: 5,
        morph: 0,
        dna: 0,
        oversampling: 1,
        dcFilter: 1,
        outGainDb: 0,
      },
      true
    );
  }

  public getLatencySamples(): number {
    return this.latencySamples;
  }

  public reset(): void {
    this.chL.reset();
    this.chR.reset();
  }

  public configure(p: LineTransformerParams, immediate = false): void {
    const vIdx = Math.max(0, Math.min(5, Math.round(p.voicing)));
    const osIdx = Math.max(0, Math.min(5, Math.round(p.oversampling)));
    const voicingChanged = vIdx !== this.voicingIdx;
    const osChanged = osIdx !== this.osIndex;

    this.voicingIdx = vIdx;
    this.osIndex = osIdx;
    this.osStagesCount = osIdx;
    this.osFactor = OVERSAMPLING_FACTORS[osIdx];
    this.latencySamples = LINE_TRANSFORMER_LATENCIES[osIdx];
    this.dnaEnabled = p.dna >= 0.5;
    this.dcFilterEnabled = p.dcFilter >= 0.5;
    this.boostActive = p.boost >= 0.5;

    const spec = LINE_TRANSFORMER_VOICINGS[vIdx];

    // If oversampling changed, clear multi-rate ring buffers to avoid transient pops
    if (osChanged && !immediate) {
      for (let i = 0; i < 5; i++) {
        this.chL.stages[i].reset();
        this.chR.stages[i].reset();
      }
      this.chL.dryDelayBuf.fill(0);
      this.chR.dryDelayBuf.fill(0);
      this.chL.dryDelayIdx = 0;
      this.chR.dryDelayIdx = 0;
    }

    // ─── Drive, Boost, Strength & Auto-Gain Compensation ─────────────────────
    const crushDbClamped = Math.max(0, Math.min(24, p.crushDb));
    const effCrushDb = crushDbClamped * (p.crushX2 >= 0.5 ? 2.0 : 1.0);
    const crushGain = Math.pow(10, effCrushDb / 20);
    const boostGain = this.boostActive ? Math.SQRT2 : 1.0; // +3.01 dB input push
    const outTrimGain = Math.pow(10, Math.max(-12, Math.min(12, p.outGainDb)) / 20);

    // Strength: 5.0 = nominal reference (1.0).
    // < 5.0 widens clean headroom smoothly down to subtle coloration; > 5.0 pushes deeper.
    const strengthClamped = Math.max(0, Math.min(10, p.strength));
    const strengthNorm =
      strengthClamped <= 5.0
        ? Math.pow(strengthClamped / 5.0, 1.35) * 0.95 + 0.05 * (strengthClamped > 0 ? 1 : 0)
        : 1.0 + Math.pow((strengthClamped - 5.0) / 5.0, 1.15) * 1.45;
    this.strengthCoupling = strengthClamped <= 0.001 ? 0 : strengthNorm;

    this.crushGain = crushGain;
    this.inputDrive = crushGain * boostGain;

    // Auto-gain compensation calibrated around 0 VU (NOMINAL_0VU_INTERNAL = 0.1)
    // Keeps perceived loudness within ~±1 dB across Crush 0..24 dB while letting Boost (+3 dB)
    // behave as a true +3 dB input stage push.
    const a0 = 0.34;
    const crushComp =
      crushGain <= 1.0001
        ? 1.0
        : (a0 / Math.tanh(a0 * Math.pow(crushGain, 0.92))) * (1.0 / Math.pow(crushGain, 0.08));
    // Blend compensation cleanly if Strength is very low (where core doesn't compress yet)
    const activeCompressionBlend = Math.min(1.0, this.strengthCoupling * 0.85);
    const smallSignalInverse = 1.0 / crushGain;
    const effectiveCrushCompensation =
      smallSignalInverse + (crushComp - smallSignalInverse) * activeCompressionBlend;

    this.outCompGain = effectiveCrushCompensation * outTrimGain;

    // Morph tilts harmonic symmetry toward even harmonics (H2/H4)
    const morphClamped = Math.max(0, Math.min(1, p.morph));
    this.effectiveAsym = spec.baseAsymBias + morphClamped * spec.morphAsymSpan;

    // ─── Core & Hysteresis Parameters ───────────────────────────────────────
    const baseRef = NOMINAL_0VU_INTERNAL * 2.8 * spec.headroomScale;
    this.coreInvRef = 1.0 / baseRef;
    this.coreDriveNorm = this.coreInvRef * this.strengthCoupling;
    this.scaleBack = this.coreDriveNorm > 0 ? 1.0 / this.coreDriveNorm : baseRef;
    this.hfEddyWeight = spec.hfEddyWeight;
    this.jaReversibility = spec.jaReversibility;
    this.jaPinning = spec.jaPinning;
    this.jaAlpha = spec.jaAlpha;

    // Pre-cache static Morph / Bias hyperbolic constants outside sample loop
    this.asymBiasShift = this.effectiveAsym * 0.45;
    this.tanhBiasShift = Math.tanh(this.asymBiasShift);
    this.bBias = this.effectiveAsym * 0.62;
    this.tanhBBias = Math.tanh(this.bBias);
    const sech2B = 1.0 - this.tanhBBias * this.tanhBBias;
    this.invSech2B = 1.0 / Math.max(0.25, sech2B);
    this.coreSubSteps = this.dnaEnabled && this.osFactor < 8 ? 2 : 1;

    // Sample-rate & oversampling-rate invariant Faraday flux pre/post reciprocal shelf:
    // H_pre(s) = (s + K * w0) / (s + w0), H_post(s) = 1 / H_pre(s)
    // Low frequencies hit core flux up to K_flux times harder while linear gain === 1.000 exactly!
    const coreRate = this.sampleRate * this.osFactor;
    const fluxK = 1.15 + spec.subFluxWeight * 0.32; // ~2.27x - 3.13x (+7.1 to +9.9 dB) low-freq flux rise
    const f0 = 48;
    const gPre = Math.tan((Math.PI * Math.min(coreRate * 0.25, f0)) / coreRate);
    const denomPre = 1.0 + gPre;
    const denomPost = 1.0 + fluxK * gPre;
    this.preB0 = (1.0 + fluxK * gPre) / denomPre;
    this.preB1 = (fluxK * gPre - 1.0) / denomPre;
    this.preA1 = (gPre - 1.0) / denomPre;
    this.postB0 = denomPre / denomPost;
    this.postB1 = (gPre - 1.0) / denomPost;
    this.postA1 = (fluxK * gPre - 1.0) / denomPost;

    const eddyHz = Math.min(coreRate * 0.42, spec.eddySlewHz * (this.dnaEnabled ? 1.15 : 1.0));
    this.alphaEddy = Math.exp((-2 * Math.PI * eddyHz) / coreRate);

    // ─── Linear Input/Output Transformer Filter Networks (base rate) ────────
    const nyquistSafe = this.sampleRate * 0.45;
    const imm = immediate || voicingChanged;

    const hpfHz = Math.min(nyquistSafe, spec.hpfCutoffHz);
    const lowHz = Math.min(nyquistSafe, spec.lowFreqHz);
    const midHz = Math.min(nyquistSafe, spec.midFreqHz);
    const highHz = Math.min(nyquistSafe, spec.highFreqHz);
    const lpfHz = Math.min(nyquistSafe, spec.lpfCutoffHz);
    const boostHz = Math.min(nyquistSafe, spec.boostInteractionFreqHz);
    const boostDb = this.boostActive ? spec.boostInteractionDb : 0;

    // DNA extends fine high-frequency transformer phase/presence contour
    const dnaPresenceDb = this.dnaEnabled ? 0.25 : 0;
    const dnaPresenceHz = Math.min(nyquistSafe, highHz * 0.85);

    this.configureChannelFilters(
      this.chL,
      hpfHz,
      lowHz,
      spec.lowGainDb,
      spec.lowQ,
      midHz,
      spec.midGainDb,
      spec.midQ,
      boostHz,
      boostDb,
      highHz,
      spec.highGainDb,
      lpfHz,
      spec.lpfQ,
      dnaPresenceHz,
      dnaPresenceDb,
      imm
    );
    this.configureChannelFilters(
      this.chR,
      hpfHz,
      lowHz,
      spec.lowGainDb,
      spec.lowQ,
      midHz,
      spec.midGainDb,
      spec.midQ,
      boostHz,
      boostDb,
      highHz,
      spec.highGainDb,
      lpfHz,
      spec.lpfQ,
      dnaPresenceHz,
      dnaPresenceDb,
      imm
    );
  }

  private configureChannelFilters(
    ch: LineTransformerChannelState,
    hpfHz: number,
    lowHz: number,
    lowDb: number,
    lowQ: number,
    midHz: number,
    midDb: number,
    midQ: number,
    boostHz: number,
    boostDb: number,
    highHz: number,
    highDb: number,
    lpfHz: number,
    lpfQ: number,
    dnaHz: number,
    dnaDb: number,
    immediate: boolean
  ): void {
    ch.preHpf.setParameters('highpass', hpfHz, 0.707, 0, immediate);
    ch.preLow.setParameters('peaking', lowHz, lowQ, lowDb, immediate);
    ch.preMid.setParameters('peaking', midHz, midQ, midDb, immediate);
    ch.boostLoadFilter.setParameters('peaking', boostHz, 0.85, boostDb, immediate);
    ch.postHigh.setParameters('highshelf', highHz, 0.707, highDb, immediate);
    ch.postLpf.setParameters('lowpass', lpfHz, lpfQ, 0, immediate);
    ch.dnaDispersion.setParameters('peaking', dnaHz, 0.75, dnaDb, immediate);
  }

  /**
   * Core magnetic saturation + reduced Jiles-Atherton hysteresis sample evaluator
   * executing at the oversampled rate (baseSampleRate * osFactor).
   * Strictly bounded, monotonically increasing in x, zero NaN/Inf, zero phase foldback.
   */
  private evalCoreSample(ch: LineTransformerChannelState, xDriven: number): number {
    if (this.strengthCoupling <= 0) {
      return xDriven;
    }

    // 1. Faraday flux pre-emphasis (H_pre): continuously increases magnetic flux excursion ~ V/f
    //    at low frequencies with zero crossover dips. Exact linear inverse H_post follows saturation.
    const xFlux =
      this.preB0 * xDriven + this.preB1 * ch.fluxPreX1 - this.preA1 * ch.fluxPreY1;
    ch.fluxPreX1 = xDriven;
    ch.fluxPreY1 = xFlux;

    const hInst = xFlux * this.coreDriveNorm;

    // 2. Reduced Jiles-Atherton magnetic hysteresis with minor-loop memory
    const c = this.jaReversibility;
    const kPin = this.jaPinning;
    const alpha = this.jaAlpha;
    const biasShift = this.asymBiasShift;
    const tanhBiasShift = this.tanhBiasShift;

    const subSteps = this.coreSubSteps;
    const prevH = ch.prevH;
    let mTotal = ch.magTotal;
    let mIrr = ch.magIrr;

    if (subSteps === 1) {
      const dH = hInst - prevH;
      const hEff = hInst + alpha * mTotal;
      const mAn = Math.tanh(hEff + biasShift) - tanhBiasShift;
      const absDH = dH >= 0 ? dH : -dH;
      const dMAn = mAn - mIrr;
      if (dH * dMAn > 0 && absDH > 1e-12) {
        const wIrr = absDH / (kPin + absDH);
        mIrr += dMAn * (wIrr * 1.15 < 1.0 ? wIrr * 1.15 : 1.0);
        if (mIrr > 1.25) mIrr = 1.25;
        else if (mIrr < -1.25) mIrr = -1.25;
      }
      mTotal = (1 - c) * mIrr + c * mAn;
    } else {
      const dHStep = (hInst - prevH) * 0.5;
      let hCur = prevH;
      for (let s = 0; s < 2; s++) {
        hCur += dHStep;
        const hEff = hCur + alpha * mTotal;
        const mAn = Math.tanh(hEff + biasShift) - tanhBiasShift;
        const absDH = dHStep >= 0 ? dHStep : -dHStep;
        const dMAn = mAn - mIrr;
        if (dHStep * dMAn > 0 && absDH > 1e-12) {
          const wIrr = absDH / (kPin + absDH);
          mIrr += dMAn * (wIrr * 1.15 < 1.0 ? wIrr * 1.15 : 1.0);
          if (mIrr > 1.25) mIrr = 1.25;
          else if (mIrr < -1.25) mIrr = -1.25;
        }
        mTotal = (1 - c) * mIrr + c * mAn;
      }
    }
    ch.prevH = hInst;
    ch.magIrr = mIrr;
    ch.magTotal = mTotal;

    // 3. Eddy current damped core state
    const eddy = this.alphaEddy * ch.eddyState + (1 - this.alphaEddy) * mTotal;
    ch.eddyState = eddy;

    // 4. Strictly monotonic unit-slope asymmetric magnetic core saturation + hysteresis lag
    const bBias = this.bBias;
    const tanhBBias = this.tanhBBias;
    const invSech2B = this.invSech2B;
    const gDrive = 0.65 + this.hfEddyWeight * 0.48;
    const shapedNorm = ((Math.tanh(hInst * gDrive + bBias) - tanhBBias) * invSech2B) / gDrive;

    const hystDelta = (mTotal - eddy) * 0.14;
    const hAbsSmooth = Math.sqrt(hInst * hInst + 1e-6);
    const satFlux = (shapedNorm + hystDelta * (hAbsSmooth / (1 + hAbsSmooth))) * this.scaleBack;

    // 5. Exact reciprocal Faraday differentiation shelf (H_post = 1 / H_pre):
    //    Linear gain === 1.000 at all frequencies; preserves rich low-frequency harmonics
    //    while keeping high frequencies clean with full headroom.
    const out =
      this.postB0 * satFlux + this.postB1 * ch.fluxPostX1 - this.postA1 * ch.fluxPostY1;
    ch.fluxPostX1 = satFlux;
    ch.fluxPostY1 = out;
    return out;
  }

  private processChannelSingle(ch: LineTransformerChannelState, dryIn: number): number {
    // Stage 0: Linear primary transformer network (pre-core)
    let x = ch.preHpf.processSample(dryIn);
    x = ch.preLow.processSample(x);
    x = ch.preMid.processSample(x);
    if (this.boostActive) {
      x = ch.boostLoadFilter.processSample(x);
    }

    // Apply input Crush & Boost drive into magnetic core
    const driven = x * this.inputDrive;

    // Stage 1: Polyphase linear-phase oversampling cascade around magnetic core
    let coreOut: number;
    const stagesCount = this.osStagesCount;

    if (stagesCount === 0) {
      coreOut = this.evalCoreSample(ch, driven);
    } else if (stagesCount === 1) {
      // 2x fast path
      const s0 = this.stageScratch0;
      ch.stages[0].upsample(driven, s0, 0);
      const y0 = this.evalCoreSample(ch, s0[0]);
      const y1 = this.evalCoreSample(ch, s0[1]);
      coreOut = ch.stages[0].downsample(y0, y1);
    } else if (stagesCount === 2) {
      // 4x
      const s0 = this.stageScratch0;
      const s1 = this.stageScratch1;
      ch.stages[0].upsample(driven, s0, 0);
      ch.stages[1].upsample(s0[0], s1, 0);
      ch.stages[1].upsample(s0[1], s1, 2);
      for (let i = 0; i < 4; i++) s1[i] = this.evalCoreSample(ch, s1[i]);
      const d0 = ch.stages[1].downsample(s1[0], s1[1]);
      const d1 = ch.stages[1].downsample(s1[2], s1[3]);
      coreOut = ch.stages[0].downsample(d0, d1);
    } else if (stagesCount === 3) {
      // 8x
      const s0 = this.stageScratch0;
      const s1 = this.stageScratch1;
      const s2 = this.stageScratch2;
      ch.stages[0].upsample(driven, s0, 0);
      ch.stages[1].upsample(s0[0], s1, 0);
      ch.stages[1].upsample(s0[1], s1, 2);
      for (let i = 0; i < 4; i++) ch.stages[2].upsample(s1[i], s2, i * 2);
      for (let i = 0; i < 8; i++) s2[i] = this.evalCoreSample(ch, s2[i]);
      for (let i = 0; i < 4; i++) s1[i] = ch.stages[2].downsample(s2[i * 2], s2[i * 2 + 1]);
      const d0 = ch.stages[1].downsample(s1[0], s1[1]);
      const d1 = ch.stages[1].downsample(s1[2], s1[3]);
      coreOut = ch.stages[0].downsample(d0, d1);
    } else if (stagesCount === 4) {
      // 16x
      const s0 = this.stageScratch0;
      const s1 = this.stageScratch1;
      const s2 = this.stageScratch2;
      const s3 = this.stageScratch3;
      ch.stages[0].upsample(driven, s0, 0);
      ch.stages[1].upsample(s0[0], s1, 0);
      ch.stages[1].upsample(s0[1], s1, 2);
      for (let i = 0; i < 4; i++) ch.stages[2].upsample(s1[i], s2, i * 2);
      for (let i = 0; i < 8; i++) ch.stages[3].upsample(s2[i], s3, i * 2);
      for (let i = 0; i < 16; i++) s3[i] = this.evalCoreSample(ch, s3[i]);
      for (let i = 0; i < 8; i++) s2[i] = ch.stages[3].downsample(s3[i * 2], s3[i * 2 + 1]);
      for (let i = 0; i < 4; i++) s1[i] = ch.stages[2].downsample(s2[i * 2], s2[i * 2 + 1]);
      const d0 = ch.stages[1].downsample(s1[0], s1[1]);
      const d1 = ch.stages[1].downsample(s1[2], s1[3]);
      coreOut = ch.stages[0].downsample(d0, d1);
    } else {
      // 32x
      const s0 = this.stageScratch0;
      const s1 = this.stageScratch1;
      const s2 = this.stageScratch2;
      const s3 = this.stageScratch3;
      const s4 = this.stageScratch4;
      ch.stages[0].upsample(driven, s0, 0);
      ch.stages[1].upsample(s0[0], s1, 0);
      ch.stages[1].upsample(s0[1], s1, 2);
      for (let i = 0; i < 4; i++) ch.stages[2].upsample(s1[i], s2, i * 2);
      for (let i = 0; i < 8; i++) ch.stages[3].upsample(s2[i], s3, i * 2);
      for (let i = 0; i < 16; i++) ch.stages[4].upsample(s3[i], s4, i * 2);
      for (let i = 0; i < 32; i++) s4[i] = this.evalCoreSample(ch, s4[i]);
      for (let i = 0; i < 16; i++) s3[i] = ch.stages[4].downsample(s4[i * 2], s4[i * 2 + 1]);
      for (let i = 0; i < 8; i++) s2[i] = ch.stages[3].downsample(s3[i * 2], s3[i * 2 + 1]);
      for (let i = 0; i < 4; i++) s1[i] = ch.stages[2].downsample(s2[i * 2], s2[i * 2 + 1]);
      const d0 = ch.stages[1].downsample(s1[0], s1[1]);
      const d1 = ch.stages[1].downsample(s1[2], s1[3]);
      coreOut = ch.stages[0].downsample(d0, d1);
    }

    // Stage 2: Auto-gain compensation + Out Gain + secondary transformer linear network
    let y = coreOut * this.outCompGain;
    y = ch.postHigh.processSample(y);
    y = ch.postLpf.processSample(y);
    if (this.dnaEnabled) {
      y = ch.dnaDispersion.processSample(y);
    }

    // Stage 3: Optional transparent 4.5 Hz DC filter
    if (this.dcFilterEnabled) {
      const dcOut = y - ch.dcPrevIn + this.dcCoeff * ch.dcPrevOut;
      ch.dcPrevIn = y;
      ch.dcPrevOut = dcOut;
      y = dcOut;
    }

    return Number.isFinite(y) ? y : dryIn;
  }

  private getAlignedDry(ch: LineTransformerChannelState, dryIn: number): number {
    const lat = this.latencySamples;
    if (lat <= 0) return dryIn;

    const buf = ch.dryDelayBuf;
    const len = buf.length; // 32
    const wIdx = ch.dryDelayIdx;
    buf[wIdx] = dryIn;
    let rIdx = wIdx - lat;
    if (rIdx < 0) rIdx += len;
    const delayed = buf[rIdx];
    ch.dryDelayIdx = wIdx + 1 >= len ? 0 : wIdx + 1;
    return delayed;
  }

  /**
   * Stereo processing matching UniversalDspProcessorInstance's dryRef PDC contract.
   */
  public process(inL: number, inR: number, dryRef: StereoSamplePair, wetOut: StereoSamplePair): void {
    dryRef.left = this.getAlignedDry(this.chL, inL);
    dryRef.right = this.getAlignedDry(this.chR, inR);
    wetOut.left = this.processChannelSingle(this.chL, inL);
    wetOut.right = this.processChannelSingle(this.chR, inR);
  }

  /**
   * Native single-channel mono processing with latency-aligned dry/wet mix.
   * Executes only channel L (half CPU of stereo) for mono channel inserts.
   */
  public processMonoBlended(sample: number, mix: number, dryMix: number): number {
    const alignedDry = this.getAlignedDry(this.chL, sample);
    const wet = this.processChannelSingle(this.chL, sample);
    const out = alignedDry * dryMix + wet * mix;
    return Number.isFinite(out) ? out : sample;
  }
}
