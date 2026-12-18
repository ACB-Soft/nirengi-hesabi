/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * NOAA NGS ANTCAL & IGS20 Built-in Antenna Calibration Database
 * Source: NOAA National Geodetic Survey (NGS) Antenna Calibration Program (https://geodesy.noaa.gov/ANTCAL/)
 * and IGS20.ATX / IGS14.ATX composite antenna calibration standards.
 */

export interface NoaaAntennaCalibration {
  model: string;          // Official 20-char ANTEX format (e.g. "TRM59800.00     NONE")
  displayName: string;    // Clean descriptive name
  manufacturer: string;   // e.g. "Trimble", "Leica", "Topcon"
  radome: string;         // e.g. "NONE", "LEIT", "LEIS", "SNOW"
  category: 'CORS / Choke Ring' | 'Geodetic Base' | 'Rover / SmartAntenna';
  radius: number;         // Nominal antenna radius in meters (for Slant to Vertical)
  verticalOffset: number; // Nominal ARP offset in meters
  pcoL1: { n: number; e: number; u: number }; // Phase Center Offset (mm) for L1 (G01)
  pcoL2: { n: number; e: number; u: number }; // Phase Center Offset (mm) for L2 (G02)
  pcvZenith: number[];    // L1 PCV variation array (mm) uniformly spanning 0° to 90° zenith angle
  pcvL2Zenith?: number[]; // L2 PCV variation array (mm) uniformly spanning 0° to 90° zenith angle
}

export const NOAA_ANTCAL_CATALOG: NoaaAntennaCalibration[] = [];

/**
 * Searches and automatically matches antenna information from a model string
 * (e.g. from a RINEX header "ANT # / TYPE" field like "TRM59800.00     NONE" or "LEIAR25.R4").
 */
export function matchAntennaInNoaaCatalog(rawModelStr: string): NoaaAntennaCalibration | null {
  if (!rawModelStr) return null;

  const clean = rawModelStr.trim().toUpperCase();
  if (clean.length === 0) return null;

  // 1. Direct exact 20-char or trimmed match
  for (const cal of NOAA_ANTCAL_CATALOG) {
    if (cal.model.trim().toUpperCase() === clean) return cal;
  }

  // 2. StartsWith match (e.g. "TRM59800.00" matches "TRM59800.00     NONE")
  for (const cal of NOAA_ANTCAL_CATALOG) {
    const mainModel = cal.model.substring(0, 15).trim().toUpperCase();
    if (clean.startsWith(mainModel) || mainModel.startsWith(clean)) {
      return cal;
    }
  }

  // 3. Substring match
  for (const cal of NOAA_ANTCAL_CATALOG) {
    const modelTrimmed = cal.model.replace(/\s+/g, ' ').toUpperCase();
    if (modelTrimmed.includes(clean) || clean.includes(cal.model.substring(0, 10).trim())) {
      return cal;
    }
  }

  // 4. Normalized alphanumeric match
  const normClean = clean.replace(/[^A-Z0-9]/g, '');
  if (normClean.length >= 3) {
    for (const cal of NOAA_ANTCAL_CATALOG) {
      const normModel = cal.model.replace(/[^A-Z0-9]/g, '');
      const normDisplay = cal.displayName.replace(/[^A-Z0-9]/g, '');
      if (normModel.includes(normClean) || normClean.includes(normModel) || normDisplay.includes(normClean)) {
        return cal;
      }
    }
  }

  return null;
}
