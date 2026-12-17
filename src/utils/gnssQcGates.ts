/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pre-processing Quality Control (QC) Gates & AUSPOS-Standard Session Checks:
 * - Minimum 60-minute session duration gate (hard block < 60 min, caution 60-120 min)
 * - Pairwise common observation overlap duration verification (>= 60 min)
 * - Mandatory user-entered velocity vector validation when epoch transform is active
 * - Observation epoch decimal year extraction
 */

import { JobConfig, Station } from '../types/gnss';

export type SessionDurationStatus = 'BLOCKED' | 'SHORT_WARN' | 'NOMINAL';

export interface DurationAssessment {
  status: SessionDurationStatus;
  minutes: number;
  formattedDuration: string;
  label: string;
}

/**
 * Extracts station observation duration in minutes from RinexOccupation
 */
export function getStationDurationMinutes(station: Station | undefined | null): number {
  if (!station || !station.occupation) return 0;
  const occ = station.occupation;
  if (occ.durationSeconds && occ.durationSeconds > 0) {
    return occ.durationSeconds / 60.0;
  }
  if (occ.lastEpochSec > occ.firstEpochSec) {
    return (occ.lastEpochSec - occ.firstEpochSec) / 60.0;
  }
  return 0;
}

/**
 * Formats minutes cleanly as "ss:dd" (e.g. "02s 15d" or "00:45")
 */
export function formatDurationHoursMinutes(minutes: number): string {
  const safeMin = Math.max(0, Math.round(minutes));
  const hrs = Math.floor(safeMin / 60);
  const mins = safeMin % 60;
  return `${String(hrs).padStart(2, '0')}s ${String(mins).padStart(2, '0')}dk`;
}

/**
 * Evaluates a station's observation duration against minimum (>= 60 min) and recommended (>= 120 min) rules
 */
export function classifyStationDuration(
  station: Station | undefined | null,
  minSessionMinutes = 60,
  recommendedSessionMinutes = 120
): DurationAssessment {
  const minutes = getStationDurationMinutes(station);
  const formattedDuration = formatDurationHoursMinutes(minutes);

  if (minutes < minSessionMinutes - 1e-6) {
    return {
      status: 'BLOCKED',
      minutes,
      formattedDuration,
      label: `Yetersiz Süre (< ${minSessionMinutes} dk)`,
    };
  }
  if (minutes < recommendedSessionMinutes - 1e-6) {
    return {
      status: 'SHORT_WARN',
      minutes,
      formattedDuration,
      label: 'Kısa Oturum (1–2 saat)',
    };
  }
  return {
    status: 'NOMINAL',
    minutes,
    formattedDuration,
    label: 'Nominal (≥ 2 saat)',
  };
}

/**
 * Returns stations blocked due to observation duration < minSessionMinutes (default 60 min)
 */
export function getBlockedDurationStations(
  stations: Record<string, Station> | Station[],
  minSessionMinutes = 60
): Station[] {
  const list = Array.isArray(stations) ? stations : Object.values(stations);
  return list.filter((st) => classifyStationDuration(st, minSessionMinutes).status === 'BLOCKED');
}

/**
 * Returns stations in the 60-120 min caution range
 */
export function getShortWarningDurationStations(
  stations: Record<string, Station> | Station[],
  minSessionMinutes = 60,
  recommendedSessionMinutes = 120
): Station[] {
  const list = Array.isArray(stations) ? stations : Object.values(stations);
  return list.filter(
    (st) => classifyStationDuration(st, minSessionMinutes, recommendedSessionMinutes).status === 'SHORT_WARN'
  );
}

/**
 * Computes common overlapping observation duration in minutes between two stations
 */
export function computeCommonOverlapMinutes(stA: Station, stB: Station): number {
  const occA = stA.occupation;
  const occB = stB.occupation;
  if (!occA || !occB) return 0;

  const startA = occA.firstEpochSec;
  const endA = occA.lastEpochSec;
  const startB = occB.firstEpochSec;
  const endB = occB.lastEpochSec;

  if (startA > 0 && endA > startA && startB > 0 && endB > startB) {
    const overlapSec = Math.max(0, Math.min(endA, endB) - Math.max(startA, startB));
    return overlapSec / 60.0;
  }

  return Math.min(getStationDurationMinutes(stA), getStationDurationMinutes(stB));
}

/**
 * Parses decimal year from a station's RINEX observation date or stored observationEpochDecimal
 */
export function getStationObservationEpochDecimal(station: Station | undefined | null): number {
  if (!station) return 2025.0;
  if (station.observationEpochDecimal && isFinite(station.observationEpochDecimal)) {
    return station.observationEpochDecimal;
  }
  const dateStr = station.occupation?.firstEpochDate || station.observationDateStr;
  if (dateStr) {
    const cleaned = dateStr.replace(' GPS', '').trim().replace(' ', 'T');
    const d = new Date(cleaned);
    if (!isNaN(d.getTime())) {
      const yr = d.getUTCFullYear();
      const startOfYear = Date.UTC(yr, 0, 1);
      const nextYear = Date.UTC(yr + 1, 0, 1);
      return yr + (d.getTime() - startOfYear) / (nextYear - startOfYear);
    }
  }
  return 2025.0;
}

/**
 * Determines whether a station acts as a fixed/CORS reference station
 */
export function isFixedReferenceStation(station: Station | undefined | null): boolean {
  if (!station) return false;
  return (
    station.type === 'CORS' ||
    Boolean(station.isFixed?.x && station.isFixed?.y && station.isFixed?.z)
  );
}

/**
 * Checks whether user-entered station velocity is required for epoch transformation
 */
export function isEpochTransformRequired(
  stations: Record<string, Station> | Station[],
  config?: JobConfig
): boolean {
  if (!config || config.enableEpochTransform === false) return false;
  const targetEpoch = config.targetEpoch ?? 2005.0;
  const list = Array.isArray(stations) ? stations : Object.values(stations);
  if (list.length === 0) return true;
  return list.some((st) => Math.abs(getStationObservationEpochDecimal(st) - targetEpoch) > 0.005);
}

/**
 * Checks whether a station satisfies velocity requirements for epoch transformation:
 * - Fixed/CORS stations require user-entered velocity when obs epoch != target epoch.
 * - Rover (GROUND) stations do NOT require manual velocity entry (they inherit IDW-interpolated velocity from fixed/CORS stations).
 */
export function isStationVelocityEntered(station: Station | undefined | null, config?: JobConfig): boolean {
  if (!station) return false;
  if (config && config.enableEpochTransform === false) return true;
  if (!isFixedReferenceStation(station)) return true;
  const targetEpoch = config?.targetEpoch ?? 2005.0;
  const obsEpoch = getStationObservationEpochDecimal(station);
  if (Math.abs(obsEpoch - targetEpoch) <= 0.005) return true;
  return station.velocity?.enteredByUser === true;
}

/**
 * Returns fixed/CORS stations missing a user-entered velocity vector when epoch transform applies
 */
export function getMissingVelocityStations(
  stations: Record<string, Station> | Station[],
  config?: JobConfig
): Station[] {
  const list = Array.isArray(stations) ? stations : Object.values(stations);
  return list.filter((st) => isFixedReferenceStation(st) && !isStationVelocityEntered(st, config));
}

export interface ResolvedStationVelocity {
  veMmYr: number;
  vnMmYr: number;
  vuMmYr: number;
  source: 'USER' | 'IDW_INTERPOLATED' | 'FIXED_TRANSFER';
  referenceStations: string[];
}

function stationDistanceMeters(a: Station, b: Station): number {
  const hasEcefA = a.x !== 0 || a.y !== 0 || a.z !== 0;
  const hasEcefB = b.x !== 0 || b.y !== 0 || b.z !== 0;
  if (hasEcefA && hasEcefB) {
    return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
  }
  const dLat = ((a.lat - b.lat) * Math.PI) / 180;
  const dLon = ((a.lon - b.lon) * Math.PI) / 180;
  const meanLat = (((a.lat + b.lat) / 2) * Math.PI) / 180;
  const r = 6371000.0;
  return r * Math.hypot(dLat, dLon * Math.cos(meanLat));
}

/**
 * Interpolates a rover station's velocity vector (Ve, Vn, Vu in mm/yr) from surrounding
 * fixed/CORS stations using Inverse Distance Weighting (IDW, power p = 2).
 * If only 1 fixed station has a velocity, transfers that station's velocity directly.
 */
export function interpolateVelocityFromFixedStations(
  targetStation: Station,
  allStations: Record<string, Station> | Station[]
): ResolvedStationVelocity | null {
  const list = Array.isArray(allStations) ? allStations : Object.values(allStations);
  const fixedRefs = list.filter(
    (ref) =>
      ref.id !== targetStation.id &&
      isFixedReferenceStation(ref) &&
      ref.velocity?.enteredByUser === true
  );

  if (fixedRefs.length === 0) return null;

  if (fixedRefs.length === 1) {
    const ref = fixedRefs[0];
    return {
      veMmYr: ref.velocity!.veMmYr,
      vnMmYr: ref.velocity!.vnMmYr,
      vuMmYr: ref.velocity!.vuMmYr,
      source: 'FIXED_TRANSFER',
      referenceStations: [ref.name],
    };
  }

  let wSum = 0;
  let veSum = 0;
  let vnSum = 0;
  let vuSum = 0;
  const refNames: string[] = [];

  for (const ref of fixedRefs) {
    const dist = stationDistanceMeters(targetStation, ref);
    if (dist < 1.0) {
      return {
        veMmYr: ref.velocity!.veMmYr,
        vnMmYr: ref.velocity!.vnMmYr,
        vuMmYr: ref.velocity!.vuMmYr,
        source: 'FIXED_TRANSFER',
        referenceStations: [ref.name],
      };
    }
    const w = 1.0 / (dist * dist);
    wSum += w;
    veSum += w * ref.velocity!.veMmYr;
    vnSum += w * ref.velocity!.vnMmYr;
    vuSum += w * ref.velocity!.vuMmYr;
    refNames.push(ref.name);
  }

  if (wSum <= 0) return null;

  return {
    veMmYr: Math.round((veSum / wSum) * 100) / 100,
    vnMmYr: Math.round((vnSum / wSum) * 100) / 100,
    vuMmYr: Math.round((vuSum / wSum) * 100) / 100,
    source: 'IDW_INTERPOLATED',
    referenceStations: refNames,
  };
}

/**
 * Resolves the effective velocity vector for any station:
 * 1. Explicit user-entered velocity (always used for fixed/CORS, optional override for rovers)
 * 2. Automatic IDW / transfer interpolation from fixed/CORS stations for rovers
 */
export function resolveEffectiveStationVelocity(
  station: Station | undefined | null,
  allStations: Record<string, Station> | Station[],
  config?: JobConfig
): ResolvedStationVelocity | null {
  if (!station) return null;
  if (config && config.enableEpochTransform === false) return null;

  if (station.velocity?.enteredByUser === true) {
    return {
      veMmYr: station.velocity.veMmYr,
      vnMmYr: station.velocity.vnMmYr,
      vuMmYr: station.velocity.vuMmYr,
      source: 'USER',
      referenceStations: [station.name],
    };
  }

  if (!isFixedReferenceStation(station)) {
    return interpolateVelocityFromFixedStations(station, allStations);
  }

  return null;
}

