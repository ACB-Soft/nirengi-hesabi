/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * DynAdjust 3D En Küçük Kareler Ağ Dengelemesi Sonuç ve Matris Teşhis Bileşeni (Faz 4)
 * Grounded in Geoscience Australia DynAdjust & Geodetic Standards.
 * Provides rigorous matrix diagnostics, exact Baarda w-test outlier analysis,
 * 3D error ellipsoids, 2D projection error ellipses, and interactive SVG visualization.
 */

import React, { useState } from 'react';
import { AdjustmentResult, JobConfig, Station, BaselineVector } from '../types/gnss';
import { calculateAntennaPhaseCenterHeight } from '../utils/geodesy';
import {
  BarChart3,
  CheckCircle2,
  AlertTriangle,
  ShieldAlert,
  Sliders,
  Layers,
  Compass,
  Cpu,
  Info,
  Activity,
  Award,
  Sparkles,
  Eye,
  FileText,
  Radio,
} from 'lucide-react';

interface Props {
  adjustmentResult: AdjustmentResult;
  config: JobConfig;
  onExcludeOutliersAndReAdjust?: (outlierIds: string[]) => void;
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

  return (
    <div className="space-y-4 animate-in fade-in">
      {/* Top Adjustment Health & Outlier Rejection Status Banner */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
        <div className="p-3 bg-white border border-slate-200 rounded-xl shadow-xs">
          <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Birim Ölçü St. Sapması (σ₀)</span>
          <div className="flex items-center gap-2 mt-1">
            <span className={`text-lg font-black font-mono ${adjustmentResult.sigma0Aposteriori <= 2.5 ? 'text-emerald-600' : 'text-amber-600'}`}>
              {adjustmentResult.sigma0Aposteriori.toFixed(4)}
            </span>
            <span className={`text-[10px] px-1.5 py-0.5 rounded font-bold ${
              adjustmentResult.sigma0Aposteriori <= 2.5 ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
            }`}>
              {adjustmentResult.sigma0Aposteriori <= 2.5 ? 'Tolerans İçi' : 'Yüksek Varyans'}
            </span>
          </div>
        </div>

        <div className="p-3 bg-white border border-slate-200 rounded-xl shadow-xs">
          <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Serbestlik Derecesi (f)</span>
          <div className="text-lg font-black font-mono text-slate-800 mt-1">
            {adjustmentResult.dof} <span className="text-xs font-normal text-slate-500 font-sans">({adjustmentResult.totalObservations} ölçü, {adjustmentResult.totalUnknowns} bilinmeyen)</span>
          </div>
        </div>

        <div className="p-3 bg-white border border-slate-200 rounded-xl shadow-xs">
          <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Karesel Düzeltmeler Toplamı [vPv]</span>
          <div className="text-lg font-black font-mono text-indigo-700 mt-1">
            {adjustmentResult.vPv.toFixed(4)}
          </div>
        </div>

        <div className="p-3 bg-white border border-slate-200 rounded-xl shadow-xs">
          <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Kaba Hata Ayıklama Durumu</span>
          <div className="flex items-center gap-1.5 mt-1">
            {adjustmentResult.excludedBaselines && adjustmentResult.excludedBaselines.length > 0 ? (
              <span className="text-xs font-bold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-md flex items-center gap-1">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                <span>{adjustmentResult.excludedBaselines.length} Kaba Hatalı Baz Dışlandı</span>
              </span>
            ) : (
              <span className="text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                <span>Tüm Bazlar Temiz (|w| ≤ {config.wCrit})</span>
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Sub Navigation Bar */}
      <div className="flex border-b border-slate-200 space-x-2 sm:space-x-4 text-xs font-bold overflow-x-auto custom-scrollbar">
        <button
          onClick={() => setSelectedSubTab('coords')}
          className={`py-2.5 px-3 border-b-2 cursor-pointer transition whitespace-nowrap flex items-center gap-1.5 ${
            selectedSubTab === 'coords'
              ? 'border-sky-600 text-sky-600'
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
              ? 'border-sky-600 text-sky-600'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <Activity className="w-3.5 h-3.5" />
          <span>Baz Düzeltmeleri &amp; Baarda w-Testi ({adjustmentResult.baselines.length} Baz)</span>
          {adjustmentResult.outliers.length > 0 && (
            <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-rose-100 text-rose-800 font-extrabold">
              {adjustmentResult.outliers.length} Kaba Hata
            </span>
          )}
        </button>

        <button
          onClick={() => setSelectedSubTab('ellipses')}
          className={`py-2.5 px-3 border-b-2 cursor-pointer transition whitespace-nowrap flex items-center gap-1.5 ${
            selectedSubTab === 'ellipses'
              ? 'border-sky-600 text-sky-600'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <Compass className="w-3.5 h-3.5" />
          <span>%95 Güven Aralıklı 3D Hata Elipsleri</span>
        </button>

        <button
          onClick={() => setSelectedSubTab('matrix')}
          className={`py-2.5 px-3 border-b-2 cursor-pointer transition whitespace-nowrap flex items-center gap-1.5 ${
            selectedSubTab === 'matrix'
              ? 'border-indigo-600 text-indigo-600'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <Cpu className="w-3.5 h-3.5" />
          <span>DynAdjust Matris &amp; Model Teşhisi</span>
        </button>
      </div>

      {/* SubTab 1: Coordinates */}
      {selectedSubTab === 'coords' && (
        <div className="space-y-3.5">
          {/* Geodetic Height Reduction Verification Banner */}
          <div className="p-3.5 bg-emerald-50/90 border border-emerald-200 rounded-xl text-xs flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
            <div className="space-y-1 flex-1">
              <div className="flex items-center justify-between flex-wrap gap-2 font-bold text-emerald-950">
                <span>
                  Vektör Seviyesinde Zemin İndirgemesi (Topcon Tools / TBC Standardı)
                </span>
                <span className="px-2 py-0.5 bg-emerald-200/70 text-emerald-950 rounded font-mono text-[10px] tabular-nums">
                  ΔR_zemin = ΔR_APC − δ_To + δ_From  ⇒  Dengeleme = H_zemin
                </span>
              </div>
              <p className="text-[11px] text-emerald-900 leading-relaxed">
                GNSS sinyalleri anten faz merkezinde (<strong>APC</strong>) gözlemlenir. Baz çözüm aşamasında her istasyonun dik ARP yüksekliği (<strong>h_ARP</strong>) ve IGS ANTEX 1.4 faz merkezi ofsetleri (<strong>PCO_Up</strong>) geometrik baz vektörlerinden düşülerek vektörler doğrudan zemin röperleri arasına indirgenir. Bu nedenle 3B ağ dengelemesi doğrudan <strong>H_zemin</strong> kotunu üretir; <strong>H_ARP = H_zemin + h_ARP</strong> ve <strong>H_APC = H_zemin + h_APC</strong> seviyeleri ise kontrol için ayrı sütunlarda sunulmaktadır.
              </p>
            </div>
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
                <span>3D &amp; TM Projeksiyon Koordinatları</span>
              </button>
              <button
                type="button"
                onClick={() => setCoordViewMode('antenna_levels')}
                className={`px-3 py-1.5 rounded-md text-xs font-bold transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
                  coordViewMode === 'antenna_levels'
                    ? 'bg-white text-indigo-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Radio className="w-3.5 h-3.5 text-indigo-600" />
                <span>Anten Seviyeleri &amp; Faz Merkezi Detayı (Zemin / ARP / APC)</span>
              </button>
            </div>

            <span className="text-[11px] text-slate-500 font-medium">
              IGS ANTEX 1.4 Kalibrasyonu: <strong className="text-emerald-700">Doğrulandı &amp; Vektör Bazında İndirgendi</strong>
            </span>
          </div>

          {/* Processing Standards Summary Strip */}
          {adjustmentResult.processingStandards && (
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-[11px] grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
              <div>
                <span className="text-slate-500 block text-[10px] font-semibold">Yörünge Kaynağı</span>
                <strong className="text-slate-900 font-mono">IGS .{adjustmentResult.processingStandards.orbitSource}</strong>
              </div>
              <div>
                <span className="text-slate-500 block text-[10px] font-semibold">Troposfer Modeli</span>
                <strong className="text-slate-900">{adjustmentResult.processingStandards.tropoModel}</strong>
              </div>
              <div>
                <span className="text-slate-500 block text-[10px] font-semibold">Katı Yer Gelgiti</span>
                <strong className="text-slate-900">
                  {adjustmentResult.processingStandards.solidEarthTide ? 'IERS Degree-2' : 'Kapalı'}
                </strong>
              </div>
              <div>
                <span className="text-slate-500 block text-[10px] font-semibold">Anten Kalibrasyonu</span>
                <strong className="text-slate-900">{adjustmentResult.processingStandards.antexSource}</strong>
              </div>
              <div>
                <span className="text-slate-500 block text-[10px] font-semibold">Epok Dönüşümü</span>
                <strong className="text-slate-900 font-mono tabular-nums">
                  {adjustmentResult.epochTransformApplied
                    ? `${(adjustmentResult.observationEpoch ?? 2025).toFixed(2)} → ${(adjustmentResult.targetEpoch ?? 2005).toFixed(1)}`
                    : 'Gözlem Epoku'}
                </strong>
              </div>
              <div>
                <span className="text-slate-500 block text-[10px] font-semibold">Ağırlık Düşümü (&lt;%50)</span>
                <strong className="text-slate-900 font-mono tabular-nums">
                  {adjustmentResult.processingStandards.downweightedBaselineCount} Baz
                </strong>
              </div>
            </div>
          )}

          {/* Table View 1: Standard Coordinates with Separate H_zemin, H_ARP, H_APC & 95% PU Columns */}
          {coordViewMode === 'standard' ? (
            <div className="space-y-2">
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50 text-slate-700 font-semibold border-b border-slate-200 whitespace-nowrap">
                      <th className="py-2.5 px-3">Nokta ID</th>
                      <th className="py-2.5 px-3">Durum</th>
                      <th className="py-2.5 px-3 text-right">Dengelenmiş X (m)</th>
                      <th className="py-2.5 px-3 text-right">Dengelenmiş Y (m)</th>
                      <th className="py-2.5 px-3 text-right">Dengelenmiş Z (m)</th>
                      <th className="py-2.5 px-3 text-right">TM Sağa Y (m)</th>
                      <th className="py-2.5 px-3 text-right">TM Yukarı X (m)</th>
                      <th className="py-2.5 px-3 text-right bg-emerald-50/70 text-emerald-950 font-bold" title="Ağ dengelemesinin ürettiği zemin noktası röper elipsoidal kotu">
                        H_zemin (m)
                      </th>
                      <th className="py-2.5 px-3 text-right text-slate-800" title="Anten Referans Düzlemi kotu: H_zemin + h_ARP">
                        H_ARP (m)
                      </th>
                      <th className="py-2.5 px-3 text-right text-indigo-900 font-semibold" title="Faz Merkezi LC kotu: H_zemin + h_APC(LC)">
                        H_APC (m)
                      </th>
                      <th className="py-2.5 px-3 text-right">σ_E (mm)</th>
                      <th className="py-2.5 px-3 text-right">σ_N (mm)</th>
                      <th className="py-2.5 px-3 text-right">σ_U (mm)</th>
                      <th className="py-2.5 px-3 text-right bg-sky-50/60 text-sky-950 font-bold" title="Oturum süresi ve belirsizlik çözüm oranına göre ölçeklenmiş %95 Yatay Konumsal Belirsizlik">
                        PU Yatay %95 (mm)
                      </th>
                      <th className="py-2.5 px-3 text-right bg-sky-50/60 text-sky-950 font-bold" title="Oturum süresi ve belirsizlik çözüm oranına göre ölçeklenmiş %95 Düşey Konumsal Belirsizlik">
                        PU Düşey %95 (mm)
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                    {stationList.map((st) => {
                      const isFixed = hasFixedDatum && st.isFixed.x && st.isFixed.y && st.isFixed.z;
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
                          <td className="py-2.5 px-3 font-sans whitespace-nowrap">
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                isFixed ? 'bg-rose-100 text-rose-800' : 'bg-emerald-100 text-emerald-800'
                              }`}
                            >
                              {isFixed ? 'SABİT (CORS)' : 'SERBEST DENGELİ'}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-right text-slate-700">
                            {(st.adjustedX ?? st.x).toFixed(4)}
                          </td>
                          <td className="py-2.5 px-3 text-right text-slate-700">
                            {(st.adjustedY ?? st.y).toFixed(4)}
                          </td>
                          <td className="py-2.5 px-3 text-right text-slate-700">
                            {(st.adjustedZ ?? st.z).toFixed(4)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-bold text-sky-800">
                            {(st.adjustedProjY ?? st.projY).toFixed(4)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-bold text-sky-800">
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
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <p className="text-[11px] text-slate-500">
                * TM Koordinatları DOM {config.dom}° dilim esas alınarak hesaplanmıştır. <strong>H_zemin</strong> dengelenmiş noktanın zemin elipsoidal kotudur; <strong>H_ARP = H_zemin + h_ARP</strong> ve <strong>H_APC = H_zemin + h_APC(LC)</strong> anten referans/faz merkezi seviyeleridir. σ_E, σ_N, σ_U (1-sigma) ve <strong>PU Yatay/Düşey %95</strong> oturum süresi ile belirsizlik çözüm başarımını yansıtan %95 güven düzeyindeki konumsal belirsizlik değerleridir.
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
                      <th className="py-2.5 px-3">Durum</th>
                      <th className="py-2.5 px-3">Anten Modeli</th>
                      <th className="py-2.5 px-3">Ölçü Tipi</th>
                      <th className="py-2.5 px-3 text-right" title="Arazide ölçülen alet yüksekliği">h_ölçü (m)</th>
                      <th className="py-2.5 px-3 text-right" title="Dik bileşene indirgenmiş ARP yüksekliği">h_ARP (m)</th>
                      <th className="py-2.5 px-3 text-right" title="IGS ANTEX 1.4 İyonosfersiz LC Faz Merkezi Ofseti">PCO_Up (mm)</th>
                      <th className="py-2.5 px-3 text-right text-purple-700 font-bold" title="h_ARP + PCO_Up (toplam faz merkezi yüksekliği)">h_APC LC (m)</th>
                      <th className="py-2.5 px-3 text-right bg-emerald-50/60 font-black text-emerald-950" title="Zemin röper elipsoidal kotu">H_zemin (m)</th>
                      <th className="py-2.5 px-3 text-right text-slate-700" title="Anten Referans Düzlemi kotu: H_zemin + h_ARP">H_ARP (m)</th>
                      <th className="py-2.5 px-3 text-right text-purple-900 font-bold" title="Anten Faz Merkezi kotu: H_zemin + h_APC">H_APC (m)</th>
                      <th className="py-2.5 px-3 text-right text-slate-600">σ_U (mm)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono">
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
                          <td className="py-2.5 px-3 font-sans">
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                isFixed ? 'bg-rose-100 text-rose-800' : 'bg-emerald-100 text-emerald-800'
                              }`}
                            >
                              {isFixed ? 'SABİT' : 'SERBEST'}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 font-sans text-slate-700 truncate max-w-[140px]" title={st.antenna?.model || '-'}>
                            {st.antenna?.model || '-'}
                          </td>
                          <td className="py-2.5 px-3 font-sans">
                            <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${isSlant ? 'bg-amber-100 text-amber-800' : 'bg-blue-100 text-blue-800'}`}>
                              {isSlant ? 'Eğik Çentik' : 'Düşey Jalon'}
                            </span>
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
                          <td className="py-2.5 px-3 text-right font-bold text-purple-700">
                            {apcCalc.hApcL3.toFixed(4)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-black text-emerald-950 bg-emerald-50/60">
                            {groundH.toFixed(4)}
                          </td>
                          <td className="py-2.5 px-3 text-right text-slate-700">
                            {arpH.toFixed(4)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-bold text-purple-900">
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
                  <div>2. Faz Merkezi Yüksekliği: <strong className="text-purple-800">h_APC = h_ARP + PCO_Up(LC)</strong></div>
                  <div>3. Zemin Röperi ve Üst Seviyeler: Baz vektörleri faz merkezinden zemine indirgendiği için (<strong className="text-slate-900">ΔR_zemin = ΔR_APC − δ_To + δ_From</strong>) ağ dengelemesi doğrudan <strong className="text-emerald-800">H_zemin</strong> kotunu üretir; <strong className="text-slate-900">H_ARP = H_zemin + h_ARP</strong> ve <strong className="text-purple-800">H_APC = H_zemin + h_APC</strong>.</div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* SubTab 2: Residuals and Baarda w-test */}
      {selectedSubTab === 'residuals' && (
        <div className="space-y-4">
          {/* Excluded Outliers Table Card */}
          {adjustmentResult.excludedBaselines && adjustmentResult.excludedBaselines.length > 0 && (
            <div className="p-4 bg-amber-50/80 border border-amber-300 rounded-xl space-y-3 shadow-2xs">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-700" />
                  <h4 className="text-xs font-bold text-amber-950">
                    Ağ Dengelemesinden Otomatik Dışlanan Kaba Hatalı Bazlar ({adjustmentResult.excludedBaselines.length} Baz)
                  </h4>
                </div>
                <span className="text-[11px] text-amber-900 bg-amber-100 border border-amber-200 px-2.5 py-0.5 rounded-full font-bold">
                  {adjustmentResult.outlierIterations ?? 1} İterasyonda Ayıklandı (Baarda w-Testi &amp; Döngü Testi)
                </span>
              </div>
              <p className="text-[11px] text-amber-800 leading-relaxed">
                Aşağıdaki baz hatları, serbest ağ dengelemesinde Baarda w-testi kritik eşiğini (|w| &gt; {config.wCrit}) aşırı derecede aştığı veya kapanma hatası kabul edilebilir sınırın üzerinde olduğu için ağ dengesini bozmaması amacıyla otomatik olarak dışlanmış ve kalan ağ tutarlı biçimde dengelenmiştir.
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
                  <tbody className="divide-y divide-amber-100 font-mono">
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
                  <th className="py-2.5 px-3 text-center">% Fixed / Ağırlık</th>
                  <th className="py-2.5 px-3 text-right">vX (mm)</th>
                  <th className="py-2.5 px-3 text-right">vY (mm)</th>
                  <th className="py-2.5 px-3 text-right">vZ (mm)</th>
                  <th className="py-2.5 px-3 text-right">v_Mekan (mm)</th>
                  <th className="py-2.5 px-3 text-right" title="Gözlemin serbestlik derecesine katkı payı (0 - 3)">
                    r_i (Serbestlik)
                  </th>
                  <th className="py-2.5 px-3 text-right">Baarda w-Testi</th>
                  <th className="py-2.5 px-3 text-center">Değerlendirme</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                {adjustmentResult.baselines.map((b) => {
                  const isOutlier = b.isOutlier;
                  const wVal = b.wTest ?? 0;
                  const wCrit = config.wCrit;
                  const ratioCrit = Math.min(100, Math.round((wVal / wCrit) * 100));

                  return (
                    <tr key={b.id} className={`hover:bg-slate-50 transition-colors ${isOutlier ? 'bg-rose-50/70' : ''}`}>
                      <td className="py-2.5 px-3 font-bold font-sans text-slate-900">{b.id}</td>
                      <td className="py-2.5 px-3 font-sans text-slate-800 whitespace-nowrap">
                        {b.fromId} &rarr; {b.toId}
                      </td>
                      <td className="py-2.5 px-3 text-right text-slate-700">{b.length.toFixed(2)}</td>
                      <td className="py-2.5 px-3 text-center font-sans whitespace-nowrap">
                        <div className="flex flex-col items-center gap-0.5">
                          <span className={`font-mono text-[11px] font-bold ${b.lowAmbiguityDownweighted ? 'text-amber-800' : 'text-emerald-800'}`}>
                            {b.fixedAmbiguityPct !== undefined ? `%${b.fixedAmbiguityPct.toFixed(0)}` : '—'}
                          </span>
                          {b.lowAmbiguityDownweighted && (
                            <span className="text-[9px] px-1.5 py-0.2 rounded bg-amber-100 text-amber-900 border border-amber-300 font-semibold">
                              ▲ Ağırlık Düşük
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right text-slate-600">{(b.vX ?? 0).toFixed(1)}</td>
                      <td className="py-2.5 px-3 text-right text-slate-600">{(b.vY ?? 0).toFixed(1)}</td>
                      <td className="py-2.5 px-3 text-right text-slate-600">{(b.vZ ?? 0).toFixed(1)}</td>
                      <td className="py-2.5 px-3 text-right font-bold text-slate-900">
                        {(b.spatialV ?? 0).toFixed(1)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-bold text-indigo-700">
                        {(b.redundancyNumber ?? 1.0).toFixed(2)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-bold">
                        <div className="flex items-center justify-end gap-1.5">
                          <div className="w-12 bg-slate-200 rounded-full h-1.5 overflow-hidden hidden sm:block">
                            <div
                              className={`h-full ${isOutlier ? 'bg-rose-600' : 'bg-emerald-500'}`}
                              style={{ width: `${Math.min(100, ratioCrit)}%` }}
                            />
                          </div>
                          <span className={isOutlier ? 'text-rose-700 font-black' : 'text-slate-800'}>
                            {wVal.toFixed(2)}
                          </span>
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-center font-sans">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            isOutlier ? 'bg-rose-100 text-rose-800' : 'bg-emerald-100 text-emerald-800'
                          }`}
                        >
                          {isOutlier ? 'KABA HATA!' : 'NORMAL'}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between text-[11px] text-slate-500 flex-wrap gap-2">
            <span>
              * Baarda w-Testi kritik eşiği: <strong>w_crit = {config.wCrit}</strong>. r_i gözlem serbestlik katkısı (0.00: kontrolsüz, 3.00: tam denetimli).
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
            {/* Table of Error Ellipses (2 Columns) */}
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
                    <th className="py-2.5 px-3 text-center">Tolerans Kararı</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono">
                  {stationList.map((st) => {
                    const isFixed = hasFixedDatum && st.isFixed.x && st.isFixed.y && st.isFixed.z;
                    const a = st.semiMajor ?? 0;
                    const b = st.semiMinor ?? 0;
                    const c = st.semiAxisC ?? 0;
                    const isSelected = st.id === (activeStation?.id);
                    const isWithinLimit = a <= (config.horizontalTolerance * 1000 || 30);

                    return (
                      <tr
                        key={st.id}
                        onClick={() => setSelectedEllipseStationId(st.id)}
                        className={`cursor-pointer transition-colors ${
                          isSelected ? 'bg-sky-50 font-bold' : 'hover:bg-slate-50'
                        }`}
                      >
                        <td className="py-2.5 px-3 font-sans text-slate-900 flex items-center gap-1.5">
                          <div className={`w-2 h-2 rounded-full ${isFixed ? 'bg-rose-500' : 'bg-emerald-500'}`} />
                          <span>{st.name}</span>
                        </td>
                        <td className="py-2.5 px-3 text-right font-bold text-sky-800">
                          {isFixed ? '0.0 (Sabit)' : a.toFixed(1)}
                        </td>
                        <td className="py-2.5 px-3 text-right text-slate-700">
                          {isFixed ? '0.0 (Sabit)' : b.toFixed(1)}
                        </td>
                        <td className="py-2.5 px-3 text-right text-indigo-700 font-semibold">
                          {isFixed ? '0.0' : c.toFixed(1)}
                        </td>
                        <td className="py-2.5 px-3 text-right text-slate-700">
                          {isFixed ? '-' : (st.ellipseAzimuth ?? 0).toFixed(2)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-bold text-slate-900">
                          {isFixed ? '0.0' : (st.sigmaH ?? 0).toFixed(1)}
                        </td>
                        <td className="py-2.5 px-3 text-center font-sans">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                              isFixed || isWithinLimit
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-rose-100 text-rose-800'
                            }`}
                          >
                            {isFixed ? 'REFERANS' : isWithinLimit ? '< 30 mm (UYGUN)' : 'SINIR AŞILDI'}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Interactive SVG Ellipse Visualizer (1 Column) */}
            <div className="bg-slate-900 text-white rounded-xl p-4 flex flex-col justify-between shadow-sm border border-slate-800">
              <div>
                <div className="flex items-center justify-between border-b border-slate-800 pb-2.5 mb-3">
                  <div className="flex items-center gap-2">
                    <Compass className="w-4 h-4 text-sky-400" />
                    <span className="text-xs font-bold text-slate-200">
                      2D Hata Elipsi Görseli: {activeStation?.name || 'Seçiniz'}
                    </span>
                  </div>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-sky-950 text-sky-300 border border-sky-800">
                    %95 Güven
                  </span>
                </div>

                {activeStation ? (
                  <div className="space-y-3">
                    {/* SVG Graphic */}
                    <div className="w-full flex items-center justify-center p-2 bg-slate-950/60 rounded-xl border border-slate-800/80">
                      <svg width="200" height="200" viewBox="-100 -100 200 200" className="overflow-visible">
                        {/* Axes */}
                        <line x1="-90" y1="0" x2="90" y2="0" stroke="#334155" strokeWidth="1" strokeDasharray="3 3" />
                        <line x1="0" y1="-90" x2="0" y2="90" stroke="#334155" strokeWidth="1" strokeDasharray="3 3" />
                        <text x="75" y="-5" fill="#64748b" fontSize="9" fontFamily="monospace">DOĞU (E)</text>
                        <text x="5" y="-75" fill="#64748b" fontSize="9" fontFamily="monospace">KUZEY (N)</text>

                        {/* Coordinate Center Dot */}
                        <circle cx="0" cy="0" r="3" fill="#38bdf8" />

                        {/* Error Ellipse */}
                        {(() => {
                          const a = Math.max(8, Math.min(80, (activeStation.semiMajor || 15) * 2.5));
                          const b = Math.max(5, Math.min(75, (activeStation.semiMinor || 8) * 2.5));
                          const gon = activeStation.ellipseAzimuth || 0;
                          const deg = (gon * 360) / 400;
                          // In math SVG: North is up (-Y), East is right (+X)
                          // Azimuth 0 is North. Rotation angle = deg - 90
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

                    {/* Numeric Specs */}
                    <div className="grid grid-cols-2 gap-2 text-[11px] font-mono pt-1">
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
                        <span className="text-slate-400 block text-[9px]">3D DÜŞEY EKSEN (c)</span>
                        <span className="font-bold text-indigo-300">{(activeStation.semiAxisC ?? 0).toFixed(1)} mm</span>
                      </div>
                    </div>
                  </div>
                ) : null}
              </div>

              <div className="text-[10px] text-slate-400 mt-2 border-t border-slate-800 pt-2 text-center">
                Sol tablodan istediğiniz noktaya tıklayarak elips yönelimini inceleyebilirsiniz.
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SubTab 4: DynAdjust Matrix & System Inspector */}
      {selectedSubTab === 'matrix' && (
        <div className="space-y-4">
          {/* Matrix Dimension & Topology Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
              <span className="text-slate-400 text-[10px] font-bold uppercase block">Tasarım Matrisi A</span>
              <div className="text-base font-black text-slate-900 mt-0.5 font-mono">
                {adjustmentResult.totalObservations} &times; {adjustmentResult.totalUnknowns}
              </div>
              <span className="text-[10px] text-slate-500">
                {diag?.numNonZeroA ?? adjustmentResult.totalObservations * 2} sıfır-olmayan (%{(diag?.sparsityPercent ?? 0).toFixed(1)} seyreklik)
              </span>
            </div>

            <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
              <span className="text-slate-400 text-[10px] font-bold uppercase block">Normal Matris N⁺ (İz Min.)</span>
              <div className="text-base font-black text-slate-900 mt-0.5 font-mono">
                {adjustmentResult.totalUnknowns} &times; {adjustmentResult.totalUnknowns}
              </div>
              <span className="text-[10px] text-indigo-600 font-semibold">
                Kondisyon &kappa;(N): {diag ? diag.conditionNumberN.toFixed(2) : '—'}
              </span>
            </div>

            <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
              <span className="text-slate-400 text-[10px] font-bold uppercase block">Gözlem Ağırlık Matrisi P</span>
              <div className="text-base font-black text-slate-900 mt-0.5 font-mono">
                {adjustmentResult.totalObservations} &times; {adjustmentResult.totalObservations}
              </div>
              <span className="text-[10px] text-emerald-600 font-semibold">
                Blok Köşegen (3&times;3 DD Kovaryans Tersleri)
              </span>
            </div>

            <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
              <span className="text-slate-400 text-[10px] font-bold uppercase block">Ortalama Fazlalık r̄</span>
              <div className="text-base font-black text-slate-900 mt-0.5 font-mono">
                {diag ? diag.averageRedundancy.toFixed(3) : (adjustmentResult.dof / Math.max(1, adjustmentResult.totalObservations)).toFixed(3)}
              </div>
              <span className="text-[10px] text-slate-500">
                Maks. Korelasyon ρ: {diag ? diag.maxCorrelation.toFixed(3) : '—'}
              </span>
            </div>
          </div>


        </div>
      )}
    </div>
  );
};
