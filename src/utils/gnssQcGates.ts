/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pre-processing Quality Control (QC) Gates & AUSPOS-Standard Session Checks:
 * - Minimum 60-minute session duration gate (hard block < 60 min, caution 60-120 min)
 * - Pairwise common observation overlap duration verification (>= 60 min)
 * - Observation epoch decimal year extraction
 */

import { Station } from '../types/gnss';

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
