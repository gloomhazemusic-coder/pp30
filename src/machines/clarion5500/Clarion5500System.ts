import { PROJECT_SAMPLE_RATE } from '../../audio/AudioStandard';
import type { SparseTapeMedium, TapeDefect } from '../../cassette/Cassette';
import type { TapeFormulationId } from '../../dsp/tape/TapeProfiles';
import type { TransportEngine } from '../../engine/TransportEngine';
import type { TransportSnapshot } from '../../session/Session';
import {
  createDefaultClarion5500SystemSessionExtension,
} from '../../session/MachineSessionExtensions';
import type {
  Clarion5500InterconnectState,
  Clarion5500SystemSessionExtension,
  Clarion5500TelemetryData,
  Xa5500StereoDeckRecordSource,
} from './Clarion5500Types';
import {
  ClarionCreativeDspHooks,
  ClarionXa5500MixerUnit,
  Xa5500MixerInput,
} from './ClarionXa5500MixerUnit';
import { ClarionXa5500StereoDeck } from './ClarionXa5500StereoDeck';
import { ClarionXd5500RecorderUnit } from './ClarionXd5500RecorderUnit';

export type ClarionStereoDeckCommand =
  | 'play'
  | 'record'
  | 'stop'
  | 'pause'
  | 'rewind'
  | 'fastForward'
  | 'zeroReturn'
  | 'resetZeroCounter'
  | 'seek'
  | 'apc';

export interface Clarion5500SystemBlockInput {
  extLineIn: readonly [
    Float32Array | null,
    Float32Array | null,
    Float32Array | null,
    Float32Array | null,
  ];
  creativeHooks?: ClarionCreativeDspHooks;
}

export interface Clarion5500SystemBlockOutput {
  stereoOutL: Float32Array;
  stereoOutR: Float32Array;
  preMasterOutL: Float32Array;
  preMasterOutR: Float32Array;
  phonesOutL: Float32Array;
  phonesOutR: Float32Array;
  speakerOutL: Float32Array;
  speakerOutR: Float32Array;
  channelInputTap: readonly [Float32Array, Float32Array, Float32Array, Float32Array];
  channelInputOverload: readonly [Uint8Array, Uint8Array, Uint8Array, Uint8Array];
  xdTrackOut: readonly [Float32Array, Float32Array, Float32Array, Float32Array];
}

/**
 * Conjunto completo **Clarion XD-5500 + XA-5500 (1983)**.
 *
 * Acopla muestra a muestra sin realimentación inestable:
 *   - `XD-5500` (*4-Channel Sound Create Machine*, 2 cabezales, 3¾ ips, ±10% pitch, Dolby B)
 *   - `XA-5500` (*Hybrid Multi Mixing Machine*, 4ch + Graphic EQ 7b + Echo + 8-preset Rhythm + 30W/XS-5500)
 *   - `XA-5500 Stereo Mastering Deck` (2º cassette independiente, 1⅞/3¾ ips, ±15% pitch, 4 formulaciones, MPX, Rec Mute, APC 12p)
 * con integración de los módulos creativos universales C.A.S.E. (inserts, FX A/B, PRE/EQ intercambiables, medidores).
 */
export class Clarion5500System {
  public readonly sampleRate: number;
  public readonly xd5500: ClarionXd5500RecorderUnit;
  public readonly xa5500: ClarionXa5500MixerUnit;
  public readonly stereoDeck: ClarionXa5500StereoDeck;

  private interconnect: Clarion5500InterconnectState;
  private monitorFromStereoDeck = false;
  private stereoDeckRecordSource: Xa5500StereoDeckRecordSource = 'mixer-stereo';
  private speakerMonitorEnabled = false;
  private masterMeterMode: 'pre' | 'post' = 'post';
  private lastAppliedStereoDeckTransportSeq = -1;

  // Registros de realimentación de 1 muestra para lazos bidireccionales XD <-> XA <-> StereoDeck
  private readonly prevXdTrackOuts: [number, number, number, number] = [0, 0, 0, 0];
  private prevXdSendBus = 0;
  private prevXdMixOutL = 0;
  private prevXdMixOutR = 0;
  private prevDeckOutL = 0;
  private prevDeckOutR = 0;

  private readonly xaInputScratch: Xa5500MixerInput = {
    xdTrackOuts: [0, 0, 0, 0],
    extLineIn: [0, 0, 0, 0],
    xdSendBusIn: 0,
    xdMixOutL: 0,
    xdMixOutR: 0,
    xdMixOutConnected: false,
    stereoDeckPbL: 0,
    stereoDeckPbR: 0,
    monitorFromStereoDeck: false,
  };
  private readonly xdLedLevelsScratch: [number, number, number, number] = [0, 0, 0, 0];
  private readonly xdLedPeaksScratch: [number, number, number, number] = [0, 0, 0, 0];
  private readonly xaDeckMetersScratch: [number, number] = [0, 0];

  constructor(options?: {
    sampleRate?: number;
    tapeMedium?: SparseTapeMedium;
    transport?: TransportEngine;
    secondaryTapeMedium?: SparseTapeMedium | null;
  }) {
    this.sampleRate = options?.sampleRate ?? PROJECT_SAMPLE_RATE;
    this.xd5500 = new ClarionXd5500RecorderUnit({
      sampleRate: this.sampleRate,
      tape: options?.tapeMedium,
      transport: options?.transport,
    });
    this.xa5500 = new ClarionXa5500MixerUnit(this.sampleRate);
    this.stereoDeck = new ClarionXa5500StereoDeck({
      sampleRate: this.sampleRate,
      tape: options?.secondaryTapeMedium ?? undefined,
    });

    const def = createDefaultClarion5500SystemSessionExtension();
    this.interconnect = { ...def.interconnect };
    this.applyLiveSessionExtension(def, true);
  }

  public reset(): void {
    this.xd5500.reset();
    this.xa5500.reset();
    this.stereoDeck.reset();
    this.prevXdTrackOuts.fill(0);
    this.prevXdSendBus = 0;
    this.prevXdMixOutL = 0;
    this.prevXdMixOutR = 0;
    this.prevDeckOutL = 0;
    this.prevDeckOutR = 0;
  }

  public isSpeakerMonitorEnabled(): boolean {
    return this.speakerMonitorEnabled;
  }

  public getMasterMeterMode(): 'pre' | 'post' {
    return this.masterMeterMode;
  }

  public getInterconnectState(): Clarion5500InterconnectState {
    return this.interconnect;
  }

  public setCassetteProfile(
    formulationId: TapeFormulationId,
    biasOffset = 0.5,
    coercivityRetention = 1.0,
    defects: readonly TapeDefect[] = []
  ): void {
    this.xd5500.setTapeProfile(formulationId, biasOffset, coercivityRetention, defects);
  }

  public setSecondaryCassetteProfile(
    coercivityRetention = 1.0,
    defects: readonly TapeDefect[] = []
  ): void {
    this.stereoDeck.setCassetteProfile(coercivityRetention, defects);
  }

  public setTapeAgingRetentionFactor(factor: number): void {
    this.xd5500.setTapeAgingRetentionFactor(factor);
    this.stereoDeck.setTapeAgingRetentionFactor(factor);
  }

  public dispatchStereoDeckCommand(command: ClarionStereoDeckCommand, value?: number): void {
    switch (command) {
      case 'play':
        this.stereoDeck.transport.pressPlay();
        break;
      case 'record':
        this.stereoDeck.transport.pressRecord();
        break;
      case 'stop':
        this.stereoDeck.transport.pressStop();
        break;
      case 'pause':
        this.stereoDeck.transport.pressPause();
        break;
      case 'rewind':
        this.stereoDeck.transport.pressRewind();
        break;
      case 'fastForward':
        this.stereoDeck.transport.pressFastForward();
        break;
      case 'zeroReturn':
        this.stereoDeck.transport.pressZeroReturn();
        break;
      case 'resetZeroCounter':
        this.stereoDeck.transport.resetZeroCounter();
        break;
      case 'seek':
        if (typeof value === 'number' && Number.isFinite(value)) {
          this.stereoDeck.transport.seekToMeters(value);
        }
        break;
      case 'apc':
        if (typeof value === 'number' && Number.isFinite(value)) {
          this.stereoDeck.triggerApcSearch(value);
        }
        break;
    }
  }

  public applyLiveSessionExtension(
    ext: Clarion5500SystemSessionExtension,
    restoreDeckTransport = false
  ): void {
    this.xd5500.applySessionState(ext.xd5500);
    this.xa5500.applyState(ext.xa5500, restoreDeckTransport);
    this.stereoDeck.applyState(ext.xa5500.stereoDeck);
    if (restoreDeckTransport && ext.xa5500.stereoDeck.transportSnapshot) {
      this.stereoDeck.transport.restoreSnapshot(ext.xa5500.stereoDeck.transportSnapshot);
    }
    this.interconnect = { ...ext.interconnect };
    this.monitorFromStereoDeck = Boolean(ext.xa5500.stereoDeck.monitorFromDeck);
    this.stereoDeckRecordSource = ext.xa5500.stereoDeck.recordSource;
    this.speakerMonitorEnabled = Boolean(ext.xa5500.speakerMonitorEnabled);
    this.masterMeterMode = ext.xa5500.masterMeterMode === 'pre' ? 'pre' : 'post';
    if (this.lastAppliedStereoDeckTransportSeq < 0) {
      this.lastAppliedStereoDeckTransportSeq = 0;
    }
  }

  public processBlock(
    input: Clarion5500SystemBlockInput,
    frameCount: number
  ): Clarion5500SystemBlockOutput {
    const stereoOutL = new Float32Array(frameCount);
    const stereoOutR = new Float32Array(frameCount);
    const preMasterOutL = new Float32Array(frameCount);
    const preMasterOutR = new Float32Array(frameCount);
    const phonesOutL = new Float32Array(frameCount);
    const phonesOutR = new Float32Array(frameCount);
    const speakerOutL = new Float32Array(frameCount);
    const speakerOutR = new Float32Array(frameCount);
    const channelInputTap: [Float32Array, Float32Array, Float32Array, Float32Array] = [
      new Float32Array(frameCount),
      new Float32Array(frameCount),
      new Float32Array(frameCount),
      new Float32Array(frameCount),
    ];
    const channelInputOverload: [Uint8Array, Uint8Array, Uint8Array, Uint8Array] = [
      new Uint8Array(frameCount),
      new Uint8Array(frameCount),
      new Uint8Array(frameCount),
      new Uint8Array(frameCount),
    ];
    const xdTrackOut: [Float32Array, Float32Array, Float32Array, Float32Array] = [
      new Float32Array(frameCount),
      new Float32Array(frameCount),
      new Float32Array(frameCount),
      new Float32Array(frameCount),
    ];

    const extScratch = this.xaInputScratch.extLineIn as [number, number, number, number];
    const xdTracksScratch = this.xaInputScratch.xdTrackOuts as [number, number, number, number];
    const hooks = input.creativeHooks;

    for (let n = 0; n < frameCount; n++) {
      for (let c = 0; c < 4; c++) {
        const buf = input.extLineIn[c];
        extScratch[c] = buf && n < buf.length ? buf[n] : 0;
        xdTracksScratch[c] = this.interconnect.xdTracksToXaChannels ? this.prevXdTrackOuts[c] : 0;
      }

      this.xaInputScratch.xdSendBusIn = this.interconnect.xdSendLoopToXaEcho
        ? this.prevXdSendBus
        : 0;
      this.xaInputScratch.xdMixOutConnected = this.interconnect.xdMixOutToXaAux;
      this.xaInputScratch.xdMixOutL = this.interconnect.xdMixOutToXaAux
        ? this.prevXdMixOutL
        : 0;
      this.xaInputScratch.xdMixOutR = this.interconnect.xdMixOutToXaAux
        ? this.prevXdMixOutR
        : 0;
      this.xaInputScratch.stereoDeckPbL = this.prevDeckOutL;
      this.xaInputScratch.stereoDeckPbR = this.prevDeckOutR;
      this.xaInputScratch.monitorFromStereoDeck = this.monitorFromStereoDeck;

      // 1. XA-5500 Mixer + 7-band Graphic EQ + Echo + Rhythm + C.A.S.E. Inserts/Master + XS-5500
      const xaOut = this.xa5500.processSample(this.xaInputScratch, hooks);

      for (let c = 0; c < 4; c++) {
        channelInputTap[c][n] = xaOut.channelInputTap[c];
        channelInputOverload[c][n] = xaOut.channelInputOverload[c] ? 1 : 0;
      }

      // 2. Ruta de bounce opcional: XA Master L/R -> XD-5500 RCA IN 1–4 (L->1/3, R->2/4)
      const rcaL = this.interconnect.xaMasterOutToXdRecord ? xaOut.masterOutL : 0;
      const rcaR = this.interconnect.xaMasterOutToXdRecord ? xaOut.masterOutR : 0;

      // 3. XD-5500 Grabador 4 pistas (3¾ ips, 2 cabezales, Dolby B)
      const xdOut = this.xd5500.processSample(
        extScratch[0],
        extScratch[1],
        extScratch[2],
        extScratch[3],
        rcaL,
        rcaR,
        rcaL,
        rcaR,
        true
      );

      for (let t = 0; t < 4; t++) {
        const s = xdOut.trackOuts[t];
        this.prevXdTrackOuts[t] = s;
        xdTrackOut[t][n] = s;
      }
      this.prevXdSendBus = xdOut.sendBusOut;
      this.prevXdMixOutL = xdOut.mixOutL;
      this.prevXdMixOutR = xdOut.mixOutR;

      // 4. Deck de cassette estéreo de masterización XA-5500
      const deckInL =
        this.stereoDeckRecordSource === 'xd-mix-out' ? xdOut.mixOutL : xaOut.masterOutL;
      const deckInR =
        this.stereoDeckRecordSource === 'xd-mix-out' ? xdOut.mixOutR : xaOut.masterOutR;
      const deckOut = this.stereoDeck.processSample(deckInL, deckInR, true);
      this.prevDeckOutL = deckOut.outL;
      this.prevDeckOutR = deckOut.outR;

      stereoOutL[n] = xaOut.masterOutL;
      stereoOutR[n] = xaOut.masterOutR;
      preMasterOutL[n] = xaOut.preMasterL;
      preMasterOutR[n] = xaOut.preMasterR;
      phonesOutL[n] = xaOut.phonesL + xdOut.phonesL;
      phonesOutR[n] = xaOut.phonesR + xdOut.phonesR;
      speakerOutL[n] = xaOut.speakerOutL;
      speakerOutR[n] = xaOut.speakerOutR;
    }

    return {
      stereoOutL,
      stereoOutR,
      preMasterOutL,
      preMasterOutR,
      phonesOutL,
      phonesOutR,
      speakerOutL,
      speakerOutR,
      channelInputTap,
      channelInputOverload,
      xdTrackOut,
    };
  }

  public fillTelemetryData(target: Clarion5500TelemetryData): Clarion5500TelemetryData {
    this.xd5500.getLedLevels(this.xdLedLevelsScratch, this.xdLedPeaksScratch);
    this.stereoDeck.getDeckMeters(this.xaDeckMetersScratch);
    for (let i = 0; i < 4; i++) {
      target.xd12SegLevels[i] = this.xdLedLevelsScratch[i];
      target.xd12SegPeaks[i] = this.xdLedPeaksScratch[i];
    }
    target.xdRecordWaitingFlash = this.xd5500.isRecordWaitingFlashing();
    target.xaStereoDeckMeters[0] = this.xaDeckMetersScratch[0];
    target.xaStereoDeckMeters[1] = this.xaDeckMetersScratch[1];
    target.xaApcActive = this.stereoDeck.isApcSearching();
    target.xaApcDetectedGaps = this.stereoDeck.getDetectedProgramCount();
    target.rhythmDownbeatBarLed = this.xa5500.rhythmUnit.isDownbeatBarLedLit();
    target.rhythmCurrentStep = this.xa5500.rhythmUnit.getCurrentStep();
    if (!target.xaStereoDeckTransport) {
      target.xaStereoDeckTransport = this.stereoDeck.transport.getSnapshot();
    } else {
      this.stereoDeck.transport.fillSnapshot(target.xaStereoDeckTransport);
    }
    return target;
  }

  public getStereoDeckTransportSnapshot(target?: TransportSnapshot): TransportSnapshot {
    if (target) {
      return this.stereoDeck.transport.fillSnapshot(target);
    }
    return this.stereoDeck.transport.getSnapshot();
  }
}
