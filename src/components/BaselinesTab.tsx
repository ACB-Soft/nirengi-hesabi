/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * Modül 3: Baz Vektörü Türetme ve RTKLIB Çift Fark Çözüm Modülü (Faz 3)
 * Full carrier-phase double-difference solver, LAMBDA ambiguity resolution,
 * 3x3 positive-definite variance-covariance matrix inspection, and batch network processing.
 */

import React, { useState, useMemo } from 'react';
import { BaselineVector, Station, IgsSp3File, JobConfig } from '../types/gnss';
import {
  solveDoubleDifferenceBaselineAsync,
  DoubleDifferenceSolution,
} from '../utils/rtklibEngine';
import {
  Share2,
  Cpu,
  CheckCircle2,
  AlertTriangle,
  Plus,
  Trash2,
  Eye,
  Filter,
  Play,
  Check,
  RefreshCw,
  Compass,
  Satellite,
  Layers,
  Sparkles,
  Sliders,
  X,
  FileText,
  Activity,
  Zap,
  Upload,
  Orbit,
} from 'lucide-react';
import { WorkerProgressMessage } from '../workers/gnssBaselineWorker';
import { BroadcastEphemeris, IonoParameters, Sp3OrbitData, parseFullSp3File } from '../utils/rinexNavParser';
import { getUncalibratedStations, getUnconfirmedHeightTypeStations } from '../utils/antennaCatalogManager';
import {
  getBlockedDurationStations,
  getMissingVelocityStations,
  computeCommonOverlapMinutes,
  formatDurationHoursMinutes,
} from '../utils/gnssQcGates';

interface Props {
  baselines: BaselineVector[];
  stations: Record<string, Station>;
  config?: JobConfig;
  ephemerisMap?: Record<string, BroadcastEphemeris[]>;
  sp3Orbit?: Sp3OrbitData | null;
  loadedSp3File?: IgsSp3File | null;
  ionoParams?: IonoParameters;
  elevationMask?: number;
  frequencies?: 'L1' | 'L1+L2' | 'Multi-GNSS';
  onUpdateBaseline: (baseline: BaselineVector) => void;
  onAddBaseline: (baseline: BaselineVector) => void;
  onDeleteBaseline: (id: string) => void;
  onRunRtklibSimulation: () => void;
  onGenerateBaselines?: () => void;
  onSp3Loaded?: (sp3Data: Sp3OrbitData) => void;
  onUploadAtxFile?: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onNavigateTab?: (tab: string) => void;
  isWorkerProcessing?: boolean;
  workerProgress?: WorkerProgressMessage | null;
}

export const BaselinesTab: React.FC<Props> = ({
  baselines,
  stations,
  config,
  ephemerisMap = {},
  sp3Orbit = null,
  loadedSp3File = null,
  ionoParams,
  elevationMask = 10,
  frequencies = 'L1+L2',
  onUpdateBaseline,
  onAddBaseline,
  onDeleteBaseline,
  onRunRtklibSimulation,
  onGenerateBaselines,
  onSp3Loaded,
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

  const uncalibratedStations = useMemo(() => {
    return getUncalibratedStations(stations);
  }, [stations]);
  const unconfirmedHeightStations = useMemo(() => {
    return getUnconfirmedHeightTypeStations(stations);
  }, [stations]);
  const blockedDurationStations = useMemo(() => {
    return getBlockedDurationStations(stations, minSessionMinutes);
  }, [stations, minSessionMinutes]);
  const missingVelocityStations = useMemo(() => {
    return getMissingVelocityStations(stations, config);
  }, [stations, config]);

  const hasSp3Orbit = !!sp3Orbit;
  const isSolveBlocked =
    uncalibratedStations.length > 0 ||
    unconfirmedHeightStations.length > 0 ||
    blockedDurationStations.length > 0 ||
    missingVelocityStations.length > 0 ||
    !hasSp3Orbit;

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
  const [singleSolution, setSingleSolution] = useState<DoubleDifferenceSolution | null>(null);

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
      if (file.name.toLowerCase().endsWith('.gz') || file.type.includes('gzip')) {
        const ds = new DecompressionStream('gzip');
        const stream = file.stream().pipeThrough(ds);
        text = await new Response(stream).text();
      } else {
        text = await file.text();
      }
      const parsed = text ? parseFullSp3File(text, file.name) : null;
      if (parsed && onSp3Loaded) {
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

  // Open single baseline solver
  const handleOpenSolver = async () => {
    if (!hasSp3Orbit) {
      setSolverNotice('Gerçek çift fark baz çözümü için yalnızca IGS Hassas Yörünge (.SP3) dosyası kabul edilmektedir.');
      return;
    }
    setSolverNotice(null);
    setIsSolverModalOpen(true);
    if (stationList.length >= 2) {
      const baseStn = stationList.find((s) => s.type === 'CORS') || stationList[0];
      const roverStn = stationList.find((s) => s.id !== baseStn.id) || stationList[1];
      setFromStationId(baseStn.id);
      setToStationId(roverStn.id);

      setIsSolvingSingle(true);
      try {
        const sol = await solveDoubleDifferenceBaselineAsync(baseStn, roverStn, {
          ephemerisMap,
          sp3Orbit,
          iono: ionoParams,
          elevationMaskDeg: elevationMask,
          frequencies,
          zwdThresholdKm,
          enableSolidEarthTide,
          minSessionMinutes,
        });
        setSingleSolution(sol);
      } finally {
        setIsSolvingSingle(false);
      }
    }
  };

  const handleCalculateSingle = async (fromId: string, toId: string) => {
    const st1 = stations[fromId];
    const st2 = stations[toId];
    if (st1 && st2 && fromId !== toId) {
      setIsSolvingSingle(true);
      try {
        const sol = await solveDoubleDifferenceBaselineAsync(st1, st2, {
          ephemerisMap,
          sp3Orbit,
          iono: ionoParams,
          elevationMaskDeg: elevationMask,
          frequencies,
          zwdThresholdKm,
          enableSolidEarthTide,
          minSessionMinutes,
        });
        setSingleSolution(sol);
      } finally {
        setIsSolvingSingle(false);
      }
    }
  };

  const handleAddSingleToNetwork = () => {
    if (!singleSolution) return;

    const newId = `BASE_${String(totalCount + 1).padStart(2, '0')}`;
    const newBaseline: BaselineVector = {
      id: newId,
      fromId: singleSolution.fromId,
      toId: singleSolution.toId,
      dX: singleSolution.dX,
      dY: singleSolution.dY,
      dZ: singleSolution.dZ,
      length: singleSolution.length,
      qxx: singleSolution.covMatrix.qxx,
      qyy: singleSolution.covMatrix.qyy,
      qzz: singleSolution.covMatrix.qzz,
      qxy: singleSolution.covMatrix.qxy,
      qyz: singleSolution.covMatrix.qyz,
      qzx: singleSolution.covMatrix.qzx,
      solutionType: singleSolution.status,
      ratio: singleSolution.ratio,
      fixedAmbiguityPct: singleSolution.fixedAmbiguityPct,
      rms: singleSolution.rmsMeters,
      durationMin: singleSolution.durationMin,
      satellites: singleSolution.commonSatellites.length,
      pdop: singleSolution.pdop,
      orbitSource: singleSolution.orbitSource,
      frequencyMode: singleSolution.frequencyMode,
      commonEpochs: singleSolution.commonEpochs,
      cycleSlips: singleSolution.cycleSlips,
      zwdEstimatedMm: singleSolution.zwdEstimatedMm,
      tideCorrectionApplied: singleSolution.tideCorrectionApplied,
      lowAmbiguityDownweighted: singleSolution.fixedAmbiguityPct !== undefined && singleSolution.fixedAmbiguityPct < 50,
      pivotSatellite: singleSolution.pivotSatellite,
      diagnostics: singleSolution.diagnostics,
    };

    onAddBaseline(newBaseline);
    setSelectedBaselineId(newId);
    setIsSolverModalOpen(false);
  };

  // Selected baseline std deviations (mm)
  const selSigmaX = selectedBaseline ? Math.sqrt(selectedBaseline.qxx) * 1000.0 : 0;
  const selSigmaY = selectedBaseline ? Math.sqrt(selectedBaseline.qyy) * 1000.0 : 0;
  const selSigmaZ = selectedBaseline ? Math.sqrt(selectedBaseline.qzz) * 1000.0 : 0;
  const selSigmaSpatial = Math.sqrt(selSigmaX * selSigmaX + selSigmaY * selSigmaY + selSigmaZ * selSigmaZ);

  return (
    <div className="space-y-6 animate-in fade-in">
      {/* Module Overview Banner */}
      <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5">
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
            {onSp3Loaded && (
              <label
                className="px-3 py-2 text-xs font-semibold bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 rounded-xl shadow-2xs transition flex items-center gap-1.5 cursor-pointer"
                title="Yalnızca IGS Hassas Yörünge (.SP3 / .sp3.gz) Yükle"
              >
                <Orbit className="w-3.5 h-3.5 text-amber-600" />
                <span>{loadedSp3File ? '.SP3 Değiştir' : 'IGS .SP3 Yükle'}</span>
                <input
                  type="file"
                  accept=".sp3,.eph,.SP3,.gz,.Z"
                  onChange={handleSp3FileUpload}
                  className="hidden"
                />
              </label>
            )}

            {stationCount >= 2 && (
              <button
                onClick={() => {
                  if (isSolveBlocked) {
                    setSolverNotice('Baz çözümü öncesinde SP3 yörünge, anten kalibrasyonu, ölçü türü, ≥60 dk oturum ve hız vektörü koşullarını tamamlayınız.');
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

        {/* Fail-Safe Protection Banner for Uncalibrated Antennas */}
        {uncalibratedStations.length > 0 && (
          <div className="p-4 bg-rose-50 border border-rose-300 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-rose-950 animate-in fade-in">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-rose-600 text-white flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5 text-white" />
              </div>
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <h4 className="text-sm font-extrabold text-rose-950">
                    Baz Çözümü &amp; Ağ Dengeleme Bloke Edildi ({uncalibratedStations.length} İstasyon Kalibrasyonsuz)
                  </h4>
                  <span className="text-[11px] font-mono font-semibold text-rose-800">
                    ▲ IGS ANTEX Güvenlik Koruması
                  </span>
                </div>
                <p className="text-xs text-rose-800 leading-relaxed">
                  Eksik Noktalar: <strong>{uncalibratedStations.map((s) => `${s.name} (${s.antenna?.model || s.antenna?.rawRinexModel || 'Tanımsız'})`).join(', ')}</strong>.
                  Faz merkezi ofsetleri (PCO/PCV) olmadan çift fark bağıl koordinat hesabı <strong>5–15 cm düşey kota hatasına</strong> sebep olacağı için baz çözümü durdurulmuştur.
                </p>
              </div>
            </div>

            <div className="shrink-0 flex items-center gap-2 flex-wrap">
              {onUploadAtxFile && (
                <label className="px-3.5 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer shadow-sm active:scale-95">
                  <Upload className="w-3.5 h-3.5 text-white" />
                  <span>Buradan ATX Yükle</span>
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

        {/* Mandatory Velocity Gate Banner for Fixed/CORS Stations */}
        {missingVelocityStations.length > 0 && (
          <div className="mt-3 p-4 bg-indigo-50 border border-indigo-300 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-indigo-950">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-indigo-600 text-white flex items-center justify-center shrink-0">
                <Activity className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h4 className="text-sm font-bold text-indigo-950">
                  ▲ Sabit (CORS) İstasyon Hız Vektörü Girilmesi Zorunlu ({missingVelocityStations.length} Sabit İstasyon)
                </h4>
                <p className="text-xs text-indigo-900 leading-relaxed">
                  Hız vektörü (Ve/Vn/Vu) girilmemiş sabit noktalar: <strong className="font-mono">{missingVelocityStations.map((s) => s.name).join(', ')}</strong>. Sabit istasyon hızları girildiğinde gezici (Rover) noktaların hızları IDW ile otomatik hesaplanır.
                </p>
              </div>
            </div>
            {onNavigateTab && (
              <button
                type="button"
                onClick={() => onNavigateTab('stations')}
                className="shrink-0 px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold transition cursor-pointer"
              >
                Sabit Hızları Gir &rarr;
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
                  Yerli GNSS Motoru: {workerProgress ? `${workerProgress.fromName} → ${workerProgress.toName}` : 'Başlatılıyor...'}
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
              <span>IGS .SP3 Hassas Yörünge &amp; LAMBDA Tamsayı Belirsizlik Çözümü Aktif</span>
            </div>
          </div>
        )}

        {/* SP3-Only Orbit Status Badge */}
        {!isWorkerProcessing && (
          <div
            className={`mt-3 p-2.5 rounded-xl text-xs flex items-center justify-between font-medium border ${
              hasSp3Orbit
                ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
                : 'bg-amber-50 border-amber-300 text-amber-950'
            }`}
          >
            <div className="flex items-center gap-2">
              <Orbit className={`w-4 h-4 ${hasSp3Orbit ? 'text-emerald-600' : 'text-amber-600'}`} />
              <span>
                {loadedSp3File
                  ? `● IGS .SP3 Hassas Yörünge Aktif: ${loadedSp3File.fileName} (${loadedSp3File.satelliteCount} Uydu, 10-pt Lagrange)`
                  : '▲ Gerçek çift fark baz çözümü için yalnızca IGS Hassas Yörünge (.SP3) dosyası yüklenmelidir (.nav kabul edilmez).'}
              </span>
            </div>
            <span className="text-[10px] font-mono bg-white px-2 py-0.5 rounded border border-slate-200 text-slate-700">
              {loadedSp3File ? 'SP3 < 2 cm' : 'SP3 Zorunlu'}
            </span>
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
              {totalCount > 0 ? `${meanRatio.toFixed(1)} / ${meanPdop.toFixed(1)}` : '—'}
            </div>
            <div className="text-[10px] text-indigo-700">
              {totalCount > 0 ? (meanPdop <= 3.0 ? 'Sağlam Geometri' : 'Zayıf Geometri') : 'Hesaplama Bekleniyor'}
            </div>
          </div>
        </div>
      </div>

      {/* Main Grid: Baselines Table & Selected Baseline Details */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        
        {/* Left Column: Baselines Table (8 cols) */}
        <div className="lg:col-span-8 bg-white rounded-2xl shadow-sm border border-slate-200 p-5 space-y-4">
          <div className="flex items-center justify-between flex-wrap gap-2 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <Share2 className="w-4 h-4 text-sky-600" />
              <h3 className="text-sm font-bold text-slate-900">Çözülmüş Baz Vektörleri ({totalCount})</h3>
            </div>

            <div className="flex items-center gap-1.5 text-xs">
              <Filter className="w-3.5 h-3.5 text-slate-400" />
              <button
                onClick={() => setFilterType('ALL')}
                className={`px-2.5 py-1 rounded-lg font-semibold transition ${
                  filterType === 'ALL' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                Tümü ({totalCount})
              </button>
              <button
                onClick={() => setFilterType('FIX')}
                className={`px-2.5 py-1 rounded-lg font-semibold transition ${
                  filterType === 'FIX' ? 'bg-emerald-600 text-white' : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                }`}
              >
                Fix ({fixCount})
              </button>
              <button
                onClick={() => setFilterType('FLOAT')}
                className={`px-2.5 py-1 rounded-lg font-semibold transition ${
                  filterType === 'FLOAT' ? 'bg-amber-600 text-white' : 'bg-amber-50 text-amber-700 hover:bg-amber-100'
                }`}
              >
                Float ({totalCount - fixCount})
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-slate-50 text-slate-700 font-semibold border-b border-slate-200 whitespace-nowrap">
                  <th className="py-2.5 px-3">Durum</th>
                  <th className="py-2.5 px-3">Baz ID</th>
                  <th className="py-2.5 px-3">Başlangıç → Bitiş</th>
                  <th className="py-2.5 px-3 text-right">Uzunluk (m)</th>
                  <th className="py-2.5 px-3 text-right">ΔX (m)</th>
                  <th className="py-2.5 px-3 text-right">ΔY (m)</th>
                  <th className="py-2.5 px-3 text-right">ΔZ (m)</th>
                  <th className="py-2.5 px-3 text-center">Çözüm</th>
                  <th className="py-2.5 px-3 text-center">Belirsizlik (%)</th>
                  <th className="py-2.5 px-3 text-center">Model / Atmosfer</th>
                  <th className="py-2.5 px-3 text-center">Ratio</th>
                  <th className="py-2.5 px-3 text-center">Ağda?</th>
                  <th className="py-2.5 px-3 text-center">İşlem</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                {filteredBaselines.length === 0 ? (
                  <tr>
                    <td colSpan={13} className="py-10 text-center text-slate-400 font-sans">
                      Henüz baz vektörü bulunmuyor. İstasyonları ve .SP3 yörüngesini yükledikten sonra &quot;Ağ Bazlarını Çöz&quot; veya &quot;Tekil Baz Çöz&quot; butonunu kullanınız.
                    </td>
                  </tr>
                ) : (
                  filteredBaselines.map((b) => {
                    const isSelected = b.id === selectedBaselineId;
                    const isFix = b.solutionType === 'FIX';
                    const isLowAmb = b.fixedAmbiguityPct !== undefined && b.fixedAmbiguityPct < 50;

                    return (
                      <tr
                        key={b.id}
                        onClick={() => setSelectedBaselineId(b.id)}
                        className={`hover:bg-slate-50 transition cursor-pointer ${
                          isSelected ? 'bg-sky-50/70 font-semibold' : ''
                        } ${b.excluded ? 'opacity-50 line-through bg-slate-50' : ''}`}
                      >
                        <td className="py-2.5 px-3">
                          <span
                            className={`inline-block w-2.5 h-2.5 rounded-full ${
                              b.excluded ? 'bg-slate-400' : isFix ? 'bg-emerald-500' : 'bg-amber-500'
                            }`}
                          />
                        </td>
                        <td className="py-2.5 px-3 font-bold text-slate-900">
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
                          {b.fromId} → {b.toId}
                        </td>
                        <td className="py-2.5 px-3 text-right font-bold text-slate-900">
                          {b.length.toFixed(3)}
                        </td>
                        <td className="py-2.5 px-3 text-right text-slate-700">{b.dX.toFixed(4)}</td>
                        <td className="py-2.5 px-3 text-right text-slate-700">{b.dY.toFixed(4)}</td>
                        <td className="py-2.5 px-3 text-right text-slate-700">{b.dZ.toFixed(4)}</td>
                        <td className="py-2.5 px-3 text-center">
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
                        <td className="py-2.5 px-3 text-center whitespace-nowrap">
                          {b.fixedAmbiguityPct !== undefined ? (
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                                isLowAmb
                                  ? 'bg-amber-100 text-amber-950 border-amber-300'
                                  : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              }`}
                              title={isLowAmb ? 'Faz belirsizliği çözme oranı %50 altında: Ağ dengelemesinde ağırlığı düşürülür' : 'Yeterli faz belirsizliği çözme oranı'}
                            >
                              {isLowAmb ? '▲ ' : '● '}
                              %{b.fixedAmbiguityPct.toFixed(0)}
                            </span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-center font-sans text-[10px] whitespace-nowrap">
                          <div className="flex flex-col items-center gap-0.5">
                            {b.zwdEstimatedMm !== undefined ? (
                              <span className="font-mono text-indigo-800 font-semibold">
                                ΔZWD: {b.zwdEstimatedMm.toFixed(1)} mm
                              </span>
                            ) : (
                              <span className="text-slate-500">Saastamoinen</span>
                            )}
                            {b.tideCorrectionApplied && (
                              <span className="text-[9px] text-emerald-700 font-semibold">Gelgit ●</span>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-center text-slate-800 font-bold">
                          {b.ratio ? b.ratio.toFixed(1) : '-'}
                        </td>
                        <td className="py-2.5 px-3 text-center">
                          <button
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
                        <td className="py-2.5 px-3 text-center font-sans">
                          <button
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
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Right Column: Selected Baseline Details & 3x3 Covariance Matrix (4 cols) */}
        <div className="lg:col-span-4 space-y-4">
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
                    {(selectedBaseline.rms * 1000).toFixed(1)} mm
                  </span>
                  <span className="text-[10px] text-slate-500 block">
                    PDOP: {selectedBaseline.pdop.toFixed(1)} • {selectedBaseline.orbitSource || 'NAV'}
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
                  <span>Gerçek RINEX EKF ve LAMBDA tamsayı çözümü hesaplanıyor...</span>
                </div>
              )}

              {/* Live Solution Results */}
              {singleSolution && !isSolvingSingle && (
                <div className="space-y-4 pt-2">
                  <div className="p-4 rounded-2xl bg-sky-50/70 border border-sky-200 flex items-center justify-between">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-extrabold text-sky-950">
                          {singleSolution.fromId} → {singleSolution.toId}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                            singleSolution.status === 'FIX'
                              ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                              : 'bg-amber-100 text-amber-800 border-amber-300'
                          }`}
                        >
                          {singleSolution.status} (Ratio: {singleSolution.ratio.toFixed(1)})
                        </span>
                      </div>
                      <div className="text-xs text-sky-800 mt-1 font-mono">
                        3D Uzunluk: <strong>{singleSolution.length.toFixed(3)} m</strong> • Pivot Uydu: <strong>{singleSolution.pivotSatellite || '-'}</strong> • Epok: <strong>{singleSolution.commonEpochs ?? '-'}</strong>
                      </div>
                      {singleSolution.diagnostics && (
                        <div className="text-[11px] text-amber-800 mt-1">{singleSolution.diagnostics}</div>
                      )}
                    </div>

                    <div className="text-right">
                      <span className="text-[10px] text-slate-500 font-bold block">3D KESİNLİK</span>
                      <span className="text-base font-black font-mono text-emerald-700">
                        ±{singleSolution.stdDevMm.sigmaSpatial} mm
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-3 text-xs font-mono">
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                      <span className="text-[10px] text-slate-400 block font-sans font-bold">ΔX BİLEŞENİ</span>
                      <span className="text-sm font-bold text-slate-900">{singleSolution.dX.toFixed(4)} m</span>
                      <span className="text-[10px] text-slate-500 block">σX: ±{singleSolution.stdDevMm.sigmaX} mm</span>
                    </div>
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                      <span className="text-[10px] text-slate-400 block font-sans font-bold">ΔY BİLEŞENİ</span>
                      <span className="text-sm font-bold text-slate-900">{singleSolution.dY.toFixed(4)} m</span>
                      <span className="text-[10px] text-slate-500 block">σY: ±{singleSolution.stdDevMm.sigmaY} mm</span>
                    </div>
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                      <span className="text-[10px] text-slate-400 block font-sans font-bold">ΔZ BİLEŞENİ</span>
                      <span className="text-sm font-bold text-slate-900">{singleSolution.dZ.toFixed(4)} m</span>
                      <span className="text-[10px] text-slate-500 block">σZ: ±{singleSolution.stdDevMm.sigmaZ} mm</span>
                    </div>
                  </div>

                  <div>
                    <h4 className="text-xs font-bold text-slate-800 mb-2">Tam Varyans-Kovaryans Matrisi Q (3x3)</h4>
                    <div className="bg-slate-950 text-slate-200 p-3 rounded-xl font-mono text-[11px] space-y-1">
                      <div className="flex justify-between">
                        <span className="text-sky-400">Qxx: {singleSolution.covMatrix.qxx.toExponential(3)}</span>
                        <span className="text-slate-400">Qxy: {singleSolution.covMatrix.qxy.toExponential(3)}</span>
                        <span className="text-slate-400">Qxz: {singleSolution.covMatrix.qzx.toExponential(3)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-400">Qyx: {singleSolution.covMatrix.qxy.toExponential(3)}</span>
                        <span className="text-sky-400">Qyy: {singleSolution.covMatrix.qyy.toExponential(3)}</span>
                        <span className="text-slate-400">Qyz: {singleSolution.covMatrix.qyz.toExponential(3)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-400">Qzx: {singleSolution.covMatrix.qzx.toExponential(3)}</span>
                        <span className="text-slate-400">Qzy: {singleSolution.covMatrix.qyz.toExponential(3)}</span>
                        <span className="text-sky-400">Qzz: {singleSolution.covMatrix.qzz.toExponential(3)}</span>
                      </div>
                    </div>
                  </div>
                </div>
              )}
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
