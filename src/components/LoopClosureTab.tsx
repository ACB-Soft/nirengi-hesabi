/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modül 4: Topoloji ve Üçgen (Döngü) Kapanmaları Raporu (Ctrl+L)
 */

import React, { useMemo, useState } from 'react';
import {
  LoopClosure,
  Station,
  BaselineVector,
  AdjustmentResult,
  JobConfig,
} from '../types/gnss';
import {
  enrichLoopClosureEnu,
  LOOP_HORZ_TOL_BASE_M,
  LOOP_VERT_TOL_BASE_M,
  LOOP_TOL_PPM,
} from '../utils/geodesy';
import { MapTab } from './MapTab';
import {
  CheckCircle2,
  AlertTriangle,
  Layers,
  Zap,
  Printer,
} from 'lucide-react';

interface Props {
  loopClosures: LoopClosure[];
  stations: Record<string, Station>;
  baselines: BaselineVector[];
  adjustmentResult: AdjustmentResult | null;
  config?: JobConfig;
  onRecalculateLoops: () => void;
}

type StatusFilter = 'ALL' | 'ACCEPTED' | 'EXCEEDED';

function formatTolMeters(v: number): string {
  return Math.abs(v * 100 - Math.round(v * 100)) < 1e-6 ? v.toFixed(2) : v.toFixed(3);
}

export const LoopClosureTab: React.FC<Props> = ({
  loopClosures,
  stations,
  baselines,
  adjustmentResult,
  config,
  onRecalculateLoops,
}) => {
  const [selectedLoopId, setSelectedLoopId] = useState<string>(loopClosures[0]?.id || '');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');

  const horzTolBaseM =
    config && Number.isFinite(config.horizontalTolerance) && config.horizontalTolerance > 0
      ? config.horizontalTolerance
      : LOOP_HORZ_TOL_BASE_M;
  const vertTolBaseM =
    config && Number.isFinite(config.verticalTolerance) && config.verticalTolerance > 0
      ? config.verticalTolerance
      : LOOP_VERT_TOL_BASE_M;
  const tolPpm = LOOP_TOL_PPM;

  // Always apply current tolerance settings and enrich legacy loops lacking ENU/leg data
  const enrichedLoops = useMemo(() => {
    return loopClosures.map((loop) => {
      if (
        loop.dHzM !== undefined &&
        loop.dUM !== undefined &&
        loop.dHzPpm !== undefined &&
        loop.dUPpm !== undefined &&
        loop.legs &&
        loop.legs.length > 0
      ) {
        const lengthM = loop.totalLengthM;
        const horzTolM = horzTolBaseM + tolPpm * 1e-6 * lengthM;
        const vertTolM = vertTolBaseM + tolPpm * 1e-6 * lengthM;
        const horzAccepted = loop.dHzM <= horzTolM;
        const vertAccepted = loop.dUM <= vertTolM;
        return {
          ...loop,
          horzTolM,
          vertTolM,
          horzAccepted,
          vertAccepted,
          isAccepted: horzAccepted && vertAccepted,
        };
      }
      return enrichLoopClosureEnu(loop, stations, baselines, horzTolBaseM, vertTolBaseM, tolPpm);
    });
  }, [loopClosures, stations, baselines, horzTolBaseM, vertTolBaseM, tolPpm]);

  const selectedLoop =
    enrichedLoops.find((l) => l.id === selectedLoopId) || enrichedLoops[0] || null;

  const totalLoops = enrichedLoops.length;
  const passedLoops = enrichedLoops.filter((l) => l.isAccepted).length;
  const failedLoops = totalLoops - passedLoops;

  const maxDHzM = useMemo(
    () => (enrichedLoops.length > 0 ? Math.max(...enrichedLoops.map((l) => l.dHzM ?? 0)) : 0),
    [enrichedLoops]
  );
  const maxDUM = useMemo(
    () => (enrichedLoops.length > 0 ? Math.max(...enrichedLoops.map((l) => l.dUM ?? 0)) : 0),
    [enrichedLoops]
  );

  const visibleCount = useMemo(() => {
    if (statusFilter === 'ACCEPTED') return passedLoops;
    if (statusFilter === 'EXCEEDED') return failedLoops;
    return totalLoops;
  }, [statusFilter, passedLoops, failedLoops, totalLoops]);

  const handlePrint = () => {
    window.print();
  };

  const tolFormulaText = `Yatay: ${formatTolMeters(horzTolBaseM)} m + ${tolPpm} ppm · Düşey: ${formatTolMeters(vertTolBaseM)} m + ${tolPpm} ppm`;
  const passRatePct = totalLoops > 0 ? ((passedLoops / totalLoops) * 100).toFixed(0) : '0';

  return (
    <div className="space-y-6">
      {/* Print-Only Engineering Report Header */}
      <div className="hidden print-only border-b-2 border-slate-800 pb-3 mb-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-lg font-bold text-slate-900">Üçgen Kapanmaları Raporu</h1>
            <div className="text-lg font-bold text-slate-900 leading-tight mt-0.5">
              {config?.projectName || 'GNSS Ağ Projesi'}
              {config?.institution ? ` · ${config.institution}` : ''}
            </div>
          </div>
          <div className="text-right text-[10px] text-slate-700 font-mono leading-relaxed">
            <div>Zaman Dilimi: GMT+00:00 (UTC / GPS)</div>
          </div>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-1 mt-2.5 pt-2 border-t border-slate-300 text-[10px] text-slate-800">
          <div>
            <span className="text-slate-500">Hesaplayan: </span>
            <span className="font-semibold">{config?.surveyor || '—'}</span>
          </div>
          <div>
            <span className="text-slate-500">Referans Sistemi: </span>
            <span className="font-semibold">
              {config ? `${config.crsSystem} (DOM ${config.dom}°)` : 'TUREF / GRS80'}
            </span>
          </div>
          <div className="col-span-2">
            <span className="text-slate-500">Tolerans Formülü: </span>
            <span className="font-mono font-semibold">{tolFormulaText}</span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 mt-2 pt-2 border-t border-slate-200 text-[10px] text-slate-800 font-mono tabular-nums">
          <span>Toplam Üçgen: <strong>{totalLoops}</strong></span>
          <span>Uygun: <strong className="text-emerald-700">{passedLoops}</strong> (%{passRatePct})</span>
          <span>Aşıldı: <strong className={failedLoops > 0 ? 'text-rose-700' : 'text-slate-800'}>{failedLoops}</strong></span>
          <span>Maks. dHz: <strong>{maxDHzM.toFixed(4)} m</strong></span>
          <span>Maks. dU: <strong>{maxDUM.toFixed(4)} m</strong></span>
        </div>
      </div>

      {/* Screen Header & Summary Strip */}
      <div className="no-print bg-white rounded-xl border border-slate-200 p-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Üçgen Kapanmaları Raporu
            </h2>
            {config?.projectName && (
              <div className="text-base font-bold text-slate-900 leading-tight mt-0.5">
                {config.projectName}
              </div>
            )}
            <p className="text-xs text-slate-500 mt-1">
              {tolFormulaText} · Zaman Dilimi: GMT+00:00 (UTC / GPS)
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onRecalculateLoops}
              className="px-3.5 py-2 text-xs font-semibold bg-sky-600 hover:bg-sky-700 text-white rounded-lg transition cursor-pointer flex items-center gap-1.5"
            >
              <Zap className="w-3.5 h-3.5" />
              <span>Döngüleri Hesapla</span>
            </button>
            <button
              type="button"
              onClick={handlePrint}
              disabled={totalLoops === 0}
              title={totalLoops === 0 ? 'Yazdırılacak üçgen kapanışı bulunmuyor' : 'PDF olarak kaydet veya yazdır'}
              className="px-3.5 py-2 text-xs font-semibold bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 rounded-lg transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5"
            >
              <Printer className="w-3.5 h-3.5 text-slate-600" />
              <span>PDF / Yazdır</span>
            </button>
          </div>
        </div>

        {/* Flat 4-Metric Summary Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mt-4 pt-4 border-t border-slate-100">
          <div>
            <div className="text-[11px] font-medium text-slate-500">Toplam Üçgen</div>
            <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
              {totalLoops}
            </div>
          </div>
          <div>
            <div className="text-[11px] font-medium text-slate-500">Uygun</div>
            <div className="text-lg font-bold font-mono tabular-nums text-emerald-700 mt-0.5">
              {passedLoops}
              <span className="text-xs font-medium text-slate-500 ml-1.5">
                (%{passRatePct})
              </span>
            </div>
          </div>
          <div>
            <div className="text-[11px] font-medium text-slate-500">Aşıldı</div>
            <div
              className={`text-lg font-bold font-mono tabular-nums mt-0.5 ${
                failedLoops > 0 ? 'text-rose-700' : 'text-slate-900'
              }`}
            >
              {failedLoops}
            </div>
          </div>
          <div>
            <div className="text-[11px] font-medium text-slate-500">Maks. dHz / dU (m)</div>
            <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
              {totalLoops > 0 ? (
                <>
                  {maxDHzM.toFixed(4)}
                  <span className="text-slate-400 font-normal mx-1">/</span>
                  {maxDUM.toFixed(4)}
                </>
              ) : (
                '—'
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Main 9-Column Engineering Report Table */}
      <div className="bg-white rounded-xl border border-slate-200 p-5 print:border-0 print:rounded-none print:p-0">
        {/* Screen Filter Bar */}
        <div className="no-print flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3.5 mb-3.5 border-b border-slate-100">
          <div className="flex items-center gap-1 bg-slate-100 p-0.5 rounded-lg w-fit">
            {(
              [
                { key: 'ALL', label: `Tümü (${totalLoops})` },
                { key: 'ACCEPTED', label: `Uygun (${passedLoops})` },
                { key: 'EXCEEDED', label: `Aşıldı (${failedLoops})` },
              ] as const
            ).map((opt) => {
              const active = statusFilter === opt.key;
              return (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setStatusFilter(opt.key)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition cursor-pointer ${
                    active
                      ? 'bg-white text-slate-900 border border-slate-200 font-semibold'
                      : 'text-slate-600 hover:text-slate-900 border border-transparent'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <div className="text-xs text-slate-500">
            Kısayol:{' '}
            <kbd className="px-1.5 py-0.5 bg-slate-100 border border-slate-300 rounded font-mono font-semibold text-slate-700">
              Ctrl+L
            </kbd>
          </div>
        </div>

        {/* Report Table */}
        <div className="overflow-x-auto print:overflow-visible">
          <table className="loop-print-table w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-slate-50 text-slate-700 font-semibold border-y border-slate-200">
                <th className="py-2.5 px-3">Döngü</th>
                <th className="py-2.5 px-2.5 text-right whitespace-nowrap">dHz (m)</th>
                <th className="py-2.5 px-2.5 text-right whitespace-nowrap">dU (m)</th>
                <th className="py-2.5 px-2.5 text-right whitespace-nowrap">Yatay Tol. (m)</th>
                <th className="py-2.5 px-2.5 text-right whitespace-nowrap">Düşey Tol. (m)</th>
                <th className="py-2.5 px-2.5 text-right whitespace-nowrap">dHz (ppm)</th>
                <th className="py-2.5 px-2.5 text-right whitespace-nowrap">dU (ppm)</th>
                <th className="py-2.5 px-2.5 text-right whitespace-nowrap">Uzunluk (m)</th>
                <th className="py-2.5 px-3 text-center whitespace-nowrap">Durum</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {totalLoops === 0 ? (
                <tr>
                  <td colSpan={9} className="py-10 px-4 text-center text-slate-500">
                    Ağda henüz kapalı üçgen döngüsü bulunmuyor. İstasyonlar ve çözülmüş bazlar
                    oluşturulduktan sonra <strong>Döngüleri Hesapla</strong> ile raporu üretebilirsiniz.
                  </td>
                </tr>
              ) : (
                <>
                  {enrichedLoops.map((loop) => {
                    const isSelected = selectedLoop?.id === loop.id;
                    const matchesFilter =
                      statusFilter === 'ALL' ||
                      (statusFilter === 'ACCEPTED' && loop.isAccepted) ||
                      (statusFilter === 'EXCEEDED' && !loop.isAccepted);

                    const dHzM = loop.dHzM ?? 0;
                    const dUM = loop.dUM ?? 0;
                    const horzTolM = loop.horzTolM ?? 0;
                    const vertTolM = loop.vertTolM ?? 0;
                    const dHzPpm = loop.dHzPpm ?? 0;
                    const dUPpm = loop.dUPpm ?? 0;
                    const horzOk = loop.horzAccepted ?? dHzM <= horzTolM;
                    const vertOk = loop.vertAccepted ?? dUM <= vertTolM;
                    const legs = loop.legs ?? [];

                    return (
                      <tr
                        key={loop.id}
                        onClick={() => setSelectedLoopId(loop.id)}
                        className={`cursor-pointer transition hover:bg-slate-50 print:bg-transparent ${
                          isSelected ? 'bg-sky-50/70' : ''
                        } ${matchesFilter ? '' : 'hidden print:table-row'}`}
                      >
                        <td className="py-2.5 px-3 align-top">
                          <div className="space-y-0.5 font-mono text-[11px] leading-snug text-slate-800 whitespace-nowrap">
                            {legs.length > 0 ? (
                              legs.map((leg) => (
                                <div key={`${loop.id}-${leg.baselineId}`}>
                                  <span className="font-semibold">
                                    {leg.fromName}-{leg.toName}
                                  </span>
                                  {leg.startTimeUtc && (
                                    <span className="text-slate-500 ml-1">
                                      ({leg.startTimeUtc})
                                    </span>
                                  )}
                                </div>
                              ))
                            ) : (
                              <div className="font-semibold">{loop.name}</div>
                            )}
                          </div>
                        </td>
                        <td
                          className={`py-2.5 px-2.5 text-right font-mono tabular-nums align-middle whitespace-nowrap ${
                            horzOk ? 'text-slate-900' : 'text-rose-700 font-semibold'
                          }`}
                        >
                          {dHzM.toFixed(4)}
                        </td>
                        <td
                          className={`py-2.5 px-2.5 text-right font-mono tabular-nums align-middle whitespace-nowrap ${
                            vertOk ? 'text-slate-900' : 'text-rose-700 font-semibold'
                          }`}
                        >
                          {dUM.toFixed(4)}
                        </td>
                        <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-slate-600 align-middle whitespace-nowrap">
                          {horzTolM.toFixed(4)}
                        </td>
                        <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-slate-600 align-middle whitespace-nowrap">
                          {vertTolM.toFixed(4)}
                        </td>
                        <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-slate-800 align-middle whitespace-nowrap">
                          {dHzPpm.toFixed(2)}
                        </td>
                        <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-slate-800 align-middle whitespace-nowrap">
                          {dUPpm.toFixed(2)}
                        </td>
                        <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-slate-800 align-middle whitespace-nowrap">
                          {loop.totalLengthM.toFixed(4)}
                        </td>
                        <td className="py-2.5 px-3 text-center align-middle whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1 font-semibold ${
                              loop.isAccepted ? 'text-emerald-700' : 'text-rose-700'
                            }`}
                          >
                            {loop.isAccepted ? (
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0 print:hidden" />
                            ) : (
                              <AlertTriangle className="w-3.5 h-3.5 shrink-0 print:hidden" />
                            )}
                            <span>{loop.isAccepted ? 'Uygun' : 'Aşıldı'}</span>
                          </span>
                        </td>
                      </tr>
                    );
                  })}

                  {visibleCount === 0 && (
                    <tr className="print:hidden">
                      <td colSpan={9} className="py-8 text-center text-slate-500">
                        Seçili filtreye uygun üçgen kapanışı bulunamadı.
                      </td>
                    </tr>
                  )}
                </>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Selected Loop 3D Detail Panel (Screen Only) */}
      {selectedLoop && (
        <div className="no-print bg-white rounded-xl border border-slate-200 p-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Seçili Üçgen Detayı: {selectedLoop.name}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
                Çevre: {selectedLoop.totalLengthM.toFixed(4)} m ({selectedLoop.totalLengthKm.toFixed(3)} km) · Bağıl Hassasiyet: {selectedLoop.relativePrecision}
              </p>
            </div>
            <div
              className={`text-xs font-semibold flex items-center gap-1.5 ${
                selectedLoop.isAccepted ? 'text-emerald-700' : 'text-rose-700'
              }`}
            >
              {selectedLoop.isAccepted ? (
                <CheckCircle2 className="w-4 h-4" />
              ) : (
                <AlertTriangle className="w-4 h-4" />
              )}
              <span>{selectedLoop.isAccepted ? 'Tolerans İçi (Uygun)' : 'Tolerans Dışı (Aşıldı)'}</span>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 mt-4">
            {/* Vectorial ECEF & ENU Breakdown */}
            <div className="lg:col-span-5 space-y-3">
              <div className="text-xs font-semibold text-slate-700">
                3D Vektörel Kapanış Bileşenleri (ECEF & ENU)
              </div>
              <div className="grid grid-cols-3 gap-2.5 font-mono tabular-nums text-xs">
                <div className="p-2.5 bg-slate-50 rounded-lg border border-slate-200">
                  <div className="text-[10px] text-slate-500 font-sans">wX</div>
                  <div className="font-bold text-slate-900 mt-0.5">
                    {selectedLoop.sumDX.toFixed(1)} mm
                  </div>
                </div>
                <div className="p-2.5 bg-slate-50 rounded-lg border border-slate-200">
                  <div className="text-[10px] text-slate-500 font-sans">wY</div>
                  <div className="font-bold text-slate-900 mt-0.5">
                    {selectedLoop.sumDY.toFixed(1)} mm
                  </div>
                </div>
                <div className="p-2.5 bg-slate-50 rounded-lg border border-slate-200">
                  <div className="text-[10px] text-slate-500 font-sans">wZ</div>
                  <div className="font-bold text-slate-900 mt-0.5">
                    {selectedLoop.sumDZ.toFixed(1)} mm
                  </div>
                </div>
              </div>

              <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg px-3.5 text-xs">
                <div className="py-2 flex items-center justify-between">
                  <span className="text-slate-600">Toplam 3D Hata (w)</span>
                  <span className="font-mono tabular-nums font-bold text-slate-900">
                    {selectedLoop.totalMisclosure.toFixed(1)} mm
                  </span>
                </div>
                <div className="py-2 flex items-center justify-between">
                  <span className="text-slate-600">İşaretli Düşey Hata (dU)</span>
                  <span className="font-mono tabular-nums font-semibold text-slate-900">
                    {(selectedLoop.signedDUM ?? selectedLoop.dUM ?? 0) >= 0 ? '+' : ''}
                    {(selectedLoop.signedDUM ?? selectedLoop.dUM ?? 0).toFixed(4)} m
                  </span>
                </div>
                <div className="py-2 flex items-center justify-between">
                  <span className="text-slate-600">Yatay Kapanış / Tolerans</span>
                  <span
                    className={`font-mono tabular-nums font-semibold ${
                      (selectedLoop.horzAccepted ?? true) ? 'text-emerald-700' : 'text-rose-700'
                    }`}
                  >
                    {(selectedLoop.dHzM ?? 0).toFixed(4)} / {(selectedLoop.horzTolM ?? 0).toFixed(4)} m
                  </span>
                </div>
                <div className="py-2 flex items-center justify-between">
                  <span className="text-slate-600">Düşey Kapanış / Tolerans</span>
                  <span
                    className={`font-mono tabular-nums font-semibold ${
                      (selectedLoop.vertAccepted ?? true) ? 'text-emerald-700' : 'text-rose-700'
                    }`}
                  >
                    {(selectedLoop.dUM ?? 0).toFixed(4)} / {(selectedLoop.vertTolM ?? 0).toFixed(4)} m
                  </span>
                </div>
              </div>
            </div>

            {/* Baseline Legs */}
            <div className="lg:col-span-7 space-y-3">
              <div className="text-xs font-semibold text-slate-700">
                Döngüyü Oluşturan Baz Vektörleri
              </div>
              <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
                {(selectedLoop.legs ?? []).map((leg) => (
                  <div
                    key={`${selectedLoop.id}-detail-${leg.baselineId}`}
                    className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs"
                  >
                    <div className="flex items-center gap-2 font-mono">
                      <span
                        className={`w-5 text-center font-bold ${
                          leg.direction > 0 ? 'text-emerald-700' : 'text-amber-700'
                        }`}
                        title={leg.direction > 0 ? 'İleri yön (+)' : 'Ters yön (-)'}
                      >
                        {leg.direction > 0 ? '+' : '−'}
                      </span>
                      <span className="font-semibold text-slate-900">{leg.baselineId}</span>
                      <span className="text-slate-500">
                        {leg.fromName} → {leg.toName}
                      </span>
                    </div>
                    <div className="font-mono tabular-nums text-[11px] text-slate-600 sm:text-right">
                      {leg.lengthM.toFixed(4)} m
                      {leg.startTimeUtc && (
                        <span className="text-slate-400 ml-2">{leg.startTimeUtc} UTC</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Network Map Section (Screen Only) */}
      <div className="no-print bg-white rounded-xl border border-slate-200 p-5">
        <h3 className="text-sm font-bold text-slate-900 border-b border-slate-100 pb-3 mb-3 flex items-center gap-2">
          <Layers className="w-4 h-4 text-slate-600" />
          <span>İnteraktif Jeodezik Ağ Haritası (Üçgen Kapanışları & Ağ Yapısı)</span>
        </h3>
        <MapTab
          stations={stations}
          baselines={baselines}
          loopClosures={enrichedLoops}
          adjustmentResult={adjustmentResult}
          selectedLoopId={selectedLoop?.id}
          onSelectLoop={setSelectedLoopId}
          embedded
        />
      </div>
    </div>
  );
};
