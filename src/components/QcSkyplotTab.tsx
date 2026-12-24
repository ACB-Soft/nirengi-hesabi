/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Kalite Kontrol (QC) - Oturum zaman çizelgeleri (Occupation View)
 */

import React, { useState } from 'react';
import { Station, BaselineVector } from '../types/gnss';
import { BroadcastEphemeris, Sp3OrbitData } from '../utils/rinexNavParser';
import { TopconOccupationViewer } from './TopconOccupationViewer';
import { Radio, Satellite, Upload } from 'lucide-react';

interface Props {
  stations: Record<string, Station>;
  baselines?: BaselineVector[];
  timeZone?: string;
  elevationMask?: number;
  ephemerisMap?: Record<string, BroadcastEphemeris[]>;
  sp3Orbit?: Sp3OrbitData | null;
  onOpenRinexModal?: () => void;
  selectedStationId?: string;
  onSelectStation?: (id: string) => void;
  isModal?: boolean;
}

export const QcSkyplotTab: React.FC<Props> = ({
  stations,
  baselines = [],
  timeZone = 'GMT+00:00',
  onOpenRinexModal,
  selectedStationId,
  onSelectStation,
  isModal = false,
}) => {
  const stationList = Object.values(stations);

  const [activeStationId, setActiveStationId] = useState<string>(
    selectedStationId || stationList[0]?.id || ''
  );

  React.useEffect(() => {
    if (selectedStationId && stations[selectedStationId]) {
      setActiveStationId(selectedStationId);
    } else if (!stations[activeStationId] && stationList.length > 0) {
      setActiveStationId(stationList[0].id);
    }
  }, [selectedStationId, stations]);

  if (stationList.length === 0) {
    return (
      <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-12 text-center space-y-4">
        <div className="w-16 h-16 bg-sky-50 text-sky-600 rounded-2xl flex items-center justify-center mx-auto shadow-xs">
          <Satellite className="w-8 h-8" />
        </div>
        <div className="space-y-1">
          <h3 className="text-base font-bold text-slate-800">
            Oturum Zaman Çizelgesi İçin İstasyon Bulunmuyor
          </h3>
          <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
            Oturum zaman çizelgeleri (Occupation View) için lütfen{' '}
            <strong>İstasyonlar &amp; RINEX</strong> sekmesinden veri ekleyiniz.
          </p>
        </div>
        {onOpenRinexModal && (
          <button
            onClick={onOpenRinexModal}
            className="px-5 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold shadow-xs transition inline-flex items-center gap-2"
          >
            <Upload className="w-4 h-4" />
            <span>RINEX Dosyası Yükle</span>
          </button>
        )}
      </div>
    );
  }

  const handleSelectStationInternal = (stnId: string) => {
    setActiveStationId(stnId);
    if (onSelectStation) onSelectStation(stnId);
  };

  return (
    <div className="space-y-4 animate-in fade-in">
      <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          {!isModal && (
            <div>
              <h2 className="text-lg font-extrabold text-slate-900">
                Oturum zaman çizelgeleri (Occupation View)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                İstasyon ve uydu gözlem oturumlarının zaman çizelgesi.
              </p>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 text-xs w-full sm:w-auto">
            <div className="flex items-center gap-2">
              <span className="font-semibold text-slate-600 flex items-center gap-1">
                <Radio className="w-3.5 h-3.5 text-sky-600" />
                <span>Aktif İstasyon:</span>
              </span>
              <select
                value={activeStationId}
                onChange={(e) => handleSelectStationInternal(e.target.value)}
                className="px-2.5 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-xs font-bold text-slate-900 shadow-2xs focus:ring-1 focus:ring-sky-500"
              >
                {stationList.map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.name} ({st.type === 'CORS' ? 'CORS Sabit' : 'Rover Nokta'})
                  </option>
                ))}
              </select>
            </div>

            {!isModal && (
              <div className="flex items-center gap-4 text-[11px] text-slate-500">
                <span>Toplam {stationList.length} Nokta</span>
                <span>•</span>
                <span>{baselines.length} Baz Vektörü</span>
                <span>•</span>
                <span>Zaman Dilimi: GMT+00:00</span>
              </div>
            )}
          </div>
        </div>
      </div>

      <TopconOccupationViewer
        stations={stations}
        timeZone="GMT+00:00"
        selectedStationId={activeStationId}
        onSelectStation={handleSelectStationInternal}
        className="w-full shadow-md"
      />
    </div>
  );
};
