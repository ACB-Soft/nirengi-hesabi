/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Plane + Height (2D Yatay + 1D Düşey) Ağ Dengelemesi Sonuç ve Matris Teşhis Bileşeni
 * Grounded in Topcon Tools Plane+Height & Geodetic Inner-Constraint Standards.
 */

import React, { useState } from 'react';
import { AdjustmentResult, JobConfig } from '../types/gnss';
import { calculateAntennaPhaseCenterHeight } from '../utils/geodesy';
import {
  AlertTriangle,
  Sliders,
  Layers,
  Compass,
  Cpu,
  Info,
  Activity,
  Radio,
} from 'lucide-react';

interface Props {
  adjustmentResult: AdjustmentResult;
  config: JobConfig;
  onExcludeOutliersAndReAdjust?: (outlierIds: string[]) => void;
}

function getUweStatus(uwe: number, lower: number, upper: number): {
  glyph: string;
  label: string;
  className: string;
} {
  if (uwe > upper) {
    return {
      glyph: '✖',
      label: 'Üst Sınır Üstü (Model / Kaba Hata)',
      className: 'text-rose-700',
    };
  }
  if (uwe < lower) {
    return {
      glyph: '▲',
      label: 'Alt Sınır Altı (Konservatif Kovaryans)',
      className: 'text-amber-700',
    };
  }
  return {
    glyph: '●',
    label: 'Aralık İçi (Model Uyumlu)',
    className: 'text-emerald-700',
  };
}

export const NetworkAdjustmentResultsView: React.FC<Props> = ({
  adjustmentResult,
  config,
  onExcludeOutliersAndReAdjust,
}) => {
  const [selectedSubTab, setSelectedSubTab] = useState<'coords' | 'residuals' | 'ellipses' | 'matrix'>('coords');
  const [selectedEllipseStationId, setSelectedEllipseStationId] = useState<string>('');
  const [coordViewMode, setCoordViewMode] = useState<'standard' | 'antenna_levels'>('standard');

  const stationList = Object.values(adjustmentResult.stations);
  const activeStation = stationList.find((s) => s.id === selectedEllipseStationId) || stationList[0];
  const hasFixedDatum = adjustmentResult.fixedStationIds.length > 0;

  const diag = adjustmentResult.matrixDiagnostics;
  const planeStats = adjustmentResult.planeStats;
  const heightStats = adjustmentResult.heightStats;
  const totalUnknowns = adjustmentResult.totalUnknowns;
  const datumDefect = adjustmentResult.datumDefect ?? 3;
  const independentUnknowns = adjustmentResult.independentUnknowns ?? Math.max(0, totalUnknowns - datumDefect);

  const planeStatus = planeStats
    ? getUweStatus(planeStats.uwe, planeStats.uweLowerBound, planeStats.uweUpperBound)
    : null;
  const heightStatus = heightStats
    ? getUweStatus(heightStats.uwe, heightStats.uweLowerBound, heightStats.uweUpperBound)
    : null;

  return (
    <div className="space-y-4 animate-in fade-in">
      {/* Top Plane+Height Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-3 bg-white border border-slate-200 rounded-xl">
          <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">
            Plane UWE (2D Yatay)
          </span>
          <div className="flex items-baseline justify-between gap-2 mt-1">
            <span className="text-lg font-bold font-mono tabular-nums text-slate-900">
              {(planeStats?.uwe ?? adjustmentResult.sigma0Aposteriori).toFixed(4)}
            </span>
            {planeStats && (
              <span className="text-[11px] font-mono tabular-nums text-slate-500">
                ({planeStats.uweLowerBound.toFixed(4)} – {planeStats.uweUpperBound.toFixed(4)})
              </span>
            )}
          </div>
          {planeStatus && (
            <div className={`text-[11px] font-semibold mt-1 ${planeStatus.className}`}>
              {planeStatus.glyph} {planeStatus.label}
            </div>
          )}
        </div>

        <div className="p-3 bg-white border border-slate-200 rounded-xl">
          <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">
            Height UWE (1D Düşey)
          </span>
          <div className="flex items-baseline justify-between gap-2 mt-1">
            <span className="text-lg font-bold font-mono tabular-nums text-slate-900">
              {(heightStats?.uwe ?? adjustmentResult.sigma0Aposteriori).toFixed(4)}
            </span>
            {heightStats && (
              <span className="text-[11px] font-mono tabular-nums text-slate-500">
                ({heightStats.uweLowerBound.toFixed(4)} – {heightStats.uweUpperBound.toFixed(4)})
              </span>
            )}
          </div>
          {heightStatus && (
            <div className={`text-[11px] font-semibold mt-1 ${heightStatus.className}`}>
              {heightStatus.glyph} {heightStatus.label}
            </div>
          )}
        </div>

        <div className="p-3 bg-white border border-slate-200 rounded-xl">
          <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">
            Serbestlik (DOF) &amp; Bilinmeyenler
          </span>
          <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-1">
            {adjustmentResult.dof}{' '}
            {planeStats && heightStats && (
              <span className="text-xs font-semibold text-slate-600">
                ({planeStats.dof} Yatay + {heightStats.dof} Düşey)
              </span>
            )}
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-600 mt-1">
            {totalUnknowns} Bilinmeyen / {datumDefect} Defekt / {independentUnknowns} Bağımsız
          </div>
        </div>

        <div className="p-3 bg-white border border-slate-200 rounded-xl">
          <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">
            Kaba Hata &amp; [vPv] Durumu
          </span>
          <div className="mt-1">
            {adjustmentResult.excludedBaselines && adjustmentResult.excludedBaselines.length > 0 ? (
              <div className="text-xs font-bold text-amber-800">
                ▲ {adjustmentResult.excludedBaselines.length} Kaba Hatalı Baz Dışlandı
              </div>
            ) : adjustmentResult.outliers.length > 0 ? (
              <div className="text-xs font-bold text-rose-700">
                ✖ {adjustmentResult.outliers.length} Bazda Kritik w Aşıldı
              </div>
            ) : (
              <div className="text-xs font-bold text-emerald-700">
                ● Tüm Bazlar Temiz (|w| ≤ {config.wCrit})
              </div>
            )}
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-600 mt-1">
            [vPv]: {adjustmentResult.vPv.toFixed(4)} · σ₀: {adjustmentResult.sigma0Aposteriori.toFixed(4)}
          </div>
        </div>
      </div>

      {/* Sub Navigation Bar */}
      <div className="flex border-b border-slate-200 space-x-2 sm:space-x-4 text-xs font-bold overflow-x-auto custom-scrollbar">
        <button
          onClick={() => setSelectedSubTab('coords')}
          className={`py-2.5 px-3 border-b-2 cursor-pointer transition whitespace-nowrap flex items-center gap-1.5 ${
            selectedSubTab === 'coords'
              ? 'border-sky-600 text-sky-700'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <Layers className="w-3.5 h-3.5" />
          <span>Dengelenmiş Koordinatlar ({stationList.length} Nokta)</span>
        </button>

        <button
          onClick={() => setSelectedSubTab('residuals')}
          className={`py-2.5 px-3 border-b-2 cursor-pointer transition whitespace-nowrap flex items-center gap-1.5 ${
            selectedSubTab === 'residuals'
              ? 'border-sky-600 text-sky-700'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <Activity className="w-3.5 h-3.5" />
          <span>
            Baz Düzeltmeleri &amp; Baarda w-Testi ({adjustmentResult.baselines.length} Baz
            {adjustmentResult.outliers.length > 0 ? ` · ${adjustmentResult.outliers.length} Kaba Hata` : ''})
          </span>
        </button>

        <button
          onClick={() => setSelectedSubTab('ellipses')}
          className={`py-2.5 px-3 border-b-2 cursor-pointer transition whitespace-nowrap flex items-center gap-1.5 ${
            selectedSubTab === 'ellipses'
              ? 'border-sky-600 text-sky-700'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <Compass className="w-3.5 h-3.5" />
          <span>%95 Güven Aralıklı Hata Elipsleri</span>
        </button>

        <button
          onClick={() => setSelectedSubTab('matrix')}
          className={`py-2.5 px-3 border-b-2 cursor-pointer transition whitespace-nowrap flex items-center gap-1.5 ${
            selectedSubTab === 'matrix'
              ? 'border-sky-600 text-sky-700'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <Cpu className="w-3.5 h-3.5" />
          <span>Plane + Height Matris Teşhisi</span>
        </button>
      </div>

      {/* SubTab 1: Coordinates */}
      {selectedSubTab === 'coords' && (
        <div className="space-y-3.5">
          {/* Geodetic Height Reduction & Plane+Height Method Strip */}
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl text-xs space-y-1">
            <div className="flex items-center justify-between flex-wrap gap-2 font-bold text-slate-900">
              <span>
                Plane + Height (2D Yatay + 1D Düşey) Vektör Seviyesi Zemin İndirgemesi
              </span>
              <span className="font-mono text-[11px] tabular-nums text-emerald-800">
                ΔR_zemin = ΔR_APC − δ_To + δ_From · Dengeleme = h_zemin
              </span>
            </div>
            <p className="text-[11px] text-slate-600 leading-relaxed">
              Baz çözüm aşamasında her istasyonun dik ARP yüksekliği ve IGS ANTEX faz merkezi ofsetleri (<strong>PCO_Up</strong>) vektörlerden düşülerek bazlar doğrudan zemin röperleri arasına indirgenir. Tüm istasyonlara uygulanan eşit iz minimizasyonlu 2D Plane + 1D Height serbest dengelemesi doğrudan elipsoidal <strong>h_zemin</strong> yüksekliğini üretir; <strong>h_ARP</strong> ve <strong>h_APC</strong> kontrol sütunlarında sunulur.
            </p>
          </div>

          {/* View Mode Toggle Header */}
          <div className="flex items-center justify-between flex-wrap gap-2 pt-1">
            <div className="flex items-center bg-slate-100 p-1 rounded-lg border border-slate-200">
              <button
                type="button"
                onClick={() => setCoordViewMode('standard')}
                className={`px-3 py-1.5 rounded-md text-xs font-bold transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
                  coordViewMode === 'standard'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Layers className="w-3.5 h-3.5 text-sky-600" />
                <span>TUREF-TM &amp; ECEF Koordinatları</span>
              </button>
              <button
                type="button"
                onClick={() => setCoordViewMode('antenna_levels')}
                className={`px-3 py-1.5 rounded-md text-xs font-bold transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
                  coordViewMode === 'antenna_levels'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Radio className="w-3.5 h-3.5 text-indigo-600" />
                <span>Anten Seviyeleri (Zemin / ARP / APC)</span>
              </button>
            </div>

            <span className="text-[11px] text-slate-600 font-medium">
              Datum: <strong className="text-slate-900">Tüm İstasyonlar Eşit İz Minimizasyonu (2 Yatay + 1 Düşey)</strong>
            </span>
          </div>

          {/* Processing Standards Summary Strip */}
          {adjustmentResult.processingStandards && (
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-[11px] grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
              <div>
                <span className="text-slate-500 block text-[10px] font-semibold">Yazılım / Motor</span>
                <strong className="text-slate-900 font-mono">{adjustmentResult.processingStandards.software || 'RTKLIB-EX 2.5.1 (WebAssembly)'}</strong>
              </div>
              <div>
                <span className="text-slate-500 block text-[10px] font-semibold">Yörünge Kaynağı</span>
                <strong className="text-slate-900 font-mono">{adjustmentResult.processingStandards.orbitSource}</strong>
              </div>
              <div>
                <span className="text-slate-500 block text-[10px] font-semibold">Frekans / Atmosfer</span>
                <strong className="text-slate-900">{adjustmentResult.processingStandards.tropoModel}</strong>
              </div>
              <div>
                <span className="text-slate-500 block text-[10px] font-semibold">Katı Yer Gelgiti</span>
                <strong className="text-slate-900">
                  {adjustmentResult.processingStandards.solidEarthTide ? 'Aktif' : 'Kapalı'}
                </strong>
              </div>
              <div>
                <span className="text-slate-500 block text-[10px] font-semibold">Yükseklik Maskesi</span>
                <strong className="text-slate-900 font-mono">{adjustmentResult.processingStandards.elevationMaskDeg}°</strong>
              </div>
              <div>
                <span className="text-slate-500 block text-[10px] font-semibold">Gözlem Epoku</span>
                <strong className="text-slate-900 font-mono tabular-nums">
                  {adjustmentResult.observationEpoch ? adjustmentResult.observationEpoch.toFixed(3) : '—'}
                </strong>
              </div>
            </div>
          )}

          {/* Table View 1: Standard Coordinates with H_zemin, H_ARP, H_APC & 95% PU Columns */}
          {coordViewMode === 'standard' ? (
            <div className="space-y-2">
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50 text-slate-700 font-semibold border-b border-slate-200 whitespace-nowrap">
                      <th className="py-2.5 px-3">Nokta ID</th>
                      <th className="py-2.5 px-3">Rol</th>
                      <th className="py-2.5 px-3 text-right">TM Sağa Y (m)</th>
                      <th className="py-2.5 px-3 text-right">TM Yukarı X (m)</th>
                      <th className="py-2.5 px-3 text-right bg-emerald-50/70 text-emerald-950 font-bold" title="Ağ dengelemesinin ürettiği GRS80 elipsoidal zemin yüksekliği">
                        h_zemin (m)
                      </th>
                      <th className="py-2.5 px-3 text-right text-slate-800" title="Anten Referans Düzlemi elipsoidal yüksekliği">
                        h_ARP (m)
                      </th>
                      <th className="py-2.5 px-3 text-right text-indigo-900 font-semibold" title="Faz Merkezi LC elipsoidal yüksekliği">
                        h_APC (m)
                      </th>
                      <th className="py-2.5 px-3 text-right">σ_E (mm)</th>
                      <th className="py-2.5 px-3 text-right">σ_N (mm)</th>
                      <th className="py-2.5 px-3 text-right">σ_U (mm)</th>
                      <th className="py-2.5 px-3 text-right bg-sky-50/60 text-sky-950 font-bold">
                        PU Yatay %95 (mm)
                      </th>
                      <th className="py-2.5 px-3 text-right bg-sky-50/60 text-sky-950 font-bold">
                        PU Düşey %95 (mm)
                      </th>
                      <th className="py-2.5 px-3 text-right" title="TUREF / ITRF96 yer merkezli kartezyen X">ECEF X (m)</th>
                      <th className="py-2.5 px-3 text-right" title="TUREF / ITRF96 yer merkezli kartezyen Y">ECEF Y (m)</th>
                      <th className="py-2.5 px-3 text-right" title="TUREF / ITRF96 yer merkezli kartezyen Z">ECEF Z (m)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                    {stationList.map((st) => {
                      const isFixed = hasFixedDatum && st.isFixed.x && st.isFixed.y && st.isFixed.z;
                      const isCorsAnchor = st.type === 'CORS';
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

                      return (
                        <tr key={st.id} className="hover:bg-slate-50/80 transition-colors">
                          <td className="py-2.5 px-3 font-bold font-sans text-slate-900 whitespace-nowrap">{st.name}</td>
                          <td className="py-2.5 px-3 font-sans text-[11px] whitespace-nowrap font-semibold text-slate-700">
                            {isFixed ? 'SABİT (CORS)' : isCorsAnchor ? 'SERBEST · CORS' : 'SERBEST · ROVER'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-bold text-slate-900">
                            {(st.adjustedProjY ?? st.projY).toFixed(4)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-bold text-slate-900">
                            {(st.adjustedProjX ?? st.projX).toFixed(4)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-bold text-emerald-950 bg-emerald-50/40">
                            {groundH.toFixed(4)}
                          </td>
                          <td className="py-2.5 px-3 text-right text-slate-700">
                            {arpH.toFixed(4)}
                          </td>
                          <td className="py-2.5 px-3 text-right text-indigo-800 font-semibold">
                            {apcH.toFixed(4)}
                          </td>
                          <td className="py-2.5 px-3 text-right text-slate-600">
                            {(st.sigmaEast ?? st.sigmaX ?? 0).toFixed(1)}
                          </td>
                          <td className="py-2.5 px-3 text-right text-slate-600">
                            {(st.sigmaNorth ?? st.sigmaY ?? 0).toFixed(1)}
                          </td>
                          <td className="py-2.5 px-3 text-right text-slate-600">
                            {(st.sigmaUp ?? st.sigmaZ ?? 0).toFixed(1)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-bold text-sky-900 bg-sky-50/30">
                            {(st.puHorizontal95Mm ?? 0).toFixed(1)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-bold text-sky-900 bg-sky-50/30">
                            {(st.puVertical95Mm ?? 0).toFixed(1)}
                          </td>
                          <td className="py-2.5 px-3 text-right text-slate-600">
                            {(st.adjustedX ?? st.x).toFixed(4)}
                          </td>
                          <td className="py-2.5 px-3 text-right text-slate-600">
                            {(st.adjustedY ?? st.y).toFixed(4)}
                          </td>
                          <td className="py-2.5 px-3 text-right text-slate-600">
                            {(st.adjustedZ ?? st.z).toFixed(4)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <p className="text-[11px] text-slate-500">
                * TM koordinatları <strong>{config.crsSystem} (DOM {config.dom}°)</strong> diliminde; ECEF (X, Y, Z) değerleri <strong>TUREF / ITRF96 (GRS80)</strong> kartezyen sistemde hesaplanmıştır. <strong>h_zemin</strong> elipsoidal yüksekliktir (jeoit modeli uygulanmamıştır); <strong>h_ARP</strong> ve <strong>h_APC</strong> anten referans ve faz merkezi seviyeleridir.
              </p>
            </div>
          ) : (
            /* Table View 2: Antenna Levels & APC Details */
            <div className="space-y-2">
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50 text-slate-700 font-semibold border-b border-slate-200">
                      <th className="py-2.5 px-3">Nokta ID</th>
                      <th className="py-2.5 px-3">Rol</th>
                      <th className="py-2.5 px-3">Anten Modeli</th>
                      <th className="py-2.5 px-3">Ölçü Tipi</th>
                      <th className="py-2.5 px-3 text-right">h_ölçü (m)</th>
                      <th className="py-2.5 px-3 text-right">h_ARP (m)</th>
                      <th className="py-2.5 px-3 text-right">PCO_Up (mm)</th>
                      <th className="py-2.5 px-3 text-right text-indigo-800 font-bold">h_APC LC (m)</th>
                      <th className="py-2.5 px-3 text-right bg-emerald-50/60 font-bold text-emerald-950">h_zemin (m)</th>
                      <th className="py-2.5 px-3 text-right text-slate-700">h_ARP (m)</th>
                      <th className="py-2.5 px-3 text-right text-indigo-900 font-bold">h_APC (m)</th>
                      <th className="py-2.5 px-3 text-right text-slate-600">σ_U (mm)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                    {stationList.map((st) => {
                      const isFixed = hasFixedDatum && st.isFixed.x && st.isFixed.y && st.isFixed.z;
                      const isSlant = st.antenna?.heightType === 'slant';
                      const pcoL1_u = st.antenna?.pcoL1?.u ?? 0;
                      const pcoL2_u = st.antenna?.pcoL2?.u ?? 0;
                      const apcCalc = calculateAntennaPhaseCenterHeight(
                        st.antenna?.heightType || 'vertical',
                        st.antenna?.measuredHeight || 0,
                        st.antenna?.radius || 0.09,
                        isSlant ? (st.antenna?.verticalOffset || 0) : 0,
                        pcoL1_u,
                        pcoL2_u,
                        'L3'
                      );

                      const groundH = st.groundH ?? st.adjustedH ?? st.h;
                      const arpH = st.arpH ?? Number((groundH + apcCalc.hArp).toFixed(4));
                      const apcH = st.apcH ?? Number((groundH + apcCalc.hApcL3).toFixed(4));

                      return (
                        <tr key={st.id} className="hover:bg-slate-50/80 transition-colors">
                          <td className="py-2.5 px-3 font-bold font-sans text-slate-900">{st.name}</td>
                          <td className="py-2.5 px-3 font-sans text-[11px] font-semibold text-slate-700">
                            {isFixed ? 'SABİT' : st.type === 'CORS' ? 'SERBEST · CORS' : 'SERBEST'}
                          </td>
                          <td className="py-2.5 px-3 font-sans text-slate-700 truncate max-w-[140px]" title={st.antenna?.model || '-'}>
                            {st.antenna?.model || '-'}
                          </td>
                          <td className="py-2.5 px-3 font-sans text-[11px] text-slate-700 font-medium">
                            {isSlant ? 'Eğik Çentik' : 'Düşey Jalon'}
                          </td>
                          <td className="py-2.5 px-3 text-right text-slate-800">
                            {(st.antenna?.measuredHeight || 0).toFixed(4)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-semibold text-slate-800">
                            {apcCalc.hArp.toFixed(4)}
                          </td>
                          <td className="py-2.5 px-3 text-right text-indigo-700">
                            +{apcCalc.pcoL3_Up_mm.toFixed(1)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-bold text-indigo-900">
                            {apcCalc.hApcL3.toFixed(4)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-bold text-emerald-950 bg-emerald-50/60">
                            {groundH.toFixed(4)}
                          </td>
                          <td className="py-2.5 px-3 text-right text-slate-700">
                            {arpH.toFixed(4)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-bold text-indigo-900">
                            {apcH.toFixed(4)}
                          </td>
                          <td className="py-2.5 px-3 text-right text-slate-600">
                            {(st.sigmaUp ?? st.sigmaZ ?? 0).toFixed(1)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 text-[11px] text-slate-600 space-y-1">
                <div className="font-bold text-slate-800 flex items-center gap-1.5">
                  <Info className="w-3.5 h-3.5 text-indigo-600" />
                  <span>Düşey İndirgeme ve Seviye Bağıntıları:</span>
                </div>
                <div className="font-mono text-[10px] text-slate-700 pl-5 space-y-0.5">
                  <div>1. Dik Anten Boyu: <strong className="text-slate-900">h_ARP = √(s² - R²) - Δh_çentik</strong> (Düşey ölçüde: h_ARP = h_ölçü)</div>
                  <div>2. Faz Merkezi Yüksekliği: <strong className="text-indigo-800">h_APC = h_ARP + PCO_Up(LC)</strong></div>
                  <div>3. Zemin Röperi ve Üst Seviyeler (Elipsoidal, GRS80): <strong className="text-emerald-800">h_zemin</strong> · <strong className="text-slate-900">h_ARP = h_zemin + anten ARP boyu</strong> · <strong className="text-indigo-800">h_APC = h_zemin + anten APC boyu</strong>.</div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* SubTab 2: Residuals and Baarda w-test */}
      {selectedSubTab === 'residuals' && (
        <div className="space-y-4">
          {adjustmentResult.excludedBaselines && adjustmentResult.excludedBaselines.length > 0 && (
            <div className="p-4 bg-amber-50/80 border border-amber-300 rounded-xl space-y-3">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-700" />
                  <h4 className="text-xs font-bold text-amber-950">
                    Ağ Dengelemesinden Otomatik Dışlanan Kaba Hatalı Bazlar ({adjustmentResult.excludedBaselines.length} Baz)
                  </h4>
                </div>
                <span className="text-[11px] font-mono tabular-nums text-amber-900 font-bold">
                  {adjustmentResult.outlierIterations ?? 1} İterasyonda Ayıklandı (Baarda w-Testi &amp; Döngü Testi)
                </span>
              </div>
              <p className="text-[11px] text-amber-800 leading-relaxed">
                Aşağıdaki baz hatları, Baarda w-testi kritik eşiğini (|w| &gt; {config.wCrit}) aştığı veya döngü kapanma hatası sınırın üzerinde olduğu için dışlanmış ve kalan ağ tutarlı biçimde dengelenmiştir.
              </p>
              <div className="overflow-x-auto rounded-lg border border-amber-200 bg-white">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-amber-100/60 text-amber-950 font-bold border-b border-amber-200">
                      <th className="py-2.5 px-3">Dışlanan Baz ID</th>
                      <th className="py-2.5 px-3">Güzergah</th>
                      <th className="py-2.5 px-3 text-right">Uzunluk (m)</th>
                      <th className="py-2.5 px-3">Dışlanma Sebebi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-amber-100 font-mono tabular-nums">
                    {adjustmentResult.excludedBaselines.map((ex) => (
                      <tr key={ex.baselineId} className="hover:bg-amber-50/40">
                        <td className="py-2 px-3 font-bold font-sans text-rose-700">{ex.baselineId}</td>
                        <td className="py-2 px-3 font-sans text-slate-800">{ex.fromId} &rarr; {ex.toId}</td>
                        <td className="py-2 px-3 text-right text-slate-700">{(ex.length ?? 0).toFixed(2)}</td>
                        <td className="py-2 px-3 font-sans text-rose-800 text-[11px] font-semibold">{ex.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-slate-50 text-slate-700 font-semibold border-b border-slate-200 whitespace-nowrap">
                  <th className="py-2.5 px-3">Baz ID</th>
                  <th className="py-2.5 px-3">Güzergah</th>
                  <th className="py-2.5 px-3 text-right">Uzunluk (m)</th>
                  <th className="py-2.5 px-3 text-right" title="Kuzey (Plane) kalıntısı">vN (mm)</th>
                  <th className="py-2.5 px-3 text-right" title="Doğu (Plane) kalıntısı">vE (mm)</th>
                  <th className="py-2.5 px-3 text-right" title="Elipsoidal Yükseklik (Height) kalıntısı">vHt (mm)</th>
                  <th className="py-2.5 px-3 text-right">v_Mekan (mm)</th>
                  <th className="py-2.5 px-3 text-right" title="Yatay / Düşey fazlalık katkı payı">
                    r_Yatay / r_Düşey
                  </th>
                  <th className="py-2.5 px-3 text-right" title="Plane w / Height w">
                    w_Yatay / w_Düşey
                  </th>
                  <th className="py-2.5 px-3 text-right">w_Maks</th>
                  <th className="py-2.5 px-3 text-left">Değerlendirme</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                {adjustmentResult.baselines.map((b) => {
                  const isOutlier = b.isOutlier;
                  const highResidual = (b.spatialV ?? 0) > 50;
                  const wVal = b.wTest ?? 0;
                  const wPlane = b.wPlane ?? 0;
                  const wHeight = b.wHeight ?? 0;
                  const rPlane = b.redundancyPlane ?? ((b.redundancyNumber ?? 0) * 2) / 3;
                  const rHeight = b.redundancyHeight ?? (b.redundancyNumber ?? 0) / 3;

                  return (
                    <tr
                      key={b.id}
                      className={`hover:bg-slate-50 transition-colors ${
                        isOutlier ? 'bg-rose-50/70' : highResidual ? 'bg-amber-50/50' : ''
                      }`}
                    >
                      <td className="py-2.5 px-3 font-bold font-sans text-slate-900">{b.id}</td>
                      <td className="py-2.5 px-3 font-sans text-slate-800 whitespace-nowrap">
                        {b.fromId} &rarr; {b.toId}
                      </td>
                      <td className="py-2.5 px-3 text-right text-slate-700">{b.length.toFixed(2)}</td>
                      <td className="py-2.5 px-3 text-right text-slate-700">{(b.vN ?? 0).toFixed(1)}</td>
                      <td className="py-2.5 px-3 text-right text-slate-700">{(b.vE ?? 0).toFixed(1)}</td>
                      <td className="py-2.5 px-3 text-right text-slate-700">{(b.vHt ?? 0).toFixed(1)}</td>
                      <td
                        className={`py-2.5 px-3 text-right font-bold ${
                          highResidual ? 'text-amber-800' : 'text-slate-900'
                        }`}
                      >
                        {(b.spatialV ?? 0).toFixed(1)}
                      </td>
                      <td className="py-2.5 px-3 text-right text-slate-700">
                        {rPlane.toFixed(2)} / {rHeight.toFixed(2)}
                      </td>
                      <td className="py-2.5 px-3 text-right text-slate-700">
                        {wPlane.toFixed(2)} / {wHeight.toFixed(2)}
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right font-bold ${
                          isOutlier ? 'text-rose-700' : 'text-slate-900'
                        }`}
                      >
                        {wVal.toFixed(2)}
                      </td>
                      <td className="py-2.5 px-3 font-sans text-[11px] font-bold whitespace-nowrap">
                        {isOutlier ? (
                          <span className="text-rose-700">✖ KABA HATA</span>
                        ) : highResidual ? (
                          <span className="text-amber-700">▲ Yüksek Kalıntı</span>
                        ) : (
                          <span className="text-emerald-700">● NORMAL</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between text-[11px] text-slate-500 flex-wrap gap-2">
            <span>
              * Baarda w-Testi kritik eşiği: <strong>w_crit = {config.wCrit}</strong> (a-priori σ₀ = 1.0 temelinde ayrık Plane w_Yatay ve Height w_Düşey testleri). r_Yatay: 0–2, r_Düşey: 0–1.
            </span>
            {adjustmentResult.outliers.length > 0 && onExcludeOutliersAndReAdjust && (
              <button
                onClick={() => onExcludeOutliersAndReAdjust(adjustmentResult.outliers)}
                className="px-3 py-1 bg-rose-600 hover:bg-rose-700 text-white rounded text-xs font-bold transition cursor-pointer"
              >
                Kaba Hatalı Bazları Ele ({adjustmentResult.outliers.length})
              </button>
            )}
          </div>
        </div>
      )}

      {/* SubTab 3: Error Ellipses & Interactive SVG */}
      {selectedSubTab === 'ellipses' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <div className="lg:col-span-2 overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 text-slate-700 font-semibold border-b border-slate-200">
                    <th className="py-2.5 px-3">Nokta ID</th>
                    <th className="py-2.5 px-3 text-right">a (Büyük Eksen, mm)</th>
                    <th className="py-2.5 px-3 text-right">b (Küçük Eksen, mm)</th>
                    <th className="py-2.5 px-3 text-right">c (Düşey Eksen, mm)</th>
                    <th className="py-2.5 px-3 text-right">Azimut θ (Gon)</th>
                    <th className="py-2.5 px-3 text-right">Düşey σ_H (mm)</th>
                    <th className="py-2.5 px-3 text-left">Tolerans Kararı</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                  {stationList.map((st) => {
                    const isFixed = hasFixedDatum && st.isFixed.x && st.isFixed.y && st.isFixed.z;
                    const a = st.semiMajor ?? 0;
                    const b = st.semiMinor ?? 0;
                    const c = st.semiAxisC ?? 0;
                    const sigmaH = st.sigmaH ?? 0;
                    const isSelected = st.id === activeStation?.id;
                    const horzLimitMm = (Number.isFinite(config.horizontalTolerance) && config.horizontalTolerance > 0 ? config.horizontalTolerance : 0.03) * 1000;
                    const vertLimitMm = (Number.isFinite(config.verticalTolerance) && config.verticalTolerance > 0 ? config.verticalTolerance : 0.05) * 1000;
                    const horzOk = a <= horzLimitMm;
                    const vertOk = sigmaH <= vertLimitMm;
                    const isWithinLimit = horzOk && vertOk;

                    return (
                      <tr
                        key={st.id}
                        onClick={() => setSelectedEllipseStationId(st.id)}
                        className={`cursor-pointer transition-colors ${
                          isSelected ? 'bg-sky-50 font-bold' : 'hover:bg-slate-50'
                        }`}
                      >
                        <td className="py-2.5 px-3 font-sans text-slate-900 font-semibold">{st.name}</td>
                        <td className={`py-2.5 px-3 text-right font-bold ${!isFixed && !horzOk ? 'text-rose-700' : 'text-sky-900'}`}>
                          {isFixed ? '0.0 (Sabit)' : a.toFixed(1)}
                        </td>
                        <td className="py-2.5 px-3 text-right text-slate-700">
                          {isFixed ? '0.0 (Sabit)' : b.toFixed(1)}
                        </td>
                        <td className="py-2.5 px-3 text-right text-indigo-800 font-semibold">
                          {isFixed ? '0.0' : c.toFixed(1)}
                        </td>
                        <td className="py-2.5 px-3 text-right text-slate-700">
                          {isFixed ? '—' : (st.ellipseAzimuth ?? 0).toFixed(2)}
                        </td>
                        <td className={`py-2.5 px-3 text-right font-bold ${!isFixed && !vertOk ? 'text-rose-700' : 'text-slate-900'}`}>
                          {isFixed ? '0.0' : sigmaH.toFixed(1)}
                        </td>
                        <td className="py-2.5 px-3 font-sans text-[11px] font-bold">
                          {isFixed ? (
                            <span className="text-slate-700">● REFERANS</span>
                          ) : isWithinLimit ? (
                            <span className="text-emerald-700">● UYGUN</span>
                          ) : !horzOk && !vertOk ? (
                            <span className="text-rose-700">✖ YATAY + DÜŞEY AŞILDI</span>
                          ) : !horzOk ? (
                            <span className="text-rose-700">✖ YATAY AŞILDI</span>
                          ) : (
                            <span className="text-rose-700">✖ DÜŞEY AŞILDI</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <div className="px-3 py-2 bg-slate-50 border-t border-slate-200 text-[11px] text-slate-600 font-mono tabular-nums">
                Aktif Tolerans Sınırları: Yatay (a) ≤ {((Number.isFinite(config.horizontalTolerance) && config.horizontalTolerance > 0 ? config.horizontalTolerance : 0.03) * 1000).toFixed(1)} mm · Düşey (σ_H) ≤ {((Number.isFinite(config.verticalTolerance) && config.verticalTolerance > 0 ? config.verticalTolerance : 0.05) * 1000).toFixed(1)} mm
              </div>
            </div>

            {/* Interactive SVG Ellipse Visualizer */}
            <div className="bg-slate-900 text-white rounded-xl p-4 flex flex-col justify-between border border-slate-800">
              <div>
                <div className="flex items-center justify-between border-b border-slate-800 pb-2.5 mb-3">
                  <div className="flex items-center gap-2">
                    <Compass className="w-4 h-4 text-sky-400" />
                    <span className="text-xs font-bold text-slate-200">
                      2D Hata Elipsi: {activeStation?.name || 'Seçiniz'}
                    </span>
                  </div>
                  <span className="text-[10px] font-mono text-sky-300">%95 Güven</span>
                </div>

                {activeStation ? (
                  <div className="space-y-3">
                    <div className="w-full flex items-center justify-center p-2 bg-slate-950/60 rounded-xl border border-slate-800/80">
                      <svg width="200" height="200" viewBox="-100 -100 200 200" className="overflow-visible">
                        <line x1="-90" y1="0" x2="90" y2="0" stroke="#334155" strokeWidth="1" strokeDasharray="3 3" />
                        <line x1="0" y1="-90" x2="0" y2="90" stroke="#334155" strokeWidth="1" strokeDasharray="3 3" />
                        <text x="75" y="-5" fill="#64748b" fontSize="9" fontFamily="monospace">DOĞU (E)</text>
                        <text x="5" y="-75" fill="#64748b" fontSize="9" fontFamily="monospace">KUZEY (N)</text>
                        <circle cx="0" cy="0" r="3" fill="#38bdf8" />
                        {(() => {
                          const a = Math.max(8, Math.min(80, (activeStation.semiMajor || 15) * 2.5));
                          const b = Math.max(5, Math.min(75, (activeStation.semiMinor || 8) * 2.5));
                          const gon = activeStation.ellipseAzimuth || 0;
                          const deg = (gon * 360) / 400;
                          const rot = deg - 90;

                          return (
                            <g transform={`rotate(${rot})`}>
                              <ellipse
                                cx="0"
                                cy="0"
                                rx={a}
                                ry={b}
                                fill="rgba(56, 189, 248, 0.15)"
                                stroke="#38bdf8"
                                strokeWidth="2"
                              />
                              <line x1={-a} y1="0" x2={a} y2="0" stroke="#38bdf8" strokeWidth="1.5" />
                              <line x1="0" y1={-b} x2="0" y2={b} stroke="#94a3b8" strokeWidth="1" />
                            </g>
                          );
                        })()}
                      </svg>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-[11px] font-mono tabular-nums pt-1">
                      <div className="p-2 bg-slate-800/80 rounded-lg">
                        <span className="text-slate-400 block text-[9px]">YARI BÜYÜK (a)</span>
                        <span className="font-bold text-sky-300">{(activeStation.semiMajor ?? 0).toFixed(1)} mm</span>
                      </div>
                      <div className="p-2 bg-slate-800/80 rounded-lg">
                        <span className="text-slate-400 block text-[9px]">YARI KÜÇÜK (b)</span>
                        <span className="font-bold text-slate-200">{(activeStation.semiMinor ?? 0).toFixed(1)} mm</span>
                      </div>
                      <div className="p-2 bg-slate-800/80 rounded-lg">
                        <span className="text-slate-400 block text-[9px]">AZİMUT AÇISI (θ)</span>
                        <span className="font-bold text-amber-300">{(activeStation.ellipseAzimuth ?? 0).toFixed(2)} Gon</span>
                      </div>
                      <div className="p-2 bg-slate-800/80 rounded-lg">
                        <span className="text-slate-400 block text-[9px]">DÜŞEY EKSEN (c)</span>
                        <span className="font-bold text-indigo-300">{(activeStation.semiAxisC ?? 0).toFixed(1)} mm</span>
                      </div>
                    </div>
                  </div>
                ) : null}
              </div>

              <div className="text-[10px] text-slate-400 mt-2 border-t border-slate-800 pt-2 text-center">
                Sol tablodan noktaya tıklayarak hata elipsini inceleyebilirsiniz.
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SubTab 4: Separated Plane + Height Matrix Diagnostics */}
      {selectedSubTab === 'matrix' && (
        <div className="space-y-4">
          {/* Overall Combined Topology Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
              <span className="text-slate-500 text-[10px] font-bold uppercase block">Toplam Bilinmeyen / Defekt</span>
              <div className="text-base font-bold text-slate-900 mt-0.5 font-mono tabular-nums">
                {totalUnknowns} / {datumDefect} / {independentUnknowns}
              </div>
              <span className="text-[10px] text-slate-500">
                3n Bilinmeyen · 3 Defekt · (3n−3) Bağımsız
              </span>
            </div>

            <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
              <span className="text-slate-500 text-[10px] font-bold uppercase block">Tasarım Matrisi A (Toplam)</span>
              <div className="text-base font-bold text-slate-900 mt-0.5 font-mono tabular-nums">
                {adjustmentResult.totalObservations} &times; {adjustmentResult.totalUnknowns}
              </div>
              <span className="text-[10px] text-slate-500 font-mono tabular-nums">
                %{(diag?.sparsityPercent ?? 0).toFixed(1)} seyreklik · İterasyon: {adjustmentResult.iterations}
              </span>
            </div>

            <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
              <span className="text-slate-500 text-[10px] font-bold uppercase block">Normal Matris Kondisyon κ(N⁺)</span>
              <div className="text-base font-bold text-slate-900 mt-0.5 font-mono tabular-nums">
                {diag ? diag.conditionNumberN.toFixed(2) : '—'}
              </div>
              <span className="text-[10px] text-slate-500 font-mono tabular-nums">
                Maks. Düzeltme: {adjustmentResult.maxDisplacementMm.toFixed(3)} mm
              </span>
            </div>

            <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
              <span className="text-slate-500 text-[10px] font-bold uppercase block">Ortalama Fazlalık r̄</span>
              <div className="text-base font-bold text-slate-900 mt-0.5 font-mono tabular-nums">
                {diag ? diag.averageRedundancy.toFixed(3) : '—'}
              </div>
              <span className="text-[10px] text-slate-500 font-mono tabular-nums">
                Maks. Korelasyon ρ: {diag ? diag.maxCorrelation.toFixed(3) : '—'}
              </span>
            </div>
          </div>

          {/* Separated 2D Plane vs 1D Height Matrix Breakdown */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div className="p-4 bg-white rounded-xl border border-slate-200 space-y-2">
              <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                <span className="font-bold text-slate-900">2D Plane (Yatay E, N) Alt Sistemi</span>
                <span className="font-mono text-[11px] text-slate-500">Defekt: 2 (Öteleme E, N)</span>
              </div>
              <div className="grid grid-cols-2 gap-2 font-mono tabular-nums text-[11px]">
                <div>
                  <span className="text-slate-500 font-sans block text-[10px]">Tasarım Matrisi A_plane</span>
                  <strong className="text-slate-900">
                    {diag?.planeMatrix?.rowsA ?? planeStats?.totalObservations ?? 0} &times;{' '}
                    {diag?.planeMatrix?.colsA ?? planeStats?.totalUnknowns ?? 0}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500 font-sans block text-[10px]">Yatay DOF / Bağımsız</span>
                  <strong className="text-slate-900">
                    {planeStats?.dof ?? 0} / {planeStats?.independentUnknowns ?? 0}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500 font-sans block text-[10px]">Kondisyon κ(N_plane⁺)</span>
                  <strong className="text-slate-900">
                    {diag?.planeMatrix ? diag.planeMatrix.conditionNumberN.toFixed(2) : '—'}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500 font-sans block text-[10px]">Ortalama Yatay r̄</span>
                  <strong className="text-slate-900">
                    {diag?.planeMatrix ? diag.planeMatrix.averageRedundancy.toFixed(3) : '—'}
                  </strong>
                </div>
              </div>
            </div>

            <div className="p-4 bg-white rounded-xl border border-slate-200 space-y-2">
              <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                <span className="font-bold text-slate-900">1D Height (Düşey h) Alt Sistemi</span>
                <span className="font-mono text-[11px] text-slate-500">Defekt: 1 (Öteleme h)</span>
              </div>
              <div className="grid grid-cols-2 gap-2 font-mono tabular-nums text-[11px]">
                <div>
                  <span className="text-slate-500 font-sans block text-[10px]">Tasarım Matrisi A_height</span>
                  <strong className="text-slate-900">
                    {diag?.heightMatrix?.rowsA ?? heightStats?.totalObservations ?? 0} &times;{' '}
                    {diag?.heightMatrix?.colsA ?? heightStats?.totalUnknowns ?? 0}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500 font-sans block text-[10px]">Düşey DOF / Bağımsız</span>
                  <strong className="text-slate-900">
                    {heightStats?.dof ?? 0} / {heightStats?.independentUnknowns ?? 0}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500 font-sans block text-[10px]">Kondisyon κ(N_height⁺)</span>
                  <strong className="text-slate-900">
                    {diag?.heightMatrix ? diag.heightMatrix.conditionNumberN.toFixed(2) : '—'}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500 font-sans block text-[10px]">Ortalama Düşey r̄</span>
                  <strong className="text-slate-900">
                    {diag?.heightMatrix ? diag.heightMatrix.averageRedundancy.toFixed(3) : '—'}
                  </strong>
                </div>
              </div>
            </div>
          </div>

          <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-[11px] text-slate-600 flex items-start gap-2">
            <Sliders className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
            <span>
              Ağırlık matrisi <strong className="font-mono">P</strong>, her bazın 3&times;3 ECEF kovaryans matrisinin yerel topocentrik <strong className="font-mono">(E, N, U)</strong> çerçevesine dönüştürülmesiyle elde edilen 2&times;2 Yatay (<strong className="font-mono">C_EN⁻¹</strong>) ve 1&times;1 Düşey (<strong className="font-mono">C_U⁻¹</strong>) bloklarından oluşur.
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
