import { PROJECT_SAMPLE_RATE, StreamingCubicResampler } from '../audio/AudioStandard';
import { SparseTapeMedium, TAPE_CHUNK_SAMPLES, TapeDefect } from '../cassette/Cassette';
import { getCassettePhysicalLengthMetersForFormat } from '../cassette/CassetteFormat';
import {
  base64ToFloat32,
  SerializedSparseChunk,
} from '../cassette/CassetteLibrary';
import { UniversalProcessorType } from '../dsp/effects/UniversalProcessorCatalog';
import { TapeFormulationId } from '../dsp/tape/TapeProfiles';
import {
  createIdleTelemetrySnapshot,
  KernelTelemetrySnapshot,
  Tascam244DspKernel,
} from '../dsp/tape/TapeCoreKernel';
import {
  FostexMeterMode,
  FostexPhonesSource,
  MachineId,
  MonitoringMode,
  RecordingMode,
  TrackRecordState,
} from '../machines/Machine';
import type { PortastudioHardwareConfig } from '../machines/MachineHardwareConfig';
import { resolveMachineHardwareConfig } from '../machines/MachineRegistry';
import type { YamahaMt44SystemSessionExtension } from '../machines/yamahaMt44/YamahaMt44Types';
import { AccessInsertType } from '../mixer/Channel';
import { UniversalRoutingGraphConfig, SendInsertTap } from '../routing/UniversalRoutingTypes';
import { ChannelMixerState, TransportSnapshot } from '../session/Session';
import {
  copyTransportSnapshot,
  extractTransportControls,
  TransportEngine,
  transportSnapshotsEqual,
} from './TransportEngine';

import type { Clarion5500SystemSessionExtension } from '../machines/clarion5500/Clarion5500Types';
import type { ClarionStereoDeckCommand } from '../machines/clarion5500/Clarion5500System';
import type { FostexX15SystemSessionExtension } from '../machines/fostexX15/FostexX15Types';

export interface WorkletTapeChunk {
  trackIndex: number;
  chunkId: number;
  data: Float32Array;
  deck?: 'primary' | 'secondary';
}

export type WorkletInboundMessage =
  | {
      type: 'initState';
      machineId?: MachineId;
      totalLengthMeters: number;
      channels: ChannelMixerState[];
      recordingMode: RecordingMode;
      monitoringMode: MonitoringMode;
      dbxEnabled: boolean;
      dbxTracks12Enabled?: boolean;
      dbxTracks34Enabled?: boolean;
      dbxTrack4SyncBypass?: boolean;
      dolbyCServiceBypass?: boolean;
      fostexTrackRecStates?: TrackRecordState[];
      fostexPhonesSource?: FostexPhonesSource;
      fostexMeterMode?: FostexMeterMode;
      fostexAuxInLevels?: [number, number];
      masterFader: number;
      auxReturnGain: number;
      auxLoopback: boolean;
      phonesLevel: number;
      availablePhysicalInputs: number;
      cassetteProfile: {
        formulationId: TapeFormulationId;
        biasOffset: number;
        coercivityRetention: number;
        defects: TapeDefect[];
      };
      transportSnapshot: TransportSnapshot;
      loop?: { enabled: boolean; inMeters: number | null; outMeters: number | null };
      universalRouting: UniversalRoutingGraphConfig;
      yamahaMt44Extension?: YamahaMt44SystemSessionExtension;
      clarion5500Extension?: Clarion5500SystemSessionExtension;
      fostexX15Extension?: FostexX15SystemSessionExtension;
      secondaryCassette?: {
        totalLengthMeters: number;
        nominalSpeedMetersPerSec: number;
        coercivityRetention?: number;
        defects?: TapeDefect[];
        chunks?: SerializedSparseChunk[];
        binaryChunks?: WorkletTapeChunk[];
      };
      secondaryCassetteProfile?: {
        coercivityRetention: number;
        defects: TapeDefect[];
      };
      preserveTape?: boolean;
      chunks?: SerializedSparseChunk[];
      binaryChunks?: WorkletTapeChunk[];
    }
  | { type: 'play' }
  | { type: 'stop' }
  | { type: 'pause' }
  | { type: 'record' }
  | { type: 'recordReady' }
  | { type: 'rewind' }
  | { type: 'fastForward' }
  | { type: 'zeroReturn' }
  | { type: 'zeroReturnMode'; value: 'stop' | 'play' }
  | { type: 'searchMemory' }
  | { type: 'memoryMeters'; value: number | null }
  | { type: 'rehearsal'; value: boolean }
  | { type: 'tapeSpeed'; value: 1.875 | 3.75 }
  | { type: 'pitchEnabled'; value: boolean }
  | { type: 'resetZeroCounter' }
  | { type: 'punchOutToPlay' }
  | { type: 'restoreTransport'; snapshot: TransportSnapshot }
  | { type: 'loop'; enabled: boolean; inMeters: number | null; outMeters: number | null }
  | { type: 'pitch'; value: number }
  | { type: 'channel'; index: number; params: ChannelMixerState; immediate?: boolean }
  | { type: 'masterFader'; value: number; immediate?: boolean }
  | { type: 'dbx'; value: boolean }
  | { type: 'dbxSwitches'; tracks12: boolean; tracks34: boolean; track4SyncBypass: boolean }
  | { type: 'dolbyCServiceBypass'; value: boolean }
  | { type: 'fostexTrackRecStates'; states: TrackRecordState[] }
  | { type: 'fostexPhonesSource'; value: FostexPhonesSource }
  | { type: 'fostexMeterMode'; value: FostexMeterMode }
  | { type: 'fostexAuxInLevels'; auxIn1: number; auxIn2: number; immediate?: boolean }
  | { type: 'yamahaMt44Extension'; extension: YamahaMt44SystemSessionExtension }
  | { type: 'clarion5500Extension'; extension: Clarion5500SystemSessionExtension }
  | { type: 'fostexX15Extension'; extension: FostexX15SystemSessionExtension; immediate?: boolean }
  | {
      type: 'clarionStereoDeckCommand';
      command: ClarionStereoDeckCommand;
      value?: number;
    }
  | { type: 'monitoring'; value: MonitoringMode }
  | { type: 'recordingMode'; value: RecordingMode }
  | { type: 'auxReturn'; value: number; immediate?: boolean }
  | { type: 'auxLoopback'; value: boolean }
  | { type: 'phonesLevel'; value: number; immediate?: boolean }
  | { type: 'availablePhysicalInputs'; value: number }
  | {
      type: 'cassetteProfile';
      formulationId: TapeFormulationId;
      biasOffset: number;
      coercivityRetention: number;
      defects: TapeDefect[];
    }
  | {
      type: 'secondaryCassetteProfile';
      coercivityRetention: number;
      defects: TapeDefect[];
    }
  | { type: 'accessInsert'; index: number; insert: AccessInsertType | UniversalProcessorType }
  | { type: 'universalRouting'; config: UniversalRoutingGraphConfig; immediate?: boolean }
  | {
      type: 'routingSlotParams';
      slotId: string;
      params: Record<string, number>;
      bypassed?: boolean;
      immediate?: boolean;
    }
  | {
      type: 'setInspectedReelTapeSlot';
      slotId: string | null;
    }
  | {
      type: 'routingConnParams';
      connId: string;
      patch: {
        enabled?: boolean;
        gain?: number;
        pan?: number;
        preFader?: boolean;
        insertTap?: SendInsertTap;
        chainBypassed?: boolean;
      };
    }
  | {
      type: 'routingReturnState';
      retId: string;
      patch: {
        volume?: number;
        pan?: number;
        mute?: boolean;
        solo?: boolean;
        chainBypassed?: boolean;
      };
    }
  | {
      type: 'routingBusState';
      busId: string;
      patch: {
        gain?: number;
        pan?: number;
        muted?: boolean;
        chainBypassed?: boolean;
      };
    }
  | {
      type: 'loadTapeChunks';
      totalLengthMeters: number;
      chunks?: SerializedSparseChunk[];
      binaryChunks?: WorkletTapeChunk[];
      replaceExisting?: boolean;
      deck?: 'primary' | 'secondary';
      nominalSpeedMetersPerSec?: number;
    }
  | {
      type: 'eraseTrackRange';
      trackIndex: number;
      startSample: number;
      endSample: number;
      residualAttenuation?: number;
      deck?: 'primary' | 'secondary';
    }
  | { type: 'requestTapeSync'; requestId?: string; full?: boolean; deck?: 'primary' | 'secondary' }
  | { type: 'setMachine'; machineId: MachineId }
  | { type: 'injectTestError'; message?: string }
  | { type: 'dispose' };

export type WorkletOutboundMessage =
  | {
      type: 'ready';
      deviceSampleRate: number;
      projectSampleRate: number;
      machineId: MachineId;
    }
  | {
      type: 'telemetry';
      telemetry: KernelTelemetrySnapshot;
      transport: TransportSnapshot;
      errorCount: number;
      processedSamples: number;
    }
  | {
      type: 'tapeSync';
      requestId?: string;
      chunks?: SerializedSparseChunk[];
      binaryChunks?: WorkletTapeChunk[];
      transport: TransportSnapshot;
      deck?: 'primary' | 'secondary';
    }
  | {
      type: 'error';
      message: string;
      errorCount: number;
      recovered: boolean;
    };

const MAX_WORKLET_INPUT_CHANNELS = 6;
const INITIAL_SCRATCH_CAP = 8192;
const INPUT_QUEUE_CAP = 16384;
const INPUT_QUEUE_MASK = INPUT_QUEUE_CAP - 1;

/**
 * Pure, DOM-free AudioWorklet DSP host running Tascam244DspKernel at 48,000 Hz canonical
 * project sample rate with zero-allocation per-block execution, automatic conversion from/to
 * arbitrary physical device sample rates, error isolation/recovery, and throttled telemetry.
 */
export class WorkletProcessorCore {
  public readonly deviceSampleRate: number;
  public readonly projectSampleRate: number = PROJECT_SAMPLE_RATE;

  private hardwareConfig: PortastudioHardwareConfig;
  private tape: SparseTapeMedium;
  private secondaryTape: SparseTapeMedium | null = null;
  private transport: TransportEngine;
  private kernel: Tascam244DspKernel;
  private readonly postOutbound: (msg: WorkletOutboundMessage) => void;

  private disposed = false;
  private errorCount = 0;
  private totalDeviceSamplesProcessed = 0;
  private samplesSinceLastTelemetry = 0;
  private readonly telemetryIntervalSamples: number;
  private simulatedErrorMessage: string | null = null;

  // Resamplers (identity zero-copy when deviceSampleRate === 48000)
  private readonly isIdentityRate: boolean;
  private readonly inResamplers: StreamingCubicResampler[];
  private readonly outResamplerL: StreamingCubicResampler;
  private readonly outResamplerR: StreamingCubicResampler;

  // Pre-allocated audio scratch buffers (0 heap allocations in steady-state process loop)
  private scratchCap = INITIAL_SCRATCH_CAP;
  private resampIn: Float32Array[];
  private identityInScratch: Float32Array[];
  private kernelOutL: Float32Array;
  private kernelOutR: Float32Array;
  private kernelLineOutL: Float32Array;
  private kernelLineOutR: Float32Array;
  private emptyIn: Float32Array;
  private readonly inQueue: Float32Array[];
  private readonly inRingReadIdx: number[] = [0, 0, 0, 0, 0, 0];
  private readonly inRingCount: number[] = [2, 2, 2, 2, 2, 2];

  // Track dirty tape chunks during RECORD so tape syncs on punch-out/stop without scanning full cassette
  private wasRecording = false;
  private wasSecondaryRecording = false;
  private fostexAnyTrackRec = false;
  private clarionPunchInRec = false;
  private yamahaHotPunchRec = false;
  private readonly dirtyChunkFlags: [Set<number>, Set<number>, Set<number>, Set<number>] = [
    new Set(),
    new Set(),
    new Set(),
    new Set(),
  ];
  private readonly dirtySecondaryChunkFlags: [Set<number>, Set<number>] = [
    new Set(),
    new Set(),
  ];

  // Reusable telemetry payload shell
  private readonly telemetryMsg: Extract<WorkletOutboundMessage, { type: 'telemetry' }>;
  private sentIdleZeroTelemetry = false;
  private lastSentErrorCount = -1;
  private readonly lastSentIdleTransport: TransportSnapshot = {
    state: 'STOP',
    positionMeters: -1,
    linearVelocityMetersPerSec: 0,
    headEngagement: 0,
    pitchFraction: 0,
    zeroReferenceMeters: 0,
  };

  constructor(
    deviceSampleRate: number,
    postOutbound: (msg: WorkletOutboundMessage) => void,
    initialLengthMeters?: number,
    machineId?: MachineId
  ) {
    this.deviceSampleRate = Math.max(8000, deviceSampleRate || PROJECT_SAMPLE_RATE);
    this.postOutbound = postOutbound;
    this.isIdentityRate = Math.abs(this.deviceSampleRate - this.projectSampleRate) < 0.5;
    this.telemetryIntervalSamples = Math.max(512, Math.floor(this.deviceSampleRate / 30)); // ~30 Hz UI cadence
    this.hardwareConfig = resolveMachineHardwareConfig(machineId).hardwareConfig;

    const resolvedLengthMeters =
      initialLengthMeters ??
      getCassettePhysicalLengthMetersForFormat(
        this.hardwareConfig.cassette.defaultLengthCode,
        this.hardwareConfig.cassette.defaultFormatSpec
      );

    this.tape = new SparseTapeMedium(
      resolvedLengthMeters,
      this.hardwareConfig.cassette.defaultFormatSpec.nominalSpeedMetersPerSec,
      this.projectSampleRate
    );
    if (this.hardwareConfig.controls.hasSecondaryStereoDeck) {
      this.secondaryTape = new SparseTapeMedium(85.725, 0.047625, this.projectSampleRate);
    }
    this.transport = new TransportEngine(
      resolvedLengthMeters,
      this.hardwareConfig.transport,
      this.hardwareConfig.cassette.defaultFormatSpec,
      extractTransportControls(this.hardwareConfig.controls)
    );
    this.kernel = new Tascam244DspKernel(
      this.projectSampleRate,
      this.tape,
      this.transport,
      this.hardwareConfig,
      this.secondaryTape
    );

    this.inResamplers = [];
    this.resampIn = [];
    this.inQueue = [];
    for (let i = 0; i < MAX_WORKLET_INPUT_CHANNELS; i++) {
      this.inResamplers.push(new StreamingCubicResampler(this.deviceSampleRate, this.projectSampleRate));
      this.resampIn.push(new Float32Array(this.scratchCap));
      this.inQueue.push(new Float32Array(INPUT_QUEUE_CAP));
    }
    this.outResamplerL = new StreamingCubicResampler(this.projectSampleRate, this.deviceSampleRate);
    this.outResamplerR = new StreamingCubicResampler(this.projectSampleRate, this.deviceSampleRate);

    this.kernelOutL = new Float32Array(this.scratchCap);
    this.kernelOutR = new Float32Array(this.scratchCap);
    this.kernelLineOutL = new Float32Array(this.scratchCap);
    this.kernelLineOutR = new Float32Array(this.scratchCap);
    this.emptyIn = new Float32Array(this.scratchCap);
    this.identityInScratch = [
      this.emptyIn,
      this.emptyIn,
      this.emptyIn,
      this.emptyIn,
      this.emptyIn,
      this.emptyIn,
    ];

    this.telemetryMsg = {
      type: 'telemetry',
      telemetry: this.kernel.getTelemetrySnapshot(),
      transport: this.transport.getSnapshot(),
      errorCount: 0,
      processedSamples: 0,
    };

    this.postOutbound({
      type: 'ready',
      deviceSampleRate: this.deviceSampleRate,
      projectSampleRate: this.projectSampleRate,
      machineId: this.hardwareConfig.identity.machineId,
    });
  }

  public getHardwareConfig(): PortastudioHardwareConfig {
    return this.hardwareConfig;
  }

  public getKernel(): Tascam244DspKernel {
    return this.kernel;
  }

  public getTransport(): TransportEngine {
    return this.transport;
  }

  public getTape(): SparseTapeMedium {
    return this.tape;
  }

  public getErrorCount(): number {
    return this.errorCount;
  }

  public isDisposed(): boolean {
    return this.disposed;
  }

  private ensureScratchCapacity(needed: number): void {
    if (needed <= this.scratchCap) return;
    this.scratchCap = Math.max(needed * 2, this.scratchCap * 2);
    for (let i = 0; i < MAX_WORKLET_INPUT_CHANNELS; i++) {
      this.resampIn[i] = new Float32Array(this.scratchCap);
    }
    this.kernelOutL = new Float32Array(this.scratchCap);
    this.kernelOutR = new Float32Array(this.scratchCap);
    this.kernelLineOutL = new Float32Array(this.scratchCap);
    this.kernelLineOutR = new Float32Array(this.scratchCap);
    this.emptyIn = new Float32Array(this.scratchCap);
  }

  public getSecondaryTape(): SparseTapeMedium | null {
    return this.secondaryTape;
  }

  private writeIncomingChunksTo(
    targetTape: SparseTapeMedium,
    chunks: readonly SerializedSparseChunk[] | undefined,
    binaryChunks: readonly WorkletTapeChunk[] | undefined
  ): void {
    if (binaryChunks && binaryChunks.length > 0) {
      for (let i = 0; i < binaryChunks.length; i++) {
        const c = binaryChunks[i];
        targetTape.writeOwnedChunk(c.trackIndex, c.chunkId, c.data);
      }
    }
    if (chunks && chunks.length > 0) {
      for (let i = 0; i < chunks.length; i++) {
        const c = chunks[i];
        const data = base64ToFloat32(c.base64Float32);
        targetTape.writeOwnedChunk(c.trackIndex, c.chunkId, data);
      }
    }
  }

  private applyChunksToTape(
    totalLengthMeters: number,
    chunks: readonly SerializedSparseChunk[] | undefined,
    binaryChunks: readonly WorkletTapeChunk[] | undefined,
    replaceExisting: boolean,
    deck: 'primary' | 'secondary' = 'primary',
    nominalSpeedMetersPerSec?: number
  ): void {
    if (deck === 'secondary') {
      if (replaceExisting || !this.secondaryTape) {
        this.secondaryTape = new SparseTapeMedium(
          totalLengthMeters,
          nominalSpeedMetersPerSec ?? 0.047625,
          this.projectSampleRate
        );
        const prevConfig = this.kernel.getUniversalRoutingConfig();
        this.kernel = new Tascam244DspKernel(
          this.projectSampleRate,
          this.tape,
          this.transport,
          this.hardwareConfig,
          this.secondaryTape
        );
        this.kernel.setUniversalRoutingConfig(prevConfig, true);
      }
      this.writeIncomingChunksTo(this.secondaryTape, chunks, binaryChunks);
      return;
    }

    if (replaceExisting) {
      this.tape = new SparseTapeMedium(
        totalLengthMeters,
        this.hardwareConfig.cassette.defaultFormatSpec.nominalSpeedMetersPerSec,
        this.projectSampleRate
      );
      this.transport = new TransportEngine(
        totalLengthMeters,
        this.hardwareConfig.transport,
        this.hardwareConfig.cassette.defaultFormatSpec,
        extractTransportControls(this.hardwareConfig.controls)
      );
      const prevConfig = this.kernel.getUniversalRoutingConfig();
      this.kernel = new Tascam244DspKernel(
        this.projectSampleRate,
        this.tape,
        this.transport,
        this.hardwareConfig,
        this.secondaryTape
      );
      this.kernel.setUniversalRoutingConfig(prevConfig, true);
    }
    this.writeIncomingChunksTo(this.tape, chunks, binaryChunks);
  }

  private extractBinaryChunksFrom(
    sourceTape: SparseTapeMedium,
    keys: ReadonlyArray<{ trackIndex: number; chunkId: number }>,
    deck: 'primary' | 'secondary' = 'primary'
  ): WorkletTapeChunk[] {
    const out: WorkletTapeChunk[] = [];
    for (const k of keys) {
      const start = k.chunkId * TAPE_CHUNK_SAMPLES;
      if (start >= sourceTape.totalSamplesPerTrack) continue;
      const len = Math.min(TAPE_CHUNK_SAMPLES, sourceTape.totalSamplesPerTrack - start);
      const data = new Float32Array(len);
      sourceTape.readBlock(k.trackIndex, start, data, len);
      out.push({ trackIndex: k.trackIndex, chunkId: k.chunkId, data, deck });
    }
    return out;
  }

  private flushDirtyChunks(
    requestId?: string,
    forceFull = false,
    deck: 'primary' | 'secondary' = 'primary'
  ): void {
    if (deck === 'secondary') {
      if (!this.secondaryTape) {
        this.postOutbound({
          type: 'tapeSync',
          requestId,
          binaryChunks: [],
          transport: this.transport.getSnapshot(),
          deck: 'secondary',
        });
        return;
      }
      const keys: Array<{ trackIndex: number; chunkId: number }> = [];
      for (let t = 0; t < 2; t++) {
        if (forceFull) {
          for (const chunkId of this.secondaryTape.getAllocatedChunkIds(t)) {
            keys.push({ trackIndex: t, chunkId });
          }
        } else {
          for (const chunkId of this.dirtySecondaryChunkFlags[t]) {
            keys.push({ trackIndex: t, chunkId });
          }
          this.dirtySecondaryChunkFlags[t].clear();
        }
      }
      const binaryChunks = this.extractBinaryChunksFrom(this.secondaryTape, keys, 'secondary');
      this.postOutbound({
        type: 'tapeSync',
        requestId,
        binaryChunks,
        transport: this.transport.getSnapshot(),
        deck: 'secondary',
      });
      return;
    }

    let binaryChunks: WorkletTapeChunk[];
    if (forceFull) {
      const keys: Array<{ trackIndex: number; chunkId: number }> = [];
      for (let t = 0; t < 4; t++) {
        for (const chunkId of this.tape.getAllocatedChunkIds(t)) {
          keys.push({ trackIndex: t, chunkId });
        }
      }
      binaryChunks = this.extractBinaryChunksFrom(this.tape, keys, 'primary');
    } else {
      const keys: Array<{ trackIndex: number; chunkId: number }> = [];
      for (let t = 0; t < 4; t++) {
        for (const chunkId of this.dirtyChunkFlags[t]) {
          keys.push({ trackIndex: t, chunkId });
        }
        this.dirtyChunkFlags[t].clear();
      }
      binaryChunks = this.extractBinaryChunksFrom(this.tape, keys, 'primary');
    }

    this.postOutbound({
      type: 'tapeSync',
      requestId,
      binaryChunks,
      transport: this.transport.getSnapshot(),
      deck: 'primary',
    });
  }

  public handleMessage(msg: WorkletInboundMessage | unknown): void {
    if (!msg || typeof msg !== 'object') return;
    const m = msg as WorkletInboundMessage;

    try {
      switch (m.type) {
        case 'dispose':
          this.disposed = true;
          this.kernel.resetAllDspStates();
          return;

        case 'injectTestError':
          this.simulatedErrorMessage = m.message ?? 'Simulated AudioWorklet DSP fault';
          return;

        case 'setMachine': {
          this.hardwareConfig = resolveMachineHardwareConfig(m.machineId).hardwareConfig;
          const totalLen = getCassettePhysicalLengthMetersForFormat(
            this.hardwareConfig.cassette.defaultLengthCode,
            this.hardwareConfig.cassette.defaultFormatSpec
          );
          this.tape = new SparseTapeMedium(
            totalLen,
            this.hardwareConfig.cassette.defaultFormatSpec.nominalSpeedMetersPerSec,
            this.projectSampleRate
          );
          this.secondaryTape = this.hardwareConfig.controls.hasSecondaryStereoDeck
            ? new SparseTapeMedium(85.725, 0.047625, this.projectSampleRate)
            : null;
          this.dirtySecondaryChunkFlags[0].clear();
          this.dirtySecondaryChunkFlags[1].clear();
          this.transport = new TransportEngine(
            totalLen,
            this.hardwareConfig.transport,
            this.hardwareConfig.cassette.defaultFormatSpec,
            extractTransportControls(this.hardwareConfig.controls)
          );
          this.kernel = new Tascam244DspKernel(
            this.projectSampleRate,
            this.tape,
            this.transport,
            this.hardwareConfig,
            this.secondaryTape
          );
          this.telemetryMsg.telemetry = createIdleTelemetrySnapshot(this.kernel.channelCount);
          this.sentIdleZeroTelemetry = false;
          return;
        }

        case 'initState': {
          const sameMachine =
            m.machineId === undefined || m.machineId === this.hardwareConfig.identity.machineId;
          if (m.machineId !== undefined) {
            this.hardwareConfig = resolveMachineHardwareConfig(m.machineId).hardwareConfig;
          }
          if (!(m.preserveTape && sameMachine)) {
            this.tape = new SparseTapeMedium(
              m.totalLengthMeters,
              this.hardwareConfig.cassette.defaultFormatSpec.nominalSpeedMetersPerSec,
              this.projectSampleRate
            );
            if (m.binaryChunks && m.binaryChunks.length > 0) {
              this.writeIncomingChunksTo(this.tape, undefined, m.binaryChunks);
            } else if (m.chunks && m.chunks.length > 0) {
              this.writeIncomingChunksTo(this.tape, m.chunks, undefined);
            }
            if (this.hardwareConfig.controls.hasSecondaryStereoDeck) {
              const secLen = m.secondaryCassette?.totalLengthMeters ?? 85.725;
              const secSpeed = m.secondaryCassette?.nominalSpeedMetersPerSec ?? 0.047625;
              this.secondaryTape = new SparseTapeMedium(secLen, secSpeed, this.projectSampleRate);
              if (m.secondaryCassette) {
                this.writeIncomingChunksTo(
                  this.secondaryTape,
                  m.secondaryCassette.chunks,
                  m.secondaryCassette.binaryChunks
                );
              }
            } else {
              this.secondaryTape = null;
            }
            this.dirtySecondaryChunkFlags[0].clear();
            this.dirtySecondaryChunkFlags[1].clear();
            this.transport = new TransportEngine(
              m.totalLengthMeters,
              this.hardwareConfig.transport,
              this.hardwareConfig.cassette.defaultFormatSpec,
              extractTransportControls(this.hardwareConfig.controls)
            );
            this.kernel = new Tascam244DspKernel(
              this.projectSampleRate,
              this.tape,
              this.transport,
              this.hardwareConfig,
              this.secondaryTape
            );
            this.telemetryMsg.telemetry = createIdleTelemetrySnapshot(this.kernel.channelCount);
            for (let i = 0; i < MAX_WORKLET_INPUT_CHANNELS; i++) {
              this.inResamplers[i].reset();
            }
            for (let i = 0; i < 4; i++) {
              this.dirtyChunkFlags[i].clear();
            }
            this.outResamplerL.reset();
            this.outResamplerR.reset();
          }
          this.transport.restoreSnapshot(m.transportSnapshot);
          if (m.loop) {
            this.transport.setLoopConfig(m.loop.enabled, m.loop.inMeters, m.loop.outMeters);
          }
          this.kernel.setRecordingMode(m.recordingMode);
          this.kernel.setMonitoringMode(m.monitoringMode);
          this.kernel.setDbxEnabled(m.dbxEnabled);
          this.kernel.setDbxTrackSwitches(
            m.dbxTracks12Enabled ?? true,
            m.dbxTracks34Enabled ?? true,
            m.dbxTrack4SyncBypass ?? false
          );
          this.kernel.setDolbyCServiceBypass(Boolean(m.dolbyCServiceBypass));
          if (m.fostexTrackRecStates) {
            this.kernel.setFostexTrackRecStates(m.fostexTrackRecStates);
            this.fostexAnyTrackRec = m.fostexTrackRecStates.some((s) => s === 'record');
          } else {
            this.fostexAnyTrackRec = false;
          }
          if (m.fostexPhonesSource) {
            this.kernel.setFostexPhonesSource(m.fostexPhonesSource);
          }
          if (m.fostexMeterMode) {
            this.kernel.setFostexMeterMode(m.fostexMeterMode);
          }
          if (m.fostexAuxInLevels) {
            this.kernel.setFostexAuxInLevels(
              m.fostexAuxInLevels[0],
              m.fostexAuxInLevels[1],
              true
            );
          }
          this.kernel.setMasterFader(m.masterFader, true);
          this.kernel.setAuxReturnGain(m.auxReturnGain, true);
          this.kernel.aux.setLoopbackEnabled(m.auxLoopback);
          this.kernel.aux2.setLoopbackEnabled(m.auxLoopback);
          this.kernel.setPhonesLevel(m.phonesLevel, true);
          this.kernel.setAvailablePhysicalInputs(m.availablePhysicalInputs);
          this.kernel.setCassetteProfile(
            m.cassetteProfile.formulationId,
            m.cassetteProfile.biasOffset,
            m.cassetteProfile.coercivityRetention,
            m.cassetteProfile.defects
          );
          const secProfile = m.secondaryCassetteProfile ?? m.secondaryCassette;
          if (
            secProfile &&
            (secProfile.coercivityRetention !== undefined || secProfile.defects !== undefined)
          ) {
            this.kernel.setSecondaryCassetteProfile(
              secProfile.coercivityRetention ?? 1.0,
              secProfile.defects ?? []
            );
          }
          this.kernel.setUniversalRoutingConfig(m.universalRouting, true);
          if (m.yamahaMt44Extension) {
            this.kernel.applyYamahaMt44Extension(m.yamahaMt44Extension);
            this.yamahaHotPunchRec = Boolean(
              m.yamahaMt44Extension.mt44?.tracks?.some(
                (t, idx) =>
                  t.mode === 'rec' && (m.yamahaMt44Extension!.mt44.hasReflectiveFoil !== false || idx < 2)
              )
            );
          } else {
            this.yamahaHotPunchRec = false;
          }
          if (m.clarion5500Extension) {
            this.kernel.applyClarion5500Extension(m.clarion5500Extension, true);
            this.clarionPunchInRec =
              Boolean(m.clarion5500Extension.xd5500?.punchInArmed) &&
              Boolean(m.clarion5500Extension.xd5500?.channels?.some((c) => c.mode === 'rec'));
            this.wasSecondaryRecording =
              m.clarion5500Extension.xa5500?.stereoDeck?.transportSnapshot?.state === 'RECORD';
          } else {
            this.clarionPunchInRec = false;
            this.wasSecondaryRecording = false;
          }
          if (m.fostexX15Extension) {
            this.kernel.applyFostexX15Extension(m.fostexX15Extension, true);
          }
          for (let i = 0; i < this.kernel.channelCount && i < m.channels.length; i++) {
            this.kernel.setChannelState(i, m.channels[i], true);
          }
          const initTrState = this.transport.getSnapshot().state;
          this.wasRecording =
            initTrState === 'RECORD' || (initTrState === 'PLAY' && (this.fostexAnyTrackRec || this.yamahaHotPunchRec));
          this.sentIdleZeroTelemetry = false;
          return;
        }

        case 'play':
          this.transport.pressPlay();
          return;
        case 'stop':
          this.transport.pressStop();
          if (this.wasRecording) {
            this.wasRecording = false;
            this.flushDirtyChunks();
          }
          return;
        case 'pause':
          this.transport.pressPause();
          if (this.wasRecording) {
            this.wasRecording = false;
            this.flushDirtyChunks();
          }
          return;
        case 'record':
          this.transport.pressRecord();
          return;
        case 'recordReady':
          this.transport.pressRecordReady();
          return;
        case 'rewind':
          this.transport.pressRewind();
          if (this.wasRecording) {
            this.wasRecording = false;
            this.flushDirtyChunks();
          }
          return;
        case 'fastForward':
          this.transport.pressFastForward();
          if (this.wasRecording) {
            this.wasRecording = false;
            this.flushDirtyChunks();
          }
          return;
        case 'zeroReturn':
          this.transport.pressZeroReturn();
          if (this.wasRecording) {
            this.wasRecording = false;
            this.flushDirtyChunks();
          }
          return;
        case 'zeroReturnMode':
          this.transport.setZeroReturnMode(m.value);
          return;
        case 'searchMemory':
          this.transport.pressSearchMemory();
          if (this.wasRecording) {
            this.wasRecording = false;
            this.flushDirtyChunks();
          }
          return;
        case 'memoryMeters':
          this.transport.setMemoryMeters(m.value);
          return;
        case 'rehearsal':
          this.transport.setRehearsalEnabled(m.value);
          return;
        case 'tapeSpeed':
          this.transport.setTapeSpeedIps(m.value);
          return;
        case 'pitchEnabled':
          this.transport.setPitchEnabled(m.value);
          return;
        case 'resetZeroCounter':
          this.transport.resetZeroCounter();
          return;
        case 'punchOutToPlay':
          this.transport.punchOutToPlay();
          if (this.wasRecording) {
            this.wasRecording = false;
            this.flushDirtyChunks();
          }
          return;
        case 'restoreTransport':
          this.transport.restoreSnapshot(m.snapshot);
          this.sentIdleZeroTelemetry = false;
          return;
        case 'loop':
          this.transport.setLoopConfig(m.enabled, m.inMeters, m.outMeters);
          return;
        case 'pitch':
          this.transport.setPitch(m.value);
          return;

        case 'channel':
          this.kernel.setChannelState(m.index, m.params, Boolean(m.immediate));
          return;
        case 'masterFader':
          this.kernel.setMasterFader(m.value, Boolean(m.immediate));
          return;
        case 'dbx':
          this.kernel.setDbxEnabled(Boolean(m.value));
          return;
        case 'dbxSwitches':
          this.kernel.setDbxTrackSwitches(m.tracks12, m.tracks34, m.track4SyncBypass);
          return;
        case 'dolbyCServiceBypass':
          this.kernel.setDolbyCServiceBypass(Boolean(m.value));
          return;
        case 'fostexTrackRecStates':
          this.kernel.setFostexTrackRecStates(m.states);
          this.fostexAnyTrackRec = m.states.some((s) => s === 'record');
          return;
        case 'fostexPhonesSource':
          this.kernel.setFostexPhonesSource(m.value);
          return;
        case 'fostexMeterMode':
          this.kernel.setFostexMeterMode(m.value);
          return;
        case 'fostexAuxInLevels':
          this.kernel.setFostexAuxInLevels(m.auxIn1, m.auxIn2, Boolean(m.immediate));
          return;
        case 'yamahaMt44Extension': {
          const prevYamahaRec = this.yamahaHotPunchRec;
          this.kernel.applyYamahaMt44Extension(m.extension);
          this.yamahaHotPunchRec = Boolean(
            m.extension.mt44?.tracks?.some(
              (t, idx) =>
                t.mode === 'rec' && (m.extension.mt44.hasReflectiveFoil !== false || idx < 2)
            )
          );
          if (prevYamahaRec && !this.yamahaHotPunchRec && this.wasRecording) {
            this.wasRecording = false;
            this.flushDirtyChunks();
          }
          return;
        }
        case 'clarion5500Extension':
          this.kernel.applyClarion5500Extension(m.extension);
          this.clarionPunchInRec =
            Boolean(m.extension.xd5500?.punchInArmed) &&
            Boolean(m.extension.xd5500?.channels?.some((c) => c.mode === 'rec'));
          return;
        case 'fostexX15Extension':
          this.kernel.applyFostexX15Extension(m.extension, Boolean(m.immediate));
          return;
        case 'clarionStereoDeckCommand':
          this.kernel.dispatchClarionStereoDeckCommand(m.command, m.value);
          if (
            this.wasSecondaryRecording &&
            (m.command === 'stop' || m.command === 'pause' || m.command === 'rewind' || m.command === 'fastForward' || m.command === 'zeroReturn')
          ) {
            this.wasSecondaryRecording = false;
            this.flushDirtyChunks(undefined, false, 'secondary');
          }
          return;
        case 'monitoring':
          this.kernel.setMonitoringMode(m.value);
          return;
        case 'recordingMode':
          this.kernel.setRecordingMode(m.value);
          return;
        case 'auxReturn':
          this.kernel.setAuxReturnGain(m.value, Boolean(m.immediate));
          return;
        case 'auxLoopback':
          this.kernel.aux.setLoopbackEnabled(Boolean(m.value));
          return;
        case 'phonesLevel':
          this.kernel.setPhonesLevel(m.value, Boolean(m.immediate));
          return;
        case 'availablePhysicalInputs':
          this.kernel.setAvailablePhysicalInputs(m.value);
          return;
        case 'cassetteProfile':
          this.kernel.setCassetteProfile(
            m.formulationId,
            m.biasOffset,
            m.coercivityRetention,
            m.defects
          );
          return;
        case 'secondaryCassetteProfile':
          this.kernel.setSecondaryCassetteProfile(m.coercivityRetention, m.defects);
          return;

        case 'accessInsert':
          this.kernel.setChannelAccessInsert(m.index, m.insert);
          return;
        case 'universalRouting':
          this.kernel.setUniversalRoutingConfig(m.config, Boolean(m.immediate));
          return;
        case 'routingSlotParams':
          this.kernel.routingEngine.updateSlotParameters(
            m.slotId,
            m.params ?? {},
            m.bypassed,
            Boolean(m.immediate)
          );
          return;
        case 'setInspectedReelTapeSlot':
          this.kernel.setInspectedReelTapeSlot(m.slotId ?? null);
          return;
        case 'routingConnParams':
          this.kernel.routingEngine.updateConnectionParams(m.connId, m.patch ?? {});
          return;
        case 'routingReturnState':
          this.kernel.routingEngine.updateReturnState(m.retId, m.patch ?? {});
          return;
        case 'routingBusState':
          this.kernel.routingEngine.updateBusState(m.busId, m.patch ?? {});
          return;

        case 'loadTapeChunks':
          this.applyChunksToTape(
            m.totalLengthMeters,
            m.chunks,
            m.binaryChunks,
            Boolean(m.replaceExisting),
            m.deck ?? 'primary',
            m.nominalSpeedMetersPerSec
          );
          return;
        case 'eraseTrackRange':
          if (m.deck === 'secondary') {
            this.secondaryTape?.eraseRange(
              m.trackIndex,
              m.startSample,
              m.endSample,
              m.residualAttenuation ?? 0
            );
          } else {
            this.tape.eraseRange(
              m.trackIndex,
              m.startSample,
              m.endSample,
              m.residualAttenuation ?? 0
            );
          }
          return;
        case 'requestTapeSync':
          this.flushDirtyChunks(m.requestId, Boolean(m.full), m.deck ?? 'primary');
          return;
      }
    } catch (err) {
      this.errorCount += 1;
      this.postOutbound({
        type: 'error',
        message: err instanceof Error ? err.message : 'Error procesando mensaje en AudioWorklet.',
        errorCount: this.errorCount,
        recovered: true,
      });
    }
  }

  private markRecordedChunkRange(startMeters: number, endMeters: number): void {
    const speed = this.hardwareConfig.cassette.defaultFormatSpec.nominalSpeedMetersPerSec;
    const minM = Math.min(startMeters, endMeters);
    const maxM = Math.max(startMeters, endMeters);
    const s0 = Math.max(0, Math.floor((minM / speed) * this.projectSampleRate) - 64);
    const s1 = Math.max(s0, Math.ceil((maxM / speed) * this.projectSampleRate) + 64);
    const c0 = Math.floor(s0 / TAPE_CHUNK_SAMPLES);
    const c1 = Math.floor(s1 / TAPE_CHUNK_SAMPLES);
    for (let t = 0; t < 4; t++) {
      for (let cid = c0; cid <= c1; cid++) {
        this.dirtyChunkFlags[t].add(cid);
      }
    }
  }

  private markSecondaryRecordedChunkRange(startMeters: number, endMeters: number): void {
    const speed = 0.047625;
    const minM = Math.min(startMeters, endMeters);
    const maxM = Math.max(startMeters, endMeters);
    const s0 = Math.max(0, Math.floor((minM / speed) * this.projectSampleRate) - 64);
    const s1 = Math.max(s0, Math.ceil((maxM / speed) * this.projectSampleRate) + 64);
    const c0 = Math.floor(s0 / TAPE_CHUNK_SAMPLES);
    const c1 = Math.floor(s1 / TAPE_CHUNK_SAMPLES);
    for (let t = 0; t < 2; t++) {
      for (let cid = c0; cid <= c1; cid++) {
        this.dirtySecondaryChunkFlags[t].add(cid);
      }
    }
  }

  /**
   * Executes one real-time audio block of arbitrary size `blockSize` at `deviceSampleRate`.
   * Returns false only after explicit `dispose` to signal AudioWorklet termination.
   */
  public process(
    inBus: readonly (Float32Array | undefined)[],
    outL: Float32Array,
    outR: Float32Array,
    blockSize: number
  ): boolean {
    if (this.disposed) {
      outL.fill(0, 0, blockSize);
      outR.fill(0, 0, blockSize);
      return false;
    }

    if (blockSize <= 0) return true;

    try {
      if (this.simulatedErrorMessage) {
        const msg = this.simulatedErrorMessage;
        this.simulatedErrorMessage = null;
        throw new Error(msg);
      }

      const startMeters = this.transport.getPositionMeters();
      const startState = this.transport.getState();
      const secStartSnap = this.kernel.getClarionStereoDeckTransportSnapshot();
      const secStartState = secStartSnap ? secStartSnap.state : 'STOP';
      const secStartMeters = secStartSnap ? secStartSnap.positionMeters : 0;

      const chCount = this.kernel.channelCount;
      if (this.isIdentityRate) {
        this.ensureScratchCapacity(blockSize);
        for (let ch = 0; ch < chCount; ch++) {
          const src = inBus[ch];
          this.identityInScratch[ch] = src && src.length >= blockSize ? src : this.emptyIn;
        }

        this.kernel.processBlock({
          inputs: this.identityInScratch,
          outputs: [outL, outR],
          lineOut: [this.kernelLineOutL, this.kernelLineOutR],
          blockSize,
        });

        if (
          !this.kernel.isFostexPhonesOff() &&
          !this.kernel.isClarionSpeakerMonitorActive() &&
          !this.kernel.getFostexX15System() &&
          this.kernel.monitoring.getMode() === 'remix' &&
          this.kernel.monitoring.getTargetPhonesLevel() <= 0.005 &&
          this.kernel.monitoring.getLastPhonesGain() <= 1e-4
        ) {
          for (let i = 0; i < blockSize; i++) {
            outL[i] += this.kernelLineOutL[i];
            outR[i] += this.kernelLineOutR[i];
          }
        }
      } else {
        // Compute exact number of 48 kHz internal samples needed for this blockSize output
        const neededInternal = this.outResamplerL.computeRequiredInputAdvance(blockSize);
        // Keep output L and R phases locked by checking R matches L (same sampleRate -> identical)
        void this.outResamplerR.computeRequiredInputAdvance(blockSize);

        this.ensureScratchCapacity(Math.max(blockSize, neededInternal + 4));

        for (let ch = 0; ch < chCount; ch++) {
          const src = inBus[ch];
          const q = this.inQueue[ch];
          let readIdx = this.inRingReadIdx[ch];
          let qCount = this.inRingCount[ch];
          // Append incoming device samples directly into circular ring without linear shifting
          if (qCount + blockSize <= INPUT_QUEUE_CAP) {
            const writeIdx = (readIdx + qCount) & INPUT_QUEUE_MASK;
            const firstLen = Math.min(blockSize, INPUT_QUEUE_CAP - writeIdx);
            if (src && src.length >= blockSize) {
              q.set(src.subarray(0, firstLen), writeIdx);
              if (firstLen < blockSize) {
                q.set(src.subarray(firstLen, blockSize), 0);
              }
            } else {
              q.fill(0, writeIdx, writeIdx + firstLen);
              if (firstLen < blockSize) {
                q.fill(0, 0, blockSize - firstLen);
              }
            }
            qCount += blockSize;
          }

          const reqIn = this.inResamplers[ch].computeRequiredInputAdvance(neededInternal);
          const pullCount = Math.min(reqIn, qCount);
          this.inResamplers[ch].processBlock(
            q,
            pullCount,
            this.resampIn[ch],
            neededInternal,
            readIdx,
            INPUT_QUEUE_MASK
          );
          readIdx = (readIdx + pullCount) & INPUT_QUEUE_MASK;
          this.inRingReadIdx[ch] = readIdx;
          this.inRingCount[ch] = qCount - pullCount;
        }

        if (neededInternal > 0) {
          this.kernel.processBlock({
            inputs: this.resampIn,
            outputs: [this.kernelOutL, this.kernelOutR],
            lineOut: [this.kernelLineOutL, this.kernelLineOutR],
            blockSize: neededInternal,
          });
          if (
            !this.kernel.isFostexPhonesOff() &&
            !this.kernel.isClarionSpeakerMonitorActive() &&
            !this.kernel.getFostexX15System() &&
            this.kernel.monitoring.getMode() === 'remix' &&
            this.kernel.monitoring.getTargetPhonesLevel() <= 0.005 &&
            this.kernel.monitoring.getLastPhonesGain() <= 1e-4
          ) {
            for (let i = 0; i < neededInternal; i++) {
              this.kernelOutL[i] += this.kernelLineOutL[i];
              this.kernelOutR[i] += this.kernelLineOutR[i];
            }
          }
        }

        this.outResamplerL.processBlock(this.kernelOutL, neededInternal, outL, blockSize);
        this.outResamplerR.processBlock(this.kernelOutR, neededInternal, outR, blockSize);
      }

      // Hard NaN / runaway safety clamp at DAC boundary
      for (let i = 0; i < blockSize; i++) {
        if (!Number.isFinite(outL[i])) outL[i] = 0;
        if (!Number.isFinite(outR[i])) outR[i] = 0;
      }

      const endState = this.transport.getState();
      const endMeters = this.transport.getPositionMeters();
      const recordingActiveNow =
        startState === 'RECORD' ||
        endState === 'RECORD' ||
        ((startState === 'PLAY' || endState === 'PLAY') &&
          (this.fostexAnyTrackRec || this.clarionPunchInRec || this.yamahaHotPunchRec));
      if (recordingActiveNow) {
        this.wasRecording = true;
        this.markRecordedChunkRange(startMeters, endMeters);
      } else if (this.wasRecording) {
        this.wasRecording = false;
        this.flushDirtyChunks();
      }

      const secEndSnap = this.kernel.getClarionStereoDeckTransportSnapshot();
      const secEndState = secEndSnap ? secEndSnap.state : 'STOP';
      const secEndMeters = secEndSnap ? secEndSnap.positionMeters : 0;
      const secondaryRecNow = secStartState === 'RECORD' || secEndState === 'RECORD';
      if (secondaryRecNow) {
        this.wasSecondaryRecording = true;
        this.markSecondaryRecordedChunkRange(secStartMeters, secEndMeters);
      } else if (this.wasSecondaryRecording) {
        this.wasSecondaryRecording = false;
        this.flushDirtyChunks(undefined, false, 'secondary');
      }

      this.totalDeviceSamplesProcessed += blockSize;
      this.samplesSinceLastTelemetry += blockSize;
      if (this.samplesSinceLastTelemetry >= this.telemetryIntervalSamples) {
        this.samplesSinceLastTelemetry = 0;
        const tel = this.kernel.fillTelemetrySnapshot(this.telemetryMsg.telemetry);
        const tSnap = this.transport.fillSnapshot(this.telemetryMsg.transport);
        const isStationaryState =
          tSnap.linearVelocityMetersPerSec === 0 &&
          (tSnap.state === 'STOP' ||
            tSnap.state === 'PAUSE' ||
            tSnap.state === 'RECORD_READY' ||
            tSnap.state === 'RECORD_PAUSE');
        let hasChannelMeterActivity = false;
        for (let ch = 0; ch < tel.channelMeters.length; ch++) {
          const cm = tel.channelMeters[ch];
          if (
            tel.channelOverloadLeds[ch] ||
            cm.input.vu >= 1e-6 ||
            cm.input.instant >= 1e-6 ||
            cm.input.peak >= 1e-6 ||
            cm.input.clip ||
            cm.record.vu >= 1e-6 ||
            cm.record.instant >= 1e-6 ||
            cm.record.peak >= 1e-6 ||
            cm.record.clip ||
            cm.tapePlayback.vu >= 1e-6 ||
            cm.tapePlayback.instant >= 1e-6 ||
            cm.tapePlayback.peak >= 1e-6 ||
            cm.tapePlayback.clip
          ) {
            hasChannelMeterActivity = true;
            break;
          }
        }
        let hasSpectrumActivity = false;
        for (let b = 0; b < tel.masterSpectrum.length; b++) {
          if (tel.masterSpectrum[b] >= 1e-4) {
            hasSpectrumActivity = true;
            break;
          }
        }
        const ct = tel.clarionTelemetry;
        const hasClarionActivity = Boolean(
          ct &&
            (ct.xaApcActive ||
              ct.xdRecordWaitingFlash ||
              ct.rhythmDownbeatBarLed ||
              ct.xaStereoDeckTransport?.state !== 'STOP' ||
              ct.xaStereoDeckMeters[0] >= 1e-6 ||
              ct.xaStereoDeckMeters[1] >= 1e-6 ||
              ct.xd12SegLevels[0] >= 1e-6 ||
              ct.xd12SegLevels[1] >= 1e-6 ||
              ct.xd12SegLevels[2] >= 1e-6 ||
              ct.xd12SegLevels[3] >= 1e-6)
        );
        const xt = tel.fostexX15Telemetry;
        const hasX15Activity = Boolean(
          xt &&
            (xt.feedbackLoopActive ||
              xt.channelLedLevels[0] >= 1e-6 ||
              xt.channelLedLevels[1] >= 1e-6)
        );
        const isZeroMeters =
          !hasChannelMeterActivity &&
          !hasSpectrumActivity &&
          !hasClarionActivity &&
          !hasX15Activity &&
          tel.masterLevelL < 1e-6 &&
          tel.masterLevelR < 1e-6 &&
          tel.masterMeters[0].peak < 1e-6 &&
          tel.masterMeters[1].peak < 1e-6 &&
          !tel.masterMeters[0].clip &&
          !tel.masterMeters[1].clip &&
          tel.masterPreFaderMeters[0].peak < 1e-6 &&
          tel.masterPreFaderMeters[1].peak < 1e-6 &&
          !tel.masterPreFaderMeters[0].clip &&
          !tel.masterPreFaderMeters[1].clip &&
          tel.masterInputLevelL < 1e-6 &&
          tel.masterInputLevelR < 1e-6 &&
          tel.trackLevels[0] < 1e-6 &&
          tel.trackLevels[1] < 1e-6 &&
          tel.trackLevels[2] < 1e-6 &&
          tel.trackLevels[3] < 1e-6 &&
          !tel.busOverloadL &&
          !tel.busOverloadR &&
          tel.reelTapeMeter.vu < 1e-6 &&
          tel.reelTapeMeter.instant < 1e-6 &&
          tel.reelTapeMeter.peak < 1e-6 &&
          !tel.reelTapeMeter.clip;
        const isUnchangedStationaryZero =
          isStationaryState &&
          isZeroMeters &&
          this.sentIdleZeroTelemetry &&
          this.lastSentErrorCount === this.errorCount &&
          transportSnapshotsEqual(tSnap, this.lastSentIdleTransport);
        if (!isUnchangedStationaryZero) {
          if (isStationaryState && isZeroMeters) {
            this.sentIdleZeroTelemetry = true;
            copyTransportSnapshot(this.lastSentIdleTransport, tSnap);
            this.lastSentErrorCount = this.errorCount;
          } else {
            this.sentIdleZeroTelemetry = false;
          }
          this.telemetryMsg.errorCount = this.errorCount;
          this.telemetryMsg.processedSamples = this.totalDeviceSamplesProcessed;
          this.postOutbound(this.telemetryMsg);
        }
      }
    } catch (err) {
      this.errorCount += 1;
      outL.fill(0, 0, blockSize);
      outR.fill(0, 0, blockSize);
      this.kernel.resetAllDspStates();
      for (let i = 0; i < MAX_WORKLET_INPUT_CHANNELS; i++) this.inResamplers[i].reset();
      this.outResamplerL.reset();
      this.outResamplerR.reset();
      this.postOutbound({
        type: 'error',
        message: err instanceof Error ? err.message : 'Fallo interno en AudioWorklet DSP.',
        errorCount: this.errorCount,
        recovered: true,
      });
    }

    return true;
  }
}
