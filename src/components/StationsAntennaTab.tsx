/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * Veri Girişi Modülü (Data Entry & GNSS Observations Engine)
 * - Dengelenecek Noktalar (Rover) ve TUSAGA Sabit Noktaları (CORS) RINEX Yükleme (.o, .g, .n)
 * - IGS Hassas Yörünge (.SP3) ve Uydu Saatleri (.CLK) Otomatik Tespiti ve İndirilmesi
 * - NOAA NGS ANTCAL & IGS20 Mutlak Anten Kalibrasyon Kataloğu
 */

import React, { useState, useMemo, useEffect } from 'react';
import {
  Station,
  BaselineVector,
  AntennaHeightType,
  IgsOrbitInfo,
  IgsSp3File,
  IgsClkFile,
  JobConfig,
} from '../types/gnss';
import { QcSkyplotTab } from './QcSkyplotTab';
import { AntennaCatalogModal } from './HomeAntennaCatalogSection';
import {
  calculateCorrectedAntennaHeight,
  calculateAntennaPhaseCenterHeight,
  isValidSlantAntennaHeight,
  getGpsWeekDay,
  getShortAntennaName,
  adjustDateStringToTimeZone,
  getIgsProductDetails,
  geodeticToTM,
  reduceApcEcefToGroundMarker,
} from '../utils/geodesy';
import {
  BroadcastEphemeris,
  IonoParameters,
  Sp3OrbitData,
  parseFullSp3File,
  parseIgsClkSummary,
  parseRinexNavDetailed,
  mergeEphemerisMaps,
} from '../utils/rinexNavParser';
import { runSppForStation } from '../utils/gnssSpp';
import {
  NoaaAntennaCalibration,
  matchAntennaInNoaaCatalog,
} from '../data/noaaAntcal';
import {
  parseRinexFile,
  parseFullRinexObservations,
  createStationFromSummary,
} from '../utils/rinexStreamParser';
import {
  saveRinexFileToOpfs,
  getCachedFilesRecord,
  loadRinexFileFromOpfs,
  saveSp3FileToOpfs,
  saveClkFileToOpfs,
} from '../utils/opfsStorage';
import {
  loadAllAntexTypesFromOpfs,
  canonicalAntexKey,
} from '../utils/antexMerger';
import { ProjectNavFileRef } from '../utils/projectStorage';
import {
  getAllKnownAntennas,
  findAntennaInCatalog,
  isStationAntennaCalibrated,
  getUncalibratedStations,
  isStationHeightTypeConfirmed,
  getUnconfirmedHeightTypeStations,
  applyCalibrationToStation,
  importAtxFilesToCatalogAndStations,
} from '../utils/antennaCatalogManager';
import {
  classifyStationDuration,
  getBlockedDurationStations,
  getShortWarningDurationStations,
} from '../utils/gnssQcGates';
import {
  Radio,
  Upload,
  Trash2,
  X,
  Sliders,
  CheckCircle2,
  Activity,
  Edit2,
  Save,
  Compass,
  Satellite,
  Download,
  ShieldCheck,
  Info,
  FileCode,
  Sparkles,
  AlertTriangle,
  Clock,
} from 'lucide-react';

interface Props {
  stations: Record<string, Station>;
  baselines?: BaselineVector[];
  dom?: number;
  timeZone?: string;
  elevationMask?: number;
  config?: JobConfig;
  onChangeConfig?: (newConfig: JobConfig) => void;
  onResetConfigDefaults?: () => void;
  onUpdateStation: (station: Station) => void;
  onUpdateStationsBatch?: (updatedMap: Record<string, Station>) => void;
  onAddStation: (station: Station) => void;
  onDeleteStation: (id: string) => void;
  onClearAllStations: () => void;
  onNavigateTab?: (tab: string) => void;
  ephemerisMap?: Record<string, BroadcastEphemeris[]>;
  loadedNavFiles?: string[];
  sp3Orbit?: Sp3OrbitData | null;
  loadedSp3File?: IgsSp3File | null;
  loadedClkFile?: IgsClkFile | null;
  ionoParams?: IonoParameters;
  onSp3Loaded?: (sp3Data: Sp3OrbitData) => void;
  onSp3Removed?: () => void;
  onClkLoaded?: (clkFile: IgsClkFile) => void;
  onClkRemoved?: () => void;
  onUploadNavFile?: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onNavFilesParsed?: (
    satellites: Record<string, BroadcastEphemeris[]>,
    iono?: IonoParameters,
    fileNames?: string[],
    navFileRefs?: ProjectNavFileRef[]
  ) => void;
  onAtxFilesSaved?: (fileNames: string[]) => void;
  uploadedAtxFiles?: string[];
}

export const StationsAntennaTab: React.FC<Props> = ({
  stations,
  baselines = [],
  dom = 30,
  timeZone = 'GMT+00:00',
  elevationMask = 10,
  config,
  onChangeConfig,
  onResetConfigDefaults,
  onUpdateStation,
  onUpdateStationsBatch,
  onAddStation,
  onDeleteStation,
  onClearAllStations,
  onNavigateTab,
  ephemerisMap = {},
  loadedNavFiles = [],
  sp3Orbit = null,
  loadedSp3File: parentLoadedSp3File = null,
  loadedClkFile: parentLoadedClkFile = null,
  ionoParams,
  onSp3Loaded,
  onSp3Removed,
  onClkLoaded,
  onClkRemoved,
  onUploadNavFile: _onUploadNavFile,
  onNavFilesParsed,
  onAtxFilesSaved,
  uploadedAtxFiles = [],
}) => {
  const [isQcModalOpen, setIsQcModalOpen] = useState(false);
  const [qcSelectedStationId, setQcSelectedStationId] = useState<string>('');

  useEffect(() => {
    if (!isQcModalOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsQcModalOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isQcModalOpen]);
  // Sort stations alphabetically by name
  const sortedStations = useMemo(() => {
    return Object.values(stations).sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
    );
  }, [stations]);

  const roverStations = useMemo(() => sortedStations.filter((s) => s.type !== 'CORS' && !(s.isFixed.x && s.isFixed.y && s.isFixed.z)), [sortedStations]);
  const corsStations = useMemo(() => sortedStations.filter((s) => s.type === 'CORS' || (s.isFixed.x && s.isFixed.y && s.isFixed.z)), [sortedStations]);

  const [uploadFeedback, setUploadFeedback] = useState<string | null>(null);

  // Station Properties Edit Modal State
  const [editStation, setEditStation] = useState<Station | null>(null);
  const [editName, setEditName] = useState<string>('');
  const [editMeasuredH, setEditMeasuredH] = useState<number>(0);
  const [editHeightType, setEditHeightType] = useState<AntennaHeightType>('vertical');
  const [editRadius, setEditRadius] = useState<number>(0.09);
  const [editOffset, setEditOffset] = useState<number>(0);
  const [editDeltaN, setEditDeltaN] = useState<number>(0);
  const [editDeltaE, setEditDeltaE] = useState<number>(0);

  // Dedicated Antenna Selection Modal State (shared AntennaCatalogModal)
  const [isAntennaModalOpen, setIsAntennaModalOpen] = useState(false);
  const [antennaModalStationId, setAntennaModalStationId] = useState<string>('');

  // IGS Orbit Product State
  const [localLoadedSp3File, setLocalLoadedSp3File] = useState<IgsSp3File | null>(null);
  const loadedSp3File = parentLoadedSp3File ?? localLoadedSp3File;
  const [localLoadedClkFile, setLocalLoadedClkFile] = useState<IgsClkFile | null>(null);
  const loadedClkFile = parentLoadedClkFile ?? localLoadedClkFile;
  const [isRunningSpp, setIsRunningSpp] = useState(false);
  const [isUploadingRinex, setIsUploadingRinex] = useState(false);

  // Detect earliest observation date from all loaded stations
  const earliestObsDateStr = useMemo(() => {
    for (const st of sortedStations) {
      if (st.occupation?.firstEpochDate) return st.occupation.firstEpochDate;
      if (st.observationDateStr) return st.observationDateStr;
    }
    return undefined;
  }, [sortedStations]);

  const earliestEpochDecimal = useMemo(() => {
    for (const st of sortedStations) {
      if (st.observationDateStr) {
        const d = new Date(st.observationDateStr.replace(' GPS', ''));
        if (!isNaN(d.getTime())) return d.getFullYear() + (d.getMonth() + 1) / 12;
      }
    }
    return 2026.0;
  }, [sortedStations]);

  const igsOrbitInfo: IgsOrbitInfo | null = useMemo(() => {
    if (!earliestObsDateStr && !earliestEpochDecimal) return null;
    return getIgsProductDetails(earliestObsDateStr, earliestEpochDecimal);
  }, [earliestObsDateStr, earliestEpochDecimal]);

  const [catalogVersion, setCatalogVersion] = useState(0);
  const [loadedAtxTypes, setLoadedAtxTypes] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const combined = await loadAllAntexTypesFromOpfs();
        if (!cancelled) setLoadedAtxTypes(combined);
      } catch {
        if (!cancelled) setLoadedAtxTypes(new Set());
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [catalogVersion, uploadedAtxFiles]);

  // Uncalibrated stations list (stations with isCalibrated === false or missing calibration)
  const uncalibratedStations = useMemo(() => {
    return getUncalibratedStations(sortedStations);
  }, [sortedStations, catalogVersion]);

  // Stations whose height measurement type (vertical vs slant) wasn't defined in RINEX and awaits user confirmation
  const unconfirmedHeightStations = useMemo(() => {
    return getUnconfirmedHeightTypeStations(sortedStations);
  }, [sortedStations]);

  const minSessionMinutes = config?.minSessionMinutes ?? 60;
  const recommendedSessionMinutes = config?.recommendedSessionMinutes ?? 120;

  const blockedDurationStations = useMemo(() => {
    return getBlockedDurationStations(sortedStations, minSessionMinutes);
  }, [sortedStations, minSessionMinutes]);

  const shortWarningDurationStations = useMemo(() => {
    return getShortWarningDurationStations(sortedStations, minSessionMinutes, recommendedSessionMinutes);
  }, [sortedStations, minSessionMinutes, recommendedSessionMinutes]);

  // Known antenna count for quick badge
  const antennaCatalogCount = useMemo(() => {
    void catalogVersion;
    return getAllKnownAntennas().length;
  }, [catalogVersion]);

  const handleToggleFixed = (id: string) => {
    const st = stations[id];
    if (!st) return;
    const isCurrentlyFixed = st.isFixed.x && st.isFixed.y && st.isFixed.z;
    const nextFixed = !isCurrentlyFixed;
    onUpdateStation({
      ...st,
      type: nextFixed ? 'CORS' : 'GROUND',
      isFixed: { x: nextFixed, y: nextFixed, z: nextFixed },
    });
  };

  /**
   * Handle opening station properties edit modal
   */
  const handleOpenEditModal = (st: Station) => {
    setEditStation(st);
    setEditName(st.name);
    setEditMeasuredH(st.antenna?.measuredHeight || 0);
    setEditHeightType(st.antenna?.heightType || 'vertical');
    setEditRadius(st.antenna?.radius || 0.09);
    setEditOffset(st.antenna?.verticalOffset || 0);
    setEditDeltaN(st.antenna?.deltaN || 0);
    setEditDeltaE(st.antenna?.deltaE || 0);
  };

  /**
   * Save edited station properties
   */
  const handleSaveEditModal = () => {
    if (!editStation) return;
    if (!isValidSlantAntennaHeight(editHeightType, editMeasuredH, editRadius)) return;

    const isSlant = editHeightType === 'slant';
    const effectiveOffset = isSlant ? editOffset : 0;
    const corrected = calculateCorrectedAntennaHeight(
      editHeightType,
      editMeasuredH,
      editRadius,
      effectiveOffset
    );

    const pcoL1_u = editStation.antenna?.pcoL1?.u ?? 0;
    const pcoL2_u = editStation.antenna?.pcoL2?.u ?? 0;
    const apcCalc = calculateAntennaPhaseCenterHeight(
      editHeightType,
      editMeasuredH,
      editRadius,
      effectiveOffset,
      pcoL1_u,
      pcoL2_u,
      'L3'
    );
    const baseGroundH = editStation.groundH ?? editStation.h;

    const updated: Station = {
      ...editStation,
      name: editName.trim() || editStation.name,
      groundH: baseGroundH,
      arpH: Number((baseGroundH + apcCalc.hArp).toFixed(4)),
      apcH: Number((baseGroundH + apcCalc.hApcL3).toFixed(4)),
      antenna: {
        ...editStation.antenna,
        measuredHeight: editMeasuredH,
        heightType: editHeightType,
        heightTypeConfirmed: true,
        heightTypeSource: 'USER',
        radius: isSlant ? editRadius : 0,
        verticalOffset: effectiveOffset,
        deltaN: editDeltaN,
        deltaE: editDeltaE,
        correctedHeight: corrected,
        heightSource: 'USER',
        isUserEdited: true,
      },
    };

    onUpdateStation(updated);
    setEditStation(null);
    setUploadFeedback(`"${updated.name}" nokta özellikleri ve anten ölçü bilgileri kaydedildi.`);
  };

  /**
   * Generalized RINEX File Upload (.o/.obs observation + .n/.g/.p navigation)
   */
  const processRinexFiles = async (files: FileList | File[], forcedType?: 'GROUND' | 'CORS') => {
    const selectedFiles = Array.from(files);
    if (selectedFiles.length === 0) return;

    setIsUploadingRinex(true);
    let importedCount = 0;
    let skippedCount = 0;
    let navImportedCount = 0;
    const importedNames: string[] = [];
    const navFileNames: string[] = [];
    const navFileRefs: ProjectNavFileRef[] = [];
    const navRole: 'rover' | 'base' | 'shared' =
      forcedType === 'GROUND' ? 'rover' : forcedType === 'CORS' ? 'base' : 'shared';
    let batchNavMap: Record<string, BroadcastEphemeris[]> = {};
    let batchIono: IonoParameters | undefined;
    const workingStations: Record<string, Station> = { ...stations };
    const validRinexRegex = /\.(obs|rnx|crx|nav|\d{2}[ognpl]|[ognpl])$/i;
    const explicitNavExtRegex = /\.(nav|\d{2}[gnpl]|[gnpl])$/i;

    try {
      for (let i = 0; i < selectedFiles.length; i++) {
        const file = selectedFiles[i];
        const nameLower = file.name.toLowerCase();

        if (!validRinexRegex.test(nameLower)) {
          skippedCount++;
          continue;
        }

        try {
          // Handle RINEX Navigation (.n, .g, .p, .l, .nav, .XXn, .XXg) directly
          if (explicitNavExtRegex.test(nameLower)) {
            const navText = await file.text();
            const detailed = parseRinexNavDetailed(navText);
            if (Object.keys(detailed.satellites).length > 0) {
              await saveRinexFileToOpfs(file).catch(() => {});
              batchNavMap = mergeEphemerisMaps(batchNavMap, detailed.satellites);
              if (detailed.iono?.alpha && detailed.iono?.beta) {
                batchIono = detailed.iono;
              }
              navImportedCount++;
              navFileNames.push(file.name);
              navFileRefs.push({ fileName: file.name, role: navRole });
              continue;
            }
          }

          const summary = await parseRinexFile(file, dom);
          if (summary) {
            if (summary.metadata.fileType === 'NAVIGATION') {
              await saveRinexFileToOpfs(file).catch(() => {});
              const navText = await file.text();
              const detailed = parseRinexNavDetailed(navText);
              if (Object.keys(detailed.satellites).length > 0) {
                batchNavMap = mergeEphemerisMaps(batchNavMap, detailed.satellites);
              }
              if (detailed.iono?.alpha && detailed.iono?.beta) {
                batchIono = detailed.iono;
              }
              navImportedCount++;
              navFileNames.push(file.name);
              navFileRefs.push({ fileName: file.name, role: navRole });
              continue;
            }

            importedCount++;
            await saveRinexFileToOpfs(file).catch(() => {});

            const existingStn = Object.values(workingStations).find(
              (s) => s.name.toUpperCase() === summary.metadata.markerName.toUpperCase()
            );

            const finalStation = createStationFromSummary(summary, {
              dom,
              forcedType,
              existingStation: existingStn,
            });

            workingStations[finalStation.id] = finalStation;
            onAddStation(finalStation);
            importedNames.push(finalStation.name);
          }
        } catch (err) {
          console.error('RINEX parsing error for:', file.name, err);
        }
      }

      if (navImportedCount > 0 && onNavFilesParsed) {
        onNavFilesParsed(batchNavMap, batchIono, navFileNames, navFileRefs);
      }

      const navSatTotal = Object.keys(batchNavMap).length;
      const parts: string[] = [];
      if (importedNames.length > 0) {
        parts.push(`${importedCount} gözlem dosyası (${importedNames.join(', ')})`);
      }
      if (navImportedCount > 0) {
        parts.push(`${navImportedCount} navigasyon dosyası (${navFileNames.join(', ')}, ${navSatTotal} uydu)`);
      }

      if (parts.length > 0) {
        const extraSkipped = skippedCount > 0 ? ` (${skippedCount} geçersiz dosya atlandı)` : '';
        setUploadFeedback(`RINEX aktarımı tamamlandı: ${parts.join(' + ')} eklendi${extraSkipped}.`);
      } else if (skippedCount > 0) {
        setUploadFeedback('Geçerli .o, .g, .n (veya .obs, .rnx, .nav) RINEX dosyası seçiniz.');
      }
    } finally {
      setIsUploadingRinex(false);
    }
  };

  const handleRoverUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      const files = Array.from(e.target.files);
      e.target.value = '';
      void processRinexFiles(files, 'GROUND');
    }
  };

  const handleTusagaUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      const files = Array.from(e.target.files);
      e.target.value = '';
      void processRinexFiles(files, 'CORS');
    }
  };

  /**
   * Process and save uploaded ATX files to permanent custom catalog and update affected stations
   */
  const processAtxFiles = async (files: FileList | File[], targetStationId?: string) => {
    const result = await importAtxFilesToCatalogAndStations(files, stations, { targetStationId });

    if (result.parsedAntennas.length === 0) {
      setUploadFeedback('Geçerli bir ANTEX (.atx) anten kalibrasyon parametresi tespit edilemedi.');
      return;
    }

    if (result.savedAtxNames.length > 0 && onAtxFilesSaved) {
      onAtxFilesSaved(result.savedAtxNames);
    }

    setCatalogVersion((v) => v + 1);

    if (Object.keys(result.updatedStations).length > 0) {
      if (onUpdateStationsBatch) {
        onUpdateStationsBatch(result.updatedStations);
      } else {
        Object.values(result.updatedStations).forEach(onUpdateStation);
      }
    }

    setUploadFeedback(
      `${result.parsedAntennas.length} adet ANTEX anten kalibrasyon modeli ayrıştırıldı ve kataloga kalıcı olarak kaydedildi (${result.catalogStats.total} toplam anten). ${
        result.updatedStationNames.length > 0
          ? `[${result.updatedStationNames.join(', ')}] noktaları başarıyla kalibre edildi.`
          : 'Mevcut ağda eşleşen noktalar güncellendi.'
      }`
    );
  };

  const handleBatchAtxUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      const files = Array.from(e.target.files);
      e.target.value = '';
      void processAtxFiles(files);
    }
  };

  const handleSingleAtxUpload = (stationId: string, e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      const files = Array.from(e.target.files);
      e.target.value = '';
      void processAtxFiles(files, stationId);
    }
  };

  /**
   * Handle SP3 Precise Orbit File Upload (supports .sp3, .eph, and .gz / .SP3.gz)
   */
  const handleSp3Upload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      let text = '';
      const isGz = file.name.toLowerCase().endsWith('.gz') || file.type.includes('gzip');
      if (isGz) {
        const ds = new DecompressionStream('gzip');
        const stream = file.stream().pipeThrough(ds);
        text = await new Response(stream).text();
      } else {
        text = await file.text();
      }

      if (!text) {
        setUploadFeedback('Dosya içeriği boş veya okunamadı.');
        return;
      }

      const sp3StorageName = isGz ? file.name.replace(/\.gz$/i, '') : file.name;
      const sp3Data = parseFullSp3File(text, sp3StorageName);
      if (sp3Data) {
        const sp3FileToSave = isGz
          ? new File([text], sp3StorageName, { type: 'text/plain', lastModified: file.lastModified })
          : file;
        await saveSp3FileToOpfs(sp3FileToSave).catch(() => {});
        setLocalLoadedSp3File(sp3Data.summary);
        if (onSp3Loaded) onSp3Loaded(sp3Data);
        setUploadFeedback(
          `IGS Hassas Yörünge Dosyası (.SP3) yüklendi: ${sp3StorageName} (Hafta: ${sp3Data.summary.gpsWeek}-${sp3Data.summary.dayOfWeek}, ${sp3Data.summary.satelliteCount} Uydu, ${sp3Data.summary.epochCount} Epok). 10-Noktalı Lagrange enterpolasyonu aktif.`
        );
      } else {
        setUploadFeedback('Geçerli bir IGS .SP3 hassas yörünge dosyası formatı tespit edilemedi.');
      }
    } catch (err: any) {
      setUploadFeedback(`SP3 dosyası okunurken hata oluştu: ${err?.message || err}`);
    }
    e.target.value = '';
  };

  const handleClkUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      let text = '';
      const isGz = file.name.toLowerCase().endsWith('.gz') || file.type.includes('gzip');
      if (isGz) {
        const ds = new DecompressionStream('gzip');
        const stream = file.stream().pipeThrough(ds);
        text = await new Response(stream).text();
      } else {
        text = await file.text();
      }

      if (!text) {
        setUploadFeedback('CLK dosya içeriği boş veya okunamadı.');
        return;
      }

      const clkStorageName = isGz ? file.name.replace(/\.gz$/i, '') : file.name;
      const clkFileToSave = isGz
        ? new File([text], clkStorageName, { type: 'text/plain', lastModified: file.lastModified })
        : file;
      const summary = parseIgsClkSummary(text, clkStorageName, clkFileToSave.size);
      if (summary) {
        await saveClkFileToOpfs(clkFileToSave).catch(() => {});
        setLocalLoadedClkFile(summary);
        if (onClkLoaded) onClkLoaded(summary);
        setUploadFeedback(
          `IGS Uydu Saat Dosyası (.CLK) yüklendi: ${clkStorageName}${
            summary.satelliteCount ? ` (${summary.satelliteCount} uydu)` : ''
          }. SP3 ile birlikte hassas yörünge+saat çözümünde kullanılacaktır.`
        );
      } else {
        setUploadFeedback('Geçerli bir IGS / RINEX uydu saat (.CLK) dosyası tespit edilemedi.');
      }
    } catch (err: any) {
      setUploadFeedback(`CLK dosyası okunurken hata oluştu: ${err?.message || err}`);
    }
    e.target.value = '';
  };

  /**
   * Computes Weighted Least-Squares Multi-GNSS SPP initial coordinates from real RINEX files
   */
  const handleRunBatchSpp = async (autoTriggered = false) => {
    const hasNav = Object.keys(ephemerisMap).length > 0;
    if (!sp3Orbit && !hasNav) {
      if (!autoTriggered) {
        setUploadFeedback('SPP çözümü için önce .n / .g (RINEX Navigasyon) veya .SP3 yörünge dosyası yükleyiniz.');
      }
      return;
    }

    const cachedFiles = getCachedFilesRecord();
    setIsRunningSpp(true);
    try {
      const updatedMap: Record<string, Station> = {};
      let solvedCount = 0;

      for (const st of Object.values(stations)) {
        // Never overwrite CORS stations or stations that already have RINEX header approx coordinates
        if (st.type === 'CORS') continue;
        if (st.x !== 0 || st.y !== 0 || st.z !== 0) continue;

        const fileKey = st.opfsFileName || st.occupation?.fileName;
        const file = fileKey ? cachedFiles[fileKey] || (await loadRinexFileFromOpfs(fileKey)) : null;
        if (!file) continue;

        const obs = await parseFullRinexObservations(file);
        if (obs.epochs.length === 0) continue;

        const spp = runSppForStation(
          st,
          obs.epochs,
          sp3Orbit,
          ephemerisMap,
          ionoParams,
          elevationMask
        );

        if (spp) {
          // SPP solves at LC APC when dual-freq pseudoranges are present, else L1 APC. Reduce to physical Ground Marker.
          const bandForSpp = st.occupation?.hasDualFreq ? 'L3' : 'L1';
          const groundMarker = reduceApcEcefToGroundMarker(spp.x, spp.y, spp.z, st, bandForSpp);
          const tm = geodeticToTM(groundMarker.lat, groundMarker.lon, dom);
          const nextSt: Station = {
            ...st,
            x: groundMarker.x,
            y: groundMarker.y,
            z: groundMarker.z,
            lat: groundMarker.lat,
            lon: groundMarker.lon,
            h: groundMarker.h,
            groundH: groundMarker.h,
            arpH: Number((groundMarker.h + groundMarker.hArp).toFixed(4)),
            apcH: Number((groundMarker.h + groundMarker.hApcL3).toFixed(4)),
            projY: tm.projY,
            projX: tm.projX,
            sppApplied: true,
            sppRms: spp.rms,
            sppEpochsUsed: spp.epochsUsed,
            hasRealObsData: true,
          };
          updatedMap[st.id] = nextSt;
          if (!onUpdateStationsBatch) {
            onUpdateStation(nextSt);
          }
          solvedCount++;
        }
      }

      if (solvedCount > 0) {
        if (onUpdateStationsBatch) onUpdateStationsBatch(updatedMap);
        setUploadFeedback(
          `WLS SPP başlangıç konumu hesaplandı: ${solvedCount} istasyonun (yaklaşık koordinatsız Rover) koordinatları güncellendi.`
        );
      } else if (!autoTriggered) {
        setUploadFeedback('SPP uygulanacak (CORS olmayan ve başlıkta yaklaşık koordinatı bulunmayan) istasyon bulunamadı veya veri yetersiz kaldı.');
      }
    } catch (err: any) {
      setUploadFeedback(`SPP hesabı sırasında hata: ${err?.message || err}`);
    } finally {
      setIsRunningSpp(false);
    }
  };

  const navSatCount = Object.keys(ephemerisMap).length;



  const handleOpenAntennaModalForStation = (stId: string) => {
    setAntennaModalStationId(stId);
    setIsAntennaModalOpen(true);
  };

  const handleSelectNoaaAntenna = (stationId: string, ant: NoaaAntennaCalibration) => {
    const targetSt = stations[stationId];
    if (!targetSt) return;
    const updated = applyCalibrationToStation(targetSt, ant);
    onUpdateStation(updated);
    setUploadFeedback(`"${targetSt.name}" noktasına anten kalibrasyonu atandı: ${ant.displayName}`);
  };



  return (
    <div className="space-y-6">
      {/* Overview Header Banner */}
      <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-slate-900">
              İstasyonlar, RINEX ve Gözlem Verileri
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Rover ve TUSAGA sabit istasyonlarının RINEX gözlemleri, anten yükseklikleri ve IGS hassas yörünge verileri.
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => {
                if (!qcSelectedStationId || !stations[qcSelectedStationId]) {
                  setQcSelectedStationId(sortedStations[0]?.id || '');
                }
                setIsQcModalOpen(true);
              }}
              className="px-3.5 py-2 text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg shadow-xs transition cursor-pointer flex items-center gap-1.5"
              title="Oturum zaman çizelgeleri (Occupation View) penceresini aç"
            >
              <Compass className="w-3.5 h-3.5 text-indigo-100" />
              <span>Kalite Kontrol (QC)</span>
            </button>

            <button
              onClick={() => {
                setAntennaModalStationId('');
                setIsAntennaModalOpen(true);
              }}
              className="px-3 py-2 text-xs font-semibold bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 rounded-lg shadow-2xs transition cursor-pointer flex items-center gap-1.5"
              title="NOAA ANTCAL ve özel yüklenen anten kalibrasyon kataloğunu görüntüle"
            >
              <FileCode className="w-3.5 h-3.5 text-sky-600" />
              <span>ATX Anten Kataloğu ({antennaCatalogCount})</span>
            </button>

            {sortedStations.length > 0 && (
              <>

                <button
                  onClick={onClearAllStations}
                  className="px-3 py-2 text-xs font-semibold bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-300 rounded-lg transition cursor-pointer flex items-center gap-1.5"
                  title="Tüm noktaları ve verileri temizle"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Temizle</span>
                </button>
              </>
            )}
          </div>
        </div>

        {uploadFeedback && (
          <div className="mt-4 p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-lg text-xs flex items-center justify-between animate-fade-in">
            <div className="flex items-center gap-2 font-medium">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{uploadFeedback}</span>
            </div>
            <button
              onClick={() => setUploadFeedback(null)}
              className="text-emerald-700 hover:text-emerald-950 font-bold ml-2 cursor-pointer text-base leading-none"
            >
              ×
            </button>
          </div>
        )}
      </div>

      {/* Fail-Safe ANTEX Protection Warning Banner */}
      {uncalibratedStations.length > 0 && (
        <div className="bg-rose-50 border-2 border-rose-400 rounded-2xl p-5 shadow-sm text-rose-950 space-y-3.5 animate-in fade-in">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <div className="w-11 h-11 rounded-xl bg-rose-600 text-white flex items-center justify-center shrink-0 shadow-sm">
                <AlertTriangle className="w-6 h-6 text-white" />
              </div>
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-base font-extrabold text-rose-950">
                    DİKKAT: {uncalibratedStations.length} İstasyonun ANTEX Anten Kalibrasyonu Eksik!
                  </h3>
                  <span className="text-xs bg-rose-200 text-rose-900 border border-rose-300 px-2.5 py-0.5 rounded-full font-bold">
                    Baz Çözümü &amp; Dengeleme Bloke Edildi
                  </span>
                </div>
                <p className="text-xs text-rose-800 leading-relaxed max-w-3xl">
                  Aşağıdaki istasyonların RINEX başlığında kayıtlı anten modelleri için faz merkezi ofsetleri (PCO/PCV) mutlak kalibrasyon veritabanında bulunamamıştır.
                  Anten kalibrasyonu olmadan yapılacak baz çözümü ve ağ dengelemesi <strong>5–15 cm düşey kota hatasına</strong> yol açacağından 3D jeodezik doğruluk standartları gereğince işlem engellenmiştir.
                </p>
              </div>
            </div>

            <div className="shrink-0 flex items-center gap-2">
              <label className="px-4 py-2.5 bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs rounded-xl shadow-sm transition flex items-center gap-2 cursor-pointer active:scale-95">
                <Upload className="w-4 h-4 text-white" />
                <span>Anten ATX Dosyası Yükle (.atx / .txt)</span>
                <input
                  type="file"
                  accept=".atx,.txt,.atx.gz,.ATX,.TXT"
                  multiple
                  onChange={handleBatchAtxUpload}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          {/* List of uncalibrated stations */}
          <div className="pt-2 border-t border-rose-200/80 flex items-center gap-2 flex-wrap text-xs">
            <span className="font-bold text-rose-900">Eksik Kalibrasyonlu Noktalar:</span>
            {uncalibratedStations.map((st) => (
              <div
                key={st.id}
                className="bg-white border border-rose-300 px-3 py-1.5 rounded-lg text-xs font-mono font-bold text-rose-950 flex items-center gap-2 shadow-2xs"
              >
                <span className="text-rose-600">●</span>
                <span>{st.name}</span>
                <span className="text-[11px] text-slate-500 font-sans font-normal">
                  [{st.antenna?.model || st.antenna?.rawRinexModel || 'Model Belirtilmemiş'}]
                </span>
                <button
                  type="button"
                  onClick={() => handleOpenAntennaModalForStation(st.id)}
                  className="text-[11px] text-sky-700 hover:text-sky-950 font-sans font-bold underline cursor-pointer ml-1"
                >
                  Katalogdan Ata
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Mandatory Height Measurement Type Confirmation Banner */}
      {unconfirmedHeightStations.length > 0 && (
        <div className="bg-amber-50 border border-amber-300 rounded-xl p-4 sm:p-5 text-amber-950 space-y-3">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-amber-600 text-white flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-sm sm:text-base font-bold text-amber-950">
                    ZORUNLU ONAY: {unconfirmedHeightStations.length} İstasyonun Anten Ölçü Türü RINEX Dosyasında Tanımlı Değil
                  </h3>
                  <span className="text-[11px] font-mono font-semibold text-amber-900">
                    ▲ Baz Çözümü &amp; Dengeleme Kilitli
                  </span>
                </div>
                <p className="text-xs text-amber-900 leading-relaxed max-w-3xl">
                  Standart RINEX <code>ANTENNA: DELTA H/E/N</code> başlığı saha ölçüsünün <strong>Düşey (Pilye/Jalon)</strong> mi yoksa
                  <strong> Eğik (Sehpa/Çentik)</strong> mi alındığını belirtmemektedir. Hatalı 1–3 cm düşey kaymayı önlemek için aşağıdaki noktaların ölçü türünü onaylayınız.
                </p>
              </div>
            </div>
          </div>

          <div className="pt-2 border-t border-amber-200 flex items-center gap-2 flex-wrap text-xs">
            <span className="font-bold text-amber-950">Onay Bekleyen Noktalar:</span>
            {unconfirmedHeightStations.map((st) => (
              <button
                key={st.id}
                type="button"
                onClick={() => handleOpenEditModal(st)}
                className="bg-white hover:bg-amber-100/80 border border-amber-300 px-3 py-1.5 rounded-lg text-xs font-mono font-bold text-amber-950 flex items-center gap-2 cursor-pointer transition whitespace-nowrap"
              >
                <span>{st.name}</span>
                <span className="text-[11px] text-slate-600 font-sans font-normal">
                  ({(st.antenna?.measuredHeight || 0).toFixed(3)} m)
                </span>
                <span className="text-[11px] text-amber-800 font-sans font-bold underline">
                  Ölçü Türünü Seç &amp; Onayla
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Minimum Session Duration Hard Block Banner (< 60 min) */}
      {blockedDurationStations.length > 0 && (
        <div className="bg-rose-50 border border-rose-300 rounded-xl p-4 text-rose-950 space-y-2">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2 font-bold text-sm">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>✖ Yetersiz Gözlem Süresi (&lt; {minSessionMinutes} dk) — İşlem Bloke Edildi</span>
            </div>
            <span className="text-[11px] font-mono font-bold text-rose-900">
              {blockedDurationStations.length} İstasyon Yetersiz
            </span>
          </div>
          <p className="text-xs text-rose-900 leading-relaxed">
            Çift farklı bağlı ağ çözümünde faz belirsizliklerinin güvenli yakınsaması için en az <strong>{minSessionMinutes} dakika</strong> kesintisiz gözlem zorunludur.
            Bloke edilen noktalar: <strong className="font-mono">{blockedDurationStations.map((s) => `${s.name} (${classifyStationDuration(s, minSessionMinutes, recommendedSessionMinutes).formattedDuration})`).join(', ')}</strong>.
          </p>
        </div>
      )}

      {/* Short Session Warning Banner (60 - 120 min) */}
      {shortWarningDurationStations.length > 0 && (
        <div className="bg-amber-50 border border-amber-300 rounded-xl p-4 text-amber-950 space-y-1.5">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2 font-bold text-sm">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>▲ Kısa Oturum Uyarısı (1–2 Saat Arası)</span>
            </div>
            <span className="text-[11px] font-mono font-bold text-amber-900">
              Önerilen: ≥ 2 Saat
            </span>
          </div>
          <p className="text-xs text-amber-900 leading-relaxed">
            <strong className="font-mono">{shortWarningDurationStations.map((s) => `${s.name} (${classifyStationDuration(s, minSessionMinutes, recommendedSessionMinutes).formattedDuration})`).join(', ')}</strong> noktaları 1–2 saat aralığındadır; işlem yapılabilir ancak 2 saatin üzerindeki oturumlara göre düşey duyarlık daha düşük olabilir.
          </p>
        </div>
      )}

      {/* 3 Main Action Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* Card 1: Dengelenecek Noktalar (Rover) */}
        <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 flex flex-col justify-between hover:border-sky-300 transition">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="w-8 h-8 rounded-lg bg-sky-100 text-sky-700 flex items-center justify-center font-bold text-xs">
                1
              </span>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-sky-50 text-sky-700 border border-sky-200">
                {roverStations.length} Rover Nokta
              </span>
            </div>
            <div>
              <h3 className="text-xs font-bold text-slate-900">Dengelenecek Noktalar (Rover)</h3>
              <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                Arazi noktalarına ait <code>.o</code> (gözlem) ile <code>.g, .n</code> (navigasyon) RINEX verilerini birlikte seçebilirsiniz.
              </p>
            </div>
          </div>

          <div className="pt-3 mt-3 border-t border-slate-100">
            <label className="w-full py-2 px-3 text-xs font-bold bg-sky-600 hover:bg-sky-700 text-white rounded-lg shadow-xs transition cursor-pointer flex items-center justify-center gap-2 text-center">
              <Upload className="w-3.5 h-3.5" />
              <span>Rover RINEX (.o, .g, .n) Yükle</span>
              <input
                type="file"
                multiple
                accept=".o,.g,.n,.p,.l,.20o,.20g,.20n,.20p,.21o,.21g,.21n,.21p,.22o,.22g,.22n,.22p,.23o,.23g,.23n,.23p,.24o,.24g,.24n,.24p,.25o,.25g,.25n,.25p,.26o,.26g,.26n,.26p,.27o,.27g,.27n,.27p,.28o,.28g,.28n,.28p,.29o,.29g,.29n,.29p,.30o,.30g,.30n,.30p,.rnx,.crx,.obs,.nav"
                onChange={handleRoverUpload}
                className="hidden"
              />
            </label>
          </div>
        </div>

        {/* Card 2: TUSAGA Sabit Noktaları (CORS / Base) */}
        <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 flex flex-col justify-between hover:border-emerald-300 transition">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="w-8 h-8 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center font-bold text-xs">
                2
              </span>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                {corsStations.length} TUSAGA Sabit
              </span>
            </div>
            <div>
              <h3 className="text-xs font-bold text-slate-900">TUSAGA Sabit Noktaları (Base)</h3>
              <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                Sabit CORS istasyonlarına ait <code>.o</code> (gözlem) ile <code>.g, .n</code> (navigasyon) RINEX dosyalarını yükleyiniz.
              </p>
            </div>
          </div>

          <div className="pt-3 mt-3 border-t border-slate-100">
            <label className="w-full py-2 px-3 text-xs font-bold bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg shadow-xs transition cursor-pointer flex items-center justify-center gap-2 text-center">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>TUSAGA RINEX (.o, .g, .n) Yükle</span>
              <input
                type="file"
                multiple
                accept=".o,.g,.n,.p,.l,.20o,.20g,.20n,.20p,.21o,.21g,.21n,.21p,.22o,.22g,.22n,.22p,.23o,.23g,.23n,.23p,.24o,.24g,.24n,.24p,.25o,.25g,.25n,.25p,.26o,.26g,.26n,.26p,.27o,.27g,.27n,.27p,.28o,.28g,.28n,.28p,.29o,.29g,.29n,.29p,.30o,.30g,.30n,.30p,.rnx,.crx,.obs,.nav"
                onChange={handleTusagaUpload}
                className="hidden"
              />
            </label>
          </div>
        </div>

        {/* Card 3: IGS Hassas Yörünge (.SP3) */}
        <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 flex flex-col justify-between hover:border-amber-300 transition">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="w-8 h-8 rounded-lg bg-amber-100 text-amber-800 flex items-center justify-center font-bold text-xs">
                3
              </span>
              <div className="flex items-center gap-1">
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                    navSatCount > 0
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                      : 'bg-slate-50 text-slate-600 border-slate-200'
                  }`}
                  title={loadedNavFiles.length > 0 ? loadedNavFiles.join(', ') : 'RINEX Navigasyon (.n / .g)'}
                >
                  {navSatCount > 0
                    ? loadedNavFiles.length > 0
                      ? `NAV (${loadedNavFiles.length} dosya · ${navSatCount} SV)`
                      : `NAV (${navSatCount} SV)`
                    : '.g/.n Bekleniyor'}
                </span>
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                    loadedSp3File
                      ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                      : 'bg-amber-50 text-amber-800 border-amber-200'
                  }`}
                >
                  {loadedSp3File ? `● SP3 (${loadedSp3File.satelliteCount} SV)` : igsOrbitInfo ? `${igsOrbitInfo.productType}` : 'SP3 GEREKLİ'}
                </span>
              </div>
            </div>
            <div>
              <div className="flex items-center gap-1.5">
                <h3 className="text-xs font-bold text-slate-900">IGS Hassas Yörünge (.SP3)</h3>
                <Sparkles className="w-3.5 h-3.5 text-amber-500" />
              </div>
              <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                {loadedSp3File
                  ? `${loadedSp3File.fileName} aktif${loadedClkFile ? ` · CLK: ${loadedClkFile.fileName}` : ' · CLK önerilir'}.`
                  : igsOrbitInfo
                  ? `Hafta: ${igsOrbitInfo.gpsWeek}-${igsOrbitInfo.dayOfWeek} (DOY ${igsOrbitInfo.doy}). SP3+CLK isteğe bağlıdır; yoksa yayın efemerisi (NAV) kullanılır.`
                  : 'İsteğe bağlı hassas yörünge (.SP3) ve uydu saati (.CLK) dosyalarını yükleyebilirsiniz.'}
              </p>
            </div>
          </div>

          <div className="pt-3 mt-3 border-t border-slate-100 space-y-1.5">
            <div className="flex items-center gap-1.5 flex-wrap">
              {loadedSp3File ? (
                <button
                  type="button"
                  onClick={() => {
                    setLocalLoadedSp3File(null);
                    if (onSp3Removed) onSp3Removed();
                  }}
                  className="flex-1 py-2 px-2 text-[11px] font-bold bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-300 rounded-lg transition cursor-pointer flex items-center justify-center gap-1.5 text-center"
                  title={`Yüklü SP3 dosyasını kaldır: ${loadedSp3File.fileName}`}
                >
                  <Trash2 className="w-3 h-3" />
                  <span>.SP3 Kaldır</span>
                </button>
              ) : (
                <label className="flex-1 py-2 px-2 text-[11px] font-bold bg-slate-900 hover:bg-slate-800 text-white rounded-lg shadow-xs transition cursor-pointer flex items-center justify-center gap-1.5 text-center">
                  <Satellite className="w-3 h-3 text-amber-400" />
                  <span>.SP3 / .gz Yükle</span>
                  <input
                    type="file"
                    accept=".sp3,.eph,.SP3,.gz,.Z"
                    onChange={handleSp3Upload}
                    className="hidden"
                  />
                </label>
              )}
              {igsOrbitInfo && (
                <a
                  href={igsOrbitInfo.cddisUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="py-2 px-2 text-[11px] font-bold bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 rounded-lg transition inline-flex items-center gap-1"
                  title={`NASA EarthData (CDDIS) ${igsOrbitInfo.productName} indir`}
                >
                  <Download className="w-3 h-3 text-amber-700" />
                </a>
              )}
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              {loadedClkFile ? (
                <button
                  type="button"
                  onClick={() => {
                    setLocalLoadedClkFile(null);
                    if (onClkRemoved) onClkRemoved();
                  }}
                  className="flex-1 py-1.5 px-2 text-[11px] font-bold bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-lg transition cursor-pointer flex items-center justify-center gap-1.5 text-center"
                  title={`Yüklü CLK dosyasını kaldır: ${loadedClkFile.fileName}`}
                >
                  <Trash2 className="w-3 h-3" />
                  <span>.CLK Kaldır</span>
                </button>
              ) : (
                <label className="flex-1 py-1.5 px-2 text-[11px] font-semibold bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 rounded-lg transition cursor-pointer flex items-center justify-center gap-1.5 text-center">
                  <Clock className="w-3 h-3 text-sky-600" />
                  <span>.CLK / .gz Yükle</span>
                  <input
                    type="file"
                    accept=".clk,.CLK,.gz,.Z"
                    onChange={handleClkUpload}
                    className="hidden"
                  />
                </label>
              )}
              {igsOrbitInfo && (
                <a
                  href={igsOrbitInfo.ignFolderUrl || `https://igs.ign.fr/pub/igs/products/${igsOrbitInfo.gpsWeek}/`}
                  target="_blank"
                  rel="noreferrer"
                  className="py-1.5 px-2 text-[11px] font-bold bg-sky-50 hover:bg-sky-100 text-sky-900 border border-sky-300 rounded-lg transition inline-flex items-center gap-1"
                  title={`IGN açık klasörünü aç (Hafta ${igsOrbitInfo.gpsWeek}) — Aranan CLK: ${igsOrbitInfo.clkName}`}
                >
                  <Download className="w-3 h-3 text-sky-700" />
                </a>
              )}
            </div>
            {igsOrbitInfo && !loadedClkFile && (
              <div className="text-[10px] text-slate-500 font-mono truncate" title={igsOrbitInfo.clkName}>
                Klasör: Hafta {igsOrbitInfo.gpsWeek} · Örn: {igsOrbitInfo.clkName}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Empty State */}
      {sortedStations.length === 0 ? (
        <div className="bg-white rounded-xl shadow-sm border border-dashed border-slate-300 p-12 text-center space-y-4">
          <div className="w-14 h-14 bg-sky-50 text-sky-600 rounded-full flex items-center justify-center mx-auto">
            <Radio className="w-7 h-7" />
          </div>
          <div className="space-y-1">
            <h3 className="text-base font-bold text-slate-800">Yüklü Nokta ve RINEX Verisi Bulunmuyor</h3>
            <p className="text-xs text-slate-500 max-w-xl mx-auto leading-relaxed">
              Ölçülerinize ait <code>.o, .g, .n</code> (gözlem ve navigasyon) dosyalarını yukarıdaki{' '}
              <strong>Rover RINEX (.o, .g, .n) Yükle</strong> veya <strong>TUSAGA RINEX (.o, .g, .n) Yükle</strong> butonlarından topluca seçip aktarabilirsiniz. Ardından <code>.SP3</code> yüklendiğinde SPP çözümü otomatik başlatılır.
            </p>
          </div>

          <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
            <label className="px-5 py-2.5 text-xs font-bold bg-sky-600 hover:bg-sky-700 text-white rounded-xl shadow-xs transition cursor-pointer inline-flex items-center gap-2">
              <Upload className="w-4 h-4" />
              <span>Rover RINEX (.o, .g, .n) Yükle</span>
              <input
                type="file"
                multiple
                accept=".o,.g,.n,.p,.l,.20o,.20g,.20n,.20p,.21o,.21g,.21n,.21p,.22o,.22g,.22n,.22p,.23o,.23g,.23n,.23p,.24o,.24g,.24n,.24p,.25o,.25g,.25n,.25p,.26o,.26g,.26n,.26p,.27o,.27g,.27n,.27p,.28o,.28g,.28n,.28p,.29o,.29g,.29n,.29p,.30o,.30g,.30n,.30p,.rnx,.crx,.obs,.nav"
                onChange={handleRoverUpload}
                className="hidden"
              />
            </label>
            <label className="px-5 py-2.5 text-xs font-bold bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl shadow-xs transition cursor-pointer inline-flex items-center gap-2">
              <ShieldCheck className="w-4 h-4" />
              <span>TUSAGA RINEX (.o, .g, .n) Yükle</span>
              <input
                type="file"
                multiple
                accept=".o,.g,.n,.p,.l,.20o,.20g,.20n,.20p,.21o,.21g,.21n,.21p,.22o,.22g,.22n,.22p,.23o,.23g,.23n,.23p,.24o,.24g,.24n,.24p,.25o,.25g,.25n,.25p,.26o,.26g,.26n,.26p,.27o,.27g,.27n,.27p,.28o,.28g,.28n,.28p,.29o,.29g,.29n,.29p,.30o,.30g,.30n,.30p,.rnx,.crx,.obs,.nav"
                onChange={handleTusagaUpload}
                className="hidden"
              />
            </label>
          </div>
        </div>
      ) : (
        <>
          {/* Full Width Station Table */}
          <div className="w-full bg-white rounded-xl shadow-sm border border-slate-200 p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <Radio className="w-4 h-4 text-sky-600" />
              <h3 className="text-sm font-bold text-slate-900">
                Gözlem ve İstasyon Listesi ({sortedStations.length} Nokta: {roverStations.length} Rover, {corsStations.length} CORS)
              </h3>
            </div>
            <div className="flex items-center gap-3 text-xs text-slate-500 font-medium flex-wrap">
              <button
                type="button"
                onClick={() => void handleRunBatchSpp(false)}
                disabled={isRunningSpp}
                className="px-3 py-1.5 text-[11px] font-bold bg-sky-50 hover:bg-sky-100 text-sky-800 border border-sky-300 rounded-lg transition cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
                title="Gerçek RINEX kod ölçümlerinden WLS SPP ile yaklaşık ECEF ve TM başlangıç koordinatı hesapla"
              >
                <Activity className="w-3.5 h-3.5 text-sky-600" />
                <span>{isRunningSpp ? 'SPP Hesaplanıyor...' : 'SPP Başlangıç Konumu Hesapla'}</span>
              </button>
              <span className="flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" /> TUSAGA Sabit
              </span>
              <span className="flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-full bg-sky-500" /> Dengelenecek Rover
              </span>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-center text-[11px] border-collapse border border-slate-300">
              <thead>
                <tr className="bg-slate-100 text-slate-800 font-semibold whitespace-nowrap">
                  <th className="py-2 px-1.5 text-center border border-slate-300">Nokta Adı</th>
                  <th className="py-2 px-1.5 text-center border border-slate-300">Nokta Tipi</th>
                  <th className="py-2 px-1.5 text-center border border-slate-300">Y (Sağa - m)</th>
                  <th className="py-2 px-1.5 text-center border border-slate-300">X (Yukarı - m)</th>
                  <th className="py-2 px-1.5 text-center border border-slate-300">Z (Elipsoid - m)</th>
                  <th className="py-2 px-1.5 text-center border border-slate-300">GNSS Anteni</th>
                  <th className="py-2 px-1.5 text-center border border-slate-300">ATX Durumu</th>
                  <th className="py-2 px-1.5 text-center border border-slate-300">Alet Yük. / Tipi</th>
                  <th className="py-2 px-1.5 text-center border border-slate-300">Süre &amp; Veri %</th>
                  <th className="py-2 px-1.5 text-center border border-slate-300">GPS Week Day</th>
                  <th className="py-2 px-1.5 text-center border border-slate-300">Başlangıç / Bitiş Zamanı</th>
                  <th className="py-2 px-1.5 text-center border border-slate-300">İşlem</th>
                </tr>
              </thead>
              <tbody>
                {sortedStations.map((st) => {
                  const isBase = (st.isFixed.x && st.isFixed.y && st.isFixed.z) || st.type === 'CORS';
                  const isCalibrated = isStationAntennaCalibrated(st);
                  const matchResult = findAntennaInCatalog(st.antenna?.model || st.antenna?.rawRinexModel || '');
                  const matchedCal = matchResult?.calibration || matchAntennaInNoaaCatalog(st.antenna?.model || '');
                  const durAssessment = classifyStationDuration(st, minSessionMinutes, recommendedSessionMinutes);
                  const antennaCode = getShortAntennaName(
                    matchedCal?.model || st.antenna?.model || st.antenna?.rawRinexModel
                  );

                  const gpsWeekDayStr = getGpsWeekDay(
                    st.occupation?.firstEpochDate || st.observationDateStr
                  );

                  return (
                    <tr
                      key={st.id}
                      className="bg-white hover:bg-slate-50/80 transition"
                    >
                      {/* 1. Nokta Adı */}
                      <td className="py-2 px-1.5 text-center border border-slate-200 whitespace-nowrap">
                        <div className="inline-flex items-center justify-center gap-1.5 font-bold font-mono">
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${
                              isBase ? 'bg-emerald-600' : 'bg-sky-600'
                            }`}
                          />
                          <span className={isBase ? 'text-emerald-700' : 'text-sky-700'}>
                            {st.name}
                          </span>
                        </div>
                      </td>

                      {/* 2. Nokta Tipi */}
                      <td className="py-2 px-1.5 text-center border border-slate-200 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => handleToggleFixed(st.id)}
                          className={`text-[11px] font-bold cursor-pointer hover:underline ${
                            isBase ? 'text-emerald-700' : 'text-sky-700'
                          }`}
                          title="Tıklandığında Sabit / Rover tipini değiştirir"
                        >
                          {isBase ? 'TUSAGA Sabit (Base)' : 'Ara Nokta (Rover)'}
                        </button>
                      </td>

                      {/* 3. Y (Sağa Değer) */}
                      <td className="py-2 px-1.5 text-center border border-slate-200 font-mono tabular-nums font-semibold text-slate-800 whitespace-nowrap">
                        {(st.projY || 0).toFixed(3)}
                      </td>

                      {/* 4. X (Yukarı Değer) */}
                      <td className="py-2 px-1.5 text-center border border-slate-200 font-mono tabular-nums font-semibold text-slate-800 whitespace-nowrap">
                        {(st.projX || 0).toFixed(3)}
                      </td>

                      {/* 5. Z (Elipsoidal Kot - Zemin) */}
                      <td className="py-2 px-1.5 text-center border border-slate-200 font-mono tabular-nums font-semibold text-slate-800 whitespace-nowrap">
                        {(st.h || 0).toFixed(3)}
                      </td>

                      {/* 6. GNSS Anteni */}
                      <td className="py-2 px-1.5 text-center border border-slate-200 whitespace-nowrap">
                        {!isCalibrated ? (
                          <div className="flex flex-col items-center gap-0.5">
                            <span
                              className="font-mono text-[11px] font-semibold text-slate-800 truncate max-w-[150px]"
                              title={st.antenna?.model || st.antenna?.rawRinexModel}
                            >
                              {antennaCode !== '-' ? antennaCode : (st.antenna?.model || st.antenna?.rawRinexModel || 'Tanımsız')}
                            </span>
                            <div className="inline-flex items-center justify-center gap-1.5 text-[10px] text-slate-600">
                              <span>ATX Eksik</span>
                              <span>·</span>
                              <label
                                className="underline hover:text-slate-900 cursor-pointer font-semibold"
                                title="Bu nokta için .atx kalibrasyon dosyası yükle"
                              >
                                <span>ATX Yükle</span>
                                <input
                                  type="file"
                                  accept=".atx,.txt,.atx.gz,.ATX,.TXT"
                                  onChange={(e) => handleSingleAtxUpload(st.id, e)}
                                  className="hidden"
                                />
                              </label>
                              <span>·</span>
                              <button
                                type="button"
                                onClick={() => handleOpenAntennaModalForStation(st.id)}
                                className="underline hover:text-slate-900 cursor-pointer font-semibold"
                              >
                                Katalog
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="inline-flex items-center justify-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleOpenAntennaModalForStation(st.id)}
                              className="font-mono text-[11px] font-semibold text-slate-800 hover:underline cursor-pointer"
                              title={`${matchedCal?.displayName || st.antenna?.model || antennaCode} — Anten modelini değiştir`}
                            >
                              {antennaCode}
                            </button>
                            <label
                              className="p-0.5 text-slate-500 hover:text-slate-800 cursor-pointer transition"
                              title="Farklı bir .atx anten kalibrasyon dosyası yükle"
                            >
                              <FileCode className="w-3 h-3" />
                              <input
                                type="file"
                                accept=".atx,.txt,.atx.gz,.ATX,.TXT"
                                onChange={(e) => handleSingleAtxUpload(st.id, e)}
                                className="hidden"
                              />
                            </label>
                          </div>
                        )}
                      </td>

                      {/* 6b. ATX Durumu */}
                      <td className="py-2 px-1.5 text-center border border-slate-200 whitespace-nowrap">
                        {(() => {
                          const rawKey = canonicalAntexKey(st.antenna?.rawRinexModel);
                          const modelKey = canonicalAntexKey(st.antenna?.model);
                          const matchedKey =
                            rawKey && loadedAtxTypes.has(rawKey)
                              ? rawKey
                              : modelKey && loadedAtxTypes.has(modelKey)
                              ? modelKey
                              : '';
                          const displayKey = rawKey || modelKey;
                          return matchedKey ? (
                            <span
                              className="text-[11px] font-semibold text-emerald-700"
                              title={`ANTEX eşleşti: "${matchedKey}"`}
                            >
                              ● ATX&apos;te var
                            </span>
                          ) : (
                            <span
                              className="text-[11px] font-semibold text-rose-700"
                              title={displayKey ? `ANTEX içinde bulunamadı: "${displayKey}"` : 'Anten tipi boş'}
                            >
                              ✖ ATX&apos;te yok
                            </span>
                          );
                        })()}
                      </td>

                      {/* 7. Alet Yüksekliği & Ölçü Tipi (Alt alta) */}
                      <td className="py-2 px-1.5 text-center border border-slate-200 font-mono text-slate-800 whitespace-nowrap">
                        <div className="flex flex-col items-center gap-0.5">
                          <span className="font-semibold">
                            {(st.antenna?.measuredHeight || 0).toFixed(3)} m
                          </span>
                          {isStationHeightTypeConfirmed(st) ? (
                            <span
                              className="text-[10px] font-sans text-slate-600"
                              title={
                                st.antenna?.heightTypeSource === 'RINEX_COMMENT'
                                  ? 'Anten ölçü türü RINEX verisinden otomatik olarak okundu'
                                  : 'Anten ölçü türü kullanıcı tarafından onaylandı'
                              }
                            >
                              {st.antenna?.heightType === 'slant' ? 'Eğik (Sehpa)' : 'Düşey (Pilye)'}
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleOpenEditModal(st)}
                              className="text-[10px] font-sans font-semibold text-slate-700 underline hover:text-slate-950 cursor-pointer"
                              title="RINEX verisinde ölçü türü tanımlı değil. Onaylamak için tıklayınız."
                            >
                              Onay Gerekli (Seç)
                            </button>
                          )}
                        </div>
                      </td>

                      {/* 8b. Süre & Veri % */}
                      <td className="py-2 px-1.5 text-center border border-slate-200 whitespace-nowrap">
                        <div className="flex flex-col items-center gap-0.5">
                          <span className="font-mono font-semibold text-slate-800">
                            {durAssessment.formattedDuration}
                          </span>
                          <span className="text-[10px] font-mono tabular-nums text-slate-500">
                            {st.occupation?.completenessPct !== undefined ? `%${st.occupation.completenessPct.toFixed(0)} veri` : '-'}
                            {st.occupation?.hasDualFreq !== undefined ? ` • ${st.occupation.hasDualFreq ? 'L1+L2' : 'Tek Fr'}` : ''}
                          </span>
                        </div>
                      </td>

                      {/* 9. GPS Week Day */}
                      <td className="py-2 px-1.5 text-center border border-slate-200 font-mono font-semibold text-slate-800 whitespace-nowrap">
                        {gpsWeekDayStr}
                      </td>

                      {/* 10. Başlangıç / Bitiş Zamanı (Alt alta) */}
                      <td className="py-2 px-1.5 text-center border border-slate-200 font-mono tabular-nums text-[10px] text-slate-700 whitespace-nowrap">
                        <div className="flex flex-col items-center gap-0.5 leading-tight">
                          <span title="Başlangıç Zamanı (GMT+00:00)">
                            {adjustDateStringToTimeZone(st.occupation?.firstEpochDate || st.observationDateStr, 'GMT+00:00')}
                          </span>
                          <span className="text-slate-500" title="Bitiş Zamanı (GMT+00:00)">
                            {adjustDateStringToTimeZone(st.occupation?.lastEpochDate, 'GMT+00:00')}
                          </span>
                        </div>
                      </td>

                      {/* 11. İşlem */}
                      <td className="py-2 px-1.5 text-center border border-slate-200 whitespace-nowrap">
                        <div className="inline-flex items-center justify-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleOpenEditModal(st)}
                            className="p-1 text-slate-600 hover:text-slate-900 cursor-pointer transition"
                            title="Alet yüksekliği ve ölçüm özelliklerini düzenle"
                            aria-label="Düzenle"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>

                          <button
                            type="button"
                            onClick={() => onDeleteStation(st.id)}
                            className="p-1 text-slate-500 hover:text-slate-900 cursor-pointer transition"
                            title="Noktayı Sil"
                            aria-label="Noktayı Sil"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
        </>
      )}

      {/* ========================================================================= */}
      {/* 2. STATION PROPERTIES EDIT POPUP MODAL */}
      {/* ========================================================================= */}
      {editStation && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-3 sm:p-4"
          onClick={() => setEditStation(null)}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl max-w-xl w-full max-h-[90vh] flex flex-col overflow-hidden animate-in fade-in duration-150"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="shrink-0 p-4 sm:p-5 border-b border-slate-200 bg-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2 min-w-0">
                <Edit2 className="w-5 h-5 text-sky-400 shrink-0" />
                <h3 className="font-bold text-sm sm:text-base truncate">
                  Nokta Özelliklerini Düzenle: {editStation.name}
                </h3>
              </div>
              <button
                type="button"
                aria-label="Kapat"
                onClick={() => setEditStation(null)}
                className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 space-y-4 text-xs">
              <div>
                <label className="block text-slate-700 font-bold mb-1">Nokta Adı / ID</label>
                <input
                  type="text"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-bold font-mono text-slate-900"
                />
              </div>

              {editStation.antenna?.heightTypeSource === 'RINEX_COMMENT' && (
                <div className="p-2.5 bg-sky-50 border border-sky-200 rounded-lg text-[11px] text-sky-900 flex items-start gap-2">
                  <Info className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <span className="font-semibold">Ölçü tipi RINEX başlığından otomatik okundu: </span>
                    <span className="font-mono text-[10px] break-all">
                      {editStation.antenna?.heightTypeEvidence || (editStation.antenna?.heightType === 'slant' ? 'Eğik' : 'Düşey')}
                    </span>
                  </div>
                </div>
              )}

              {!isStationHeightTypeConfirmed(editStation) && (
                <div className="p-3 bg-amber-50 border border-amber-300 rounded-lg text-[11px] text-amber-950 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                  <span>
                    RINEX başlığında bu istasyonun anten yüksekliği ölçü türü (Düşey / Eğik) belirtilmemiştir.
                    Lütfen aşağıdaki seçeneklerden doğru ölçü tipini seçip kaydederek onaylayınız.
                  </span>
                </div>
              )}

              <div>
                <label className="block text-slate-700 font-bold mb-1">
                  Yükseklik Ölçüm Tipi <span className="text-rose-600">*</span>
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setEditHeightType('vertical')}
                    className={`py-2 px-3 rounded-lg font-bold text-xs cursor-pointer border transition ${
                      editHeightType === 'vertical'
                        ? 'bg-sky-600 text-white border-sky-600 shadow-xs'
                        : 'bg-slate-50 text-slate-700 border-slate-300'
                    }`}
                  >
                    Düşey (Pilye / Jalon)
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditHeightType('slant')}
                    className={`py-2 px-3 rounded-lg font-bold text-xs cursor-pointer border transition ${
                      editHeightType === 'slant'
                        ? 'bg-amber-600 text-white border-amber-600 shadow-xs'
                        : 'bg-slate-50 text-slate-700 border-slate-300'
                    }`}
                  >
                    Eğik (Sehpa / Çentik)
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-slate-700 font-bold mb-1">
                  {editHeightType === 'slant' ? 'Ölçülen Eğik Alet Yüksekliği s (m)' : 'Ölçülen Düşey Alet Yüksekliği (m)'}
                </label>
                <input
                  type="number"
                  step="0.001"
                  value={editMeasuredH}
                  onChange={(e) => setEditMeasuredH(parseFloat(e.target.value) || 0)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-bold font-mono text-slate-900 text-sm"
                />
              </div>

              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div>
                  <label className="block text-slate-600 font-medium mb-1">
                    Anten Yarıçapı R (m) {editHeightType === 'slant' && <span className="text-amber-700 font-bold">*</span>}
                  </label>
                  <input
                    type="number"
                    step="0.001"
                    value={editRadius}
                    onChange={(e) => setEditRadius(parseFloat(e.target.value) || 0)}
                    disabled={editHeightType === 'vertical'}
                    className={`w-full px-2.5 py-1.5 border rounded font-mono ${
                      editHeightType === 'vertical' ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed' : 'bg-white border-slate-300'
                    }`}
                  />
                  {editHeightType === 'vertical' && (
                    <span className="text-[10px] text-slate-400 mt-0.5 block">Düşey ölçüde yarıçap kullanılmaz</span>
                  )}
                </div>
                <div>
                  <label className="block text-slate-600 font-medium mb-1">
                    {editHeightType === 'slant' ? 'Çentik Düşey Ofseti Δh (m)' : 'İlave Düşey Ofset (m)'}
                  </label>
                  <input
                    type="number"
                    step="0.001"
                    value={editOffset}
                    onChange={(e) => setEditOffset(parseFloat(e.target.value) || 0)}
                    disabled={editHeightType === 'vertical'}
                    className={`w-full px-2.5 py-1.5 border rounded font-mono ${
                      editHeightType === 'vertical' ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed' : 'bg-white border-slate-300'
                    }`}
                  />
                  <span className="text-[10px] text-slate-400 mt-0.5 block">
                    {editHeightType === 'vertical'
                      ? 'Düşeyde h_ARP = h_ölçü'
                      : 'Pozitif: çentik ARP düzleminin üzerinde'}
                  </span>
                </div>
              </div>

              {editHeightType === 'slant' && editMeasuredH > 0 && !isValidSlantAntennaHeight(editHeightType, editMeasuredH, editRadius) && (
                <div className="p-2.5 bg-rose-50 border border-rose-300 rounded-lg text-[11px] text-rose-900 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>
                    Geçersiz eğik ölçü: Eğik uzunluk s ({editMeasuredH.toFixed(4)} m), anten yarıçapından R ({editRadius.toFixed(4)} m) küçük olamaz.
                  </span>
                </div>
              )}

              {editHeightType === 'slant' && editStation.antenna?.calibrationSource === 'CUSTOM_ATX' && (
                <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-lg text-[10px] text-amber-900">
                  Not: IGS ANTEX (.atx) dosyaları fiziksel anten yarıçapı (R) ve çentik ofseti (Δh) içermez. Eğik ölçümde alıcı kataloğundaki gerçek R ve Δh değerlerini giriniz.
                </div>
              )}

              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div>
                  <label className="block text-slate-600 font-medium mb-1">Kuzey Eksantrisitesi ΔN (m)</label>
                  <input
                    type="number"
                    step="0.001"
                    value={editDeltaN}
                    onChange={(e) => setEditDeltaN(parseFloat(e.target.value) || 0)}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono bg-white"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 font-medium mb-1">Doğu Eksantrisitesi ΔE (m)</label>
                  <input
                    type="number"
                    step="0.001"
                    value={editDeltaE}
                    onChange={(e) => setEditDeltaE(parseFloat(e.target.value) || 0)}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono bg-white"
                  />
                </div>
              </div>

              {/* Antenna Calibration Status in Edit Modal */}
              {(() => {
                const isCalibrated = isStationAntennaCalibrated(editStation);

                return (
                  <div className={`p-3.5 rounded-xl border space-y-2 ${
                    isCalibrated
                      ? 'bg-emerald-50/70 border-emerald-300 text-emerald-950'
                      : 'bg-rose-50 border-2 border-rose-400 text-rose-950'
                  }`}>
                    <div className="flex items-center justify-between flex-wrap gap-2">
                      <div className="flex items-center gap-1.5 font-bold">
                        {isCalibrated ? (
                          <>
                            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                            <span>ANTEX Kalibrasyonlu Anten</span>
                          </>
                        ) : (
                          <>
                            <AlertTriangle className="w-4 h-4 text-rose-600" />
                            <span>ANTEX Kalibrasyonu Eksik (Baz Çözümü Engellendi)</span>
                          </>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <label className="px-2.5 py-1 bg-white hover:bg-slate-50 border border-slate-300 rounded text-[11px] font-bold text-slate-700 cursor-pointer shadow-2xs flex items-center gap-1">
                          <Upload className="w-3 h-3 text-sky-600" />
                          <span>ATX Yükle</span>
                          <input
                            type="file"
                            accept=".atx,.txt,.atx.gz,.ATX,.TXT"
                            onChange={(e) => {
                              handleSingleAtxUpload(editStation.id, e);
                              setEditStation(null);
                            }}
                            className="hidden"
                          />
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            const id = editStation.id;
                            setEditStation(null);
                            handleOpenAntennaModalForStation(id);
                          }}
                          className="px-2.5 py-1 bg-sky-600 hover:bg-sky-700 text-white rounded text-[11px] font-bold cursor-pointer shadow-2xs"
                        >
                          Katalogdan Seç
                        </button>
                      </div>
                    </div>
                    <div className="text-[11px] font-mono text-slate-600 flex items-center justify-between flex-wrap gap-2">
                      <span>Model: <strong className="text-slate-900">{editStation.antenna?.model || 'Tanımsız'}</strong></span>
                      {isCalibrated && (
                        <span>
                          PCO Up: <strong>L1: {(editStation.antenna?.pcoL1?.u ?? 0) >= 0 ? '+' : ''}{(editStation.antenna?.pcoL1?.u ?? 0).toFixed(1)} / L2: {(editStation.antenna?.pcoL2?.u ?? 0) >= 0 ? '+' : ''}{(editStation.antenna?.pcoL2?.u ?? 0).toFixed(1)} mm</strong>
                        </span>
                      )}
                    </div>
                  </div>
                );
              })()}

              {/* Calculated ARP & APC Height Preview strictly conforming to IGS ANTEX 1.4 Section 3 */}
              {(() => {
                const isSlant = editHeightType === 'slant';
                const p1 = editStation?.antenna?.pcoL1 || { n: 0, e: 0, u: 0 };
                const p2 = editStation?.antenna?.pcoL2 || { n: 0, e: 0, u: 0 };
                const apcCalc = calculateAntennaPhaseCenterHeight(
                  editHeightType,
                  editMeasuredH,
                  editRadius,
                  isSlant ? editOffset : 0,
                  p1.u,
                  p2.u,
                  'L3'
                );
                const f1Sq = 1575.42 * 1575.42;
                const f2Sq = 1227.60 * 1227.60;
                const c1 = f1Sq / (f1Sq - f2Sq);
                const c2 = f2Sq / (f1Sq - f2Sq);
                const pcoL3_N = c1 * p1.n - c2 * p2.n;
                const pcoL3_E = c1 * p1.e - c2 * p2.e;
                const fmtSigned = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}`;

                return (
                  <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5 text-xs">
                    <div className="flex items-center justify-between pb-2 border-b border-slate-200">
                      <div>
                        <span className="font-bold text-slate-800 block">1. Düşey ARP Yüksekliği (h_ARP):</span>
                        <span className="text-[10px] text-slate-500 font-mono">
                          {isSlant ? '√(s² - R²) - Δh_çentik' : 'Doğrudan Düşey (Pilye / Jalon)'}
                        </span>
                      </div>
                      <span className="font-mono text-sm font-extrabold text-slate-900 bg-white px-2 py-0.5 rounded border border-slate-200">
                        {apcCalc.isSlantValid ? `${apcCalc.hArp.toFixed(4)} m` : 'Geçersiz (s < R)'}
                      </span>
                    </div>

                    <div className="space-y-1.5 text-[11px]">
                      <div className="font-bold text-slate-700 flex items-center justify-between">
                        <span>2. IGS ANTEX 1.4 Faz Merkezi Yükseklikleri (h_APC = h_ARP + PCO_Up):</span>
                      </div>

                      {/* L1 (G01) */}
                      <div className="flex items-center justify-between pl-2 font-mono gap-2">
                        <span className="text-slate-600 font-sans">
                          • L1 (G01) [PCO N/E/Up: {fmtSigned(p1.n)} / {fmtSigned(p1.e)} / {fmtSigned(apcCalc.pcoL1_Up_mm)} mm]:
                        </span>
                        <span className="font-bold text-sky-800 shrink-0">
                          {apcCalc.hApcL1.toFixed(4)} m
                        </span>
                      </div>

                      {/* L2 (G02) */}
                      <div className="flex items-center justify-between pl-2 font-mono gap-2">
                        <span className="text-slate-600 font-sans">
                          • L2 (G02) [PCO N/E/Up: {fmtSigned(p2.n)} / {fmtSigned(p2.e)} / {fmtSigned(apcCalc.pcoL2_Up_mm)} mm]:
                        </span>
                        <span className="font-bold text-indigo-800 shrink-0">
                          {apcCalc.hApcL2.toFixed(4)} m
                        </span>
                      </div>

                      {/* L3 / LC Ionosphere-Free */}
                      <div className="flex items-center justify-between pl-2 font-mono bg-emerald-50/80 p-1.5 rounded border border-emerald-200 gap-2">
                        <span className="text-emerald-900 font-sans font-semibold">
                          • LC / L3 (İyonosfersiz) [PCO N/E/Up: {fmtSigned(pcoL3_N)} / {fmtSigned(pcoL3_E)} / {fmtSigned(apcCalc.pcoL3_Up_mm)} mm]:
                        </span>
                        <span className="font-bold text-emerald-800 text-xs shrink-0">
                          {apcCalc.hApcL3.toFixed(4)} m
                        </span>
                      </div>
                    </div>

                    <p className="text-[10px] text-slate-500 leading-tight pt-1 border-t border-slate-200">
                      * <strong>IGS ANTEX 1.4 (Bölüm 3)</strong> standardına göre ortalama faz merkezi konumu:
                      <span className="font-mono text-purple-700"> r_APC = r_ARP + PCO</span> (Kuzey, Doğu, Yukarı) ve varsa yatay eksantrisite (<span className="font-mono">ΔN={editDeltaN.toFixed(3)} m, ΔE={editDeltaE.toFixed(3)} m</span>) ile hesaplanır.
                    </p>
                  </div>
                );
              })()}
            </div>

            {/* Modal Footer */}
            <div className="shrink-0 p-4 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditStation(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-100 font-semibold cursor-pointer"
              >
                İptal
              </button>
              <button
                type="button"
                onClick={handleSaveEditModal}
                disabled={!isValidSlantAntennaHeight(editHeightType, editMeasuredH, editRadius)}
                className="px-5 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white font-bold shadow-sm transition cursor-pointer flex items-center gap-1.5"
              >
                <Save className="w-4 h-4" />
                <span>{isStationHeightTypeConfirmed(editStation) ? 'Değişiklikleri Kaydet' : 'Ölçü Türünü Onayla ve Kaydet'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* 4. SHARED NOAA / IGS ANTENNA CATALOG MODAL */}
      {/* ========================================================================= */}
      <AntennaCatalogModal
        isOpen={isAntennaModalOpen}
        onClose={() => setIsAntennaModalOpen(false)}
        onShowToast={(msg) => setUploadFeedback(msg)}
        assignTargetStation={antennaModalStationId ? stations[antennaModalStationId] || null : null}
        onSelectAntennaForStation={(ant) => {
          if (antennaModalStationId) {
            handleSelectNoaaAntenna(antennaModalStationId, ant);
          }
        }}
        stations={stations}
        onAfterAtxImport={(res) => {
          setCatalogVersion((v) => v + 1);
          if (res.savedAtxNames.length > 0 && onAtxFilesSaved) {
            onAtxFilesSaved(res.savedAtxNames);
          }
          if (Object.keys(res.updatedStations).length > 0) {
            if (onUpdateStationsBatch) {
              onUpdateStationsBatch(res.updatedStations);
            } else {
              Object.values(res.updatedStations).forEach(onUpdateStation);
            }
          }
        }}
      />

      {/* ========================================================================= */}
      {/* 5. KALİTE KONTROL (QC) & GNSS GÖRÜNTÜLEME MODAL PENCERESİ */}
      {/* ========================================================================= */}
      {isQcModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/65 backdrop-blur-xs p-3 sm:p-5"
          onClick={() => setIsQcModalOpen(false)}
        >
          <div
            className="bg-slate-50 rounded-2xl shadow-2xl max-w-7xl w-full max-h-[92vh] flex flex-col overflow-hidden border border-slate-200 animate-in fade-in duration-150"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="px-5 py-4 border-b border-slate-800 bg-slate-900 text-white flex items-center justify-between shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-indigo-600/30 border border-indigo-400/40 flex items-center justify-center shrink-0">
                  <Compass className="w-5 h-5 text-indigo-300" />
                </div>
                <div>
                  <h3 className="font-bold text-sm sm:text-base text-white">
                    Oturum zaman çizelgeleri (Occupation View)
                  </h3>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    İstasyon ve uydu gözlem oturumlarının zaman çizelgesi
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setIsQcModalOpen(false)}
                className="text-slate-300 hover:text-white px-2.5 py-1.5 rounded-lg hover:bg-slate-800 cursor-pointer flex items-center gap-1.5 text-xs font-semibold transition"
                title="Kapat (Esc)"
              >
                <X className="w-4 h-4" />
                <span className="hidden sm:inline">Kapat</span>
              </button>
            </div>

            {/* Modal Content */}
            <div className="p-4 sm:p-5 overflow-y-auto flex-1 custom-scrollbar">
              <QcSkyplotTab
                stations={stations}
                baselines={baselines}
                timeZone={timeZone || 'GMT+00:00'}
                elevationMask={elevationMask}
                ephemerisMap={ephemerisMap}
                sp3Orbit={sp3Orbit}
                selectedStationId={qcSelectedStationId}
                onSelectStation={setQcSelectedStationId}
                onOpenRinexModal={() => setIsQcModalOpen(false)}
                isModal={true}
              />
            </div>
          </div>
        </div>
      )}

    </div>
  );
};
