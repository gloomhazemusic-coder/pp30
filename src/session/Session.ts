import { ImmutableSourceAssetMetadata, PROJECT_SAMPLE_RATE } from '../audio/AudioStandard';
import {
  ChannelBusAssignGroup,
  ChannelInputSelect,
  ChannelMonitorSource,
  FostexMeterMode,
  FostexPhonesSource,
  isExternalChannelInput,
  MachineId,
  MonitoringMode,
  RecordingMode,
  TrackRecordState,
} from '../machines/Machine';
import { DEFAULT_MACHINE_ID, isMachineDspImplemented, resolveMachineHardwareConfig } from '../machines/MachineRegistry';
import {
  createDefaultUniversalRoutingConfig,
  ensureThreeChannelInsertSlots,
} from '../routing/UniversalRoutingEngine';
import { UniversalRoutingGraphConfig } from '../routing/UniversalRoutingTypes';
import {
  createDefaultClarion5500SystemSessionExtension,
  createDefaultFostexX15SystemSessionExtension,
  createDefaultYamahaMt44SystemSessionExtension,
  MachineSessionExtensionMap,
  normalizeClarion5500SystemSessionExtension,
  normalizeFostexX15SystemSessionExtension,
  normalizeMachineSessionExtensions,
  normalizeYamahaMt44SystemSessionExtension,
} from './MachineSessionExtensions';
import { createInitialTrackStates, TrackState } from './Track';

export type TransportStateName =
  | 'STOP'
  | 'PLAY'
  | 'RECORD'
  | 'RECORD_READY'
  | 'RECORD_PAUSE'
  | 'PAUSE'
  | 'FAST_FORWARD'
  | 'REWIND'
  | 'ZERO_RETURN'
  | 'SEARCH_MEMORY'
  | 'STARTING'
  | 'DECELERATING'
  | 'BRAKING'
  | 'SETTLING';

export interface TransportSnapshot {
  state: TransportStateName;
  positionMeters: number;
  linearVelocityMetersPerSec: number;
  headEngagement: number; // 0..1 from DC control motor
  pitchFraction: number; // -0.15..+0.15
  zeroReferenceMeters: number;
  tapeSpeedIps?: 1.875 | 3.75;
  pitchEnabled?: boolean;
  memoryMeters?: number | null;
  zeroReturnMode?: 'stop' | 'play';
  rehearsalEnabled?: boolean;
}

export type { ChannelInputSelect, ChannelMonitorSource };
export { isExternalChannelInput };

export interface ChannelMixerState {
  id: 1 | 2 | 3 | 4 | 5 | 6;
  preampModelId?: MachineId; // Hardware PRE module (defaults to active machine)
  eqModelId?: MachineId; // Hardware EQ module (defaults to active machine)
  audioInputDeviceId?: string; // 'default', 'test-synth', or MediaDeviceInfo.deviceId
  audioInputChannel?: 1 | 2 | 3 | 4 | 5 | 6; // 1-based physical input channel on selected device
  inputSelect: ChannelInputSelect;
  recArmed?: boolean; // Independent per-channel record arming switch (undefined defaults to legacy bus/input-driven behavior)
  monitorEnabled?: boolean; // Independent per-channel monitor activation switch
  monitorSource?: ChannelMonitorSource; // 'channel' (Post-EQ ext) | 'input' (Direct IN)
  monitorLevel?: number; // 0..1 independent per-channel monitor volume
  trimDb: number; // 0..50 dB range
  lineBGain?: number; // 0..1 dedicated Line B gain control (Ch 5-6 on TASCAM 246)
  eqLowMidFreqHz: number; // 62..1500
  eqLowMidGainDb: number; // -15..+15 (clamped per machine: ±12 dB on 246, ±15 dB on 244)
  eqMidHighFreqHz: number; // 1000..8000
  eqMidHighGainDb: number; // -15..+15
  auxMode: 'pre' | 'off' | 'post';
  auxGain: number; // 0..1
  auxPan: number; // -1..+1
  aux2Mode?: 'pre' | 'off' | 'post';
  aux2Gain?: number; // 0..1 (EFF 2 / AUX 2-MON on TASCAM 246)
  aux2Pan?: number; // -1..+1
  fader: number; // 0..1
  pan: number; // -1..+1
  busLAssign: 'off' | 1 | 3;
  busRAssign: 'off' | 2 | 4;
  busAssignGroup?: ChannelBusAssignGroup; // Selector 1-2 / OFF / 3-4 (Fostex 250)
  directOutToRecordIn?: boolean; // Conexión directa DIRECT OUT -> RECORD IN (Fostex 250)
  monmixLevel?: number; // 0..1 control MONMIX independiente (Fostex 250)
  pgmAssign?: [boolean, boolean, boolean, boolean]; // 4 track assign buttons (PGM 1..4 on TASCAM 246)
  tapeCueGain: number; // 0..1
  tapeCuePan: number; // -1..+1
  mute?: boolean;
  solo?: boolean;
}

export interface MixerState {
  channels: ChannelMixerState[];
  masterFader: number;
  dbxGlobalEnabled: boolean;
  dbxTracks12Enabled?: boolean;
  dbxTracks34Enabled?: boolean;
  dbxTrack4SyncBypass?: boolean;
  dolbyCServiceBypass?: boolean; // Opcion avanzada de servicio únicamente (sin bypass frontal)
  auxIn1Level?: number; // 0..1 entrada auxiliar estéreo 1 (Fostex 250)
  auxIn2Level?: number; // 0..1 entrada auxiliar estéreo 2 (Fostex 250)
}

export interface SessionOperation {
  id: string;
  timestampIso: string;
  type: 'record' | 'punch-in' | 'bounce' | 'four-ch-rec' | 'insert-cassette' | 'export-mixdown';
  detail: string;
}

export interface LoopRangeState {
  enabled: boolean;
  inMeters: number | null;
  outMeters: number | null;
}

/**
 * Contrato común de sesión de C.A.S.E. independiente del modelo de portaestudio.
 * Las configuraciones específicas de arquitecturas modulares (p. ej. Yamaha MT44/MM30/PB44)
 * se almacenan en `machineExtensions` sin acoplar el núcleo a un único modelo histórico.
 */
export interface CaseSession {
  id: string;
  machineId: MachineId;
  cassetteId: string;
  sampleRate: number;
  tracks: [TrackState, TrackState, TrackState, TrackState];
  mixer: MixerState;
  transport: TransportSnapshot;
  loop?: LoopRangeState;
  recordingMode: RecordingMode;
  monitoringMode: MonitoringMode;
  trackRecStates?: [TrackRecordState, TrackRecordState, TrackRecordState, TrackRecordState];
  fostexPhonesSource?: FostexPhonesSource;
  fostexMeterMode?: FostexMeterMode;
  auxReturnGain?: number;
  auxLoopback?: boolean;
  phonesLevel?: number;
  universalRouting?: UniversalRoutingGraphConfig;
  sourceAssets?: Record<string, ImmutableSourceAssetMetadata>;
  /** Extensiones de persistencia específicas de cada máquina (desacopladas del núcleo 244). */
  machineExtensions?: MachineSessionExtensionMap;
  history: SessionOperation[];
  productionMetadata: {
    title: string;
    notes: string;
    createdAtIso: string;
    updatedAtIso: string;
  };
}

/** Alias de retrocompatibilidad para los módulos y tests existentes de C.A.S.E. */
export type Tascam244Session = CaseSession;

export function createInitialSessionForMachine(params: {
  id: string;
  cassetteId: string;
  machineId?: MachineId;
  sampleRate?: number;
  title?: string;
}): Tascam244Session {
  const resolved = resolveMachineHardwareConfig(params.machineId);
  const hw = resolved.hardwareConfig;

  const isShelvingEq = hw.equalizer.topology === 'two-band-shelving';
  const isFostexEq = hw.equalizer.topology === 'two-band-shelf-peak';
  const isBassTrebleEq = hw.equalizer.topology === 'two-band-bass-treble';
  const isSingleBandHighShelf = hw.equalizer.topology === 'single-band-high-shelf';
  const defaultLowHz =
    isShelvingEq || isBassTrebleEq
      ? hw.equalizer.lowShelfCornerHz?.value ?? 100
      : isFostexEq
      ? hw.equalizer.lowShelfCornerHz?.value ?? 300
      : isSingleBandHighShelf
      ? hw.equalizer.highShelfCornerHz?.value ?? 10000
      : Math.round((hw.equalizer.lowMidMinHz.value + hw.equalizer.lowMidMaxHz.value) / 2);
  const defaultHighHz =
    isShelvingEq || isBassTrebleEq
      ? hw.equalizer.highShelfCornerHz?.value ?? 10000
      : isFostexEq
      ? hw.equalizer.highPeakCenterHz?.value ?? 4000
      : isSingleBandHighShelf
      ? hw.equalizer.highShelfCornerHz?.value ?? 10000
      : Math.round((hw.equalizer.midHighMinHz.value + hw.equalizer.midHighMaxHz.value) / 2);

  const now = new Date().toISOString();
  const effectiveMachineId: MachineId = params.machineId
    ? resolved.resolvedMachineId
    : hw.identity.machineId;
  const channelCount = Math.max(2, Math.min(6, hw.controls.channelCount));
  const hasAux2 = (hw.controls.auxSendCount ?? 1) >= 2;
  const has4TrackButtons = (hw.controls.trackAssignButtonCount ?? 2) === 4;
  const isFostex250 = Boolean(hw.controls.hasTrackRecStateMachine);
  const is246Controls =
    Boolean(hw.controls.hasDualTapeSpeed) ||
    Boolean(hw.controls.hasLineBInputs) ||
    Boolean(hw.controls.hasRearDbxSwitches);

  const makeChannel = (id: 1 | 2 | 3 | 4 | 5 | 6): ChannelMixerState => ({
    id,
    preampModelId: effectiveMachineId,
    eqModelId: effectiveMachineId,
    audioInputDeviceId: 'default',
    audioInputChannel: (id % 2 === 0 ? 2 : 1) as 1 | 2,
    inputSelect: id > hw.controls.trackCount ? 'off' : 'tape',
    monitorEnabled: false,
    monitorSource: 'channel',
    monitorLevel: 0,
    trimDb: 0,
    ...(hw.controls.hasLineBInputs && id >= 5 ? { lineBGain: 0 } : {}),
    eqLowMidFreqHz: defaultLowHz,
    eqLowMidGainDb: 0,
    eqMidHighFreqHz: defaultHighHz,
    eqMidHighGainDb: 0,
    auxMode: isFostex250 ? 'post' : 'off',
    auxGain: 0,
    auxPan: 0,
    ...(hasAux2 ? { aux2Mode: 'off' as const, aux2Gain: 0, aux2Pan: 0 } : {}),
    fader: 0,
    pan: 0,
    busLAssign: 'off',
    busRAssign: 'off',
    ...(hw.controls.hasChannelBus12Off34Switch ? { busAssignGroup: 'off' as const } : {}),
    ...(hw.controls.hasDirectOutToRecordIn ? { directOutToRecordIn: false } : {}),
    ...(hw.controls.hasMonmixBus ? { monmixLevel: 0 } : {}),
    ...(has4TrackButtons ? { pgmAssign: [false, false, false, false] as [boolean, boolean, boolean, boolean] } : {}),
    tapeCueGain: 0,
    tapeCuePan: 0,
    mute: false,
    solo: false,
  });

  const channels: ChannelMixerState[] = [];
  for (let c = 1; c <= channelCount; c++) {
    channels.push(makeChannel(c as 1 | 2 | 3 | 4 | 5 | 6));
  }

  const dbxDefault =
    hw.noiseReduction.system === 'dbx-type-ii' && hw.noiseReduction.enabledByDefault;

  return {
    id: params.id,
    machineId: effectiveMachineId,
    cassetteId: params.cassetteId,
    sampleRate: params.sampleRate ?? PROJECT_SAMPLE_RATE,
    tracks: createInitialTrackStates(),
    mixer: {
      channels,
      masterFader: 0.7,
      dbxGlobalEnabled: dbxDefault,
      ...(hw.controls.hasDolbyCServiceBypassOnly ? { dolbyCServiceBypass: false } : {}),
      ...(hw.controls.hasDualAuxIn ? { auxIn1Level: 1, auxIn2Level: 1 } : {}),
      ...(hw.controls.hasRearDbxSwitches
        ? {
            dbxTracks12Enabled: dbxDefault,
            dbxTracks34Enabled: dbxDefault,
            dbxTrack4SyncBypass: false,
          }
        : {}),
    },
    transport: {
      state: 'STOP',
      positionMeters: 0,
      linearVelocityMetersPerSec: 0,
      headEngagement: 0,
      pitchFraction: 0,
      zeroReferenceMeters: 0,
      ...(is246Controls
        ? {
            tapeSpeedIps: (hw.tapeSpeed.nominalSpeedIps === 1.875 ? 1.875 : 3.75) as 1.875 | 3.75,
            pitchEnabled: true,
            memoryMeters: null,
            zeroReturnMode: 'stop' as const,
            rehearsalEnabled: false,
          }
        : {}),
    },
    loop: {
      enabled: false,
      inMeters: null,
      outMeters: null,
    },
    recordingMode: hw.recording.defaultMode,
    monitoringMode: 'remix',
    ...(isFostex250
      ? {
          trackRecStates: ['safe', 'safe', 'safe', 'safe'] as [
            TrackRecordState,
            TrackRecordState,
            TrackRecordState,
            TrackRecordState,
          ],
          fostexPhonesSource: 'monmix' as FostexPhonesSource,
          fostexMeterMode: 'recorder' as FostexMeterMode,
        }
      : {}),
    auxReturnGain: 0,
    auxLoopback: false,
    phonesLevel: 0,
    universalRouting: createDefaultUniversalRoutingConfig(hw.capabilities),
    sourceAssets: {},
    ...(effectiveMachineId === 'yamaha-mt44'
      ? (() => {
          const yExt = createDefaultYamahaMt44SystemSessionExtension();
          const rawMm30 = (yExt.mm30 ?? {}) as {
            channels?: Array<Record<string, unknown>>;
            masterFader?: number;
            phonesLevel?: number;
          };
          return {
            machineExtensions: {
              'yamaha-mt44': {
                ...yExt,
                mt44: {
                  ...yExt.mt44,
                  phonesLevel: 0,
                },
                mm30: {
                  ...rawMm30,
                  channels: Array.isArray(rawMm30.channels)
                    ? rawMm30.channels.map((ch) => ({
                        ...ch,
                        fader: 0,
                        eqLowMidFreqHz: defaultHighHz,
                        eqMidHighFreqHz: defaultHighHz,
                      }))
                    : rawMm30.channels,
                  masterFader: 0.7,
                  phonesLevel: 0,
                },
              },
            },
          };
        })()
      : effectiveMachineId === 'clarion-5500'
      ? {
          machineExtensions: {
            'clarion-5500': createDefaultClarion5500SystemSessionExtension(),
          },
        }
      : effectiveMachineId === 'fostex-x15'
      ? {
          machineExtensions: {
            'fostex-x15': createDefaultFostexX15SystemSessionExtension(),
          },
        }
      : {}),
    history: [],
    productionMetadata: {
      title: params.title ?? `Sesión ${hw.identity.shortName}`,
      notes: '',
      createdAtIso: now,
      updatedAtIso: now,
    },
  };
}

export function normalizeLoadedSession(
  rawSession: Omit<Tascam244Session, 'machineId'> & { machineId?: MachineId | null }
): Tascam244Session {
  const cloned = JSON.parse(JSON.stringify(rawSession)) as Tascam244Session & {
    machineId?: MachineId | null;
  };
  const requestedId =
    typeof cloned.machineId === 'string' && cloned.machineId.trim().length > 0
      ? cloned.machineId.trim()
      : DEFAULT_MACHINE_ID;
  const resolved = resolveMachineHardwareConfig(requestedId);
  const hw = resolved.hardwareConfig;

  const validMode = hw.recording.supportedModes.includes(cloned.recordingMode)
    ? cloned.recordingMode
    : hw.recording.defaultMode;
  const validDbx =
    hw.noiseReduction.system === 'dbx-type-ii'
      ? hw.noiseReduction.switchable
        ? Boolean(cloned.mixer?.dbxGlobalEnabled)
        : hw.noiseReduction.enabledByDefault
      : false;

  const targetChannelCount = Math.max(2, Math.min(6, hw.controls.channelCount));
  const hasAux2 = (hw.controls.auxSendCount ?? 1) >= 2;
  const has4TrackButtons = (hw.controls.trackAssignButtonCount ?? 2) === 4;
  const isFostex250 = Boolean(hw.controls.hasTrackRecStateMachine);
  const isShelvingEq = hw.equalizer.topology === 'two-band-shelving';
  const isBassTrebleEq = hw.equalizer.topology === 'two-band-bass-treble';
  const isFostexEq = hw.equalizer.topology === 'two-band-shelf-peak';
  const isSingleBandHighShelf = hw.equalizer.topology === 'single-band-high-shelf';
  const defaultLowHz =
    isShelvingEq || isBassTrebleEq
      ? hw.equalizer.lowShelfCornerHz?.value ?? 100
      : isFostexEq
      ? hw.equalizer.lowShelfCornerHz?.value ?? 300
      : isSingleBandHighShelf
      ? hw.equalizer.highShelfCornerHz?.value ?? 10000
      : Math.round((hw.equalizer.lowMidMinHz.value + hw.equalizer.lowMidMaxHz.value) / 2);
  const defaultHighHz =
    isShelvingEq || isBassTrebleEq
      ? hw.equalizer.highShelfCornerHz?.value ?? 10000
      : isFostexEq
      ? hw.equalizer.highPeakCenterHz?.value ?? 4000
      : isSingleBandHighShelf
      ? hw.equalizer.highShelfCornerHz?.value ?? 10000
      : Math.round((hw.equalizer.midHighMinHz.value + hw.equalizer.midHighMaxHz.value) / 2);

  const normalizeChannelEntry = (ch: Partial<ChannelMixerState>, idx: number): ChannelMixerState => {
    const chId = (idx + 1) as 1 | 2 | 3 | 4 | 5 | 6;
    const rawSelect = ch.inputSelect;
    const validSelect: ChannelInputSelect =
      rawSelect === 'line-b'
        ? hw.controls.hasLineBInputs && idx >= 4
          ? 'line-b'
          : 'line'
        : rawSelect === 'mic-line' ||
          rawSelect === 'line' ||
          rawSelect === 'off' ||
          rawSelect === 'tape'
        ? rawSelect === 'tape' && chId > hw.controls.trackCount
          ? 'off'
          : rawSelect
        : chId > hw.controls.trackCount
        ? 'off'
        : 'tape';

    const rawAudioIn = ch.audioInputChannel;
    const validAudioIn =
      rawAudioIn === 1 ||
      rawAudioIn === 2 ||
      rawAudioIn === 3 ||
      rawAudioIn === 4 ||
      rawAudioIn === 5 ||
      rawAudioIn === 6
        ? rawAudioIn
        : 1;

    const busLAssign = ch.busLAssign === 1 || ch.busLAssign === 3 ? ch.busLAssign : 'off';
    const busRAssign = ch.busRAssign === 2 || ch.busRAssign === 4 ? ch.busRAssign : 'off';
    const normalizedBusGroup: ChannelBusAssignGroup | undefined = hw.controls.hasChannelBus12Off34Switch
      ? ch.busAssignGroup === '1-2' || ch.busAssignGroup === '3-4' || ch.busAssignGroup === 'off'
        ? ch.busAssignGroup
        : busLAssign === 1 || busRAssign === 2
        ? '1-2'
        : busLAssign === 3 || busRAssign === 4
        ? '3-4'
        : 'off'
      : undefined;
    const normalizedPgm: [boolean, boolean, boolean, boolean] | undefined =
      Array.isArray(ch.pgmAssign) && ch.pgmAssign.length >= 4
        ? [Boolean(ch.pgmAssign[0]), Boolean(ch.pgmAssign[1]), Boolean(ch.pgmAssign[2]), Boolean(ch.pgmAssign[3])]
        : normalizedBusGroup
        ? normalizedBusGroup === '1-2'
          ? [true, true, false, false]
          : normalizedBusGroup === '3-4'
          ? [false, false, true, true]
          : [false, false, false, false]
        : has4TrackButtons
        ? [busLAssign === 1, busRAssign === 2, busLAssign === 3, busRAssign === 4]
        : undefined;

    return {
      id: chId,
      preampModelId:
        typeof ch.preampModelId === 'string' && isMachineDspImplemented(ch.preampModelId)
          ? ch.preampModelId
          : resolved.resolvedMachineId,
      eqModelId:
        typeof ch.eqModelId === 'string' && isMachineDspImplemented(ch.eqModelId)
          ? ch.eqModelId
          : resolved.resolvedMachineId,
      audioInputDeviceId:
        typeof ch.audioInputDeviceId === 'string' && ch.audioInputDeviceId.trim().length > 0
          ? ch.audioInputDeviceId.trim()
          : 'default',
      audioInputChannel: validAudioIn,
      inputSelect: validSelect,
      ...(typeof ch.recArmed === 'boolean' ? { recArmed: ch.recArmed } : {}),
      monitorEnabled: Boolean(ch.monitorEnabled),
      monitorSource: ch.monitorSource === 'input' ? 'input' : 'channel',
      monitorLevel:
        typeof ch.monitorLevel === 'number' && Number.isFinite(ch.monitorLevel)
          ? Math.max(0, Math.min(1, ch.monitorLevel))
          : 0,
      trimDb: typeof ch.trimDb === 'number' && Number.isFinite(ch.trimDb) ? ch.trimDb : 0,
      ...(hw.controls.hasLineBInputs && chId >= 5
        ? {
            lineBGain:
              typeof ch.lineBGain === 'number' && Number.isFinite(ch.lineBGain)
                ? Math.max(0, Math.min(1, ch.lineBGain))
                : 0,
          }
        : {}),
      eqLowMidFreqHz:
        typeof ch.eqLowMidFreqHz === 'number' && Number.isFinite(ch.eqLowMidFreqHz)
          ? ch.eqLowMidFreqHz
          : defaultLowHz,
      eqLowMidGainDb:
        typeof ch.eqLowMidGainDb === 'number' && Number.isFinite(ch.eqLowMidGainDb)
          ? ch.eqLowMidGainDb
          : 0,
      eqMidHighFreqHz:
        typeof ch.eqMidHighFreqHz === 'number' && Number.isFinite(ch.eqMidHighFreqHz)
          ? ch.eqMidHighFreqHz
          : defaultHighHz,
      eqMidHighGainDb:
        typeof ch.eqMidHighGainDb === 'number' && Number.isFinite(ch.eqMidHighGainDb)
          ? ch.eqMidHighGainDb
          : 0,
      auxMode: isFostex250
        ? 'post'
        : ch.auxMode === 'pre' || ch.auxMode === 'post'
        ? ch.auxMode
        : 'off',
      auxGain:
        typeof ch.auxGain === 'number' && Number.isFinite(ch.auxGain)
          ? Math.max(0, Math.min(1, ch.auxGain))
          : 0,
      auxPan:
        typeof ch.auxPan === 'number' && Number.isFinite(ch.auxPan)
          ? Math.max(-1, Math.min(1, ch.auxPan))
          : 0,
      ...(hasAux2
        ? {
            aux2Mode: ch.aux2Mode === 'pre' || ch.aux2Mode === 'post' ? ch.aux2Mode : 'off',
            aux2Gain:
              typeof ch.aux2Gain === 'number' && Number.isFinite(ch.aux2Gain)
                ? Math.max(0, Math.min(1, ch.aux2Gain))
                : 0,
            aux2Pan:
              typeof ch.aux2Pan === 'number' && Number.isFinite(ch.aux2Pan)
                ? Math.max(-1, Math.min(1, ch.aux2Pan))
                : 0,
          }
        : {}),
      fader:
        typeof ch.fader === 'number' && Number.isFinite(ch.fader)
          ? Math.max(0, Math.min(1, ch.fader))
          : 0,
      pan:
        typeof ch.pan === 'number' && Number.isFinite(ch.pan)
          ? Math.max(-1, Math.min(1, ch.pan))
          : 0,
      busLAssign,
      busRAssign,
      ...(normalizedBusGroup ? { busAssignGroup: normalizedBusGroup } : {}),
      ...(hw.controls.hasDirectOutToRecordIn
        ? { directOutToRecordIn: Boolean(ch.directOutToRecordIn) }
        : {}),
      ...(hw.controls.hasMonmixBus
        ? {
            monmixLevel:
              typeof ch.monmixLevel === 'number' && Number.isFinite(ch.monmixLevel)
                ? Math.max(0, Math.min(1, ch.monmixLevel))
                : typeof ch.tapeCueGain === 'number' && Number.isFinite(ch.tapeCueGain)
                ? Math.max(0, Math.min(1, ch.tapeCueGain))
                : 0,
          }
        : {}),
      ...(normalizedPgm ? { pgmAssign: normalizedPgm } : {}),
      tapeCueGain:
        typeof ch.tapeCueGain === 'number' && Number.isFinite(ch.tapeCueGain)
          ? Math.max(0, Math.min(1, ch.tapeCueGain))
          : 0,
      tapeCuePan:
        typeof ch.tapeCuePan === 'number' && Number.isFinite(ch.tapeCuePan)
          ? Math.max(-1, Math.min(1, ch.tapeCuePan))
          : 0,
      mute: Boolean(ch.mute),
      solo: Boolean(ch.solo),
    };
  };

  const rawChannels = Array.isArray(cloned.mixer?.channels) ? cloned.mixer.channels : [];
  const normalizedChannels: ChannelMixerState[] = [];
  for (let i = 0; i < targetChannelCount; i++) {
    normalizedChannels.push(normalizeChannelEntry(rawChannels[i] ?? {}, i));
  }

  const rawLoop = cloned.loop;
  const normalizedIn =
    rawLoop && typeof rawLoop.inMeters === 'number' && Number.isFinite(rawLoop.inMeters) && rawLoop.inMeters >= 0
      ? rawLoop.inMeters
      : null;
  const normalizedOut =
    rawLoop && typeof rawLoop.outMeters === 'number' && Number.isFinite(rawLoop.outMeters) && rawLoop.outMeters >= 0
      ? rawLoop.outMeters
      : null;
  const loopValidOnLoad =
    normalizedIn !== null && normalizedOut !== null && normalizedOut > normalizedIn;

  const rawMasterFader = cloned.mixer?.masterFader;
  const normalizedMasterFader =
    typeof rawMasterFader === 'number' && Number.isFinite(rawMasterFader)
      ? Math.max(0, Math.min(1, rawMasterFader))
      : 0.7;

  const is246Controls =
    Boolean(hw.controls.hasDualTapeSpeed) ||
    Boolean(hw.controls.hasLineBInputs) ||
    Boolean(hw.controls.hasRearDbxSwitches);

  const normalizedTransport: TransportSnapshot = {
    ...(cloned.transport ?? {
      state: 'STOP',
      positionMeters: 0,
      linearVelocityMetersPerSec: 0,
      headEngagement: 0,
      pitchFraction: 0,
      zeroReferenceMeters: 0,
    }),
    ...(is246Controls
      ? {
          tapeSpeedIps: cloned.transport?.tapeSpeedIps === 1.875 ? 1.875 : 3.75,
          pitchEnabled:
            cloned.transport?.pitchEnabled !== undefined ? Boolean(cloned.transport.pitchEnabled) : true,
          memoryMeters:
            typeof cloned.transport?.memoryMeters === 'number' &&
            Number.isFinite(cloned.transport.memoryMeters) &&
            cloned.transport.memoryMeters >= 0
              ? cloned.transport.memoryMeters
              : null,
          zeroReturnMode: cloned.transport?.zeroReturnMode === 'play' ? 'play' : 'stop',
          rehearsalEnabled: Boolean(cloned.transport?.rehearsalEnabled),
        }
      : {}),
  };

  const normalizeTrackRecState = (v: unknown): TrackRecordState =>
    v === 'record-ready' || v === 'record' ? v : 'safe';

  const normalizedTrackRecStates:
    | [TrackRecordState, TrackRecordState, TrackRecordState, TrackRecordState]
    | undefined = isFostex250
    ? [
        normalizeTrackRecState(cloned.trackRecStates?.[0]),
        normalizeTrackRecState(cloned.trackRecStates?.[1]),
        normalizeTrackRecState(cloned.trackRecStates?.[2]),
        normalizeTrackRecState(cloned.trackRecStates?.[3]),
      ]
    : undefined;

  const normalizedPhonesSource: FostexPhonesSource | undefined = isFostex250
    ? cloned.fostexPhonesSource === 'bus-1' ||
      cloned.fostexPhonesSource === 'bus-2' ||
      cloned.fostexPhonesSource === 'bus-3' ||
      cloned.fostexPhonesSource === 'bus-4' ||
      cloned.fostexPhonesSource === 'off'
      ? cloned.fostexPhonesSource
      : 'monmix'
    : undefined;

  const normalizedMeterMode: FostexMeterMode | undefined = isFostex250
    ? cloned.fostexMeterMode === 'mixer'
      ? 'mixer'
      : 'recorder'
    : undefined;

  return {
    ...cloned,
    machineId: requestedId,
    sampleRate: cloned.sampleRate || PROJECT_SAMPLE_RATE,
    recordingMode: validMode,
    transport: normalizedTransport,
    ...(normalizedTrackRecStates ? { trackRecStates: normalizedTrackRecStates } : {}),
    ...(normalizedPhonesSource ? { fostexPhonesSource: normalizedPhonesSource } : {}),
    ...(normalizedMeterMode ? { fostexMeterMode: normalizedMeterMode } : {}),
    loop: {
      enabled: Boolean(rawLoop?.enabled) && loopValidOnLoad,
      inMeters: normalizedIn,
      outMeters: normalizedOut,
    },
    auxReturnGain:
      typeof cloned.auxReturnGain === 'number' && Number.isFinite(cloned.auxReturnGain)
        ? Math.max(0, Math.min(1, cloned.auxReturnGain))
        : 0,
    auxLoopback: Boolean(cloned.auxLoopback),
    phonesLevel:
      typeof cloned.phonesLevel === 'number' && Number.isFinite(cloned.phonesLevel)
        ? Math.max(0, Math.min(1, cloned.phonesLevel))
        : 0,
    mixer: {
      ...cloned.mixer,
      channels: normalizedChannels,
      masterFader: normalizedMasterFader,
      dbxGlobalEnabled: validDbx,
      ...(hw.controls.hasDolbyCServiceBypassOnly
        ? { dolbyCServiceBypass: Boolean(cloned.mixer?.dolbyCServiceBypass) }
        : {}),
      ...(hw.controls.hasDualAuxIn
        ? {
            auxIn1Level:
              typeof cloned.mixer?.auxIn1Level === 'number' && Number.isFinite(cloned.mixer.auxIn1Level)
                ? Math.max(0, Math.min(1, cloned.mixer.auxIn1Level))
                : 1,
            auxIn2Level:
              typeof cloned.mixer?.auxIn2Level === 'number' && Number.isFinite(cloned.mixer.auxIn2Level)
                ? Math.max(0, Math.min(1, cloned.mixer.auxIn2Level))
                : 1,
          }
        : {}),
      ...(hw.controls.hasRearDbxSwitches
        ? {
            dbxTracks12Enabled:
              cloned.mixer?.dbxTracks12Enabled !== undefined
                ? Boolean(cloned.mixer.dbxTracks12Enabled)
                : validDbx,
            dbxTracks34Enabled:
              cloned.mixer?.dbxTracks34Enabled !== undefined
                ? Boolean(cloned.mixer.dbxTracks34Enabled)
                : validDbx,
            dbxTrack4SyncBypass: Boolean(cloned.mixer?.dbxTrack4SyncBypass),
          }
        : {}),
    },
    universalRouting: ensureThreeChannelInsertSlots(
      cloned.universalRouting ?? createDefaultUniversalRoutingConfig(hw.capabilities),
      hw.capabilities
    ),
    ...(cloned.machineExtensions !== undefined ||
    requestedId === 'yamaha-mt44' ||
    requestedId === 'clarion-5500' ||
    requestedId === 'fostex-x15'
      ? {
          machineExtensions: {
            ...(normalizeMachineSessionExtensions(cloned.machineExtensions) ?? {}),
            ...(requestedId === 'yamaha-mt44'
              ? {
                  'yamaha-mt44': normalizeYamahaMt44SystemSessionExtension(
                    cloned.machineExtensions?.['yamaha-mt44']
                  ),
                }
              : {}),
            ...(requestedId === 'clarion-5500'
              ? {
                  'clarion-5500': normalizeClarion5500SystemSessionExtension(
                    cloned.machineExtensions?.['clarion-5500']
                  ),
                }
              : {}),
            ...(requestedId === 'fostex-x15'
              ? {
                  'fostex-x15': normalizeFostexX15SystemSessionExtension(
                    cloned.machineExtensions?.['fostex-x15']
                  ),
                }
              : {}),
          },
        }
      : {}),
  };
}

export function createInitialTascam244Session(params: {
  id: string;
  cassetteId: string;
  sampleRate?: number;
  title?: string;
}): Tascam244Session {
  return createInitialSessionForMachine({
    ...params,
    machineId: DEFAULT_MACHINE_ID,
    title: params.title ?? 'Sesión CATSAM 244',
  });
}
