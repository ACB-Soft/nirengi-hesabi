/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * Modül 3: Baz Vektörü Türetme ve RTKLIB Çift Fark Çözüm Modülü (Faz 3)
 * Full carrier-phase double-difference solver, LAMBDA ambiguity resolution,
 * 3x3 positive-definite variance-covariance matrix inspection, and batch network processing.
 */

import React, { useState, useMemo, useEffect } from 'react';
import { BaselineVector, Station, IgsSp3File, IgsClkFile, IgsOrbitInfo, JobConfig, WorkerProgressMessage } from '../types/gnss';
import {
  batchProcessNetworkBaselinesRtklib,
  RtklibNetworkFailure,
} from '../rtklib';
import {
  Share2,
  Cpu,
  AlertTriangle,
  Plus,
  Trash2,
  Eye,
  Filter,
  Play,
  Check,
  RefreshCw,
  X,
  Upload,
  Orbit,
  Clock,
  Printer,
  Download,
} from 'lucide-react';
import { BroadcastEphemeris, IonoParameters, Sp3OrbitData, parseFullSp3File, parseIgsClkSummary } from '../utils/rinexNavParser';
import { getIgsProductDetails } from '../utils/geodesy';
import { getUnconfirmedHeightTypeStations } from '../utils/antennaCatalogManager';
import {
  getBlockedDurationStations,
  computeCommonOverlapMinutes,
  formatDurationHoursMinutes,
} from '../utils/gnssQcGates';
import { saveSp3FileToOpfs, saveClkFileToOpfs, listAtxFilesInOpfs } from '../utils/opfsStorage';
import {
  prepareMergedAtxFileForRtklib,
  prepareStationsForRtklib,
} from '../utils/antexMerger';

interface Props {
  baselines: BaselineVector[];
  stations: Record<string, Station>;
  config?: JobConfig;
  ephemerisMap?: Record<string, BroadcastEphemeris[]>;
  sp3Orbit?: Sp3OrbitData | null;
  loadedSp3File?: IgsSp3File | null;
  loadedClkFile?: IgsClkFile | null;
  loadedNavFiles?: string[];
  uploadedAtxFiles?: string[];
  baselineFailures?: RtklibNetworkFailure[];
  onDismissBaselineFailures?: () => void;
  ionoParams?: IonoParameters;
  elevationMask?: number;
  frequencies?: 'L1' | 'L1+L2' | 'Multi-GNSS';
  onUpdateBaseline: (baseline: BaselineVector) => void;
  onAddBaseline: (baseline: BaselineVector) => void;
  onDeleteBaseline: (id: string) => void;
  onRunRtklibSimulation: () => void;
  onGenerateBaselines?: () => void;
  onSp3Loaded?: (sp3Data: Sp3OrbitData) => void;
  onSp3Removed?: () => void;
  onClkLoaded?: (clkFile: IgsClkFile) => void;
  onClkRemoved?: () => void;
  onUploadAtxFile?: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onNavigateTab?: (tab: string) => void;
  isWorkerProcessing?: boolean;
  workerProgress?: WorkerProgressMessage | null;
}

export const BaselinesTab: React.FC<Props> = ({
  baselines,
  stations,
  config,
  sp3Orbit = null,
  loadedSp3File = null,
  loadedClkFile = null,
  loadedNavFiles = [],
  uploadedAtxFiles = [],
  baselineFailures = [],
  onDismissBaselineFailures,
  elevationMask = 10,
  onUpdateBaseline,
  onAddBaseline,
  onDeleteBaseline,
  onRunRtklibSimulation,
  onGenerateBaselines,
  onSp3Loaded,
  onSp3Removed,
  onClkLoaded,
  onClkRemoved,
  onUploadAtxFile,
  onNavigateTab,
  isWorkerProcessing = false,
  workerProgress,
}) => {
  const stationList = Object.values(stations);
  const stationCount = stationList.length;

  const minSessionMinutes = config?.minSessionMinutes ?? 60;
  const zwdThresholdKm = config?.zwdThresholdKm ?? 15;
  const enableSolidEarthTide = config?.enableSolidEarthTide ?? true;

  const unconfirmedHeightStations = useMemo(() => {
    return getUnconfirmedHeightTypeStations(stations);
  }, [stations]);
  const blockedDurationStations = useMemo(() => {
    return getBlockedDurationStations(stations, minSessionMinutes);
  }, [stations, minSessionMinutes]);

  const [opfsHasAtx, setOpfsHasAtx] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void listAtxFilesInOpfs()
      .then((names) => {
        if (!cancelled) setOpfsHasAtx(names.length > 0);
      })
      .catch(() => {
        if (!cancelled) setOpfsHasAtx(false);
      });
    return () => {
      cancelled = true;
    };
  }, [uploadedAtxFiles]);

  const hasSp3Orbit = !!sp3Orbit || !!loadedSp3File;
  const hasNavFiles = loadedNavFiles.length > 0;
  const hasAtxFile = uploadedAtxFiles.length > 0 || opfsHasAtx;

  // Detect earliest observation date from loaded stations for IGS orbit product info & download links
  const earliestObsDateStr = useMemo(() => {
    for (const st of stationList) {
      if (st.occupation?.firstEpochDate) return st.occupation.firstEpochDate;
      if (st.observationDateStr) return st.observationDateStr;
    }
    return undefined;
  }, [stationList]);

  const earliestEpochDecimal = useMemo(() => {
    for (const st of stationList) {
      if (st.observationDateStr) {
        const d = new Date(st.observationDateStr.replace(' GPS', ''));
        if (!isNaN(d.getTime())) return d.getFullYear() + (d.getMonth() + 1) / 12;
      }
    }
    return 2026.0;
  }, [stationList]);

  const igsOrbitInfo: IgsOrbitInfo | null = useMemo(() => {
    if (!earliestObsDateStr && !earliestEpochDecimal) return null;
    return getIgsProductDetails(earliestObsDateStr, earliestEpochDecimal);
  }, [earliestObsDateStr, earliestEpochDecimal]);
  const isSolveBlocked =
    unconfirmedHeightStations.length > 0 ||
    blockedDurationStations.length > 0 ||
    !hasNavFiles ||
    !hasAtxFile;

  const insufficientOverlapPairs = useMemo(() => {
    if (stationList.length < 2) return 0;
    let skipped = 0;
    for (let i = 0; i < stationList.length; i++) {
      for (let j = i + 1; j < stationList.length; j++) {
        if (computeCommonOverlapMinutes(stationList[i], stationList[j]) < minSessionMinutes) {
          skipped++;
        }
      }
    }
    return skipped;
  }, [stationList, minSessionMinutes]);

  const [selectedBaselineId, setSelectedBaselineId] = useState<string>(baselines[0]?.id || '');
  const [filterType, setFilterType] = useState<'ALL' | 'FIX' | 'FLOAT'>('ALL');
  const [solverNotice, setSolverNotice] = useState<string | null>(null);
  const [isSolvingSingle, setIsSolvingSingle] = useState(false);

  // Single Baseline Solver Modal State
  const [isSolverModalOpen, setIsSolverModalOpen] = useState(false);
  const [fromStationId, setFromStationId] = useState<string>(stationList[0]?.id || '');
  const [toStationId, setToStationId] = useState<string>(stationList[1]?.id || stationList[0]?.id || '');
  const [singleSolution, setSingleSolution] = useState<BaselineVector | null>(null);
  const [singleFailure, setSingleFailure] = useState<string | null>(null);

  // Covariance Details Modal State
  const [isCovModalOpen, setIsCovModalOpen] = useState(false);

  const selectedBaseline = baselines.find((b) => b.id === selectedBaselineId) || baselines[0];

  const filteredBaselines = baselines.filter((b) => {
    if (filterType === 'FIX') return b.solutionType === 'FIX';
    if (filterType === 'FLOAT') return b.solutionType === 'FLOAT';
    return true;
  });

  const totalCount = baselines.length;
  const fixCount = baselines.filter((b) => b.solutionType === 'FIX').length;
  const activeCount = baselines.filter((b) => !b.excluded).length;
  const fixRatio = totalCount > 0 ? (fixCount / totalCount) * 100 : 0;

  // Average spatial precision, Ratio & PDOP
  const avgPrecisionMm = useMemo(() => {
    if (totalCount === 0) return 0;
    const sum = baselines.reduce((acc, b) => {
      const sigma = Math.sqrt(b.qxx + b.qyy + b.qzz) * 1000.0;
      return acc + sigma;
    }, 0);
    return Math.round((sum / totalCount) * 10) / 10;
  }, [baselines, totalCount]);

  const { meanRatio, meanPdop } = useMemo(() => {
    if (totalCount === 0) return { meanRatio: 0, meanPdop: 0 };
    const rSum = baselines.reduce((acc, b) => acc + (b.ratio || 0), 0);
    const pSum = baselines.reduce((acc, b) => acc + (b.pdop || 0), 0);
    return {
      meanRatio: rSum / totalCount,
      meanPdop: pSum / totalCount,
    };
  }, [baselines, totalCount]);

  const handleToggleExclude = (bId: string) => {
    const b = baselines.find((x) => x.id === bId);
    if (!b) return;
    onUpdateBaseline({
      ...b,
      excluded: !b.excluded,
    });
  };

  const handleSp3FileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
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
      const sp3StorageName = isGz ? file.name.replace(/\.gz$/i, '') : file.name;
      const parsed = text ? parseFullSp3File(text, sp3StorageName) : null;
      if (parsed && onSp3Loaded) {
        const sp3FileToSave = isGz
          ? new File([text], sp3StorageName, { type: 'text/plain', lastModified: file.lastModified })
          : file;
        await saveSp3FileToOpfs(sp3FileToSave).catch(() => {});
        onSp3Loaded(parsed);
        setSolverNotice(null);
      } else {
        setSolverNotice('Geçerli bir IGS .SP3 hassas yörünge dosyası tespit edilemedi.');
      }
    } catch (err: any) {
      setSolverNotice(`SP3 okuma hatası: ${err?.message || err}`);
    }
    e.target.value = '';
  };

  const handleClkFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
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
      const clkStorageName = isGz ? file.name.replace(/\.gz$/i, '') : file.name;
      const clkFileToSave = isGz
        ? new File([text], clkStorageName, { type: 'text/plain', lastModified: file.lastModified })
        : file;
      const summary = text ? parseIgsClkSummary(text, clkStorageName, clkFileToSave.size) : null;
      if (summary && onClkLoaded) {
        await saveClkFileToOpfs(clkFileToSave).catch(() => {});
        onClkLoaded(summary);
        setSolverNotice(null);
      } else {
        setSolverNotice('Geçerli bir IGS / RINEX uydu saat (.CLK) dosyası tespit edilemedi.');
      }
    } catch (err: any) {
      setSolverNotice(`CLK okuma hatası: ${err?.message || err}`);
    }
    e.target.value = '';
  };

  const solvePairWithRtklib = async (st1: Station, st2: Station) => {
    setIsSolvingSingle(true);
    setSingleSolution(null);
    setSingleFailure(null);
    try {
      const mergedAtx = await prepareMergedAtxFileForRtklib(uploadedAtxFiles);
      if (!mergedAtx.atxFileName) {
        setSingleFailure('Baz çözümü için IGS ANTEX (igs20.atx) dosyası yükleyin.');
        return;
      }
      const rtkStations = prepareStationsForRtklib({ [st1.id]: st1, [st2.id]: st2 });
      const res = await batchProcessNetworkBaselinesRtklib(
        rtkStations,
        {
          navFileNames: loadedNavFiles,
          sp3FileNames: loadedSp3File ? [loadedSp3File.fileName] : [],
          clkFileNames: loadedClkFile ? [loadedClkFile.fileName] : [],
          atxFileName: mergedAtx.atxFileName,
          elevationMaskDeg: elevationMask,
          systems:
            config?.satelliteSystems === 'GPS Only'
              ? { gps: true }
              : { gps: true, galileo: true },
          frequency: config?.satelliteSystems === 'GPS Only' ? 'l1' : 'l1+l2',
          minSessionMinutes,
          longBaselineKm: zwdThresholdKm,
          solidEarthTide: enableSolidEarthTide,
          intervalSec: 30,
        }
      );
      if (res.baselines[0]) {
        setSingleSolution(res.baselines[0]);
      } else if (res.failures[0]) {
        setSingleFailure(`${res.failures[0].fromName} → ${res.failures[0].toName}: ${res.failures[0].error}`);
      } else {
        setSingleFailure(res.warnings[0] || 'Çözüm üretilemedi.');
      }
    } catch (err: any) {
      setSingleFailure(err?.message || String(err));
    } finally {
      setIsSolvingSingle(false);
    }
  };

  // Open single baseline solver
  const handleOpenSolver = async () => {
    if (!hasNavFiles) {
      setSolverNotice('Baz çözümü için en az bir RINEX navigasyon (.nav/.n/.g) dosyası yükleyiniz.');
      return;
    }
    if (!hasAtxFile) {
      const mergedCheck = await prepareMergedAtxFileForRtklib(uploadedAtxFiles);
      if (!mergedCheck.atxFileName) {
        setSolverNotice('Baz çözümü için IGS ANTEX (igs20.atx) dosyası yükleyin.');
        return;
      }
    }
    setSolverNotice(null);
    setIsSolverModalOpen(true);
    if (stationList.length >= 2) {
      const baseStn = stationList.find((s) => s.type === 'CORS') || stationList[0];
      const roverStn = stationList.find((s) => s.id !== baseStn.id) || stationList[1];
      setFromStationId(baseStn.id);
      setToStationId(roverStn.id);
      await solvePairWithRtklib(baseStn, roverStn);
    }
  };

  const handleCalculateSingle = async (fromId: string, toId: string) => {
    const st1 = stations[fromId];
    const st2 = stations[toId];
    if (st1 && st2 && fromId !== toId) {
      await solvePairWithRtklib(st1, st2);
    }
  };

  const handleAddSingleToNetwork = () => {
    if (!singleSolution) return;
    const newId = `BASE_${String(totalCount + 1).padStart(2, '0')}`;
    onAddBaseline({
      ...singleSolution,
      id: newId,
    });
    setSelectedBaselineId(newId);
    setIsSolverModalOpen(false);
  };

  // Selected baseline std deviations (mm)
  const selSigmaX = selectedBaseline ? Math.sqrt(selectedBaseline.qxx) * 1000.0 : 0;
  const selSigmaY = selectedBaseline ? Math.sqrt(selectedBaseline.qyy) * 1000.0 : 0;
  const selSigmaZ = selectedBaseline ? Math.sqrt(selectedBaseline.qzz) * 1000.0 : 0;
  const selSigmaSpatial = Math.sqrt(selSigmaX * selSigmaX + selSigmaY * selSigmaY + selSigmaZ * selSigmaZ);

  const formatUtcNow = () => {
    const d = new Date();
    const dd = String(d.getUTCDate()).padStart(2, '0');
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
    const yyyy = d.getUTCFullYear();
    const hh = String(d.getUTCHours()).padStart(2, '0');
    const min = String(d.getUTCMinutes()).padStart(2, '0');
    const ss = String(d.getUTCSeconds()).padStart(2, '0');
    return `${dd}.${mm}.${yyyy} ${hh}:${min}:${ss} (GMT+00:00)`;
  };

  const floatCount = totalCount - fixCount;
  const floatRatio = totalCount > 0 ? (floatCount / totalCount) * 100 : 0;
  const excludedCount = baselines.filter((b) => b.excluded).length;
  const satModeLabel = config?.satelliteSystems === 'GPS Only' ? 'GPS (L1)' : 'GPS + Galileo (L1+L2)';
  const orbitSummaryLabel = [
    loadedSp3File ? `SP3: ${loadedSp3File.fileName}` : 'NAV (Yayın Efemerisi)',
    loadedClkFile ? `CLK: ${loadedClkFile.fileName}` : loadedSp3File ? 'CLK: Yok' : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="space-y-6 animate-in fade-in">
      {/* Print-Only Engineering Baseline Report Header */}
      <div className="hidden print-only border-b-2 border-slate-800 pb-3 mb-3">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-lg font-bold text-slate-900">Baz Vektörü Çözümleri Raporu</h1>
            <p className="text-[11px] text-slate-700 mt-0.5">
              {config?.projectName || 'GNSS Ağ Projesi'}
              {config?.institution ? ` · ${config.institution}` : ''}
            </p>
          </div>
          <div className="text-right text-[10px] text-slate-700 font-mono leading-relaxed">
            <div>Zaman Dilimi: GMT+00:00 (UTC / GPS)</div>
            <div>Yazdırma: {formatUtcNow()}</div>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-1 mt-2 pt-2 border-t border-slate-300 text-[10px] text-slate-800">
          <div>
            <span className="text-slate-500">Hesaplayan: </span>
            <span className="font-semibold">{config?.surveyor || '—'}</span>
          </div>
          <div>
            <span className="text-slate-500">Çözüm Modu: </span>
            <span className="font-mono font-semibold">combined (ileri+geri)</span>
          </div>
          <div>
            <span className="text-slate-500">Uydu / Maske: </span>
            <span className="font-semibold">{satModeLabel} · {elevationMask}°</span>
          </div>
          <div>
            <span className="text-slate-500">Atmosfer Eşiği: </span>
            <span className="font-mono font-semibold">{zwdThresholdKm} km · Gelgit: {enableSolidEarthTide ? 'Açık' : 'Kapalı'}</span>
          </div>
          <div className="col-span-2 sm:col-span-4">
            <span className="text-slate-500">Yörünge / Saat: </span>
            <span className="font-mono font-semibold">{orbitSummaryLabel}</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 mt-2 pt-2 border-t border-slate-200 text-[10px] text-slate-800 font-mono tabular-nums">
          <span>Toplam Baz: <strong>{totalCount}</strong></span>
          <span>FIX (Q=1): <strong className="text-emerald-700">{fixCount}</strong> (%{fixRatio.toFixed(1)})</span>
          <span>FLOAT (Q=2): <strong className="text-amber-700">{floatCount}</strong> (%{floatRatio.toFixed(1)})</span>
          <span>Hariç: <strong>{excludedCount}</strong></span>
          <span>Ort. 3D Hass.: <strong>{avgPrecisionMm > 0 ? `±${avgPrecisionMm} mm` : '—'}</strong></span>
          <span>Ort. Ratio: <strong>{totalCount > 0 ? meanRatio.toFixed(1) : '—'}</strong></span>
          {baselineFailures.length > 0 && (
            <span className="text-rose-700">Başarısız: <strong>{baselineFailures.length}</strong></span>
          )}
        </div>
      </div>

      {/* Module Overview Banner */}
      <div className="no-print bg-white rounded-2xl shadow-sm border border-slate-200 p-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-extrabold text-slate-900">
              Baz Vektörü Çözümleri
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Statik çift fark bağıl koordinat farkları (ΔX, ΔY, ΔZ) ve 3x3 varyans-kovaryans matrisleri.
            </p>
          </div>

          <div className="flex items-center gap-2.5 flex-wrap">
            {stationCount >= 2 && (
              <button
                onClick={() => {
                  if (isSolveBlocked) {
                    setSolverNotice('Baz çözümü öncesinde navigasyon (.nav/.n/.g), ANTEX (.atx), ölçü türü ve minimum oturum koşullarını tamamlayınız.');
                    return;
                  }
                  void handleOpenSolver();
                }}
                disabled={isSolveBlocked || isWorkerProcessing}
                className={`px-3.5 py-2 text-xs font-bold border rounded-xl shadow-2xs transition flex items-center gap-1.5 ${
                  isSolveBlocked
                    ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed opacity-60'
                    : 'bg-sky-50 hover:bg-sky-100 text-sky-700 border-sky-300 cursor-pointer'
                }`}
                title={isSolveBlocked ? 'Baz çözümü için eksik ön koşulları tamamlayınız' : 'İki istasyon seçerek gerçek RINEX çift fark baz çözümü yapın'}
              >
                <Plus className="w-3.5 h-3.5 text-sky-600" />
                <span>Tekil Baz Çöz</span>
              </button>
            )}

            {stationCount >= 2 && (
              <button
                onClick={() => (onGenerateBaselines ? onGenerateBaselines() : onRunRtklibSimulation())}
                disabled={isSolveBlocked || isWorkerProcessing}
                className={`px-4 py-2 text-xs font-bold rounded-xl shadow-sm transition flex items-center gap-1.5 ${
                  isSolveBlocked || isWorkerProcessing
                    ? 'bg-slate-200 text-slate-500 cursor-not-allowed'
                    : 'bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer'
                }`}
                title="Yüklü istasyonlar arasındaki tüm ağ bazlarını gerçek RINEX, SP3 ve LAMBDA motoru ile çözer"
              >
                <Play className="w-3.5 h-3.5" />
                <span>{isWorkerProcessing ? 'Çözülüyor...' : 'Ağ Bazlarını Çöz'}</span>
              </button>
            )}
          </div>
        </div>

        {solverNotice && (
          <div className="mt-3 p-3 bg-amber-50 border border-amber-300 rounded-xl text-xs text-amber-950 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-medium">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>{solverNotice}</span>
            </div>
            <button onClick={() => setSolverNotice(null)} className="text-amber-800 font-bold px-2 cursor-pointer">
              ×
            </button>
          </div>
        )}

        {/* Missing ATX Info / Upload Banner */}
        {!hasAtxFile && (
          <div className="mt-3 p-4 bg-rose-50 border border-rose-300 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-rose-950">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-rose-600 text-white flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5 text-white" />
              </div>
              <div className="space-y-1">
                <h4 className="text-sm font-extrabold text-rose-950">
                  Baz çözümü için IGS ANTEX (igs20.atx) dosyası yükleyin.
                </h4>
                <p className="text-xs text-rose-800 leading-relaxed">
                  RTKLIB-EX baz çözücüsü anten faz merkezi (PCO/PCV) düzeltmelerini yalnızca yüklenen gerçek ANTEX (.atx) dosyasından okur.
                </p>
              </div>
            </div>
            <div className="shrink-0 flex items-center gap-2 flex-wrap">
              {onUploadAtxFile && (
                <label className="px-3.5 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer shadow-sm active:scale-95">
                  <Upload className="w-3.5 h-3.5 text-white" />
                  <span>ATX Yükle</span>
                  <input
                    type="file"
                    accept=".atx,.txt,.atx.gz,.ATX,.TXT"
                    onChange={onUploadAtxFile}
                    className="hidden"
                  />
                </label>
              )}
              {onNavigateTab && (
                <button
                  type="button"
                  onClick={() => onNavigateTab('stations')}
                  className="px-3.5 py-2 bg-white hover:bg-rose-100 text-rose-800 border border-rose-300 rounded-xl text-xs font-bold transition cursor-pointer shadow-2xs"
                >
                  İstasyonlar Sekmesine Git &rarr;
                </button>
              )}
            </div>
          </div>
        )}

        {/* Dismissible Baseline Failures Box */}
        {baselineFailures.length > 0 && (
          <div className="mt-3 p-4 bg-rose-50 border border-rose-300 rounded-xl text-xs text-rose-950 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-bold">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>Çözülemeyen Bazlar ({baselineFailures.length}) — Dengelemeye Dahil Edilmedi</span>
              </div>
              {onDismissBaselineFailures && (
                <button
                  type="button"
                  onClick={onDismissBaselineFailures}
                  className="px-2 py-0.5 rounded bg-rose-100 hover:bg-rose-200 text-rose-900 font-bold cursor-pointer"
                >
                  Kapat ×
                </button>
              )}
            </div>
            <ul className="space-y-1 font-mono text-[11px] max-h-48 overflow-y-auto pr-1">
              {baselineFailures.map((f) => (
                <li key={f.id} className="p-2 bg-white/80 rounded-lg border border-rose-200">
                  <strong>{f.id}</strong> ({f.fromName} → {f.toName}): {f.error}
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Mandatory Height Measurement Type Gate Banner */}
        {unconfirmedHeightStations.length > 0 && (
          <div className="mt-3 p-4 bg-amber-50 border border-amber-300 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-amber-950">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-amber-600 text-white flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <h4 className="text-sm font-bold text-amber-950">
                    Baz Çözümü Kilitli ({unconfirmedHeightStations.length} İstasyonun Ölçü Türü Onaysız)
                  </h4>
                  <span className="text-[11px] font-mono font-semibold text-amber-900">
                    ▲ Zorunlu Ölçü Türü Kontrolü
                  </span>
                </div>
                <p className="text-xs text-amber-900 leading-relaxed">
                  Onay Bekleyen Noktalar: <strong>{unconfirmedHeightStations.map((s) => s.name).join(', ')}</strong>.
                  RINEX dosyasında Düşey/Eğik ölçü türü tanımlanmadığı için baz çözümü başlatılmadan önce İstasyonlar sekmesinden onaylanmalıdır.
                </p>
              </div>
            </div>
            {onNavigateTab && (
              <button
                type="button"
                onClick={() => onNavigateTab('stations')}
                className="shrink-0 px-3.5 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-bold transition cursor-pointer whitespace-nowrap"
              >
                İstasyonlar Sekmesinde Onayla &rarr;
              </button>
            )}
          </div>
        )}

        {/* Blocked Duration Gate Banner */}
        {blockedDurationStations.length > 0 && (
          <div className="mt-3 p-4 bg-rose-50 border border-rose-300 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-rose-950">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-rose-600 text-white flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h4 className="text-sm font-bold text-rose-950">
                  ✖ Baz Çözümü Bloke Edildi ({blockedDurationStations.length} İstasyon &lt; {minSessionMinutes} dk)
                </h4>
                <p className="text-xs text-rose-900 leading-relaxed">
                  Minimum {minSessionMinutes} dakika gözlem şartını sağlamayan istasyonlar: <strong className="font-mono">{blockedDurationStations.map((s) => `${s.name} (${formatDurationHoursMinutes(computeCommonOverlapMinutes(s, s))})`).join(', ')}</strong>.
                </p>
              </div>
            </div>
            {onNavigateTab && (
              <button
                type="button"
                onClick={() => onNavigateTab('stations')}
                className="shrink-0 px-3.5 py-2 bg-white hover:bg-rose-100 text-rose-800 border border-rose-300 rounded-lg text-xs font-bold transition cursor-pointer"
              >
                İstasyonları Kontrol Et &rarr;
              </button>
            )}
          </div>
        )}

        {/* Insufficient Common Overlap Info */}
        {insufficientOverlapPairs > 0 && (
          <div className="mt-3 p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900 font-medium">
            ▲ Ortak gözlem süresi {minSessionMinutes} dakikanın altında kalan <strong>{insufficientOverlapPairs}</strong> baz çifti otomatik olarak çözüm dışı bırakılır.
          </div>
        )}

        {/* Live Web Worker Baseline Processing Banner */}
        {isWorkerProcessing && (
          <div className="mt-4 p-4 bg-emerald-50 border border-emerald-200 rounded-xl space-y-2.5">
            <div className="flex items-center justify-between text-xs font-bold text-emerald-950">
              <div className="flex items-center gap-2">
                <RefreshCw className="w-4 h-4 text-emerald-600 animate-spin" />
                <span>
                  RTKLIB-EX 2.5.1 (WASM): {workerProgress ? `${workerProgress.fromName} → ${workerProgress.toName}` : 'Başlatılıyor...'}
                </span>
              </div>
              <span className="font-mono text-emerald-800">
                %{workerProgress?.percent || 0} ({workerProgress?.currentIdx || 1} / {workerProgress?.totalJobs || totalCount || 1} Baz)
              </span>
            </div>
            <div className="w-full bg-emerald-200 rounded-full h-2 overflow-hidden">
              <div
                className="bg-emerald-600 h-full transition-all duration-300"
                style={{ width: `${Math.max(8, workerProgress?.percent || 10)}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-[11px] text-emerald-800 font-mono flex-wrap gap-1">
              <span>
                Çözüm: <strong className="text-emerald-950">{workerProgress?.status || 'HESAPLANIYOR'}</strong> (Ratio: {workerProgress?.ratio?.toFixed(1) || '...'})
              </span>
              <span>RTKLIB-EX 2.5.1 (WebAssembly) Statik Çift Fark Baz Çözümü</span>
            </div>
          </div>
        )}

        {/* IGS Hassas Yörünge (.SP3) & Uydu Saatleri (.CLK) Panel */}
        {!isWorkerProcessing && (
          <div
            className={`mt-4 p-3.5 rounded-xl text-xs border flex flex-col lg:flex-row lg:items-center justify-between gap-3 ${
              hasSp3Orbit
                ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
                : hasNavFiles
                ? 'bg-sky-50/70 border-sky-200 text-sky-950'
                : 'bg-amber-50 border-amber-300 text-amber-950'
            }`}
          >
            <div className="space-y-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <Orbit className={`w-4 h-4 shrink-0 ${hasSp3Orbit ? 'text-emerald-600' : hasNavFiles ? 'text-sky-600' : 'text-amber-600'}`} />
                <span className="font-bold text-slate-900">IGS Hassas Yörünge (.SP3) &amp; Uydu Saatleri (.CLK)</span>
                <span className="text-[10px] font-mono bg-white px-2 py-0.5 rounded border border-slate-200 text-slate-700 font-semibold">
                  {loadedSp3File ? 'SP3 + NAV' : hasNavFiles ? 'NAV' : 'NAV Zorunlu'}
                </span>
                {loadedSp3File && (
                  <span className="text-[10px] font-mono bg-emerald-100 text-emerald-800 border border-emerald-300 px-2 py-0.5 rounded font-bold">
                    ● SP3 ({loadedSp3File.satelliteCount} SV)
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-700 leading-relaxed">
                {loadedSp3File
                  ? `${loadedSp3File.fileName} aktif${loadedClkFile ? ` · CLK: ${loadedClkFile.fileName}` : ' · CLK önerilir'} · NAV: ${loadedNavFiles.length} dosya`
                  : hasNavFiles
                  ? `Yayın efemerisi (NAV) aktif (${loadedNavFiles.length} dosya). ${
                      igsOrbitInfo
                        ? `Hafta: ${igsOrbitInfo.gpsWeek}-${igsOrbitInfo.dayOfWeek} (DOY ${igsOrbitInfo.doy}) — `
                        : ''
                    }SP3 + CLK isteğe bağlıdır.`
                  : 'En az bir RINEX navigasyon (.nav/.n/.g) dosyası yüklenmelidir. İsteğe bağlı .SP3 ve .CLK yükleyebilirsiniz.'}
              </p>
              {igsOrbitInfo && (!loadedSp3File || !loadedClkFile) && (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-slate-600 pt-0.5">
                  <span className="font-mono text-slate-500" title={igsOrbitInfo.clkName}>
                    Hafta {igsOrbitInfo.gpsWeek} · Örn. CLK: {igsOrbitInfo.clkName}
                  </span>
                  <span className="text-slate-300">|</span>
                  <a
                    href={igsOrbitInfo.bkgFolderUrl || `https://igs.bkg.bund.de/root_ftp/IGS/products/${igsOrbitInfo.gpsWeek}/`}
                    target="_blank"
                    rel="noreferrer"
                    className="font-semibold text-sky-700 hover:text-sky-900 underline"
                    title="BKG (Almanya) IGS Birleşik Arşivi — Şifresiz açık erişim"
                  >
                    BKG IGS Arşivi (Şifresiz)
                  </a>
                  <a
                    href={igsOrbitInfo.bkgAcFolderUrl || `https://igs.bkg.bund.de/root_ftp/IGSac/products/${igsOrbitInfo.gpsWeek}/`}
                    target="_blank"
                    rel="noreferrer"
                    className="font-semibold text-indigo-700 hover:text-indigo-900 underline"
                    title="BKG IGSac (CODE / GFZ / ESA 30s CLK & 5dk SP3) — Şifresiz açık erişim"
                  >
                    CODE / GFZ (30s CLK)
                  </a>
                  <a
                    href={igsOrbitInfo.cddisFolderUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="font-medium text-slate-500 hover:text-slate-800 underline"
                    title="NASA CDDIS Arşivi (Ücretsiz Earthdata hesabı gerektirir)"
                  >
                    NASA CDDIS
                  </a>
                </div>
              )}
            </div>

            <div className="flex items-center gap-2 flex-wrap shrink-0">
              {/* SP3 Upload / Remove + BKG Open Archive */}
              <div className="inline-flex items-center gap-1">
                {loadedSp3File && onSp3Removed ? (
                  <button
                    type="button"
                    onClick={onSp3Removed}
                    className="px-3 py-1.5 text-[11px] font-bold bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-300 rounded-lg transition flex items-center gap-1.5 cursor-pointer"
                    title={`Yüklü SP3 dosyasını kaldır: ${loadedSp3File.fileName}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>.SP3 Kaldır</span>
                  </button>
                ) : onSp3Loaded ? (
                  <label
                    className="px-3 py-1.5 text-[11px] font-bold bg-slate-900 hover:bg-slate-800 text-white rounded-lg shadow-2xs transition flex items-center gap-1.5 cursor-pointer"
                    title="IGS Hassas Yörünge (.SP3 / .sp3.gz) Yükle"
                  >
                    <Orbit className="w-3.5 h-3.5 text-amber-400" />
                    <span>.SP3 / .gz Yükle</span>
                    <input
                      type="file"
                      accept=".sp3,.eph,.SP3,.gz,.Z"
                      onChange={handleSp3FileUpload}
                      className="hidden"
                    />
                  </label>
                ) : null}
                {igsOrbitInfo && (
                  <a
                    href={igsOrbitInfo.bkgFolderUrl || `https://igs.bkg.bund.de/root_ftp/IGS/products/${igsOrbitInfo.gpsWeek}/`}
                    target="_blank"
                    rel="noreferrer"
                    className="p-1.5 text-[11px] font-bold bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 rounded-lg transition inline-flex items-center gap-1"
                    title={`BKG (Almanya) açık arşivini aç (Hafta ${igsOrbitInfo.gpsWeek}) — Aranan SP3: ${igsOrbitInfo.productName}`}
                  >
                    <Download className="w-3.5 h-3.5 text-amber-700" />
                  </a>
                )}
              </div>

              {/* CLK Upload / Remove + BKG Open Archive Link */}
              <div className="inline-flex items-center gap-1">
                {loadedClkFile && onClkRemoved ? (
                  <button
                    type="button"
                    onClick={onClkRemoved}
                    className="px-3 py-1.5 text-[11px] font-bold bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-lg transition flex items-center gap-1.5 cursor-pointer"
                    title={`Yüklü CLK dosyasını kaldır: ${loadedClkFile.fileName}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>.CLK Kaldır</span>
                  </button>
                ) : onClkLoaded ? (
                  <label
                    className="px-3 py-1.5 text-[11px] font-semibold bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 rounded-lg shadow-2xs transition flex items-center gap-1.5 cursor-pointer"
                    title="IGS Uydu Saat Dosyası (.CLK / .clk.gz) Yükle"
                  >
                    <Clock className="w-3.5 h-3.5 text-sky-600" />
                    <span>.CLK / .gz Yükle</span>
                    <input
                      type="file"
                      accept=".clk,.CLK,.gz,.Z"
                      onChange={handleClkFileUpload}
                      className="hidden"
                    />
                  </label>
                ) : null}
                {igsOrbitInfo && (
                  <a
                    href={igsOrbitInfo.bkgFolderUrl || `https://igs.bkg.bund.de/root_ftp/IGS/products/${igsOrbitInfo.gpsWeek}/`}
                    target="_blank"
                    rel="noreferrer"
                    className="p-1.5 text-[11px] font-bold bg-sky-50 hover:bg-sky-100 text-sky-900 border border-sky-300 rounded-lg transition inline-flex items-center gap-1"
                    title={`BKG (Almanya) açık arşivini aç (Hafta ${igsOrbitInfo.gpsWeek}) — Aranan CLK: ${igsOrbitInfo.clkName}`}
                  >
                    <Download className="w-3.5 h-3.5 text-sky-700" />
                  </a>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Metric Badges Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-4 pt-4 border-t border-slate-100 text-xs">
          <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 shadow-2xs">
            <div className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">TOPLAM BAZ</div>
            <div className="text-lg font-black font-mono tabular-nums text-slate-900 mt-0.5">{totalCount} Vektör</div>
            <div className="text-[10px] text-slate-500">{activeCount} Aktif Dengelemede</div>
          </div>

          <div className="p-3 bg-emerald-50 rounded-xl border border-emerald-200 shadow-2xs">
            <div className="text-[10px] text-emerald-600 font-bold uppercase tracking-wider">FIX ORANI (Q=1)</div>
            <div className="text-lg font-black font-mono tabular-nums text-emerald-800 mt-0.5">
              %{fixRatio.toFixed(1)} ({fixCount}/{totalCount})
            </div>
            <div className="text-[10px] text-emerald-700">LAMBDA Ratio &ge; 3.0</div>
          </div>

          <div className="p-3 bg-sky-50 rounded-xl border border-sky-200 shadow-2xs">
            <div className="text-[10px] text-sky-600 font-bold uppercase tracking-wider">ORT. HASSASİYET (3D)</div>
            <div className="text-lg font-black font-mono tabular-nums text-sky-800 mt-0.5">
              {avgPrecisionMm > 0 ? `±${avgPrecisionMm} mm` : '—'}
            </div>
            <div className="text-[10px] text-sky-700">Milimetrik Taşıyıcı Faz</div>
          </div>

          <div className="p-3 bg-indigo-50 rounded-xl border border-indigo-200 shadow-2xs">
            <div className="text-[10px] text-indigo-600 font-bold uppercase tracking-wider">ORT. RATIO / PDOP</div>
            <div className="text-lg font-black font-mono tabular-nums text-indigo-900 mt-0.5">
              {totalCount > 0 ? `${meanRatio.toFixed(1)} / ${meanPdop > 0 ? meanPdop.toFixed(1) : '—'}` : '—'}
            </div>
            <div className="text-[10px] text-indigo-700">
              {totalCount > 0 ? (meanPdop > 0 ? (meanPdop <= 3.0 ? 'Sağlam Geometri' : 'Zayıf Geometri') : '—') : 'Hesaplama Bekleniyor'}
            </div>
          </div>
        </div>
      </div>

      {/* Main Grid: Baselines Table & Selected Baseline Details */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        
        {/* Left Column: Baselines Table (8 cols) */}
        <div className="lg:col-span-8 print:col-span-12 bg-white rounded-2xl shadow-sm border border-slate-200 p-5 space-y-4 print:border-0 print:rounded-none print:p-0 print:space-y-2">
          <div className="no-print flex items-center justify-between flex-wrap gap-2 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <Share2 className="w-4 h-4 text-sky-600" />
              <h3 className="text-sm font-bold text-slate-900">Çözülmüş Baz Vektörleri ({totalCount})</h3>
            </div>

            <div className="flex items-center gap-1.5 text-xs flex-wrap">
              <Filter className="w-3.5 h-3.5 text-slate-400" />
              <button
                type="button"
                onClick={() => setFilterType('ALL')}
                className={`px-2.5 py-1 rounded-lg font-semibold transition cursor-pointer ${
                  filterType === 'ALL' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                Tümü ({totalCount})
              </button>
              <button
                type="button"
                onClick={() => setFilterType('FIX')}
                className={`px-2.5 py-1 rounded-lg font-semibold transition cursor-pointer ${
                  filterType === 'FIX' ? 'bg-emerald-600 text-white' : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                }`}
              >
                Fix ({fixCount})
              </button>
              <button
                type="button"
                onClick={() => setFilterType('FLOAT')}
                className={`px-2.5 py-1 rounded-lg font-semibold transition cursor-pointer ${
                  filterType === 'FLOAT' ? 'bg-amber-600 text-white' : 'bg-amber-50 text-amber-700 hover:bg-amber-100'
                }`}
              >
                Float ({totalCount - fixCount})
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                disabled={totalCount === 0 && baselineFailures.length === 0}
                title="Baz vektörü çözüm raporunu PDF olarak kaydet veya yazdır"
                className="ml-1 px-3 py-1 bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 rounded-lg font-semibold transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5"
              >
                <Printer className="w-3.5 h-3.5 text-slate-600" />
                <span>PDF / Yazdır</span>
              </button>
            </div>
          </div>

          <div className="overflow-x-auto print:overflow-visible">
            <table className="baseline-print-table w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-slate-50 text-slate-700 font-semibold border-b border-slate-200 whitespace-nowrap">
                  <th className="py-2.5 px-3 print:hidden">Durum</th>
                  <th className="py-2.5 px-3">Baz ID</th>
                  <th className="py-2.5 px-3">Başlangıç → Bitiş</th>
                  <th className="py-2.5 px-3 text-right">Uzunluk (m)</th>
                  <th className="py-2.5 px-3 text-right" title="Yer merkezli kartezyen (ECEF) baz bileşeni ΔX">ECEF ΔX (m)</th>
                  <th className="py-2.5 px-3 text-right" title="Yer merkezli kartezyen (ECEF) baz bileşeni ΔY">ECEF ΔY (m)</th>
                  <th className="py-2.5 px-3 text-right" title="Yer merkezli kartezyen (ECEF) baz bileşeni ΔZ">ECEF ΔZ (m)</th>
                  <th className="py-2.5 px-3 text-center">Çözüm</th>
                  <th className="py-2.5 px-3 text-left">Tanı / Model</th>
                  <th className="py-2.5 px-3 text-center">Ratio</th>
                  <th className="py-2.5 px-2 text-right hidden print:table-cell">Süre (dk)</th>
                  <th className="py-2.5 px-2 text-right hidden print:table-cell">Epok / SV</th>
                  <th className="py-2.5 px-2 text-center hidden print:table-cell">Yörünge</th>
                  <th className="py-2.5 px-3 text-center print:hidden">Ağda?</th>
                  <th className="py-2.5 px-3 text-center print:hidden">İşlem</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                {totalCount === 0 ? (
                  <tr>
                    <td colSpan={12} className="py-10 text-center text-slate-400 font-sans">
                      Henüz baz vektörü bulunmuyor. İstasyonları, navigasyon ve ANTEX (.atx) dosyalarını yükledikten sonra &quot;Ağ Bazlarını Çöz&quot; veya &quot;Tekil Baz Çöz&quot; butonunu kullanınız.
                    </td>
                  </tr>
                ) : (
                  <>
                    {baselines.map((b) => {
                      const isSelected = b.id === selectedBaselineId;
                      const isFix = b.solutionType === 'FIX';
                      const matchesFilter =
                        filterType === 'ALL' ||
                        (filterType === 'FIX' && isFix) ||
                        (filterType === 'FLOAT' && !isFix);
                      const fromLabel = stations[b.fromId]?.name || b.fromId;
                      const toLabel = stations[b.toId]?.name || b.toId;

                      return (
                        <tr
                          key={b.id}
                          onClick={() => setSelectedBaselineId(b.id)}
                          className={`hover:bg-slate-50 transition cursor-pointer print:bg-transparent ${
                            isSelected ? 'bg-sky-50/70 font-semibold' : ''
                          } ${b.excluded ? 'opacity-50 line-through bg-slate-50' : ''} ${
                            matchesFilter ? '' : 'hidden print:table-row'
                          }`}
                        >
                          <td className="py-2.5 px-3 print:hidden">
                            <span
                              className={`inline-block w-2.5 h-2.5 rounded-full ${
                                b.excluded ? 'bg-slate-400' : isFix ? 'bg-emerald-500' : 'bg-amber-500'
                              }`}
                            />
                          </td>
                          <td className="py-2.5 px-3 font-bold text-slate-900 whitespace-nowrap">
                            <div className="flex items-center gap-1">
                              <span>{b.id}</span>
                              {b.exclusionReason && (
                                <span className="text-[9px] bg-rose-100 text-rose-800 border border-rose-300 px-1 py-0.2 rounded font-sans font-bold" title={b.exclusionReason}>
                                  Dışlandı
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 font-bold text-slate-800 font-sans whitespace-nowrap">
                            {fromLabel} → {toLabel}
                          </td>
                          <td className="py-2.5 px-3 text-right font-bold text-slate-900 whitespace-nowrap">
                            {b.length.toFixed(3)}
                          </td>
                          <td className="py-2.5 px-3 text-right text-slate-700 whitespace-nowrap">{b.dX.toFixed(4)}</td>
                          <td className="py-2.5 px-3 text-right text-slate-700 whitespace-nowrap">{b.dY.toFixed(4)}</td>
                          <td className="py-2.5 px-3 text-right text-slate-700 whitespace-nowrap">{b.dZ.toFixed(4)}</td>
                          <td className="py-2.5 px-3 text-center whitespace-nowrap">
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                isFix
                                  ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                                  : b.diagnostics?.includes('LC')
                                  ? 'bg-purple-100 text-purple-800 border border-purple-300'
                                  : 'bg-amber-100 text-amber-800 border border-amber-300'
                              }`}
                              title={b.diagnostics}
                            >
                              {b.diagnostics?.includes('LC') ? 'LC (Iono-Free)' : b.solutionType}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-left font-sans text-[10px] max-w-[240px] print:max-w-none">
                            <div className="text-slate-700 leading-snug" title={b.diagnostics || b.frequencyMode}>
                              {b.diagnostics || b.frequencyMode || '—'}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-center text-slate-800 font-bold whitespace-nowrap">
                            {b.ratio ? b.ratio.toFixed(1) : '-'}
                          </td>
                          <td className="py-2.5 px-2 text-right hidden print:table-cell whitespace-nowrap">
                            {Number.isFinite(b.durationMin) ? b.durationMin.toFixed(0) : '—'}
                          </td>
                          <td className="py-2.5 px-2 text-right hidden print:table-cell whitespace-nowrap">
                            {b.commonEpochs ?? '—'} / {b.satellites ?? '—'}
                          </td>
                          <td className="py-2.5 px-2 text-center hidden print:table-cell whitespace-nowrap">
                            {b.orbitSource || '—'}
                          </td>
                          <td className="py-2.5 px-3 text-center print:hidden">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleToggleExclude(b.id);
                              }}
                              className={`px-2 py-0.5 rounded text-[10px] font-bold transition cursor-pointer ${
                                b.excluded
                                  ? 'bg-rose-100 text-rose-700 hover:bg-rose-200'
                                  : 'bg-emerald-100 text-emerald-700 hover:bg-emerald-200'
                              }`}
                              title={b.excluded ? 'Ağa dahil et' : 'Ağdan çıkar'}
                            >
                              {b.excluded ? 'Hariç' : 'Aktif'}
                            </button>
                          </td>
                          <td className="py-2.5 px-3 text-center font-sans print:hidden">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onDeleteBaseline(b.id);
                              }}
                              className="p-1 hover:bg-rose-100 text-slate-400 hover:text-rose-600 rounded transition"
                              title="Bazı sil"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}

                    {filteredBaselines.length === 0 && (
                      <tr className="print:hidden">
                        <td colSpan={12} className="py-8 text-center text-slate-400 font-sans">
                          Seçili filtreye uygun baz vektörü bulunamadı.
                        </td>
                      </tr>
                    )}
                  </>
                )}
              </tbody>
            </table>
          </div>

          {baselineFailures.length > 0 && (
            <div className="hidden print-only mt-3 p-2.5 border border-rose-300 bg-rose-50/40 text-[9px] text-rose-900">
              <div className="font-bold mb-1">
                Çözüm Üretemeyen Bazlar ({baselineFailures.length})
              </div>
              <ul className="space-y-0.5 font-mono">
                {baselineFailures.map((f) => (
                  <li key={f.id}>
                    <strong>{f.id}</strong> ({f.fromName} → {f.toName}): {f.error}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="hidden print-only mt-3 pt-2 border-t border-slate-300 text-[9px] text-slate-600">
            Not: Tüm baz çözümleri RTKLIB-EX 2.5.1 (WASM · combined / ileri+geri) motoruyla GMT+00:00 (UTC / GPS) zaman standardında hesaplanmıştır.
          </div>
        </div>

        {/* Right Column: Selected Baseline Details & 3x3 Covariance Matrix (4 cols) */}
        <div className="no-print lg:col-span-4 space-y-4">
          {selectedBaseline ? (
            <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-base font-extrabold text-slate-900">{selectedBaseline.id}</span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        selectedBaseline.solutionType === 'FIX'
                          ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                          : 'bg-amber-100 text-amber-800 border border-amber-300'
                      }`}
                    >
                      {selectedBaseline.solutionType} (Q={selectedBaseline.solutionType === 'FIX' ? '1' : '2'})
                    </span>
                  </div>
                  <div className="text-xs text-slate-500 font-semibold mt-0.5">
                    {selectedBaseline.fromId} → {selectedBaseline.toId}
                  </div>
                </div>

                <button
                  onClick={() => setIsCovModalOpen(true)}
                  className="px-2.5 py-1 text-[11px] font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg transition flex items-center gap-1"
                >
                  <Eye className="w-3.5 h-3.5 text-sky-600" />
                  <span>Matris</span>
                </button>
              </div>

              {/* Spatial Metrics */}
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="p-2.5 bg-slate-50 rounded-xl border border-slate-100">
                  <span className="text-[10px] text-slate-400 font-bold block">UZUNLUK</span>
                  <span className="font-mono font-extrabold text-slate-900">
                    {selectedBaseline.length.toFixed(3)} m
                  </span>
                  <span className="text-[10px] text-slate-500 block">{(selectedBaseline.length / 1000).toFixed(3)} km</span>
                </div>

                <div className="p-2.5 bg-slate-50 rounded-xl border border-slate-100">
                  <span className="text-[10px] text-slate-400 font-bold block">LAMBDA RATIO</span>
                  <span className="font-mono font-extrabold text-emerald-700">
                    {selectedBaseline.ratio.toFixed(1)}
                  </span>
                  <span className="text-[10px] text-slate-500 block">Eşik &ge; 3.0</span>
                </div>

                <div className="p-2.5 bg-slate-50 rounded-xl border border-slate-100">
                  <span className="text-[10px] text-slate-400 font-bold block">3D STANDART SAPMA</span>
                  <span className="font-mono font-extrabold text-sky-700">
                    ±{selSigmaSpatial.toFixed(1)} mm
                  </span>
                  <span className="text-[10px] text-slate-500 block">Taşıyıcı Faz</span>
                </div>

                <div className="p-2.5 bg-slate-50 rounded-xl border border-slate-100">
                  <span className="text-[10px] text-slate-400 font-bold block">ORT. RMS KALINTISI</span>
                  <span className="font-mono tabular-nums font-extrabold text-slate-900">
                    {selectedBaseline.rms > 0 ? `${(selectedBaseline.rms * 1000).toFixed(1)} mm` : '—'}
                  </span>
                  <span className="text-[10px] text-slate-500 block">
                    PDOP: {selectedBaseline.pdop > 0 ? selectedBaseline.pdop.toFixed(1) : '—'} • {selectedBaseline.orbitSource || '—'}
                  </span>
                </div>
              </div>

              {(selectedBaseline.commonEpochs !== undefined || selectedBaseline.diagnostics) && (
                <div className="p-2.5 bg-slate-50 rounded-xl border border-slate-200 text-[11px] space-y-1">
                  <div className="flex justify-between font-mono">
                    <span className="text-slate-500">Ortak Epok / Kayıp:</span>
                    <span className="font-bold text-slate-800">
                      {selectedBaseline.commonEpochs ?? '-'} epok / {selectedBaseline.cycleSlips ?? 0} slip
                    </span>
                  </div>
                  {selectedBaseline.diagnostics && (
                    <div className="text-[10px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1">
                      {selectedBaseline.diagnostics}
                    </div>
                  )}
                </div>
              )}

              {/* 3x3 Positive-Definite Covariance Matrix Display */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <h4 className="text-xs font-bold text-slate-800">
                    Varyans-Kovaryans Matrisi Q_b (m²)
                  </h4>
                  <span className="text-[10px] text-slate-400 font-mono">
                    {selectedBaseline.frequencyMode || 'DD EKF'}
                  </span>
                </div>

                <div className="bg-slate-950 text-slate-200 p-3.5 rounded-xl font-mono text-[11px] space-y-1.5 shadow-inner border border-slate-800">
                  <div className="flex justify-between border-b border-slate-800 pb-1">
                    <span className="text-sky-400 font-bold">Qxx: {selectedBaseline.qxx.toExponential(3)}</span>
                    <span className="text-slate-400">Qxy: {selectedBaseline.qxy.toExponential(3)}</span>
                    <span className="text-slate-400">Qxz: {selectedBaseline.qzx.toExponential(3)}</span>
                  </div>
                  <div className="flex justify-between border-b border-slate-800 pb-1">
                    <span className="text-slate-400">Qyx: {selectedBaseline.qxy.toExponential(3)}</span>
                    <span className="text-sky-400 font-bold">Qyy: {selectedBaseline.qyy.toExponential(3)}</span>
                    <span className="text-slate-400">Qyz: {selectedBaseline.qyz.toExponential(3)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Qzx: {selectedBaseline.qzx.toExponential(3)}</span>
                    <span className="text-slate-400">Qzy: {selectedBaseline.qyz.toExponential(3)}</span>
                    <span className="text-sky-400 font-bold">Qzz: {selectedBaseline.qzz.toExponential(3)}</span>
                  </div>
                </div>
              </div>

              {/* Standard Deviations in Millimeters */}
              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 text-xs flex justify-between font-mono tabular-nums">
                <span>σX: <strong>±{selSigmaX.toFixed(1)} mm</strong></span>
                <span>σY: <strong>±{selSigmaY.toFixed(1)} mm</strong></span>
                <span>σZ: <strong>±{selSigmaZ.toFixed(1)} mm</strong></span>
              </div>

              {/* Toggle Exclude Button */}
              <button
                onClick={() => handleToggleExclude(selectedBaseline.id)}
                className={`w-full py-2.5 px-3 text-xs font-bold rounded-xl transition cursor-pointer flex items-center justify-center gap-2 ${
                  selectedBaseline.excluded
                    ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs'
                    : 'bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-300'
                }`}
              >
                {selectedBaseline.excluded ? (
                  <>
                    <Check className="w-4 h-4" />
                    <span>Bu Bazı Ağ Dengelemesine Dahil Et</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-4 h-4" />
                    <span>Bu Bazı Ağ Dengelemesinden Çıkar</span>
                  </>
                )}
              </button>
            </div>
          ) : (
            <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-8 text-center text-slate-400 text-xs">
              Listeden incelemek istediğiniz bazı seçiniz.
            </div>
          )}
        </div>

      </div>

      {/* Single Baseline Solver Modal (Faz 3) */}
      {isSolverModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-xs p-4 animate-in fade-in">
          <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 max-w-2xl w-full overflow-hidden flex flex-col">
            
            <div className="p-5 border-b border-slate-100 bg-gradient-to-r from-slate-900 via-slate-800 to-sky-950 text-white flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-sky-500/20 border border-sky-400/30 flex items-center justify-center text-sky-400">
                  <Cpu className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">Tekil Çift Fark (Double Difference) Baz Çözücü</h3>
                  <p className="text-xs text-slate-300">İki istasyon arasında RTKLIB LAMBDA carrier-phase çözümü yürütün.</p>
                </div>
              </div>

              <button
                onClick={() => setIsSolverModalOpen(false)}
                className="w-8 h-8 rounded-full hover:bg-white/10 text-slate-400 hover:text-white flex items-center justify-center transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-5 overflow-y-auto max-h-[80vh]">
              {/* Station Selection */}
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1.5">
                    Başlangıç (Base / Referans Noktası):
                  </label>
                  <select
                    value={fromStationId}
                    onChange={(e) => {
                      setFromStationId(e.target.value);
                      void handleCalculateSingle(e.target.value, toStationId);
                    }}
                    className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-bold text-slate-900 focus:ring-2 focus:ring-sky-500"
                  >
                    {stationList.map((st) => (
                      <option key={st.id} value={st.id}>
                        {st.name} ({st.type === 'CORS' ? 'CORS' : 'Rover'})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1.5">
                    Bitiş (Rover / Aranacak Nokta):
                  </label>
                  <select
                    value={toStationId}
                    onChange={(e) => {
                      setToStationId(e.target.value);
                      void handleCalculateSingle(fromStationId, e.target.value);
                    }}
                    className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-bold text-slate-900 focus:ring-2 focus:ring-sky-500"
                  >
                    {stationList.map((st) => (
                      <option key={st.id} value={st.id} disabled={st.id === fromStationId}>
                        {st.name} ({st.type === 'CORS' ? 'CORS' : 'Rover'})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {isSolvingSingle && (
                <div className="p-4 bg-sky-50 border border-sky-200 rounded-xl text-xs font-bold text-sky-900 flex items-center gap-2">
                  <RefreshCw className="w-4 h-4 animate-spin text-sky-600" />
                  <span>RTKLIB-EX 2.5.1 (WASM) ile statik çift fark çözümü hesaplanıyor...</span>
                </div>
              )}

              {singleFailure && !isSolvingSingle && (
                <div className="p-4 bg-rose-50 border border-rose-300 rounded-xl text-xs text-rose-950 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-bold">Baz Çözülemedi</div>
                    <div className="font-mono text-[11px] mt-0.5">{singleFailure}</div>
                  </div>
                </div>
              )}

              {/* Live Solution Results */}
              {singleSolution && !isSolvingSingle && (() => {
                const sX = Math.sqrt(singleSolution.qxx) * 1000;
                const sY = Math.sqrt(singleSolution.qyy) * 1000;
                const sZ = Math.sqrt(singleSolution.qzz) * 1000;
                const s3d = Math.sqrt(sX * sX + sY * sY + sZ * sZ);
                return (
                <div className="space-y-4 pt-2">
                  <div className="p-4 rounded-2xl bg-sky-50/70 border border-sky-200 flex items-center justify-between">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-extrabold text-sky-950">
                          {singleSolution.fromId} → {singleSolution.toId}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                            singleSolution.solutionType === 'FIX'
                              ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                              : 'bg-amber-100 text-amber-800 border-amber-300'
                          }`}
                        >
                          {singleSolution.solutionType} (Ratio: {singleSolution.ratio.toFixed(1)})
                        </span>
                      </div>
                      <div className="text-xs text-sky-800 mt-1 font-mono">
                        3D Uzunluk: <strong>{singleSolution.length.toFixed(3)} m</strong> • Epok: <strong>{singleSolution.commonEpochs ?? '—'}</strong> • Yörünge: <strong>{singleSolution.orbitSource ?? '—'}</strong>
                      </div>
                      {singleSolution.diagnostics && (
                        <div className="text-[11px] text-slate-700 mt-1">{singleSolution.diagnostics}</div>
                      )}
                    </div>

                    <div className="text-right">
                      <span className="text-[10px] text-slate-500 font-bold block">3D KESİNLİK</span>
                      <span className="text-base font-black font-mono text-emerald-700">
                        ±{s3d.toFixed(1)} mm
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-3 text-xs font-mono">
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                      <span className="text-[10px] text-slate-400 block font-sans font-bold">ΔX BİLEŞENİ</span>
                      <span className="text-sm font-bold text-slate-900">{singleSolution.dX.toFixed(4)} m</span>
                      <span className="text-[10px] text-slate-500 block">σX: ±{sX.toFixed(1)} mm</span>
                    </div>
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                      <span className="text-[10px] text-slate-400 block font-sans font-bold">ΔY BİLEŞENİ</span>
                      <span className="text-sm font-bold text-slate-900">{singleSolution.dY.toFixed(4)} m</span>
                      <span className="text-[10px] text-slate-500 block">σY: ±{sY.toFixed(1)} mm</span>
                    </div>
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                      <span className="text-[10px] text-slate-400 block font-sans font-bold">ΔZ BİLEŞENİ</span>
                      <span className="text-sm font-bold text-slate-900">{singleSolution.dZ.toFixed(4)} m</span>
                      <span className="text-[10px] text-slate-500 block">σZ: ±{sZ.toFixed(1)} mm</span>
                    </div>
                  </div>

                  <div>
                    <h4 className="text-xs font-bold text-slate-800 mb-2">Tam Varyans-Kovaryans Matrisi Q (3x3)</h4>
                    <div className="bg-slate-950 text-slate-200 p-3 rounded-xl font-mono text-[11px] space-y-1">
                      <div className="flex justify-between">
                        <span className="text-sky-400">Qxx: {singleSolution.qxx.toExponential(3)}</span>
                        <span className="text-slate-400">Qxy: {singleSolution.qxy.toExponential(3)}</span>
                        <span className="text-slate-400">Qxz: {singleSolution.qzx.toExponential(3)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-400">Qyx: {singleSolution.qxy.toExponential(3)}</span>
                        <span className="text-sky-400">Qyy: {singleSolution.qyy.toExponential(3)}</span>
                        <span className="text-slate-400">Qyz: {singleSolution.qyz.toExponential(3)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-400">Qzx: {singleSolution.qzx.toExponential(3)}</span>
                        <span className="text-slate-400">Qzy: {singleSolution.qyz.toExponential(3)}</span>
                        <span className="text-sky-400">Qzz: {singleSolution.qzz.toExponential(3)}</span>
                      </div>
                    </div>
                  </div>
                </div>
                );
              })()}
            </div>

            <div className="p-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between">
              <button
                onClick={() => setIsSolverModalOpen(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 hover:bg-slate-100 text-xs font-semibold text-slate-600 transition"
              >
                Vazgeç
              </button>

              <button
                onClick={handleAddSingleToNetwork}
                disabled={!singleSolution}
                className="px-5 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold shadow-xs transition flex items-center gap-1.5 disabled:opacity-50"
              >
                <Plus className="w-4 h-4" />
                <span>Bu Bazı Ağa Ekle</span>
              </button>
            </div>

          </div>
        </div>
      )}

      {/* Covariance Matrix Inspection Modal */}
      {isCovModalOpen && selectedBaseline && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-xs p-4 animate-in fade-in">
          <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 max-w-lg w-full p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">{selectedBaseline.id} Kovaryans Detayı</h3>
                <span className="text-xs text-slate-500">{selectedBaseline.fromId} → {selectedBaseline.toId}</span>
              </div>
              <button
                onClick={() => setIsCovModalOpen(false)}
                className="p-1 rounded-lg hover:bg-slate-100 text-slate-400"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 font-mono text-xs">
              <div className="bg-slate-950 text-slate-200 p-4 rounded-2xl space-y-2 border border-slate-800">
                <div className="text-[10px] text-slate-400 uppercase font-bold font-sans">
                  Pozitif Tanımlı Varyans-Kovaryans Matrisi Q_b (m²)
                </div>
                <div className="flex justify-between border-b border-slate-800 pb-1">
                  <span className="text-sky-400">Qxx: {selectedBaseline.qxx.toExponential(4)}</span>
                  <span className="text-slate-400">Qxy: {selectedBaseline.qxy.toExponential(4)}</span>
                  <span className="text-slate-400">Qxz: {selectedBaseline.qzx.toExponential(4)}</span>
                </div>
                <div className="flex justify-between border-b border-slate-800 pb-1">
                  <span className="text-slate-400">Qyx: {selectedBaseline.qxy.toExponential(4)}</span>
                  <span className="text-sky-400">Qyy: {selectedBaseline.qyy.toExponential(4)}</span>
                  <span className="text-slate-400">Qyz: {selectedBaseline.qyz.toExponential(4)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Qzx: {selectedBaseline.qzx.toExponential(4)}</span>
                  <span className="text-slate-400">Qzy: {selectedBaseline.qyz.toExponential(4)}</span>
                  <span className="text-sky-400">Qzz: {selectedBaseline.qzz.toExponential(4)}</span>
                </div>
              </div>

              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1 font-sans text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-500">X Standart Sapması:</span>
                  <span className="font-mono font-bold text-slate-900">±{selSigmaX.toFixed(2)} mm</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Y Standart Sapması:</span>
                  <span className="font-mono font-bold text-slate-900">±{selSigmaY.toFixed(2)} mm</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Z Standart Sapması:</span>
                  <span className="font-mono font-bold text-slate-900">±{selSigmaZ.toFixed(2)} mm</span>
                </div>
                <div className="flex justify-between pt-1 border-t border-slate-200">
                  <span className="text-sky-700 font-bold">3D Mekansal Doğruluk:</span>
                  <span className="font-mono font-extrabold text-sky-800">±{selSigmaSpatial.toFixed(2)} mm</span>
                </div>
              </div>
            </div>

            <div className="text-right">
              <button
                onClick={() => setIsCovModalOpen(false)}
                className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-slate-800"
              >
                Kapat
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
};
