/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * 5. Faz: Dengeleme Hesap Raporu (PDF ve HTML Çıktısı)
 * GNSS Ağ Dengelemesi ve Doğruluk Raporu
 */

import React, { useRef, useState } from 'react';
import { JobConfig, AdjustmentResult, LoopClosure, Station, IgsSp3File } from '../types/gnss';
import { ProjectNavFileRef } from '../utils/projectStorage';
import { calculateAntennaPhaseCenterHeight, ecefToGeodetic } from '../utils/geodesy';
import {
  FileText,
  Download,
  Printer,
  CheckCircle2,
  AlertTriangle,
  Award,
  Share2,
  Sliders,
} from 'lucide-react';

interface Props {
  config: JobConfig;
  adjustmentResult: AdjustmentResult | null;
  loopClosures: LoopClosure[];
  stations: Record<string, Station>;
  navFiles?: ProjectNavFileRef[];
  loadedSp3File?: IgsSp3File | null;
  uploadedAtxFiles?: string[];
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const STANDALONE_REPORT_CSS = `
  *, *::before, *::after { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: #f8fafc;
    color: #1e293b;
    font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
    font-size: 13px;
    line-height: 1.45;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .report-shell {
    max-width: 1200px;
    margin: 20px auto;
    padding: 0 16px;
  }
  .report-meta-strip {
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: 11px;
    color: #475569;
    margin-bottom: 10px;
    padding: 0 4px;
  }
  .font-sans { font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif; }
  .font-mono { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace; }
  .tabular-nums { font-variant-numeric: tabular-nums; }
  .bg-white { background-color: #ffffff; }
  .bg-slate-50 { background-color: #f8fafc; }
  .bg-slate-50\\/50 { background-color: rgba(248, 250, 252, 0.7); }
  .bg-slate-50\\/40 { background-color: rgba(248, 250, 252, 0.6); }
  .bg-slate-100 { background-color: #f1f5f9; }
  .bg-emerald-50\\/70 { background-color: rgba(236, 253, 245, 0.75); }
  .bg-emerald-50\\/40 { background-color: rgba(236, 253, 245, 0.45); }
  .bg-emerald-100 { background-color: #d1fae5; }
  .bg-emerald-600 { background-color: #059669; }
  .bg-sky-50\\/70 { background-color: rgba(240, 249, 255, 0.75); }
  .bg-sky-50\\/30 { background-color: rgba(240, 249, 255, 0.4); }
  .bg-amber-50\\/20 { background-color: rgba(255, 251, 235, 0.35); }
  .bg-amber-100 { background-color: #fef3c7; }
  .bg-amber-100\\/60 { background-color: rgba(254, 243, 199, 0.65); }
  .bg-rose-50 { background-color: #fff1f2; }
  .bg-rose-100 { background-color: #ffe4e6; }
  .text-slate-400 { color: #94a3b8; }
  .text-slate-500 { color: #64748b; }
  .text-slate-600 { color: #475569; }
  .text-slate-700 { color: #334155; }
  .text-slate-800 { color: #1e293b; }
  .text-slate-900 { color: #0f172a; }
  .text-emerald-700 { color: #047857; }
  .text-emerald-800 { color: #065f46; }
  .text-emerald-950 { color: #022c22; }
  .text-sky-700 { color: #0369a1; }
  .text-sky-800 { color: #075985; }
  .text-sky-900 { color: #0c4a6e; }
  .text-sky-950 { color: #082f49; }
  .text-indigo-700 { color: #4338ca; }
  .text-indigo-800 { color: #3730a3; }
  .text-indigo-900 { color: #312e81; }
  .text-amber-600 { color: #d97706; }
  .text-amber-700 { color: #b45309; }
  .text-amber-800 { color: #92400e; }
  .text-amber-900 { color: #78350f; }
  .text-amber-950 { color: #451a03; }
  .text-rose-700 { color: #be123c; }
  .text-rose-800 { color: #9f1239; }
  .text-center { text-align: center; }
  .text-left { text-align: left; }
  .text-right { text-align: right; }
  .text-\\[10px\\] { font-size: 10px; }
  .text-\\[11px\\] { font-size: 11px; }
  .text-xs { font-size: 12px; }
  .text-sm { font-size: 13px; }
  .text-xl { font-size: 20px; }
  .font-medium { font-weight: 500; }
  .font-semibold { font-weight: 600; }
  .font-bold { font-weight: 700; }
  .font-black { font-weight: 800; }
  .uppercase { text-transform: uppercase; }
  .tracking-tight { letter-spacing: -0.02em; }
  .tracking-wide { letter-spacing: 0.025em; }
  .tracking-wider { letter-spacing: 0.05em; }
  .leading-relaxed { line-height: 1.6; }
  .whitespace-nowrap { white-space: nowrap; }
  .block { display: block; }
  .inline-block { display: inline-block; }
  .flex { display: flex; }
  .flex-wrap { flex-wrap: wrap; }
  .items-center { align-items: center; }
  .justify-between { justify-content: space-between; }
  .justify-center { justify-content: center; }
  .grid { display: grid; }
  .grid-cols-1 { grid-template-columns: repeat(1, minmax(0, 1fr)); }
  .grid-cols-2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .gap-1 { gap: 4px; }
  .gap-1\\.5 { gap: 6px; }
  .gap-2 { gap: 8px; }
  .gap-2\\.5 { gap: 10px; }
  .gap-3 { gap: 12px; }
  .gap-4 { gap: 16px; }
  .space-y-1 > * + * { margin-top: 4px; }
  .space-y-2 > * + * { margin-top: 8px; }
  .space-y-2\\.5 > * + * { margin-top: 10px; }
  .space-y-3 > * + * { margin-top: 12px; }
  .space-y-6 > * + * { margin-top: 22px; }
  .mt-0\\.5 { margin-top: 2px; }
  .mt-1 { margin-top: 4px; }
  .mt-2 { margin-top: 8px; }
  .mx-auto { margin-left: auto; margin-right: auto; }
  .p-2 { padding: 7px 8px; }
  .p-2\\.5 { padding: 10px; }
  .p-3\\.5 { padding: 14px; }
  .p-4 { padding: 16px; }
  .p-8 { padding: 28px; }
  .px-1\\.5 { padding-left: 6px; padding-right: 6px; }
  .py-0\\.5 { padding-top: 2px; padding-bottom: 2px; }
  .pb-2 { padding-bottom: 8px; }
  .pb-4 { padding-bottom: 16px; }
  .pt-4 { padding-top: 16px; }
  .pt-8 { padding-top: 28px; }
  .w-full { width: 100%; }
  .w-3 { width: 12px; }
  .w-3\\.5 { width: 14px; }
  .w-4 { width: 16px; }
  .w-52 { width: 208px; }
  .h-0\\.5 { height: 2px; }
  .h-3\\.5 { height: 14px; }
  .h-4 { height: 16px; }
  .h-16 { height: 64px; }
  .max-h-\\[260px\\] { max-height: 260px; }
  .border { border: 1px solid #e2e8f0; }
  .border-t { border-top: 1px solid #e2e8f0; }
  .border-t-2 { border-top: 2px solid #0f172a; }
  .border-b { border-bottom: 1px solid #e2e8f0; }
  .border-b-2 { border-bottom: 2px solid #0f172a; }
  .border-dashed { border-style: dashed; }
  .border-slate-100 { border-color: #f1f5f9; }
  .border-slate-200 { border-color: #e2e8f0; }
  .border-slate-400 { border-color: #94a3b8; }
  .border-slate-900 { border-color: #0f172a; }
  .border-amber-200 { border-color: #fde68a; }
  .border-amber-600 { border-color: #d97706; }
  .rounded { border-radius: 4px; }
  .rounded-lg { border-radius: 8px; }
  .rounded-xl { border-radius: 12px; }
  .rounded-2xl { border-radius: 16px; }
  .shadow-md { box-shadow: 0 2px 10px rgba(15, 23, 42, 0.06); }
  .overflow-x-auto { overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; }
  th, td { border-bottom: 1px solid #e2e8f0; vertical-align: middle; }
  thead th { background-color: #f1f5f9; font-weight: 700; }
  tbody tr:last-child td { border-bottom: none; }
  .divide-y > tr + tr > td { border-top: 1px solid #e2e8f0; }
  .divide-amber-100 > tr + tr > td { border-top: 1px solid #fef3c7; }
  h1, h3 { margin: 0; }
  svg { max-width: 100%; height: auto; }
  svg.lucide { flex-shrink: 0; }
  @media (min-width: 640px) {
    .sm\\:p-10 { padding: 36px; }
    .sm\\:text-2xl { font-size: 24px; }
    .sm\\:grid-cols-2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .sm\\:grid-cols-4 { grid-template-columns: repeat(4, minmax(0, 1fr)); }
    .sm\\:grid-cols-5 { grid-template-columns: repeat(5, minmax(0, 1fr)); }
  }
  @media (min-width: 1024px) {
    .lg\\:grid-cols-4 { grid-template-columns: repeat(4, minmax(0, 1fr)); }
  }
  @media print {
    @page { size: A4 landscape; margin: 8mm; }
    html, body { background: #ffffff; font-size: 9pt; }
    .report-shell { max-width: none; margin: 0; padding: 0; }
    .print\\:shadow-none { box-shadow: none; }
    .print\\:border-none { border: none; }
    .print\\:p-0 { padding: 0; }
    .print\\:bg-transparent { background: transparent; }
    .print-avoid-break { break-inside: avoid; page-break-inside: avoid; }
    .report-print-root.space-y-6 > * + * { margin-top: 10px; }
    .report-print-root .overflow-x-auto { overflow: visible; border-radius: 6px; }
    .report-print-root h3 { break-after: avoid; page-break-after: avoid; font-size: 8.5pt; }
    .report-print-root .p-4 { padding: 8px 10px; }
    .report-print-root svg { max-height: 215px; width: 100%; }
    table { width: 100%; border-collapse: collapse; font-size: 7pt; line-height: 1.2; page-break-inside: auto; }
    thead { display: table-header-group; }
    thead tr { white-space: normal; }
    tr { page-break-inside: avoid; break-inside: avoid; }
    th, td { padding: 3px 3.5px; border: 0.5pt solid #cbd5e1; vertical-align: middle; }
    th { font-size: 6.4pt; line-height: 1.15; white-space: normal; background-color: #f1f5f9; }
    td { white-space: nowrap; }
    td.wrap-cell { white-space: normal; }
  }
`;

export const ReportExportTab: React.FC<Props> = ({
  config,
  adjustmentResult,
  loopClosures,
}) => {
  const reportSheetRef = useRef<HTMLDivElement>(null);
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  const showNotification = (msg: string) => {
    setExportNotice(msg);
    setTimeout(() => setExportNotice(null), 3000);
  };

  const handleExportHtml = () => {
    if (!adjustmentResult || !reportSheetRef.current) return;
    const projectTitle = config.projectName || 'GNSS_Dengeleme_Raporu';
    const safeName = projectTitle.replace(/[^a-zA-Z0-9_\u00C0-\u017F-]/g, '_');
    const exportedAtUtc = `${new Date().toLocaleDateString('tr-TR', { timeZone: 'UTC' })} ${new Date().toLocaleTimeString('tr-TR', { timeZone: 'UTC', hour: '2-digit', minute: '2-digit' })} (GMT+00:00)`;
    const sheetHtml = reportSheetRef.current.outerHTML;

    const fullHtml = `<!DOCTYPE html>
<html lang="tr">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(projectTitle)} — Dengeleme Hesap Raporu</title>
  <style>${STANDALONE_REPORT_CSS}</style>
</head>
<body>
  <div class="report-shell">
    <div class="report-meta-strip">
      <span>Dengeleme Hesap Raporu · Açı Birimi: Gon (Grad)</span>
      <span>Oluşturma: ${escapeHtml(exportedAtUtc)}</span>
    </div>
    ${sheetHtml}
  </div>
</body>
</html>`;

    const blob = new Blob([fullHtml], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${safeName}_Dengeleme_Raporu.html`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    showNotification('Dengeleme hesap raporu HTML (.html) olarak indirildi.');
  };

  const handlePrint = () => {
    window.print();
  };

  if (!adjustmentResult) {
    return (
      <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-8 sm:p-12 text-center space-y-4">
        <FileText className="w-12 h-12 text-slate-300 mx-auto" />
        <h3 className="text-base font-bold text-slate-800">Dengeleme Hesabı Henüz Çalıştırılmadı</h3>
        <p className="text-xs text-slate-500 max-w-md mx-auto">
          PDF ve HTML dengeleme hesap raporunu oluşturmak için önce &quot;Serbest Dengeleme&quot; sekmesinden çözümü çalıştırınız.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Banner: Header & Export Actions (PDF & HTML only) */}
      <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5 no-print space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-extrabold text-slate-900">
              Dengeleme Hesap Raporu
            </h2>
            <p className="text-xs text-slate-500 mt-1 max-w-2xl leading-relaxed">
              Serbest ağ dengelemesi hesap raporu — PDF ve bağımsız HTML çıktısı.
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              onClick={handleExportHtml}
              className="px-4 py-2.5 text-xs font-bold bg-sky-700 hover:bg-sky-800 text-white rounded-xl shadow-sm transition cursor-pointer flex items-center gap-2"
              title="Çevrimdışı açılabilen tek dosya HTML dengeleme raporu indir"
            >
              <Download className="w-4 h-4 text-sky-200" />
              <span>HTML İndir</span>
            </button>
            <button
              onClick={handlePrint}
              className="px-4 py-2.5 text-xs font-bold bg-slate-900 hover:bg-slate-800 text-white rounded-xl shadow-sm transition cursor-pointer flex items-center gap-2"
            >
              <Printer className="w-4 h-4 text-sky-400" />
              <span>PDF / Yazdır</span>
            </button>
          </div>
        </div>

        {/* Notification Toast */}
        {exportNotice && (
          <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-900 text-xs flex items-center gap-2 font-medium">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{exportNotice}</span>
          </div>
        )}
      </div>

      {/* Official Formatted Geodetic Report Sheet (Print & Screen View) */}
      <div
        ref={reportSheetRef}
        className="report-print-root bg-white rounded-2xl shadow-md border border-slate-200 p-8 sm:p-10 space-y-6 text-slate-800 print:shadow-none print:border-none print:p-0"
      >
        {/* Report Header */}
        <div className="text-center border-b-2 border-slate-900 pb-4 space-y-1">
          <h1 className="text-xl sm:text-2xl font-black text-slate-900 uppercase tracking-tight">
            GNSS AĞ DENGELEME VE HESAP RAPORU
          </h1>
          <div className="text-xs text-slate-600 font-medium">
            Plane + Height (2D Yatay + 1D Düşey) İç Kısıtlı Serbest Ağ Dengelemesi · GRS80 Elipsoidi (Elipsoidal Yükseklik h)
          </div>
        </div>

        {/* Project Meta Table */}
        <div className="print-avoid-break grid grid-cols-2 sm:grid-cols-5 gap-4 text-xs border border-slate-200 rounded-xl p-4 bg-slate-50 print:bg-transparent">
          <div>
            <span className="text-slate-500 block text-[10px] font-semibold">Proje Adı:</span>
            <strong className="text-slate-900 text-sm">{config.projectName}</strong>
          </div>
          <div>
            <span className="text-slate-500 block text-[10px] font-semibold">Mühendis / Firma:</span>
            <strong className="text-slate-900 text-sm">{config.surveyor}</strong>
          </div>
          <div>
            <span className="text-slate-500 block text-[10px] font-semibold">Koordinat Sistemi / DOM:</span>
            <strong className="text-slate-900">{config.crsSystem} (DOM: {config.dom}&deg;)</strong>
          </div>
          <div>
            <span className="text-slate-500 block text-[10px] font-semibold">Zaman Dilimi:</span>
            <strong className="text-slate-900">GMT+00:00 (UTC / GPS)</strong>
          </div>
          <div>
            <span className="text-slate-500 block text-[10px] font-semibold">Dengeleme Modu:</span>
            <strong className="text-slate-900">
              Plane + Height (2D+1D) · Eşit İz Min.
            </strong>
          </div>
        </div>

        {/* Adjustment Summary Metrics */}
        {(() => {
          const ps = adjustmentResult.planeStats;
          const hs = adjustmentResult.heightStats;
          const totalUnk = adjustmentResult.totalUnknowns;
          const defect = adjustmentResult.datumDefect ?? 3;
          const indep = adjustmentResult.independentUnknowns ?? Math.max(0, totalUnk - defect);

          return (
            <>
              <div className="border border-slate-200 rounded-xl p-4 space-y-3 text-xs bg-slate-50/50 print:bg-transparent">
                <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                  <span className="font-bold text-slate-900 uppercase tracking-wider text-[11px]">
                    Plane + Height Dengeleme Modeli ve İstatistiki Doğruluk Özeti
                  </span>
                  <span
                    className={`text-[11px] font-bold ${
                      adjustmentResult.chiSquareTest.passed ? 'text-emerald-800' : 'text-amber-800'
                    }`}
                  >
                    {adjustmentResult.chiSquareTest.passed
                      ? '● Kİ-KARE TESTİ: ARALIK İÇİ'
                      : '▲ Kİ-KARE TESTİ: SINIR DIŞI'}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 font-mono tabular-nums text-[11px]">
                  <div>
                    <span className="text-slate-500 block font-sans">Plane UWE (2D Yatay):</span>
                    <strong className="text-slate-900 text-sm">
                      {(ps?.uwe ?? adjustmentResult.sigma0Aposteriori).toFixed(4)}
                    </strong>
                    {ps && (
                      <span className="block text-[10px] text-slate-500">
                        ({ps.uweLowerBound.toFixed(4)} – {ps.uweUpperBound.toFixed(4)})
                      </span>
                    )}
                  </div>
                  <div>
                    <span className="text-slate-500 block font-sans">Height UWE (1D Düşey):</span>
                    <strong className="text-slate-900 text-sm">
                      {(hs?.uwe ?? adjustmentResult.sigma0Aposteriori).toFixed(4)}
                    </strong>
                    {hs && (
                      <span className="block text-[10px] text-slate-500">
                        ({hs.uweLowerBound.toFixed(4)} – {hs.uweUpperBound.toFixed(4)})
                      </span>
                    )}
                  </div>
                  <div>
                    <span className="text-slate-500 block font-sans">Serbestlik (DOF) &amp; Bilinmeyen:</span>
                    <strong className="text-slate-900 text-sm">{adjustmentResult.dof}</strong>
                    {ps && hs && (
                      <span className="text-slate-600"> ({ps.dof} Yatay + {hs.dof} Düşey)</span>
                    )}
                    <span className="block text-[10px] text-slate-500">
                      {totalUnk} Bilinmeyen / {defect} Defekt / {indep} Bağımsız
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block font-sans">[vPv] &amp; Baarda Kaba Hata:</span>
                    <strong className="text-slate-900 text-sm">{adjustmentResult.vPv.toFixed(4)}</strong>
                    <span
                      className={`block text-[10px] font-sans font-bold ${
                        adjustmentResult.outliers.length === 0 ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      {adjustmentResult.outliers.length === 0
                        ? '● 0 Kaba Hata (Temiz)'
                        : `✖ ${adjustmentResult.outliers.length} Hata (${adjustmentResult.outliers.join(', ')})`}
                    </span>
                  </div>
                </div>
              </div>

              {/* Jeodezik Ağ Doğruluk ve Kalite Kriterleri */}
              <div className="border border-slate-200 rounded-xl p-4 space-y-2 bg-slate-50/40 print:bg-transparent">
                <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                  <span className="font-bold text-slate-900 uppercase tracking-wider text-[11px] flex items-center gap-1.5">
                    <Award className="w-4 h-4 text-slate-700" />
                    <span>Jeodezik Ağ Kalite ve Doğruluk Kriterleri Tablosu</span>
                  </span>
                  <span className="text-[10px] font-semibold text-slate-600">
                    Plane + Height (2D+1D) Güvenilirlik Kriterleri
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
                  {/* Criteria 1: Plane UWE */}
                  <div className="p-2.5 rounded-lg border bg-white border-slate-200">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-semibold text-slate-700">Plane UWE (Yatay)</span>
                      <span
                        className={`text-[10px] font-bold ${
                          !ps || (ps.uwe >= ps.uweLowerBound && ps.uwe <= ps.uweUpperBound)
                            ? 'text-emerald-700'
                            : ps.uwe < ps.uweLowerBound
                            ? 'text-amber-700'
                            : 'text-rose-700'
                        }`}
                      >
                        {!ps || (ps.uwe >= ps.uweLowerBound && ps.uwe <= ps.uweUpperBound)
                          ? '● ARALIK İÇİ'
                          : ps.uwe < ps.uweLowerBound
                          ? '▲ ALT SINIR ALTI'
                          : '✖ ÜST SINIR ÜSTÜ'}
                      </span>
                    </div>
                    <div className="font-mono tabular-nums text-slate-900 font-bold mt-1">
                      UWE = {(ps?.uwe ?? adjustmentResult.sigma0Aposteriori).toFixed(4)}
                    </div>
                    {ps && (
                      <span className="text-[10px] font-mono tabular-nums text-slate-500">
                        Sınır: {ps.uweLowerBound.toFixed(4)} – {ps.uweUpperBound.toFixed(4)}
                      </span>
                    )}
                  </div>

                  {/* Criteria 2: Height UWE */}
                  <div className="p-2.5 rounded-lg border bg-white border-slate-200">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-semibold text-slate-700">Height UWE (Düşey)</span>
                      <span
                        className={`text-[10px] font-bold ${
                          !hs || (hs.uwe >= hs.uweLowerBound && hs.uwe <= hs.uweUpperBound)
                            ? 'text-emerald-700'
                            : hs.uwe < hs.uweLowerBound
                            ? 'text-amber-700'
                            : 'text-rose-700'
                        }`}
                      >
                        {!hs || (hs.uwe >= hs.uweLowerBound && hs.uwe <= hs.uweUpperBound)
                          ? '● ARALIK İÇİ'
                          : hs.uwe < hs.uweLowerBound
                          ? '▲ ALT SINIR ALTI'
                          : '✖ ÜST SINIR ÜSTÜ'}
                      </span>
                    </div>
                    <div className="font-mono tabular-nums text-slate-900 font-bold mt-1">
                      UWE = {(hs?.uwe ?? adjustmentResult.sigma0Aposteriori).toFixed(4)}
                    </div>
                    {hs && (
                      <span className="text-[10px] font-mono tabular-nums text-slate-500">
                        Sınır: {hs.uweLowerBound.toFixed(4)} – {hs.uweUpperBound.toFixed(4)}
                      </span>
                    )}
                  </div>

                  {/* Criteria 3: Max Horizontal & Vertical Precision */}
                  {(() => {
                    const hasFixedDatum = adjustmentResult.fixedStationIds.length > 0;
                    const activeStations = Object.values(adjustmentResult.stations).filter(
                      (s) => !(hasFixedDatum && s.isFixed.x && s.isFixed.y && s.isFixed.z)
                    );
                    const horzLimitMm = (Number.isFinite(config.horizontalTolerance) && config.horizontalTolerance > 0 ? config.horizontalTolerance : 0.03) * 1000;
                    const vertLimitMm = (Number.isFinite(config.verticalTolerance) && config.verticalTolerance > 0 ? config.verticalTolerance : 0.05) * 1000;
                    const maxA = Math.max(...activeStations.map((s) => s.semiMajor ?? 0), 0);
                    const maxSigmaH = Math.max(...activeStations.map((s) => s.sigmaH ?? 0), 0);
                    const maxPassed = maxA <= horzLimitMm && maxSigmaH <= vertLimitMm;
                    return (
                      <div className="p-2.5 rounded-lg border bg-white border-slate-200">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-semibold text-slate-700">Maks. Hata (a / σ_H)</span>
                          <span className={`text-[10px] font-bold ${maxPassed ? 'text-emerald-700' : 'text-rose-700'}`}>
                            {maxPassed ? '● KABUL' : '✖ AŞILDI'}
                          </span>
                        </div>
                        <div className="font-mono tabular-nums text-slate-900 font-bold mt-1">
                          {maxA.toFixed(1)} / {maxSigmaH.toFixed(1)} mm
                        </div>
                        <span className="text-[10px] text-slate-500">
                          Sınır: a ≤ {horzLimitMm.toFixed(1)} · σ_H ≤ {vertLimitMm.toFixed(1)} mm
                        </span>
                      </div>
                    );
                  })()}

                  {/* Criteria 4: Baarda Outlier Screening */}
                  <div className="p-2.5 rounded-lg border bg-white border-slate-200">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-semibold text-slate-700">Baarda Kaba Hata (w)</span>
                      <span
                        className={`text-[10px] font-bold ${
                          adjustmentResult.outliers.length === 0 ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {adjustmentResult.outliers.length === 0 ? '● TEMİZ' : '✖ HATA'}
                      </span>
                    </div>
                    <div className="font-mono tabular-nums text-slate-900 font-bold mt-1">
                      {adjustmentResult.outliers.length} Adet Kaba Hata
                    </div>
                    <span className="text-[10px] text-slate-500">Kritik Değer: |w| ≤ {config.wCrit}</span>
                  </div>
                </div>
              </div>
            </>
          );
        })()}

        {/* Hesaplama Standartları ve Kullanılan Modeller */}
        {adjustmentResult.processingStandards && (
          <div className="border border-slate-200 rounded-xl p-4 space-y-2.5 bg-slate-50 print:bg-transparent">
            <div className="flex items-center justify-between border-b border-slate-200 pb-2">
              <span className="font-bold text-slate-900 uppercase tracking-wider text-[11px] flex items-center gap-1.5">
                <Sliders className="w-4 h-4 text-sky-700" />
                <span>Hesaplama Standartları ve Kullanılan Modeller</span>
              </span>
              <span className="text-[10px] font-mono text-slate-500">
                {adjustmentResult.processingStandards.software || 'RTKLIB-EX 2.5.1 (WebAssembly)'}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[11px]">
              <div>
                <span className="text-slate-500 block text-[10px]">Yörünge Kaynağı:</span>
                <strong className="text-slate-900 font-mono">{adjustmentResult.processingStandards.orbitSource}</strong>
              </div>
              <div>
                <span className="text-slate-500 block text-[10px]">Frekans / Atmosfer:</span>
                <strong className="text-slate-900">{adjustmentResult.processingStandards.tropoModel}</strong>
              </div>
              <div>
                <span className="text-slate-500 block text-[10px]">Katı Yer Gelgiti:</span>
                <strong className="text-slate-900">
                  {adjustmentResult.processingStandards.solidEarthTide ? 'Aktif' : 'Kapalı'}
                </strong>
              </div>
              <div>
                <span className="text-slate-500 block text-[10px]">Yükseklik Maskesi &amp; Epok:</span>
                <strong className="text-slate-900 font-mono">
                  {adjustmentResult.processingStandards.elevationMaskDeg}° &bull;{' '}
                  {adjustmentResult.observationEpoch
                    ? adjustmentResult.observationEpoch.toFixed(3)
                    : '—'}
                </strong>
              </div>
            </div>
          </div>
        )}

        {/* SVG Network Topology & Reference Baseline Map */}
        {Object.keys(adjustmentResult.stations).length >= 2 && (() => {
          const stList = Object.values(adjustmentResult.stations);
          const lons = stList.map((s) => s.adjustedLon ?? s.lon);
          const lats = stList.map((s) => s.adjustedLat ?? s.lat);
          const minLon = Math.min(...lons);
          const maxLon = Math.max(...lons);
          const minLat = Math.min(...lats);
          const maxLat = Math.max(...lats);
          const spanLon = Math.max(1e-5, maxLon - minLon);
          const spanLat = Math.max(1e-5, maxLat - minLat);
          const W = 680;
          const H = 260;
          const PAD_X = 70;
          const PAD_Y = 38;
          const project = (s: Station) => {
            const lon = s.adjustedLon ?? s.lon;
            const lat = s.adjustedLat ?? s.lat;
            const x = PAD_X + ((lon - minLon) / spanLon) * (W - 2 * PAD_X);
            const y = H - PAD_Y - ((lat - minLat) / spanLat) * (H - 2 * PAD_Y);
            return { x, y };
          };
          const posMap = new Map<string, { x: number; y: number }>();
          stList.forEach((s) => posMap.set(s.id, project(s)));
          const showDistLabels = adjustmentResult.baselines.length <= 12;

          return (
            <div className="print-avoid-break border border-slate-200 rounded-xl p-4 space-y-2.5 bg-white">
              <div className="flex items-center justify-between flex-wrap gap-2 border-b border-slate-100 pb-2">
                <span className="font-bold text-slate-900 uppercase tracking-wider text-[11px] flex items-center gap-1.5">
                  <Share2 className="w-4 h-4 text-emerald-700" />
                  <span>GNSS Ağ Topolojisi ve Referans Baz Bağlantı Şeması</span>
                </span>
                <div className="flex items-center gap-3 text-[10px] font-medium text-slate-600">
                  <span className="flex items-center gap-1"><span className="text-emerald-700 font-bold">▲</span> Sabit / CORS</span>
                  <span className="flex items-center gap-1"><span className="text-sky-700 font-bold">●</span> Ara Nokta (Rover)</span>
                  <span className="flex items-center gap-1"><span className="inline-block w-3 h-0.5 bg-emerald-600" /> FIX</span>
                  <span className="flex items-center gap-1"><span className="inline-block w-3 h-0.5 border-t border-dashed border-amber-600" /> FLOAT</span>
                </div>
              </div>

              <div className="w-full overflow-x-auto bg-slate-50/50 rounded-lg border border-slate-100">
                <svg viewBox={`0 0 ${W} ${H}`} className="w-full max-h-[260px] mx-auto block">
                  {/* Grid border */}
                  <rect x="12" y="10" width={W - 24} height={H - 20} fill="none" stroke="#e2e8f0" strokeWidth="1" rx="6" />

                  {/* Baselines */}
                  {adjustmentResult.baselines.map((b) => {
                    const p1 = posMap.get(b.fromId);
                    const p2 = posMap.get(b.toId);
                    if (!p1 || !p2) return null;
                    const isWeak = b.solutionType !== 'FIX';
                    const mx = (p1.x + p2.x) / 2;
                    const my = (p1.y + p2.y) / 2;
                    return (
                      <g key={b.id}>
                        <line
                          x1={p1.x}
                          y1={p1.y}
                          x2={p2.x}
                          y2={p2.y}
                          stroke={isWeak ? '#d97706' : '#059669'}
                          strokeWidth={isWeak ? 1.5 : 1.8}
                          strokeDasharray={isWeak ? '5 3' : undefined}
                          opacity={0.85}
                        />
                        {showDistLabels && (
                          <text
                            x={mx}
                            y={my - 3}
                            textAnchor="middle"
                            fontSize="8.5"
                            fontFamily="monospace"
                            fill="#334155"
                            paintOrder="stroke"
                            stroke="#ffffff"
                            strokeWidth="3.5"
                            strokeLinejoin="round"
                          >
                            {(b.length / 1000).toFixed(1)} km
                          </text>
                        )}
                      </g>
                    );
                  })}

                  {/* Station Nodes */}
                  {stList.map((s) => {
                    const p = posMap.get(s.id);
                    if (!p) return null;
                    const isCors = s.type === 'CORS' || (s.isFixed.x && s.isFixed.y && s.isFixed.z);
                    return (
                      <g key={s.id}>
                        {isCors ? (
                          <polygon
                            points={`${p.x},${p.y - 7} ${p.x - 6},${p.y + 5} ${p.x + 6},${p.y + 5}`}
                            fill="#047857"
                            stroke="#ffffff"
                            strokeWidth="1.5"
                          />
                        ) : (
                          <circle
                            cx={p.x}
                            cy={p.y}
                            r={5}
                            fill="#0369a1"
                            stroke="#ffffff"
                            strokeWidth="1.5"
                          />
                        )}
                        <text
                          x={p.x}
                          y={p.y + 17}
                          textAnchor="middle"
                          fontSize="10"
                          fontWeight="bold"
                          fontFamily="monospace"
                          fill="#0f172a"
                          paintOrder="stroke"
                          stroke="#ffffff"
                          strokeWidth="3.5"
                          strokeLinejoin="round"
                        >
                          {s.name}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              </div>
            </div>
          );
        })()}

        {/* Table 1: Adjusted Coordinates & 3D Error Ellipses */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
              1. Dengelenmiş {config.crsSystem} (DOM {config.dom}°) Koordinatları, %95 PU ve Hata Elipsleri
            </h3>
            <span className="text-[10px] text-slate-500 font-mono">
              Tolerans Sınırı: a &le; {((Number.isFinite(config.horizontalTolerance) && config.horizontalTolerance > 0 ? config.horizontalTolerance : 0.03) * 1000).toFixed(1)} mm · σ_H &le; {((Number.isFinite(config.verticalTolerance) && config.verticalTolerance > 0 ? config.verticalTolerance : 0.05) * 1000).toFixed(1)} mm
            </span>
          </div>

          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-left text-[11px] border-collapse font-mono">
              <thead>
                <tr className="bg-slate-100 text-slate-800 font-sans font-bold border-b border-slate-200 whitespace-nowrap print:whitespace-normal">
                  <th className="p-2">Nokta ID</th>
                  <th className="p-2 text-right">TM Sağa Y (m)</th>
                  <th className="p-2 text-right">TM Yukarı X (m)</th>
                  <th className="p-2 text-right bg-emerald-50/70 text-emerald-950">h_zemin (m)</th>
                  <th className="p-2 text-right">h_ARP (m)</th>
                  <th className="p-2 text-right text-indigo-900">h_APC (m)</th>
                  <th className="p-2 text-right">σ_E (mm)</th>
                  <th className="p-2 text-right">σ_N (mm)</th>
                  <th className="p-2 text-right bg-sky-50/70 text-sky-950">PU Yatay %95</th>
                  <th className="p-2 text-right bg-sky-50/70 text-sky-950">PU Düşey %95</th>
                  <th className="p-2 text-right">a (mm)</th>
                  <th className="p-2 text-right">b (mm)</th>
                  <th className="p-2 text-right">c (mm)</th>
                  <th className="p-2 text-right">Azimut (Gon)</th>
                  <th className="p-2 text-center font-sans">Durum</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 tabular-nums">
                {Object.values(adjustmentResult.stations).map((st) => {
                  const hasFixedDatum = adjustmentResult.fixedStationIds.length > 0;
                  const isFixed = hasFixedDatum && st.isFixed.x && st.isFixed.y && st.isFixed.z;
                  const a = st.semiMajor ?? 0;
                  const b = st.semiMinor ?? 0;
                  const c = st.semiAxisC ?? 0;
                  const horzLimitMm = (Number.isFinite(config.horizontalTolerance) && config.horizontalTolerance > 0 ? config.horizontalTolerance : 0.03) * 1000;
                  const vertLimitMm = (Number.isFinite(config.verticalTolerance) && config.verticalTolerance > 0 ? config.verticalTolerance : 0.05) * 1000;
                  const horzOk = a <= horzLimitMm;
                  const vertOk = (st.sigmaH ?? 0) <= vertLimitMm;
                  const isAccepted = isFixed || (horzOk && vertOk);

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
                    <tr key={st.id} className="hover:bg-slate-50">
                      <td className="p-2 font-sans font-bold text-slate-900">{st.name}</td>
                      <td className="p-2 text-right font-bold text-sky-900">
                        {(st.adjustedProjY ?? st.projY).toFixed(4)}
                      </td>
                      <td className="p-2 text-right font-bold text-sky-900">
                        {(st.adjustedProjX ?? st.projX).toFixed(4)}
                      </td>
                      <td className="p-2 text-right font-bold text-emerald-950 bg-emerald-50/40">{groundH.toFixed(4)}</td>
                      <td className="p-2 text-right text-slate-700">{arpH.toFixed(4)}</td>
                      <td className="p-2 text-right text-indigo-800">{apcH.toFixed(4)}</td>
                      <td className="p-2 text-right text-slate-600">{(st.sigmaEast ?? st.sigmaX ?? 0).toFixed(1)}</td>
                      <td className="p-2 text-right text-slate-600">{(st.sigmaNorth ?? st.sigmaY ?? 0).toFixed(1)}</td>
                      <td className="p-2 text-right font-bold text-sky-900 bg-sky-50/30">{(st.puHorizontal95Mm ?? 0).toFixed(1)}</td>
                      <td className="p-2 text-right font-bold text-sky-900 bg-sky-50/30">{(st.puVertical95Mm ?? 0).toFixed(1)}</td>
                      <td className="p-2 text-right font-bold text-slate-900">
                        {isFixed ? '0.0 (Sabit)' : a.toFixed(1)}
                      </td>
                      <td className="p-2 text-right text-slate-700">
                        {isFixed ? '0.0 (Sabit)' : b.toFixed(1)}
                      </td>
                      <td className="p-2 text-right text-indigo-700">
                        {isFixed ? '0.0' : c.toFixed(1)}
                      </td>
                      <td className="p-2 text-right text-slate-700">
                        {isFixed ? '-' : (st.ellipseAzimuth ?? 0).toFixed(2)}
                      </td>
                      <td className="p-2 text-center font-sans">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                            isFixed
                              ? 'bg-rose-100 text-rose-800'
                              : isAccepted
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {isFixed
                            ? 'CORS SABİT'
                            : isAccepted
                            ? 'UYGUN'
                            : !horzOk && !vertOk
                            ? 'YATAY+DÜŞEY AŞILDI'
                            : !horzOk
                            ? 'YATAY AŞILDI'
                            : 'DÜŞEY AŞILDI'}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Table 1b: TUREF / ITRF96 (ECEF, Coğrafi & TM) Koordinat Özeti */}
        <div className="print-avoid-break space-y-2">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
              1b. TUREF / ITRF96 (GRS80) Dengelenmiş Koordinatlar — ECEF, Coğrafi ve TM
            </h3>
            <span className="text-[10px] text-slate-500 font-mono">
              {config.crsSystem} (DOM {config.dom}°) · Elipsoidal Yükseklik (h)
            </span>
          </div>
          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-left text-[11px] border-collapse font-mono">
              <thead>
                <tr className="bg-slate-100 text-slate-800 font-sans font-bold border-b border-slate-200 whitespace-nowrap print:whitespace-normal">
                  <th className="p-2">Nokta ID</th>
                  <th className="p-2 text-center">Rol</th>
                  <th className="p-2 text-right">TUREF ECEF X (m)</th>
                  <th className="p-2 text-right">TUREF ECEF Y (m)</th>
                  <th className="p-2 text-right">TUREF ECEF Z (m)</th>
                  <th className="p-2 text-right">Enlem φ (°)</th>
                  <th className="p-2 text-right">Boylam λ (°)</th>
                  <th className="p-2 text-right bg-emerald-50/70 text-emerald-950">h_zemin (m)</th>
                  <th className="p-2 text-right">TM Sağa Y (m)</th>
                  <th className="p-2 text-right">TM Yukarı X (m)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 tabular-nums">
                {Object.values(adjustmentResult.stations).map((st) => {
                  const hasFixedDatum = adjustmentResult.fixedStationIds.length > 0;
                  const isFixed = hasFixedDatum && st.isFixed.x && st.isFixed.y && st.isFixed.z;
                  const ax = st.adjustedX ?? st.x;
                  const ay = st.adjustedY ?? st.y;
                  const az = st.adjustedZ ?? st.z;
                  const hasEcef = Number.isFinite(ax) && Number.isFinite(ay) && Number.isFinite(az) && Math.hypot(ax, ay, az) > 1e6;
                  const geo = hasEcef ? ecefToGeodetic(ax, ay, az) : null;
                  const lat = st.adjustedLat ?? geo?.lat ?? st.lat ?? 0;
                  const lon = st.adjustedLon ?? geo?.lon ?? st.lon ?? 0;
                  const groundH = st.groundH ?? st.adjustedH ?? st.h ?? geo?.h ?? 0;

                  return (
                    <tr key={`turef-${st.id}`} className="hover:bg-slate-50">
                      <td className="p-2 font-sans font-bold text-slate-900">{st.name}</td>
                      <td className="p-2 text-center font-sans text-[10px] font-semibold text-slate-700">
                        {isFixed ? 'CORS SABİT' : st.type === 'CORS' ? 'CORS' : 'ROVER'}
                      </td>
                      <td className="p-2 text-right text-slate-800">{ax.toFixed(4)}</td>
                      <td className="p-2 text-right text-slate-800">{ay.toFixed(4)}</td>
                      <td className="p-2 text-right text-slate-800">{az.toFixed(4)}</td>
                      <td className="p-2 text-right text-slate-700">{lat.toFixed(8)}</td>
                      <td className="p-2 text-right text-slate-700">{lon.toFixed(8)}</td>
                      <td className="p-2 text-right font-bold text-emerald-950 bg-emerald-50/40">{groundH.toFixed(4)}</td>
                      <td className="p-2 text-right font-bold text-sky-900">{(st.adjustedProjY ?? st.projY).toFixed(4)}</td>
                      <td className="p-2 text-right font-bold text-sky-900">{(st.adjustedProjX ?? st.projX).toFixed(4)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="text-[10px] text-slate-500 font-sans">
            Not: Yükseklik değerleri (<strong>h_zemin</strong>, <strong>h_ARP</strong>, <strong>h_APC</strong>) GRS80 elipsoidal yüksekliktir; jeoit modeli (TG-20 vb.) uygulanmamıştır.
          </p>
        </div>

        {/* Table 2: Baselines & Residuals */}
        <div className="space-y-2">
          <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
            2. Çift Fark Baz Vektörleri (ECEF ΔX, ΔY, ΔZ) ve Kalıntılar (Yerel ENU: vN, vE, vHt)
          </h3>
          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-left text-[11px] border-collapse font-mono">
              <thead>
                <tr className="bg-slate-100 text-slate-800 font-sans font-bold border-b border-slate-200 whitespace-nowrap print:whitespace-normal">
                  <th className="p-2">Baz ID</th>
                  <th className="p-2">Güzergah</th>
                  <th className="p-2 text-right">Uzunluk (m)</th>
                  <th className="p-2 text-center">Çözüm</th>
                  <th className="p-2 text-left">Gelgit</th>
                  <th className="p-2 text-right">&Delta;X (m)</th>
                  <th className="p-2 text-right">&Delta;Y (m)</th>
                  <th className="p-2 text-right">&Delta;Z (m)</th>
                  <th className="p-2 text-right">vN (mm)</th>
                  <th className="p-2 text-right">vE (mm)</th>
                  <th className="p-2 text-right">vHt (mm)</th>
                  <th className="p-2 text-right">v_Mekan (mm)</th>
                  <th className="p-2 text-right">r_Yatay / r_Düşey</th>
                  <th className="p-2 text-right">w_Yatay / w_Düşey</th>
                  <th className="p-2 text-right">w_Maks</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 tabular-nums">
                {adjustmentResult.baselines.map((b) => {
                  const rPlane = b.redundancyPlane ?? ((b.redundancyNumber ?? 0) * 2) / 3;
                  const rHeight = b.redundancyHeight ?? (b.redundancyNumber ?? 0) / 3;
                  return (
                    <tr key={b.id} className={b.isOutlier ? 'bg-rose-50' : 'hover:bg-slate-50'}>
                      <td className="p-2 font-sans font-bold text-slate-900">{b.id}</td>
                      <td className="p-2 font-sans text-slate-700 whitespace-nowrap">{b.fromId} &rarr; {b.toId}</td>
                      <td className="p-2 text-right">{b.length.toFixed(3)}</td>
                      <td className="p-2 text-center font-bold">{b.solutionType}</td>
                      <td className="p-2 text-left font-sans text-[10px] whitespace-nowrap">
                        {b.tideCorrectionApplied ? 'Aktif' : '—'}
                      </td>
                      <td className="p-2 text-right">{b.dX.toFixed(4)}</td>
                      <td className="p-2 text-right">{b.dY.toFixed(4)}</td>
                      <td className="p-2 text-right">{b.dZ.toFixed(4)}</td>
                      <td className="p-2 text-right text-slate-700">{(b.vN ?? 0).toFixed(1)}</td>
                      <td className="p-2 text-right text-slate-700">{(b.vE ?? 0).toFixed(1)}</td>
                      <td className="p-2 text-right text-slate-700">{(b.vHt ?? 0).toFixed(1)}</td>
                      <td className="p-2 text-right font-bold text-slate-900">{(b.spatialV ?? 0).toFixed(1)}</td>
                      <td className="p-2 text-right text-slate-700">
                        {rPlane.toFixed(2)} / {rHeight.toFixed(2)}
                      </td>
                      <td className="p-2 text-right text-slate-700">
                        {(b.wPlane ?? 0).toFixed(2)} / {(b.wHeight ?? 0).toFixed(2)}
                      </td>
                      <td className="p-2 text-right font-bold">
                        <span className={b.isOutlier ? 'text-rose-700 font-black' : 'text-slate-800'}>
                          {(b.wTest ?? 0).toFixed(2)} {b.isOutlier ? '✖' : ''}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Table 2b: Excluded Outlier Baselines */}
        {adjustmentResult.excludedBaselines && adjustmentResult.excludedBaselines.length > 0 && (
          <div className="print-avoid-break space-y-2">
            <h3 className="text-xs font-bold text-amber-900 uppercase tracking-wide flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
              <span>Ağ Dengelemesinden Otomatik Dışlanan Kaba Hatalı Bazlar ({adjustmentResult.excludedBaselines.length} Adet)</span>
            </h3>
            <div className="overflow-x-auto border border-amber-200 rounded-xl bg-amber-50/20">
              <table className="w-full text-left text-[11px] border-collapse font-mono">
                <thead>
                  <tr className="bg-amber-100/60 text-amber-950 font-sans font-bold border-b border-amber-200">
                    <th className="p-2">Dışlanan Baz ID</th>
                    <th className="p-2">Güzergah</th>
                    <th className="p-2 text-right">Uzunluk (m)</th>
                    <th className="p-2">Dışlanma Gerekçesi (Baarda &amp; Döngü Kapanma)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-amber-100">
                  {adjustmentResult.excludedBaselines.map((ex) => (
                    <tr key={ex.baselineId} className="hover:bg-amber-50/50">
                      <td className="p-2 font-sans font-bold text-rose-700">{ex.baselineId}</td>
                      <td className="p-2 font-sans text-slate-800">{ex.fromId} &rarr; {ex.toId}</td>
                      <td className="p-2 text-right">{(ex.length ?? 0).toFixed(3)}</td>
                      <td className="p-2 wrap-cell font-sans text-rose-800 text-[11px] font-semibold">{ex.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Table 3: Loop Closures */}
        {loopClosures.length > 0 && (
          <div className="space-y-2">
            <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
              3. Kapalı Üçgen Döngü Kapanışları (Loop Closures) &amp; Tolerans Analizi
            </h3>
            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-left text-[11px] border-collapse font-mono">
                <thead>
                  <tr className="bg-slate-100 text-slate-800 font-sans font-bold border-b border-slate-200">
                    <th className="p-2">Döngü ID</th>
                    <th className="p-2">Güzergah</th>
                    <th className="p-2 text-right">Çevre S (km)</th>
                    <th className="p-2 text-right">Kapanış w (mm)</th>
                    <th className="p-2 text-right">Tolerans (mm)</th>
                    <th className="p-2 text-right">Bağıl Doğruluk</th>
                    <th className="p-2 text-center font-sans">Karar</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {loopClosures.map((l) => (
                    <tr key={l.id} className="hover:bg-slate-50">
                      <td className="p-2 font-sans font-bold">{l.id}</td>
                      <td className="p-2 font-sans">{l.stationIds.join(' - ')}</td>
                      <td className="p-2 text-right">{l.totalLengthKm.toFixed(2)}</td>
                      <td className="p-2 text-right font-bold text-slate-900">{l.totalMisclosure.toFixed(1)}</td>
                      <td className="p-2 text-right text-slate-600">{l.toleranceMm.toFixed(1)}</td>
                      <td className="p-2 text-right font-bold text-sky-800">{l.relativePrecision}</td>
                      <td className="p-2 text-center font-sans font-bold">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                            l.isAccepted ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
                          }`}
                        >
                          {l.isAccepted ? 'UYGUN' : 'TOLERANS AŞILDI'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Signature Box */}
        <div className="print-avoid-break pt-6 border-t-2 border-slate-900">
          <div className="flex justify-center pt-2 text-center text-xs font-sans">
            <div>
              <div className="font-bold text-slate-900 text-sm">Hesaplayan Mühendis</div>
              <div className="text-slate-600 mt-0.5">{config.surveyor}</div>
              <div className="text-[11px] text-slate-400">Sicil / Belge No: _________</div>
              <div className="h-16 border-b border-dashed border-slate-400 w-52 mx-auto mt-2"></div>
              <div className="text-[10px] text-slate-400 mt-1 font-semibold uppercase">İmza &bull; Kaşe</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
