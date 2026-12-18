/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modül 5: Plane + Height (2D Yatay + 1D Düşey) İç Kısıtlı Serbest Ağ Dengelemesi ve Baarda Data Snooping
 */

import React from 'react';
import { AdjustmentResult, JobConfig } from '../types/gnss';
import { NetworkAdjustmentResultsView } from './NetworkAdjustmentResultsView';
import { BarChart3, Play, ShieldAlert } from 'lucide-react';

interface Props {
  adjustmentResult: AdjustmentResult | null;
  config: JobConfig;
  onRunAdjustment: () => void;
  onExcludeOutliersAndReAdjust: (outlierIds: string[]) => void;
  isLoading: boolean;
}

function getUweDiagnosticLabel(uwe: number, lower: number, upper: number): {
  glyph: string;
  text: string;
  toneClass: string;
} {
  if (uwe > upper) {
    return {
      glyph: '✖',
      text: 'Üst Sınır Üstü (Model / Kaba Hata)',
      toneClass: 'text-rose-700',
    };
  }
  if (uwe < lower) {
    return {
      glyph: '▲',
      text: 'Alt Sınır Altı (Konservatif Kovaryans)',
      toneClass: 'text-amber-700',
    };
  }
  return {
    glyph: '●',
    text: 'Aralık İçi (Model Uyumlu)',
    toneClass: 'text-emerald-700',
  };
}

export const AdjustmentTab: React.FC<Props> = ({
  adjustmentResult,
  config,
  onRunAdjustment,
  onExcludeOutliersAndReAdjust,
  isLoading,
}) => {
  const planeStats = adjustmentResult?.planeStats;
  const heightStats = adjustmentResult?.heightStats;
  const totalUnknowns = adjustmentResult?.totalUnknowns ?? 0;
  const datumDefect = adjustmentResult?.datumDefect ?? 3;
  const independentUnknowns = adjustmentResult?.independentUnknowns ?? Math.max(0, totalUnknowns - datumDefect);

  const planeDiag = planeStats
    ? getUweDiagnosticLabel(planeStats.uwe, planeStats.uweLowerBound, planeStats.uweUpperBound)
    : null;
  const heightDiag = heightStats
    ? getUweDiagnosticLabel(heightStats.uwe, heightStats.uweLowerBound, heightStats.uweUpperBound)
    : null;

  return (
    <div className="space-y-6">
      {/* Top Controls & Plane+Height Global Statistics */}
      <div className="bg-white rounded-xl border border-slate-200 p-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              İç Kısıtlı Serbest Ağ Dengelemesi (Plane + Height · 2D Yatay + 1D Düşey)
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Tüm istasyonlarda eşit ağırlıklı iz minimizasyonu (2 yatay + 1 düşey datum kısıtı), GRS80 elipsoidi üzerinde ayrıştırılmış Plane + Height çözümü, Zemin/ARP/APC kot indirgemesi ve Baarda w-testi.
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              onClick={() => onRunAdjustment()}
              disabled={isLoading}
              className="px-4 py-2 text-xs font-bold rounded-lg transition cursor-pointer flex items-center gap-1.5 disabled:opacity-50 bg-slate-900 hover:bg-slate-800 text-white"
            >
              <Play className="w-3.5 h-3.5 text-emerald-400" />
              <span>Serbest Dengelemeyi Hesapla</span>
            </button>
          </div>
        </div>

        {/* Plane + Height KPI Strip */}
        {adjustmentResult && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 mt-4 pt-4 border-t border-slate-100 text-xs">
            {/* Plane UWE */}
            <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
              <div className="text-slate-500 font-semibold">Plane UWE (2D Yatay)</div>
              <div className="text-base font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                {(planeStats?.uwe ?? adjustmentResult.sigma0Aposteriori).toFixed(4)}
              </div>
              {planeStats && planeDiag && (
                <div className="mt-1 space-y-0.5">
                  <div className="text-[10px] font-mono tabular-nums text-slate-500">
                    %95 Sınır: {planeStats.uweLowerBound.toFixed(4)} – {planeStats.uweUpperBound.toFixed(4)}
                  </div>
                  <div className={`text-[10px] font-semibold ${planeDiag.toneClass}`}>
                    {planeDiag.glyph} {planeDiag.text}
                  </div>
                </div>
              )}
            </div>

            {/* Height UWE */}
            <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
              <div className="text-slate-500 font-semibold">Height UWE (1D Düşey)</div>
              <div className="text-base font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                {(heightStats?.uwe ?? adjustmentResult.sigma0Aposteriori).toFixed(4)}
              </div>
              {heightStats && heightDiag && (
                <div className="mt-1 space-y-0.5">
                  <div className="text-[10px] font-mono tabular-nums text-slate-500">
                    %95 Sınır: {heightStats.uweLowerBound.toFixed(4)} – {heightStats.uweUpperBound.toFixed(4)}
                  </div>
                  <div className={`text-[10px] font-semibold ${heightDiag.toneClass}`}>
                    {heightDiag.glyph} {heightDiag.text}
                  </div>
                </div>
              )}
            </div>

            {/* DOF & Parameter Breakdown */}
            <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
              <div className="text-slate-500 font-semibold">Serbestlik &amp; Parametreler</div>
              <div className="text-base font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                DOF: {adjustmentResult.dof}{' '}
                {planeStats && heightStats && (
                  <span className="text-xs font-semibold text-slate-600">
                    ({planeStats.dof} Yatay + {heightStats.dof} Düşey)
                  </span>
                )}
              </div>
              <div className="text-[10px] font-mono tabular-nums text-slate-600 mt-1">
                {totalUnknowns} Bilinmeyen / {datumDefect} Defekt / {independentUnknowns} Bağımsız
              </div>
            </div>

            {/* [vPv] & Sigma0 */}
            <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
              <div className="text-slate-500 font-semibold">Kalıntı Kareler Toplamı [vPv]</div>
              <div className="text-base font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                {adjustmentResult.vPv.toFixed(4)}
              </div>
              {planeStats && heightStats ? (
                <div className="text-[10px] font-mono tabular-nums text-slate-600 mt-1">
                  Yatay: {planeStats.vPv.toFixed(3)} · Düşey: {heightStats.vPv.toFixed(3)}
                </div>
              ) : (
                <div className="text-[10px] font-mono tabular-nums text-slate-600 mt-1">
                  Genel σ₀: {adjustmentResult.sigma0Aposteriori.toFixed(4)}
                </div>
              )}
            </div>

            {/* Baarda Data Snooping */}
            <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
              <div className="text-slate-500 font-semibold">Baarda Data Snooping</div>
              <div
                className={`text-base font-bold font-mono tabular-nums mt-0.5 ${
                  adjustmentResult.outliers.length === 0 ? 'text-emerald-700' : 'text-rose-700'
                }`}
              >
                {adjustmentResult.outliers.length === 0
                  ? '● Kaba Hata Yok'
                  : `✖ ${adjustmentResult.outliers.length} Kaba Hata!`}
              </div>
              <div className="text-[10px] font-mono tabular-nums text-slate-500 mt-1">
                Kritik Eşik: |w| ≤ {config.wCrit} · Ölçü: {adjustmentResult.totalObservations}
              </div>
            </div>
          </div>
        )}

        {/* Low Ambiguity Downweighting Notice */}
        {adjustmentResult && (adjustmentResult.processingStandards?.downweightedBaselineCount ?? 0) > 0 && (
          <div className="mt-3 p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700">
            <span className="font-semibold text-amber-800">
              ▲ Düşük Belirsizlikli (&lt;%50 Fixed) {adjustmentResult.processingStandards?.downweightedBaselineCount} bazın ağırlığı kovaryans ölçekleme ile düşürüldü.
            </span>
          </div>
        )}

        {/* Baarda Outlier Alert & Quick Elimination Button */}
        {adjustmentResult && adjustmentResult.outliers.length > 0 && (
          <div className="mt-4 p-3 bg-rose-50 border border-rose-300 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 text-rose-900">
              <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0" />
              <span>
                <strong>Baarda w-testi uyarısı:</strong> {adjustmentResult.outliers.join(', ')} nolu bazlarda
                kritik eşik değeri (w_crit = {config.wCrit}) aşılmıştır (Kaba Hata).
              </span>
            </div>
            <button
              onClick={() => onExcludeOutliersAndReAdjust(adjustmentResult.outliers)}
              className="px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-lg transition cursor-pointer shrink-0"
            >
              Kaba Hatalı Bazları Ağdan Ele ve Yeniden Dengele
            </button>
          </div>
        )}
      </div>

      {/* Main Results View */}
      {adjustmentResult && (
        <div className="bg-white rounded-xl border border-slate-200 p-5">
          <NetworkAdjustmentResultsView
            adjustmentResult={adjustmentResult}
            config={config}
            onExcludeOutliersAndReAdjust={onExcludeOutliersAndReAdjust}
          />
        </div>
      )}

      {!adjustmentResult && (
        <div className="bg-white rounded-xl border border-slate-200 p-10 text-center space-y-3">
          <BarChart3 className="w-10 h-10 text-slate-300 mx-auto" />
          <h3 className="text-sm font-bold text-slate-800">Henüz Serbest Ağ Dengelemesi Hesaplanmadı</h3>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Noktalar ve baz vektörleri hazır olduğunda yukarıdaki &quot;Serbest Dengelemeyi Hesapla&quot; butonuna basarak Plane + Height (2D+1D) iç kısıtlı ağ dengelemesini çalıştırabilirsiniz.
          </p>
        </div>
      )}
    </div>
  );
};
