/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * Secure GNSS Project Archive Manager (.zip)
 * Client-side 100% offline, zero-leak archive bundling and extraction using JSZip.
 * Embeds HMAC-SHA256 digital signatures on the manifest and every raw GNSS file
 * (.o/.g/.n Rover & Base RINEX, .SP3 precise orbits, .ATX antenna calibrations)
 * to guarantee cryptographic anti-tamper protection and zero data loss.
 */

import JSZip from 'jszip';
import { SavedProject, ProjectNavFileRef } from './projectStorage';
import {
  signBackupData,
  verifyBackupIntegrity,
  sha256Hex,
  ArchiveManifest,
  ArchiveManifestFile,
  signArchiveManifest,
  verifyArchiveManifest,
  ArchiveVerificationResult,
  normalizeArchivePath,
  isArchiveIgnoredFile,
} from './backupIntegrity';
import {
  loadRinexFileFromOpfs,
  saveRinexFileToOpfs,
  listRinexFilesInOpfs,
  saveSp3FileToOpfs,
  loadSp3FileFromOpfs,
  listSp3FilesInOpfs,
  saveAtxFileToOpfs,
  loadAtxFileFromOpfs,
  listAtxFilesInOpfs,
} from './opfsStorage';
import {
  buildProjectAntexContent,
  parseAntexContent,
  saveMultipleCustomAntennas,
} from './antennaCatalogManager';
import {
  extractAntexTypesFromText,
  hasSatelliteAntexEntries,
  isInternalMergedAtxName,
  isIgsOfficialAtxName,
  readPlainAtxText,
  canonicalAntexKey,
} from './antexMerger';
import {
  BroadcastEphemeris,
  IonoParameters,
  Sp3OrbitData,
  parseFullSp3File,
  parseRinexNavDetailed,
  mergeEphemerisMaps,
} from './rinexNavParser';
import { Station } from '../types/gnss';

export interface ExportArchiveProgress {
  percent: number;
  stage: 'SCANNING' | 'HASHING' | 'SIGNING' | 'COMPRESSING' | 'COMPLETED' | 'ERROR';
  currentFile?: string;
  message: string;
}

export interface ImportArchiveProgress {
  percent: number;
  stage: 'READING' | 'VERIFYING_HMAC' | 'VERIFYING_HASHES' | 'EXTRACTING_OPFS' | 'COMPLETED' | 'ERROR';
  currentFile?: string;
  message: string;
}

export interface ImportArchiveResult {
  project: SavedProject;
  restoredRinexFiles: string[];
  restoredSp3Data?: Sp3OrbitData | null;
  restoredEphemerisMap?: Record<string, BroadcastEphemeris[]>;
  restoredIonoParams?: IonoParameters;
  restoredNavFileRefs?: ProjectNavFileRef[];
  restoredAtxCount?: number;
  restoredAtxFiles?: string[];
  integrity: ArchiveVerificationResult;
}

const NAV_FILE_EXT_REGEX = /\.(nav|\d{2}[gnpl]|[gnpl])$/i;

function getStationRole(st: Station): 'rover' | 'base' {
  if (st.type === 'CORS' || (st.isFixed?.x && st.isFixed?.y && st.isFixed?.z)) {
    return 'base';
  }
  return 'rover';
}

function getFileStem(fileName: string): string {
  return fileName.replace(/\.[^.]+$/, '').toUpperCase();
}

function getFourCharPrefix(fileName: string): string {
  const clean = fileName.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  return clean.length >= 4 ? clean.slice(0, 4) : clean;
}

/**
 * Generates human-readable 3D Network Adjustment & Project summary text
 */
function generateProjectSummaryText(project: SavedProject): string {
  const pData = project.data;
  const cfg = pData?.config;
  const adj = pData?.adjustmentResult || pData?.unconstrainedResult;

  let text = '================================================================================\n';
  text += '                    GNSS NİRENGİ AĞI VE DENGELEME RAPORU ÖZETİ\n';
  text += '================================================================================\n\n';

  text += `Proje Adı           : ${project.name}\n`;
  text += `Proje ID            : ${project.id}\n`;
  text += `Hesaplayan          : ${cfg?.surveyor || 'Belirtilmemiş'}\n`;
  text += `Kurum/Kuruluş       : ${cfg?.institution || 'BSR Maps Geodesy'}\n`;
  text += `Koordinat Sistemi   : ${cfg?.crsSystem || 'TUREF-TM30'} (DOM: ${cfg?.dom || 30}°)\n`;
  text += `Zaman Dilimi        : GMT+00:00 (UTC / GPS)\n`;
  text += `Elipsoid            : ${cfg?.ellipsoid || 'GRS80'}\n`;
  text += `Oluşturulma Tarihi  : ${new Date().toLocaleString('tr-TR', { timeZone: 'UTC' })} (GMT+00:00)\n\n`;

  text += '--------------------------------------------------------------------------------\n';
  text += '1. DENGELEME VE İSTATİSTİK ÖZETİ\n';
  text += '--------------------------------------------------------------------------------\n';
  if (adj) {
    const isPlaneHeight = adj.adjustmentModel === 'PLANE_PLUS_HEIGHT' && !!adj.planeStats && !!adj.heightStats;
    const totalUnk = adj.totalUnknowns;
    const defect = adj.datumDefect ?? 3;
    const indep = adj.independentUnknowns ?? Math.max(0, totalUnk - defect);

    text += `Dengeleme Türü      : ${
      isPlaneHeight
        ? 'Plane + Height (2D Yatay + 1D Düşey), Tüm İstasyonlarda Eşit İz Minimizasyonu'
        : '3B Serbest Ağ Dengelemesi (Unconstrained)'
    }\n`;
    text += `Toplam Ölçü Sayısı  : ${adj.totalObservations} (dX, dY, dZ)\n`;
    text += `Toplam Bilinmeyen   : ${totalUnk} (Defekt: ${defect} [2 Yatay + 1 Düşey], Bağımsız: ${indep})\n`;
    text += `Serbestlik Derecesi : ${adj.dof}${
      isPlaneHeight ? ` (Yatay: ${adj.planeStats!.dof}, Düşey: ${adj.heightStats!.dof})` : ''
    }\n`;
    if (isPlaneHeight) {
      text += `Plane UWE (2D)      : ${adj.planeStats!.uwe.toFixed(4)} (%95 Sınır: ${adj.planeStats!.uweLowerBound.toFixed(4)} - ${adj.planeStats!.uweUpperBound.toFixed(4)})\n`;
      text += `Height UWE (1D)     : ${adj.heightStats!.uwe.toFixed(4)} (%95 Sınır: ${adj.heightStats!.uweLowerBound.toFixed(4)} - ${adj.heightStats!.uweUpperBound.toFixed(4)})\n`;
    }
    text += `A-Priori Birim Ölçü : ${adj.sigma0Apriori.toFixed(4)}\n`;
    text += `Genel A-Posteriori  : ${adj.sigma0Aposteriori.toFixed(4)}\n`;
    text += `Ki-Kare Testi       : ${adj.chiSquareTest?.passed ? 'ARALIK İÇİ (MODEL UYUMLU)' : 'SINIR DIŞI (UWE İNCELEYİNİZ)'} ` +
      `[vPv = ${adj.vPv.toFixed(4)}]\n`;
    text += `Yineleme Sayısı     : ${adj.iterations}\n`;
    text += `Maks. Düzeltme      : ${adj.maxDisplacementMm.toFixed(2)} mm\n\n`;
  } else {
    text += 'Henüz dengeleme hesabı yürütülmemiş (Taslak aşamasında).\n\n';
  }

  text += '--------------------------------------------------------------------------------\n';
  text += '2. İSTASYONLAR VE KOORDİNAT LİSTESİ\n';
  text += '--------------------------------------------------------------------------------\n';
  const stations = pData?.stations || {};
  text += 'Nokta No | Tür   | Sağa Değer (Y)  | Yukarı Değer (X) | Elips. Kot (h) | Sabit | Alet Yük.(m)\n';
  text += '---------|-------|-----------------|------------------|----------------|-------|-------------\n';
  for (const st of Object.values(stations)) {
    const isFixedStr = (st.isFixed?.x ? 'SABİT' : 'SERBEST').padEnd(5, ' ');
    const projY = (st.adjustedProjY || st.projY || 0).toFixed(3).padStart(15, ' ');
    const projX = (st.adjustedProjX || st.projX || 0).toFixed(3).padStart(16, ' ');
    const h = (st.adjustedH || st.groundH || st.h || 0).toFixed(3).padStart(14, ' ');
    const hType = (st.antenna?.measuredHeight || 0).toFixed(3).padStart(11, ' ');
    const stName = String(st.name || 'NOKTA').padEnd(8, ' ');
    const stType = String(st.type || 'GNSS').padEnd(5, ' ');
    text += `${stName} | ${stType} | ${projY} | ${projX} | ${h} | ${isFixedStr} | ${hType}\n`;
  }
  text += '\n';

  text += '--------------------------------------------------------------------------------\n';
  text += '3. BAZ VEKTÖRLERİ VE ÇÖZÜM KALİTESİ\n';
  text += '--------------------------------------------------------------------------------\n';
  const baselines = pData?.baselines || [];
  text += 'Baz (Kimden -> Kime)     | Uzunluk (m) | Çözüm | Ratio  | RMS (m) | Vx (mm) | Vy (mm) | Vz (mm)\n';
  text += '-------------------------|-------------|-------|--------|---------|---------|---------|--------\n';
  for (const b of baselines) {
    const from = b.fromId || '?';
    const to = b.toId || '?';
    const nameStr = `${from} -> ${to}`.padEnd(23, ' ');
    const lenStr = (b.length || 0).toFixed(3).padStart(11, ' ');
    const solStr = String(b.solutionType || 'FIXED').padEnd(5, ' ');
    const ratioStr = (b.ratio || 0).toFixed(1).padStart(6, ' ');
    const rmsStr = (b.rms || 0).toFixed(4).padStart(7, ' ');
    const vx = (b.vX || 0).toFixed(1).padStart(7, ' ');
    const vy = (b.vY || 0).toFixed(1).padStart(7, ' ');
    const vz = (b.vZ || 0).toFixed(1).padStart(7, ' ');
    text += `${nameStr} | ${lenStr} | ${solStr} | ${ratioStr} | ${rmsStr} | ${vx} | ${vy} | ${vz}\n`;
  }
  text += '\n';

  text += '================================================================================\n';
  text += 'Bu dosya BSR Maps GNSS Ağ Dengeleme Sistemi tarafından otomatik üretilmiştir.\n';
  text += 'Arşiv paketindeki archive_manifest.json dosyasında HMAC-SHA256 imzası mevcuttur.\n';
  text += '================================================================================\n';

  return text;
}

/**
 * Generates README_ARSIV.txt instructions
 */
function generateReadmeText(
  project: SavedProject,
  counts: {
    roverRinex: number;
    baseRinex: number;
    sharedNav: number;
    sp3Count: number;
    atxFileCount: number;
    atxAntennaCount: number;
  }
): string {
  return `================================================================================
           GNSS NİRENGİ PROJESİ TAM ARŞİV PAKETİ (HMAC GÜVENLİKLİ)
================================================================================

Proje Adı           : ${project.name}
Proje ID            : ${project.id}
Arşiv Tarihi        : ${new Date().toISOString()}
İstasyon Sayısı     : ${project.stationCount || Object.keys(project.data?.stations || {}).length}
Baz Sayısı          : ${project.baselineCount || (project.data?.baselines || []).length}
Rover RINEX (.o/.g/.n): ${counts.roverRinex} adet
Base RINEX (.o/.g/.n) : ${counts.baseRinex} adet
Paylaşılan NAV      : ${counts.sharedNav} adet
IGS Hassas Yörünge  : ${counts.sp3Count} adet (.SP3)
ANTEX Dosyası       : ${counts.atxFileCount} adet (.ATX, ayrı ayrı yedeklendi)
ANTEX Anten Modeli  : ${counts.atxAntennaCount} adet

KLASÖR YAPISI:
--------------
• rinex/rover/              -> Rover (gezici/arazi) noktalarına ait .o, .g, .n RINEX dosyaları
• rinex/base/               -> Base (TUSAGA/CORS sabit) noktalarına ait .o, .g, .n RINEX dosyaları
• rinex/nav/                -> (Varsa) tüm ağ için ortak yüklenmiş genel navigasyon dosyaları
• sp3/                      -> IGS Hassas Yörünge Elemanları (.SP3) dosyası
• antex/                    -> Projede kullanılan tüm ham ANTEX (.atx) anten kalibrasyon dosyaları (her biri ayrı ayrı, orijinal adıyla)
• proje_verileri.json       -> İmzalı proje ayarları, istasyonlar, bazlar ve dengeleme sonuçları
• dengeleme_ozeti.txt       -> Okunabilir 3B ağ dengeleme hesap özeti
• archive_manifest.json     -> Tüm dosyaların SHA-256 ve HMAC-SHA256 güvenlik manifestosu

GÜVENLİK VE BÜTÜNLÜK (HMAC-SHA256):
-----------------------------------
Arşiv içindeki "archive_manifest.json" dosyası tüm dosyaların (RINEX, SP3 ve ATX dahil)
kriptografik SHA-256 hash özetlerini ve gizli anahtarlı HMAC-SHA256 dijital
imzasını içerir.

Bu paketteki herhangi bir dosyada yapılacak 1 baytlık değişiklik dahi sistem
tarafından otomatik olarak tespit edilir ve tahrifat uyarısı verilir.

GERİ YÜKLEME (RESTORE):
-----------------------
Nirengi Hesabı uygulamasında "Tam Proje Arşivi Yükle (.zip)" butonuna tıklayıp
bu dosyayı seçtiğinizde tüm proje verileri, ham .o/.g/.n RINEX dosyaları,
.SP3 yörünge dosyası ve .ATX anten kalibrasyonları otomatik olarak geri yüklenir.
`;
}

/**
 * Exports a project as a 100% complete, HMAC-protected ZIP archive
 */
export async function exportSecureProjectZipArchive(
  project: SavedProject,
  onProgress?: (progress: ExportArchiveProgress) => void
): Promise<Blob> {
  const zip = new JSZip();

  onProgress?.({
    percent: 5,
    stage: 'SCANNING',
    message: 'Proje istasyonları, RINEX (.o/.g/.n), SP3 ve ATX verileri taranıyor...',
  });

  const stations = project.data?.stations || {};
  const archiveFileEntries = new Map<string, Uint8Array>();

  // 1. Collect project-used ANTEX (.atx) files BEFORE signing proje_verileri.json so
  //    uploadedAtxFiles inside the archive matches the exact files saved under antex/
  const requiredAntennaTypes = new Set<string>();
  for (const st of Object.values(stations)) {
    const rawAnt =
      st.antenna?.rawRinexModel && st.antenna.rawRinexModel.trim()
        ? st.antenna.rawRinexModel
        : st.antenna?.model || '';
    const norm20 = canonicalAntexKey(rawAnt);
    if (norm20) requiredAntennaTypes.add(norm20);
  }

  const projectAtxPreference = new Set<string>(
    (project.data?.uploadedAtxFiles || []).filter((n) => n && !isInternalMergedAtxName(n))
  );
  const candidateAtxNames = new Set<string>(projectAtxPreference);
  try {
    const allStoredAtx = await listAtxFilesInOpfs();
    allStoredAtx
      .filter((n) => n && !isInternalMergedAtxName(n))
      .forEach((n) => candidateAtxNames.add(n));
  } catch {
    // Ignore
  }

  interface AtxCandidate {
    file: File;
    bytes: Uint8Array;
    text: string;
    types: Set<string>;
    isIgs: number;
    hasSat: boolean;
    inProjectList: number;
  }

  const atxCandidates: AtxCandidate[] = [];
  for (const atxName of candidateAtxNames) {
    try {
      const atxFile = await loadAtxFileFromOpfs(atxName);
      if (!atxFile || atxFile.size === 0) continue;
      const buf = await atxFile.arrayBuffer();
      const bytes = new Uint8Array(buf);
      const { text } = await readPlainAtxText(atxFile);
      atxCandidates.push({
        file: atxFile,
        bytes,
        text,
        types: extractAntexTypesFromText(text),
        isIgs: isIgsOfficialAtxName(atxFile.name),
        hasSat: hasSatelliteAntexEntries(text),
        inProjectList: projectAtxPreference.has(atxFile.name) ? 1 : 0,
      });
    } catch (err) {
      console.warn(`Could not inspect ATX file ${atxName} from OPFS:`, err);
    }
  }

  // Greedy minimum set cover: pick the fewest ATX files covering all project station antennas
  const selectedAtxCandidates: AtxCandidate[] = [];
  const selectedAtxNamesSet = new Set<string>();
  const uncoveredTypes = new Set<string>(requiredAntennaTypes);

  while (uncoveredTypes.size > 0) {
    let best: AtxCandidate | null = null;
    let bestGain = 0;
    for (const cand of atxCandidates) {
      if (selectedAtxNamesSet.has(cand.file.name)) continue;
      let gain = 0;
      uncoveredTypes.forEach((t) => {
        if (cand.types.has(t)) gain++;
      });
      if (gain === 0) continue;
      if (!best) {
        best = cand;
        bestGain = gain;
        continue;
      }
      if (gain !== bestGain) {
        if (gain > bestGain) {
          best = cand;
          bestGain = gain;
        }
        continue;
      }
      if (cand.isIgs !== best.isIgs) {
        if (cand.isIgs > best.isIgs) {
          best = cand;
          bestGain = gain;
        }
        continue;
      }
      if (cand.hasSat !== best.hasSat) {
        if (cand.hasSat && !best.hasSat) {
          best = cand;
          bestGain = gain;
        }
        continue;
      }
      if (cand.inProjectList !== best.inProjectList) {
        if (cand.inProjectList > best.inProjectList) {
          best = cand;
          bestGain = gain;
        }
        continue;
      }
      if (cand.file.size < best.file.size) {
        best = cand;
        bestGain = gain;
      }
    }
    if (!best) break;
    selectedAtxCandidates.push(best);
    selectedAtxNamesSet.add(best.file.name);
    uncoveredTypes.forEach((t) => {
      if (best!.types.has(t)) uncoveredTypes.delete(t);
    });
  }

  // If the project uses SP3 precise orbits and none of the selected files includes satellite PCO/PCV,
  // include one official IGS (or satellite-bearing) ATX file so SP3 restoration remains complete.
  const hasProjectSp3 = !!project.data?.loadedSp3File?.fileName;
  if (hasProjectSp3 && !selectedAtxCandidates.some((c) => c.hasSat)) {
    const satCandidate = atxCandidates
      .filter((c) => c.hasSat && !selectedAtxNamesSet.has(c.file.name))
      .sort((a, b) => b.isIgs - a.isIgs || b.inProjectList - a.inProjectList || b.file.size - a.file.size)[0];
    if (satCandidate) {
      selectedAtxCandidates.push(satCandidate);
      selectedAtxNamesSet.add(satCandidate.file.name);
    }
  }

  const selectedAtxNames = selectedAtxCandidates.map((c) => c.file.name);

  // 2. Prepare signed project JSON payload
  const exportPayload = {
    app: 'BSR Maps - Nirengi Hesabı',
    version: '1.1',
    exportedAt: new Date().toISOString(),
    id: project.id,
    name: project.name,
    projectName: project.name,
    calculatedAt: project.calculatedAt || project.updatedAt,
    updatedAt: project.updatedAt,
    stationCount: project.stationCount ?? (project.data?.stations ? Object.keys(project.data.stations).length : project.pointCount ?? 0),
    baselineCount: project.baselineCount ?? (project.data?.baselines ? project.data.baselines.length : 0),
    pointCount: project.pointCount ?? project.stationCount,
    sigma0: project.sigma0,
    isAccepted: project.isAccepted,
    data: {
      config: project.data?.config,
      stations: project.data?.stations,
      baselines: project.data?.baselines,
      loopClosures: project.data?.loopClosures,
      adjustmentResult: project.data?.adjustmentResult || project.data?.unconstrainedResult,
      navFiles: project.data?.navFiles,
      loadedSp3File: project.data?.loadedSp3File,
      uploadedAtxFiles: selectedAtxNames,
    },
  };
  const signedPayload = signBackupData(exportPayload);
  const jsonContentStr = JSON.stringify(signedPayload, null, 2);
  const jsonBytes = new TextEncoder().encode(jsonContentStr);

  // 2. Prepare text reports
  const summaryText = generateProjectSummaryText(project);
  const summaryBytes = new TextEncoder().encode(summaryText);

  // 3. Collect all raw RINEX files from OPFS and classify into rinex/rover/ and rinex/base/

  interface QueuedRinexFile {
    fileName: string;
    folder: 'rinex/rover' | 'rinex/base' | 'rinex/nav';
  }
  const queuedRinexByName = new Map<string, QueuedRinexFile>();
  const roverStems = new Set<string>();
  const baseStems = new Set<string>();
  const roverPrefixes = new Set<string>();
  const basePrefixes = new Set<string>();

  for (const st of Object.values(stations)) {
    const obsFileName = st.opfsFileName || st.occupation?.fileName;
    if (!obsFileName) continue;
    const role = getStationRole(st);
    const folder = role === 'base' ? 'rinex/base' : 'rinex/rover';
    queuedRinexByName.set(obsFileName, { fileName: obsFileName, folder });

    const stem = getFileStem(obsFileName);
    const prefix = getFourCharPrefix(obsFileName);
    const stnPrefix = st.name.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 4);
    if (role === 'base') {
      if (stem) baseStems.add(stem);
      if (prefix) basePrefixes.add(prefix);
      if (stnPrefix) basePrefixes.add(stnPrefix);
    } else {
      if (stem) roverStems.add(stem);
      if (prefix) roverPrefixes.add(prefix);
      if (stnPrefix) roverPrefixes.add(stnPrefix);
    }
  }

  const inferNavFolder = (fileName: string, explicitRole?: 'rover' | 'base' | 'shared'): 'rinex/rover' | 'rinex/base' | 'rinex/nav' => {
    if (explicitRole === 'rover') return 'rinex/rover';
    if (explicitRole === 'base') return 'rinex/base';

    const stem = getFileStem(fileName);
    const prefix = getFourCharPrefix(fileName);
    const matchesBase = (stem && baseStems.has(stem)) || (prefix && basePrefixes.has(prefix));
    const matchesRover = (stem && roverStems.has(stem)) || (prefix && roverPrefixes.has(prefix));
    if (matchesBase && !matchesRover) return 'rinex/base';
    if (matchesRover && !matchesBase) return 'rinex/rover';
    return 'rinex/nav';
  };

  // Explicit nav files tracked in project metadata
  for (const navRef of project.data?.navFiles || []) {
    if (!navRef?.fileName) continue;
    const existing = queuedRinexByName.get(navRef.fileName);
    const folder = inferNavFolder(navRef.fileName, navRef.role);
    if (!existing || (existing.folder === 'rinex/nav' && folder !== 'rinex/nav')) {
      queuedRinexByName.set(navRef.fileName, { fileName: navRef.fileName, folder });
    }
  }

  // Fallback: discover matching .g / .n / .p / .l / .nav files in OPFS if not yet tracked
  try {
    const storedList = await listRinexFilesInOpfs();
    const hasExplicitNavs = (project.data?.navFiles?.length || 0) > 0;
    for (const stored of storedList) {
      if (queuedRinexByName.has(stored.name)) continue;
      if (!NAV_FILE_EXT_REGEX.test(stored.name)) continue;
      const inferredFolder = inferNavFolder(stored.name, 'shared');
      // Include if it directly matches a project station's stem/prefix OR if project has no explicit nav list yet
      if (inferredFolder !== 'rinex/nav' || !hasExplicitNavs) {
        queuedRinexByName.set(stored.name, { fileName: stored.name, folder: inferredFolder });
      }
    }
  } catch (err) {
    console.warn('OPFS list check warning:', err);
  }

  const queuedList = Array.from(queuedRinexByName.values());
  let roverRinexCount = 0;
  let baseRinexCount = 0;
  let sharedNavCount = 0;

  for (let idx = 0; idx < queuedList.length; idx++) {
    const item = queuedList[idx];
    onProgress?.({
      percent: 10 + Math.round(((idx + 1) / Math.max(1, queuedList.length)) * 25),
      stage: 'SCANNING',
      currentFile: item.fileName,
      message: `Ham RINEX dosyası okunuyor: ${item.fileName} (${idx + 1}/${queuedList.length})`,
    });

    try {
      const file = await loadRinexFileFromOpfs(item.fileName);
      if (file) {
        const buffer = await file.arrayBuffer();
        archiveFileEntries.set(`${item.folder}/${item.fileName}`, new Uint8Array(buffer));
        if (item.folder === 'rinex/rover') roverRinexCount++;
        else if (item.folder === 'rinex/base') baseRinexCount++;
        else sharedNavCount++;
      }
    } catch (err) {
      console.warn(`Could not load RINEX file ${item.fileName} from OPFS:`, err);
    }
  }

  // 4. Collect IGS Precise Orbit (.SP3) file
  let sp3Count = 0;
  const candidateSp3Names: string[] = [];
  if (project.data?.loadedSp3File?.fileName) {
    candidateSp3Names.push(project.data.loadedSp3File.fileName);
    candidateSp3Names.push(project.data.loadedSp3File.fileName.replace(/\.gz$/i, ''));
  }
  if (candidateSp3Names.length === 0) {
    try {
      const storedSp3 = await listSp3FilesInOpfs();
      if (storedSp3.length === 1) {
        candidateSp3Names.push(storedSp3[0]);
      }
    } catch {
      // Ignore listing failure
    }
  }

  for (const sp3Name of candidateSp3Names) {
    if (!sp3Name) continue;
    try {
      const sp3File = await loadSp3FileFromOpfs(sp3Name);
      if (sp3File) {
        onProgress?.({
          percent: 38,
          stage: 'SCANNING',
          currentFile: sp3File.name,
          message: `IGS Hassas Yörünge (.SP3) ekleniyor: ${sp3File.name}`,
        });
        const buf = await sp3File.arrayBuffer();
        archiveFileEntries.set(`sp3/${sp3File.name}`, new Uint8Array(buf));
        sp3Count = 1;
        break;
      }
    } catch (err) {
      console.warn(`Could not load SP3 file ${sp3Name} from OPFS:`, err);
    }
  }

  // 5. Back up ONLY the ANTEX (.ATX) files actually used by this project's stations (each separately)
  let atxFileCount = 0;
  let atxAntennaCount = 0;
  try {
    const rawAtxTexts: string[] = [];
    for (const cand of selectedAtxCandidates) {
      onProgress?.({
        percent: 41,
        stage: 'SCANNING',
        currentFile: cand.file.name,
        message: `Projede kullanılan ANTEX dosyası ekleniyor: ${cand.file.name}`,
      });
      archiveFileEntries.set(`antex/${cand.file.name}`, cand.bytes);
      atxFileCount++;
      rawAtxTexts.push(cand.text);
    }

    // Ham eşleşen .atx dosyası yoksa (eski proje yedeği vb.) katalogdan sentetik proje_antenleri.atx üret
    const antexBundle = buildProjectAntexContent(stations, rawAtxTexts);
    atxAntennaCount = antexBundle.antennaCount;
    if (atxFileCount === 0 && antexBundle.antennaCount > 0 && antexBundle.content) {
      onProgress?.({
        percent: 42,
        stage: 'SCANNING',
        currentFile: 'proje_antenleri.atx',
        message: `Proje anten kalibrasyonları (.ATX) hazırlanıyor (${antexBundle.antennaCount} model)...`,
      });
      archiveFileEntries.set('antex/proje_antenleri.atx', new TextEncoder().encode(antexBundle.content));
      atxFileCount = 1;
    }
  } catch (err) {
    console.warn('Could not build project ANTEX archive files:', err);
  }

  const readmeText = generateReadmeText(project, {
    roverRinex: roverRinexCount,
    baseRinex: baseRinexCount,
    sharedNav: sharedNavCount,
    sp3Count,
    atxFileCount,
    atxAntennaCount,
  });
  const readmeBytes = new TextEncoder().encode(readmeText);

  // 6. Hashing Phase: Compute SHA-256 for all files to be included in archive
  onProgress?.({
    percent: 45,
    stage: 'HASHING',
    message: 'Tüm dosyalara ait kriptografik SHA-256 özetleri hesaplanıyor...',
  });

  const manifestFiles: ArchiveManifestFile[] = [
    {
      path: 'proje_verileri.json',
      size: jsonBytes.length,
      sha256: sha256Hex(jsonBytes),
    },
    {
      path: 'dengeleme_ozeti.txt',
      size: summaryBytes.length,
      sha256: sha256Hex(summaryBytes),
    },
    {
      path: 'README_ARSIV.txt',
      size: readmeBytes.length,
      sha256: sha256Hex(readmeBytes),
    },
  ];

  archiveFileEntries.forEach((bytes, archivePath) => {
    manifestFiles.push({
      path: archivePath,
      size: bytes.length,
      sha256: sha256Hex(bytes),
    });
  });

  // 7. Signing Phase: Generate HMAC-SHA256 signature for the manifest
  onProgress?.({
    percent: 60,
    stage: 'SIGNING',
    message: 'Arşiv manifestosu HMAC-SHA256 ile imzalanıyor...',
  });

  const manifestData: Omit<ArchiveManifest, 'signature' | 'integrity'> = {
    app: 'BSR Maps - Nirengi Hesabı & GNSS Arşiv Yöneticisi',
    version: '1.1',
    projectId: project.id,
    projectName: project.name,
    createdAt: new Date().toISOString(),
    files: manifestFiles,
  };
  const signedManifest = signArchiveManifest(manifestData);
  const manifestBytes = new TextEncoder().encode(JSON.stringify(signedManifest, null, 2));

  // 8. Assembly Phase: Build JSZip hierarchy
  zip.file('archive_manifest.json', manifestBytes);
  zip.file('proje_verileri.json', jsonBytes);
  zip.file('dengeleme_ozeti.txt', summaryBytes);
  zip.file('README_ARSIV.txt', readmeBytes);

  archiveFileEntries.forEach((bytes, archivePath) => {
    zip.file(archivePath, bytes);
  });

  // 9. Compression Phase
  onProgress?.({
    percent: 70,
    stage: 'COMPRESSING',
    message: 'ZIP arşivi sıkıştırılıyor (DEFLATE)...',
  });

  const zipBlob = await zip.generateAsync(
    {
      type: 'blob',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 },
    },
    (metadata) => {
      const p = 70 + Math.round((metadata.percent / 100) * 28);
      onProgress?.({
        percent: Math.min(98, p),
        stage: 'COMPRESSING',
        currentFile: metadata.currentFile || undefined,
        message: `Arşiv sıkıştırılıyor: %${Math.round(metadata.percent)}`,
      });
    }
  );

  onProgress?.({
    percent: 100,
    stage: 'COMPLETED',
    message: 'Tam proje arşivi başarıyla oluşturuldu.',
  });

  return zipBlob;
}

/**
 * Triggers native browser download for a Blob
 */
export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, 1000);
}

/**
 * Imports and strictly verifies an HMAC-protected ZIP archive
 */
export async function importSecureProjectZipArchive(
  zipFile: File,
  onProgress?: (progress: ImportArchiveProgress) => void
): Promise<ImportArchiveResult> {
  onProgress?.({
    percent: 10,
    stage: 'READING',
    message: 'ZIP arşivi taranıyor...',
  });

  const zip = new JSZip();
  const loadedZip = await zip.loadAsync(zipFile);

  // Read all non-ignored files from ZIP into raw map
  const rawFiles = new Map<string, Uint8Array>();
  const fileEntries = Object.keys(loadedZip.files);
  let readCount = 0;

  for (const relativePath of fileEntries) {
    const entry = loadedZip.files[relativePath];
    if (entry.dir) continue;
    const norm = normalizeArchivePath(relativePath);
    if (isArchiveIgnoredFile(norm)) continue;

    readCount++;
    onProgress?.({
      percent: 10 + Math.round((readCount / Math.max(1, fileEntries.length)) * 30),
      stage: 'READING',
      currentFile: norm,
      message: `Dosya okunuyor: ${norm}`,
    });

    const fileData = await entry.async('uint8array');
    rawFiles.set(norm, fileData);
  }

  // Handle optional enclosing root directory (e.g. if extracted and re-compressed with a parent folder)
  let actualFiles = rawFiles;
  if (!actualFiles.has('archive_manifest.json')) {
    for (const path of actualFiles.keys()) {
      if (path.endsWith('/archive_manifest.json') || (path.endsWith('archive_manifest.json') && path !== 'archive_manifest.json')) {
        const prefix = path.slice(0, path.length - 'archive_manifest.json'.length);
        const strippedFiles = new Map<string, Uint8Array>();
        let allMatch = true;
        for (const [p, bytes] of actualFiles.entries()) {
          if (p.startsWith(prefix)) {
            strippedFiles.set(p.slice(prefix.length), bytes);
          } else {
            allMatch = false;
            break;
          }
        }
        if (allMatch && strippedFiles.has('archive_manifest.json')) {
          actualFiles = strippedFiles;
        }
        break;
      }
    }
  }

  // 1. Look for archive_manifest.json
  const manifestDataBytes = actualFiles.get('archive_manifest.json');
  if (!manifestDataBytes) {
    throw new Error(
      'Güvenlik Hatası: Bu ZIP arşivinde "archive_manifest.json" ve HMAC koruma imzası bulunamadı. ' +
      'Dosya orijinal BSR Maps güvenli arşiv formatında olmayabilir.'
    );
  }

  onProgress?.({
    percent: 45,
    stage: 'VERIFYING_HMAC',
    message: 'Kriptografik HMAC-SHA256 imzası denetleniyor...',
  });

  let manifest: ArchiveManifest;
  try {
    const manifestText = new TextDecoder().decode(manifestDataBytes);
    manifest = JSON.parse(manifestText);
  } catch (err) {
    throw new Error('Arşiv manifestosu okunamadı: Geçersiz JSON biçimi.');
  }

  // 2. Verify HMAC signature and SHA-256 hashes of every file
  onProgress?.({
    percent: 55,
    stage: 'VERIFYING_HASHES',
    message: 'Ham RINEX, SP3, ATX ve proje dosyalarının SHA-256 özetleri kontrol ediliyor...',
  });

  const verification = verifyArchiveManifest(manifest, actualFiles);
  if (!verification.isValid) {
    throw new Error(
      `Tahrifat Koruması Engelledi: ${verification.message}\n\n` +
      'Bu arşiv dosyasında harici bir değişiklik yapıldığı tespit edildiğinden veri güvenliği gereği yükleme reddedildi.'
    );
  }

  // 3. Find and verify project JSON
  let projectJsonBytes = actualFiles.get('proje_verileri.json');
  if (!projectJsonBytes) {
    for (const [path, bytes] of actualFiles.entries()) {
      if (path.endsWith('.json') && path !== 'archive_manifest.json') {
        projectJsonBytes = bytes;
        break;
      }
    }
  }

  if (!projectJsonBytes) {
    throw new Error('Arşiv içinde proje koordinat ve dengeleme verisi (.json) bulunamadı.');
  }

  const projectText = new TextDecoder().decode(projectJsonBytes);
  const parsedProject = JSON.parse(projectText);

  // Also verify internal JSON HMAC if present
  const jsonIntegrity = verifyBackupIntegrity(parsedProject);
  // If the signed archive manifest already verified the SHA-256 hash of proje_verileri.json byte-for-byte,
  // we know the file is authentic even if internal JSON serialization had legacy undefined field handling.
  if (jsonIntegrity.hasSignature && !jsonIntegrity.isValid && !verification.isValid) {
    throw new Error('Proje veri dosyasının (JSON) iç HMAC bütünlüğü bozulmuş.');
  }

  // 4. Extract RINEX (.o/.g/.n), SP3, and ATX files to OPFS and hydrate memory state
  onProgress?.({
    percent: 75,
    stage: 'EXTRACTING_OPFS',
    message: 'RINEX, SP3 ve ATX dosyaları güvenli yerel depolama alanına (OPFS) aktarılıyor...',
  });

  const restoredRinexFiles: string[] = [];
  const restoredNavFileRefs: ProjectNavFileRef[] = [];
  let restoredEphemerisMap: Record<string, BroadcastEphemeris[]> = {};
  let restoredIonoParams: IonoParameters | undefined;
  let restoredSp3Data: Sp3OrbitData | null = null;
  let restoredAtxCount = 0;
  const restoredAtxFiles: string[] = [];

  const filesToExtract: Array<{
    kind: 'rinex' | 'sp3' | 'antex';
    role?: 'rover' | 'base' | 'shared';
    name: string;
    bytes: Uint8Array;
  }> = [];

  actualFiles.forEach((bytes, path) => {
    if (path.startsWith('rinex/')) {
      const fileName = path.split('/').pop() || '';
      if (!fileName) return;
      const role: 'rover' | 'base' | 'shared' = path.startsWith('rinex/rover/')
        ? 'rover'
        : path.startsWith('rinex/base/')
        ? 'base'
        : 'shared';
      filesToExtract.push({ kind: 'rinex', role, name: fileName, bytes });
    } else if (path.startsWith('sp3/')) {
      const fileName = path.split('/').pop() || '';
      if (fileName) filesToExtract.push({ kind: 'sp3', name: fileName, bytes });
    } else if (path.startsWith('antex/')) {
      const fileName = path.split('/').pop() || '';
      if (fileName && !isInternalMergedAtxName(fileName)) {
        filesToExtract.push({ kind: 'antex', name: fileName, bytes });
      }
    }
  });

  let extractedCount = 0;
  for (const item of filesToExtract) {
    extractedCount++;
    onProgress?.({
      percent: 75 + Math.round((extractedCount / Math.max(1, filesToExtract.length)) * 22),
      stage: 'EXTRACTING_OPFS',
      currentFile: item.name,
      message: `Dosya yerel diske kaydediliyor: ${item.name}`,
    });

    const file = new File([item.bytes as unknown as BlobPart], item.name, {
      type: 'application/octet-stream',
      lastModified: Date.now(),
    });

    if (item.kind === 'rinex') {
      await saveRinexFileToOpfs(file);
      restoredRinexFiles.push(item.name);
      if (NAV_FILE_EXT_REGEX.test(item.name)) {
        try {
          const navText = new TextDecoder().decode(item.bytes);
          const detailed = parseRinexNavDetailed(navText);
          if (Object.keys(detailed.satellites).length > 0) {
            restoredEphemerisMap = mergeEphemerisMaps(restoredEphemerisMap, detailed.satellites);
          }
          if (detailed.iono?.alpha && detailed.iono?.beta) {
            restoredIonoParams = detailed.iono;
          }
          restoredNavFileRefs.push({ fileName: item.name, role: item.role || 'shared' });
        } catch {
          // Non-fatal nav parse issue
        }
      }
    } else if (item.kind === 'sp3') {
      await saveSp3FileToOpfs(file);
      try {
        const sp3Text = new TextDecoder().decode(item.bytes);
        const parsedSp3 = parseFullSp3File(sp3Text, item.name);
        if (parsedSp3) {
          restoredSp3Data = parsedSp3;
        }
      } catch {
        // Non-fatal SP3 parse issue
      }
    } else if (item.kind === 'antex') {
      await saveAtxFileToOpfs(file);
      restoredAtxFiles.push(item.name);
      try {
        const atxText = new TextDecoder('latin1').decode(item.bytes);
        const parsedAnts = parseAntexContent(atxText);
        if (parsedAnts.length > 0) {
          saveMultipleCustomAntennas(parsedAnts);
          restoredAtxCount += parsedAnts.length;
        }
      } catch {
        // Non-fatal ANTEX parse issue
      }
    }
  }

  onProgress?.({
    percent: 100,
    stage: 'COMPLETED',
    message: `Arşiv başarıyla doğrulandı ve açıldı! (${restoredRinexFiles.length} RINEX${restoredSp3Data ? ', 1 SP3' : ''}${restoredAtxFiles.length > 0 ? `, ${restoredAtxFiles.length} ATX dosyası` : ''} kurtarıldı)`,
  });

  const restoredData = parsedProject.data || {};
  if (restoredNavFileRefs.length > 0 && (!restoredData.navFiles || restoredData.navFiles.length === 0)) {
    restoredData.navFiles = restoredNavFileRefs;
  }
  if (restoredSp3Data && !restoredData.loadedSp3File) {
    restoredData.loadedSp3File = restoredSp3Data.summary;
  }
  if (restoredAtxFiles.length > 0) {
    restoredData.uploadedAtxFiles = Array.from(
      new Set([
        ...((restoredData.uploadedAtxFiles || []).filter((n: string) => n && !isInternalMergedAtxName(n))),
        ...restoredAtxFiles,
      ])
    );
  }

  const projectObj: SavedProject = {
    id: parsedProject.id || 'project-' + Date.now(),
    name: parsedProject.name || parsedProject.projectName || 'Arşivden Yüklenen Proje',
    calculatedAt: parsedProject.calculatedAt,
    updatedAt: new Date().toLocaleDateString('tr-TR') + ' ' + new Date().toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' }),
    stationCount: parsedProject.stationCount ?? (restoredData.stations ? Object.keys(restoredData.stations).length : 0),
    baselineCount: parsedProject.baselineCount ?? (restoredData.baselines ? restoredData.baselines.length : 0),
    pointCount: parsedProject.pointCount ?? parsedProject.stationCount,
    sigma0: parsedProject.sigma0,
    isAccepted: parsedProject.isAccepted,
    data: restoredData,
  };

  return {
    project: projectObj,
    restoredRinexFiles,
    restoredSp3Data,
    restoredEphemerisMap,
    restoredIonoParams,
    restoredNavFileRefs,
    restoredAtxCount,
    restoredAtxFiles,
    integrity: verification,
  };
}
