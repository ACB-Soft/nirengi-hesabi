/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * Antenna Calibration Catalog Manager & ANTEX Parser
 * 
 * Manages NOAA NGS ANTCAL, IGS20, and user-uploaded custom ANTEX calibration files.
 * Provides persistent storage in localStorage, robust ANTEX 1.4 parsing, and fail-safe
 * antenna calibration verification for GNSS baseline processing and network adjustment.
 */

import { NoaaAntennaCalibration, NOAA_ANTCAL_CATALOG } from '../data/noaaAntcal';
import { AntennaData, Station } from '../types/gnss';
import {
  calculateCorrectedAntennaHeight,
  calculateAntennaPhaseCenterHeight,
} from './geodesy';
import { saveAtxFileToOpfs } from './opfsStorage';

export const CUSTOM_ANTEX_STORAGE_KEY = 'bsr_custom_antex_catalog_v1';
export const HIDDEN_BUILTIN_ANTEX_KEY = 'bsr_hidden_builtin_antex_v1';

/**
 * Formats an IGS/RINEX standard 20-char ANTEX model identifier (16-char model + 4-char radome)
 */
export function formatAntexModel20(modelPart: string, radomePart = 'NONE'): string {
  const cleanModel = (modelPart || '').trim().toUpperCase().slice(0, 16);
  const cleanRadome = ((radomePart || 'NONE').trim().toUpperCase() || 'NONE').slice(0, 4);
  return cleanModel.padEnd(16, ' ') + cleanRadome.padEnd(4, ' ');
}

/**
 * Retrieves normalized model keys of built-in antennas explicitly deleted by the user
 */
export function getHiddenBuiltinAntennas(): string[] {
  try {
    const raw = localStorage.getItem(HIDDEN_BUILTIN_ANTEX_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.map((k) => String(k).trim().toUpperCase()).filter(Boolean);
    }
    return [];
  } catch {
    return [];
  }
}

function setHiddenBuiltinAntennas(keys: string[]): void {
  try {
    const unique = Array.from(new Set(keys.map((k) => k.trim().toUpperCase()).filter(Boolean)));
    localStorage.setItem(HIDDEN_BUILTIN_ANTEX_KEY, JSON.stringify(unique));
  } catch (err) {
    console.error('Gizli anten listesi kaydedilirken hata:', err);
  }
}

/**
 * Retrieves all user-uploaded or user-edited custom antennas from localStorage
 */
export function getCustomAntennaCatalog(): NoaaAntennaCalibration[] {
  try {
    const raw = localStorage.getItem(CUSTOM_ANTEX_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed;
    }
    return [];
  } catch (err) {
    console.warn('Özel anten kataloğu yüklenirken hata:', err);
    return [];
  }
}

/**
 * Saves or updates a single custom antenna calibration to localStorage
 */
export function saveCustomAntenna(antenna: NoaaAntennaCalibration): void {
  saveOrUpdateAntennaInCatalog(antenna);
}

/**
 * Saves or edits an antenna in the persistent catalog.
 * If previousModelKey is passed and differs from the new model key, the old entry is removed/hidden.
 */
export function saveOrUpdateAntennaInCatalog(
  antenna: NoaaAntennaCalibration,
  previousModelKey?: string
): void {
  try {
    const catalog = getCustomAntennaCatalog();
    const newKey = antenna.model.trim().toUpperCase();
    const prevKey = previousModelKey ? previousModelKey.trim().toUpperCase() : undefined;

    const filtered = catalog.filter((c) => {
      const k = c.model.trim().toUpperCase();
      return k !== newKey && (!prevKey || k !== prevKey);
    });
    filtered.push(antenna);
    localStorage.setItem(CUSTOM_ANTEX_STORAGE_KEY, JSON.stringify(filtered));

    const hidden = new Set(getHiddenBuiltinAntennas());
    hidden.delete(newKey);
    if (prevKey && prevKey !== newKey) {
      const wasBuiltin = NOAA_ANTCAL_CATALOG.some(
        (b) => b.model.trim().toUpperCase() === prevKey
      );
      if (wasBuiltin) {
        hidden.add(prevKey);
      }
    }
    setHiddenBuiltinAntennas(Array.from(hidden));
  } catch (err) {
    console.error('Anten kaydedilirken/güncellenirken hata:', err);
  }
}

/**
 * Deletes an antenna from the catalog (both custom entries and built-in entries)
 */
export function deleteAntennaFromCatalog(modelKey: string): void {
  try {
    const targetKey = modelKey.trim().toUpperCase();
    if (!targetKey) return;

    const catalog = getCustomAntennaCatalog();
    const filtered = catalog.filter((c) => c.model.trim().toUpperCase() !== targetKey);
    localStorage.setItem(CUSTOM_ANTEX_STORAGE_KEY, JSON.stringify(filtered));

    const isBuiltin = NOAA_ANTCAL_CATALOG.some(
      (b) => b.model.trim().toUpperCase() === targetKey
    );
    if (isBuiltin) {
      const hidden = getHiddenBuiltinAntennas();
      if (!hidden.includes(targetKey)) {
        hidden.push(targetKey);
        setHiddenBuiltinAntennas(hidden);
      }
    }
  } catch (err) {
    console.error('Anten silinirken hata:', err);
  }
}

/**
 * Restores all hidden built-in NOAA/IGS antennas without deleting user-added custom ones
 */
export function restoreHiddenBuiltinAntennas(): void {
  try {
    localStorage.removeItem(HIDDEN_BUILTIN_ANTEX_KEY);
  } catch (err) {
    console.error('Yerleşik anten kataloğu geri yüklenirken hata:', err);
  }
}

/**
 * Saves multiple custom antenna calibrations to localStorage in a single batch
 */
export function saveMultipleCustomAntennas(
  antennas: NoaaAntennaCalibration[]
): { added: number; updated: number; total: number } {
  try {
    const catalog = getCustomAntennaCatalog();
    const map = new Map<string, NoaaAntennaCalibration>();
    const hidden = new Set(getHiddenBuiltinAntennas());

    // Seed with existing custom catalog
    for (const item of catalog) {
      map.set(item.model.trim().toUpperCase(), item);
    }

    let added = 0;
    let updated = 0;

    for (const ant of antennas) {
      const key = ant.model.trim().toUpperCase();
      if (!key) continue;

      if (map.has(key)) {
        updated++;
      } else {
        added++;
      }
      hidden.delete(key);
      map.set(key, ant);
    }

    const merged = Array.from(map.values());
    localStorage.setItem(CUSTOM_ANTEX_STORAGE_KEY, JSON.stringify(merged));
    setHiddenBuiltinAntennas(Array.from(hidden));
    return { added, updated, total: merged.length };
  } catch (err) {
    console.error('Toplu anten kataloğu kaydedilirken hata:', err);
    return { added: 0, updated: 0, total: 0 };
  }
}

/**
 * Gets all known antennas: active built-in NOAA ANTCAL catalog + user custom/edited antennas.
 * Custom antennas take precedence over built-in ones with the same model key.
 */
export function getAllKnownAntennas(): NoaaAntennaCalibration[] {
  const custom = getCustomAntennaCatalog();
  const hidden = new Set(getHiddenBuiltinAntennas());
  const map = new Map<string, NoaaAntennaCalibration>();

  // 1. Built-in NOAA / IGS20 catalog (excluding explicitly deleted ones)
  for (const b of NOAA_ANTCAL_CATALOG) {
    const key = b.model.trim().toUpperCase();
    if (!hidden.has(key)) {
      map.set(key, b);
    }
  }

  // 2. Custom catalog overrides or complements
  for (const c of custom) {
    map.set(c.model.trim().toUpperCase(), c);
  }

  return Array.from(map.values());
}

/**
 * Infer manufacturer from model string or displayName
 */
function inferManufacturer(model: string): string {
  const upper = model.toUpperCase();
  if (upper.startsWith('TRM') || upper.includes('TRIMBLE') || upper.includes('ZEPHYR')) return 'Trimble';
  if (upper.startsWith('LEI') || upper.includes('LEICA') || upper.includes('AR10') || upper.includes('AR25')) return 'Leica';
  if (upper.startsWith('TPS') || upper.startsWith('TOP') || upper.includes('TOPCON')) return 'Topcon';
  if (upper.startsWith('SEP') || upper.includes('SEPTENTRIO') || upper.includes('POLANT')) return 'Septentrio';
  if (upper.startsWith('CHC') || upper.includes('CHCNAV') || upper.includes('CHCI')) return 'CHCNAV';
  if (upper.startsWith('STX') || upper.includes('STONEX')) return 'Stonex';
  if (upper.startsWith('HIT') || upper.includes('HITARGET') || upper.includes('V30') || upper.includes('V90')) return 'Hi-Target';
  if (upper.startsWith('SOU') || upper.includes('SOUTH') || upper.includes('GALAXY')) return 'South';
  if (upper.startsWith('JAV') || upper.includes('JAVAD')) return 'Javad';
  if (upper.startsWith('HEM') || upper.includes('HEMISPHERE')) return 'Hemisphere';
  if (upper.startsWith('NOV') || upper.includes('NOVATEL')) return 'NovAtel';
  if (upper.startsWith('EML') || upper.includes('EMLID') || upper.includes('REACH')) return 'Emlid';
  if (upper.startsWith('ASH') || upper.includes('ASHTECH')) return 'Ashtech';
  if (upper.startsWith('SOK') || upper.includes('SOKKIA')) return 'Sokkia';
  return 'Genel / Belirtilmemiş';
}

/**
 * Infer antenna category
 */
function inferCategory(model: string): 'CORS / Choke Ring' | 'Geodetic Base' | 'Rover / SmartAntenna' {
  const upper = model.toUpperCase();
  if (upper.includes('CHOKE') || upper.includes('RING') || upper.includes('DORNE') || upper.includes('CR.') || upper.includes('AR25')) {
    return 'CORS / Choke Ring';
  }
  if (upper.includes('ZEPHYR') || upper.includes('GEODETIC') || upper.includes('BASE') || upper.includes('AR10') || upper.includes('TRM59800')) {
    return 'Geodetic Base';
  }
  return 'Rover / SmartAntenna';
}

/**
 * Parses ANTEX format (v1.3 & v1.4) content (.atx or .txt) and extracts all calibrated antennas
 */
export function parseAntexContent(antexText: string): NoaaAntennaCalibration[] {
  if (!antexText) return [];

  const lines = antexText.split(/\r?\n/);
  const antennas: NoaaAntennaCalibration[] = [];

  let inAntenna = false;
  let rawModelStr = '';
  let serialNo = '';
  let currentFreq = '';
  let pcoL1 = { n: 0, e: 0, u: 0 };
  let pcoL2 = { n: 0, e: 0, u: 0 };
  let pcvG01: number[] = [];
  let pcvG02: number[] = [];
  let foundG01 = false;
  let foundG02 = false;
  let foundAltL1 = false;
  let foundAltL2 = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmedStart = line.trimStart();

    // Standard IGS ANTEX 1.4 NOAZI row starts at columns 1-8 with "NOAZI" and numeric values extending past column 60
    if (inAntenna && /^NOAZI\b/i.test(trimmedStart)) {
      const numericPart = trimmedStart.replace(/^NOAZI\b/i, '').trim();
      const parts = numericPart.split(/\s+/).map(Number).filter((n) => !isNaN(n));
      if (parts.length > 0) {
        if (currentFreq === 'G01' || currentFreq === 'G1' || currentFreq === 'L1' || (pcvG01.length === 0 && !currentFreq)) {
          pcvG01 = parts;
        } else if (currentFreq === 'G02' || currentFreq === 'G2' || currentFreq === 'L2') {
          pcvG02 = parts;
        } else if ((currentFreq === 'E01' || currentFreq === 'R01') && pcvG01.length === 0) {
          pcvG01 = parts;
        } else if ((currentFreq === 'E05' || currentFreq === 'R02') && pcvG02.length === 0) {
          pcvG02 = parts;
        }
      }
      continue;
    }

    if (line.length < 60) {
      if (line.includes('START OF ANTENNA')) {
        inAntenna = true;
        rawModelStr = '';
        serialNo = '';
        currentFreq = '';
        pcoL1 = { n: 0, e: 0, u: 0 };
        pcoL2 = { n: 0, e: 0, u: 0 };
        pcvG01 = [];
        pcvG02 = [];
        foundG01 = false;
        foundG02 = false;
        foundAltL1 = false;
        foundAltL2 = false;
      }
      continue;
    }

    const label = line.substring(60).trim();
    const data = line.substring(0, 60);

    if (label === 'START OF ANTENNA') {
      inAntenna = true;
      rawModelStr = '';
      serialNo = '';
      currentFreq = '';
      pcoL1 = { n: 0, e: 0, u: 0 };
      pcoL2 = { n: 0, e: 0, u: 0 };
      pcvG01 = [];
      pcvG02 = [];
      foundG01 = false;
      foundG02 = false;
      foundAltL1 = false;
      foundAltL2 = false;
      continue;
    }

    if (!inAntenna) continue;

    if (label === 'TYPE / SERIAL NO') {
      // Columns 1-20: 16 char antenna type + 4 char radome code
      // Columns 21-40: Serial number (blank for type-mean)
      rawModelStr = data.substring(0, 20);
      serialNo = data.substring(20, 40).trim();
    } else if (label === 'START OF FREQUENCY') {
      currentFreq = data.substring(0, 10).trim().toUpperCase();
    } else if (label === 'NORTH / EAST / UP') {
      const parts = data.trim().split(/\s+/).map(Number);
      if (parts.length >= 3 && !isNaN(parts[0]) && !isNaN(parts[1]) && !isNaN(parts[2])) {
        if (currentFreq === 'G01' || currentFreq === 'G1' || currentFreq === 'L1' || (!foundG01 && !foundAltL1 && !currentFreq)) {
          pcoL1 = { n: parts[0], e: parts[1], u: parts[2] };
          foundG01 = true;
        } else if (currentFreq === 'G02' || currentFreq === 'G2' || currentFreq === 'L2') {
          pcoL2 = { n: parts[0], e: parts[1], u: parts[2] };
          foundG02 = true;
        } else if ((currentFreq === 'E01' || currentFreq === 'R01') && !foundG01 && !foundAltL1) {
          pcoL1 = { n: parts[0], e: parts[1], u: parts[2] };
          foundAltL1 = true;
        } else if ((currentFreq === 'E05' || currentFreq === 'R02') && !foundG02 && !foundAltL2) {
          pcoL2 = { n: parts[0], e: parts[1], u: parts[2] };
          foundAltL2 = true;
        }
      }
    } else if (label === 'NOAZI') {
      const parts = data.trim().split(/\s+/).map(Number).filter((n) => !isNaN(n));
      if (parts.length > 0) {
        if (currentFreq === 'G01' || currentFreq === 'G1' || currentFreq === 'L1' || (pcvG01.length === 0 && !currentFreq)) {
          pcvG01 = parts;
        } else if (currentFreq === 'G02' || currentFreq === 'G2' || currentFreq === 'L2') {
          pcvG02 = parts;
        }
      }
    } else if (label === 'END OF FREQUENCY') {
      currentFreq = '';
    } else if (label === 'END OF ANTENNA') {
      inAntenna = false;
      const cleanModel = rawModelStr.trim();
      if (cleanModel) {
        // Parse radome (last 4 chars of the 20-char block or default NONE)
        let modelPart = cleanModel;
        let radomePart = 'NONE';

        if (rawModelStr.length >= 20) {
          modelPart = rawModelStr.substring(0, 16).trim();
          radomePart = rawModelStr.substring(16, 20).trim() || 'NONE';
        } else if (cleanModel.includes(' ')) {
          const tokens = cleanModel.split(/\s+/);
          if (tokens.length >= 2) {
            radomePart = tokens[tokens.length - 1];
            modelPart = tokens.slice(0, tokens.length - 1).join(' ');
          }
        }

        const standard20CharModel = modelPart.padEnd(16, ' ') + radomePart.padEnd(4, ' ');
        const mfg = inferManufacturer(modelPart);
        const category = inferCategory(modelPart);

        // Preserve full NOAZI zenith array (e.g., 19 values at 5° step or 7 values at 15° step)
        const pcvFinal = pcvG01.length >= 2 ? pcvG01 : [0.0, 0.5, 1.2, 2.2, 3.5, 5.0, 6.8];
        const pcvL2Final = pcvG02.length >= 2 ? pcvG02 : undefined;

        antennas.push({
          model: standard20CharModel,
          displayName: `${mfg} ${modelPart} [${radomePart}]${serialNo ? ` (S/N: ${serialNo})` : ''}`,
          manufacturer: mfg,
          radome: radomePart,
          category,
          radius: 0.080,
          verticalOffset: 0.0,
          pcoL1,
          pcoL2,
          pcvZenith: pcvFinal,
          ...(pcvL2Final ? { pcvL2Zenith: pcvL2Final } : {}),
        });
      }
    }
  }

  return antennas;
}

export interface AntennaMatchResult {
  calibration: NoaaAntennaCalibration;
  source: 'CUSTOM_ATX' | 'BUILTIN';
}

/**
 * Searches and automatically matches antenna information from a model string across:
 * 1. User-uploaded custom ATX catalog (localStorage)
 * 2. NOAA NGS ANTCAL / IGS20 built-in catalog
 */
export function findAntennaInCatalog(rawModelStr: string): AntennaMatchResult | null {
  if (!rawModelStr) return null;

  const clean = rawModelStr.trim().toUpperCase();
  if (clean.length === 0) return null;

  const customCatalog = getCustomAntennaCatalog();
  const hidden = new Set(getHiddenBuiltinAntennas());
  const builtInCatalog = NOAA_ANTCAL_CATALOG.filter(
    (b) => !hidden.has(b.model.trim().toUpperCase())
  );

  const searchInList = (list: NoaaAntennaCalibration[]): NoaaAntennaCalibration | null => {
    // 1. Exact 20-char or trimmed match
    for (const cal of list) {
      if (cal.model.trim().toUpperCase() === clean) return cal;
    }

    // 2. StartsWith match (e.g. "TRM59800.00" matches "TRM59800.00     NONE")
    for (const cal of list) {
      const mainModel = cal.model.substring(0, 16).trim().toUpperCase();
      if (clean.startsWith(mainModel) || mainModel.startsWith(clean)) {
        return cal;
      }
    }

    // 3. Substring match
    for (const cal of list) {
      const modelTrimmed = cal.model.replace(/\s+/g, ' ').toUpperCase();
      if (modelTrimmed.includes(clean) || clean.includes(cal.model.substring(0, 10).trim().toUpperCase())) {
        return cal;
      }
    }

    // 4. Normalized alphanumeric match (removes punctuation, spaces)
    const normClean = clean.replace(/[^A-Z0-9]/g, '');
    if (normClean.length >= 3) {
      for (const cal of list) {
        const normModel = cal.model.replace(/[^A-Z0-9]/g, '');
        const normDisplay = cal.displayName.replace(/[^A-Z0-9]/g, '');
        if (normModel.includes(normClean) || normClean.includes(normModel) || normDisplay.includes(normClean)) {
          return cal;
        }
      }
    }

    return null;
  };

  // Check custom catalog first (user overrides)
  const customMatch = searchInList(customCatalog);
  if (customMatch) {
    return { calibration: customMatch, source: 'CUSTOM_ATX' };
  }

  // Check built-in NOAA catalog
  const builtInMatch = searchInList(builtInCatalog);
  if (builtInMatch) {
    return { calibration: builtInMatch, source: 'BUILTIN' };
  }

  return null;
}

/**
 * Checks whether an antenna has valid calibration (PCO/PCV).
 * Returns true only if calibration is verified.
 */
export function isAntennaDataCalibrated(antenna: AntennaData | undefined | null): boolean {
  if (!antenna) return false;

  // Explicit flag
  if (antenna.isCalibrated === true) return true;
  if (antenna.isCalibrated === false) return false;

  // If not explicitly set, check if model exists in catalog and has non-zero PCO Up
  const match = findAntennaInCatalog(antenna.model || antenna.rawRinexModel || '');
  if (match) {
    // Valid calibration in catalog
    return true;
  }

  // Fallback: if PCO Up is strictly > 0 and model isn't default unknown
  if (antenna.pcoL1 && antenna.pcoL1.u > 0) {
    return true;
  }

  return false;
}

/**
 * Checks whether a station has a calibrated antenna
 */
export function isStationAntennaCalibrated(station: Station | undefined | null): boolean {
  if (!station) return false;
  return isAntennaDataCalibrated(station.antenna);
}

/**
 * Returns all stations that have missing / uncalibrated ANTEX parameters
 */
export function getUncalibratedStations(stations: Record<string, Station> | Station[]): Station[] {
  const list = Array.isArray(stations) ? stations : Object.values(stations);
  return list.filter((st) => !isStationAntennaCalibrated(st));
}

/**
 * Checks whether the antenna height measurement type (vertical vs slant) is explicitly verified
 * either via RINEX header COMMENT metadata or explicit user confirmation.
 */
export function isStationHeightTypeConfirmed(station: Station | undefined | null): boolean {
  if (!station || !station.antenna) return false;
  if (station.antenna.heightTypeConfirmed === true) return true;
  if (station.antenna.isUserEdited === true) return true;
  if (station.antenna.heightTypeSource === 'RINEX_COMMENT') return true;
  return false;
}

/**
 * Returns all stations whose antenna height measurement type is unconfirmed
 */
export function getUnconfirmedHeightTypeStations(stations: Record<string, Station> | Station[]): Station[] {
  const list = Array.isArray(stations) ? stations : Object.values(stations);
  return list.filter((st) => !isStationHeightTypeConfirmed(st));
}

function normalizeModel20ForAntex(rawModel: string): string {
  const trimmed = (rawModel || '').trim();
  if (!trimmed) return '';
  if (rawModel.length >= 20) {
    const m = rawModel.substring(0, 16).trim().toUpperCase();
    const r = rawModel.substring(16, 20).trim().toUpperCase() || 'NONE';
    return formatAntexModel20(m, r);
  }
  const tokens = trimmed.split(/\s+/);
  if (tokens.length >= 2) {
    const r = tokens[tokens.length - 1];
    const m = tokens.slice(0, tokens.length - 1).join(' ');
    return formatAntexModel20(m, r);
  }
  return formatAntexModel20(trimmed, 'NONE');
}

function antexHeaderLine(data: string, label: string): string {
  return (data.slice(0, 60).padEnd(60, ' ') + label).padEnd(80, ' ');
}

/**
 * Extracts raw START OF ANTENNA ... END OF ANTENNA blocks matching target 20-char models from raw ANTEX text
 */
export function extractMatchingAntexBlocks(
  antexText: string,
  targetModels: Set<string>
): Map<string, string> {
  const found = new Map<string, string>();
  if (!antexText || targetModels.size === 0) return found;

  const targetNormMap = new Map<string, string>();
  targetModels.forEach((m) => {
    targetNormMap.set(m.trim().toUpperCase(), m);
    targetNormMap.set(m.replace(/[^A-Z0-9]/gi, '').toUpperCase(), m);
  });

  const lines = antexText.split(/\r?\n/);
  let inAntenna = false;
  let currentBlock: string[] = [];
  let blockModel = '';

  for (const line of lines) {
    const label = line.length >= 60 ? line.substring(60).trim() : '';
    if (label === 'START OF ANTENNA' || line.includes('START OF ANTENNA')) {
      inAntenna = true;
      currentBlock = [line];
      blockModel = '';
      continue;
    }
    if (!inAntenna) continue;
    currentBlock.push(line);

    if (label === 'TYPE / SERIAL NO') {
      blockModel = normalizeModel20ForAntex(line.substring(0, 20));
    } else if (label === 'END OF ANTENNA') {
      inAntenna = false;
      if (blockModel) {
        const matchedTarget =
          targetNormMap.get(blockModel.trim().toUpperCase()) ||
          targetNormMap.get(blockModel.replace(/[^A-Z0-9]/gi, '').toUpperCase());
        if (matchedTarget && !found.has(matchedTarget)) {
          found.set(matchedTarget, currentBlock.join('\n'));
        }
      }
      currentBlock = [];
    }
  }

  return found;
}

/**
 * Generates a standard IGS ANTEX 1.4 (.atx) file containing calibrated antenna parameters
 * for every RINEX station present in the project. Preserves raw uploaded ANTEX blocks when provided.
 */
export function buildProjectAntexContent(
  stations: Record<string, Station> | Station[],
  rawUploadedAntexTexts: string[] = []
): { content: string; antennaCount: number; models: string[] } {
  const list = Array.isArray(stations) ? stations : Object.values(stations);

  interface ResolvedAntennaEntry {
    model20: string;
    pcoL1: { n: number; e: number; u: number };
    pcoL2: { n: number; e: number; u: number };
    pcvL1: number[];
    pcvL2: number[];
    sourceLabel: string;
  }

  const entries = new Map<string, ResolvedAntennaEntry>();

  for (const st of list) {
    const rawName = st.antenna?.model || st.antenna?.rawRinexModel || '';
    if (!rawName.trim()) continue;

    const match = findAntennaInCatalog(rawName);
    const calibrated = isStationAntennaCalibrated(st) || !!match;
    if (!calibrated) continue;

    const cal = match?.calibration;
    const model20 = normalizeModel20ForAntex(cal?.model || rawName);
    if (!model20 || entries.has(model20)) continue;

    const pcoL1 = st.antenna?.pcoL1 ?? cal?.pcoL1 ?? { n: 0, e: 0, u: 0 };
    const pcoL2 = st.antenna?.pcoL2 ?? cal?.pcoL2 ?? pcoL1;
    const pcvL1 =
      st.antenna?.pcvZenith && st.antenna.pcvZenith.length >= 2
        ? st.antenna.pcvZenith
        : cal?.pcvZenith && cal.pcvZenith.length >= 2
        ? cal.pcvZenith
        : [0, 0, 0, 0, 0, 0, 0];
    const pcvL2 =
      st.antenna?.pcvL2Zenith && st.antenna.pcvL2Zenith.length >= 2
        ? st.antenna.pcvL2Zenith
        : cal?.pcvL2Zenith && cal.pcvL2Zenith.length >= 2
        ? cal.pcvL2Zenith
        : pcvL1;

    entries.set(model20, {
      model20,
      pcoL1,
      pcoL2,
      pcvL1,
      pcvL2,
      sourceLabel: st.antenna?.calibrationSource || match?.source || 'BUILTIN',
    });
  }

  if (entries.size === 0) {
    return { content: '', antennaCount: 0, models: [] };
  }

  const targetModels = new Set(entries.keys());
  const rawBlocks = new Map<string, string>();
  for (const rawText of rawUploadedAntexTexts) {
    const extracted = extractMatchingAntexBlocks(rawText, targetModels);
    extracted.forEach((block, key) => {
      if (!rawBlocks.has(key)) rawBlocks.set(key, block);
    });
  }

  const lines: string[] = [
    antexHeaderLine('     1.4            M', 'ANTEX VERSION / SYST'),
    antexHeaderLine('A', 'PCV TYPE / REFANT'),
    antexHeaderLine('BSR Maps GNSS Project Antenna Calibration Backup', 'COMMENT'),
    antexHeaderLine('', 'END OF HEADER'),
  ];

  const today = new Date().toISOString().slice(0, 10);

  entries.forEach((entry, model20) => {
    const rawBlock = rawBlocks.get(model20);
    if (rawBlock) {
      lines.push(rawBlock);
      return;
    }

    const dzenL1 = entry.pcvL1.length > 1 ? 90 / (entry.pcvL1.length - 1) : 15;
    lines.push(antexHeaderLine('', 'START OF ANTENNA'));
    lines.push(antexHeaderLine(model20.padEnd(20, ' '), 'TYPE / SERIAL NO'));
    lines.push(
      antexHeaderLine(
        `${entry.sourceLabel.slice(0, 20).padEnd(20, ' ')}BSR MAPS GNSS       ${String(0).padStart(6, ' ')}    ${today}`,
        'METH / BY / # / DATE'
      )
    );
    lines.push(antexHeaderLine('     0.0', 'DAZI'));
    lines.push(
      antexHeaderLine(
        `     0.0  90.0${dzenL1.toFixed(1).padStart(6, ' ')}`,
        'ZEN1 / ZEN2 / DZEN'
      )
    );
    lines.push(antexHeaderLine('     2', '# OF FREQUENCIES'));

    // G01 (L1)
    lines.push(antexHeaderLine('   G01', 'START OF FREQUENCY'));
    lines.push(
      antexHeaderLine(
        `${entry.pcoL1.n.toFixed(2).padStart(10, ' ')}${entry.pcoL1.e.toFixed(2).padStart(10, ' ')}${entry.pcoL1.u.toFixed(2).padStart(10, ' ')}`,
        'NORTH / EAST / UP'
      )
    );
    lines.push('   NOAZI' + entry.pcvL1.map((v) => v.toFixed(2).padStart(8, ' ')).join(''));
    lines.push(antexHeaderLine('   G01', 'END OF FREQUENCY'));

    // G02 (L2)
    lines.push(antexHeaderLine('   G02', 'START OF FREQUENCY'));
    lines.push(
      antexHeaderLine(
        `${entry.pcoL2.n.toFixed(2).padStart(10, ' ')}${entry.pcoL2.e.toFixed(2).padStart(10, ' ')}${entry.pcoL2.u.toFixed(2).padStart(10, ' ')}`,
        'NORTH / EAST / UP'
      )
    );
    lines.push('   NOAZI' + entry.pcvL2.map((v) => v.toFixed(2).padStart(8, ' ')).join(''));
    lines.push(antexHeaderLine('   G02', 'END OF FREQUENCY'));

    lines.push(antexHeaderLine('', 'END OF ANTENNA'));
  });

  return {
    content: lines.join('\n') + '\n',
    antennaCount: entries.size,
    models: Array.from(entries.keys()),
  };
}

/**
 * Applies a GNSS antenna calibration model cleanly onto a Station,
 * updating ARP/APC offsets, PCV tables, and Ground/ARP/APC elevation levels.
 */
export function applyCalibrationToStation(
  station: Station,
  cal: NoaaAntennaCalibration,
  source?: 'CUSTOM_ATX' | 'BUILTIN'
): Station {
  const isSlant = station.antenna?.heightType === 'slant';
  const effectiveOffset = isSlant ? (cal.verticalOffset || 0) : 0;
  const corrected = calculateCorrectedAntennaHeight(
    station.antenna?.heightType || 'vertical',
    station.antenna?.measuredHeight || 0,
    cal.radius,
    effectiveOffset
  );
  const apcCalc = calculateAntennaPhaseCenterHeight(
    station.antenna?.heightType || 'vertical',
    station.antenna?.measuredHeight || 0,
    cal.radius,
    effectiveOffset,
    cal.pcoL1?.u ?? 0,
    cal.pcoL2?.u ?? 0,
    'L3'
  );
  const baseGroundH = station.groundH ?? station.h;
  const resolvedSource =
    source ||
    (getCustomAntennaCatalog().some(
      (c) => c.model.trim().toUpperCase() === cal.model.trim().toUpperCase()
    )
      ? 'CUSTOM_ATX'
      : 'BUILTIN');

  return {
    ...station,
    groundH: baseGroundH,
    arpH: Number((baseGroundH + apcCalc.hArp).toFixed(4)),
    apcH: Number((baseGroundH + apcCalc.hApcL3).toFixed(4)),
    antenna: {
      ...station.antenna,
      model: cal.model,
      radius: cal.radius,
      verticalOffset: effectiveOffset,
      correctedHeight: corrected,
      pcoL1: cal.pcoL1,
      pcoL2: cal.pcoL2,
      pcvZenith: cal.pcvZenith,
      ...(cal.pcvL2Zenith ? { pcvL2Zenith: cal.pcvL2Zenith } : {}),
      isCalibrated: true,
      calibrationSource: resolvedSource,
    },
  };
}

export interface BatchAtxImportResult {
  parsedAntennas: NoaaAntennaCalibration[];
  savedAtxNames: string[];
  catalogStats: { added: number; updated: number; total: number };
  updatedStations: Record<string, Station>;
  updatedStationNames: string[];
}

/**
 * Shared importer for `.atx` / `.atx.gz` / `.txt` ANTEX files:
 * decompresses gzip if needed, persists raw ATX to OPFS, saves models into the
 * custom antenna catalog, and recalibrates any matching or uncalibrated stations.
 */
export async function importAtxFilesToCatalogAndStations(
  files: FileList | File[],
  stations: Record<string, Station> = {},
  options?: { targetStationId?: string; recalibrateAllMatching?: boolean }
): Promise<BatchAtxImportResult> {
  const selectedFiles = Array.from(files);
  const parsedAntennas: NoaaAntennaCalibration[] = [];
  const savedAtxNames: string[] = [];

  for (const file of selectedFiles) {
    try {
      const isGz = file.name.toLowerCase().endsWith('.gz') || file.type.includes('gzip');
      let text = '';
      if (isGz) {
        const ds = new DecompressionStream('gzip');
        const stream = file.stream().pipeThrough(ds);
        text = await new Response(stream).text();
      } else {
        text = await file.text();
      }

      if (!text) continue;
      const parsed = parseAntexContent(text);
      if (parsed.length > 0) {
        const atxName = isGz ? file.name.replace(/\.gz$/i, '') : file.name;
        const atxFile = isGz
          ? new File([text], atxName, { type: 'text/plain', lastModified: file.lastModified })
          : file;
        await saveAtxFileToOpfs(atxFile).catch(() => {});
        savedAtxNames.push(atxName);
        parsedAntennas.push(...parsed);
      }
    } catch (err) {
      console.error('ATX dosya okuma hatası:', file.name, err);
    }
  }

  if (parsedAntennas.length === 0) {
    return {
      parsedAntennas: [],
      savedAtxNames: [],
      catalogStats: { added: 0, updated: 0, total: getCustomAntennaCatalog().length },
      updatedStations: {},
      updatedStationNames: [],
    };
  }

  const catalogStats = saveMultipleCustomAntennas(parsedAntennas);
  const updatedStations: Record<string, Station> = {};
  const updatedStationNames: string[] = [];
  const targetStationId = options?.targetStationId;

  if (targetStationId && stations[targetStationId]) {
    const st = stations[targetStationId];
    let calMatch: NoaaAntennaCalibration | undefined = parsedAntennas.find(
      (a) =>
        a.model.trim().toUpperCase() ===
        (st.antenna?.model || st.antenna?.rawRinexModel || '').trim().toUpperCase()
    );
    if (!calMatch && parsedAntennas.length === 1) {
      calMatch = parsedAntennas[0];
    }
    if (!calMatch) {
      const found = findAntennaInCatalog(st.antenna?.model || st.antenna?.rawRinexModel || '');
      if (found) calMatch = found.calibration;
    }

    if (calMatch) {
      const updated = applyCalibrationToStation(st, calMatch, 'CUSTOM_ATX');
      updatedStations[st.id] = updated;
      updatedStationNames.push(updated.name);
    }
  }

  for (const st of Object.values(stations)) {
    if (targetStationId && st.id === targetStationId) continue;
    if (!options?.recalibrateAllMatching && isStationAntennaCalibrated(st)) continue;

    const match = findAntennaInCatalog(st.antenna?.model || st.antenna?.rawRinexModel || st.name);
    if (match) {
      const updated = applyCalibrationToStation(st, match.calibration, match.source);
      updatedStations[st.id] = updated;
      updatedStationNames.push(updated.name);
    }
  }

  return {
    parsedAntennas,
    savedAtxNames,
    catalogStats,
    updatedStations,
    updatedStationNames,
  };
}


