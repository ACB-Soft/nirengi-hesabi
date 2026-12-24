/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * TUREF / ITRF96 GNSS Post-Processing ve 3D Ağ Dengeleme Uygulaması
 * Conforming to Topcon Tools, Leica Infinity & Trimble Business Center (TBC) architecture.
 */

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  JobConfig,
  Station,
  BaselineVector,
  LoopClosure,
  AdjustmentResult,
  IgsSp3File,
  IgsClkFile,
  WorkerProgressMessage,
} from './types/gnss';
import {
  DEFAULT_CONFIG,
  calculateLoopClosures,
  perform3DNetworkAdjustment,
  ecefToGeodetic,
} from './utils/geodesy';
import type { CRSSystem } from './types/gnss';

const DEFAULT_SURVEYOR_STORAGE_KEY = 'nirengi_default_surveyor_v1';

function loadSavedSurveyor(): string {
  try {
    return localStorage.getItem(DEFAULT_SURVEYOR_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

function persistSurveyor(name: string): void {
  try {
    localStorage.setItem(DEFAULT_SURVEYOR_STORAGE_KEY, name);
  } catch {
    // ignore storage errors
  }
}

function detectTurefTmFromEcef(x: number, y: number, z: number): { crsSystem: CRSSystem; dom: number } | null {
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
  if (Math.hypot(x, y, z) < 6.0e6) return null;
  const { lon } = ecefToGeodetic(x, y, z);
  if (!Number.isFinite(lon) || lon < 24.5 || lon > 45.5) return null;
  const dom = Math.min(42, Math.max(27, Math.round(lon / 3) * 3));
  return { crsSystem: `TUREF-TM${dom}` as CRSSystem, dom };
}
import {
  batchProcessNetworkBaselinesRtklib,
  RtklibNetworkFailure,
} from './rtklib';
import rtklibLicenseText from './rtklib/LICENSE-RTKLIB.txt?raw';
import {
  BroadcastEphemeris,
  IonoParameters,
  Sp3OrbitData,
  parseRinexNavDetailed,
  mergeEphemerisMaps,
  parseFullSp3File,
  parseIgsClkSummary,
} from './utils/rinexNavParser';
import {
  saveRinexFileToOpfs,
  loadRinexFileFromOpfs,
  loadAtxFileFromOpfs,
  loadSp3FileFromOpfs,
  deleteSp3FileFromOpfs,
  loadClkFileFromOpfs,
  deleteClkFileFromOpfs,
  listRinexFilesInOpfs,
  listSp3FilesInOpfs,
  listClkFilesInOpfs,
  listAtxFilesInOpfs,
} from './utils/opfsStorage';
import {
  getUnconfirmedHeightTypeStations,
  importAtxFilesToCatalogAndStations,
  parseAntexContent,
  saveMultipleCustomAntennas,
} from './utils/antennaCatalogManager';
import {
  getBlockedDurationStations,
} from './utils/gnssQcGates';
import {
  prepareMergedAtxFileForRtklib,
  prepareStationsForRtklib,
} from './utils/antexMerger';
import { ImportArchiveResult } from './utils/projectArchiveManager';

import { StationsAntennaTab } from './components/StationsAntennaTab';
import { BaselinesTab } from './components/BaselinesTab';
import { LoopClosureTab } from './components/LoopClosureTab';
import { AdjustmentTab } from './components/AdjustmentTab';
import { ReportExportTab } from './components/ReportExportTab';
import { HomeTab } from './components/HomeTab';
import { PWAInstallButton } from './components/PwaControls';
import {
  SavedProject,
  ProjectNavFileRef,
  getSavedProjects,
  saveProjectToStorage,
  updateProjectNameInStorage,
  deleteProjectFromStorage,
  saveActiveSession,
  getActiveSession,
  clearActiveSession,
  ActiveSessionData,
} from './utils/projectStorage';

import {
  Home,
  Radio,
  Share2,
  RotateCcw,
  Sliders,
  FileText,
  CheckCircle2,
  Save,
  ChevronLeft,
  ChevronRight,
  AlertTriangle,
  Info,
  X,
  Lock,
} from 'lucide-react';

type TabKey =
  | 'home'
  | 'stations'
  | 'baselines'
  | 'loops'
  | 'free_adjustment'
  | 'report';

const WORKFLOW_STEPS: { id: TabKey; title: string; subtitle: string }[] = [
  { id: 'home', title: 'Anasayfa', subtitle: 'Proje oluşturma, açma ve genel durum' },
  { id: 'stations', title: 'İstasyonlar & RINEX', subtitle: 'GNSS istasyonları, RINEX gözlemleri, anten parametreleri ve kalite kontrol (QC)' },
  { id: 'baselines', title: 'Baz Çözümleri', subtitle: 'Statik çift fark bağıl baz çözümleri ve kovaryanslar' },
  { id: 'loops', title: 'Döngü Kapanmaları', subtitle: 'Bağımsız üçgen kapanışları ve bağıl tolerans kontrolü' },
  { id: 'free_adjustment', title: 'Serbest Dengeleme', subtitle: '3D Gauss-Markov serbest ağ dengelemesi ve Baarda kaba hata denetimi' },
  { id: 'report', title: 'Raporlama & Dışa Aktar', subtitle: 'Dengeleme hesap raporu (PDF ve HTML)' },
];

export default function App() {
  const initialSession = useMemo(() => getActiveSession(), []);

  const initialHasProject = useMemo(() => {
    if (!initialSession) return false;
    return (
      Object.keys(initialSession.stations || {}).length > 0 ||
      (initialSession.baselines || []).length > 0 ||
      (initialSession.navFiles || []).length > 0 ||
      !!initialSession.loadedSp3File ||
      !!initialSession.loadedClkFile ||
      !!initialSession.adjustmentResult
    );
  }, [initialSession]);

  const [hasActiveProject, setHasActiveProject] = useState<boolean>(initialHasProject);
  const [isLeaveProjectModalOpen, setIsLeaveProjectModalOpen] = useState<boolean>(false);

  const [activeTab, setActiveTab] = useState<TabKey>(() => {
    if (!initialHasProject) return 'home';
    if (initialSession?.activeTab && WORKFLOW_STEPS.some((s) => s.id === initialSession.activeTab)) {
      return initialSession.activeTab as TabKey;
    }
    if (initialSession && Object.keys(initialSession.stations || {}).length > 0) {
      return 'stations';
    }
    return 'home';
  });

  // Saved Projects & Persistence
  const [savedProjects, setSavedProjects] = useState<SavedProject[]>(() => getSavedProjects());
  const [currentProjectId, setCurrentProjectId] = useState<string>(
    () => (initialHasProject && initialSession?.projectId) || ('project-' + Date.now())
  );

  // Job Configurations
  const [config, setConfig] = useState<JobConfig>(() => {
    const savedSurveyor = loadSavedSurveyor();
    if (initialSession?.config) {
      return {
        ...initialSession.config,
        angleUnit: 'Gon',
        surveyor: initialSession.config.surveyor || savedSurveyor || DEFAULT_CONFIG.surveyor,
      };
    }
    return {
      ...DEFAULT_CONFIG,
      angleUnit: 'Gon',
      surveyor: savedSurveyor || DEFAULT_CONFIG.surveyor,
    };
  });
  const configRef = React.useRef<JobConfig>(config);
  configRef.current = config;

  const handleChangeConfig = (newConfig: JobConfig) => {
    const normalized: JobConfig = {
      ...newConfig,
      angleUnit: 'Gon',
    };
    if (normalized.surveyor !== configRef.current.surveyor) {
      persistSurveyor(normalized.surveyor);
    }
    configRef.current = normalized;
    setConfig(normalized);
  };

  const handleResetConfigDefaults = () => {
    const keptSurveyor = loadSavedSurveyor() || configRef.current.surveyor || DEFAULT_CONFIG.surveyor;
    const next: JobConfig = {
      ...DEFAULT_CONFIG,
      projectName: configRef.current.projectName,
      surveyor: keptSurveyor,
    };
    configRef.current = next;
    setConfig(next);
  };

  // Network Elements
  const [stations, setStations] = useState<Record<string, Station>>(() => initialSession?.stations || {});
  const [baselines, setBaselines] = useState<BaselineVector[]>(() => initialSession?.baselines || []);

  // Analysis Results
  const [loopClosures, setLoopClosures] = useState<LoopClosure[]>(() => initialSession?.loopClosures || []);
  const [adjustmentResult, setAdjustmentResult] = useState<AdjustmentResult | null>(
    () => initialSession?.adjustmentResult || null
  );

  // Native GNSS Worker Engine, SP3, Broadcast Ephemeris & Archive Assets
  const [ephemerisMap, setEphemerisMap] = useState<Record<string, BroadcastEphemeris[]>>({});
  const [loadedNavFiles, setLoadedNavFiles] = useState<string[]>(
    () => (initialSession?.navFiles || []).map((r: ProjectNavFileRef) => r.fileName)
  );
  const [navFileRefs, setNavFileRefs] = useState<ProjectNavFileRef[]>(() => initialSession?.navFiles || []);
  const [sp3Orbit, setSp3Orbit] = useState<Sp3OrbitData | null>(null);
  const [loadedSp3File, setLoadedSp3File] = useState<IgsSp3File | null>(() => initialSession?.loadedSp3File || null);
  const [loadedClkFile, setLoadedClkFile] = useState<IgsClkFile | null>(() => initialSession?.loadedClkFile || null);
  const [uploadedAtxFiles, setUploadedAtxFiles] = useState<string[]>(() => initialSession?.uploadedAtxFiles || []);
  const [ionoParams, setIonoParams] = useState<IonoParameters | undefined>(undefined);
  const [isWorkerProcessing, setIsWorkerProcessing] = useState<boolean>(false);
  const [workerProgress, setWorkerProgress] = useState<WorkerProgressMessage | null>(null);
  const [baselineFailures, setBaselineFailures] = useState<RtklibNetworkFailure[]>([]);
  const [isAboutModalOpen, setIsAboutModalOpen] = useState<boolean>(false);

  const [isLoading, setIsLoading] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage(null);
    }, 2800);
  };

  useEffect(() => {
    document.title = 'Nirengi Hesabı';
    try {
      if (window.top && window.top !== window) {
        window.top.document.title = 'Nirengi Hesabı';
      }
    } catch {
      // Safe iframe guard
    }
  }, []);

  // Recalculate Loops
  const handleRecalculateLoops = useCallback(() => {
    if (Object.keys(stations).length < 2 || baselines.length === 0) {
      showToast('Döngü analizi için önce Baz Çözümleri adımında gerçek RINEX baz vektörlerini hesaplayınız.');
      return;
    }
    const loops = calculateLoopClosures(
      stations,
      baselines,
      config.loopToleranceBaseMm,
      config.loopTolerancePpm,
      config.horizontalTolerance,
      config.verticalTolerance
    );
    setLoopClosures(loops);
    showToast(`Topoloji analiz edildi: ${loops.length} bağımsız döngü tespit edildi.`);
  }, [stations, baselines, config]);

  // Run 3D Network Adjustment (Inner-Constraint Free Network Adjustment / Trace Minimization)
  const handleRunAdjustment = useCallback(() => {
    if (Object.keys(stations).length < 2 || baselines.length === 0) {
      showToast('Dengeleme hesabı için önce Baz Çözümleri adımında gerçek RINEX baz vektörlerini hesaplayınız.');
      return;
    }
    const unconfirmedHeights = getUnconfirmedHeightTypeStations(stations);
    if (unconfirmedHeights.length > 0) {
      showToast(
        `Dengeleme engellendi: ${unconfirmedHeights.map((s) => s.name).join(', ')} noktalarında anten ölçü türü (Düşey/Eğik) onaylanmamıştır.`
      );
      return;
    }
    const minMin = config.minSessionMinutes ?? 60;
    const blockedDuration = getBlockedDurationStations(stations, minMin);
    if (blockedDuration.length > 0) {
      showToast(
        `Dengeleme engellendi: ${blockedDuration.map((s) => s.name).join(', ')} noktalarının gözlem süresi ${minMin} dakikanın altındadır.`
      );
      return;
    }
    setIsLoading(true);
    setTimeout(() => {
      try {
        const res = perform3DNetworkAdjustment(stations, baselines, 'unconstrained', config);
        setAdjustmentResult(res);

        if (res) {
          setStations((prev) => ({
            ...prev,
            ...res.stations,
          }));
          const planeUwe = res.planeStats?.uwe ?? res.sigma0Aposteriori;
          const heightUwe = res.heightStats?.uwe ?? res.sigma0Aposteriori;
          showToast(
            `Plane + Height (2D+1D) Serbest Ağ Dengelemesi tamamlandı! Plane UWE: ${planeUwe.toFixed(4)} · Height UWE: ${heightUwe.toFixed(4)}`
          );
        } else {
          showToast('Dengeleme için ağ bağlantısını ve aktif bazları kontrol ediniz.');
        }
      } catch (err) {
        console.error('Adjustment execution error:', err);
        showToast('Dengeleme hesabı sırasında bir hata oluştu.');
      } finally {
        setIsLoading(false);
      }
    }, 150);
  }, [stations, baselines, config]);

  // Exclude Outliers and Re-adjust
  const handleExcludeOutliersAndReAdjust = (outlierIds: string[]) => {
    const updated = baselines.map((b) => ({
      ...b,
      excluded: outlierIds.includes(b.id) ? true : b.excluded,
    }));
    setBaselines(updated);

    // Recompute loops & adjustment
    const loops = calculateLoopClosures(
      stations,
      updated,
      config.loopToleranceBaseMm,
      config.loopTolerancePpm,
      config.horizontalTolerance,
      config.verticalTolerance
    );
    setLoopClosures(loops);

    const res = perform3DNetworkAdjustment(stations, updated, 'unconstrained', config);
    setAdjustmentResult(res);
    if (res) {
      setStations((prev) => ({
        ...prev,
        ...res.stations,
      }));
    }
    showToast(`${outlierIds.length} adet kaba hatalı baz elendi ve ağ yeniden dengelendi.`);
  };

  // Station Handlers
  const handleUpdateStation = (st: Station) => {
    const next = { ...stations, [st.id]: st };
    setStations(next);
  };

  const handleAddStation = (st: Station) => {
    const curCfg = configRef.current;
    if (!curCfg.crsManuallySelected && !curCfg.tmAutoDetected) {
      const detected = detectTurefTmFromEcef(st.x, st.y, st.z);
      if (detected) {
        const nextCfg: JobConfig = {
          ...curCfg,
          crsSystem: detected.crsSystem,
          dom: detected.dom,
          tmAutoDetected: true,
        };
        configRef.current = nextCfg;
        setConfig(nextCfg);
        showToast(
          `Konuma göre TM dilimi otomatik seçildi: ${detected.crsSystem} (DOM ${detected.dom}°)`
        );
      }
    }
    setStations((prev) => ({ ...prev, [st.id]: st }));
  };

  const handleDeleteStation = (id: string) => {
    setStations((prev) => {
      const copy = { ...prev };
      delete copy[id];
      return copy;
    });
    // Remove connected baselines
    setBaselines((prev) => prev.filter((b) => b.fromId !== id && b.toId !== id));
  };

  const handleClearAllStations = () => {
    setStations({});
    setBaselines([]);
    setLoopClosures([]);
    setAdjustmentResult(null);
    clearActiveSession();
    showToast('Tüm noktalar ve bazlar temizlendi.');
  };

  const executeRealNetworkBaselines = async () => {
    const stationList = Object.values(stations);
    if (stationList.length < 2) {
      showToast('Baz çözümü için ağda en az 2 istasyon bulunmalıdır.');
      return;
    }
    const unconfirmedHeights = getUnconfirmedHeightTypeStations(stations);
    if (unconfirmedHeights.length > 0) {
      showToast(
        `Baz çözümü engellendi: ${unconfirmedHeights.map((s) => s.name).join(', ')} noktalarında anten ölçü türü (Düşey/Eğik) onaylanmamıştır.`
      );
      return;
    }
    const minMin = config.minSessionMinutes ?? 60;
    const blockedDuration = getBlockedDurationStations(stations, minMin);
    if (blockedDuration.length > 0) {
      showToast(
        `Baz çözümü engellendi: ${blockedDuration.map((s) => s.name).join(', ')} noktalarında gözlem süresi ${minMin} dk altındadır.`
      );
      return;
    }
    if (loadedNavFiles.length === 0) {
      showToast('Baz çözümü için en az bir RINEX navigasyon (.nav/.n/.g) dosyası yükleyiniz.');
      return;
    }
    setIsWorkerProcessing(true);
    setWorkerProgress(null);
    setBaselineFailures([]);
    try {
      const mergedAtx = await prepareMergedAtxFileForRtklib(uploadedAtxFiles);
      if (!mergedAtx.atxFileName) {
        showToast('Baz çözümü için IGS ANTEX (igs20.atx) dosyası yükleyin.');
        return;
      }
      if (mergedAtx.usedFiles.length > 0) {
        setUploadedAtxFiles((prev) => Array.from(new Set([...mergedAtx.usedFiles, ...prev])));
      }
      const rtkStations = prepareStationsForRtklib(stations);
      const { baselines: solved, failures } = await batchProcessNetworkBaselinesRtklib(
        rtkStations,
        {
          navFileNames: loadedNavFiles,
          sp3FileNames: loadedSp3File ? [loadedSp3File.fileName] : [],
          clkFileNames: loadedClkFile ? [loadedClkFile.fileName] : [],
          atxFileName: mergedAtx.atxFileName,
          elevationMaskDeg: config.elevationMask,
          systems:
            config.satelliteSystems === 'GPS Only'
              ? { gps: true }
              : { gps: true, galileo: true },
          frequency: config.satelliteSystems === 'GPS Only' ? 'l1' : 'l1+l2',
          minSessionMinutes: minMin,
          longBaselineKm: config.zwdThresholdKm ?? 15,
          solidEarthTide: config.enableSolidEarthTide ?? true,
          intervalSec: 30,
        },
        (p) =>
          setWorkerProgress({
            type: 'PROGRESS',
            currentIdx: p.index + (p.result ? 1 : 0),
            totalJobs: p.total,
            percent: Math.round(((p.index + (p.result ? 1 : 0)) / p.total) * 100),
            currentBaselineId: p.id,
            fromName: p.fromName,
            toName: p.toName,
            status: p.result?.ok ? p.result.status : 'FLOAT',
            ratio: p.result?.ok ? p.result.ratio : 0,
          })
      );
      setBaselines(solved);
      setBaselineFailures(failures);
      const loops = calculateLoopClosures(
        stations,
        solved,
        config.loopToleranceBaseMm,
        config.loopTolerancePpm,
        config.horizontalTolerance,
        config.verticalTolerance
      );
      setLoopClosures(loops);
      const fixCount = solved.filter((b) => b.solutionType === 'FIX').length;
      if (failures.length > 0) {
        const failSummary = failures
          .slice(0, 2)
          .map((f) => `${f.id} (${f.fromName}→${f.toName}: ${f.error})`)
          .join(' | ');
        showToast(
          `${solved.length} baz çözüldü (${fixCount} FIX), ${failures.length} baz çözülemedi: ${failSummary}`
        );
      } else {
        showToast(
          `${solved.length} baz vektörü RTKLIB-EX 2.5.1 (WASM) ile hesaplandı (${fixCount} FIX, ${solved.length - fixCount} FLOAT).`
        );
      }
    } catch (err: any) {
      console.error('Baseline solver error:', err);
      showToast(`Baz çözümü hatası: ${err?.message || err}`);
    } finally {
      setIsWorkerProcessing(false);
      setWorkerProgress(null);
    }
  };

  const handleGenerateBaselinesFromPoints = () => {
    void executeRealNetworkBaselines();
  };

  // Baseline Handlers
  const handleUpdateBaseline = (b: BaselineVector) => {
    setBaselines((prev) => prev.map((x) => (x.id === b.id ? b : x)));
  };

  const handleAddBaseline = (b: BaselineVector) => {
    setBaselines((prev) => [...prev, b]);
  };

  const handleDeleteBaseline = (id: string) => {
    setBaselines((prev) => prev.filter((b) => b.id !== id));
  };

  const handleRunRtklibSimulation = () => {
    void executeRealNetworkBaselines();
  };

  const mergeNavRefs = useCallback(
    (prev: ProjectNavFileRef[], incoming: ProjectNavFileRef[]): ProjectNavFileRef[] => {
      const map = new Map<string, ProjectNavFileRef>();
      for (const item of prev) map.set(item.fileName, item);
      for (const item of incoming) {
        const existing = map.get(item.fileName);
        if (!existing || (existing.role === 'shared' && item.role !== 'shared')) {
          map.set(item.fileName, item);
        }
      }
      return Array.from(map.values());
    },
    []
  );

  const inferNavRoleFromStations = useCallback(
    (fileName: string): 'rover' | 'base' | 'shared' => {
      const stem = fileName.replace(/\.[^.]+$/, '').toUpperCase();
      const prefix = fileName.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 4);
      let matchesBase = false;
      let matchesRover = false;
      for (const st of Object.values(stations)) {
        const obsName = st.opfsFileName || st.occupation?.fileName || '';
        const obsStem = obsName.replace(/\.[^.]+$/, '').toUpperCase();
        const obsPrefix = (obsName || st.name).replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 4);
        const hit = (stem && obsStem && stem === obsStem) || (prefix && obsPrefix && prefix === obsPrefix);
        if (hit) {
          if (st.type === 'CORS' || (st.isFixed?.x && st.isFixed?.y && st.isFixed?.z)) {
            matchesBase = true;
          } else {
            matchesRover = true;
          }
        }
      }
      if (matchesBase && !matchesRover) return 'base';
      if (matchesRover && !matchesBase) return 'rover';
      return 'shared';
    },
    [stations]
  );

  const handleUploadNavFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    try {
      let merged = ephemerisMap;
      let latestIono = ionoParams;
      let totalLoadedFiles = 0;
      const uploadedNames: string[] = [];
      const uploadedRefs: ProjectNavFileRef[] = [];

      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const text = await file.text();
        const detailed = parseRinexNavDetailed(text);
        if (Object.keys(detailed.satellites).length > 0) {
          await saveRinexFileToOpfs(file).catch(() => {});
          merged = mergeEphemerisMaps(merged, detailed.satellites);
          totalLoadedFiles++;
          uploadedNames.push(file.name);
          uploadedRefs.push({
            fileName: file.name,
            role: inferNavRoleFromStations(file.name),
          });
        }
        if (detailed.iono?.alpha && detailed.iono?.beta) {
          latestIono = detailed.iono;
        }
      }

      const satCount = Object.keys(merged).length;
      if (totalLoadedFiles > 0 && satCount > 0) {
        setEphemerisMap(merged);
        if (latestIono) setIonoParams(latestIono);
        setLoadedNavFiles((prev) => Array.from(new Set([...prev, ...uploadedNames])));
        setNavFileRefs((prev) => mergeNavRefs(prev, uploadedRefs));
        showToast(
          `${totalLoadedFiles} RINEX Navigasyon dosyası birleştirildi: Toplam ${satCount} GNSS uydusu aktif (GPS/GLONASS/Galileo).`
        );
      } else {
        showToast('Geçerli bir GPS, GLONASS veya Galileo navigasyon efemerisi bulunamadı.');
      }
    } catch (err: any) {
      showToast(`Nav dosyası okuma hatası: ${err?.message || err}`);
    }
    e.target.value = '';
  };

  const handleNavFilesParsed = useCallback(
    (
      newSats: Record<string, BroadcastEphemeris[]>,
      newIono?: IonoParameters,
      fileNames: string[] = [],
      refs: ProjectNavFileRef[] = []
    ) => {
      if (Object.keys(newSats).length > 0) {
        setEphemerisMap((prev) => mergeEphemerisMaps(prev, newSats));
      }
      if (newIono?.alpha && newIono?.beta) {
        setIonoParams(newIono);
      }
      if (fileNames.length > 0) {
        setLoadedNavFiles((prev) => Array.from(new Set([...prev, ...fileNames])));
      }
      if (refs.length > 0) {
        setNavFileRefs((prev) => mergeNavRefs(prev, refs));
      } else if (fileNames.length > 0) {
        setNavFileRefs((prev) =>
          mergeNavRefs(
            prev,
            fileNames.map((fn) => ({ fileName: fn, role: 'shared' }))
          )
        );
      }
    },
    [mergeNavRefs]
  );

  const handleAtxFilesSaved = useCallback((fileNames: string[]) => {
    if (fileNames.length > 0) {
      setUploadedAtxFiles((prev) => Array.from(new Set([...prev, ...fileNames])));
    }
  }, []);

  const handleSp3Loaded = (sp3Data: Sp3OrbitData) => {
    setSp3Orbit(sp3Data);
    setLoadedSp3File(sp3Data.summary);
    showToast(
      `IGS Hassas Yörünge (.SP3) yüklendi: ${sp3Data.summary.fileName} (${sp3Data.summary.satelliteCount} uydu, ${sp3Data.summary.epochCount} epok)`
    );
  };

  const handleSp3Removed = async () => {
    const fileName = loadedSp3File?.fileName;
    setSp3Orbit(null);
    setLoadedSp3File(null);
    try {
      const existing = await listSp3FilesInOpfs();
      const targets = new Set<string>(existing);
      if (fileName) {
        targets.add(fileName);
        targets.add(fileName.replace(/\.gz$/i, ''));
      }
      await Promise.all(Array.from(targets).map((name) => deleteSp3FileFromOpfs(name)));
    } catch {
      // ignore storage cleanup errors
    }
    showToast(
      fileName
        ? `IGS Hassas Yörünge (.SP3) kaldırıldı: ${fileName}`
        : 'IGS Hassas Yörünge (.SP3) kaldırıldı.'
    );
  };

  const handleClkLoaded = (clkFile: IgsClkFile) => {
    setLoadedClkFile(clkFile);
    showToast(
      `IGS Uydu Saat Dosyası (.CLK) yüklendi: ${clkFile.fileName}${
        clkFile.satelliteCount ? ` (${clkFile.satelliteCount} uydu)` : ''
      }`
    );
  };

  const handleClkRemoved = async () => {
    const fileName = loadedClkFile?.fileName;
    setLoadedClkFile(null);
    try {
      const existing = await listClkFilesInOpfs();
      const targets = new Set<string>(existing);
      if (fileName) {
        targets.add(fileName);
        targets.add(fileName.replace(/\.gz$/i, ''));
      }
      await Promise.all(Array.from(targets).map((name) => deleteClkFileFromOpfs(name)));
    } catch {
      // ignore storage cleanup errors
    }
    showToast(
      fileName
        ? `IGS Uydu Saat Dosyası (.CLK) kaldırıldı: ${fileName}`
        : 'IGS Uydu Saat Dosyası (.CLK) kaldırıldı.'
    );
  };

  const handleUpdateStationsBatch = (updatedMap: Record<string, Station>) => {
    setStations((prev) => ({ ...prev, ...updatedMap }));
  };

  const handleGlobalAtxUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (files.length === 0) return;

    try {
      const result = await importAtxFilesToCatalogAndStations(files, stations, {
        recalibrateAllMatching: true,
      });

      if (result.parsedAntennas.length === 0) {
        showToast('Geçerli bir ANTEX anten kalibrasyonu bulunamadı.');
        return;
      }

      if (result.savedAtxNames.length > 0) {
        setUploadedAtxFiles((prev) => Array.from(new Set([...prev, ...result.savedAtxNames])));
      }

      if (Object.keys(result.updatedStations).length > 0) {
        setStations((prev) => ({ ...prev, ...result.updatedStations }));
      }

      showToast(
        `${result.parsedAntennas.length} anten kalibrasyonu kataloga kalıcı olarak kaydedildi.${
          result.updatedStationNames.length > 0
            ? ` ${result.updatedStationNames.length} istasyon kalibre edildi!`
            : ''
        }`
      );
    } catch (err: any) {
      console.error('ATX okuma hatası:', err);
      showToast(`ATX yüklenirken hata: ${err?.message || err}`);
    }
  };

  // Project Management Handlers
  const handleNewProject = (projectName: string) => {
    const newId = 'project-' + Date.now();
    const keptSurveyor = loadSavedSurveyor() || configRef.current.surveyor || DEFAULT_CONFIG.surveyor;
    const trimmedName = projectName.trim() || 'Yeni GNSS Nirengi Projesi';
    const nextConfig: JobConfig = {
      ...DEFAULT_CONFIG,
      ...configRef.current,
      angleUnit: 'Gon',
      projectName: trimmedName,
      surveyor: keptSurveyor,
      crsManuallySelected: configRef.current.crsManuallySelected ?? false,
      tmAutoDetected: false,
    };
    configRef.current = nextConfig;
    setCurrentProjectId(newId);
    setConfig(nextConfig);
    setStations({});
    setBaselines([]);
    setLoopClosures([]);
    setAdjustmentResult(null);
    setEphemerisMap({});
    setLoadedNavFiles([]);
    setNavFileRefs([]);
    setSp3Orbit(null);
    setLoadedSp3File(null);
    setLoadedClkFile(null);
    setUploadedAtxFiles([]);
    void listAtxFilesInOpfs()
      .then((storedAtx) => {
        if (storedAtx.length > 0) {
          setUploadedAtxFiles(storedAtx);
        }
      })
      .catch(() => {});
    setIonoParams(undefined);
    clearActiveSession();
    setHasActiveProject(true);
    setActiveTab('stations');
    showToast(`"${trimmedName}" projesi başlatıldı. İlk RINEX dosyasını yükleyebilirsiniz.`);
  };

  const rehydrateAssetsFromOpfs = useCallback(async (project: SavedProject) => {
    // 1. Rehydrate Navigation Ephemerides (.g, .n, .nav)
    const refs = project.data?.navFiles || [];
    let mergedNav: Record<string, BroadcastEphemeris[]> = {};
    let restoredIono: IonoParameters | undefined;
    const loadedNavNames: string[] = [];

    for (const ref of refs) {
      const f = await loadRinexFileFromOpfs(ref.fileName);
      if (f) {
        try {
          const detailed = parseRinexNavDetailed(await f.text());
          if (Object.keys(detailed.satellites).length > 0) {
            mergedNav = mergeEphemerisMaps(mergedNav, detailed.satellites);
            loadedNavNames.push(ref.fileName);
          }
          if (detailed.iono?.alpha && detailed.iono?.beta) {
            restoredIono = detailed.iono;
          }
        } catch {
          // Non-fatal
        }
      }
    }

    // Fallback: discover any stored navigation files in storage if none were in project refs
    if (loadedNavNames.length === 0) {
      try {
        const storedList = await listRinexFilesInOpfs();
        for (const stored of storedList) {
          if (/\.(nav|\d{2}[gnpl]|[gnpl])$/i.test(stored.name)) {
            const f = await loadRinexFileFromOpfs(stored.name);
            if (f) {
              const detailed = parseRinexNavDetailed(await f.text());
              if (Object.keys(detailed.satellites).length > 0) {
                mergedNav = mergeEphemerisMaps(mergedNav, detailed.satellites);
                loadedNavNames.push(stored.name);
              }
              if (detailed.iono?.alpha && detailed.iono?.beta) {
                restoredIono = detailed.iono;
              }
            }
          }
        }
      } catch (err) {
        console.warn('Navigation rehydration fallback check:', err);
      }
    }

    if (Object.keys(mergedNav).length > 0) {
      setEphemerisMap((prev) => mergeEphemerisMaps(prev, mergedNav));
      if (restoredIono) setIonoParams(restoredIono);
      setLoadedNavFiles((prev) => Array.from(new Set([...prev, ...loadedNavNames])));
    }

    // 2. Rehydrate IGS Precise Orbit (.SP3)
    const sp3CandidateNames: string[] = [];
    const sp3Meta = project.data?.loadedSp3File;
    if (sp3Meta?.fileName) {
      sp3CandidateNames.push(sp3Meta.fileName);
      sp3CandidateNames.push(sp3Meta.fileName.replace(/\.gz$/i, ''));
    }
    try {
      const storedSp3List = await listSp3FilesInOpfs();
      for (const s of storedSp3List) {
        if (!sp3CandidateNames.includes(s)) {
          sp3CandidateNames.push(s);
        }
      }
    } catch {
      // Ignore
    }

    for (const name of sp3CandidateNames) {
      const sp3File = await loadSp3FileFromOpfs(name);
      if (sp3File) {
        try {
          const parsedSp3 = parseFullSp3File(await sp3File.text(), sp3File.name);
          if (parsedSp3) {
            setSp3Orbit(parsedSp3);
            setLoadedSp3File(parsedSp3.summary);
            break;
          }
        } catch {
          // Non-fatal
        }
      }
    }

    // 2b. Rehydrate IGS Satellite Clock (.CLK)
    const clkCandidateNames: string[] = [];
    const clkMeta = project.data?.loadedClkFile;
    if (clkMeta?.fileName) {
      clkCandidateNames.push(clkMeta.fileName);
      clkCandidateNames.push(clkMeta.fileName.replace(/\.gz$/i, ''));
    }
    try {
      const storedClkList = await listClkFilesInOpfs();
      for (const c of storedClkList) {
        if (!clkCandidateNames.includes(c)) {
          clkCandidateNames.push(c);
        }
      }
    } catch {
      // Ignore
    }

    for (const name of clkCandidateNames) {
      const clkFile = await loadClkFileFromOpfs(name);
      if (clkFile) {
        try {
          const parsedClk = parseIgsClkSummary(await clkFile.text(), clkFile.name, clkFile.size);
          if (parsedClk) {
            setLoadedClkFile(parsedClk);
            break;
          }
        } catch {
          // Non-fatal
        }
      }
    }

    // 3. Rehydrate custom ATX antenna calibrations if any
    try {
      const storedAtx = await listAtxFilesInOpfs();
      if (storedAtx.length > 0) {
        for (const atxName of storedAtx) {
          const atxFile = await loadAtxFileFromOpfs(atxName);
          if (atxFile) {
            const parsed = parseAntexContent(await atxFile.text());
            if (parsed.length > 0) {
              saveMultipleCustomAntennas(parsed);
            }
          }
        }
        setUploadedAtxFiles((prev) => Array.from(new Set([...prev, ...storedAtx])));
      }
    } catch {
      // Non-fatal
    }
  }, []);

  // Startup effect: automatically rehydrate binary assets (.SP3, .g/.n nav, .atx) from storage
  useEffect(() => {
    const session = getActiveSession();
    const hasSessionContent =
      !!session &&
      (Object.keys(session.stations || {}).length > 0 ||
        (session.baselines || []).length > 0 ||
        (session.navFiles || []).length > 0 ||
        !!session.loadedSp3File ||
        !!session.loadedClkFile ||
        !!session.adjustmentResult);
    if (!hasSessionContent || !session) return;

    const projToRehydrate: SavedProject = {
      id: session.projectId || currentProjectId,
      name: session.config?.projectName || config.projectName,
      updatedAt: session.savedAt || new Date().toISOString(),
      stationCount: Object.keys(session.stations || stations).length,
      baselineCount: (session.baselines || baselines).length,
      data: {
        config: session.config || config,
        stations: session.stations || stations,
        baselines: session.baselines || baselines,
        loopClosures: session.loopClosures || loopClosures,
        adjustmentResult: session.adjustmentResult || adjustmentResult,
        navFiles: session.navFiles || navFileRefs,
        loadedSp3File: session.loadedSp3File || loadedSp3File,
        loadedClkFile: session.loadedClkFile || loadedClkFile,
        uploadedAtxFiles: session.uploadedAtxFiles || uploadedAtxFiles,
      },
    };
    void rehydrateAssetsFromOpfs(projToRehydrate);
  }, [rehydrateAssetsFromOpfs]);

  // Work-in-progress auto-save effect: preserves active session across browser close/reload
  useEffect(() => {
    if (!hasActiveProject) return;
    const hasData =
      Object.keys(stations).length > 0 ||
      navFileRefs.length > 0 ||
      !!loadedSp3File ||
      !!loadedClkFile ||
      baselines.length > 0;

    if (!hasData) return;

    const timer = setTimeout(() => {
      const sessionData: ActiveSessionData = {
        projectId: currentProjectId,
        activeTab,
        savedAt: new Date().toISOString(),
        config,
        stations,
        baselines,
        loopClosures,
        adjustmentResult,
        navFiles: navFileRefs,
        loadedSp3File,
        loadedClkFile,
        uploadedAtxFiles,
      };
      saveActiveSession(sessionData);
    }, 400);

    return () => clearTimeout(timer);
  }, [
    hasActiveProject,
    currentProjectId,
    activeTab,
    config,
    stations,
    baselines,
    loopClosures,
    adjustmentResult,
    navFileRefs,
    loadedSp3File,
    loadedClkFile,
    uploadedAtxFiles,
  ]);

  useEffect(() => {
    if (!isLeaveProjectModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsLeaveProjectModalOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isLeaveProjectModalOpen]);

  const handleOpenProject = (project: SavedProject, skipOpfsAssetHydration = false) => {
    setCurrentProjectId(project.id);
    if (project.data) {
      const savedSurveyor = loadSavedSurveyor();
      const projSurveyor = (project.data.config?.surveyor || '').trim();
      const resolvedSurveyor =
        projSurveyor && projSurveyor !== DEFAULT_CONFIG.surveyor
          ? projSurveyor
          : savedSurveyor || projSurveyor || DEFAULT_CONFIG.surveyor;
      const mergedConfig: JobConfig = {
        ...DEFAULT_CONFIG,
        ...(project.data.config || {}),
        angleUnit: 'Gon',
        surveyor: resolvedSurveyor,
        projectName: project.name || project.data.config?.projectName || 'GNSS Projesi',
      };
      configRef.current = mergedConfig;
      setConfig(mergedConfig);
      if (project.data.stations) setStations(project.data.stations);
      if (project.data.baselines) setBaselines(project.data.baselines);
      if (project.data.loopClosures) setLoopClosures(project.data.loopClosures);
      if (project.data.adjustmentResult) {
        setAdjustmentResult(project.data.adjustmentResult);
      } else if (project.data.unconstrainedResult) {
        setAdjustmentResult(project.data.unconstrainedResult);
      }
      const savedRefs = project.data.navFiles || [];
      setNavFileRefs(savedRefs);
      setLoadedNavFiles(savedRefs.map((r) => r.fileName));
      setLoadedSp3File(project.data.loadedSp3File || null);
      setLoadedClkFile(project.data.loadedClkFile || null);
      setUploadedAtxFiles(project.data.uploadedAtxFiles || []);

      const sessionToSave: ActiveSessionData = {
        projectId: project.id,
        activeTab:
          project.data?.adjustmentResult || project.data?.unconstrainedResult
            ? 'free_adjustment'
            : 'stations',
        savedAt: new Date().toISOString(),
        config: mergedConfig,
        stations: project.data?.stations || {},
        baselines: project.data?.baselines || [],
        loopClosures: project.data?.loopClosures || [],
        adjustmentResult: project.data?.adjustmentResult || project.data?.unconstrainedResult || null,
        navFiles: savedRefs,
        loadedSp3File: project.data?.loadedSp3File || null,
        loadedClkFile: project.data?.loadedClkFile || null,
        uploadedAtxFiles: project.data?.uploadedAtxFiles || [],
      };
      saveActiveSession(sessionToSave);

      if (!skipOpfsAssetHydration) {
        setEphemerisMap({});
        setSp3Orbit(null);
        setIonoParams(undefined);
        void rehydrateAssetsFromOpfs(project);
      }
    }
    setHasActiveProject(true);
    if (project.data?.adjustmentResult || project.data?.unconstrainedResult) {
      setActiveTab('free_adjustment');
    } else {
      setActiveTab('stations');
    }
    showToast(`"${project.name}" projesi başarıyla açıldı.`);
  };

  const handleRestoreBackup = (data: any) => {
    try {
      const backupData = data.data || data;
      const projName = data.name || data.projectName || backupData.config?.projectName || 'Yüklenen Proje';
      const restoredAdj = backupData.adjustmentResult || backupData.unconstrainedResult || null;
      const newProj: SavedProject = {
        id: data.id || 'project-' + Date.now(),
        name: projName,
        calculatedAt: data.calculatedAt,
        updatedAt: new Date().toLocaleDateString('tr-TR') + ' ' + new Date().toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' }),
        stationCount: Object.keys(backupData.stations || {}).length,
        baselineCount: (backupData.baselines || []).length,
        pointCount: Object.keys(backupData.stations || {}).length,
        sigma0: restoredAdj?.sigma0Aposteriori,
        isAccepted: restoredAdj?.chiSquareTest?.passed,
        data: {
          config: backupData.config || DEFAULT_CONFIG,
          stations: backupData.stations || {},
          baselines: backupData.baselines || [],
          loopClosures: backupData.loopClosures || [],
          adjustmentResult: restoredAdj,
          navFiles: backupData.navFiles,
          loadedSp3File: backupData.loadedSp3File,
          uploadedAtxFiles: backupData.uploadedAtxFiles,
        },
      };
      saveProjectToStorage(newProj);
      setSavedProjects(getSavedProjects());
      handleOpenProject(newProj);
    } catch (err) {
      console.error('Backup restore error:', err);
      showToast('Proje dosyası açılırken hata oluştu.');
    }
  };

  const handleRestoreArchive = (result: ImportArchiveResult) => {
    try {
      const newProj = result.project;
      saveProjectToStorage(newProj);
      setSavedProjects(getSavedProjects());
      handleOpenProject(newProj, true);

      if (result.restoredEphemerisMap && Object.keys(result.restoredEphemerisMap).length > 0) {
        setEphemerisMap(result.restoredEphemerisMap);
      } else {
        setEphemerisMap({});
      }
      setIonoParams(result.restoredIonoParams);

      if (result.restoredNavFileRefs && result.restoredNavFileRefs.length > 0) {
        setNavFileRefs(result.restoredNavFileRefs);
        setLoadedNavFiles(result.restoredNavFileRefs.map((r) => r.fileName));
      }

      if (result.restoredSp3Data) {
        setSp3Orbit(result.restoredSp3Data);
        setLoadedSp3File(result.restoredSp3Data.summary);
      } else {
        setSp3Orbit(null);
      }

      if (result.restoredAtxFiles && result.restoredAtxFiles.length > 0) {
        setUploadedAtxFiles(
          Array.from(new Set([...(newProj.data?.uploadedAtxFiles || []), ...result.restoredAtxFiles]))
        );
      }
    } catch (err) {
      console.error('Archive restore error:', err);
      showToast('Proje arşivi açılırken hata oluştu.');
    }
  };

  const resetProjectWorkspace = () => {
    const keptSurveyor = loadSavedSurveyor() || configRef.current.surveyor || DEFAULT_CONFIG.surveyor;
    const resetConfig: JobConfig = {
      ...DEFAULT_CONFIG,
      angleUnit: 'Gon',
      surveyor: keptSurveyor,
      crsManuallySelected: false,
      tmAutoDetected: false,
    };
    configRef.current = resetConfig;
    clearActiveSession();
    setHasActiveProject(false);
    setCurrentProjectId('project-' + Date.now());
    setConfig(resetConfig);
    setStations({});
    setBaselines([]);
    setLoopClosures([]);
    setAdjustmentResult(null);
    setBaselineFailures([]);
    setEphemerisMap({});
    setLoadedNavFiles([]);
    setNavFileRefs([]);
    setSp3Orbit(null);
    setLoadedSp3File(null);
    setLoadedClkFile(null);
    setIonoParams(undefined);
  };

  const navigateToTab = (target: TabKey) => {
    if (target === activeTab) return;
    if (target !== 'home' && !hasActiveProject) {
      showToast('Devam etmek için önce yeni bir proje oluşturun veya proje kütüphanesinden bir proje seçin.');
      return;
    }
    if (target === 'home' && activeTab !== 'home' && hasActiveProject) {
      setIsLeaveProjectModalOpen(true);
      return;
    }
    setActiveTab(target);
  };

  const handleSaveAndGoHome = () => {
    const savedName = handleSaveCurrentProject(true);
    resetProjectWorkspace();
    setIsLeaveProjectModalOpen(false);
    setActiveTab('home');
    showToast(`"${savedName}" kaydedildi ve anasayfaya dönüldü.`);
  };

  const handleDiscardAndGoHome = () => {
    resetProjectWorkspace();
    setIsLeaveProjectModalOpen(false);
    setActiveTab('home');
    showToast('Proje kaydedilmeden kapatıldı ve oturum verileri temizlendi.');
  };

  const handleDeleteProject = (id: string) => {
    deleteProjectFromStorage(id);
    setSavedProjects(getSavedProjects());
    if (hasActiveProject && currentProjectId === id) {
      resetProjectWorkspace();
    }
    showToast('Proje silindi.');
  };

  const handleRenameProject = (id: string, newName: string) => {
    updateProjectNameInStorage(id, newName);
    setSavedProjects(getSavedProjects());
    if (currentProjectId === id) {
      setConfig((prev) => ({ ...prev, projectName: newName }));
    }
    showToast('Proje ismi güncellendi.');
  };

  const handleSaveCurrentProject = (silent = false): string => {
    const stCount = Object.keys(stations).length;
    const bsCount = baselines.length;
    const project: SavedProject = {
      id: currentProjectId,
      name: config.projectName || 'GNSS Nirengi Projesi',
      calculatedAt: adjustmentResult ? (new Date().toLocaleDateString('tr-TR') + ' ' + new Date().toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })) : undefined,
      updatedAt: new Date().toLocaleDateString('tr-TR') + ' ' + new Date().toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' }),
      stationCount: stCount,
      baselineCount: bsCount,
      pointCount: stCount,
      sigma0: adjustmentResult?.sigma0Aposteriori,
      isAccepted: adjustmentResult?.chiSquareTest?.passed,
      data: {
        config,
        stations,
        baselines,
        loopClosures,
        adjustmentResult,
        navFiles: navFileRefs,
        loadedSp3File,
        loadedClkFile,
        uploadedAtxFiles,
      },
    };
    saveProjectToStorage(project);
    setSavedProjects(getSavedProjects());
    if (!silent) {
      showToast(`"${project.name}" projesi kaydedildi.`);
    }
    return project.name;
  };

  const stationCount = Object.keys(stations).length;
  const activeBaselineCount = baselines.filter((b) => !b.excluded).length;

  return (
    <div className="bg-slate-50 text-slate-800 font-sans min-h-screen flex flex-col antialiased">
      {/* Top Header */}
      <header className="bg-slate-900 text-white shadow-md border-b border-slate-800 no-print sticky top-0 z-40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3">
          <div className="flex items-center justify-between flex-wrap gap-3">
            <div className="flex items-center space-x-3.5">
              <img
                src="./icon.svg"
                alt="Nirengi Hesabı Logo"
                className="w-11 h-11 sm:w-12 sm:h-12 object-contain shrink-0 drop-shadow-md hover:scale-105 transition-transform cursor-pointer"
                onClick={() => navigateToTab('home')}
              />
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h1
                    className="text-base sm:text-lg font-bold tracking-tight text-white cursor-pointer hover:text-sky-300 transition-colors"
                    onClick={() => navigateToTab('home')}
                  >
                    Nirengi Hesabı
                  </h1>
                </div>
                <p className="text-xs text-slate-400 hidden sm:block">
                  GNSS Nirengi Dengeleme Uygulaması
                </p>
              </div>
            </div>

            {/* Header Right Actions */}
            <div className="flex items-center gap-2">
              <button
                onClick={() => {
                  if (!hasActiveProject) {
                    showToast('Kaydetmek için önce bir proje oluşturun veya proje açın.');
                    return;
                  }
                  handleSaveCurrentProject();
                }}
                disabled={!hasActiveProject}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 border transition shadow-xs ${
                  hasActiveProject
                    ? 'bg-sky-700/80 hover:bg-sky-600 text-white border-sky-500/30 cursor-pointer active:scale-95'
                    : 'bg-slate-800 text-slate-500 border-slate-700 cursor-not-allowed opacity-70'
                }`}
                title={hasActiveProject ? 'Mevcut Projeyi Kaydet' : 'Önce bir proje oluşturun veya açın'}
              >
                <Save className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Projeyi Kaydet</span>
              </button>
              <PWAInstallButton />
            </div>
          </div>
        </div>
      </header>

      {/* Development & Beta Warning Banner */}
      <div className="bg-amber-50 border-b border-amber-200 text-amber-950 px-4 py-2.5 no-print shadow-2xs">
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2.5">
            <div className="w-5 h-5 rounded-md bg-amber-500 text-white flex items-center justify-center shrink-0 shadow-2xs">
              <AlertTriangle className="w-3.5 h-3.5" />
            </div>
            <div className="leading-snug">
              <strong className="font-bold text-amber-950">BİLGİLENDİRME (Geliştirme &amp; Test Aşaması):</strong>{' '}
              <span className="text-amber-900">
                Uygulama aktif geliştirme ve test aşamasındadır. Üretilen baz çözümleri ve serbest ağ dengelemesi sonuçları nihai proje onayları öncesinde kontrol edilmeli ve doğrulanmalıdır.
              </span>
            </div>
          </div>
          <span className="shrink-0 text-[10px] font-mono font-bold bg-amber-200/80 text-amber-950 px-2 py-0.5 rounded border border-amber-300 hidden md:inline-block">
            BETA SÜRÜM
          </span>
        </div>
      </div>

      {/* Main Container */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-5">
        {/* Navigation Tabs */}
        <div className="flex border-b border-slate-200 mb-6 space-x-1 sm:space-x-2 no-print overflow-x-auto custom-scrollbar">
          <button
            onClick={() => navigateToTab('home')}
            className={`px-3.5 py-2.5 text-xs sm:text-sm font-semibold border-b-2 flex items-center gap-2 whitespace-nowrap transition cursor-pointer ${
              activeTab === 'home'
                ? 'border-sky-600 text-sky-600'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Home className="w-4 h-4 text-sky-600" />
            <span>Anasayfa</span>
          </button>

          <button
            onClick={() => navigateToTab('stations')}
            aria-disabled={!hasActiveProject}
            title={!hasActiveProject ? 'Önce yeni proje oluşturun veya kütüphaneden proje seçin' : undefined}
            className={`px-3.5 py-2.5 text-xs sm:text-sm font-semibold border-b-2 flex items-center gap-2 whitespace-nowrap transition ${
              !hasActiveProject
                ? 'border-transparent text-slate-400 opacity-60 cursor-not-allowed'
                : activeTab === 'stations'
                ? 'border-sky-600 text-sky-600 cursor-pointer'
                : 'border-transparent text-slate-500 hover:text-slate-800 cursor-pointer'
            }`}
          >
            <Radio className={`w-4 h-4 ${hasActiveProject ? 'text-sky-600' : 'text-slate-400'}`} />
            <span>İstasyonlar &amp; RINEX</span>
            {hasActiveProject ? (
              <span className="bg-sky-100 text-sky-700 px-2 py-0.5 rounded-full text-[10px] font-bold">
                {stationCount}
              </span>
            ) : (
              <Lock className="w-3 h-3 text-slate-400" />
            )}
          </button>

          <button
            onClick={() => navigateToTab('baselines')}
            aria-disabled={!hasActiveProject}
            title={!hasActiveProject ? 'Önce yeni proje oluşturun veya kütüphaneden proje seçin' : undefined}
            className={`px-3.5 py-2.5 text-xs sm:text-sm font-semibold border-b-2 flex items-center gap-2 whitespace-nowrap transition ${
              !hasActiveProject
                ? 'border-transparent text-slate-400 opacity-60 cursor-not-allowed'
                : activeTab === 'baselines'
                ? 'border-emerald-600 text-emerald-600 cursor-pointer'
                : 'border-transparent text-slate-500 hover:text-slate-800 cursor-pointer'
            }`}
          >
            <Share2 className={`w-4 h-4 ${hasActiveProject ? 'text-emerald-600' : 'text-slate-400'}`} />
            <span>Baz Çözümleri</span>
            {hasActiveProject ? (
              <span className="bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full text-[10px] font-bold">
                {activeBaselineCount}
              </span>
            ) : (
              <Lock className="w-3 h-3 text-slate-400" />
            )}
          </button>

          <button
            onClick={() => navigateToTab('loops')}
            aria-disabled={!hasActiveProject}
            title={!hasActiveProject ? 'Önce yeni proje oluşturun veya kütüphaneden proje seçin' : undefined}
            className={`px-3.5 py-2.5 text-xs sm:text-sm font-semibold border-b-2 flex items-center gap-2 whitespace-nowrap transition ${
              !hasActiveProject
                ? 'border-transparent text-slate-400 opacity-60 cursor-not-allowed'
                : activeTab === 'loops'
                ? 'border-amber-600 text-amber-600 cursor-pointer'
                : 'border-transparent text-slate-500 hover:text-slate-800 cursor-pointer'
            }`}
          >
            <RotateCcw className={`w-4 h-4 ${hasActiveProject ? 'text-amber-600' : 'text-slate-400'}`} />
            <span>Döngü Kapanmaları</span>
            {hasActiveProject ? (
              <span className="bg-amber-100 text-amber-800 px-2 py-0.5 rounded-full text-[10px] font-bold">
                {loopClosures.length}
              </span>
            ) : (
              <Lock className="w-3 h-3 text-slate-400" />
            )}
          </button>

          <button
            onClick={() => navigateToTab('free_adjustment')}
            aria-disabled={!hasActiveProject}
            title={!hasActiveProject ? 'Önce yeni proje oluşturun veya kütüphaneden proje seçin' : undefined}
            className={`px-3.5 py-2.5 text-xs sm:text-sm font-semibold border-b-2 flex items-center gap-2 whitespace-nowrap transition ${
              !hasActiveProject
                ? 'border-transparent text-slate-400 opacity-60 cursor-not-allowed'
                : activeTab === 'free_adjustment'
                ? 'border-purple-600 text-purple-600 cursor-pointer'
                : 'border-transparent text-slate-500 hover:text-slate-800 cursor-pointer'
            }`}
          >
            <Sliders className={`w-4 h-4 ${hasActiveProject ? 'text-purple-600' : 'text-slate-400'}`} />
            <span>Serbest Dengeleme</span>
            {hasActiveProject ? (
              adjustmentResult && (
                <span
                  className={`w-2 h-2 rounded-full ${
                    adjustmentResult.chiSquareTest.passed ? 'bg-emerald-500' : 'bg-rose-500'
                  }`}
                />
              )
            ) : (
              <Lock className="w-3 h-3 text-slate-400" />
            )}
          </button>

          <button
            onClick={() => navigateToTab('report')}
            aria-disabled={!hasActiveProject}
            title={!hasActiveProject ? 'Önce yeni proje oluşturun veya kütüphaneden proje seçin' : undefined}
            className={`px-3.5 py-2.5 text-xs sm:text-sm font-semibold border-b-2 flex items-center gap-2 whitespace-nowrap transition ${
              !hasActiveProject
                ? 'border-transparent text-slate-400 opacity-60 cursor-not-allowed'
                : activeTab === 'report'
                ? 'border-rose-600 text-rose-600 cursor-pointer'
                : 'border-transparent text-slate-500 hover:text-slate-800 cursor-pointer'
            }`}
          >
            <FileText className={`w-4 h-4 ${hasActiveProject ? 'text-rose-600' : 'text-slate-400'}`} />
            <span>Dengeleme Raporu</span>
            {!hasActiveProject && <Lock className="w-3 h-3 text-slate-400" />}
          </button>
        </div>

        {/* Tab Views */}
        {activeTab === 'home' && (
          <HomeTab
            onNewProject={handleNewProject}
            onRestoreBackup={handleRestoreBackup}
            onRestoreArchive={handleRestoreArchive}
            onOpenProject={handleOpenProject}
            savedProjects={savedProjects}
            currentProjectId={hasActiveProject ? currentProjectId : undefined}
            activeArchiveMeta={{
              navFiles: navFileRefs,
              loadedSp3File,
              uploadedAtxFiles,
            }}
            onDeleteProject={handleDeleteProject}
            onRenameProject={handleRenameProject}
            onNavigateTab={(tab) => navigateToTab(tab as TabKey)}
            onShowToast={showToast}
            onOpenAbout={() => setIsAboutModalOpen(true)}
            config={config}
            onChangeConfig={handleChangeConfig}
            onResetConfigDefaults={handleResetConfigDefaults}
            stations={stations}
            onAfterAtxImport={(res) => {
              if (res.savedAtxNames.length > 0) {
                setUploadedAtxFiles((prev) => Array.from(new Set([...prev, ...res.savedAtxNames])));
              }
              if (Object.keys(res.updatedStations).length > 0) {
                setStations((prev) => ({ ...prev, ...res.updatedStations }));
              }
            }}
          />
        )}

        {activeTab === 'stations' && (
          <StationsAntennaTab
            stations={stations}
            baselines={baselines}
            dom={config.dom}
            timeZone="GMT+00:00"
            elevationMask={config.elevationMask}
            config={config}
            onChangeConfig={handleChangeConfig}
            onResetConfigDefaults={handleResetConfigDefaults}
            onUpdateStation={handleUpdateStation}
            onUpdateStationsBatch={handleUpdateStationsBatch}
            onAddStation={handleAddStation}
            onDeleteStation={handleDeleteStation}
            onClearAllStations={handleClearAllStations}
            onNavigateTab={(tab) => navigateToTab(tab as TabKey)}
            ephemerisMap={ephemerisMap}
            loadedNavFiles={loadedNavFiles}
            sp3Orbit={sp3Orbit}
            loadedSp3File={loadedSp3File}
            loadedClkFile={loadedClkFile}
            ionoParams={ionoParams}
            onSp3Loaded={handleSp3Loaded}
            onSp3Removed={handleSp3Removed}
            onClkLoaded={handleClkLoaded}
            onClkRemoved={handleClkRemoved}
            onUploadNavFile={handleUploadNavFile}
            onNavFilesParsed={handleNavFilesParsed}
            onAtxFilesSaved={handleAtxFilesSaved}
            uploadedAtxFiles={uploadedAtxFiles}
          />
        )}

        {activeTab === 'baselines' && (
          <BaselinesTab
            baselines={baselines}
            stations={stations}
            config={config}
            ephemerisMap={ephemerisMap}
            sp3Orbit={sp3Orbit}
            loadedSp3File={loadedSp3File}
            loadedClkFile={loadedClkFile}
            loadedNavFiles={loadedNavFiles}
            uploadedAtxFiles={uploadedAtxFiles}
            baselineFailures={baselineFailures}
            onDismissBaselineFailures={() => setBaselineFailures([])}
            ionoParams={ionoParams}
            elevationMask={config.elevationMask}
            frequencies={config.satelliteSystems === 'GPS Only' ? 'L1' : 'L1+L2'}
            onUpdateBaseline={handleUpdateBaseline}
            onAddBaseline={handleAddBaseline}
            onDeleteBaseline={handleDeleteBaseline}
            onRunRtklibSimulation={handleRunRtklibSimulation}
            onGenerateBaselines={handleGenerateBaselinesFromPoints}
            onSp3Loaded={handleSp3Loaded}
            onSp3Removed={handleSp3Removed}
            onClkLoaded={handleClkLoaded}
            onClkRemoved={handleClkRemoved}
            onUploadAtxFile={handleGlobalAtxUpload}
            onNavigateTab={(tab) => navigateToTab(tab as TabKey)}
            isWorkerProcessing={isWorkerProcessing}
            workerProgress={workerProgress}
          />
        )}

        {activeTab === 'loops' && (
          <LoopClosureTab
            loopClosures={loopClosures}
            stations={stations}
            baselines={baselines}
            adjustmentResult={adjustmentResult}
            config={config}
            onRecalculateLoops={handleRecalculateLoops}
          />
        )}

        {activeTab === 'free_adjustment' && (
          <AdjustmentTab
            adjustmentResult={adjustmentResult}
            config={config}
            onRunAdjustment={handleRunAdjustment}
            onExcludeOutliersAndReAdjust={handleExcludeOutliersAndReAdjust}
            isLoading={isLoading}
          />
        )}

        {activeTab === 'report' && (
          <ReportExportTab
            config={config}
            adjustmentResult={adjustmentResult}
            loopClosures={loopClosures}
            stations={stations}
            navFiles={navFileRefs}
            loadedSp3File={loadedSp3File}
            uploadedAtxFiles={uploadedAtxFiles}
          />
        )}

        {/* Step Transition Navigation Bar */}
        {activeTab !== 'home' && (() => {
          const currentStepIndex = WORKFLOW_STEPS.findIndex((s) => s.id === activeTab);
          const prevStep = currentStepIndex > 0 ? WORKFLOW_STEPS[currentStepIndex - 1] : null;
          const nextStep = currentStepIndex < WORKFLOW_STEPS.length - 1 ? WORKFLOW_STEPS[currentStepIndex + 1] : null;

          return (
            <div className="mt-8 pt-5 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-4 no-print bg-white p-4 rounded-xl shadow-xs border border-slate-200">
              <div>
                {prevStep ? (
                  <button
                    type="button"
                    onClick={() => navigateToTab(prevStep.id)}
                    className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg shadow-2xs transition cursor-pointer active:scale-95"
                  >
                    <ChevronLeft className="w-4 h-4 text-slate-600" />
                    <span>Önceki: {prevStep.title}</span>
                  </button>
                ) : (
                  <div className="text-xs text-slate-400 font-semibold px-2">
                    Başlangıç
                  </div>
                )}
              </div>

              <div className="text-xs text-slate-500 font-medium text-center">
                Aşama {currentStepIndex + 1} / {WORKFLOW_STEPS.length}:{' '}
                <span className="font-bold text-slate-800">{WORKFLOW_STEPS[currentStepIndex]?.title}</span>
              </div>

              <div>
                {nextStep ? (
                  <button
                    type="button"
                    onClick={() => navigateToTab(nextStep.id)}
                    className="inline-flex items-center gap-2 px-5 py-2.5 text-xs sm:text-sm font-bold text-white bg-sky-600 hover:bg-sky-700 rounded-lg shadow-sm hover:shadow transition cursor-pointer active:scale-95"
                  >
                    <span>Sonraki: {nextStep.title}</span>
                    <ChevronRight className="w-4 h-4 text-white" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex items-center gap-2 px-5 py-2.5 text-xs sm:text-sm font-bold text-white bg-slate-900 hover:bg-slate-800 rounded-lg shadow-sm transition cursor-pointer active:scale-95"
                  >
                    <FileText className="w-4 h-4 text-sky-400" />
                    <span>Raporu Yazdır / PDF</span>
                  </button>
                )}
              </div>
            </div>
          );
        })()}
      </main>

      {/* Toast Notification Popup */}
      {toastMessage && (
        <div className="fixed bottom-6 right-6 z-50 bg-slate-900 text-white text-xs px-4 py-3 rounded-xl shadow-xl border border-slate-700 flex items-center gap-2.5 animate-fade-in no-print">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span className="font-medium">{toastMessage}</span>
        </div>
      )}

      {/* About / Licenses Modal */}
      {isAboutModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-xs p-4 no-print">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-2xl w-full overflow-hidden flex flex-col max-h-[85vh]">
            <div className="p-5 bg-slate-900 text-white flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold">Hakkında &amp; Lisanslar</h3>
                <p className="text-xs text-slate-300 mt-0.5">
                  Baz çözüm motoru ve açık kaynak bileşen lisans bilgileri
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsAboutModalOpen(false)}
                className="p-1.5 rounded-lg hover:bg-white/10 text-slate-300 hover:text-white cursor-pointer"
                aria-label="Kapat"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-4 overflow-y-auto text-xs text-slate-700">
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                <div className="font-bold text-slate-900">Baz Çözüm Motoru</div>
                <div className="font-mono text-[11px] text-slate-800">
                  RTKLIB-EX 2.5.1 (WebAssembly · wasm32-wasip1)
                </div>
                <div className="text-[11px] text-slate-600">
                  Commit: c89aadd88d17846874dc56cc76a4755e8790c127 · Çalışma zamanı: @bjorn3/browser_wasi_shim (MIT / Apache-2.0)
                </div>
              </div>
              <div className="space-y-2">
                <div className="font-bold text-slate-900">RTKLIB BSD-2 Lisans Metni</div>
                <pre className="p-3.5 rounded-xl bg-slate-950 text-slate-200 font-mono text-[11px] whitespace-pre-wrap overflow-x-auto leading-relaxed border border-slate-800">
                  {rtklibLicenseText}
                </pre>
              </div>
            </div>
            <div className="p-4 bg-slate-50 border-t border-slate-200 text-right">
              <button
                type="button"
                onClick={() => setIsAboutModalOpen(false)}
                className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
              >
                Kapat
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Leave Project / Return to Home Confirmation Modal */}
      {isLeaveProjectModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-xs p-4 no-print"
          role="dialog"
          aria-modal="true"
          aria-labelledby="leave-project-modal-title"
        >
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-md w-full overflow-hidden">
            <div className="p-5 bg-amber-50 border-b border-amber-200 flex items-start gap-3">
              <div className="w-9 h-9 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="flex-1 min-w-0">
                <h3 id="leave-project-modal-title" className="text-sm font-bold text-slate-900">
                  Projeden Anasayfaya Dön
                </h3>
                <p className="text-xs text-amber-900 mt-0.5 truncate">
                  {config.projectName || 'Aktif Proje'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsLeaveProjectModalOpen(false)}
                className="p-1 rounded-lg hover:bg-amber-100 text-slate-500 hover:text-slate-800 cursor-pointer"
                aria-label="Kapat"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-2.5 text-xs text-slate-700 leading-relaxed">
              <p>
                Anasayfaya geçmeden önce mevcut proje değişiklikleri kaydedilsin mi?
              </p>
              <p className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 font-medium">
                Kaydetmeden çıkarsanız bu oturumdaki yüklenen istasyon, baz vektörü ve dengeleme verileri silinecektir.
              </p>
            </div>

            <div className="p-4 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsLeaveProjectModalOpen(false)}
                className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer"
              >
                Vazgeç
              </button>
              <button
                type="button"
                onClick={handleDiscardAndGoHome}
                className="px-3.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer"
              >
                Kaydetmeden Çık
              </button>
              <button
                type="button"
                onClick={handleSaveAndGoHome}
                className="px-3.5 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold cursor-pointer"
              >
                Kaydet ve Çık
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Footer */}
      <footer className="bg-slate-900 border-t border-slate-800 py-3.5 mt-auto no-print text-xs text-slate-400 sticky bottom-0 z-30 shadow-[0_-4px_12px_rgba(15,23,42,0.12)]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col md:flex-row items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 flex-wrap justify-center sm:justify-start">
            <span className="font-bold text-slate-200">BSR Maps &bull; Nirengi Hesabı</span>
            <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40">
              Geliştirme Sürümü (Beta)
            </span>
            <span className="text-slate-500 text-[11px]">v1.0.0</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
