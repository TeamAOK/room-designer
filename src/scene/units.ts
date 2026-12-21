import type { UnitSystem } from './schema';

const METERS_TO_FEET = 3.280839895;
const SQ_METERS_TO_SQ_FEET = 10.763910417;

export function formatLength(meters: number, unit: UnitSystem, decimals?: number): string {
  if (!Number.isFinite(meters)) return '0';
  switch (unit) {
    case 'mm':
      return `${Math.round(meters * 1000)} mm`;
    case 'cm':
      return `${Math.round(meters * 100)} cm`;
    case 'ft': {
      const totalInches = Math.round(meters * METERS_TO_FEET * 12);
      const sign = totalInches < 0 ? '-' : '';
      const abs = Math.abs(totalInches);
      const feet = Math.floor(abs / 12);
      const inches = abs % 12;
      if (inches === 0) return `${sign}${feet}'`;
      return `${sign}${feet}'${inches}"`;
    }
    case 'm':
    default: {
      const d = decimals ?? 2;
      return `${meters.toFixed(d)} m`;
    }
  }
}

export function formatCompactLength(meters: number, unit: UnitSystem): string {
  if (!Number.isFinite(meters)) return '0';
  switch (unit) {
    case 'mm':
      return `${Math.round(meters * 1000)}mm`;
    case 'cm':
      return `${Math.round(meters * 100)}cm`;
    case 'ft': {
      const totalInches = Math.round(meters * METERS_TO_FEET * 12);
      const feet = Math.floor(Math.abs(totalInches) / 12);
      const inches = Math.abs(totalInches) % 12;
      return inches === 0 ? `${feet}'` : `${feet}'${inches}"`;
    }
    case 'm':
    default:
      return `${Number(meters.toFixed(2))}m`;
  }
}

export function formatArea(sqMeters: number, unit: UnitSystem): string {
  if (!Number.isFinite(sqMeters) || sqMeters <= 0) {
    return unit === 'ft' ? '0 sq ft' : '0.0 m²';
  }
  if (unit === 'ft') {
    return `${Math.round(sqMeters * SQ_METERS_TO_SQ_FEET)} sq ft`;
  }
  return `${sqMeters.toFixed(1)} m²`;
}

export function formatDimensions2D(widthM: number, depthM: number, unit: UnitSystem): string {
  if (widthM <= 0 && depthM <= 0) return 'Empty canvas';
  return `${formatCompactLength(widthM, unit)} × ${formatCompactLength(depthM, unit)}`;
}

export function formatDimensions3D(
  widthM: number,
  depthM: number,
  heightM: number,
  unit: UnitSystem
): string {
  return `${formatCompactLength(widthM, unit)} × ${formatCompactLength(depthM, unit)} × ${formatCompactLength(heightM, unit)}`;
}

export function toUnitNumber(meters: number, unit: UnitSystem): number {
  switch (unit) {
    case 'mm':
      return Math.round(meters * 1000);
    case 'cm':
      return Math.round(meters * 1000) / 10;
    case 'ft':
      return Math.round(meters * METERS_TO_FEET * 100) / 100;
    case 'm':
    default:
      return Math.round(meters * 100) / 100;
  }
}

export function fromUnitNumber(value: number, unit: UnitSystem): number {
  switch (unit) {
    case 'mm':
      return value / 1000;
    case 'cm':
      return value / 100;
    case 'ft':
      return value / METERS_TO_FEET;
    case 'm':
    default:
      return value;
  }
}

export function unitSuffix(unit: UnitSystem): string {
  return unit === 'ft' ? 'ft' : unit;
}

export function unitStep(unit: UnitSystem): number {
  switch (unit) {
    case 'mm':
      return 10;
    case 'cm':
      return 1;
    case 'ft':
      return 0.1;
    case 'm':
    default:
      return 0.05;
  }
}

export function getGridStepMeters(unit: UnitSystem): number {
  return unit === 'ft' ? 0.3048 : 0.5;
}

export function getSnapStepMeters(unit: UnitSystem): number {
  return unit === 'ft' ? 0.0762 : 0.05; // 3 in or 5 cm
}

export function metersToFeet(meters: number): number {
  return Number((meters * METERS_TO_FEET).toFixed(2));
}

export function sqMetersToSqFeet(sqMeters: number): number {
  return Number((sqMeters * SQ_METERS_TO_SQ_FEET).toFixed(1));
}
