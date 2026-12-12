import type { TapeFormulationId } from '../dsp/tape/TapeProfiles';
import type { PortastudioHardwareConfig } from '../machines/MachineHardwareConfig';
import {
  CassetteFormatId,
  CassetteLengthCode,
  getCassetteDurationMinutesAt244Speed,
  getCassetteDurationMinutesForFormat,
  getCassettePhysicalLengthMeters,
  getCassettePhysicalLengthMetersForFormat,
} from './CassetteFormat';

export interface MagneticState {
  coercivityRetention: number; // 1.0 = fresh
  cumulativeWritePasses: number;
  cumulativeErasePasses: number;
}

export interface MechanicalState {
  frictionCoefficient: number;
  cumulativeShuttleMeters: number;
  tensionAnomalies: number;
}

export interface ChemicalState {
  storageYears: number;
  ambientTempC: number;
  relativeHumidityPct: number;
  binderIntegrity: number; // 1.0 = pristine
}

export interface ShellState {
  housingIntact: boolean;
  guideRollersSmooth: boolean;
  label: string;
}

export interface TapeDefect {
  id: string;
  position: number; // physical tape position in meters
  length: number; // physical defect length in meters
  type:
    | 'dropout-brief'
    | 'hf-partial-loss'
    | 'severe-loss'
    | 'crease'
    | 'edge-damage'
    | 'contact-issue'
    | 'localized-wear';
  severity: number; // 0..1
  affectedTracks: number[]; // 1..4
}

export interface Generation {
  id: string;
  sourceCassetteId: string;
  targetCassetteId: string;
  sourceMachineId: string;
  targetMachineId: string;
  speedIps: number;
  formulationId: string;
  levelDb: number;
  dbxEnabled: boolean;
  calibrationNote: string;
  dateIso: string;
  generationNumber: number;
}

export interface CassetteHistoryEntry {
  id: string;
  timestampIso: string;
  kind: 'created' | 'recorded' | 'erased' | 'bounced' | 'transport-anomaly' | 'aged';
  description: string;
  tracks?: number[];
  startMeters?: number;
  endMeters?: number;
}

export interface CassetteHistory {
  entries: CassetteHistoryEntry[];
}

export interface CassetteState {
  id: string;
  format: CassetteFormatId;
  formulationId: TapeFormulationId;
  lengthCode: CassetteLengthCode;
  durationMinutes: number;
  totalLengthMeters: number;
  originMachineId: string;
  currentPositionMeters: number;
  magneticState: MagneticState;
  mechanicalState: MechanicalState;
  chemicalState: ChemicalState;
  shellState: ShellState;
  defects: TapeDefect[];
  generations: Generation[];
  history: CassetteHistory;
  legacyMetadata?: {
    originalDurationMinutes?: number;
    originalTotalLengthMeters?: number;
    originalSampleRate?: number;
    migratedAtIso?: string;
    note?: string;
  };
}

export const TAPE_CHUNK_SAMPLES = 48000 * 4; // 4-second sparse blocks at 48 kHz

/**
 * Sparse 4-track physical tape buffer allowing full C-60 (15 min) / C-90 (22.5 min)
 * capacities without pre-allocating hundreds of MB of empty Float32Arrays.
 */
export class SparseTapeMedium {
  private readonly chunks: [
    Map<number, Float32Array>,
    Map<number, Float32Array>,
    Map<number, Float32Array>,
    Map<number, Float32Array>
  ] = [new Map(), new Map(), new Map(), new Map()];

  public readonly totalSamplesPerTrack: number;

  constructor(totalLengthMeters: number, nominalSpeedMetersPerSec: number, sampleRate: number) {
    const totalSeconds = totalLengthMeters / nominalSpeedMetersPerSec;
    this.totalSamplesPerTrack = Math.floor(totalSeconds * sampleRate);
  }

  public readSample(trackIndex: number, sampleIndex: number): number {
    if (trackIndex < 0 || trackIndex > 3 || sampleIndex < 0 || sampleIndex >= this.totalSamplesPerTrack) {
      return 0;
    }
    const chunkId = Math.floor(sampleIndex / TAPE_CHUNK_SAMPLES);
    const chunk = this.chunks[trackIndex].get(chunkId);
    if (!chunk) return 0;
    return chunk[sampleIndex - chunkId * TAPE_CHUNK_SAMPLES];
  }

  public readBlock(
    trackIndex: number,
    startSample: number,
    target: Float32Array,
    count: number = target.length
  ): void {
    if (!Number.isFinite(count) || count <= 0) return;
    const maxCount = Math.min(Math.floor(count), target.length);
    if (maxCount <= 0) return;

    const map = this.chunks[trackIndex];
    if (!map || trackIndex < 0 || trackIndex > 3 || !Number.isFinite(startSample)) {
      target.fill(0, 0, maxCount);
      return;
    }

    let pos = 0;
    let cur = Math.floor(startSample);

    if (cur < 0) {
      const leadZero = Math.min(maxCount, -cur);
      target.fill(0, 0, leadZero);
      pos += leadZero;
      cur += leadZero;
    }

    const total = this.totalSamplesPerTrack;
    while (pos < maxCount && cur < total) {
      const chunkId = Math.floor(cur / TAPE_CHUNK_SAMPLES);
      const offsetInChunk = cur - chunkId * TAPE_CHUNK_SAMPLES;
      const sliceLen = Math.min(
        maxCount - pos,
        TAPE_CHUNK_SAMPLES - offsetInChunk,
        total - cur
      );
      const chunk = map.get(chunkId);
      if (chunk) {
        target.set(chunk.subarray(offsetInChunk, offsetInChunk + sliceLen), pos);
      } else {
        target.fill(0, pos, pos + sliceLen);
      }
      pos += sliceLen;
      cur += sliceLen;
    }

    if (pos < maxCount) {
      target.fill(0, pos, maxCount);
    }
  }

  public writeSample(trackIndex: number, sampleIndex: number, value: number): void {
    if (trackIndex < 0 || trackIndex > 3 || sampleIndex < 0 || sampleIndex >= this.totalSamplesPerTrack) {
      return;
    }
    const chunkId = Math.floor(sampleIndex / TAPE_CHUNK_SAMPLES);
    let chunk = this.chunks[trackIndex].get(chunkId);
    if (!chunk) {
      if (value === 0) return;
      chunk = new Float32Array(TAPE_CHUNK_SAMPLES);
      this.chunks[trackIndex].set(chunkId, chunk);
    }
    chunk[sampleIndex - chunkId * TAPE_CHUNK_SAMPLES] = value;
  }

  public writeBlock(
    trackIndex: number,
    startSample: number,
    source: Float32Array,
    count: number = source.length
  ): void {
    if (
      !Number.isFinite(startSample) ||
      !Number.isFinite(count) ||
      count <= 0 ||
      trackIndex < 0 ||
      trackIndex > 3
    ) {
      return;
    }
    const map = this.chunks[trackIndex];
    const maxCount = Math.min(Math.floor(count), source.length);
    if (maxCount <= 0) return;

    let srcPos = 0;
    let cur = Math.floor(startSample);

    if (cur < 0) {
      const skip = Math.min(maxCount, -cur);
      srcPos += skip;
      cur += skip;
    }

    const total = this.totalSamplesPerTrack;
    while (srcPos < maxCount && cur < total) {
      const chunkId = Math.floor(cur / TAPE_CHUNK_SAMPLES);
      const offsetInChunk = cur - chunkId * TAPE_CHUNK_SAMPLES;
      const sliceLen = Math.min(
        maxCount - srcPos,
        TAPE_CHUNK_SAMPLES - offsetInChunk,
        total - cur
      );
      let chunk = map.get(chunkId);
      if (!chunk) {
        let hasNonZero = false;
        const end = srcPos + sliceLen;
        for (let i = srcPos; i < end; i++) {
          if (source[i] !== 0) {
            hasNonZero = true;
            break;
          }
        }
        if (!hasNonZero) {
          srcPos += sliceLen;
          cur += sliceLen;
          continue;
        }
        chunk = new Float32Array(TAPE_CHUNK_SAMPLES);
        map.set(chunkId, chunk);
      }
      chunk.set(source.subarray(srcPos, srcPos + sliceLen), offsetInChunk);
      srcPos += sliceLen;
      cur += sliceLen;
    }
  }

  /**
   * Imports an exclusively owned chunk buffer (e.g. decoded from persistence or
   * transferred from AudioWorklet). Adopts full aligned chunks without extra copies
   * when the slot is unallocated, falling back to writeBlock for partial/existing chunks.
   */
  public writeOwnedChunk(trackIndex: number, chunkId: number, data: Float32Array): void {
    if (
      trackIndex < 0 ||
      trackIndex > 3 ||
      !Number.isInteger(chunkId) ||
      chunkId < 0 ||
      data.length === 0
    ) {
      return;
    }
    const baseSample = chunkId * TAPE_CHUNK_SAMPLES;
    const total = this.totalSamplesPerTrack;
    if (baseSample >= total) return;

    const map = this.chunks[trackIndex];
    if (
      !map.has(chunkId) &&
      data.length === TAPE_CHUNK_SAMPLES &&
      baseSample + TAPE_CHUNK_SAMPLES <= total &&
      data.byteOffset === 0 &&
      data.buffer.byteLength === TAPE_CHUNK_SAMPLES * Float32Array.BYTES_PER_ELEMENT
    ) {
      for (let i = 0; i < TAPE_CHUNK_SAMPLES; i++) {
        if (data[i] !== 0) {
          map.set(chunkId, data);
          return;
        }
      }
      return;
    }

    this.writeBlock(trackIndex, baseSample, data, Math.min(data.length, total - baseSample));
  }

  public eraseRange(trackIndex: number, startSample: number, endSample: number, residualAttenuation = 0): void {
    if (trackIndex < 0 || trackIndex > 3) return;
    const s0 = Math.max(0, Math.floor(startSample));
    const s1 = Math.min(this.totalSamplesPerTrack, Math.floor(endSample));
    if (s1 <= s0) return;

    const map = this.chunks[trackIndex];
    let cur = s0;
    while (cur < s1) {
      const chunkId = Math.floor(cur / TAPE_CHUNK_SAMPLES);
      const offset = cur - chunkId * TAPE_CHUNK_SAMPLES;
      const sliceLen = Math.min(s1 - cur, TAPE_CHUNK_SAMPLES - offset);
      const chunk = map.get(chunkId);
      if (!chunk) {
        cur += sliceLen;
        continue;
      }
      if (residualAttenuation === 0) {
        if (offset === 0 && sliceLen === TAPE_CHUNK_SAMPLES) {
          map.delete(chunkId);
        } else {
          chunk.fill(0, offset, offset + sliceLen);
        }
      } else {
        const end = offset + sliceLen;
        for (let i = offset; i < end; i++) {
          chunk[i] *= residualAttenuation;
        }
      }
      cur += sliceLen;
    }
  }

  public clear(): void {
    for (let t = 0; t < 4; t++) {
      this.chunks[t].clear();
    }
  }

  public getAllocatedChunkCount(trackIndex: number): number {
    return this.chunks[trackIndex]?.size ?? 0;
  }

  public getAllocatedChunkIds(trackIndex: number): number[] {
    const map = this.chunks[trackIndex];
    if (!map) return [];
    return Array.from(map.keys()).sort((a, b) => a - b);
  }
}

export function createCassetteState(params: {
  id: string;
  label: string;
  formulationId?: CassetteState['formulationId'];
  lengthCode?: CassetteLengthCode;
  hardwareConfig?: PortastudioHardwareConfig;
}): CassetteState {
  const hw = params.hardwareConfig;
  const lengthCode = params.lengthCode ?? hw?.cassette.defaultLengthCode ?? 'C-60';
  const durationMinutes = hw
    ? getCassetteDurationMinutesForFormat(lengthCode, hw.cassette.defaultFormatSpec)
    : getCassetteDurationMinutesAt244Speed(lengthCode);
  const totalLengthMeters = hw
    ? getCassettePhysicalLengthMetersForFormat(lengthCode, hw.cassette.defaultFormatSpec)
    : getCassettePhysicalLengthMeters(lengthCode);
  const formatId = hw ? hw.cassette.defaultFormatSpec.formatId : 'tascam-244-special-4-track';
  const originMachineId = hw ? hw.identity.machineId : 'tascam-244';
  const machineLabel = hw ? hw.identity.shortName : 'CATSAM 244';

  return {
    id: params.id,
    format: formatId,
    formulationId: params.formulationId ?? 'tdk-sa',
    lengthCode,
    durationMinutes,
    totalLengthMeters,
    originMachineId,
    currentPositionMeters: 0,
    magneticState: {
      coercivityRetention: 1.0,
      cumulativeWritePasses: 0,
      cumulativeErasePasses: 0,
    },
    mechanicalState: {
      frictionCoefficient: 1.0,
      cumulativeShuttleMeters: 0,
      tensionAnomalies: 0,
    },
    chemicalState: {
      storageYears: 0,
      ambientTempC: 21,
      relativeHumidityPct: 45,
      binderIntegrity: 1.0,
    },
    shellState: {
      housingIntact: true,
      guideRollersSmooth: true,
      label: params.label,
    },
    defects: [],
    generations: [],
    history: {
      entries: [
        {
          id: `hist-init-${Date.now()}`,
          timestampIso: new Date().toISOString(),
          kind: 'created',
          description: `Cassette ${lengthCode} (${params.formulationId ?? 'tdk-sa'}) creado para ${machineLabel}.`,
        },
      ],
    },
  };
}
