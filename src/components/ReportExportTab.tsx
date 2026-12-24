/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * 5. Faz: 3D Dengeleme Hesap Raporu, CAD & CBS Dışa Aktarım (DXF, KML, GeoJSON, Excel)
 * GNSS Ağ Dengelemesi ve Doğruluk Raporu
 */

import React, { useState } from 'react';
import { JobConfig, AdjustmentResult, LoopClosure, Station, IgsSp3File } from '../types/gnss';
import { ProjectNavFileRef } from '../utils/projectStorage';
import { exportAdjustmentToExcel, calculateAntennaPhaseCenterHeight } from '../utils/geodesy';
import {
  exportNetworkToDxf,
  exportNetworkToKml,
  exportNetworkToGeoJson,
  exportNetworkToNetcadNcn,
  exportNetworkToCsv,
  exportNetworkToNetcadBaz,
} from '../utils/cadCbsExport';
import {
  FileText,
  Download,
  Printer,
  CheckCircle2,
  AlertTriangle,
  Award,
  FileSpreadsheet,
  Layers,
  Globe,
  FileCode,
  Share2,
  Sliders,
  Archive,
  Loader2,
} from 'lucide-react';
import { exportSecureProjectZipArchive, triggerBlobDownload } from '../utils/projectArchiveManager';

interface Props {
  config: JobConfig;
  adjustmentResult: AdjustmentResult | null;
  loopClosures: LoopClosure[];
  stations: Record<string, Station>;
  navFiles?: ProjectNavFileRef[];
  loadedSp3File?: IgsSp3File | null;
  uploadedAtxFiles?: string[];
}

export const ReportExportTab: React.FC<Props> = ({
  config,
  adjustmentResult,
  loopClosures,
  stations,
  navFiles = [],
  loadedSp3File = null,
  uploadedAtxFiles = [],
}) => {
  const [dxfScale, setDxfScale] = useState<number>(1000);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [isExportingZip, setIsExportingZip] = useState(false);
  const [zipProgressText, setZipProgressText] = useState<string>('');

  const showNotification = (msg: string) => {
    setExportNotice(msg);
    setTimeout(() => setExportNotice(null), 3000);
  };

  const handleExportExcel = () => {
    if (!adjustmentResult) return;
    exportAdjustmentToExcel(config, adjustmentResult, loopClosures);
    showNotification('Dengeleme Hesap Karnesi Excel (.xlsx) olarak indirildi.');
  };

  const handleExportDxf = () => {
    exportNetworkToDxf(config, stations, adjustmentResult?.baselines || [], adjustmentResult, dxfScale);
    showNotification(`AutoCAD / Netcad DXF dosyası başarıyla indirildi (Elips Büyütmesi: ${dxfScale}x).`);
  };

  const handleExportNetcadNcn = () => {
    exportNetworkToNetcadNcn(config, stations, adjustmentResult);
    showNotification('Netcad Nokta Dosyası (.ncn) başarıyla indirildi.');
  };

  const handleExportCsv = () => {
    exportNetworkToCsv(config, stations, adjustmentResult);
    showNotification('Dengelenmiş Nokta Koordinatları CSV formatında indirildi.');
  };

  const handleExportNetcadBaz = () => {
    exportNetworkToNetcadBaz(config, adjustmentResult?.baselines || [], adjustmentResult);
    showNotification('Netcad / Jeodezik Baz Vektörleri (.baz) başarıyla indirildi.');
  };

  const handleExportKml = () => {
    exportNetworkToKml(config, stations, adjustmentResult?.baselines || [], adjustmentResult);
    showNotification('Google Earth 3D KML dosyası başarıyla indirildi.');
  };

  const handleExportGeoJson = () => {
    exportNetworkToGeoJson(config, stations, adjustmentResult?.baselines || [], adjustmentResult);
    showNotification('QGIS / WebGIS GeoJSON dosyası başarıyla indirildi.');
  };

  const handleExportZipArchive = async () => {
    setIsExportingZip(true);
    setZipProgressText('Arşiv paketleme başlatılıyor...');

    try {
      const currentProject = {
        id: 'project-' + Date.now(),
        name: config.projectName || 'GNSS_Nirengi_Projesi',
        updatedAt: new Date().toLocaleDateString('tr-TR') + ' ' + new Date().toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' }),
        calculatedAt: adjustmentResult?.adjustedAt || new Date().toLocaleString('tr-TR'),
        stationCount: Object.keys(stations).length,
        baselineCount: (adjustmentResult?.baselines || []).length,
        pointCount: Object.keys(stations).length,
        sigma0: adjustmentResult?.sigma0Aposteriori,
        isAccepted: adjustmentResult?.chiSquareTest?.passed,
        data: {
          config,
          stations,
          baselines: adjustmentResult?.baselines || [],
          loopClosures,
          adjustmentResult,
          navFiles,
          loadedSp3File,
          uploadedAtxFiles,
        },
      };

      const blob = await exportSecureProjectZipArchive(currentProject, (prog) => {
        setZipProgressText(`%${prog.percent}`);
      });

      const safeName = (config.projectName || 'GNSS_Projesi').replace(/[^a-zA-Z0-9_\u00C0-\u017F-]/g, '_');
      triggerBlobDownload(blob, `${safeName}_GNSS_Arsivi.zip`);
      showNotification('Tam Proje Arşivi (.zip: Rover/Base RINEX + SP3 + ATX + Rapor) HMAC korumalı olarak indirildi.');
    } catch (err: any) {
      console.error('ZIP export error:', err);
      showNotification(`Arşiv oluşturma hatası: ${err?.message || err}`);
    } finally {
      setIsExportingZip(false);
      setZipProgressText('');
    }
  };

  const handleExportTxt = () => {
    if (!adjustmentResult) return;
    const isPlaneHeight =
      adjustmentResult.adjustmentModel === 'PLANE_PLUS_HEIGHT' &&
      !!adjustmentResult.planeStats &&
      !!adjustmentResult.heightStats;
    const totalUnk = adjustmentResult.totalUnknowns;
    const datumDefect = adjustmentResult.datumDefect ?? 3;
    const indepUnk = adjustmentResult.independentUnknowns ?? Math.max(0, totalUnk - datumDefect);

    let reportTxt = `================================================================================\n`;
    reportTxt += `       TUREF / ITRF96 GNSS AĞ DENGELEME VE HESAP RAPORU\n`;
    reportTxt += `  (Plane + Height · 2D Yatay + 1D Düşey İç Kısıtlı Serbest Ağ Standardı)\n`;
    reportTxt += `================================================================================\n\n`;

    reportTxt += `PROJE BİLGİLERİ:\n`;
    reportTxt += `Proje Adı           : ${config.projectName}\n`;
    reportTxt += `Mühendis / Firma    : ${config.surveyor}\n`;
    reportTxt += `Koordinat Sistemi   : ${config.crsSystem} (DOM: ${config.dom} Derece)\n`;
    reportTxt += `Zaman Dilimi        : GMT+00:00 (UTC / GPS)\n`;
    reportTxt += `Referans Elipsoidi  : ${config.ellipsoid} (a=6378137.0 m, 1/f=298.257222101)\n`;
    reportTxt += `Dengeleme Modu      : ${
      isPlaneHeight
        ? 'Plane + Height (2D Yatay + 1D Düşey), Tüm İstasyonlarda Eşit İz Minimizasyonu'
        : 'İç Kısıtlı Serbest Ağ Dengelemesi (N+)'
    }\n`;
    reportTxt += `Hesaplama Tarihi    : ${new Date().toLocaleString('tr-TR', { timeZone: 'UTC' })} (GMT+00:00)\n\n`;

    if (adjustmentResult.processingStandards) {
      const ps = adjustmentResult.processingStandards;
      reportTxt += `HESAPLAMA STANDARTLARI VE MODELLER:\n`;
      reportTxt += `Yazılım / Motor     : ${ps.software || 'RTKLIB-EX 2.5.1 (WebAssembly)'}\n`;
      reportTxt += `Yörünge Kaynağı     : ${ps.orbitSource}\n`;
      reportTxt += `Frekans / Atmosfer  : ${ps.tropoModel}\n`;
      reportTxt += `Katı Yer Gelgiti    : ${ps.solidEarthTide ? 'Aktif' : 'Kapalı'}\n`;
      reportTxt += `Anten Kalibrasyonu  : ${ps.antexSource}\n`;
      reportTxt += `Yükseklik Maskesi   : ${ps.elevationMaskDeg} Derece | Min. Oturum: ${ps.minSessionMin} dk\n`;
      reportTxt += `Açı Birimi          : Gon (Grad)\n`;
      reportTxt += `Kalite Toleransları : Yatay a ≤ ${((config.horizontalTolerance ?? 0.03) * 1000).toFixed(1)} mm | Düşey σ_H ≤ ${((config.verticalTolerance ?? 0.05) * 1000).toFixed(1)} mm\n`;
      reportTxt += `Kaba Hata Kontrolü  : ${(config.autoExcludeOutliers ?? true) ? `Otomatik Dışlama Açık (|w| > ${(config.wCrit ?? 3.29).toFixed(2)}, maks. ${config.maxOutlierIterations ?? 5} iterasyon)` : `Otomatik Dışlama Kapalı (|w| ≤ ${(config.wCrit ?? 3.29).toFixed(2)})`}\n`;
      reportTxt += `Gözlem Epoku        : ${adjustmentResult.observationEpoch ? adjustmentResult.observationEpoch.toFixed(4) : '—'}\n\n`;
    }

    reportTxt += `DENGELEME İSTATİSTİKLERİ:\n`;
    reportTxt += `Toplam Ölçü Sayısı (3*m)        : ${adjustmentResult.totalObservations}\n`;
    reportTxt += `Toplam Bilinmeyen (3*n)         : ${totalUnk}\n`;
    reportTxt += `Datum Defekti (Yatay+Düşey)     : ${datumDefect} (2 Yatay + 1 Düşey)\n`;
    reportTxt += `Bağımsız Parametre              : ${indepUnk}\n`;
    reportTxt += `Serbestlik Derecesi (DOF)       : ${adjustmentResult.dof}${
      isPlaneHeight
        ? ` (Yatay: ${adjustmentResult.planeStats!.dof}, Düşey: ${adjustmentResult.heightStats!.dof})`
        : ''
    }\n`;
    if (isPlaneHeight) {
      const p = adjustmentResult.planeStats!;
      const h = adjustmentResult.heightStats!;
      reportTxt += `Plane UWE (2D Yatay)            : ${p.uwe.toFixed(4)} (%95 Sınır: ${p.uweLowerBound.toFixed(4)} - ${p.uweUpperBound.toFixed(4)})\n`;
      reportTxt += `Height UWE (1D Düşey)           : ${h.uwe.toFixed(4)} (%95 Sınır: ${h.uweLowerBound.toFixed(4)} - ${h.uweUpperBound.toFixed(4)})\n`;
    }
    reportTxt += `Genel Birim Ölçü Hatası (sigma0): ${adjustmentResult.sigma0Aposteriori.toFixed(4)}\n`;
    reportTxt += `Kalıntı Kareler Toplamı [vPv]   : ${adjustmentResult.vPv.toFixed(6)}${
      isPlaneHeight
        ? ` (Yatay: ${adjustmentResult.planeStats!.vPv.toFixed(4)}, Düşey: ${adjustmentResult.heightStats!.vPv.toFixed(4)})`
        : ''
    }\n`;
    if (adjustmentResult.matrixDiagnostics) {
      reportTxt += `Tasarım Matrisi A Boyutu        : ${adjustmentResult.matrixDiagnostics.numRowsA} x ${adjustmentResult.matrixDiagnostics.numColsA} (${adjustmentResult.matrixDiagnostics.sparsityPercent.toFixed(1)}% Seyreklik)\n`;
      if (adjustmentResult.matrixDiagnostics.planeMatrix && adjustmentResult.matrixDiagnostics.heightMatrix) {
        reportTxt += `Plane / Height Matris Boyutları : A_plane ${adjustmentResult.matrixDiagnostics.planeMatrix.rowsA}x${adjustmentResult.matrixDiagnostics.planeMatrix.colsA}, A_height ${adjustmentResult.matrixDiagnostics.heightMatrix.rowsA}x${adjustmentResult.matrixDiagnostics.heightMatrix.colsA}\n`;
      }
      reportTxt += `Normal Matris Kondisyon Sayısı  : ${adjustmentResult.matrixDiagnostics.conditionNumberN.toFixed(2)}\n`;
      reportTxt += `Ortalama Serbestlik Katkısı (r̄) : ${adjustmentResult.matrixDiagnostics.averageRedundancy.toFixed(3)}\n`;
    }
    reportTxt += `Ki-Kare Testi (95% Güven)       : ${adjustmentResult.chiSquareTest.passed ? 'GEÇTİ (Model Uyumlu)' : 'ARALIK DIŞI (UWE İnceleyiniz)'}\n`;
    reportTxt += `Baarda w-testi Kaba Hatalar     : ${adjustmentResult.outliers.length > 0 ? adjustmentResult.outliers.join(', ') : 'Kaba Hata Tespit Edilmedi'}\n\n`;

    reportTxt += `--------------------------------------------------------------------------------\n`;
    reportTxt += `DENGELENMİŞ KOORDİNATLAR VE %95 KONUMSAL BELİRSİZLİK (PU):\n`;
    reportTxt += `Nokta       X(m)         Y(m)         Z(m)       TM-Y(m)      TM-X(m)     H_zemin(m)  H_ARP(m)    H_APC(m)  sE(mm)  sN(mm)  sU(mm)  PU_Y95  PU_D95   a(mm)   b(mm) Az(G)\n`;
    reportTxt += `--------------------------------------------------------------------------------\n`;

    Object.values(adjustmentResult.stations).forEach((st) => {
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

      const name = st.name.padEnd(10);
      const x = (st.adjustedX ?? st.x).toFixed(4).padStart(12);
      const y = (st.adjustedY ?? st.y).toFixed(4).padStart(12);
      const z = (st.adjustedZ ?? st.z).toFixed(4).padStart(12);
      const py = (st.adjustedProjY ?? st.projY).toFixed(3).padStart(12);
      const px = (st.adjustedProjX ?? st.projX).toFixed(3).padStart(12);
      const hz = groundH.toFixed(4).padStart(11);
      const ha = arpH.toFixed(4).padStart(11);
      const hp = apcH.toFixed(4).padStart(11);
      const sx = (st.sigmaEast ?? st.sigmaX ?? 0).toFixed(1).padStart(7);
      const sy = (st.sigmaNorth ?? st.sigmaY ?? 0).toFixed(1).padStart(7);
      const sz = (st.sigmaUp ?? st.sigmaZ ?? 0).toFixed(1).padStart(7);
      const puH = (st.puHorizontal95Mm ?? 0).toFixed(1).padStart(7);
      const puV = (st.puVertical95Mm ?? 0).toFixed(1).padStart(7);
      const a = (st.semiMajor ?? 0).toFixed(1).padStart(7);
      const b = (st.semiMinor ?? 0).toFixed(1).padStart(7);
      const az = (st.ellipseAzimuth ?? 0).toFixed(1).padStart(6);

      reportTxt += `${name} ${x} ${y} ${z} ${py} ${px} ${hz} ${ha} ${hp} ${sx} ${sy} ${sz} ${puH} ${puV} ${a} ${b} ${az}\n`;
    });

    reportTxt += `\n--------------------------------------------------------------------------------\n`;
    reportTxt += `BAZ VEKTÖRLERİ VE DÜZELTME KALINTILARI:\n`;
    reportTxt += `BazID       Başlangıç->Bitiş     Uzunluk(m)    dX(m)       dY(m)       dZ(m)    Çözüm   vN(mm)   vE(mm)  vHt(mm)  vMek(mm)  wPln   wHgt  wMaks\n`;
    reportTxt += `--------------------------------------------------------------------------------\n`;

    adjustmentResult.baselines.forEach((b) => {
      const id = b.id.padEnd(10);
      const route = `${b.fromId}->${b.toId}`.padEnd(20);
      const len = b.length.toFixed(2).padStart(12);
      const dx = b.dX.toFixed(3).padStart(11);
      const dy = b.dY.toFixed(3).padStart(11);
      const dz = b.dZ.toFixed(3).padStart(11);
      const st = b.solutionType.padStart(7);
      const vn = (b.vN ?? 0).toFixed(1).padStart(8);
      const ve = (b.vE ?? 0).toFixed(1).padStart(8);
      const vht = (b.vHt ?? 0).toFixed(1).padStart(8);
      const vm = (b.spatialV ?? 0).toFixed(1).padStart(9);
      const wp = (b.wPlane ?? 0).toFixed(2).padStart(6);
      const wh = (b.wHeight ?? 0).toFixed(2).padStart(6);
      const wt = (b.wTest ?? 0).toFixed(2).padStart(6);

      reportTxt += `${id} ${route} ${len} ${dx} ${dy} ${dz} ${st} ${vn} ${ve} ${vht} ${vm} ${wp} ${wh} ${wt}\n`;
    });

    const blob = new Blob([reportTxt], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${config.projectName.replace(/\s+/g, '_')}_Dengeleme_Raporu.txt`;
    link.click();
    URL.revokeObjectURL(url);
    showNotification('Resmi dengeleme metin raporu (.txt) indirildi.');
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
          Dengeleme hesap raporu ve CAD/CBS dışa aktarımı için &quot;Serbest Dengeleme&quot; sekmesinden çözümü çalıştırınız.
          Mevcut nokta verilerinizi doğrudan CAD formatlarında indirebilirsiniz.
        </p>
        {Object.keys(stations).length > 0 && (
          <div className="pt-2 flex items-center justify-center gap-3 flex-wrap">
            <button
              onClick={handleExportNetcadNcn}
              className="px-5 py-2.5 text-xs font-bold bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl shadow-sm transition cursor-pointer inline-flex items-center gap-2"
            >
              <FileCode className="w-4 h-4 text-emerald-300" />
              <span>Netcad Nokta (.ncn)</span>
            </button>
            <button
              onClick={handleExportDxf}
              className="px-5 py-2.5 text-xs font-bold bg-slate-900 hover:bg-slate-800 text-white rounded-xl shadow-sm transition cursor-pointer inline-flex items-center gap-2"
            >
              <Layers className="w-4 h-4 text-sky-400" />
              <span>Netcad DXF</span>
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Banner: Header & Export Hub */}
      <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5 no-print space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-extrabold text-slate-900">
              Dengeleme Hesap Raporu ve CAD/CBS Dışa Aktarım
            </h2>
            <p className="text-xs text-slate-500 mt-1 max-w-2xl leading-relaxed">
              3D ağ dengelemesi hesap raporu; Netcad (.ncn/.baz/.dxf), Google Earth (.kml), GeoJSON ve Excel çıktıları.
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              onClick={handleExportZipArchive}
              disabled={isExportingZip}
              className="px-4 py-2.5 text-xs font-bold bg-emerald-700 hover:bg-emerald-600 text-white rounded-xl shadow-xs transition cursor-pointer flex items-center gap-2"
              title="Rover/Base RINEX (.o/.g/.n), IGS .SP3, .ATX Anten Kalibrasyonları ve Dengeleme Raporunu tek bir HMAC-SHA256 korumalı .zip dosyasında arşivler"
            >
              {isExportingZip ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin text-emerald-200" />
                  <span>{zipProgressText || 'Paketleniyor...'}</span>
                </>
              ) : (
                <>
                  <Archive className="w-4 h-4 text-emerald-300" />
                  <span>Tam Proje Arşivi (.zip)</span>
                </>
              )}
            </button>
            <button
              onClick={handlePrint}
              className="px-4 py-2.5 text-xs font-bold bg-slate-900 hover:bg-slate-800 text-white rounded-xl shadow-sm transition cursor-pointer flex items-center gap-2"
            >
              <Printer className="w-4 h-4 text-sky-400" />
              <span>Yazdır / PDF Kaydet</span>
            </button>
          </div>
        </div>

        {/* CAD & CBS Export Hub Grid (5 Cards) */}
        <div className="pt-3 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {/* Card 1: AutoCAD / Netcad DXF */}
          <div className="p-3.5 bg-slate-50 hover:bg-slate-100/80 rounded-xl border border-slate-200 flex flex-col justify-between transition">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-bold text-xs text-slate-900 flex items-center gap-1.5">
                  <Layers className="w-4 h-4 text-sky-600" />
                  <span>Netcad / DXF</span>
                </span>
                <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-sky-100 text-sky-800 font-bold">
                  Katmanlı
                </span>
              </div>
              <p className="text-[11px] text-slate-500 leading-tight">
                Noktalar, kotlar, baz hatları ve %95 güvenli 2D hata elipsleri katmanı.
              </p>
              <div className="flex items-center gap-1.5 pt-1">
                <label className="text-[10px] text-slate-500 font-semibold">Elips:</label>
                <select
                  value={dxfScale}
                  onChange={(e) => setDxfScale(Number(e.target.value))}
                  className="px-1 py-0.5 text-[10px] font-bold bg-white border border-slate-300 rounded shadow-2xs"
                >
                  <option value={500}>500x</option>
                  <option value={1000}>1000x</option>
                  <option value={2000}>2000x</option>
                </select>
              </div>
            </div>
            <button
              onClick={handleExportDxf}
              className="mt-3 w-full py-1.5 px-2 text-xs font-bold bg-sky-600 hover:bg-sky-700 text-white rounded-lg shadow-xs transition flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>DXF İndir</span>
            </button>
          </div>

          {/* Card 2: Netcad Nokta (.ncn) & Baz (.baz) */}
          <div className="p-3.5 bg-slate-50 hover:bg-slate-100/80 rounded-xl border border-slate-200 flex flex-col justify-between transition">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-bold text-xs text-slate-900 flex items-center gap-1.5">
                  <FileCode className="w-4 h-4 text-emerald-600" />
                  <span>Netcad .ncn / .baz</span>
                </span>
                <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-emerald-100 text-emerald-800 font-bold">
                  Netcad 5-8
                </span>
              </div>
              <p className="text-[11px] text-slate-500 leading-tight">
                Netcad doğrudan nokta kütüğü (.ncn) ve jeodezik baz vektörleri (.baz).
              </p>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-1.5">
              <button
                onClick={handleExportNetcadNcn}
                className="py-1.5 px-1.5 text-[11px] font-bold bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg shadow-xs transition flex items-center justify-center gap-1 cursor-pointer"
                title="Netcad nokta dosyasını (.ncn) indir"
              >
                <Download className="w-3 h-3" />
                <span>.NCN</span>
              </button>
              <button
                onClick={handleExportNetcadBaz}
                className="py-1.5 px-1.5 text-[11px] font-bold bg-teal-700 hover:bg-teal-800 text-white rounded-lg shadow-xs transition flex items-center justify-center gap-1 cursor-pointer"
                title="Netcad baz vektör dosyasını (.baz) indir"
              >
                <Download className="w-3 h-3" />
                <span>.BAZ</span>
              </button>
            </div>
          </div>

          {/* Card 3: Google Earth KML */}
          <div className="p-3.5 bg-slate-50 hover:bg-slate-100/80 rounded-xl border border-slate-200 flex flex-col justify-between transition">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-bold text-xs text-slate-900 flex items-center gap-1.5">
                  <Globe className="w-4 h-4 text-emerald-600" />
                  <span>Google Earth (.kml)</span>
                </span>
                <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-emerald-100 text-emerald-800 font-bold">
                  3D Görsel
                </span>
              </div>
              <p className="text-[11px] text-slate-500 leading-tight">
                3D istasyon balonları, CORS/Rover simgeleri, baz güzergahları ve hata metrikleri.
              </p>
            </div>
            <button
              onClick={handleExportKml}
              className="mt-3 w-full py-1.5 px-2 text-xs font-bold bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg shadow-xs transition flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>KML İndir</span>
            </button>
          </div>

          {/* Card 4: QGIS / WebGIS GeoJSON */}
          <div className="p-3.5 bg-slate-50 hover:bg-slate-100/80 rounded-xl border border-slate-200 flex flex-col justify-between transition">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-bold text-xs text-slate-900 flex items-center gap-1.5">
                  <FileCode className="w-4 h-4 text-indigo-600" />
                  <span>QGIS / CBS (.geojson)</span>
                </span>
                <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-indigo-100 text-indigo-800 font-bold">
                  WGS84 / TM
                </span>
              </div>
              <p className="text-[11px] text-slate-500 leading-tight">
                QGIS, ArcGIS veya Web Harita sunucuları için zengin jeodezik öznitelikli vektör katmanı.
              </p>
            </div>
            <button
              onClick={handleExportGeoJson}
              className="mt-3 w-full py-1.5 px-2 text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg shadow-xs transition flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>GeoJSON İndir</span>
            </button>
          </div>

          {/* Card 5: Excel, CSV & Metin Raporları */}
          <div className="p-3.5 bg-slate-50 hover:bg-slate-100/80 rounded-xl border border-slate-200 flex flex-col justify-between transition">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-bold text-xs text-slate-900 flex items-center gap-1.5">
                  <FileSpreadsheet className="w-4 h-4 text-purple-600" />
                  <span>Excel &amp; Koordinatlar</span>
                </span>
                <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-purple-100 text-purple-800 font-bold">
                  Dengeleme Çıktısı
                </span>
              </div>
              <p className="text-[11px] text-slate-500 leading-tight">
                Çok sayfalı Excel karnesi, CSV koordinatlar ve metin (.txt) raporu.
              </p>
            </div>
            <div className="mt-3 grid grid-cols-3 gap-1">
              <button
                onClick={handleExportExcel}
                className="py-1.5 px-1 text-[11px] font-bold bg-purple-700 hover:bg-purple-800 text-white rounded-lg shadow-xs transition flex items-center justify-center gap-1 cursor-pointer"
                title="Dengeleme karnesini Excel olarak indir"
              >
                <FileSpreadsheet className="w-3 h-3" />
                <span>Excel</span>
              </button>
              <button
                onClick={handleExportCsv}
                className="py-1.5 px-1 text-[11px] font-bold bg-indigo-700 hover:bg-indigo-800 text-white rounded-lg shadow-xs transition flex items-center justify-center gap-1 cursor-pointer"
                title="Dengelenmiş noktaları CSV olarak indir"
              >
                <Download className="w-3 h-3" />
                <span>CSV</span>
              </button>
              <button
                onClick={handleExportTxt}
                className="py-1.5 px-1 text-[11px] font-bold bg-slate-800 hover:bg-slate-700 text-white rounded-lg shadow-xs transition flex items-center justify-center gap-1 cursor-pointer"
                title="Resmi metin raporunu (.txt) indir"
              >
                <FileText className="w-3 h-3" />
                <span>Metin</span>
              </button>
            </div>
          </div>
        </div>

        {/* Notification Toast */}
        {exportNotice && (
          <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-900 text-xs flex items-center gap-2 animate-fade-in font-medium">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{exportNotice}</span>
          </div>
        )}
      </div>

      {/* Official Formatted Geodetic Report Sheet (Print & Screen View) */}
      <div className="bg-white rounded-2xl shadow-md border border-slate-200 p-8 sm:p-10 space-y-6 text-slate-800 print:shadow-none print:border-none print:p-0">
        {/* Report Header */}
        <div className="text-center border-b-2 border-slate-900 pb-4 space-y-1">
          <h1 className="text-xl sm:text-2xl font-black text-slate-900 uppercase tracking-tight">
            GNSS AĞ DENGELEME VE HESAP RAPORU
          </h1>
          <div className="text-xs text-slate-600 font-medium">
            Plane + Height (2D Yatay + 1D Düşey) İç Kısıtlı Serbest Ağ Dengelemesi · GRS80 Elipsoidi
          </div>
        </div>

        {/* Project Meta Table */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 text-xs border border-slate-200 rounded-xl p-4 bg-slate-50 print:bg-transparent">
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
            <div className="border border-slate-200 rounded-xl p-4 space-y-2.5 bg-white">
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
                            y={my - 4}
                            textAnchor="middle"
                            fontSize="9"
                            fontFamily="monospace"
                            fill="#475569"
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
              1. Dengelenmiş Nokta Koordinatları, %95 PU ve Hata Elipsleri
            </h3>
            <span className="text-[10px] text-slate-500 font-mono">
              Tolerans Sınırı: a &le; {((Number.isFinite(config.horizontalTolerance) && config.horizontalTolerance > 0 ? config.horizontalTolerance : 0.03) * 1000).toFixed(1)} mm · σ_H &le; {((Number.isFinite(config.verticalTolerance) && config.verticalTolerance > 0 ? config.verticalTolerance : 0.05) * 1000).toFixed(1)} mm
            </span>
          </div>

          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-left text-[11px] border-collapse font-mono">
              <thead>
                <tr className="bg-slate-100 text-slate-800 font-sans font-bold border-b border-slate-200 whitespace-nowrap">
                  <th className="p-2">Nokta ID</th>
                  <th className="p-2 text-right">TM Sağa Y (m)</th>
                  <th className="p-2 text-right">TM Yukarı X (m)</th>
                  <th className="p-2 text-right bg-emerald-50/70 text-emerald-950">H_zemin (m)</th>
                  <th className="p-2 text-right">H_ARP (m)</th>
                  <th className="p-2 text-right text-indigo-900">H_APC (m)</th>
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

        {/* Table 2: Baselines & Residuals */}
        <div className="space-y-2">
          <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
            2. Çift Fark Baz Vektörleri ve Plane + Height Kalıntıları (vN, vE, vHt)
          </h3>
          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-left text-[11px] border-collapse font-mono">
              <thead>
                <tr className="bg-slate-100 text-slate-800 font-sans font-bold border-b border-slate-200 whitespace-nowrap">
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
          <div className="space-y-2">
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
                      <td className="p-2 font-sans text-rose-800 text-[11px] font-semibold">{ex.reason}</td>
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

        {/* Certification & Signature Box */}
        <div className="pt-8 border-t-2 border-slate-900 space-y-6">
          <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200 text-xs text-slate-700 leading-relaxed font-sans">
            <strong>Jeodezik Hesap ve Doğruluk Beyanı:</strong> Yukarıda detayları verilen GNSS post-processing ve 
            3D ağ dengelemesi hesapları; bilimsel 3D Gauss-Markov en küçük kareler yöntemi ve jeodezik standartlara uygun olarak 
            çözülmüş ve doğrulanmıştır.
          </div>

          <div className="flex justify-center pt-4 text-center text-xs font-sans">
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
