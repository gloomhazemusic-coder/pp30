import { PROJECT_SAMPLE_RATE } from '../../audio/AudioStandard';
import { YamahaMm30BbdEcho, Mm30BbdTelemetry } from '../../dsp/effects/YamahaMm30BbdEcho';
import { BaxandallEq144 } from '../../dsp/equalizers/BaxandallEq144';
import type { ChannelEqualizer } from '../../dsp/equalizers/ChannelEqualizer';
import { EqFostex250 } from '../../dsp/equalizers/EqFostex250';
import {
  EqYamahaMm30,
  Mm30GraphicEqBands,
  YamahaMm30GraphicEq,
} from '../../dsp/equalizers/EqYamahaMm30';
import { EqClarion5500 } from '../../dsp/equalizers/EqClarion5500';
import { ParametricEq244 } from '../../dsp/equalizers/ParametricEq244';
import { ParametricEq246 } from '../../dsp/equalizers/ParametricEq246';
import {
  type ChannelPreamp,
  createChannelPreamp,
  NOMINAL_0VU_INTERNAL,
} from '../../dsp/preamps/TascamPreamp';
import { PreampYamahaMm30 } from '../../dsp/preamps/PreampYamahaMm30';
import {
  resolveEqualizerModuleConfig,
  resolvePreampModuleConfig,
} from '../HardwareModuleCatalog';
import type { MachineId } from '../Machine';
import type { EqualizerHardwareConfig } from '../MachineHardwareConfig';
import { YAMAHA_MM30_CONFIG } from './YamahaMm30Config';

export type Mm30ChannelNumber = 1 | 2 | 3 | 4;
export type Mm30ChannelInputSource = 'mic-line' | 'tape' | 'off';

export interface Mm30ChannelState {
  channelNumber: Mm30ChannelNumber;
  inputSource: Mm30ChannelInputSource;
  /** Ganancia de preamplificador MIC/LINE (0..trimRangeDb; inactivo en modo 'tape'). */
  trimDb: number;
  /** Control TONE en 10 kHz (-12..+12 dB; 0 dB = plano). */
  toneDb: number;
  /** Fader de canal hacia los buses estéreo L/R (0..1; 0.75 = unidad 0 dB). */
  fader: number;
  /** Panorama estéreo constante (-1 = L, 0 = Centro, +1 = R). */
  pan: number;
  /** Envío post-fader al eco BBD interno del MM30 (0..1). */
  echoSend: number;
  mute: boolean;
  /** Módulo PRE de hardware C.A.S.E. seleccionado (por defecto 'yamaha-mt44' -> MM30). */
  preampModelId?: MachineId;
  /** Módulo EQ de hardware C.A.S.E. seleccionado (por defecto 'yamaha-mt44' -> TONE 10 kHz). */
  eqModelId?: MachineId;
  /** Parámetros extendidos de EQ cuando el canal conmuta a un EQ de 2 bandas / paramétrico. */
  eqLowMidFreqHz?: number;
  eqLowMidGainDb?: number;
  eqMidHighFreqHz?: number;
  eqMidHighGainDb?: number;
}

export interface Mm30CreativeDspHooks {
  /** Inserción mono individual pre-PRE (ch-X:pre-preamp). */
  processChannelPrePreamp?: (chIdx: number, sample: number) => number;
  /** Inserción mono individual post-PRE / pre-EQ (ch-X:post-preamp). */
  processChannelPostPreamp?: (chIdx: number, sample: number) => number;
  /** Inserción mono individual pre-EQ (ch-X:pre-eq). */
  processChannelPreEq?: (chIdx: number, sample: number) => number;
  /** Cadena mono individual post-EQ / pre-fader (ch-X:post-eq: Post EQ 1 y Post EQ 2). */
  processChannelPostEq?: (chIdx: number, sample: number) => number;
  /** Muestra tras Insert Post EQ 1 para toma de envío POST FX1. */
  getChannelPostFx1Tap?: (chIdx: number) => number;
  /** Inserción mono individual pre-fader (ch-X:pre-fader). */
  processChannelPreFader?: (chIdx: number, sample: number) => number;
  /** Inserción mono individual post-fader (ch-X:post-fader). */
  processChannelPostFader?: (chIdx: number, sample: number) => number;
  /** Controla si las inserciones de canal se imprimen en la ruta de grabación hacia PB44/MT44. */
  shouldPrintChannelInsertsToRecord?: () => boolean;
  /** Indica si el canal (1..4) tiene inserciones activas antes del EQ. */
  hasChannelPreEqInserts?: (chNum1Based: number) => boolean;
  /** Inserciones mono en LINE OUT L/R del MM30 (machine-bus-l/r:pre-record-bus). */
  processMachineBusInsert?: (isRight: boolean, sample: number) => number;
  /** Inserción estéreo en bus ECHO / AUX IN del MM30 (machine-aux-bus:aux-bus). */
  processMachineAuxInsert?: (inL: number, inR: number, out: { left: number; right: number }) => void;
  /** Emite fuentes indexadas (0..3 tape, 4..7 in, 16..18 machine buses/aux send). */
  emitSourceSignal?: (
    sourceIndex: number,
    sampleL: number,
    sampleR: number,
    format: 'mono' | 'stereo'
  ) => void;
  /** Procesa retornos FX/subgrupos + PDC, aplica el Master Fader MM30 y ejecuta la cadena Master L/R. */
  processMasterBusAndReturns?: (
    eqL: number,
    eqR: number,
    masterGain: number,
    out: { stereoL: number; stereoR: number; preMasterL: number; preMasterR: number }
  ) => void;
  /** Emite envíos universales FX A / FX B (y subgrupos) desde el canal (ch-1..ch-4). */
  emitChannelSends?: (
    chIdx: number,
    postFaderPostInsert: number,
    preFaderPostInsert: number,
    preFaderPreInsert: number,
    postFaderPreInsert: number,
    postFx1PreFader: number,
    postFx1PostFader: number
  ) => void;
}

export interface Mm30EchoState {
  enabled: boolean;
  /** ECHO TIME normalizado (0..1 -> ~18 ms a ~102 ms mediante reloj MN3101). */
  time: number;
  /** ECHO REPEAT / realimentación (0..1; >0.85 entra en auto-oscilación analógica controlada). */
  repeat: number;
  /** ECHO LEVEL / retorno al bus estéreo (0..1). */
  level: number;
}

export interface Mm30SessionState {
  channels: [Mm30ChannelState, Mm30ChannelState, Mm30ChannelState, Mm30ChannelState];
  auxInLevel: number;
  echo: Mm30EchoState;
  graphicEqEnabled: boolean;
  graphicEqBandsDb: Mm30GraphicEqBands;
  masterFader: number;
  phonesLevel: number;
}

export interface Mm30ProcessSampleInput {
  /** Entradas externas MIC/LINE de los 4 canales del MM30. */
  micLineIn: readonly [number, number, number, number];
  /** Retornos de cinta (LINE OUT 1–4 del MT44 vía PB44) hacia canales 1–4. */
  tapeIn: readonly [number, number, number, number];
  /** Entrada auxiliar estéreo independiente del MM30. */
  auxInL: number;
  auxInR: number;
}

export interface Mm30ProcessSampleOutput {
  /** 4 salidas directas TAPE OUT independientes (post-PRE/TONE, pre-fader, hacia PB44 -> MT44). */
  tapeOut: [number, number, number, number];
  /** 4 salidas TAPE OUT limpias sin inserciones de canal (cuando printChannelInsertsToRecord = false). */
  cleanTapeOut: [number, number, number, number];
  /** Señal de entrada por canal (post-PRE/TRIM en MIC/LINE o TAPE IN en TAPE, pre-EQ/fader/mute). */
  channelInputTap: [number, number, number, number];
  /** Indicador de sobrecarga / OL por canal en etapa de entrada. */
  channelInputOverload: [boolean, boolean, boolean, boolean];
  /** Salida estéreo LINE OUT (bus estéreo pre-EQ gráfico y pre-master fader, nominal -10 dB). */
  lineOutL: number;
  lineOutR: number;
  /** Salida LINE OUT L/R limpia sin inserciones de canal para grabación vía PB44. */
  cleanLineOutL: number;
  cleanLineOutR: number;
  /** Bus estéreo L/R tras EQ gráfico de 7 bandas (+ retornos/subgrupos), antes del Master fader. */
  preMasterL: number;
  preMasterR: number;
  /** Salida principal STEREO OUT (post-EQ gráfico de 7 bandas, retornos, Master fader y cadena Master). */
  stereoOutL: number;
  stereoOutR: number;
  /** Salida de auriculares del MM30. */
  phonesL: number;
  phonesR: number;
}

export interface Mm30MeterSnapshot {
  readonly masterPeakDbL: number;
  readonly masterPeakDbR: number;
  readonly channelOverload: readonly [boolean, boolean, boolean, boolean];
  readonly bbdTelemetry: Mm30BbdTelemetry;
}

/**
 * Curva de fader analógico del MM30: 0 = silencio total, 0.75 = ganancia unidad (0 dB), 1.0 ≈ +6 dB.
 */
export function computeMm30FaderGain(fader: number): number {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(fader) ? fader : 0));
  if (clamped <= 0.001) return 0;
  return Math.pow(clamped / 0.75, 2.4);
}

export function createDefaultMm30SessionState(): Mm30SessionState {
  const makeCh = (channelNumber: Mm30ChannelNumber): Mm30ChannelState => ({
    channelNumber,
    inputSource: 'tape',
    trimDb: 0,
    toneDb: 0,
    fader: 0.75,
    pan: 0,
    echoSend: 0,
    mute: false,
    preampModelId: 'yamaha-mt44',
    eqModelId: 'yamaha-mt44',
    eqLowMidFreqHz: 250,
    eqLowMidGainDb: 0,
    eqMidHighFreqHz: 10000,
    eqMidHighGainDb: 0,
  });
  return {
    channels: [makeCh(1), makeCh(2), makeCh(3), makeCh(4)],
    auxInLevel: 0.75,
    echo: {
      enabled: false,
      time: 0.45,
      repeat: 0.35,
      level: 0.5,
    },
    graphicEqEnabled: true,
    graphicEqBandsDb: [0, 0, 0, 0, 0, 0, 0],
    masterFader: 0.75,
    phonesLevel: 0.7,
  };
}

/**
 * Módulo completo e independiente del mezclador analógico **Yamaha MM30 (1983)**
 * — Etapas 3 y 4 + extensiones creativas universales C.A.S.E. (PRE/EQ intercambiables,
 *   inserciones mono individuales y envíos FX A/B).
 *
 * - 4 canales con PRE (`PreampYamahaMm30` por defecto, conmutable a cualquier PRE C.A.S.E.),
 *   `TONE 10 kHz` (`EqYamahaMm30` por defecto, conmutable a cualquier EQ C.A.S.E.),
 *   `FADER`, `PAN` de potencia constante y envío `ECHO` post-fader.
 * - Salidas independientes `TAPE OUT 1–4` (pre-fader), `LINE OUT L/R` (bus estéreo pre-EQ gráfico),
 *   `STEREO OUT L/R` (post-EQ gráfico de 7 bandas + master fader) y `PHONES L/R`.
 * - Entrada estéreo `AUX IN L/R` independiente.
 * - Eco analógico interno BBD (`MN3008` + `MN3101` + `NE571N`).
 */
export class Mm30MixerUnit {
  public readonly sampleRate: number;
  private readonly basePreamps: readonly [
    PreampYamahaMm30,
    PreampYamahaMm30,
    PreampYamahaMm30,
    PreampYamahaMm30,
  ];
  private readonly baseTones: readonly [EqYamahaMm30, EqYamahaMm30, EqYamahaMm30, EqYamahaMm30];
  private readonly preamps: [ChannelPreamp, ChannelPreamp, ChannelPreamp, ChannelPreamp];
  private readonly eqs: [ChannelEqualizer, ChannelEqualizer, ChannelEqualizer, ChannelEqualizer];
  private readonly preampCaches: readonly [
    Map<string, ChannelPreamp>,
    Map<string, ChannelPreamp>,
    Map<string, ChannelPreamp>,
    Map<string, ChannelPreamp>,
  ];
  private readonly eqCaches: readonly [
    Map<string, ChannelEqualizer>,
    Map<string, ChannelEqualizer>,
    Map<string, ChannelEqualizer>,
    Map<string, ChannelEqualizer>,
  ];
  private readonly activePreampKeys: [string, string, string, string] = [
    '__base__',
    '__base__',
    '__base__',
    '__base__',
  ];
  private readonly activeEqKeys: [string, string, string, string] = [
    '__base__',
    '__base__',
    '__base__',
    '__base__',
  ];
  private readonly cleanEqs: [
    ChannelEqualizer | null,
    ChannelEqualizer | null,
    ChannelEqualizer | null,
    ChannelEqualizer | null,
  ] = [null, null, null, null];
  private readonly cleanEqKeys: [string, string, string, string] = ['', '', '', ''];
  public readonly bbdEcho: YamahaMm30BbdEcho;
  public readonly graphicEq: YamahaMm30GraphicEq;

  private readonly channels: [Mm30ChannelState, Mm30ChannelState, Mm30ChannelState, Mm30ChannelState];
  private auxInLevel = 0.75;
  private echoState: Mm30EchoState = { enabled: false, time: 0.45, repeat: 0.35, level: 0.5 };
  private masterFader = 0.75;
  private phonesLevel = 0.7;

  // Medidores de bus maestro L/R
  private peakEnvL = 0;
  private peakEnvR = 0;
  private readonly meterAttackCoeff: number;
  private readonly meterReleaseCoeff: number;

  // Scratch sin asignaciones en el bucle muestra a muestra
  private readonly auxInsertScratch = { left: 0, right: 0 };
  private readonly masterResultScratch = {
    stereoL: 0,
    stereoR: 0,
    preMasterL: 0,
    preMasterR: 0,
  };
  private readonly outScratch: Mm30ProcessSampleOutput = {
    tapeOut: [0, 0, 0, 0],
    cleanTapeOut: [0, 0, 0, 0],
    channelInputTap: [0, 0, 0, 0],
    channelInputOverload: [false, false, false, false],
    lineOutL: 0,
    lineOutR: 0,
    cleanLineOutL: 0,
    cleanLineOutR: 0,
    preMasterL: 0,
    preMasterR: 0,
    stereoOutL: 0,
    stereoOutR: 0,
    phonesL: 0,
    phonesR: 0,
  };

  constructor(sampleRate: number = PROJECT_SAMPLE_RATE) {
    this.sampleRate = sampleRate;
    this.basePreamps = [
      new PreampYamahaMm30(sampleRate, YAMAHA_MM30_CONFIG.preamp),
      new PreampYamahaMm30(sampleRate, YAMAHA_MM30_CONFIG.preamp),
      new PreampYamahaMm30(sampleRate, YAMAHA_MM30_CONFIG.preamp),
      new PreampYamahaMm30(sampleRate, YAMAHA_MM30_CONFIG.preamp),
    ];
    this.baseTones = [
      new EqYamahaMm30(sampleRate, YAMAHA_MM30_CONFIG.channelTone),
      new EqYamahaMm30(sampleRate, YAMAHA_MM30_CONFIG.channelTone),
      new EqYamahaMm30(sampleRate, YAMAHA_MM30_CONFIG.channelTone),
      new EqYamahaMm30(sampleRate, YAMAHA_MM30_CONFIG.channelTone),
    ];
    this.preamps = [
      this.basePreamps[0],
      this.basePreamps[1],
      this.basePreamps[2],
      this.basePreamps[3],
    ];
    this.eqs = [this.baseTones[0], this.baseTones[1], this.baseTones[2], this.baseTones[3]];
    this.preampCaches = [
      new Map<string, ChannelPreamp>([['__base__', this.basePreamps[0]]]),
      new Map<string, ChannelPreamp>([['__base__', this.basePreamps[1]]]),
      new Map<string, ChannelPreamp>([['__base__', this.basePreamps[2]]]),
      new Map<string, ChannelPreamp>([['__base__', this.basePreamps[3]]]),
    ];
    this.eqCaches = [
      new Map<string, ChannelEqualizer>([['__base__', this.baseTones[0]]]),
      new Map<string, ChannelEqualizer>([['__base__', this.baseTones[1]]]),
      new Map<string, ChannelEqualizer>([['__base__', this.baseTones[2]]]),
      new Map<string, ChannelEqualizer>([['__base__', this.baseTones[3]]]),
    ];

    this.bbdEcho = new YamahaMm30BbdEcho(sampleRate, YAMAHA_MM30_CONFIG.bbdEcho);
    this.graphicEq = new YamahaMm30GraphicEq(sampleRate);

    const def = createDefaultMm30SessionState();
    this.channels = def.channels;
    this.restoreSessionState(def);

    this.meterAttackCoeff = 1 - Math.exp(-1 / Math.max(1, sampleRate * 0.002));
    this.meterReleaseCoeff = 1 - Math.exp(-1 / Math.max(1, sampleRate * 0.16));
  }

  private createEqualizerInstance(eqConfig: EqualizerHardwareConfig): ChannelEqualizer {
    if (eqConfig.topology === 'two-band-shelving') {
      return new BaxandallEq144(this.sampleRate, eqConfig);
    }
    if (eqConfig.topology === 'two-band-shelf-peak') {
      return new EqFostex250(this.sampleRate, eqConfig);
    }
    if (eqConfig.topology === 'single-band-high-shelf') {
      return new EqYamahaMm30(this.sampleRate, eqConfig);
    }
    if (eqConfig.topology === 'two-band-bass-treble') {
      return new EqClarion5500(this.sampleRate, eqConfig);
    }
    if (eqConfig.circuitModel === 'tascam-246') {
      return new ParametricEq246(this.sampleRate, eqConfig);
    }
    return new ParametricEq244(this.sampleRate, eqConfig);
  }

  private resolvePreampInstance(idx: number, preampModelId?: MachineId): boolean {
    const requestedKey = !preampModelId || preampModelId === 'yamaha-mt44' ? '__base__' : preampModelId;
    if (requestedKey === this.activePreampKeys[idx]) {
      return false;
    }
    const cache = this.preampCaches[idx];
    let instance = cache.get(requestedKey);
    if (!instance) {
      const resolved = resolvePreampModuleConfig(preampModelId, YAMAHA_MM30_CONFIG.preamp);
      if (resolved.modelId === 'yamaha-mt44') {
        instance = this.basePreamps[idx];
      } else {
        instance = createChannelPreamp(this.sampleRate, resolved.config);
      }
      cache.set(requestedKey, instance);
    }
    if (instance !== this.preamps[idx]) {
      instance.reset();
      this.preamps[idx] = instance;
      this.activePreampKeys[idx] = requestedKey;
      return true;
    }
    this.activePreampKeys[idx] = requestedKey;
    return false;
  }

  private resolveEqInstance(idx: number, eqModelId?: MachineId): boolean {
    const requestedKey = !eqModelId || eqModelId === 'yamaha-mt44' ? '__base__' : eqModelId;
    if (requestedKey === this.activeEqKeys[idx]) {
      return false;
    }
    const cache = this.eqCaches[idx];
    let instance = cache.get(requestedKey);
    if (!instance) {
      const resolved = resolveEqualizerModuleConfig(eqModelId, YAMAHA_MM30_CONFIG.channelTone);
      if (resolved.modelId === 'yamaha-mt44') {
        instance = this.baseTones[idx];
      } else {
        instance = this.createEqualizerInstance(resolved.config);
      }
      cache.set(requestedKey, instance);
    }
    if (instance !== this.eqs[idx]) {
      instance.reset();
      this.eqs[idx] = instance;
      this.activeEqKeys[idx] = requestedKey;
      return true;
    }
    this.activeEqKeys[idx] = requestedKey;
    return false;
  }

  public setChannelState(
    channelNumber: Mm30ChannelNumber,
    patch: Partial<Omit<Mm30ChannelState, 'channelNumber'>>,
    immediate = false
  ): void {
    const idx = channelNumber - 1;
    const ch = this.channels[idx];
    if (patch.inputSource !== undefined) ch.inputSource = patch.inputSource;

    if (patch.preampModelId !== undefined) {
      ch.preampModelId = patch.preampModelId;
    }
    if (patch.eqModelId !== undefined) {
      ch.eqModelId = patch.eqModelId;
    }

    const preampSwapped = this.resolvePreampInstance(idx, ch.preampModelId);
    const eqSwapped = this.resolveEqInstance(idx, ch.eqModelId);

    const activePreMax =
      this.activePreampKeys[idx] === '__base__'
        ? 50
        : resolvePreampModuleConfig(ch.preampModelId, YAMAHA_MM30_CONFIG.preamp).config.trimRangeDb
            .value;

    if (patch.trimDb !== undefined && Number.isFinite(patch.trimDb)) {
      ch.trimDb = Math.max(0, Math.min(activePreMax, patch.trimDb));
    } else if (preampSwapped) {
      ch.trimDb = Math.max(0, Math.min(activePreMax, ch.trimDb));
    }
    if (patch.trimDb !== undefined || preampSwapped || immediate) {
      this.preamps[idx].setTrimDb(ch.trimDb, immediate || preampSwapped);
    }

    const isBaseMm30Eq = this.activeEqKeys[idx] === '__base__';
    const activeEqGainLimit = isBaseMm30Eq
      ? 12
      : resolveEqualizerModuleConfig(ch.eqModelId, YAMAHA_MM30_CONFIG.channelTone).config
          .gainRangeDb.value;

    let eqDirty = eqSwapped || immediate;
    if (patch.toneDb !== undefined && Number.isFinite(patch.toneDb)) {
      ch.toneDb = Math.max(-12, Math.min(12, patch.toneDb));
      if (isBaseMm30Eq) {
        ch.eqMidHighGainDb = ch.toneDb;
      }
      eqDirty = true;
    }
    if (patch.eqLowMidFreqHz !== undefined && Number.isFinite(patch.eqLowMidFreqHz)) {
      ch.eqLowMidFreqHz = patch.eqLowMidFreqHz;
      eqDirty = true;
    }
    if (patch.eqLowMidGainDb !== undefined && Number.isFinite(patch.eqLowMidGainDb)) {
      ch.eqLowMidGainDb = Math.max(
        -activeEqGainLimit,
        Math.min(activeEqGainLimit, patch.eqLowMidGainDb)
      );
      eqDirty = true;
    }
    if (patch.eqMidHighFreqHz !== undefined && Number.isFinite(patch.eqMidHighFreqHz)) {
      ch.eqMidHighFreqHz = patch.eqMidHighFreqHz;
      eqDirty = true;
    }
    if (patch.eqMidHighGainDb !== undefined && Number.isFinite(patch.eqMidHighGainDb)) {
      ch.eqMidHighGainDb = Math.max(
        -activeEqGainLimit,
        Math.min(activeEqGainLimit, patch.eqMidHighGainDb)
      );
      if (isBaseMm30Eq) {
        ch.toneDb = Math.max(-12, Math.min(12, ch.eqMidHighGainDb));
      }
      eqDirty = true;
    }

    if (eqDirty) {
      if (isBaseMm30Eq) {
        this.baseTones[idx].setToneDb(ch.toneDb, immediate || eqSwapped);
      } else {
        this.eqs[idx].update(
          ch.eqLowMidFreqHz ?? 250,
          ch.eqLowMidGainDb ?? 0,
          ch.eqMidHighFreqHz ?? 3000,
          ch.eqMidHighGainDb ?? ch.toneDb ?? 0,
          immediate || eqSwapped
        );
      }
      const cleanEq = this.cleanEqs[idx];
      if (cleanEq && this.cleanEqKeys[idx] === this.activeEqKeys[idx]) {
        if (isBaseMm30Eq && cleanEq instanceof EqYamahaMm30) {
          cleanEq.setToneDb(ch.toneDb, immediate || eqSwapped);
        } else {
          cleanEq.update(
            ch.eqLowMidFreqHz ?? 250,
            ch.eqLowMidGainDb ?? 0,
            ch.eqMidHighFreqHz ?? 3000,
            ch.eqMidHighGainDb ?? ch.toneDb ?? 0,
            immediate || eqSwapped
          );
        }
      }
    }

    if (patch.fader !== undefined && Number.isFinite(patch.fader)) {
      ch.fader = Math.max(0, Math.min(1, patch.fader));
    }
    if (patch.pan !== undefined && Number.isFinite(patch.pan)) {
      ch.pan = Math.max(-1, Math.min(1, patch.pan));
    }
    if (patch.echoSend !== undefined && Number.isFinite(patch.echoSend)) {
      ch.echoSend = Math.max(0, Math.min(1, patch.echoSend));
    }
    if (patch.mute !== undefined) {
      ch.mute = Boolean(patch.mute);
    }
  }

  public setAuxInLevel(level: number): void {
    this.auxInLevel = Math.max(0, Math.min(1, Number.isFinite(level) ? level : 0));
  }

  public setEchoState(patch: Partial<Mm30EchoState>, immediate = false): void {
    if (patch.enabled !== undefined) {
      this.echoState.enabled = Boolean(patch.enabled);
      this.bbdEcho.setEnabled(this.echoState.enabled);
    }
    if (patch.time !== undefined && Number.isFinite(patch.time)) {
      this.echoState.time = Math.max(0, Math.min(1, patch.time));
      this.bbdEcho.setTimeNormalized(this.echoState.time, immediate);
    }
    if (patch.repeat !== undefined && Number.isFinite(patch.repeat)) {
      this.echoState.repeat = Math.max(0, Math.min(1, patch.repeat));
      this.bbdEcho.setRepeat(this.echoState.repeat);
    }
    if (patch.level !== undefined && Number.isFinite(patch.level)) {
      this.echoState.level = Math.max(0, Math.min(1, patch.level));
      this.bbdEcho.setLevel(this.echoState.level);
    }
  }

  public setGraphicEqEnabled(enabled: boolean): void {
    this.graphicEq.setEnabled(enabled);
  }

  public setGraphicEqBand(bandIndex: number, gainDb: number, immediate = false): void {
    this.graphicEq.setBandGainDb(bandIndex, gainDb, immediate);
  }

  public setMasterFader(fader: number): void {
    this.masterFader = Math.max(0, Math.min(1, Number.isFinite(fader) ? fader : 0));
  }

  public setPhonesLevel(level: number): void {
    this.phonesLevel = Math.max(0, Math.min(1, Number.isFinite(level) ? level : 0));
  }

  public getPhonesLevel(): number {
    return this.phonesLevel;
  }

  public reset(): void {
    for (let i = 0; i < 4; i++) {
      this.preamps[i].reset();
      this.eqs[i].reset();
      this.cleanEqs[i]?.reset();
    }
    this.bbdEcho.reset();
    this.graphicEq.reset();
    this.peakEnvL = 0;
    this.peakEnvR = 0;
  }

  /**
   * Procesa una muestra completa a través del mezclador analógico Yamaha MM30.
   * Devuelve referencias a un objeto reutilizable (cero asignaciones por muestra).
   */
  public processSample(
    input: Mm30ProcessSampleInput,
    creativeHooks?: Mm30CreativeDspHooks
  ): Mm30ProcessSampleOutput {
    let busL = 0;
    let busR = 0;
    let cleanBusL = 0;
    let cleanBusR = 0;
    let echoBus = 0;
    const printChInserts = creativeHooks?.shouldPrintChannelInsertsToRecord
      ? creativeHooks.shouldPrintChannelInsertsToRecord()
      : true;

    for (let i = 0; i < 4; i++) {
      const ch = this.channels[i];
      if (ch.inputSource === 'off') {
        this.outScratch.channelInputTap[i] = 0;
        this.outScratch.channelInputOverload[i] = false;
        this.outScratch.tapeOut[i] = 0;
        this.outScratch.cleanTapeOut[i] = 0;
        continue;
      }

      let sourceSample = 0;
      let applyPre = false;

      if (ch.inputSource === 'mic-line') {
        sourceSample = input.micLineIn[i] ?? 0;
        applyPre = true;
        creativeHooks?.emitSourceSignal?.(4 + i, sourceSample, sourceSample, 'mono');
      } else if (ch.inputSource === 'tape') {
        sourceSample = input.tapeIn[i] ?? 0;
        applyPre = false;
      }

      const prePreampInsert = creativeHooks?.processChannelPrePreamp
        ? creativeHooks.processChannelPrePreamp(i, sourceSample)
        : sourceSample;
      const preOut = this.preamps[i].processSample(prePreampInsert, applyPre);
      this.outScratch.channelInputTap[i] = preOut;
      this.outScratch.channelInputOverload[i] =
        applyPre && this.preamps[i].isOverloadLedLit();
      const postPreInsert = creativeHooks?.processChannelPostPreamp
        ? creativeHooks.processChannelPostPreamp(i, preOut)
        : preOut;
      const preEqInsert = creativeHooks?.processChannelPreEq
        ? creativeHooks.processChannelPreEq(i, postPreInsert)
        : postPreInsert;
      const eqOut = this.eqs[i].processSample(preEqInsert);
      const postEqInsert = creativeHooks?.processChannelPostEq
        ? creativeHooks.processChannelPostEq(i, eqOut)
        : eqOut;
      const postFx1PreFader = creativeHooks?.getChannelPostFx1Tap
        ? creativeHooks.getChannelPostFx1Tap(i)
        : postEqInsert;
      const preFaderInsert = creativeHooks?.processChannelPreFader
        ? creativeHooks.processChannelPreFader(i, postEqInsert)
        : postEqInsert;

      // Coherencia de MUTE: silencia mix L/R, envíos FX, ECO BBD y TAPE OUT del canal
      if (ch.mute) {
        this.outScratch.tapeOut[i] = 0;
        this.outScratch.cleanTapeOut[i] = 0;
        if (creativeHooks?.emitChannelSends) {
          creativeHooks.emitChannelSends(i, 0, 0, 0, 0, 0, 0);
        }
        continue;
      }

      // Ruta limpia sin inserciones de canal para grabación cuando printChannelInsertsToRecord = false
      let cleanTapeSig = preFaderInsert;
      if (!printChInserts) {
        const hasPreEq = creativeHooks?.hasChannelPreEqInserts?.(i + 1) ?? false;
        if (hasPreEq) {
          const eqKey = this.activeEqKeys[i];
          let cleanEq = this.cleanEqs[i];
          if (!cleanEq || this.cleanEqKeys[i] !== eqKey) {
            const resolved = resolveEqualizerModuleConfig(
              eqKey === '__base__' ? 'yamaha-mt44' : ch.eqModelId,
              YAMAHA_MM30_CONFIG.channelTone
            );
            cleanEq = this.createEqualizerInstance(resolved.config);
            if (eqKey === '__base__' && cleanEq instanceof EqYamahaMm30) {
              cleanEq.setToneDb(ch.toneDb, true);
            } else {
              cleanEq.update(
                ch.eqLowMidFreqHz ?? 250,
                ch.eqLowMidGainDb ?? 0,
                ch.eqMidHighFreqHz ?? 3000,
                ch.eqMidHighGainDb ?? ch.toneDb ?? 0,
                true
              );
            }
            this.cleanEqs[i] = cleanEq;
            this.cleanEqKeys[i] = eqKey;
          }
          cleanTapeSig = cleanEq.processSample(preOut);
        } else {
          cleanTapeSig = eqOut;
        }
      }

      // TAPE OUT 1–4 independiente por canal (pre-fader y pre-pan)
      this.outScratch.tapeOut[i] = preFaderInsert;
      this.outScratch.cleanTapeOut[i] = cleanTapeSig;

      const faderGain = computeMm30FaderGain(ch.fader);
      const postFaderRaw = preFaderInsert * faderGain;
      const postFader = creativeHooks?.processChannelPostFader
        ? creativeHooks.processChannelPostFader(i, postFaderRaw)
        : postFaderRaw;

      // Ley de panorama de potencia constante (-1 = L, 0 = centro -3 dB, +1 = R)
      const angle = (ch.pan + 1) * (Math.PI * 0.25);
      const panCos = Math.cos(angle);
      const panSin = Math.sin(angle);
      busL += postFader * panCos;
      busR += postFader * panSin;

      const cleanPostFader = cleanTapeSig * faderGain;
      cleanBusL += cleanPostFader * panCos;
      cleanBusR += cleanPostFader * panSin;

      // Envío post-fader al bus ECHO del BBD interno
      echoBus += postFader * ch.echoSend;

      // Envíos paralelos universales C.A.S.E. (toma pre-insert real = preOut)
      if (creativeHooks?.emitChannelSends) {
        creativeHooks.emitChannelSends(
          i,
          postFader,
          preFaderInsert,
          preOut,
          preOut * faderGain,
          postFx1PreFader,
          postFx1PreFader * faderGain
        );
      }
    }

    // Emitir bus auxiliar/echo de envío (machine-aux-send = 18)
    creativeHooks?.emitSourceSignal?.(18, echoBus, echoBus, 'mono');

    // Entrada estéreo AUX IN independiente + retorno de eco BBD interno (MN3008 + MN3101 + NE571N)
    const auxGain = computeMm30FaderGain(this.auxInLevel);
    const auxInRawL = (Number.isFinite(input.auxInL) ? input.auxInL : 0) * auxGain;
    const auxInRawR = (Number.isFinite(input.auxInR) ? input.auxInR : 0) * auxGain;
    const echoWet = this.bbdEcho.processSample(echoBus);

    let auxSumL = auxInRawL + echoWet;
    let auxSumR = auxInRawR + echoWet;
    if (creativeHooks?.processMachineAuxInsert) {
      creativeHooks.processMachineAuxInsert(auxSumL, auxSumR, this.auxInsertScratch);
      auxSumL = this.auxInsertScratch.left;
      auxSumR = this.auxInsertScratch.right;
    }

    busL += auxSumL;
    busR += auxSumR;
    cleanBusL += auxInRawL + echoWet;
    cleanBusR += auxInRawR + echoWet;

    // Salida LINE OUT L/R (bus estéreo pre-EQ gráfico y pre-master fader) + inserciones machine-bus-l/r
    const lineOutL = creativeHooks?.processMachineBusInsert
      ? creativeHooks.processMachineBusInsert(false, busL)
      : busL;
    const lineOutR = creativeHooks?.processMachineBusInsert
      ? creativeHooks.processMachineBusInsert(true, busR)
      : busR;
    creativeHooks?.emitSourceSignal?.(16, lineOutL, lineOutL, 'mono');
    creativeHooks?.emitSourceSignal?.(17, lineOutR, lineOutR, 'mono');

    this.outScratch.lineOutL = lineOutL;
    this.outScratch.lineOutR = lineOutR;
    this.outScratch.cleanLineOutL = cleanBusL;
    this.outScratch.cleanLineOutR = cleanBusR;

    // Ecualizador gráfico estéreo de 7 bandas -> retornos FX / subgrupos -> Master Fader -> cadena Master
    const [eqL, eqR] = this.graphicEq.processStereoSample(lineOutL, lineOutR);
    const masterGain = computeMm30FaderGain(this.masterFader);
    let preMasterL = eqL;
    let preMasterR = eqR;
    let stereoOutL = eqL * masterGain;
    let stereoOutR = eqR * masterGain;

    if (creativeHooks?.processMasterBusAndReturns) {
      creativeHooks.processMasterBusAndReturns(eqL, eqR, masterGain, this.masterResultScratch);
      preMasterL = this.masterResultScratch.preMasterL;
      preMasterR = this.masterResultScratch.preMasterR;
      stereoOutL = this.masterResultScratch.stereoL;
      stereoOutR = this.masterResultScratch.stereoR;
    }

    this.outScratch.preMasterL = preMasterL;
    this.outScratch.preMasterR = preMasterR;
    this.outScratch.stereoOutL = stereoOutL;
    this.outScratch.stereoOutR = stereoOutR;
    this.outScratch.phonesL = stereoOutL * this.phonesLevel;
    this.outScratch.phonesR = stereoOutR * this.phonesLevel;

    // Medidores de bus maestro MM30 (post-Master Fader y post-retornos)
    const absL = Math.abs(stereoOutL);
    const absR = Math.abs(stereoOutR);
    this.peakEnvL +=
      (absL - this.peakEnvL) * (absL > this.peakEnvL ? this.meterAttackCoeff : this.meterReleaseCoeff);
    this.peakEnvR +=
      (absR - this.peakEnvR) * (absR > this.peakEnvR ? this.meterAttackCoeff : this.meterReleaseCoeff);

    return this.outScratch;
  }

  public getMeterSnapshot(): Mm30MeterSnapshot {
    const toDb = (lin: number) =>
      lin > 1e-7 ? 20 * Math.log10(lin / NOMINAL_0VU_INTERNAL) : -96;
    return {
      masterPeakDbL: toDb(this.peakEnvL),
      masterPeakDbR: toDb(this.peakEnvR),
      channelOverload: [
        this.preamps[0].isOverloadLedLit(),
        this.preamps[1].isOverloadLedLit(),
        this.preamps[2].isOverloadLedLit(),
        this.preamps[3].isOverloadLedLit(),
      ],
      bbdTelemetry: this.bbdEcho.getTelemetry(),
    };
  }

  public exportSessionState(): Mm30SessionState {
    return {
      channels: [
        { ...this.channels[0] },
        { ...this.channels[1] },
        { ...this.channels[2] },
        { ...this.channels[3] },
      ],
      auxInLevel: this.auxInLevel,
      echo: { ...this.echoState },
      graphicEqEnabled: this.graphicEq.isEnabled(),
      graphicEqBandsDb: this.graphicEq.getBandGainsDb(),
      masterFader: this.masterFader,
      phonesLevel: this.phonesLevel,
    };
  }

  public restoreSessionState(state: Mm30SessionState): void {
    for (let i = 0; i < 4; i++) {
      const ch = state.channels[i];
      if (ch) {
        this.setChannelState((i + 1) as Mm30ChannelNumber, ch, true);
      }
    }
    this.setAuxInLevel(state.auxInLevel);
    this.setEchoState(state.echo, true);
    this.setGraphicEqEnabled(state.graphicEqEnabled);
    this.graphicEq.setAllBands(state.graphicEqBandsDb, true);
    this.setMasterFader(state.masterFader);
    this.setPhonesLevel(state.phonesLevel);
  }
}
