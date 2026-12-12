import { MachineCapabilityProfile } from '../machines/Machine';

export type CassetteFormatId = 'tascam-244-special-4-track' | 'conventional-stereo-cassette';

export type CassetteLengthCode = 'C-60' | 'C-90';

export interface CassetteFormatSpec {
  readonly formatId: CassetteFormatId;
  readonly trackCount: number;
  readonly unidirectional: boolean;
  readonly nominalSpeedMetersPerSec: number;
  readonly tapeThicknessMeters: number; // ~12-18 µm for C60/C90 Type II
  readonly hubRadiusMeters: number; // standard compact cassette hub ~0.011 m
  readonly physicalLengthMeters?: Readonly<Partial<Record<CassetteLengthCode, number>>>;
  readonly nominalDurationMinutes?: Readonly<Partial<Record<CassetteLengthCode, number>>>;
}

export const TASCAM_244_CASSETTE_FORMAT: CassetteFormatSpec = {
  formatId: 'tascam-244-special-4-track',
  trackCount: 4,
  unidirectional: true,
  nominalSpeedMetersPerSec: 0.09525, // 3-3/4 ips = 9.525 cm/s (VERIFIED)
  tapeThicknessMeters: 0.000015, // APPROXIMATION: ~15 µm Type II polyester + oxide
  hubRadiusMeters: 0.011, // APPROXIMATION: ~11 mm standard cassette hub radius
  physicalLengthMeters: {
    'C-60': 85.725, // 15 min * 60 * 0.09525 m/s
    'C-90': 128.5875, // 22.5 min * 60 * 0.09525 m/s
  },
};

export const TEAC_144_CASSETTE_FORMAT: CassetteFormatSpec = {
  formatId: 'tascam-244-special-4-track',
  trackCount: 4,
  unidirectional: true,
  nominalSpeedMetersPerSec: 0.09525, // 3-3/4 ips = 9.525 cm/s (VERIFIED: C-60 = 15 min, C-90 = 22.5 min)
  tapeThicknessMeters: 0.000015, // APPROXIMATION: ~15 µm Type II polyester + oxide
  hubRadiusMeters: 0.011, // APPROXIMATION: ~11 mm standard cassette hub radius
  physicalLengthMeters: {
    'C-60': 85.725,
    'C-90': 128.5875,
  },
};

export const CONVENTIONAL_STEREO_CASSETTE_FORMAT: CassetteFormatSpec = {
  formatId: 'conventional-stereo-cassette',
  trackCount: 2,
  unidirectional: false,
  nominalSpeedMetersPerSec: 0.047625, // 1-7/8 ips (nominal compact cassette stereo speed)
  tapeThicknessMeters: 0.000015,
  hubRadiusMeters: 0.011,
  physicalLengthMeters: {
    'C-60': 85.725, // 30 min per side at 1-7/8 ips, 15 min per side at 3-3/4 ips
    'C-90': 128.5875, // 45 min per side at 1-7/8 ips, 22.5 min per side at 3-3/4 ips
  },
};

export function getCassetteDurationMinutesAt244Speed(lengthCode: CassetteLengthCode): number {
  // Spec 3 (VERIFIED): C-60 = 15 min, C-90 = 22.5 min at 3-3/4 ips
  return lengthCode === 'C-60' ? 15 : 22.5;
}

export function getCassettePhysicalLengthMeters(lengthCode: CassetteLengthCode): number {
  const seconds = getCassetteDurationMinutesAt244Speed(lengthCode) * 60;
  return seconds * TASCAM_244_CASSETTE_FORMAT.nominalSpeedMetersPerSec;
}

export function getCassetteDurationMinutesForSpeed(
  lengthCode: CassetteLengthCode,
  nominalSpeedMetersPerSec: number = TASCAM_244_CASSETTE_FORMAT.nominalSpeedMetersPerSec
): number {
  const lengthMeters = getCassettePhysicalLengthMeters(lengthCode);
  return lengthMeters / Math.max(1e-6, nominalSpeedMetersPerSec) / 60;
}

export function getCassettePhysicalLengthMetersForFormat(
  lengthCode: CassetteLengthCode,
  formatSpec: CassetteFormatSpec = TASCAM_244_CASSETTE_FORMAT
): number {
  const explicitMeters = formatSpec.physicalLengthMeters?.[lengthCode];
  if (typeof explicitMeters === 'number' && Number.isFinite(explicitMeters) && explicitMeters > 0) {
    return explicitMeters;
  }
  const explicitDurationMinutes = formatSpec.nominalDurationMinutes?.[lengthCode];
  if (
    typeof explicitDurationMinutes === 'number' &&
    Number.isFinite(explicitDurationMinutes) &&
    explicitDurationMinutes > 0
  ) {
    return explicitDurationMinutes * 60 * Math.max(1e-6, formatSpec.nominalSpeedMetersPerSec);
  }
  const baseMinutes = formatSpec.unidirectional
    ? getCassetteDurationMinutesAt244Speed(lengthCode)
    : lengthCode === 'C-60'
    ? 30
    : 45;
  return baseMinutes * 60 * Math.max(1e-6, formatSpec.nominalSpeedMetersPerSec);
}

export function getCassetteDurationMinutesForFormat(
  lengthCode: CassetteLengthCode,
  formatSpec: CassetteFormatSpec = TASCAM_244_CASSETTE_FORMAT
): number {
  const lengthMeters = getCassettePhysicalLengthMetersForFormat(lengthCode, formatSpec);
  return lengthMeters / Math.max(1e-6, formatSpec.nominalSpeedMetersPerSec) / 60;
}

export function isCassetteCompatibleWithMachine(
  formatId: CassetteFormatId,
  machine: MachineCapabilityProfile
): { compatible: boolean; reason?: string } {
  if (!machine.supportedCassetteFormats.includes(formatId)) {
    return {
      compatible: false,
      reason: `Formato "${formatId}" incompatible con ${machine.displayName}. Se requiere "${machine.supportedCassetteFormats.join(', ')}".`,
    };
  }
  return { compatible: true };
}
