/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * Geodesy, ANTEX, Loop Closure & 3D Gauss-Markov Adjustment Engine
 * Full mathematical implementation conforming to TUREF / ITRF96, GRS80 & RTKLIB.
 */

import * as XLSX from 'xlsx';
import {
  Station,
  BaselineVector,
  LoopClosure,
  LoopBaselineLeg,
  AdjustmentResult,
  JobConfig,
  IgsOrbitInfo,
  ExcludedBaselineRecord,
  ProcessingStandardsSummary,
} from '../types/gnss';
import {
  getStationDurationMinutes,
  getStationObservationEpochDecimal,
} from './gnssQcGates';

/**
 * Calculates detailed IGS Precise Orbit Product information for a given observation date
 */
export function getIgsProductDetails(dateStr?: string, epochDecimal?: number): IgsOrbitInfo | null {
  if (!dateStr && !epochDecimal) return null;

  let timeMs = 0;
  if (dateStr) {
    const cleaned = dateStr.replace(' GPS', '').replace(' (Dosya uzantısından)', '').trim();
    const isoCandidate = /^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}/.test(cleaned) && !/[Zz]|[+-]\d{2}:?\d{2}$/.test(cleaned)
      ? cleaned.replace(' ', 'T') + 'Z'
      : cleaned;
    const d = new Date(isoCandidate);
    if (!isNaN(d.getTime())) {
      timeMs = d.getTime();
    }
  }

  if (timeMs === 0 && epochDecimal && epochDecimal > 1980) {
    const year = Math.floor(epochDecimal);
    const fraction = epochDecimal - year;
    const isLeap = (year % 4 === 0 && year % 100 !== 0) || (year % 400 === 0);
    const totalDaysYear = isLeap ? 366 : 365;
    const dayOfYear = Math.floor(fraction * totalDaysYear) + 1;
    const d = new Date(Date.UTC(year, 0, dayOfYear));
    timeMs = d.getTime();
  }

  if (timeMs === 0) return null;

  const obsDate = new Date(timeMs);
  const nowMs = Date.now();
  const diffDaysFromNow = (nowMs - timeMs) / (86400 * 1000);

  // GPS Epoch: January 6, 1980
  const gpsEpochMs = Date.UTC(1980, 0, 6, 0, 0, 0);
  const diffGpsMs = timeMs - gpsEpochMs;
  if (diffGpsMs < 0) return null;

  const totalDays = Math.floor(diffGpsMs / (86400 * 1000));
  const week = Math.floor(totalDays / 7);
  const dayOfWeek = totalDays % 7;

  // Year & Day of Year (DOY)
  const startOfYear = new Date(Date.UTC(obsDate.getUTCFullYear(), 0, 1));
  const doy = Math.floor((timeMs - startOfYear.getTime()) / (86400 * 1000)) + 1;
  const year = obsDate.getUTCFullYear();
  const doyStr = String(doy).padStart(3, '0');

  // Product Selection based on IGS publication latency:
  // Final: ~12-14 days latency (< 2.5 cm orbit accuracy)
  // Rapid (IGR): ~17-41 hours latency (< 2.5 cm orbit accuracy)
  // Ultra-Rapid (IGU): Real-time / hourly (< 3-5 cm orbit accuracy)
  let productType: 'FINAL' | 'RAPID' | 'ULTRA_RAPID' = 'FINAL';
  let accuracyEstimate = '< 2.5 cm (IGS Final Yörünge)';
  let recommendationText = 'IGS Final Yörünge ürünü mevcut.';

  let legacyPrefix = 'igs';
  let modernPrefix = 'IGS0OPSFIN';
  let clkPrefix = 'IGS0OPSFIN';
  let durationStr = '01D';
  let samplingStr = '15M';
  let clkSamplingStr = '30S';

  if (diffDaysFromNow < 2) {
    productType = 'ULTRA_RAPID';
    legacyPrefix = 'igu';
    modernPrefix = 'IGS0OPSULT';
    // Note: IGS Ultra-Rapid does not publish a standalone .CLK file; standalone clocks start at Rapid (IGS0OPSRAP)
    clkPrefix = 'IGS0OPSRAP';
    durationStr = '02D';
    samplingStr = '15M';
    clkSamplingStr = '05M';
    accuracyEstimate = '< 5.0 cm (Hızlı Ön Çözüm)';
    recommendationText = 'Gözlem çok yeni (< 2 gün). IGS Ultra-Rapid (IGU) SP3 veya ~17 saat gecikmeli Rapid (IGR) SP3/CLK ürünü kullanılabilir.';
  } else if (diffDaysFromNow < 13) {
    productType = 'RAPID';
    legacyPrefix = 'igr';
    modernPrefix = 'IGS0OPSRAP';
    clkPrefix = 'IGS0OPSRAP';
    durationStr = '01D';
    samplingStr = '15M';
    clkSamplingStr = '05M';
    accuracyEstimate = '< 2.5 cm (Yüksek Hassasiyet)';
    recommendationText = 'Gözlem 2-13 gün önce yapılmış. IGS Rapid (IGR) ürünü hazır ve kullanılabilir.';
  }

  // IGS Long Product Filenames standard (adopted since GPS Week 2238 / Nov 27, 2022):
  // Format: {AC}0{TYPE}{SOL}_{YYYY}{DDD}0000_{DUR}_{SMP}_{CONTENT}.{EXT}.gz
  const isModernIgs = week >= 2238;
  const modernName = `${modernPrefix}_${year}${doyStr}0000_${durationStr}_${samplingStr}_ORB.SP3.gz`;
  const clkDurationStr = productType === 'ULTRA_RAPID' ? '01D' : durationStr;
  const modernClkName = `${clkPrefix}_${year}${doyStr}0000_${clkDurationStr}_${clkSamplingStr}_CLK.CLK.gz`;
  const legacySp3Name = productType === 'ULTRA_RAPID' ? `igu${week}${dayOfWeek}_18.sp3.Z` : `${legacyPrefix}${week}${dayOfWeek}.sp3.Z`;
  const legacyClkName = productType === 'ULTRA_RAPID' ? `igr${week}${dayOfWeek}.clk.Z` : `${legacyPrefix}${week}${dayOfWeek}.clk.Z`;

  const productName = isModernIgs ? modernName : legacySp3Name;
  const legacyName = legacySp3Name;
  const clkName = isModernIgs ? modernClkName : legacyClkName;

  // BKG (Germany) - Active open public HTTPS mirror, NO Earthdata login required
  const bkgUrl = `https://igs.bkg.bund.de/root_ftp/IGS/products/${week}/${productName}`;
  const bkgFolderUrl = `https://igs.bkg.bund.de/root_ftp/IGS/products/${week}/`;
  const bkgAcFolderUrl = `https://igs.bkg.bund.de/root_ftp/IGSac/products/${week}/`;

  // CDDIS (NASA) - Primary global archive direct file URLs
  const cddisUrl = `https://cddis.nasa.gov/archive/gnss/products/${week}/${productName}`;
  const cddisClkUrl = `https://cddis.nasa.gov/archive/gnss/products/${week}/${clkName}`;
  const cddisFolderUrl = `https://cddis.nasa.gov/archive/gnss/products/${week}/`;

  // Legacy IGN reference kept for type compatibility (igs.ign.fr is frequently unreachable)
  const ignUrl = bkgUrl;
  const ignFolderUrl = bkgFolderUrl;

  const dateFormatted = obsDate.toISOString().replace('T', ' ').substring(0, 19) + ' UTC';

  return {
    gpsWeek: week,
    dayOfWeek,
    dateStr: dateFormatted,
    year,
    doy,
    productType,
    productName,
    legacyName,
    clkName,
    cddisUrl,
    cddisClkUrl,
    cddisFolderUrl,
    ignUrl,
    ignFolderUrl,
    bkgUrl,
    bkgFolderUrl,
    bkgAcFolderUrl,
    latencyDays: Math.floor(diffDaysFromNow),
    accuracyEstimate,
    recommendationText,
  };
}

// ============================================================================
// GRS80 ELLIPSOID CONSTANTS & GEODETIC TRANSFORMATIONS
// ============================================================================
export const GRS80 = {
  a: 6378137.0, // Semi-major axis (m)
  invF: 298.257222101, // 1/f
  get f() { return 1.0 / this.invF; },
  get b() { return this.a * (1.0 - this.f); }, // 6356752.314140356
  get e2() { return (this.a * this.a - this.b * this.b) / (this.a * this.a); }, // 0.00669438002290
  get ePrime2() { return (this.a * this.a - this.b * this.b) / (this.b * this.b); },
};

/**
 * Converts date string or decimal epoch into GPS Week and Day of Week (e.g. "2318-6")
 */
export function getGpsWeekDay(dateStr?: string, epochDecimal?: number): string {
  if (!dateStr && !epochDecimal) return '-';

  let timeMs = 0;
  if (dateStr) {
    const cleaned = dateStr.replace(' GPS', '').trim();
    const d = new Date(cleaned);
    if (!isNaN(d.getTime())) {
      timeMs = d.getTime();
    }
  }

  if (timeMs === 0 && epochDecimal && epochDecimal > 1980) {
    const year = Math.floor(epochDecimal);
    const fraction = epochDecimal - year;
    const isLeap = (year % 4 === 0 && year % 100 !== 0) || (year % 400 === 0);
    const totalDaysYear = isLeap ? 366 : 365;
    const dayOfYear = Math.floor(fraction * totalDaysYear) + 1;
    
    const d = new Date(Date.UTC(year, 0, dayOfYear));
    timeMs = d.getTime();
  }

  if (timeMs === 0) return '-';

  // GPS Epoch: January 6, 1980 00:00:00 UTC
  const gpsEpochMs = Date.UTC(1980, 0, 6, 0, 0, 0);
  const diffMs = timeMs - gpsEpochMs;
  if (diffMs < 0) return '-';

  const totalDays = Math.floor(diffMs / (86400 * 1000));
  const week = Math.floor(totalDays / 7);
  const dayOfWeek = totalDays % 7;

  return `${week}-${dayOfWeek}`;
}

/**
 * Returns short clean antenna model code e.g. "TRM57971.00" or "CHCI83"
 */
export function getShortAntennaName(modelStr?: string): string {
  if (!modelStr) return '-';
  const raw = modelStr;
  const clean = modelStr.trim();
  if (!clean || clean === 'UNKNOWN' || clean === 'NONE') return '-';

  // Extract from parenthesized format e.g. "... (TRM57971.00)"
  const matchParen = clean.match(/\(([^)]+)\)$/);
  if (matchParen && matchParen[1] && !matchParen[1].startsWith('S/N:')) {
    return matchParen[1].trim();
  }

  // Handle 20-char ANTEX format: columns 0-16 model + columns 16-20 radome
  if (raw.length === 20) {
    const modelPart = raw.slice(0, 16).trim();
    if (modelPart) return modelPart;
  }

  // Handle "Mfg MODEL [RADOME]" format (e.g. "Genel / Belirtilmemiş TRM57971.00 [NONE]")
  const bracketMatch = clean.match(/^(.+?)\s+\[[^\]]+\](?:\s*\(S\/N:[^)]+\))?$/);
  if (bracketMatch) {
    const tokens = bracketMatch[1].trim().split(/\s+/);
    const last = tokens[tokens.length - 1];
    if (last && last !== '/') return last;
  }

  // Extract first token e.g. "CHCI83" or "TRM57971.00"
  const firstToken = clean.split(/\s+/)[0];
  return firstToken || clean;
}

/**
 * Always returns 0 (GMT+00:00 / UTC-GPS standard across the application).
 */
export function getTimeZoneOffsetHours(_timeZoneStr: string = 'GMT+00:00'): number {
  return 0;
}

/**
 * Formats a GPS/UTC date string strictly in GMT+00:00 (UTC / GPS) without browser-local timezone shifting.
 */
export function adjustDateStringToTimeZone(dateStr: string | undefined, _timeZoneStr: string = 'GMT+00:00'): string {
  if (!dateStr || dateStr === '-') return '-';

  const cleaned = dateStr
    .replace(/\s+GPS\b/i, '')
    .replace(/\s+UTC\b/i, '')
    .replace(' (Dosya uzantısından)', '')
    .trim();
  const isoCandidate = /^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(cleaned)
    ? cleaned.replace(/\s+/, 'T') + 'Z'
    : cleaned;
  const d = new Date(isoCandidate);
  if (isNaN(d.getTime())) return dateStr;

  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mi = String(d.getUTCMinutes()).padStart(2, '0');
  const ss = String(d.getUTCSeconds()).padStart(2, '0');

  return `${yyyy}-${mm}-${dd} ${hh}:${mi}:${ss}`;
}

/**
 * Degrees to Radians
 */
export function degToRad(deg: number): number {
  return (deg * Math.PI) / 180.0;
}

/**
 * Radians to Degrees
 */
export function radToDeg(rad: number): number {
  return (rad * 180.0) / Math.PI;
}

/**
 * Degrees to Gon (Grad)
 */
export function degToGon(deg: number): number {
  return (deg * 200.0) / 180.0;
}

/**
 * Gon to Degrees
 */
export function gonToDeg(gon: number): number {
  return (gon * 180.0) / 200.0;
}

/**
 * Geodetic Coordinates (Lat, Lon in deg, Ellipsoidal Height in m) to ECEF (X, Y, Z in m)
 */
export function geodeticToEcef(latDeg: number, lonDeg: number, h: number): { x: number; y: number; z: number } {
  const phi = degToRad(latDeg);
  const lam = degToRad(lonDeg);
  const sinPhi = Math.sin(phi);
  const cosPhi = Math.cos(phi);
  const sinLam = Math.sin(lam);
  const cosLam = Math.cos(lam);

  const N = GRS80.a / Math.sqrt(1.0 - GRS80.e2 * sinPhi * sinPhi);

  const x = (N + h) * cosPhi * cosLam;
  const y = (N + h) * cosPhi * sinLam;
  const z = (N * (1.0 - GRS80.e2) + h) * sinPhi;

  return { x, y, z };
}

/**
 * ECEF Coordinates (X, Y, Z in m) to Geodetic (Lat, Lon in deg, Ellipsoidal Height in m)
 * Using Bowring's closed-form algorithm (accurate to sub-millimeter level).
 */
export function ecefToGeodetic(x: number, y: number, z: number): { lat: number; lon: number; h: number } {
  const p = Math.sqrt(x * x + y * y);
  if (p < 1e-6) {
    // Pole singularity
    const lat = z >= 0 ? 90.0 : -90.0;
    const h = Math.abs(z) - GRS80.b;
    return { lat, lon: 0.0, h };
  }

  const lonRad = Math.atan2(y, x);
  const theta = Math.atan2(z * GRS80.a, p * GRS80.b);
  const sinTheta = Math.sin(theta);
  const cosTheta = Math.cos(theta);

  const latRad = Math.atan2(
    z + GRS80.ePrime2 * GRS80.b * sinTheta * sinTheta * sinTheta,
    p - GRS80.e2 * GRS80.a * cosTheta * cosTheta * cosTheta
  );

  const sinPhi = Math.sin(latRad);
  const cosPhi = Math.cos(latRad);
  const N = GRS80.a / Math.sqrt(1.0 - GRS80.e2 * sinPhi * sinPhi);
  const h = p / cosPhi - N;

  let lonDeg = radToDeg(lonRad);
  if (lonDeg > 180.0) lonDeg -= 360.0;

  return {
    lat: radToDeg(latRad),
    lon: lonDeg,
    h,
  };
}

/**
 * Transverse Mercator Forward Projection (Gauss-Krüger / TUREF / ITRF96)
 * DOM: Central Meridian (e.g., 27, 30, 33, 36, 39, 42).
 * Returns Easting (Sağa Değer with 500,000 false easting) and Northing (Yukarı Değer).
 */
export function geodeticToTM(latDeg: number, lonDeg: number, domDeg: number): { projY: number; projX: number } {
  const phi = degToRad(latDeg);
  const lam0 = degToRad(domDeg);
  const lam = degToRad(lonDeg);
  const l = lam - lam0;

  const sinPhi = Math.sin(phi);
  const cosPhi = Math.cos(phi);
  const tanPhi = Math.tan(phi);

  const e2 = GRS80.e2;
  const eta2 = GRS80.ePrime2 * cosPhi * cosPhi;
  const N = GRS80.a / Math.sqrt(1.0 - e2 * sinPhi * sinPhi);

  // Meridian arc calculation parameters for GRS80
  const a0 = 1.0 - e2 / 4.0 - (3.0 * e2 * e2) / 64.0 - (5.0 * e2 * e2 * e2) / 256.0;
  const a2 = (3.0 / 8.0) * (e2 + (e2 * e2) / 4.0 + (15.0 * e2 * e2 * e2) / 128.0);
  const a4 = (15.0 / 256.0) * (e2 * e2 + (3.0 * e2 * e2 * e2) / 4.0);
  const a6 = (35.0 / 3072.0) * (e2 * e2 * e2);

  const M = GRS80.a * (a0 * phi - a2 * Math.sin(2.0 * phi) + a4 * Math.sin(4.0 * phi) - a6 * Math.sin(6.0 * phi));

  // Series expansion
  const l2 = l * l;
  const l3 = l2 * l;
  const l4 = l2 * l2;
  const l5 = l4 * l;
  const l6 = l3 * l3;

  const t = tanPhi;
  const t2 = t * t;
  const t4 = t2 * t2;

  const c = cosPhi;
  const c3 = c * c * c;
  const c5 = c3 * c * c;

  const xTerm1 = (l2 / 2.0) * N * sinPhi * cosPhi;
  const xTerm2 = (l4 / 24.0) * N * sinPhi * c3 * (5.0 - t2 + 9.0 * eta2 + 4.0 * eta2 * eta2);
  const xTerm3 = (l6 / 720.0) * N * sinPhi * c5 * (61.0 - 58.0 * t2 + t4 + 270.0 * eta2 - 330.0 * t2 * eta2);
  const projX = M + xTerm1 + xTerm2 + xTerm3;

  const yTerm1 = l * N * cosPhi;
  const yTerm2 = (l3 / 6.0) * N * c3 * (1.0 - t2 + eta2);
  const yTerm3 = (l5 / 120.0) * N * c5 * (5.0 - 18.0 * t2 + t4 + 14.0 * eta2 - 58.0 * t2 * eta2);
  const projY = 500000.0 + yTerm1 + yTerm2 + yTerm3;

  return { projY, projX };
}

/**
 * Transverse Mercator Inverse Projection
 */
export function tmToGeodetic(projY: number, projX: number, domDeg: number): { lat: number; lon: number } {
  const y = projY - 500000.0;
  const x = projX;
  const lam0 = degToRad(domDeg);

  const e2 = GRS80.e2;
  const ePrime2 = GRS80.ePrime2;

  // Approximate footpoint latitude
  const a0 = 1.0 - e2 / 4.0 - (3.0 * e2 * e2) / 64.0 - (5.0 * e2 * e2 * e2) / 256.0;
  const a2 = (3.0 / 8.0) * (e2 + (e2 * e2) / 4.0 + (15.0 * e2 * e2 * e2) / 128.0);
  const a4 = (15.0 / 256.0) * (e2 * e2 + (3.0 * e2 * e2 * e2) / 4.0);
  const a6 = (35.0 / 3072.0) * (e2 * e2 * e2);

  let phiF = x / (GRS80.a * a0);
  for (let iter = 0; iter < 5; iter++) {
    const Mf = GRS80.a * (a0 * phiF - a2 * Math.sin(2.0 * phiF) + a4 * Math.sin(4.0 * phiF) - a6 * Math.sin(6.0 * phiF));
    const dM = x - Mf;
    const sinPhiF = Math.sin(phiF);
    const Nf = GRS80.a / Math.sqrt(1.0 - e2 * sinPhiF * sinPhiF);
    const dPhi = dM / Nf;
    phiF += dPhi;
    if (Math.abs(dPhi) < 1e-11) break;
  }

  const sinF = Math.sin(phiF);
  const cosF = Math.cos(phiF);
  const tanF = Math.tan(phiF);
  const tF = tanF;
  const tF2 = tF * tF;
  const tF4 = tF2 * tF2;

  const etaF2 = ePrime2 * cosF * cosF;
  const Nf = GRS80.a / Math.sqrt(1.0 - e2 * sinF * sinF);
  const MfRadius = (GRS80.a * (1.0 - e2)) / Math.pow(1.0 - e2 * sinF * sinF, 1.5);

  const yN = y / Nf;
  const yN2 = yN * yN;
  const yN3 = yN2 * yN;
  const yN4 = yN2 * yN2;
  const yN5 = yN4 * yN;
  const yN6 = yN3 * yN3;

  const phiTerm1 = (tF * Nf) / (2.0 * MfRadius) * yN2;
  const phiTerm2 = (tF * Nf) / (24.0 * MfRadius) * (5.0 + 3.0 * tF2 + etaF2 - 9.0 * etaF2 * tF2) * yN4;
  const phiTerm3 = (tF * Nf) / (720.0 * MfRadius) * (61.0 + 90.0 * tF2 + 45.0 * tF4) * yN6;
  const latRad = phiF - phiTerm1 + phiTerm2 - phiTerm3;

  const lamTerm1 = (1.0 / cosF) * yN;
  const lamTerm2 = (1.0 / (6.0 * cosF)) * (1.0 + 2.0 * tF2 + etaF2) * yN3;
  const lamTerm3 = (1.0 / (120.0 * cosF)) * (5.0 + 28.0 * tF2 + 24.0 * tF4 + 6.0 * etaF2 + 8.0 * etaF2 * tF2) * yN5;
  const lonRad = lam0 + lamTerm1 - lamTerm2 + lamTerm3;

  return {
    lat: radToDeg(latRad),
    lon: radToDeg(lonRad),
  };
}

/**
 * Rotate ECEF displacement (dx, dy, dz) to Local Topocentric (East, North, Up)
 */
export function ecefToEnu(dx: number, dy: number, dz: number, latDeg: number, lonDeg: number): { e: number; n: number; u: number } {
  const phi = degToRad(latDeg);
  const lam = degToRad(lonDeg);

  const sinPhi = Math.sin(phi);
  const cosPhi = Math.cos(phi);
  const sinLam = Math.sin(lam);
  const cosLam = Math.cos(lam);

  const e = -sinLam * dx + cosLam * dy;
  const n = -sinPhi * cosLam * dx - sinPhi * sinLam * dy + cosPhi * dz;
  const u = cosPhi * cosLam * dx + cosPhi * sinLam * dy + sinPhi * dz;

  return { e, n, u };
}

/**
 * Rotate Local Topocentric (de, dn, du) to ECEF displacement (dx, dy, dz)
 */
export function enuToEcef(de: number, dn: number, du: number, latDeg: number, lonDeg: number): { dx: number; dy: number; dz: number } {
  const phi = degToRad(latDeg);
  const lam = degToRad(lonDeg);

  const sinPhi = Math.sin(phi);
  const cosPhi = Math.cos(phi);
  const sinLam = Math.sin(lam);
  const cosLam = Math.cos(lam);

  const dx = -sinLam * de - sinPhi * cosLam * dn + cosPhi * cosLam * du;
  const dy = cosLam * de - sinPhi * sinLam * dn + cosPhi * sinLam * du;
  const dz = cosPhi * dn + sinPhi * du;

  return { dx, dy, dz };
}

// ============================================================================
// ANTENNA HEIGHT TRANSFORMATION & ANTEX PARSER
// ============================================================================

/**
 * Computes True Vertical Height of the Antenna Reference Point (ARP) above the ground marker.
 * 
 * - Vertical measurement (Düşey / Sabit Jalon / Pilye):
 *   The height is measured directly along the vertical axis from the ground mark to the ARP (bottom of antenna).
 *   No slant reduction or notch offset applies:
 *   h_arp = measuredH
 * 
 * - Slant measurement (Eğik / Sehpa / Ölçü Çentiği):
 *   The height is measured from the ground mark to the outer measuring mark / notch (SHMP / bumper).
 *   R = horizontal distance from vertical antenna axis to the notch.
 *   notchOffset = vertical distance of the notch ABOVE the ARP plane (pre-amp base).
 *   By Pythagoras:
 *   h_notch = sqrt(max(0, s_slant^2 - R^2))
 *   Since the notch is ABOVE the ARP, we subtract the notch offset to reach the ARP:
 *   h_arp = h_notch - notchOffset
 */
function roundDecimalHalfUp(value: number, decimals: number): number {
  if (!Number.isFinite(value)) return 0;
  const factor = Math.pow(10, decimals);
  const eps = (value >= 0 ? 1 : -1) * 1e-9;
  return Math.round(value * factor + eps) / factor;
}

/**
 * Checks whether a slant antenna measurement is physically valid (s >= R when s > 0).
 */
export function isValidSlantAntennaHeight(
  type: 'vertical' | 'slant',
  measuredH: number,
  radius: number = 0.09
): boolean {
  if (type === 'vertical') return measuredH >= 0;
  if (measuredH <= 0) return true;
  return measuredH >= Math.max(0, radius);
}

/**
 * Computes raw unrounded ARP vertical height (meters) to preserve full precision
 * before adding PCO offsets (prevents 0.1 mm intermediate rounding drift).
 */
export function calculateRawCorrectedAntennaHeight(
  type: 'vertical' | 'slant',
  measuredH: number,
  radius: number = 0.09,
  notchOffset: number = 0.0
): number {
  if (!Number.isFinite(measuredH) || measuredH <= 0) return 0;
  if (type === 'vertical') {
    return Math.max(0, measuredH);
  }
  const rad = Math.max(0, radius || 0);
  const radSq = rad * rad;
  const measSq = measuredH * measuredH;
  if (measSq < radSq) {
    return 0;
  }
  const hNotch = Math.sqrt(measSq - radSq);
  return Math.max(0, hNotch - (notchOffset || 0));
}

export function calculateCorrectedAntennaHeight(
  type: 'vertical' | 'slant',
  measuredH: number,
  radius: number = 0.09,
  notchOffset: number = 0.0
): number {
  const hArpRaw = calculateRawCorrectedAntennaHeight(type, measuredH, radius, notchOffset);
  return roundDecimalHalfUp(hArpRaw, 4);
}

export interface AntennaPhaseCenterResult {
  hArp: number; // Pure vertical height of ARP above ground marker (m)
  isSlantValid: boolean; // False if slant length s < R
  pcoL1_Up_mm: number; // PCO Up for L1 (G01) in mm
  pcoL2_Up_mm: number; // PCO Up for L2 (G02) in mm
  pcoL3_Up_mm: number; // PCO Up for Ionosphere-Free LC (L3) in mm
  pcoL1_Up_m: number;
  pcoL2_Up_m: number;
  pcoL3_Up_m: number;
  pcoUpM: number;
  hApcL1: number; // Ground to L1 APC: h_ARP + PCO_L1 (m)
  hApcL2: number; // Ground to L2 APC: h_ARP + PCO_L2 (m)
  hApcL3: number; // Ground to L3/LC APC: h_ARP + PCO_L3 (m)
  hApc: number; // Selected frequency APC height above ground (m)
}

/**
 * Computes Antenna Reference Point (ARP) and Antenna Phase Center (APC) heights above ground marker
 * conforming strictly to IGS ANTEX 1.4 Section 3:
 * "mean phase center position = ARP (antenna reference point) position + phase center offset vector (North, East, Up)"
 *
 * - L1 (G01): h_apc(L1) = h_arp + PCO_Up(L1)
 * - L2 (G02): h_apc(L2) = h_arp + PCO_Up(L2)
 * - L3 (LC / Ionosphere-Free):
 *   f1 = 1575.42 MHz, f2 = 1227.60 MHz
 *   c1 = f1^2 / (f1^2 - f2^2)
 *   c2 = f2^2 / (f1^2 - f2^2)
 *   PCO_Up(L3) = c1 * PCO_Up(L1) - c2 * PCO_Up(L2)
 *   h_apc(L3) = h_arp + PCO_Up(L3)
 */
export function calculateAntennaPhaseCenterHeight(
  type: 'vertical' | 'slant',
  measuredH: number,
  radius: number = 0.09,
  notchOffset: number = 0.0,
  pcoL1_Up_mm: number = 0,
  pcoL2_Up_mm: number = 0,
  freq: 'L1' | 'L2' | 'L3' = 'L3'
): AntennaPhaseCenterResult {
  const isSlantValid = isValidSlantAntennaHeight(type, measuredH, radius);
  const hArpRaw = calculateRawCorrectedAntennaHeight(type, measuredH, radius, notchOffset);
  const hArp = roundDecimalHalfUp(hArpRaw, 4);

  // Exact GPS L1/L2 dual-frequency Ionosphere-Free combination coefficients:
  const f1Sq = 1575.42 * 1575.42;
  const f2Sq = 1227.60 * 1227.60;
  const c1 = f1Sq / (f1Sq - f2Sq);
  const c2 = f2Sq / (f1Sq - f2Sq);
  const pcoL3_Up_mm_raw = c1 * pcoL1_Up_mm - c2 * pcoL2_Up_mm;

  const pcoL1_Up_m_raw = pcoL1_Up_mm / 1000.0;
  const pcoL2_Up_m_raw = pcoL2_Up_mm / 1000.0;
  const pcoL3_Up_m_raw = pcoL3_Up_mm_raw / 1000.0;

  // Add unrounded PCO (m) to unrounded h_ARP to avoid 0.1 mm intermediate truncation bias
  const hApcL1 = roundDecimalHalfUp(hArpRaw + pcoL1_Up_m_raw, 4);
  const hApcL2 = roundDecimalHalfUp(hArpRaw + pcoL2_Up_m_raw, 4);
  const hApcL3 = roundDecimalHalfUp(hArpRaw + pcoL3_Up_m_raw, 4);

  const pcoL1_Up_m = roundDecimalHalfUp(pcoL1_Up_m_raw, 5);
  const pcoL2_Up_m = roundDecimalHalfUp(pcoL2_Up_m_raw, 5);
  const pcoL3_Up_m = roundDecimalHalfUp(pcoL3_Up_m_raw, 5);

  let pcoUpM = pcoL3_Up_m;
  let hApc = hApcL3;
  if (freq === 'L1') {
    pcoUpM = pcoL1_Up_m;
    hApc = hApcL1;
  } else if (freq === 'L2') {
    pcoUpM = pcoL2_Up_m;
    hApc = hApcL2;
  }

  return {
    hArp,
    isSlantValid,
    pcoL1_Up_mm,
    pcoL2_Up_mm,
    pcoL3_Up_mm: roundDecimalHalfUp(pcoL3_Up_mm_raw, 2),
    pcoL1_Up_m,
    pcoL2_Up_m,
    pcoL3_Up_m,
    pcoUpM,
    hApcL1,
    hApcL2,
    hApcL3,
    hApc,
  };
}

/**
 * Reduces an ECEF coordinate solved at Antenna Phase Center (APC) level (e.g. from SPP)
 * back to the physical Ground Marker by subtracting the station's 3D antenna vector
 * (Delta E + PCO_E, Delta N + PCO_N, h_ARP + PCO_Up) in local ENU coordinates.
 */
export function reduceApcEcefToGroundMarker(
  apcX: number,
  apcY: number,
  apcZ: number,
  station: Station,
  band: 'L1' | 'L2' | 'L3' = 'L1'
): {
  x: number;
  y: number;
  z: number;
  lat: number;
  lon: number;
  h: number;
  hArp: number;
  hApcL3: number;
} {
  const apcGeo = ecefToGeodetic(apcX, apcY, apcZ);
  const ant = station.antenna;
  const isSlant = ant?.heightType === 'slant';
  const hArp = calculateRawCorrectedAntennaHeight(
    ant?.heightType || 'vertical',
    ant?.measuredHeight || 0,
    ant?.radius || 0.08,
    isSlant ? (ant?.verticalOffset || 0) : 0
  );
  const dE = ant?.deltaE || 0;
  const dN = ant?.deltaN || 0;

  const p1 = ant?.pcoL1 || { n: 0, e: 0, u: 0 };
  const p2 = ant?.pcoL2 || { n: 0, e: 0, u: 0 };
  const f1Sq = 1575.42 * 1575.42;
  const f2Sq = 1227.60 * 1227.60;
  const c1 = f1Sq / (f1Sq - f2Sq);
  const c2 = f2Sq / (f1Sq - f2Sq);

  let pcoE_m = p1.e * 1e-3;
  let pcoN_m = p1.n * 1e-3;
  let pcoU_m = p1.u * 1e-3;

  if (band === 'L2') {
    pcoE_m = p2.e * 1e-3;
    pcoN_m = p2.n * 1e-3;
    pcoU_m = p2.u * 1e-3;
  } else if (band === 'L3') {
    pcoE_m = (c1 * p1.e - c2 * p2.e) * 1e-3;
    pcoN_m = (c1 * p1.n - c2 * p2.n) * 1e-3;
    pcoU_m = (c1 * p1.u - c2 * p2.u) * 1e-3;
  }

  const pcoL3_U_m = (c1 * p1.u - c2 * p2.u) * 1e-3;
  const ecefDelta = enuToEcef(dE + pcoE_m, dN + pcoN_m, hArp + pcoU_m, apcGeo.lat, apcGeo.lon);
  const mx = apcX - ecefDelta.dx;
  const my = apcY - ecefDelta.dy;
  const mz = apcZ - ecefDelta.dz;
  const markerGeo = ecefToGeodetic(mx, my, mz);

  return {
    x: mx,
    y: my,
    z: mz,
    lat: markerGeo.lat,
    lon: markerGeo.lon,
    h: markerGeo.h,
    hArp,
    hApcL3: Number((hArp + pcoL3_U_m).toFixed(4)),
  };
}

/**
 * Computes IERS Conventions (2010) Degree-2 Solid Earth Tide displacement in ECEF (meters)
 * from Sun & Moon gravitational attraction using Love/Shida numbers (h2 = 0.6078, l2 = 0.0847).
 */
export function computeSolidEarthTideEcef(
  posEcef: [number, number, number],
  absGpsSec: number
): [number, number, number] {
  const rx = posEcef[0];
  const ry = posEcef[1];
  const rz = posEcef[2];
  const rMag = Math.hypot(rx, ry, rz);
  if (rMag < 1e6) return [0, 0, 0];

  const rHat: [number, number, number] = [rx / rMag, ry / rMag, rz / rMag];

  // GPS epoch (1980-01-06 00:00:00 UTC) -> J2000.0 (2000-01-01 12:00:00 TT)
  // Days from J2000.0: JD_GPS_EPOCH = 2444244.5, JD_J2000 = 2451545.0 -> diff = 7300.5 days
  const tDaysJ2000 = (absGpsSec + 18.0 + 51.184) / 86400.0 - 7300.5;
  const T = tDaysJ2000 / 36525.0;

  // Greenwich Mean Sidereal Time (rad)
  const gmstDeg =
    280.46061837 +
    360.98564736629 * tDaysJ2000 +
    0.000387933 * T * T -
    (T * T * T) / 38710000.0;
  const gmst = degToRad(((gmstDeg % 360) + 360) % 360);
  const cosG = Math.cos(gmst);
  const sinG = Math.sin(gmst);

  const eclObliq = degToRad(23.439291 - 0.0130042 * T);
  const cosEps = Math.cos(eclObliq);
  const sinEps = Math.sin(eclObliq);

  // Sun ECI -> ECEF position (meters)
  const Msun = degToRad(((357.52911 + 35999.05029 * T) % 360 + 360) % 360);
  const Lsun = degToRad(
    ((280.46646 + 36000.76983 * T + 1.914602 * Math.sin(Msun) + 0.019993 * Math.sin(2 * Msun)) % 360 + 360) % 360
  );
  const rSunAU = 1.00014 - 0.01671 * Math.cos(Msun) - 0.00014 * Math.cos(2 * Msun);
  const rSunM = rSunAU * 1.495978707e11;
  const sunEciX = rSunM * Math.cos(Lsun);
  const sunEciY = rSunM * Math.sin(Lsun) * cosEps;
  const sunEciZ = rSunM * Math.sin(Lsun) * sinEps;
  const sunEcef: [number, number, number] = [
    cosG * sunEciX + sinG * sunEciY,
    -sinG * sunEciX + cosG * sunEciY,
    sunEciZ,
  ];

  // Moon ECI -> ECEF position (meters, low-order Meeus/IERS analytical expansion)
  const Lm = degToRad(((218.3165 + 481267.8813 * T) % 360 + 360) % 360);
  const Mm = degToRad(((134.9634 + 477198.8675 * T) % 360 + 360) % 360);
  const Dm = degToRad(((297.8502 + 445267.1115 * T) % 360 + 360) % 360);
  const Fm = degToRad(((93.2721 + 483202.0175 * T) % 360 + 360) % 360);
  const lonM = Lm + degToRad(6.289 * Math.sin(Mm) + 1.274 * Math.sin(2 * Dm - Mm) + 0.658 * Math.sin(2 * Dm));
  const latM = degToRad(5.128 * Math.sin(Fm));
  const rMoonM = (385001.0 - 20905.0 * Math.cos(Mm) - 3699.0 * Math.cos(2 * Dm - Mm) - 2956.0 * Math.cos(2 * Dm)) * 1000.0;

  const moonEclX = rMoonM * Math.cos(latM) * Math.cos(lonM);
  const moonEclY = rMoonM * Math.cos(latM) * Math.sin(lonM);
  const moonEclZ = rMoonM * Math.sin(latM);
  const moonEciX = moonEclX;
  const moonEciY = moonEclY * cosEps - moonEclZ * sinEps;
  const moonEciZ = moonEclY * sinEps + moonEclZ * cosEps;
  const moonEcef: [number, number, number] = [
    cosG * moonEciX + sinG * moonEciY,
    -sinG * moonEciX + cosG * moonEciY,
    moonEciZ,
  ];

  const RE = 6378137.0;
  const h2 = 0.6078;
  const l2 = 0.0847;

  const addBodyTide = (gmRatio: number, bodyEcef: [number, number, number]): [number, number, number] => {
    const rb = Math.hypot(bodyEcef[0], bodyEcef[1], bodyEcef[2]);
    if (rb < 1e6) return [0, 0, 0];
    const bHat: [number, number, number] = [bodyEcef[0] / rb, bodyEcef[1] / rb, bodyEcef[2] / rb];
    const dot = rHat[0] * bHat[0] + rHat[1] * bHat[1] + rHat[2] * bHat[2];
    const scale = gmRatio * Math.pow(RE, 4) / Math.pow(rb, 3);
    const radTerm = h2 * (1.5 * dot * dot - 0.5);
    const tanCoeff = 3.0 * l2 * dot;
    return [
      scale * (radTerm * rHat[0] + tanCoeff * (bHat[0] - dot * rHat[0])),
      scale * (radTerm * rHat[1] + tanCoeff * (bHat[1] - dot * rHat[1])),
      scale * (radTerm * rHat[2] + tanCoeff * (bHat[2] - dot * rHat[2])),
    ];
  };

  const dSun = addBodyTide(332946.0482, sunEcef);
  const dMoon = addBodyTide(0.0123000371, moonEcef);

  return [dSun[0] + dMoon[0], dSun[1] + dMoon[1], dSun[2] + dMoon[2]];
}

/**
 * Converts calendar year, month, day, hour, minute into a decimal year (e.g. 2025.454)
 * conforming to IGS geodetic epoch standards.
 */
export function computeDecimalYear(
  year: number,
  month: number = 1,
  day: number = 1,
  hour: number = 0,
  minute: number = 0,
  second: number = 0
): number {
  let fullYear = year;
  if (fullYear < 100) {
    fullYear = fullYear >= 80 ? 1900 + fullYear : 2000 + fullYear;
  }
  const isLeap = (fullYear % 4 === 0 && fullYear % 100 !== 0) || (fullYear % 400 === 0);
  const daysInMonth = [0, 31, isLeap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

  let dayOfYear = day;
  for (let m = 1; m < Math.min(month, 13); m++) {
    dayOfYear += daysInMonth[m];
  }

  const dayFraction = (hour + minute / 60.0 + second / 3600.0) / 24.0;
  const totalDays = isLeap ? 366.0 : 365.0;
  const fraction = (dayOfYear - 1 + dayFraction) / totalDays;

  return Number((fullYear + fraction).toFixed(3));
}

// ============================================================================
// TOPOLOGY & GRAPH THEORY LOOP CLOSURE (Ctrl+L)
// ============================================================================

/**
 * Finds fundamental cycles in the network using Spanning Tree Cycle Basis algorithm.
 * Strictly adheres to Graph Theory (equivalent to NetworkX cycle_basis).
 */
/**
 * Finds all independent 3-station triangular loops (üçgen döngüler) in the active baseline network.
 * Triangles are strictly 3-station loops: A -> B -> C -> A.
 */
export function findTriangularLoops(
  stations: Record<string, Station>,
  baselines: BaselineVector[]
): string[][] {
  const activeBaselines = baselines.filter((b) => !b.excluded);
  const nodes = Object.keys(stations);
  if (nodes.length < 3) return [];

  const connected = new Set<string>();
  for (const b of activeBaselines) {
    connected.add(`${b.fromId}___${b.toId}`);
    connected.add(`${b.toId}___${b.fromId}`);
  }

  const triangles: string[][] = [];
  const addedTriplets = new Set<string>();

  for (let i = 0; i < nodes.length; i++) {
    const n1 = nodes[i];
    for (let j = i + 1; j < nodes.length; j++) {
      const n2 = nodes[j];
      if (!connected.has(`${n1}___${n2}`)) continue;

      for (let k = j + 1; k < nodes.length; k++) {
        const n3 = nodes[k];
        if (connected.has(`${n2}___${n3}`) && connected.has(`${n3}___${n1}`)) {
          const tripletKey = [n1, n2, n3].sort().join('___');
          if (!addedTriplets.has(tripletKey)) {
            addedTriplets.add(tripletKey);
            triangles.push([n1, n2, n3]);
          }
        }
      }
    }
  }

  return triangles;
}

/**
 * Fallback Spanning Tree Fundamental Cycle Basis when the network has >= 4-edge polygons without triangles.
 */
export function findFundamentalCycles(
  stations: Record<string, Station>,
  baselines: BaselineVector[]
): string[][] {
  const activeBaselines = baselines.filter((b) => !b.excluded);
  const nodes = Object.keys(stations);
  if (nodes.length < 3) return [];

  const adj: Record<string, string[]> = {};
  for (const n of nodes) adj[n] = [];
  for (const b of activeBaselines) {
    if (b.fromId in adj && b.toId in adj) {
      if (!adj[b.fromId].includes(b.toId)) adj[b.fromId].push(b.toId);
      if (!adj[b.toId].includes(b.fromId)) adj[b.toId].push(b.fromId);
    }
  }

  const visited = new Set<string>();
  const parent: Record<string, string | null> = {};
  const depth: Record<string, number> = {};
  const treeEdges = new Set<string>();
  const cycles: string[][] = [];

  for (const startNode of nodes) {
    if (visited.has(startNode)) continue;
    visited.add(startNode);
    parent[startNode] = null;
    depth[startNode] = 0;
    const queue = [startNode];

    while (queue.length > 0) {
      const u = queue.shift()!;
      for (const v of adj[u]) {
        if (!visited.has(v)) {
          visited.add(v);
          parent[v] = u;
          depth[v] = depth[u] + 1;
          treeEdges.add([u, v].sort().join('___'));
          queue.push(v);
        }
      }
    }
  }

  const seenChords = new Set<string>();
  for (const b of activeBaselines) {
    const key = [b.fromId, b.toId].sort().join('___');
    if (treeEdges.has(key) || seenChords.has(key)) continue;
    seenChords.add(key);

    // Reconstruct shortest path between b.fromId and b.toId along BFS tree
    const pathU: string[] = [];
    const pathV: string[] = [];
    let u: string | null = b.fromId;
    let v: string | null = b.toId;

    while (u && v && depth[u] > depth[v]) {
      pathU.push(u);
      u = parent[u];
    }
    while (u && v && depth[v] > depth[u]) {
      pathV.push(v);
      v = parent[v];
    }
    while (u && v && u !== v) {
      pathU.push(u);
      pathV.push(v);
      u = parent[u];
      v = parent[v];
    }
    if (u) {
      const cycle = [...pathU, u, ...pathV.reverse()];
      if (cycle.length >= 3) cycles.push(cycle);
    }
  }

  return cycles;
}

/**
 * Formats a UTC/GPS date string strictly as "DD.MM.YYYY HH:mm:ss" in GMT+00:00.
 */
function formatUtcDotTimestamp(dateStr?: string): string | undefined {
  if (!dateStr || dateStr === '-') return undefined;
  const isoUtc = adjustDateStringToTimeZone(dateStr, 'GMT+00:00');
  const m = isoUtc.match(/^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}:\d{2}:\d{2})$/);
  if (!m) return undefined;
  return `${m[3]}.${m[2]}.${m[1]} ${m[4]}`;
}

/**
 * Resolves the common session start timestamp (later of the two stations' firstEpochDate)
 * in strict GMT+00:00 format ("DD.MM.YYYY HH:mm:ss").
 */
function resolveLegCommonStartUtc(stA?: Station, stB?: Station): string | undefined {
  const secA = stA?.occupation?.firstEpochSec || 0;
  const secB = stB?.occupation?.firstEpochSec || 0;
  const dateA = stA?.occupation?.firstEpochDate || stA?.observationDateStr;
  const dateB = stB?.occupation?.firstEpochDate || stB?.observationDateStr;

  if (secA > 0 && secB > 0) {
    return formatUtcDotTimestamp(secA >= secB ? dateA : dateB);
  }
  return formatUtcDotTimestamp(dateA || dateB);
}

/**
 * Standard horizontal/vertical loop closure tolerances matching the attached engineering report:
 * Horizontal Tolerance = 0.03 m + 5 ppm * Length
 * Vertical Tolerance   = 0.06 m + 5 ppm * Length
 */
export const LOOP_HORZ_TOL_BASE_M = 0.03;
export const LOOP_VERT_TOL_BASE_M = 0.06;
export const LOOP_TOL_PPM = 5.0;

/**
 * Projects a loop's 3D ECEF misclosure vector (sumDX, sumDY, sumDZ in mm) into local
 * East-North-Up (ENU) coordinates at the centroid of the loop's stations and computes
 * dHz, dU, tolerances, ppm values, and baseline leg labels with GMT+00:00 timestamps.
 */
export function enrichLoopClosureEnu(
  loop: LoopClosure,
  stations: Record<string, Station>,
  baselines: BaselineVector[],
  horzTolBaseM: number = LOOP_HORZ_TOL_BASE_M,
  vertTolBaseM: number = LOOP_VERT_TOL_BASE_M,
  tolPpm: number = LOOP_TOL_PPM
): LoopClosure {
  // Compute reference geodetic latitude/longitude at loop centroid
  let latSum = 0;
  let lonSum = 0;
  let coordCount = 0;

  for (const sId of loop.stationIds) {
    const st = stations[sId];
    if (!st) continue;
    if (
      typeof st.x === 'number' &&
      typeof st.y === 'number' &&
      typeof st.z === 'number' &&
      Math.hypot(st.x, st.y, st.z) > 1e6
    ) {
      const geo = ecefToGeodetic(st.x, st.y, st.z);
      latSum += geo.lat;
      lonSum += geo.lon;
      coordCount++;
    } else if (typeof st.lat === 'number' && typeof st.lon === 'number' && (st.lat !== 0 || st.lon !== 0)) {
      latSum += st.lat;
      lonSum += st.lon;
      coordCount++;
    }
  }

  const refLatRad = degToRad(coordCount > 0 ? latSum / coordCount : 39.0);
  const refLonRad = degToRad(coordCount > 0 ? lonSum / coordCount : 35.0);

  const dx = loop.sumDX / 1000.0;
  const dy = loop.sumDY / 1000.0;
  const dz = loop.sumDZ / 1000.0;

  const sinLat = Math.sin(refLatRad);
  const cosLat = Math.cos(refLatRad);
  const sinLon = Math.sin(refLonRad);
  const cosLon = Math.cos(refLonRad);

  const dE = -sinLon * dx + cosLon * dy;
  const dN = -sinLat * cosLon * dx - sinLat * sinLon * dy + cosLat * dz;
  const signedDUM = cosLat * cosLon * dx + cosLat * sinLon * dy + sinLat * dz;

  const dHzM = Math.hypot(dE, dN);
  const dUM = Math.abs(signedDUM);

  const lengthM = loop.totalLengthM;
  const effHorzBase = Number.isFinite(horzTolBaseM) && horzTolBaseM > 0 ? horzTolBaseM : LOOP_HORZ_TOL_BASE_M;
  const effVertBase = Number.isFinite(vertTolBaseM) && vertTolBaseM > 0 ? vertTolBaseM : LOOP_VERT_TOL_BASE_M;
  const effPpm = Number.isFinite(tolPpm) && tolPpm >= 0 ? tolPpm : LOOP_TOL_PPM;
  const horzTolM = effHorzBase + effPpm * 1e-6 * lengthM;
  const vertTolM = effVertBase + effPpm * 1e-6 * lengthM;
  const dHzPpm = lengthM > 0 ? (dHzM / lengthM) * 1e6 : 0;
  const dUPpm = lengthM > 0 ? (dUM / lengthM) * 1e6 : 0;
  const horzAccepted = dHzM <= horzTolM;
  const vertAccepted = dUM <= vertTolM;

  const legs: LoopBaselineLeg[] = loop.baselineIds.map((bId, idx) => {
    const b = baselines.find((x) => x.id === bId);
    const stFrom = b ? stations[b.fromId] : undefined;
    const stTo = b ? stations[b.toId] : undefined;
    return {
      baselineId: bId,
      fromId: b?.fromId || loop.stationIds[idx] || '',
      toId: b?.toId || loop.stationIds[(idx + 1) % loop.stationIds.length] || '',
      fromName: stFrom?.name || b?.fromId || loop.stationIds[idx] || '',
      toName: stTo?.name || b?.toId || loop.stationIds[(idx + 1) % loop.stationIds.length] || '',
      direction: loop.directions[idx] ?? 1,
      lengthM: b?.length ?? 0,
      startTimeUtc: resolveLegCommonStartUtc(stFrom, stTo),
    };
  });

  return {
    ...loop,
    dHzM,
    dUM,
    signedDUM,
    horzTolM,
    vertTolM,
    dHzPpm,
    dUPpm,
    horzAccepted,
    vertAccepted,
    legs,
    isAccepted: horzAccepted && vertAccepted,
  };
}

/**
 * Computes Vectorial Loop Closures (Döngü Kapanış Analizörü)
 * Misclosure: w = sqrt(sum_dX^2 + sum_dY^2 + sum_dZ^2)
 * Horizontal / Vertical Tolerance: 0.03 m + 5 ppm (Hz), 0.06 m + 5 ppm (U)
 */
export function calculateLoopClosures(
  stations: Record<string, Station>,
  baselines: BaselineVector[],
  toleranceBaseMm: number = 10.0,
  tolerancePpm: number = 1.0,
  horzTolBaseM: number = LOOP_HORZ_TOL_BASE_M,
  vertTolBaseM: number = LOOP_VERT_TOL_BASE_M,
  enuTolPpm: number = LOOP_TOL_PPM
): LoopClosure[] {
  let cycles = findTriangularLoops(stations, baselines);
  if (cycles.length === 0) {
    cycles = findFundamentalCycles(stations, baselines);
  }
  const activeBaselines = baselines.filter((b) => !b.excluded);
  const results: LoopClosure[] = [];

  // Helper map to lookup baseline between two nodes
  function getBaselineBetween(n1: string, n2: string): { baseline: BaselineVector; sign: number } | null {
    for (const b of activeBaselines) {
      if (b.fromId === n1 && b.toId === n2) return { baseline: b, sign: 1 };
      if (b.fromId === n2 && b.toId === n1) return { baseline: b, sign: -1 };
    }
    return null;
  }

  let loopIndex = 1;
  for (const cycle of cycles) {
    let sumDX = 0;
    let sumDY = 0;
    let sumDZ = 0;
    let totalLengthM = 0;
    const baselineIds: string[] = [];
    const directions: number[] = [];
    let validLoop = true;

    for (let i = 0; i < cycle.length; i++) {
      const n1 = cycle[i];
      const n2 = cycle[(i + 1) % cycle.length];
      const match = getBaselineBetween(n1, n2);
      if (!match) {
        validLoop = false;
        break;
      }
      baselineIds.push(match.baseline.id);
      directions.push(match.sign);
      sumDX += match.sign * match.baseline.dX;
      sumDY += match.sign * match.baseline.dY;
      sumDZ += match.sign * match.baseline.dZ;
      totalLengthM += match.baseline.length;
    }

    if (!validLoop) continue;

    // Convert misclosures to mm
    const wX_mm = sumDX * 1000.0;
    const wY_mm = sumDY * 1000.0;
    const wZ_mm = sumDZ * 1000.0;
    const totalMisclosure = Math.sqrt(wX_mm * wX_mm + wY_mm * wY_mm + wZ_mm * wZ_mm);

    const totalLengthKm = totalLengthM / 1000.0;
    // Legacy 3D tolerance: T = a + b * S (mm)
    const toleranceMm = toleranceBaseMm + tolerancePpm * totalLengthKm;
    const misclosurePpm = totalLengthKm > 0 ? totalMisclosure / totalLengthKm : 0;
    const ratioDenominator = totalMisclosure > 1e-4 ? Math.round((totalLengthM * 1000.0) / totalMisclosure) : 9999999;
    const relativePrecision = `1 : ${ratioDenominator.toLocaleString('tr-TR')}`;

    const baseLoop: LoopClosure = {
      id: `LOOP_${loopIndex}`,
      name: `Döngü-${loopIndex} (${cycle.map((id) => stations[id]?.name || id).join(' - ')})`,
      stationIds: [...cycle],
      baselineIds,
      directions,
      sumDX: wX_mm,
      sumDY: wY_mm,
      sumDZ: wZ_mm,
      totalMisclosure,
      totalLengthM,
      totalLengthKm,
      toleranceMm,
      misclosurePpm,
      relativePrecision,
      isAccepted: totalMisclosure <= toleranceMm,
    };

    results.push(
      enrichLoopClosureEnu(baseLoop, stations, activeBaselines, horzTolBaseM, vertTolBaseM, enuTolPpm)
    );
    loopIndex++;
  }

  return results;
}

// ============================================================================
// 3D GAUSS-MARKOV LEAST SQUARES ADJUSTMENT & BAARDA DATA SNOOPING (F8)
// ============================================================================

/**
 * Matrix Inversion with Partial Pivoting and Tikhonov Regularization Fallback
 */
function invertMatrixGaussJordan(A: number[][]): number[][] | null {
  const n = A.length;
  const aug: number[][] = [];
  for (let i = 0; i < n; i++) {
    aug[i] = [];
    for (let j = 0; j < n; j++) {
      aug[i][j] = A[i][j];
    }
    for (let j = 0; j < n; j++) {
      aug[i][n + j] = i === j ? 1.0 : 0.0;
    }
  }

  for (let i = 0; i < n; i++) {
    let maxRow = i;
    let maxVal = Math.abs(aug[i][i]);
    for (let k = i + 1; k < n; k++) {
      if (Math.abs(aug[k][i]) > maxVal) {
        maxVal = Math.abs(aug[k][i]);
        maxRow = k;
      }
    }
    if (maxVal < 1e-15) return null; // Singular

    if (maxRow !== i) {
      const temp = aug[i];
      aug[i] = aug[maxRow];
      aug[maxRow] = temp;
    }

    const pivot = aug[i][i];
    for (let j = i; j < 2 * n; j++) {
      aug[i][j] /= pivot;
    }

    for (let k = 0; k < n; k++) {
      if (k !== i) {
        const factor = aug[k][i];
        for (let j = i; j < 2 * n; j++) {
          aug[k][j] -= factor * aug[i][j];
        }
      }
    }
  }

  const inv: number[][] = [];
  for (let i = 0; i < n; i++) {
    inv[i] = [];
    for (let j = 0; j < n; j++) {
      inv[i][j] = aug[i][n + j];
    }
  }
  return inv;
}

export function invertMatrix(A: number[][]): number[][] | null {
  const direct = invertMatrixGaussJordan(A);
  if (direct) return direct;

  // If near-singular, apply small Tikhonov ridge regularization
  const n = A.length;
  let trace = 0;
  for (let i = 0; i < n; i++) trace += Math.abs(A[i][i]);
  const lambda = (trace / (n || 1)) * 1e-9 || 1e-8;

  const regA: number[][] = [];
  for (let i = 0; i < n; i++) {
    regA[i] = [];
    for (let j = 0; j < n; j++) {
      regA[i][j] = A[i][j] + (i === j ? lambda : 0);
    }
  }

  return invertMatrixGaussJordan(regA);
}

/**
 * Computes Bowring/GRS80 Geodetic (lat, lon, h) and Transverse Mercator (Y, X) projection coordinates
 * directly from ECEF Cartesian coordinates (x, y, z).
 */
export function computeStationCoordinates(
  st: Station,
  domDeg: number = 30
): Station {
  const x = typeof st.x === 'number' && !isNaN(st.x) ? st.x : 0;
  const y = typeof st.y === 'number' && !isNaN(st.y) ? st.y : 0;
  const z = typeof st.z === 'number' && !isNaN(st.z) ? st.z : 0;

  const geo = (x !== 0 || y !== 0 || z !== 0)
    ? ecefToGeodetic(x, y, z)
    : { lat: st.lat || 0, lon: st.lon || 0, h: st.h || 0 };

  const tm = geodeticToTM(geo.lat, geo.lon, domDeg);

  return {
    ...st,
    x,
    y,
    z,
    lat: geo.lat,
    lon: geo.lon,
    h: geo.h,
    projY: tm.projY,
    projX: tm.projX,
  };
}

/**
 * Performs 3D Gauss-Markov Inner-Constraint Free Network Adjustment (İz Minimizasyonu / Moore-Penrose N+)
 * - All stations are estimated parameters (fixedStationIds = [], rank defect d = 3 translation)
 * - Enforces centroid zero-translation datum constraints G^T dX = 0 via bordered normal matrix
 * - Exact Gauss-Jordan inversion on full-rank (3n+3) bordered system (no Tikhonov bias)
 * - Rigorous Baarda Data Snooping (w-test) with exact Q_vv = Q_k - A_k N+ A_k^T
 * - Error ellipsoids (a, b, c, theta, sigma_h at 95% confidence) for all stations
 */
/**
 * Checks whether the baseline network forms a fully connected graph across all stations via BFS
 */
export function checkNetworkConnectivity(stationKeys: string[], baselines: BaselineVector[]): boolean {
  if (stationKeys.length <= 1) return true;
  const active = baselines.filter((b) => !b.excluded);
  if (active.length === 0) return false;

  const visited = new Set<string>([stationKeys[0]]);
  const queue = [stationKeys[0]];
  while (queue.length > 0) {
    const curr = queue.shift()!;
    for (const b of active) {
      if (b.fromId === curr && !visited.has(b.toId)) {
        visited.add(b.toId);
        queue.push(b.toId);
      } else if (b.toId === curr && !visited.has(b.fromId)) {
        visited.add(b.fromId);
        queue.push(b.fromId);
      }
    }
  }
  return visited.size === stationKeys.length;
}

// ============================================================================
// EXACT CHI-SQUARE QUANTILE HELPERS (TOPCON UWE BOUNDS)
// ============================================================================

function logGamma(z: number): number {
  const cof = [
    76.18009172947146,
    -86.50532032941677,
    24.01409824083091,
    -1.231739572450155,
    0.1208650973866179e-2,
    -0.5395239384953e-5,
  ];
  let x = z;
  let y = z;
  let tmp = x + 5.5;
  tmp -= (x + 0.5) * Math.log(tmp);
  let ser = 1.000000000190015;
  for (let j = 0; j < 6; j++) {
    y += 1;
    ser += cof[j] / y;
  }
  return -tmp + Math.log((2.5066282746310005 * ser) / x);
}

function regularizedGammaP(a: number, x: number): number {
  if (x <= 0) return 0;
  if (a <= 0) return 1;
  const gln = logGamma(a);
  if (x < a + 1.0) {
    let ap = a;
    let del = 1.0 / a;
    let sum = del;
    for (let n = 1; n <= 200; n++) {
      ap += 1.0;
      del *= x / ap;
      sum += del;
      if (Math.abs(del) < Math.abs(sum) * 1e-12) break;
    }
    return Math.min(1, Math.max(0, sum * Math.exp(-x + a * Math.log(x) - gln)));
  } else {
    let b = x + 1.0 - a;
    let c = 1.0 / 1e-30;
    let d = 1.0 / b;
    let h = d;
    for (let i = 1; i <= 200; i++) {
      const an = -i * (i - a);
      b += 2.0;
      d = an * d + b;
      if (Math.abs(d) < 1e-30) d = 1e-30;
      c = b + an / c;
      if (Math.abs(c) < 1e-30) c = 1e-30;
      d = 1.0 / d;
      const del = d * c;
      h *= del;
      if (Math.abs(del - 1.0) < 1e-12) break;
    }
    const q = Math.exp(-x + a * Math.log(x) - gln) * h;
    return Math.min(1, Math.max(0, 1.0 - q));
  }
}

function chiSquareInv(p: number, df: number): number {
  if (df <= 0) return 0;
  if (p <= 0) return 0;
  if (p >= 1) return 1e9;
  const a = df * 0.5;
  let lo = 0;
  let hi = Math.max(df * 4 + 40, 100);
  while (regularizedGammaP(a, hi * 0.5) < p && hi < 1e7) {
    hi *= 2;
  }
  for (let iter = 0; iter < 80; iter++) {
    const mid = 0.5 * (lo + hi);
    const cdf = regularizedGammaP(a, mid * 0.5);
    if (cdf < p) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}

function computeUweAndChiBounds(dof: number, confidenceLevel = 0.95) {
  if (dof <= 0) {
    return { chiLower: 0, chiUpper: 1e9, uweLower: 0, uweUpper: 1e4 };
  }
  const alphaHalf = (1.0 - confidenceLevel) * 0.5;
  const chiLower = chiSquareInv(alphaHalf, dof);
  const chiUpper = chiSquareInv(1.0 - alphaHalf, dof);
  return {
    chiLower,
    chiUpper,
    uweLower: Math.sqrt(chiLower / dof),
    uweUpper: Math.sqrt(chiUpper / dof),
  };
}

function buildEcefToEnuMatrix(latDeg: number, lonDeg: number): [
  [number, number, number],
  [number, number, number],
  [number, number, number]
] {
  const phi = degToRad(latDeg);
  const lam = degToRad(lonDeg);
  const sPhi = Math.sin(phi);
  const cPhi = Math.cos(phi);
  const sLam = Math.sin(lam);
  const cLam = Math.cos(lam);
  return [
    [-sLam, cLam, 0],
    [-sPhi * cLam, -sPhi * sLam, cPhi],
    [cPhi * cLam, cPhi * sLam, sPhi],
  ];
}

function invert2x2(m: [[number, number], [number, number]]): [[number, number], [number, number]] {
  const a = m[0][0];
  const b = 0.5 * (m[0][1] + m[1][0]);
  const d = m[1][1];
  const safeA = Number.isFinite(a) && a > 1e-12 ? a : 1e-5;
  const safeD = Number.isFinite(d) && d > 1e-12 ? d : 1e-5;
  const safeB = Number.isFinite(b) ? b : 0;
  const det = safeA * safeD - safeB * safeB;
  if (Math.abs(det) < 1e-22) {
    return [
      [1 / safeA, 0],
      [0, 1 / safeD],
    ];
  }
  const invDet = 1.0 / det;
  return [
    [safeD * invDet, -safeB * invDet],
    [-safeB * invDet, safeA * invDet],
  ];
}

/**
 * Topcon-Compatible Plane + Height (2D Horizontal + 1D Vertical) Inner-Constraint Free Network Adjustment
 * - Trace minimization (Moore-Penrose N+) applied equally across ALL network stations in both 2D Plane & 1D Height
 * - Provisional coordinates pre-aligned from reliable CORS/reference anchors via spanning-tree baseline propagation
 *   so coarse RINEX header positions cannot drag the global network centroid
 * - Exact GRS80 ellipsoidal coordinate evaluation (no flat-Earth error on long 50-100 km baselines)
 * - Separate Plane UWE (DOF_plane = 2m - (2n - 2)) and Height UWE (DOF_height = m - (n - 1)) with exact 95% bounds
 * - Separate Plane & Height Baarda Data Snooping (w-test) with exact Q_vv = Q_k - A_k N+ A_k^T
 * - Explicit reporting of total unknowns (3n), datum defect (3), and independent estimable parameters (3n - 3)
 */
export function perform3DNetworkAdjustment(
  inputStations: Record<string, Station>,
  inputBaselines: BaselineVector[],
  mode: 'unconstrained' = 'unconstrained',
  config: JobConfig
): AdjustmentResult | null {
  try {
    const stationKeys = Object.keys(inputStations);
    const nStn = stationKeys.length;
    if (nStn < 2) return null;

    const workingBaselines: BaselineVector[] = inputBaselines.map((b) => ({ ...b }));
    const excludedRecords: ExcludedBaselineRecord[] = [];
    const autoExclude = config.autoExcludeOutliers ?? true;
    const maxOutlierPasses = autoExclude ? (config.maxOutlierIterations ?? 5) : 0;
    const wCrit = Number.isFinite(config.wCrit) && config.wCrit > 0 ? config.wCrit : 3.29;

    const fixedStationIds: string[] = [];
    const unknownStationIds: string[] = [...stationKeys];
    const numUnknownsTotal = 3 * nStn;
    const numPlaneUnknowns = 2 * nStn;
    const numHeightUnknowns = nStn;

    const unknownIndexMap: Record<string, number> = {};
    for (let i = 0; i < nStn; i++) {
      unknownIndexMap[unknownStationIds[i]] = i;
    }

    // 1. Seed initial coordinates and pre-align Rover / coarse stations via best-quality spanning tree
    //    so equal inner-constraint minimization does not absorb 30-40 m header coordinate offsets into CORS stations.
    const initialCoords: Record<string, { x: number; y: number; z: number }> = {};
    const anchorIds: string[] = [];
    let fallbackSeed: string | null = null;

    for (const id of stationKeys) {
      const st = inputStations[id];
      const x = Number(st.x) || 0;
      const y = Number(st.y) || 0;
      const z = Number(st.z) || 0;
      initialCoords[id] = { x, y, z };
      const isNonZero = x !== 0 || y !== 0 || z !== 0;
      if (isNonZero && !fallbackSeed) fallbackSeed = id;
      const isReliableRef =
        isNonZero && (st.type === 'CORS' || (st.isFixed?.x && st.isFixed?.y && st.isFixed?.z));
      if (isReliableRef) {
        anchorIds.push(id);
      }
    }
    if (!fallbackSeed && anchorIds.length === 0) return null;

    // Order baselines by quality (FIX > FLOAT, highest fixedAmbiguityPct, smallest variance trace)
    const rankedBaselinesForSeed = [...workingBaselines]
      .filter((b) => !b.excluded && b.fromId in inputStations && b.toId in inputStations)
      .sort((a, b) => {
        const fixA = a.solutionType === 'FIX' ? 1 : 0;
        const fixB = b.solutionType === 'FIX' ? 1 : 0;
        if (fixA !== fixB) return fixB - fixA;
        const pctA = a.fixedAmbiguityPct ?? (fixA ? 80 : 20);
        const pctB = b.fixedAmbiguityPct ?? (fixB ? 80 : 20);
        if (pctA !== pctB) return pctB - pctA;
        const varA = (a.qxx || 1e-4) + (a.qyy || 1e-4) + (a.qzz || 1e-4);
        const varB = (b.qxx || 1e-4) + (b.qyy || 1e-4) + (b.qzz || 1e-4);
        return varA - varB;
      });

    const seedQueue: string[] = anchorIds.length > 0 ? [...anchorIds] : [fallbackSeed!];
    const seededSet = new Set<string>(seedQueue);

    while (seedQueue.length > 0) {
      const curr = seedQueue.shift()!;
      const currC = initialCoords[curr];
      for (const b of rankedBaselinesForSeed) {
        if (b.fromId === curr && !seededSet.has(b.toId)) {
          initialCoords[b.toId] = {
            x: currC.x + b.dX,
            y: currC.y + b.dY,
            z: currC.z + b.dZ,
          };
          seededSet.add(b.toId);
          seedQueue.push(b.toId);
        } else if (b.toId === curr && !seededSet.has(b.fromId)) {
          initialCoords[b.fromId] = {
            x: currC.x - b.dX,
            y: currC.y - b.dY,
            z: currC.z - b.dZ,
          };
          seededSet.add(b.fromId);
          seedQueue.push(b.fromId);
        }
      }
    }

    let currentGeo: Record<string, { lat: number; lon: number; h: number }> = {};
    let currentCoords: Record<string, { x: number; y: number; z: number }> = {};
    let iterations = 0;
    let outlierIterations = 0;
    let maxDisplacementMm = 0;

    let normalPlaneInv: number[][] | null = null;
    let normalHeightInv: number[][] | null = null;
    let lastDesignPlaneA: number[][] = [];
    let lastDesignHeightA: number[][] = [];

    let vPvPlane = 0;
    let vPvHeight = 0;
    let vPv = 0;
    let uwePlane = 1.0;
    let uweHeight = 1.0;
    let sigma0Aposteriori = 1.0;

    let dofPlane = 0;
    let dofHeight = 0;
    let dof = 0;
    let numObs = 0;
    let numPlaneObs = 0;
    let numHeightObs = 0;

    let planeBounds = computeUweAndChiBounds(1, 0.95);
    let heightBounds = computeUweAndChiBounds(1, 0.95);
    let totalBounds = computeUweAndChiBounds(1, 0.95);
    let planeChiPassed = false;
    let heightChiPassed = false;
    let chiPassed = false;

    let totalRedundancyPlaneSum = 0;
    let totalRedundancyHeightSum = 0;
    let outliers: string[] = [];
    let activeBaselines: BaselineVector[] = [];

    interface BaselineEvalRecord {
      vX_mm: number;
      vY_mm: number;
      vZ_mm: number;
      vN_mm: number;
      vE_mm: number;
      vHt_mm: number;
      spatialV_mm: number;
      wPlane: number;
      wHeight: number;
      maxW: number;
      rPlane: number;
      rHeight: number;
      rTotal: number;
      isOutlier: boolean;
    }
    const baselineEvalMap = new Map<string, BaselineEvalRecord>();

    // 2. Outlier Screening Loop (Baarda Data Snooping over separated Plane + Height systems)
    for (let outlierPass = 0; outlierPass <= maxOutlierPasses; outlierPass++) {
      activeBaselines = workingBaselines.filter(
        (b) => !b.excluded && b.fromId in inputStations && b.toId in inputStations
      );
      if (activeBaselines.length < 1) return null;

      if (!checkNetworkConnectivity(stationKeys, activeBaselines)) {
        if (outlierPass === 0) {
          console.warn('Disconnected baseline network.');
          return null;
        }
        break;
      }

      const m = activeBaselines.length;
      numPlaneObs = 2 * m;
      numHeightObs = m;
      numObs = 3 * m;

      dofPlane = numPlaneObs - (numPlaneUnknowns - 2);
      dofHeight = numHeightObs - (numHeightUnknowns - 1);
      dof = dofPlane + dofHeight; // = 3*m - (3*n - 3)
      if (dof < 1 && outlierPass > 0) {
        break;
      }

      // Reset coordinates to pre-aligned initialCoords for clean convergence
      currentCoords = {};
      currentGeo = {};
      for (const id of stationKeys) {
        const ic = initialCoords[id];
        currentCoords[id] = { x: ic.x, y: ic.y, z: ic.z };
        currentGeo[id] = ecefToGeodetic(ic.x, ic.y, ic.z);
      }

      // Precompute scaled baseline ECEF covariances Q_XYZ
      const Q_xyz_blocks: Array<[
        [number, number, number],
        [number, number, number],
        [number, number, number]
      ]> = [];
      for (let k = 0; k < m; k++) {
        const b = activeBaselines[k];
        let qxx = b.qxx && !isNaN(b.qxx) ? b.qxx : 1e-5;
        let qyy = b.qyy && !isNaN(b.qyy) ? b.qyy : 1e-5;
        let qzz = b.qzz && !isNaN(b.qzz) ? b.qzz : 1e-5;
        let qxy = b.qxy && !isNaN(b.qxy) ? b.qxy : 0;
        let qyz = b.qyz && !isNaN(b.qyz) ? b.qyz : 0;
        let qzx = b.qzx && !isNaN(b.qzx) ? b.qzx : 0;

        b.lowAmbiguityDownweighted = false;

        Q_xyz_blocks.push([
          [qxx, qxy, qzx],
          [qxy, qyy, qyz],
          [qzx, qyz, qzz],
        ]);
      }

      const gWeight = 1.0 / Math.sqrt(nStn);
      const dimPlaneBordered = numPlaneUnknowns + 2;
      const dimHeightBordered = numHeightUnknowns + 1;

      const R_baselines: Array<[
        [number, number, number],
        [number, number, number],
        [number, number, number]
      ]> = new Array(m);
      const Q_EN_blocks: Array<[[number, number], [number, number]]> = new Array(m);
      const P_EN_blocks: Array<[[number, number], [number, number]]> = new Array(m);
      const q_HH_vals: number[] = new Array(m);
      const P_HH_vals: number[] = new Array(m);

      // Alternating 1D Height + 2D Plane Inner-Constraint Gauss-Markov Iterations
      for (let iter = 0; iter < 5; iter++) {
        iterations++;

        // Build per-baseline midpoint ENU rotations & separated covariances
        const stnR: Record<string, [[number, number, number], [number, number, number], [number, number, number]]> = {};
        for (const id of stationKeys) {
          stnR[id] = buildEcefToEnuMatrix(currentGeo[id].lat, currentGeo[id].lon);
        }

        for (let k = 0; k < m; k++) {
          const b = activeBaselines[k];
          const cFrom = currentCoords[b.fromId];
          const cTo = currentCoords[b.toId];
          const midGeo = ecefToGeodetic(
            0.5 * (cFrom.x + cTo.x),
            0.5 * (cFrom.y + cTo.y),
            0.5 * (cFrom.z + cTo.z)
          );
          const Rk = buildEcefToEnuMatrix(midGeo.lat, midGeo.lon);
          R_baselines[k] = Rk;

          const Qxyz = Q_xyz_blocks[k];
          const temp: number[][] = [
            [0, 0, 0],
            [0, 0, 0],
            [0, 0, 0],
          ];
          for (let r = 0; r < 3; r++) {
            for (let c = 0; c < 3; c++) {
              temp[r][c] = Rk[r][0] * Qxyz[0][c] + Rk[r][1] * Qxyz[1][c] + Rk[r][2] * Qxyz[2][c];
            }
          }
          const Qenh: number[][] = [
            [0, 0, 0],
            [0, 0, 0],
            [0, 0, 0],
          ];
          for (let r = 0; r < 3; r++) {
            for (let c = 0; c < 3; c++) {
              Qenh[r][c] = temp[r][0] * Rk[c][0] + temp[r][1] * Rk[c][1] + temp[r][2] * Rk[c][2];
            }
          }

          const qEN: [[number, number], [number, number]] = [
            [Math.max(1e-10, Qenh[0][0]), 0.5 * (Qenh[0][1] + Qenh[1][0])],
            [0.5 * (Qenh[0][1] + Qenh[1][0]), Math.max(1e-10, Qenh[1][1])],
          ];
          Q_EN_blocks[k] = qEN;
          P_EN_blocks[k] = invert2x2(qEN);

          const qHH = Math.max(1e-10, Qenh[2][2]);
          q_HH_vals[k] = qHH;
          P_HH_vals[k] = 1.0 / qHH;
        }

        // --- STEP A: 1D HEIGHT INNER-CONSTRAINT ADJUSTMENT ---
        const AH: number[][] = Array.from({ length: numHeightObs }, () => Array(numHeightUnknowns).fill(0));
        const wH: number[] = Array(numHeightObs).fill(0);

        for (let k = 0; k < m; k++) {
          const b = activeBaselines[k];
          const cFrom = currentCoords[b.fromId];
          const cTo = currentCoords[b.toId];
          const Rk = R_baselines[k];
          const uFrom = unknownIndexMap[b.fromId];
          const uTo = unknownIndexMap[b.toId];
          const Rfrom = stnR[b.fromId];
          const Rto = stnR[b.toId];

          const dxMis = b.dX - (cTo.x - cFrom.x);
          const dyMis = b.dY - (cTo.y - cFrom.y);
          const dzMis = b.dZ - (cTo.z - cFrom.z);
          wH[k] = Rk[2][0] * dxMis + Rk[2][1] * dyMis + Rk[2][2] * dzMis;

          // Up unit vector at station is R_stn[2][0..2]
          const cFromUp = -(Rk[2][0] * Rfrom[2][0] + Rk[2][1] * Rfrom[2][1] + Rk[2][2] * Rfrom[2][2]);
          const cToUp = Rk[2][0] * Rto[2][0] + Rk[2][1] * Rto[2][1] + Rk[2][2] * Rto[2][2];

          AH[k][uFrom] = cFromUp;
          AH[k][uTo] = cToUp;
        }
        lastDesignHeightA = AH;

        const NH: number[][] = Array.from({ length: numHeightUnknowns }, () => Array(numHeightUnknowns).fill(0));
        const uVecH: number[] = Array(numHeightUnknowns).fill(0);

        for (let k = 0; k < m; k++) {
          const pk = P_HH_vals[k];
          const uFrom = unknownIndexMap[activeBaselines[k].fromId];
          const uTo = unknownIndexMap[activeBaselines[k].toId];
          const aF = AH[k][uFrom];
          const aT = AH[k][uTo];
          const wk = wH[k];

          uVecH[uFrom] += aF * pk * wk;
          uVecH[uTo] += aT * pk * wk;

          NH[uFrom][uFrom] += aF * pk * aF;
          NH[uFrom][uTo] += aF * pk * aT;
          NH[uTo][uFrom] += aT * pk * aF;
          NH[uTo][uTo] += aT * pk * aT;
        }

        let diagSumH = 0;
        for (let i = 0; i < numHeightUnknowns; i++) diagSumH += Math.abs(NH[i][i]);
        const gScaleH = Math.sqrt(Math.max(1.0, diagSumH / Math.max(1, numHeightUnknowns)));
        const gEntryH = gWeight * gScaleH;

        const borderedH: number[][] = Array.from({ length: dimHeightBordered }, () =>
          Array(dimHeightBordered).fill(0)
        );
        for (let r = 0; r < numHeightUnknowns; r++) {
          for (let c = 0; c < numHeightUnknowns; c++) {
            borderedH[r][c] = NH[r][c];
          }
          borderedH[r][numHeightUnknowns] = gEntryH;
          borderedH[numHeightUnknowns][r] = gEntryH;
        }

        const borderedHInv = invertMatrixGaussJordan(borderedH);
        if (!borderedHInv) return null;

        normalHeightInv = Array.from({ length: numHeightUnknowns }, (_, r) =>
          borderedHInv[r].slice(0, numHeightUnknowns)
        );

        const dh_hat: number[] = Array(numHeightUnknowns).fill(0);
        for (let r = 0; r < numHeightUnknowns; r++) {
          for (let c = 0; c < numHeightUnknowns; c++) {
            dh_hat[r] += normalHeightInv[r][c] * uVecH[c];
          }
        }

        let stepMaxH_mm = 0;
        for (let i = 0; i < nStn; i++) {
          const stId = unknownStationIds[i];
          const dh = dh_hat[i];
          currentGeo[stId].h += dh;
          currentCoords[stId] = geodeticToEcef(
            currentGeo[stId].lat,
            currentGeo[stId].lon,
            currentGeo[stId].h
          );
          const absMm = Math.abs(dh) * 1000.0;
          if (absMm > stepMaxH_mm) stepMaxH_mm = absMm;
        }

        // --- STEP B: 2D PLANE INNER-CONSTRAINT ADJUSTMENT ---
        const AP: number[][] = Array.from({ length: numPlaneObs }, () => Array(numPlaneUnknowns).fill(0));
        const wP: number[] = Array(numPlaneObs).fill(0);

        for (let k = 0; k < m; k++) {
          const b = activeBaselines[k];
          const cFrom = currentCoords[b.fromId];
          const cTo = currentCoords[b.toId];
          const Rk = R_baselines[k];
          const uFrom = unknownIndexMap[b.fromId];
          const uTo = unknownIndexMap[b.toId];
          const Rfrom = stnR[b.fromId];
          const Rto = stnR[b.toId];

          const dxMis = b.dX - (cTo.x - cFrom.x);
          const dyMis = b.dY - (cTo.y - cFrom.y);
          const dzMis = b.dZ - (cTo.z - cFrom.z);

          const rowStart = 2 * k;
          wP[rowStart] = Rk[0][0] * dxMis + Rk[0][1] * dyMis + Rk[0][2] * dzMis;
          wP[rowStart + 1] = Rk[1][0] * dxMis + Rk[1][1] * dyMis + Rk[1][2] * dzMis;

          const colFrom = 2 * uFrom;
          const colTo = 2 * uTo;

          // Rk[0..1] * (Rfrom^T)[*, 0..1]  (since R_stn rows are East=0, North=1)
          for (let r = 0; r < 2; r++) {
            for (let c = 0; c < 2; c++) {
              const jFrom = -(Rk[r][0] * Rfrom[c][0] + Rk[r][1] * Rfrom[c][1] + Rk[r][2] * Rfrom[c][2]);
              const jTo = Rk[r][0] * Rto[c][0] + Rk[r][1] * Rto[c][1] + Rk[r][2] * Rto[c][2];
              AP[rowStart + r][colFrom + c] = jFrom;
              AP[rowStart + r][colTo + c] = jTo;
            }
          }
        }
        lastDesignPlaneA = AP;

        const NP: number[][] = Array.from({ length: numPlaneUnknowns }, () => Array(numPlaneUnknowns).fill(0));
        const uVecP: number[] = Array(numPlaneUnknowns).fill(0);

        for (let k = 0; k < m; k++) {
          const rowStart = 2 * k;
          const Pk = P_EN_blocks[k];
          const w0 = wP[rowStart];
          const w1 = wP[rowStart + 1];
          const Pw0 = Pk[0][0] * w0 + Pk[0][1] * w1;
          const Pw1 = Pk[1][0] * w0 + Pk[1][1] * w1;

          const b = activeBaselines[k];
          const activeCols = [
            2 * unknownIndexMap[b.fromId],
            2 * unknownIndexMap[b.fromId] + 1,
            2 * unknownIndexMap[b.toId],
            2 * unknownIndexMap[b.toId] + 1,
          ];

          for (const c1 of activeCols) {
            const A0 = AP[rowStart][c1];
            const A1 = AP[rowStart + 1][c1];
            uVecP[c1] += A0 * Pw0 + A1 * Pw1;
            const PA0 = Pk[0][0] * A0 + Pk[0][1] * A1;
            const PA1 = Pk[1][0] * A0 + Pk[1][1] * A1;

            for (const c2 of activeCols) {
              NP[c2][c1] += AP[rowStart][c2] * PA0 + AP[rowStart + 1][c2] * PA1;
            }
          }
        }

        let diagSumP = 0;
        for (let i = 0; i < numPlaneUnknowns; i++) diagSumP += Math.abs(NP[i][i]);
        const gScaleP = Math.sqrt(Math.max(1.0, diagSumP / Math.max(1, numPlaneUnknowns)));
        const gEntryP = gWeight * gScaleP;

        const borderedP: number[][] = Array.from({ length: dimPlaneBordered }, () =>
          Array(dimPlaneBordered).fill(0)
        );
        for (let r = 0; r < numPlaneUnknowns; r++) {
          for (let c = 0; c < numPlaneUnknowns; c++) {
            borderedP[r][c] = NP[r][c];
          }
        }
        for (let stIdx = 0; stIdx < nStn; stIdx++) {
          const colBase = 2 * stIdx;
          borderedP[colBase][numPlaneUnknowns] = gEntryP;
          borderedP[numPlaneUnknowns][colBase] = gEntryP;
          borderedP[colBase + 1][numPlaneUnknowns + 1] = gEntryP;
          borderedP[numPlaneUnknowns + 1][colBase + 1] = gEntryP;
        }

        const borderedPInv = invertMatrixGaussJordan(borderedP);
        if (!borderedPInv) return null;

        normalPlaneInv = Array.from({ length: numPlaneUnknowns }, (_, r) =>
          borderedPInv[r].slice(0, numPlaneUnknowns)
        );

        const dp_hat: number[] = Array(numPlaneUnknowns).fill(0);
        for (let r = 0; r < numPlaneUnknowns; r++) {
          for (let c = 0; c < numPlaneUnknowns; c++) {
            dp_hat[r] += normalPlaneInv[r][c] * uVecP[c];
          }
        }

        let stepMaxP_mm = 0;
        for (let i = 0; i < nStn; i++) {
          const stId = unknownStationIds[i];
          const dE = dp_hat[2 * i];
          const dN = dp_hat[2 * i + 1];

          const phi = degToRad(currentGeo[stId].lat);
          const sPhi = Math.sin(phi);
          const cPhi = Math.max(1e-8, Math.cos(phi));
          const denomW = Math.sqrt(1.0 - GRS80.e2 * sPhi * sPhi);
          const M_rad = (GRS80.a * (1.0 - GRS80.e2)) / Math.pow(denomW, 3);
          const N_rad = GRS80.a / denomW;

          currentGeo[stId].lat += radToDeg(dN / (M_rad + currentGeo[stId].h));
          currentGeo[stId].lon += radToDeg(dE / ((N_rad + currentGeo[stId].h) * cPhi));
          currentCoords[stId] = geodeticToEcef(
            currentGeo[stId].lat,
            currentGeo[stId].lon,
            currentGeo[stId].h
          );

          const dispMm = Math.hypot(dE, dN) * 1000.0;
          if (dispMm > stepMaxP_mm) stepMaxP_mm = dispMm;
        }

        maxDisplacementMm = Math.max(stepMaxP_mm, stepMaxH_mm);
        if (maxDisplacementMm < 0.02) break;
      }

      // 3. Compute Final Residuals, Plane UWE, Height UWE, Chi-Square Bounds & Separate Baarda w-Tests
      vPvPlane = 0;
      vPvHeight = 0;
      outliers = [];
      totalRedundancyPlaneSum = 0;
      totalRedundancyHeightSum = 0;
      baselineEvalMap.clear();

      const tempResiduals: Array<{
        vX: number;
        vY: number;
        vZ: number;
        vE: number;
        vN: number;
        vHt: number;
      }> = [];

      for (let k = 0; k < m; k++) {
        const b = activeBaselines[k];
        const cFrom = currentCoords[b.fromId];
        const cTo = currentCoords[b.toId];
        const Rk = R_baselines[k];

        const vX = cTo.x - cFrom.x - b.dX;
        const vY = cTo.y - cFrom.y - b.dY;
        const vZ = cTo.z - cFrom.z - b.dZ;

        const vE = Rk[0][0] * vX + Rk[0][1] * vY + Rk[0][2] * vZ;
        const vN = Rk[1][0] * vX + Rk[1][1] * vY + Rk[1][2] * vZ;
        const vHt = Rk[2][0] * vX + Rk[2][1] * vY + Rk[2][2] * vZ;

        tempResiduals.push({ vX, vY, vZ, vE, vN, vHt });

        const Pk = P_EN_blocks[k];
        vPvPlane +=
          vE * (Pk[0][0] * vE + Pk[0][1] * vN) +
          vN * (Pk[1][0] * vE + Pk[1][1] * vN);
        vPvHeight += vHt * vHt * P_HH_vals[k];
      }

      vPv = vPvPlane + vPvHeight;
      uwePlane = dofPlane > 0 ? Math.sqrt(Math.max(1e-12, vPvPlane / dofPlane)) : 1.0;
      uweHeight = dofHeight > 0 ? Math.sqrt(Math.max(1e-12, vPvHeight / dofHeight)) : 1.0;
      sigma0Aposteriori = dof > 0 ? Math.sqrt(Math.max(1e-12, vPv / dof)) : 1.0;

      planeBounds = computeUweAndChiBounds(dofPlane, 0.95);
      heightBounds = computeUweAndChiBounds(dofHeight, 0.95);
      totalBounds = computeUweAndChiBounds(dof, 0.95);

      planeChiPassed = dofPlane > 0 && uwePlane >= planeBounds.uweLower && uwePlane <= planeBounds.uweUpper;
      heightChiPassed = dofHeight > 0 && uweHeight >= heightBounds.uweLower && uweHeight <= heightBounds.uweUpper;
      chiPassed = dof > 0 && vPv >= totalBounds.chiLower && vPv <= totalBounds.chiUpper;

      let worstBaseline: BaselineVector | null = null;
      let worstW = 0;
      let worstSpatialV = 0;

      for (let k = 0; k < m; k++) {
        const b = activeBaselines[k];
        const res = tempResiduals[k];
        const uFrom = unknownIndexMap[b.fromId];
        const uTo = unknownIndexMap[b.toId];

        // Plane residual cofactor Q_vv,EN = Q_EN - A_P,k N_P+ A_P,k^T
        const rowStartP = 2 * k;
        const activeColsP = [2 * uFrom, 2 * uFrom + 1, 2 * uTo, 2 * uTo + 1];
        const ACAT_P: [[number, number], [number, number]] = [
          [0, 0],
          [0, 0],
        ];
        if (normalPlaneInv) {
          for (let r = 0; r < 2; r++) {
            for (let c = 0; c < 2; c++) {
              let sum = 0;
              for (const ci of activeColsP) {
                const ar = lastDesignPlaneA[rowStartP + r]?.[ci] ?? 0;
                if (ar === 0) continue;
                let inner = 0;
                for (const cj of activeColsP) {
                  const ac = lastDesignPlaneA[rowStartP + c]?.[cj] ?? 0;
                  if (ac !== 0) inner += normalPlaneInv[ci][cj] * ac;
                }
                sum += ar * inner;
              }
              ACAT_P[r][c] = sum;
            }
          }
        }

        const QEN_k = Q_EN_blocks[k];
        const PEN_k = P_EN_blocks[k];
        const qvv_EE = Math.max(1e-12, QEN_k[0][0] - ACAT_P[0][0]);
        const qvv_EN = QEN_k[0][1] - ACAT_P[0][1];
        const qvv_NN = Math.max(1e-12, QEN_k[1][1] - ACAT_P[1][1]);

        let rPlane =
          (QEN_k[0][0] - ACAT_P[0][0]) * PEN_k[0][0] +
          qvv_EN * PEN_k[1][0] +
          qvv_EN * PEN_k[0][1] +
          (QEN_k[1][1] - ACAT_P[1][1]) * PEN_k[1][1];
        rPlane = Math.max(0, Math.min(2, rPlane));
        totalRedundancyPlaneSum += rPlane;

        // Height residual cofactor q_vv,H = q_HH - A_H,k N_H+ A_H,k^T
        let acat_H = 0;
        if (normalHeightInv) {
          const aF = lastDesignHeightA[k]?.[uFrom] ?? 0;
          const aT = lastDesignHeightA[k]?.[uTo] ?? 0;
          acat_H =
            aF * aF * normalHeightInv[uFrom][uFrom] +
            2 * aF * aT * normalHeightInv[uFrom][uTo] +
            aT * aT * normalHeightInv[uTo][uTo];
        }
        const qvv_H = Math.max(1e-12, q_HH_vals[k] - acat_H);
        const rHeight = Math.max(0, Math.min(1, qvv_H * P_HH_vals[k]));
        totalRedundancyHeightSum += rHeight;

        const rTotal = rPlane + rHeight;

        // Textbook Baarda Data Snooping w-test uses a-priori sigma_0 = 1.0
        const wE = dofPlane > 0 && qvv_EE > 1e-11 ? Math.abs(res.vE) / Math.sqrt(qvv_EE) : 0;
        const wN = dofPlane > 0 && qvv_NN > 1e-11 ? Math.abs(res.vN) / Math.sqrt(qvv_NN) : 0;
        const wPlane = Math.max(wE, wN);
        const wHeight = dofHeight > 0 && qvv_H > 1e-11 ? Math.abs(res.vHt) / Math.sqrt(qvv_H) : 0;
        const maxW = Math.max(wPlane, wHeight);

        const vX_mm = res.vX * 1000.0;
        const vY_mm = res.vY * 1000.0;
        const vZ_mm = res.vZ * 1000.0;
        const vE_mm = res.vE * 1000.0;
        const vN_mm = res.vN * 1000.0;
        const vHt_mm = res.vHt * 1000.0;
        const spatialV_mm = Math.sqrt(vX_mm * vX_mm + vY_mm * vY_mm + vZ_mm * vZ_mm);

        const isOutlier = maxW > wCrit;
        if (isOutlier) {
          outliers.push(b.id);
          if (maxW > worstW) {
            worstW = maxW;
            worstBaseline = b;
            worstSpatialV = spatialV_mm;
          }
        }

        baselineEvalMap.set(b.id, {
          vX_mm,
          vY_mm,
          vZ_mm,
          vN_mm,
          vE_mm,
          vHt_mm,
          spatialV_mm,
          wPlane,
          wHeight,
          maxW,
          rPlane,
          rHeight,
          rTotal,
          isOutlier,
        });
      }

      if (autoExclude && outliers.length > 0 && worstBaseline && outlierPass < maxOutlierPasses) {
        const candidateRemaining = activeBaselines.filter((b) => b.id !== worstBaseline!.id);
        const candidateDof = 3 * candidateRemaining.length - (numUnknownsTotal - 3);

        if (
          candidateRemaining.length >= 1 &&
          candidateDof >= 1 &&
          checkNetworkConnectivity(stationKeys, candidateRemaining)
        ) {
          const target = workingBaselines.find((b) => b.id === worstBaseline!.id);
          if (target) {
            target.excluded = true;
            target.isOutlier = true;
            target.exclusionReason = `Baarda w-testi kaba hata tespiti (w = ${worstW.toFixed(2)} > ${wCrit.toFixed(2)})`;
            excludedRecords.push({
              baselineId: target.id,
              fromId: target.fromId,
              toId: target.toId,
              reason: target.exclusionReason,
              length: target.length,
              wScore: Math.round(worstW * 100) / 100,
              spatialV: Math.round(worstSpatialV * 10) / 10,
            });
            outlierIterations++;
            continue;
          }
        }
      }

      break;
    }

    // 4. Matrix Diagnostics (Separated Plane + Height & Aggregate)
    let nonZeroPlaneA = 0;
    for (let r = 0; r < numPlaneObs; r++) {
      for (let c = 0; c < numPlaneUnknowns; c++) {
        if (lastDesignPlaneA[r]?.[c] !== 0) nonZeroPlaneA++;
      }
    }
    let nonZeroHeightA = 0;
    for (let r = 0; r < numHeightObs; r++) {
      for (let c = 0; c < numHeightUnknowns; c++) {
        if (lastDesignHeightA[r]?.[c] !== 0) nonZeroHeightA++;
      }
    }
    const nonZeroACount = nonZeroPlaneA + nonZeroHeightA;
    const totalElements = numPlaneObs * numPlaneUnknowns + numHeightObs * numHeightUnknowns;
    const sparsityPercent = totalElements > 0 ? (1 - nonZeroACount / totalElements) * 100 : 0;

    let maxDiagP = 0;
    let minDiagP = Infinity;
    let maxCorrelation = 0;
    if (normalPlaneInv) {
      for (let i = 0; i < numPlaneUnknowns; i++) {
        const diag = Math.abs(normalPlaneInv[i][i]);
        if (diag > maxDiagP) maxDiagP = diag;
        if (diag < minDiagP && diag > 1e-15) minDiagP = diag;
        for (let j = i + 1; j < numPlaneUnknowns; j++) {
          const denom = Math.sqrt(Math.max(1e-24, normalPlaneInv[i][i] * normalPlaneInv[j][j]));
          const corr = Math.abs(normalPlaneInv[i][j]) / denom;
          if (corr > maxCorrelation && isFinite(corr)) maxCorrelation = corr;
        }
      }
    }

    let maxDiagH = 0;
    let minDiagH = Infinity;
    if (normalHeightInv) {
      for (let i = 0; i < numHeightUnknowns; i++) {
        const diag = Math.abs(normalHeightInv[i][i]);
        if (diag > maxDiagH) maxDiagH = diag;
        if (diag < minDiagH && diag > 1e-15) minDiagH = diag;
      }
    }

    const condPlane = minDiagP > 0 && isFinite(minDiagP) ? maxDiagP / minDiagP : 1.0;
    const condHeight = minDiagH > 0 && isFinite(minDiagH) ? maxDiagH / minDiagH : 1.0;
    const conditionNumberN = Math.max(condPlane, condHeight);
    const averageRedundancy =
      activeBaselines.length > 0
        ? (totalRedundancyPlaneSum + totalRedundancyHeightSum) / (activeBaselines.length * 3)
        : 0;

    const obsEpochs = stationKeys.map((id) => getStationObservationEpochDecimal(inputStations[id]));
    const meanObsEpoch = obsEpochs.length > 0 ? obsEpochs.reduce((a, b) => a + b, 0) / obsEpochs.length : 2025.0;

    // 5. Compute Station Adjusted Coordinates, Plane+Height Covariance, Error Ellipses & Ground/ARP/APC Heights
    const adjustedStations: Record<string, Station> = {};
    const uwePlaneSq = uwePlane * uwePlane;
    const uweHeightSq = uweHeight * uweHeight;

    for (const id of stationKeys) {
      const origSt = inputStations[id];
      const obsCoord = currentCoords[id];
      const geo = currentGeo[id];
      const finalX = obsCoord.x;
      const finalY = obsCoord.y;
      const finalZ = obsCoord.z;

      const tm = geodeticToTM(geo.lat, geo.lon, config.dom);
      const uIdx = unknownIndexMap[id];

      const varE = normalPlaneInv ? Math.max(1e-12, uwePlaneSq * Math.abs(normalPlaneInv[2 * uIdx][2 * uIdx])) : 1e-6;
      const varN = normalPlaneInv
        ? Math.max(1e-12, uwePlaneSq * Math.abs(normalPlaneInv[2 * uIdx + 1][2 * uIdx + 1]))
        : 1e-6;
      const covEN = normalPlaneInv ? uwePlaneSq * normalPlaneInv[2 * uIdx][2 * uIdx + 1] : 0;
      const varU = normalHeightInv ? Math.max(1e-12, uweHeightSq * Math.abs(normalHeightInv[uIdx][uIdx])) : 1e-6;

      // Transform Sigma_ENH back to ECEF Sigma_XYZ = R^T * Sigma_ENH * R
      const R = buildEcefToEnuMatrix(geo.lat, geo.lon);
      const covENH = [
        [varE, covEN, 0],
        [covEN, varN, 0],
        [0, 0, varU],
      ];
      const varX =
        R[0][0] * R[0][0] * covENH[0][0] +
        2 * R[0][0] * R[1][0] * covENH[0][1] +
        R[1][0] * R[1][0] * covENH[1][1] +
        R[2][0] * R[2][0] * covENH[2][2];
      const varY =
        R[0][1] * R[0][1] * covENH[0][0] +
        2 * R[0][1] * R[1][1] * covENH[0][1] +
        R[1][1] * R[1][1] * covENH[1][1] +
        R[2][1] * R[2][1] * covENH[2][2];
      const varZ =
        R[0][2] * R[0][2] * covENH[0][0] +
        2 * R[0][2] * R[1][2] * covENH[0][1] +
        R[1][2] * R[1][2] * covENH[1][1] +
        R[2][2] * R[2][2] * covENH[2][2];

      const sigmaX_mm = Math.sqrt(Math.max(1e-12, varX)) * 1000.0;
      const sigmaY_mm = Math.sqrt(Math.max(1e-12, varY)) * 1000.0;
      const sigmaZ_mm = Math.sqrt(Math.max(1e-12, varZ)) * 1000.0;

      const sigmaEast_mm = Math.sqrt(varE) * 1000.0;
      const sigmaNorth_mm = Math.sqrt(varN) * 1000.0;
      const sigmaUp_mm = Math.sqrt(varU) * 1000.0;

      // 95% confidence horizontal error ellipse (c = 2.4477)
      const diffEN = varN - varE;
      const rootTerm = Math.sqrt(diffEN * diffEN + 4.0 * covEN * covEN);
      const semiMajorM = Math.sqrt(Math.max(1e-12, (varN + varE + rootTerm) / 2.0)) * 2.4477;
      const semiMinorM = Math.sqrt(Math.max(1e-12, (varN + varE - rootTerm) / 2.0)) * 2.4477;
      const semiAxisC_mm = Math.sqrt(varU) * 2.7955 * 1000.0;

      let thetaRad = 0.5 * Math.atan2(2.0 * covEN, diffEN);
      if (thetaRad < 0) thetaRad += Math.PI;
      const ellipseAzimuthGon = degToGon(radToDeg(thetaRad));
      const sigmaH_mm = Math.sqrt(varU) * 1.96 * 1000.0;

      // 95% Positional Uncertainty from formal adjusted covariances
      const puEast95Mm = Math.round(sigmaEast_mm * 1.96 * 10) / 10;
      const puNorth95Mm = Math.round(sigmaNorth_mm * 1.96 * 10) / 10;
      const puHorizontal95Mm = Math.round(semiMajorM * 1000.0 * 10) / 10;
      const puVertical95Mm = Math.round(sigmaUp_mm * 1.96 * 10) / 10;

      const isSlant = origSt.antenna?.heightType === 'slant';
      const apcCalc = calculateAntennaPhaseCenterHeight(
        origSt.antenna?.heightType || 'vertical',
        origSt.antenna?.measuredHeight || 0,
        origSt.antenna?.radius || 0.09,
        isSlant ? (origSt.antenna?.verticalOffset || 0) : 0,
        origSt.antenna?.pcoL1?.u ?? 0,
        origSt.antenna?.pcoL2?.u ?? 0,
        'L3'
      );
      const groundH = geo.h;
      const arpH = Number((groundH + apcCalc.hArp).toFixed(4));
      const apcH = Number((groundH + apcCalc.hApcL3).toFixed(4));

      adjustedStations[id] = {
        ...origSt,
        adjustedX: finalX,
        adjustedY: finalY,
        adjustedZ: finalZ,
        adjustedLat: geo.lat,
        adjustedLon: geo.lon,
        adjustedH: groundH,
        groundH,
        arpH,
        apcH,
        adjustedProjY: tm.projY,
        adjustedProjX: tm.projX,
        sigmaX: sigmaX_mm,
        sigmaY: sigmaY_mm,
        sigmaZ: sigmaZ_mm,
        sigmaEast: sigmaEast_mm,
        sigmaNorth: sigmaNorth_mm,
        sigmaUp: sigmaUp_mm,
        semiMajor: semiMajorM * 1000.0,
        semiMinor: semiMinorM * 1000.0,
        semiAxisC: semiAxisC_mm,
        ellipseAzimuth: ellipseAzimuthGon,
        sigmaH: sigmaH_mm,
        puHorizontal95Mm,
        puVertical95Mm,
        puEast95Mm,
        puNorth95Mm,
      };
    }

    const finalBaselines: BaselineVector[] = workingBaselines.map((b) => {
      const evalData = baselineEvalMap.get(b.id);
      if (evalData && !b.excluded) {
        return {
          ...b,
          vX: evalData.vX_mm,
          vY: evalData.vY_mm,
          vZ: evalData.vZ_mm,
          vN: evalData.vN_mm,
          vE: evalData.vE_mm,
          vHt: evalData.vHt_mm,
          spatialV: evalData.spatialV_mm,
          wTest: evalData.maxW,
          wPlane: evalData.wPlane,
          wHeight: evalData.wHeight,
          redundancyNumber: evalData.rTotal,
          redundancyPlane: evalData.rPlane,
          redundancyHeight: evalData.rHeight,
          isOutlier: evalData.isOutlier,
        };
      }
      return {
        ...b,
        excluded: true,
        isOutlier: b.isOutlier || false,
        exclusionReason: b.exclusionReason || (b.isOutlier ? 'Baarda w-testi kaba hata tespiti' : undefined),
      };
    });

    const orbitSources = Array.from(new Set(activeBaselines.map((b) => b.orbitSource).filter(Boolean)));
    const resolvedOrbit: 'SP3' | 'NAV' | '—' =
      orbitSources.includes('SP3') ? 'SP3' : orbitSources.includes('NAV') ? 'NAV' : '—';
    const freqModes = Array.from(new Set(activeBaselines.map((b) => b.frequencyMode).filter(Boolean)));
    const anyTideApplied = activeBaselines.some((b) => b.tideCorrectionApplied);
    const hasCustomAtx = Object.values(inputStations).some((s) => s.antenna?.calibrationSource === 'CUSTOM_ATX');
    const processingStandards: ProcessingStandardsSummary = {
      orbitSource: resolvedOrbit,
      tropoModel: freqModes.length > 0 ? freqModes.join(' / ') : '—',
      solidEarthTide: anyTideApplied,
      antexSource: hasCustomAtx ? 'Kullanıcı ANTEX (.atx)' : '—',
      elevationMaskDeg: config.elevationMask ?? 10,
      minSessionMin: config.minSessionMinutes ?? 60,
      freqStrategy: freqModes.length > 0 ? freqModes.join(' / ') : '—',
      software: 'RTKLIB-EX 2.5.1 (WebAssembly)',
    };

    return {
      mode,
      adjustmentModel: 'PLANE_PLUS_HEIGHT',
      fixedStationIds,
      unknownStationIds,
      dof: Math.max(0, dof),
      totalObservations: numObs,
      totalUnknowns: numUnknownsTotal,
      datumDefect: 3,
      independentUnknowns: Math.max(0, numUnknownsTotal - 3),
      sigma0Apriori: 1.0,
      sigma0Aposteriori,
      vPv,
      planeStats: {
        uwe: uwePlane,
        dof: Math.max(0, dofPlane),
        totalObservations: numPlaneObs,
        totalUnknowns: numPlaneUnknowns,
        datumDefect: 2,
        independentUnknowns: Math.max(0, numPlaneUnknowns - 2),
        vPv: vPvPlane,
        chiSquarePassed: planeChiPassed,
        uweLowerBound: planeBounds.uweLower,
        uweUpperBound: planeBounds.uweUpper,
        chiLowerBound: planeBounds.chiLower,
        chiUpperBound: planeBounds.chiUpper,
      },
      heightStats: {
        uwe: uweHeight,
        dof: Math.max(0, dofHeight),
        totalObservations: numHeightObs,
        totalUnknowns: numHeightUnknowns,
        datumDefect: 1,
        independentUnknowns: Math.max(0, numHeightUnknowns - 1),
        vPv: vPvHeight,
        chiSquarePassed: heightChiPassed,
        uweLowerBound: heightBounds.uweLower,
        uweUpperBound: heightBounds.uweUpper,
        chiLowerBound: heightBounds.chiLower,
        chiUpperBound: heightBounds.chiUpper,
      },
      chiSquareTest: {
        passed: chiPassed,
        lowerLimit: totalBounds.chiLower,
        upperLimit: totalBounds.chiUpper,
        testStatistic: vPv,
        confidenceLevel: 0.95,
      },
      matrixDiagnostics: {
        numRowsA: numObs,
        numColsA: numUnknownsTotal,
        numNonZeroA: nonZeroACount,
        sparsityPercent,
        conditionNumberN,
        averageRedundancy,
        maxCorrelation: Math.round(maxCorrelation * 1000) / 1000,
        planeMatrix: {
          rowsA: numPlaneObs,
          colsA: numPlaneUnknowns,
          conditionNumberN: condPlane,
          averageRedundancy: activeBaselines.length > 0 ? totalRedundancyPlaneSum / (activeBaselines.length * 2) : 0,
        },
        heightMatrix: {
          rowsA: numHeightObs,
          colsA: numHeightUnknowns,
          conditionNumberN: condHeight,
          averageRedundancy: activeBaselines.length > 0 ? totalRedundancyHeightSum / activeBaselines.length : 0,
        },
      },
      stations: adjustedStations,
      baselines: finalBaselines,
      outliers,
      excludedBaselines: excludedRecords,
      iterations,
      outlierIterations,
      maxDisplacementMm,
      adjustedAt: new Date().toISOString(),
      observationEpoch: Math.round(meanObsEpoch * 10000) / 10000,
      processingStandards,
    };
  } catch (err) {
    console.error('Error in perform3DNetworkAdjustment:', err);
    return null;
  }
}

// ============================================================================
// EXCEL & REPORT GENERATOR (3D Ağ Dengeleme Standartları)
// ============================================================================

export function exportAdjustmentToExcel(
  config: JobConfig,
  adjResult: AdjustmentResult,
  loopClosures: LoopClosure[]
) {
  const wb = XLSX.utils.book_new();

  // 1. Project Summary Sheet
  const isPlaneHeight = adjResult.adjustmentModel === 'PLANE_PLUS_HEIGHT' && !!adjResult.planeStats && !!adjResult.heightStats;
  const totalUnk = adjResult.totalUnknowns;
  const datumDefect = adjResult.datumDefect ?? 3;
  const indepUnk = adjResult.independentUnknowns ?? Math.max(0, totalUnk - datumDefect);

  const summaryData: (string | number)[][] = [
    ['TUREF / ITRF96 GNSS AĞ DENGELEME VE RAPORU', ''],
    ['Proje Adı', config.projectName],
    ['Yüklenici / Mühendis', config.surveyor],
    ['Kurum / İdare', config.institution || '-'],
    ['Zaman Dilimi', 'GMT+00:00 (UTC / GPS)'],
    ['Koordinat Sistemi', config.crsSystem],
    ['Meridyen (DOM)', `${config.dom}°`],
    ['Açı Birimi', 'Gon (Grad)'],
    ['Elipsoit', 'GRS80 (a=6378137.0 m, 1/f=298.257222101)'],
    [
      'Dengeleme Modeli',
      isPlaneHeight
        ? 'Plane + Height (2D Yatay + 1D Düşey), İç Kısıtlı Serbest Ağ (Tüm İstasyonlarda Eşit İz Min.)'
        : 'İç Kısıtlı Serbest Ağ Dengelemesi (İz Minimizasyonu / N+)',
    ],
    ['Toplam Ölçü Sayısı (3*m)', adjResult.totalObservations],
    ['Toplam Bilinmeyen (3*n)', totalUnk],
    ['Datum Defekti (Yatay+Düşey)', `${datumDefect} (2 Yatay + 1 Düşey)`],
    ['Bağımsız Parametre', indepUnk],
    [
      'Serbestlik Derecesi (DOF)',
      isPlaneHeight
        ? `${adjResult.dof} (Yatay: ${adjResult.planeStats!.dof}, Düşey: ${adjResult.heightStats!.dof})`
        : adjResult.dof,
    ],
    ['Genel Birim Ölçü Hatası (σ₀)', adjResult.sigma0Aposteriori.toFixed(4)],
  ];

  if (isPlaneHeight) {
    summaryData.push(
      [
        'Plane UWE (2D Yatay)',
        `${adjResult.planeStats!.uwe.toFixed(4)} (%95 Sınır: ${adjResult.planeStats!.uweLowerBound.toFixed(4)} - ${adjResult.planeStats!.uweUpperBound.toFixed(4)})`,
      ],
      [
        'Height UWE (1D Düşey)',
        `${adjResult.heightStats!.uwe.toFixed(4)} (%95 Sınır: ${adjResult.heightStats!.uweLowerBound.toFixed(4)} - ${adjResult.heightStats!.uweUpperBound.toFixed(4)})`,
      ]
    );
  }

  summaryData.push(
    ['Kareler Toplamı [vPv]', adjResult.vPv.toFixed(6)],
    ['Ki-Kare Testi (95% Güven)', adjResult.chiSquareTest.passed ? 'GEÇTİ (Uyumlu)' : 'UYARI (Kritik Aralık Dışı)'],
    ['Baarda w-testi Kaba Hatalar', adjResult.outliers.length > 0 ? adjResult.outliers.join(', ') : 'Kaba Hata Tespit Edilmedi'],
    ['Yatay Tolerans (a)', `${((config.horizontalTolerance ?? 0.03) * 1000).toFixed(1)} mm (${(config.horizontalTolerance ?? 0.03).toFixed(3)} m)`],
    ['Dikey Tolerans (σ_H)', `${((config.verticalTolerance ?? 0.05) * 1000).toFixed(1)} mm (${(config.verticalTolerance ?? 0.05).toFixed(3)} m)`],
    [
      'Otomatik Kaba Hata Dışlama',
      (config.autoExcludeOutliers ?? true)
        ? `Açık (|w| > ${(config.wCrit ?? 3.29).toFixed(2)}, maks. ${config.maxOutlierIterations ?? 5} iterasyon)`
        : 'Kapalı',
    ],
    ['Gözlem Epoku', adjResult.observationEpoch !== undefined ? adjResult.observationEpoch.toFixed(4) : '-'],
    ['Yazılım / Motor', adjResult.processingStandards?.software || 'RTKLIB-EX 2.5.1 (WebAssembly)'],
    ['Yörünge ve Fiziksel Modeller', `${adjResult.processingStandards?.orbitSource ?? '—'} | ${adjResult.processingStandards?.tropoModel ?? '—'} | Katı Yer Gelgiti: ${adjResult.processingStandards?.solidEarthTide ? 'Aktif' : 'Kapalı'}`],
    ['Yükseklik Maskesi', `${adjResult.processingStandards?.elevationMaskDeg ?? config.elevationMask}°`],
    ['Dengeleme Tarihi', new Date().toLocaleString('tr-TR')]
  );
  const wsSummary = XLSX.utils.aoa_to_sheet(summaryData);
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Proje Özeti');

  // 2. Adjusted Coordinates Sheet
  const coordHeaders = [
    'Nokta Adı',
    'Tip',
    'Durum',
    'Dengelenmiş X (m)',
    'Dengelenmiş Y (m)',
    'Dengelenmiş Z (m)',
    'Enlem (Derece)',
    'Boylam (Derece)',
    'H_zemin (m)',
    'H_ARP (m)',
    'H_APC LC (m)',
    'TM Sağa Y (m)',
    'TM Yukarı X (m)',
    'sigma_E (mm)',
    'sigma_N (mm)',
    'sigma_U (mm)',
    'Hata Elipsi a (mm)',
    'Hata Elipsi b (mm)',
    'Elips Azimut (Grad)',
    'sigma_H (mm)',
    'PU Yatay %95 (mm)',
    'PU Düşey %95 (mm)',
  ];

  const coordRows = Object.values(adjResult.stations).map((st) => {
    const isSlant = st.antenna?.heightType === 'slant';
    const apcCalc = calculateAntennaPhaseCenterHeight(
      st.antenna?.heightType || 'vertical',
      st.antenna?.measuredHeight || 0,
      st.antenna?.radius || 0.09,
      isSlant ? (st.antenna?.verticalOffset || 0) : 0,
      st.antenna?.pcoL1?.u ?? 0,
      st.antenna?.pcoL2?.u ?? 0,
      'L3'
    );
    const groundH = st.groundH ?? st.adjustedH ?? st.h;
    const arpH = st.arpH ?? Number((groundH + apcCalc.hArp).toFixed(4));
    const apcH = st.apcH ?? Number((groundH + apcCalc.hApcL3).toFixed(4));

    return [
      st.name,
      st.type,
      adjResult.fixedStationIds.includes(st.id) ? 'SABİT (CORS)' : 'SERBEST DENGELİ',
      (st.adjustedX ?? st.x).toFixed(4),
      (st.adjustedY ?? st.y).toFixed(4),
      (st.adjustedZ ?? st.z).toFixed(4),
      (st.adjustedLat ?? st.lat).toFixed(8),
      (st.adjustedLon ?? st.lon).toFixed(8),
      groundH.toFixed(4),
      arpH.toFixed(4),
      apcH.toFixed(4),
      (st.adjustedProjY ?? st.projY).toFixed(4),
      (st.adjustedProjX ?? st.projX).toFixed(4),
      (st.sigmaEast ?? st.sigmaX ?? 0).toFixed(1),
      (st.sigmaNorth ?? st.sigmaY ?? 0).toFixed(1),
      (st.sigmaUp ?? st.sigmaZ ?? 0).toFixed(1),
      (st.semiMajor ?? 0).toFixed(1),
      (st.semiMinor ?? 0).toFixed(1),
      (st.ellipseAzimuth ?? 0).toFixed(2),
      (st.sigmaH ?? 0).toFixed(1),
      (st.puHorizontal95Mm ?? st.semiMajor ?? 0).toFixed(1),
      (st.puVertical95Mm ?? st.sigmaH ?? 0).toFixed(1),
    ];
  });

  const wsCoords = XLSX.utils.aoa_to_sheet([coordHeaders, ...coordRows]);
  XLSX.utils.book_append_sheet(wb, wsCoords, 'Dengelenmiş Koordinatlar');

  // 3. Baselines & Residuals Sheet
  const baselineHeaders = [
    'Baz ID',
    'Başlangıç',
    'Bitiş',
    'Uzunluk (m)',
    'Çözüm',
    'Katı Yer Gelgiti',
    'dX Ölçü (m)',
    'dY Ölçü (m)',
    'dZ Ölçü (m)',
    'vN (mm)',
    'vE (mm)',
    'vHt (mm)',
    'vx (mm)',
    'vy (mm)',
    'vz (mm)',
    'v_Mekan (mm)',
    'w_Yatay',
    'w_Düşey',
    'Baarda w_Maks',
    'Kaba Hata?',
  ];

  const baselineRows = adjResult.baselines.map((b) => [
    b.id,
    b.fromId,
    b.toId,
    b.length.toFixed(3),
    b.solutionType,
    b.tideCorrectionApplied ? 'Uygulandı' : '—',
    b.dX.toFixed(4),
    b.dY.toFixed(4),
    b.dZ.toFixed(4),
    (b.vN ?? 0).toFixed(1),
    (b.vE ?? 0).toFixed(1),
    (b.vHt ?? 0).toFixed(1),
    (b.vX ?? 0).toFixed(1),
    (b.vY ?? 0).toFixed(1),
    (b.vZ ?? 0).toFixed(1),
    (b.spatialV ?? 0).toFixed(1),
    (b.wPlane ?? 0).toFixed(2),
    (b.wHeight ?? 0).toFixed(2),
    (b.wTest ?? 0).toFixed(2),
    b.isOutlier ? 'KABA HATA' : 'NORMAL',
  ]);

  const wsBaselines = XLSX.utils.aoa_to_sheet([baselineHeaders, ...baselineRows]);
  XLSX.utils.book_append_sheet(wb, wsBaselines, 'Bazlar ve Düzeltmeler');

  // 4. Loop Closures Sheet
  const loopHeaders = [
    'Döngü ID',
    'Güzergah',
    'Toplam Uzunluk (km)',
    'dX Kapanış (mm)',
    'dY Kapanış (mm)',
    'dZ Kapanış (mm)',
    'w_3D (mm)',
    'Tolerans (mm)',
    'Kapanış (ppm)',
    'Bağıl Hassasiyet',
    'Sonuç',
  ];

  const loopRows = loopClosures.map((l) => [
    l.id,
    l.stationIds.join(' -> '),
    l.totalLengthKm.toFixed(3),
    l.sumDX.toFixed(1),
    l.sumDY.toFixed(1),
    l.sumDZ.toFixed(1),
    l.totalMisclosure.toFixed(1),
    l.toleranceMm.toFixed(1),
    l.misclosurePpm.toFixed(2),
    l.relativePrecision,
    l.isAccepted ? 'UYGUN' : 'TOLERANS AŞILDI',
  ]);

  const wsLoops = XLSX.utils.aoa_to_sheet([loopHeaders, ...loopRows]);
  XLSX.utils.book_append_sheet(wb, wsLoops, 'Döngü Kapanışları');

  const fileName = `${config.projectName.replace(/\s+/g, '_')}_Dengeleme_Raporu.xlsx`;
  XLSX.writeFile(wb, fileName);
}






// ============================================================================
// PRELOADED DEMO DATASET (TUSAGA-Aktif & Central Anatolia Project)
// ============================================================================

export const DEFAULT_CONFIG: JobConfig = {
  projectName: 'Yeni GNSS Nirengi Projesi',
  surveyor: 'Harita Mühendisi',
  institution: '',
  timeZone: 'GMT+00:00',
  crsSystem: 'TUREF-TM30',
  dom: 30, // Central Meridian for TM30 is 30°
  angleUnit: 'Gon',
  lengthUnit: 'Metre',
  satelliteSystems: 'GPS+Galileo',
  elevationMask: 10,
  horizontalTolerance: 0.03, // 0.03 m
  verticalTolerance: 0.05, // 0.05 m
  ellipsoid: 'GRS80',
  loopToleranceBaseMm: 10.0,
  loopTolerancePpm: 1.0,
  baardaAlpha: 0.001,
  wCrit: 3.29,
  autoExcludeOutliers: true,
  maxOutlierIterations: 5,
  minSessionMinutes: 60,
  recommendedSessionMinutes: 120,
  zwdThresholdKm: 15,
  enableSolidEarthTide: true,
};

