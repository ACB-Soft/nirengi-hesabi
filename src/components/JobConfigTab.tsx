/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Proje Ayarları
 * RTKLIB baz çözümü ve serbest ağ dengelemesi parametreleri
 */

import React from 'react';
import { JobConfig, CRSSystem, AngleUnit } from '../types/gnss';
import { Compass, RotateCcw, Satellite, ShieldCheck, Clock } from 'lucide-react';

interface Props {
  config: JobConfig;
  onChange: (newConfig: JobConfig) => void;
  onResetDefaults: () => void;
}

export const JobConfigTab: React.FC<Props> = ({ config, onChange, onResetDefaults }) => {
  const handleChange = (field: keyof JobConfig, value: any) => {
    onChange({
      ...config,
      [field]: value,
    });
  };

  const handleCrsChange = (crs: CRSSystem) => {
    let dom = 30;
    if (crs === 'TUREF-TM27') dom = 27;
    else if (crs === 'TUREF-TM30') dom = 30;
    else if (crs === 'TUREF-TM33') dom = 33;
    else if (crs === 'TUREF-TM36') dom = 36;
    else if (crs === 'TUREF-TM39') dom = 39;
    else if (crs === 'TUREF-TM42') dom = 42;

    onChange({
      ...config,
      crsSystem: crs,
      dom,
      crsManuallySelected: true,
    });
  };

  const handleDomChange = (rawValue: string) => {
    const parsed = parseInt(rawValue, 10);
    onChange({
      ...config,
      dom: Number.isFinite(parsed) ? parsed : 30,
      crsManuallySelected: true,
    });
  };

  // Eski projelerdeki 'GPS+GLONASS' / 'Multi-GNSS' değerleri RTKLIB davranışıyla uyumlu olarak GPS+Galileo'ya eşlenir.
  const activeSatelliteMode: 'GPS Only' | 'GPS+Galileo' =
    config.satelliteSystems === 'GPS Only' ? 'GPS Only' : 'GPS+Galileo';

  return (
    <div className="space-y-5">
      {/* Kompakt Üst Araç Çubuğu */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200">
        <p className="text-xs text-slate-600 leading-relaxed">
          Referans sistemi, RTKLIB baz çözüm seçenekleri ve serbest ağ dengelemesi kalite kontrol parametreleri.
        </p>
        <button
          type="button"
          onClick={onResetDefaults}
          className="self-start sm:self-auto px-3.5 py-2 text-xs font-semibold bg-white hover:bg-slate-100 text-slate-700 rounded-lg border border-slate-300 transition cursor-pointer flex items-center gap-1.5 shrink-0"
          title="Teknik ayarları varsayılana döndürür; proje adı ve hesaplayan bilgisi korunur"
        >
          <RotateCcw className="w-3.5 h-3.5 text-sky-600" />
          <span>Varsayılan Ayarlara Dön</span>
        </button>
      </div>

      {/* Tek Ekranda 3 Temiz Grup */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* 1. Genel ve Referans Sistemi */}
        <div className="bg-white rounded-xl shadow-xs border border-slate-200 p-5 space-y-4">
          <div className="flex items-center gap-2 text-slate-800 font-bold border-b border-slate-100 pb-3">
            <Compass className="w-4 h-4 text-sky-600" />
            <h3 className="text-sm font-bold">Genel ve Referans Sistemi</h3>
          </div>

          <div className="space-y-3.5 text-xs">
            <div>
              <label className="block text-slate-600 font-semibold mb-1">Hesaplayan</label>
              <input
                type="text"
                value={config.surveyor}
                onChange={(e) => handleChange('surveyor', e.target.value)}
                placeholder="Hesaplayan harita mühendisi"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-sky-500 text-slate-800 bg-white"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                Yeni projelerde otomatik korunur.
              </p>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-slate-600 font-semibold">Koordinat Sistemi &amp; Dilim</label>
                {config.tmAutoDetected && !config.crsManuallySelected && (
                  <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded">
                    Otomatik
                  </span>
                )}
              </div>
              <select
                value={config.crsSystem}
                onChange={(e) => handleCrsChange(e.target.value as CRSSystem)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-sky-500 font-semibold text-slate-800 bg-white"
              >
                <option value="TUREF-TM27">TUREF / ITRF96 (TM27 - 3° Dilim)</option>
                <option value="TUREF-TM30">TUREF / ITRF96 (TM30 - 3° Dilim)</option>
                <option value="TUREF-TM33">TUREF / ITRF96 (TM33 - 3° Dilim)</option>
                <option value="TUREF-TM36">TUREF / ITRF96 (TM36 - 3° Dilim)</option>
                <option value="TUREF-TM39">TUREF / ITRF96 (TM39 - 3° Dilim)</option>
                <option value="TUREF-TM42">TUREF / ITRF96 (TM42 - 3° Dilim)</option>
              </select>
              <p className="text-[11px] text-slate-500 mt-1">
                İlk RINEX konumundan otomatik seçilir; gerekirse elle değiştirilebilir.
              </p>
            </div>

            <div>
              <label className="block text-slate-600 font-semibold mb-1">Merkezi Meridyen (DOM)</label>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  value={config.dom}
                  onChange={(e) => handleDomChange(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono tabular-nums font-bold text-slate-800 bg-white"
                />
                <span className="text-slate-600 font-bold shrink-0">° Doğu</span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-slate-600 font-semibold mb-1">Açı Birimi</label>
                <select
                  value={config.angleUnit}
                  onChange={(e) => handleChange('angleUnit', e.target.value as AngleUnit)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-sky-500 font-medium text-slate-800 bg-white"
                >
                  <option value="Gon">Gon (Grad)</option>
                  <option value="Degree">Derece (°)</option>
                  <option value="DMS">DMS (GG°DD&apos;SS&quot;)</option>
                </select>
              </div>

              <div>
                <label className="block text-slate-600 font-semibold mb-1">Uzunluk Birimi</label>
                <input
                  type="text"
                  value={config.lengthUnit || 'Metre'}
                  readOnly
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-slate-700 font-semibold text-center"
                />
              </div>
            </div>

            <div>
              <label className="block text-slate-600 font-semibold mb-1 flex items-center gap-1">
                <Clock className="w-3.5 h-3.5 text-slate-500" />
                <span>Zaman Dilimi</span>
              </label>
              <input
                type="text"
                value={config.timeZone}
                onChange={(e) => handleChange('timeZone', e.target.value)}
                placeholder="Örn: GMT+03:00"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-sky-500 text-slate-800 font-medium bg-white"
              />
            </div>
          </div>
        </div>

        {/* 2. RTKLIB Baz Çözüm Ayarları */}
        <div className="bg-white rounded-xl shadow-xs border border-slate-200 p-5 space-y-4">
          <div className="flex items-center gap-2 text-slate-800 font-bold border-b border-slate-100 pb-3">
            <Satellite className="w-4 h-4 text-emerald-600" />
            <h3 className="text-sm font-bold">RTKLIB Baz Çözüm Ayarları</h3>
          </div>

          <div className="space-y-3.5 text-xs">
            <div>
              <label className="block text-slate-600 font-semibold mb-1">Uydu Sistemleri</label>
              <select
                value={activeSatelliteMode}
                onChange={(e) => handleChange('satelliteSystems', e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-sky-500 font-semibold text-slate-800 bg-white"
              >
                <option value="GPS+Galileo">GPS + Galileo (L1 + L2)</option>
                <option value="GPS Only">GPS (yalnızca L1)</option>
              </select>
              <p className="text-[11px] text-slate-500 mt-1">
                {activeSatelliteMode === 'GPS Only'
                  ? 'RTKLIB tek frekans (L1) yalnızca GPS çözer.'
                  : 'RTKLIB çift frekans (L1+L2) GPS ve Galileo çözer.'}
              </p>
            </div>

            <div>
              <label className="block text-slate-600 font-semibold mb-1">Yükseklik Maskesi</label>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min="0"
                  max="45"
                  value={config.elevationMask}
                  onChange={(e) => handleChange('elevationMask', parseInt(e.target.value, 10) || 10)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono tabular-nums font-bold text-slate-800 bg-white"
                />
                <span className="text-slate-600 font-bold shrink-0">°</span>
              </div>
            </div>

            <div>
              <label className="block text-slate-600 font-semibold mb-1">Uzun Baz Atmosfer Eşiği</label>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min="1"
                  max="500"
                  step="1"
                  value={config.zwdThresholdKm ?? 15}
                  onChange={(e) => handleChange('zwdThresholdKm', Math.max(1, parseFloat(e.target.value) || 15))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono tabular-nums font-bold text-slate-800 bg-white"
                />
                <span className="text-slate-600 font-semibold shrink-0">km</span>
              </div>
              <p className="text-[11px] text-slate-500 leading-snug mt-1">
                {config.zwdThresholdKm ?? 15} km altında yayın iyonosferi ve Saastamoinen troposferi; üzerinde kestirilen iyonosfer (est-stec) ve ZTD (est-ztd) kullanılır.
              </p>
            </div>

            <div>
              <label className="block text-slate-600 font-semibold mb-1">Minimum Oturum / Ortak Baz Süresi</label>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min="15"
                  max="1440"
                  step="5"
                  value={config.minSessionMinutes ?? 60}
                  onChange={(e) => handleChange('minSessionMinutes', Math.max(15, parseInt(e.target.value, 10) || 60))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono tabular-nums font-bold text-slate-800 bg-white"
                />
                <span className="text-slate-600 font-semibold shrink-0">dk</span>
              </div>
              <p className="text-[11px] text-slate-500 leading-snug mt-1">
                {config.minSessionMinutes ?? 60} dk altı oturum ve bazlar engellenir; {config.minSessionMinutes ?? 60}–{config.recommendedSessionMinutes ?? 120} dk arası uyarı verilir.
              </p>
            </div>

            <label className="flex items-center gap-2.5 pt-2 border-t border-slate-100 cursor-pointer">
              <input
                type="checkbox"
                checked={config.enableSolidEarthTide ?? true}
                onChange={(e) => handleChange('enableSolidEarthTide', e.target.checked)}
                className="w-4 h-4 text-emerald-600 rounded border-slate-300 focus:ring-emerald-500"
              />
              <span className="font-semibold text-slate-800">Katı Yer Gelgiti Uygula</span>
            </label>
          </div>
        </div>

        {/* 3. Ağ Dengeleme ve Kalite Kontrol */}
        <div className="bg-white rounded-xl shadow-xs border border-slate-200 p-5 space-y-4">
          <div className="flex items-center gap-2 text-slate-800 font-bold border-b border-slate-100 pb-3">
            <ShieldCheck className="w-4 h-4 text-amber-600" />
            <h3 className="text-sm font-bold">Ağ Dengeleme ve Kalite Kontrol</h3>
          </div>

          <div className="space-y-3.5 text-xs">
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-slate-600 font-semibold mb-1">Yatay Tolerans</label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    step="0.01"
                    value={config.horizontalTolerance ?? 0.03}
                    onChange={(e) => handleChange('horizontalTolerance', parseFloat(e.target.value) || 0.03)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg font-mono tabular-nums font-bold text-emerald-700 bg-white"
                  />
                  <span className="text-slate-500 font-semibold">m</span>
                </div>
              </div>

              <div>
                <label className="block text-slate-600 font-semibold mb-1">Dikey Tolerans</label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    step="0.01"
                    value={config.verticalTolerance ?? 0.05}
                    onChange={(e) => handleChange('verticalTolerance', parseFloat(e.target.value) || 0.05)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg font-mono tabular-nums font-bold text-sky-700 bg-white"
                  />
                  <span className="text-slate-500 font-semibold">m</span>
                </div>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-100 space-y-2.5">
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.autoExcludeOutliers ?? true}
                  onChange={(e) => handleChange('autoExcludeOutliers', e.target.checked)}
                  className="mt-0.5 w-4 h-4 text-sky-600 rounded border-slate-300 focus:ring-sky-500"
                />
                <div className="flex-1">
                  <span className="font-bold text-slate-800">Kaba Hataları Otomatik Dışla</span>
                  <p className="text-[11px] text-slate-500 leading-snug mt-0.5">
                    Baarda w-testi (|w| &gt; {config.wCrit ?? 3.29}) ve döngü kapanma hatasına göre uyumsuz bazları otomatik dışlar.
                  </p>
                </div>
              </label>

              {(config.autoExcludeOutliers ?? true) && (
                <div className="grid grid-cols-2 gap-2.5 pt-1 pl-6">
                  <div>
                    <label className="block text-slate-600 font-medium mb-1 text-[11px]">Baarda w-Kritik</label>
                    <input
                      type="number"
                      step="0.01"
                      value={config.wCrit ?? 3.29}
                      onChange={(e) => handleChange('wCrit', parseFloat(e.target.value) || 3.29)}
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono tabular-nums font-bold text-slate-800 bg-white text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-600 font-medium mb-1 text-[11px]">Maks. İterasyon</label>
                    <input
                      type="number"
                      min="1"
                      max="10"
                      value={config.maxOutlierIterations ?? 5}
                      onChange={(e) => handleChange('maxOutlierIterations', parseInt(e.target.value, 10) || 5)}
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono tabular-nums font-bold text-slate-800 bg-white text-xs"
                    />
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
