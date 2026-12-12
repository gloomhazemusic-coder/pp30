import type { Mt44TrackNumber } from './YamahaMt44Types';

/**
 * Selector físico de entrada por pista en el patchbay pasivo Yamaha PB44 (1983):
 * - 'tape-out': conecta directamente MM30 TAPE OUT (1–4) -> MT44 LINE IN (1–4).
 * - 'bus-l': envía MM30 LINE OUT L hacia la pista seleccionada del MT44 (submezcla / bounce).
 * - 'bus-r': envía MM30 LINE OUT R hacia la pista seleccionada del MT44 (submezcla / bounce).
 */
export type Pb44MixerOutSelect = 'tape-out' | 'bus-l' | 'bus-r';

export type Pb44SourceJackId =
  | 'mm30-tape-out-1'
  | 'mm30-tape-out-2'
  | 'mm30-tape-out-3'
  | 'mm30-tape-out-4'
  | 'mm30-line-out-l'
  | 'mm30-line-out-r'
  | 'mt44-line-out-1'
  | 'mt44-line-out-2'
  | 'mt44-line-out-3'
  | 'mt44-line-out-4';

export type Pb44DestJackId =
  | 'mt44-line-in-1'
  | 'mt44-line-in-2'
  | 'mt44-line-in-3'
  | 'mt44-line-in-4'
  | 'mm30-tape-in-1'
  | 'mm30-tape-in-2'
  | 'mm30-tape-in-3'
  | 'mm30-tape-in-4';

export interface Pb44PatchCord {
  id: string;
  from: Pb44SourceJackId;
  to: Pb44DestJackId;
}

export interface Pb44SessionState {
  /** Selectores MIXER OUT por pista (1–4): TAPE OUT / L / R. */
  mixerOutSelectors: [
    Pb44MixerOutSelect,
    Pb44MixerOutSelect,
    Pb44MixerOutSelect,
    Pb44MixerOutSelect,
  ];
  /** Estado de activación de los 4 lazos de inserción Recording System Accessory (1–4). */
  recAccessoryPatched: [boolean, boolean, boolean, boolean];
  /** Estado de activación de los 4 lazos de inserción Replay System Accessory (1–4). */
  replayAccessoryPatched: [boolean, boolean, boolean, boolean];
  /** Cables físicos de parcheo manual insertados en el panel frontal del PB44. */
  patchCords: Pb44PatchCord[];
}

export interface Pb44AccessoryProcessor {
  /** Procesa una muestra enviada a un Recording System Accessory Terminal (track 1..4). */
  processRecordingAccessory?: (trackIndex: number, sample: number) => number;
  /** Procesa una muestra enviada a un Replay System Accessory Terminal (track 1..4). */
  processReplayAccessory?: (trackIndex: number, sample: number) => number;
  /** Indica si existe un insert externo activo en ch-X:pre-record-bus (UniversalRoutingEngine). */
  hasExternalRecordingInsert?: (trackIndex: number) => boolean;
  /** Indica si existe un insert externo activo en tape-X:tape-playback (UniversalRoutingEngine). */
  hasExternalReplayInsert?: (trackIndex: number) => boolean;
}

export interface Pb44SignalFrameInput {
  mm30TapeOut: readonly [number, number, number, number];
  mm30LineOutL: number;
  mm30LineOutR: number;
  mt44LineOut: readonly [number, number, number, number];
}

export interface Pb44SignalFrameOutput {
  mt44LineIn: [number, number, number, number];
  mm30TapeIn: [number, number, number, number];
}

export function createDefaultPb44SessionState(): Pb44SessionState {
  return {
    mixerOutSelectors: ['tape-out', 'tape-out', 'tape-out', 'tape-out'],
    recAccessoryPatched: [false, false, false, false],
    replayAccessoryPatched: [false, false, false, false],
    patchCords: [],
  };
}

/**
 * Patchbay pasivo **Yamaha PB44 (1983)** — Etapa 5.
 *
 * Reconstrucción eléctrica pasiva (ganancia estrictamente unitaria, cero amplificación activa
 * y cero coloración):
 * - Interconexión normalizada entre MM30 (`TAPE OUT 1–4`, `LINE OUT L/R`) y MT44
 *   (`LINE IN 1–4`, `LINE OUT 1–4`).
 * - 4 selectores independientes `MIXER OUT` (`TAPE OUT / L / R`) por pista de grabación.
 * - 4 terminales **Recording System Accessory** (inserción normalizada pre-MT44 LINE IN).
 * - 4 terminales **Replay System Accessory** (inserción normalizada post-MT44 LINE OUT -> MM30).
 * - Cables de parcheo manual que interrumpen la normalización física del jack de destino
 *   exactamente igual que los jacks conmutados del PB44 original.
 */
export class Pb44PatchbayUnit {
  private mixerOutSelectors: [
    Pb44MixerOutSelect,
    Pb44MixerOutSelect,
    Pb44MixerOutSelect,
    Pb44MixerOutSelect,
  ] = ['tape-out', 'tape-out', 'tape-out', 'tape-out'];

  private recAccessoryPatched: [boolean, boolean, boolean, boolean] = [
    false,
    false,
    false,
    false,
  ];
  private replayAccessoryPatched: [boolean, boolean, boolean, boolean] = [
    false,
    false,
    false,
    false,
  ];
  private patchCords: Pb44PatchCord[] = [];

  // Mapa rápido destino -> origen (reconstruido solo cuando cambian los cables, cero asignaciones en DSP)
  private readonly destCordSource = new Map<Pb44DestJackId, Pb44SourceJackId>();

  private readonly outScratch: Pb44SignalFrameOutput = {
    mt44LineIn: [0, 0, 0, 0],
    mm30TapeIn: [0, 0, 0, 0],
  };

  constructor(initialState?: Partial<Pb44SessionState>) {
    if (initialState) {
      this.restoreSessionState({
        ...createDefaultPb44SessionState(),
        ...initialState,
      });
    }
  }

  public setMixerOutSelector(trackNumber: Mt44TrackNumber, mode: Pb44MixerOutSelect): void {
    const idx = trackNumber - 1;
    this.mixerOutSelectors[idx] = mode;
  }

  public getMixerOutSelector(trackNumber: Mt44TrackNumber): Pb44MixerOutSelect {
    return this.mixerOutSelectors[trackNumber - 1];
  }

  public setRecordingAccessoryPatched(trackNumber: Mt44TrackNumber, patched: boolean): void {
    this.recAccessoryPatched[trackNumber - 1] = Boolean(patched);
  }

  public isRecordingAccessoryPatched(trackNumber: Mt44TrackNumber): boolean {
    return this.recAccessoryPatched[trackNumber - 1];
  }

  public setReplayAccessoryPatched(trackNumber: Mt44TrackNumber, patched: boolean): void {
    this.replayAccessoryPatched[trackNumber - 1] = Boolean(patched);
  }

  public isReplayAccessoryPatched(trackNumber: Mt44TrackNumber): boolean {
    return this.replayAccessoryPatched[trackNumber - 1];
  }

  /**
   * Inserta un cable físico en el PB44. Si el jack de destino ya tenía otro cable,
   * lo reemplaza (un jack mono físico admite un único conector).
   */
  public connectPatchCord(from: Pb44SourceJackId, to: Pb44DestJackId): Pb44PatchCord {
    this.patchCords = this.patchCords.filter((c) => c.to !== to);
    const cord: Pb44PatchCord = {
      id: `pb44-${from}-to-${to}`,
      from,
      to,
    };
    this.patchCords.push(cord);
    this.rebuildCordLookup();
    return cord;
  }

  public disconnectPatchCordByDest(to: Pb44DestJackId): void {
    this.patchCords = this.patchCords.filter((c) => c.to !== to);
    this.rebuildCordLookup();
  }

  public clearAllPatchCords(): void {
    this.patchCords = [];
    this.rebuildCordLookup();
  }

  public getPatchCords(): readonly Pb44PatchCord[] {
    return this.patchCords;
  }

  private rebuildCordLookup(): void {
    this.destCordSource.clear();
    for (const cord of this.patchCords) {
      this.destCordSource.set(cord.to, cord.from);
    }
  }

  private readSourceJack(source: Pb44SourceJackId, frame: Pb44SignalFrameInput): number {
    switch (source) {
      case 'mm30-tape-out-1':
        return frame.mm30TapeOut[0];
      case 'mm30-tape-out-2':
        return frame.mm30TapeOut[1];
      case 'mm30-tape-out-3':
        return frame.mm30TapeOut[2];
      case 'mm30-tape-out-4':
        return frame.mm30TapeOut[3];
      case 'mm30-line-out-l':
        return frame.mm30LineOutL;
      case 'mm30-line-out-r':
        return frame.mm30LineOutR;
      case 'mt44-line-out-1':
        return frame.mt44LineOut[0];
      case 'mt44-line-out-2':
        return frame.mt44LineOut[1];
      case 'mt44-line-out-3':
        return frame.mt44LineOut[2];
      case 'mt44-line-out-4':
        return frame.mt44LineOut[3];
    }
  }

  /**
   * Resuelve de forma estrictamente pasiva el ruteo de una muestra entre MM30 y MT44
   * aplicando normalización, selectores MIXER OUT, inserciones Recording/Replay Accessory
   * y cables manuales del PB44.
   */
  public routeSample(
    frame: Pb44SignalFrameInput,
    accessory?: Pb44AccessoryProcessor
  ): Pb44SignalFrameOutput {
    const mt44DestIds: readonly [Pb44DestJackId, Pb44DestJackId, Pb44DestJackId, Pb44DestJackId] = [
      'mt44-line-in-1',
      'mt44-line-in-2',
      'mt44-line-in-3',
      'mt44-line-in-4',
    ];
    const mm30DestIds: readonly [Pb44DestJackId, Pb44DestJackId, Pb44DestJackId, Pb44DestJackId] = [
      'mm30-tape-in-1',
      'mm30-tape-in-2',
      'mm30-tape-in-3',
      'mm30-tape-in-4',
    ];

    for (let i = 0; i < 4; i++) {
      // 1. Ruta de GRABACIÓN hacia MT44 LINE IN (1–4)
      const manualRecSrc = this.destCordSource.get(mt44DestIds[i]);
      let recSignal: number;
      if (manualRecSrc) {
        // Cable físico insertado rompe la conexión normalizada del selector
        recSignal = this.readSourceJack(manualRecSrc, frame);
      } else {
        const sel = this.mixerOutSelectors[i];
        if (sel === 'bus-l') recSignal = frame.mm30LineOutL;
        else if (sel === 'bus-r') recSignal = frame.mm30LineOutR;
        else recSignal = frame.mm30TapeOut[i];
      }

      const recActive =
        this.recAccessoryPatched[i] || Boolean(accessory?.hasExternalRecordingInsert?.(i));
      if (recActive && accessory?.processRecordingAccessory) {
        recSignal = accessory.processRecordingAccessory(i, recSignal);
      }
      this.outScratch.mt44LineIn[i] = recSignal;

      // 2. Ruta de REPRODUCCIÓN desde MT44 LINE OUT (1–4) hacia MM30 TAPE IN (1–4)
      const manualReplaySrc = this.destCordSource.get(mm30DestIds[i]);
      let replaySignal = manualReplaySrc
        ? this.readSourceJack(manualReplaySrc, frame)
        : frame.mt44LineOut[i];

      const replayActive =
        this.replayAccessoryPatched[i] || Boolean(accessory?.hasExternalReplayInsert?.(i));
      if (replayActive && accessory?.processReplayAccessory) {
        replaySignal = accessory.processReplayAccessory(i, replaySignal);
      }
      this.outScratch.mm30TapeIn[i] = replaySignal;
    }

    return this.outScratch;
  }

  public exportSessionState(): Pb44SessionState {
    return {
      mixerOutSelectors: [...this.mixerOutSelectors] as Pb44SessionState['mixerOutSelectors'],
      recAccessoryPatched: [...this.recAccessoryPatched] as Pb44SessionState['recAccessoryPatched'],
      replayAccessoryPatched: [
        ...this.replayAccessoryPatched,
      ] as Pb44SessionState['replayAccessoryPatched'],
      patchCords: this.patchCords.map((c) => ({ ...c })),
    };
  }

  public restoreSessionState(state: Pb44SessionState): void {
    for (let i = 0; i < 4; i++) {
      const sel = state.mixerOutSelectors?.[i];
      this.mixerOutSelectors[i] =
        sel === 'bus-l' || sel === 'bus-r' ? sel : 'tape-out';
      this.recAccessoryPatched[i] = Boolean(state.recAccessoryPatched?.[i]);
      this.replayAccessoryPatched[i] = Boolean(state.replayAccessoryPatched?.[i]);
    }
    this.patchCords = Array.isArray(state.patchCords)
      ? state.patchCords.map((c) => ({ ...c }))
      : [];
    this.rebuildCordLookup();
  }
}
