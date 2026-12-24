/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modül 7: İnteraktif Leaflet GNSS Ağ Haritası (Interactive Geodetic Network Map)
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Station, BaselineVector, LoopClosure, AdjustmentResult } from '../types/gnss';
import { ecefToGeodetic } from '../utils/geodesy';
import {
  MapPin,
  Layers,
  Eye,
  Maximize2,
} from 'lucide-react';

interface Props {
  stations: Record<string, Station>;
  baselines: BaselineVector[];
  loopClosures: LoopClosure[];
  adjustmentResult: AdjustmentResult | null;
  selectedLoopId?: string;
  onSelectLoop?: (id: string) => void;
  embedded?: boolean;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getValidLatLng(st: Station | undefined): [number, number] | null {
  if (!st) return null;
  const lat = Number(st.adjustedLat ?? st.lat);
  const lon = Number(st.adjustedLon ?? st.lon);
  if (
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lon) <= 180 &&
    (Math.abs(lat) > 1e-6 || Math.abs(lon) > 1e-6)
  ) {
    return [lat, lon];
  }
  const x = Number(st.adjustedX ?? st.x);
  const y = Number(st.adjustedY ?? st.y);
  const z = Number(st.adjustedZ ?? st.z);
  if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z) && Math.hypot(x, y, z) > 1e6) {
    const geo = ecefToGeodetic(x, y, z);
    if (Number.isFinite(geo.lat) && Number.isFinite(geo.lon)) {
      return [geo.lat, geo.lon];
    }
  }
  return null;
}

export const MapTab: React.FC<Props> = ({
  stations,
  baselines,
  loopClosures,
  selectedLoopId: controlledLoopId,
  onSelectLoop,
  embedded = false,
}) => {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const layersGroupRef = useRef<L.LayerGroup | null>(null);
  const lastFittedKeyRef = useRef<string>('');

  const [showErrorEllipses, setShowErrorEllipses] = useState(true);
  const [showLoops, setShowLoops] = useState(false);
  const [internalLoopId, setInternalLoopId] = useState<string>('');

  const activeLoopId = controlledLoopId || internalLoopId || loopClosures[0]?.id || '';

  const setActiveLoopId = (id: string) => {
    setInternalLoopId(id);
    if (onSelectLoop) onSelectLoop(id);
  };

  const stationEntries = useMemo(() => {
    return Object.values(stations)
      .map((st) => ({ st, latLng: getValidLatLng(st) }))
      .filter((item): item is { st: Station; latLng: [number, number] } => item.latLng !== null);
  }, [stations]);

  const stationBoundsKey = useMemo(
    () => stationEntries.map((e) => `${e.st.id}:${e.latLng[0].toFixed(4)},${e.latLng[1].toFixed(4)}`).join('|'),
    [stationEntries]
  );

  // 1. Initialize Leaflet map once & clean up cleanly on unmount (StrictMode safe)
  useEffect(() => {
    const container = mapContainerRef.current;
    if (!container) return;

    const map = L.map(container, {
      center: [39.9, 32.8],
      zoom: 6,
      zoomControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors | TUREF GNSS Engine',
      maxZoom: 19,
    }).addTo(map);

    const group = L.layerGroup().addTo(map);
    mapInstanceRef.current = map;
    layersGroupRef.current = group;
    lastFittedKeyRef.current = '';

    // Ensure Leaflet recalculates tile layout after mount and container resizes
    const rafId = requestAnimationFrame(() => {
      map.invalidateSize({ animate: false });
    });

    const resizeObserver = new ResizeObserver(() => {
      map.invalidateSize({ animate: false });
    });
    resizeObserver.observe(container);

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      map.remove();
      mapInstanceRef.current = null;
      layersGroupRef.current = null;
      lastFittedKeyRef.current = '';
    };
  }, []);

  // 2. Render baselines, loop highlight, station markers, and error ellipses
  useEffect(() => {
    const map = mapInstanceRef.current;
    const group = layersGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();

    const bounds = L.latLngBounds([]);

    // Draw Baselines
    const activeBaselines = baselines.filter((b) => !b.excluded);

    activeBaselines.forEach((b) => {
      const fromSt = stations[b.fromId];
      const toSt = stations[b.toId];
      const p1 = getValidLatLng(fromSt);
      const p2 = getValidLatLng(toSt);
      if (!p1 || !p2) return;

      bounds.extend(p1);
      bounds.extend(p2);

      const isFix = b.solutionType === 'FIX';
      const isOutlier = Boolean(b.isOutlier);

      const lineColor = isOutlier ? '#e11d48' : isFix ? '#059669' : '#d97706';
      const dashArray = isOutlier ? '6, 6' : undefined;

      const poly = L.polyline([p1, p2], {
        color: lineColor,
        weight: isOutlier ? 3 : 2.5,
        opacity: 0.9,
        dashArray,
      });

      const fromLabel = escapeHtml(fromSt?.name || b.fromId);
      const toLabel = escapeHtml(toSt?.name || b.toId);
      const bIdLabel = escapeHtml(b.id);

      poly.bindPopup(`
        <div style="font-family: inherit; font-size: 12px; line-height: 1.45;">
          <div style="font-weight: 700; color: #0f172a; border-bottom: 1px solid #e2e8f0; padding-bottom: 4px; margin-bottom: 4px;">
            Baz: ${bIdLabel} (${fromLabel} &rarr; ${toLabel})
          </div>
          <div><strong>Uzunluk:</strong> ${b.length.toFixed(2)} m (${(b.length / 1000).toFixed(2)} km)</div>
          <div><strong>Çözüm Tipi:</strong> <span style="font-weight: 700; color: ${isFix ? '#059669' : '#d97706'}">${escapeHtml(b.solutionType)} (Q=${isFix ? 1 : 2})</span></div>
          <div><strong>dX:</strong> ${b.dX.toFixed(3)} m</div>
          <div><strong>dY:</strong> ${b.dY.toFixed(3)} m</div>
          <div><strong>dZ:</strong> ${b.dZ.toFixed(3)} m</div>
          ${b.spatialV !== undefined ? `<div><strong>Kalıntı v:</strong> ${b.spatialV.toFixed(1)} mm</div>` : ''}
          ${b.wTest !== undefined ? `<div><strong>Baarda w:</strong> ${b.wTest.toFixed(2)} ${isOutlier ? '<span style="color:#be123c; font-weight:700;">[KABA HATA]</span>' : ''}</div>` : ''}
        </div>
      `);

      group.addLayer(poly);
    });

    // Draw Highlighted Loop Polygon if active
    if (showLoops && activeLoopId) {
      const activeLoop = loopClosures.find((l) => l.id === activeLoopId);
      if (activeLoop) {
        const loopPts: [number, number][] = activeLoop.stationIds
          .map((id) => getValidLatLng(stations[id]))
          .filter((p): p is [number, number] => p !== null);

        if (loopPts.length >= 3) {
          const loopPolygon = L.polygon(loopPts, {
            color: activeLoop.isAccepted ? '#0284c7' : '#e11d48',
            fillColor: activeLoop.isAccepted ? '#38bdf8' : '#fb7185',
            fillOpacity: 0.22,
            weight: 3,
            dashArray: '5, 4',
          });
          group.addLayer(loopPolygon);
        }
      }
    }

    // Draw Station Markers & Optional Error Ellipses
    stationEntries.forEach(({ st, latLng }) => {
      bounds.extend(latLng);

      const isFixed = st.isFixed.x && st.isFixed.y && st.isFixed.z;
      const markerColor = isFixed ? '#dc2626' : '#0284c7';
      const stName = escapeHtml(st.name);

      const markerHtml = `
        <div style="
          background-color: ${markerColor};
          color: white;
          padding: 2px 7px;
          border-radius: 9999px;
          font-size: 11px;
          font-weight: 700;
          border: 2px solid white;
          box-shadow: 0 2px 5px rgba(0,0,0,0.3);
          white-space: nowrap;
          text-align: center;
          cursor: pointer;
          transform: translate(-50%, -50%);
          display: inline-block;
        ">
          ${stName}
        </div>
      `;

      const customIcon = L.divIcon({
        className: 'custom-leaflet-marker',
        html: markerHtml,
        iconSize: [0, 0],
        iconAnchor: [0, 0],
      });

      const marker = L.marker(latLng, { icon: customIcon });
      const dispH = Number.isFinite(st.adjustedH ?? st.h) ? (st.adjustedH ?? st.h).toFixed(3) : '—';
      const dispY = Number.isFinite(st.adjustedProjY ?? st.projY) ? (st.adjustedProjY ?? st.projY).toFixed(3) : '—';
      const dispX = Number.isFinite(st.adjustedProjX ?? st.projX) ? (st.adjustedProjX ?? st.projX).toFixed(3) : '—';

      marker.bindPopup(`
        <div style="font-family: inherit; font-size: 12px; line-height: 1.45; min-width: 190px;">
          <div style="font-weight: 700; color: ${isFixed ? '#dc2626' : '#0284c7'}; border-bottom: 1px solid #e2e8f0; padding-bottom: 4px; margin-bottom: 4px;">
            ${stName} [${isFixed ? 'SABİT CORS' : 'ARAZİ NOKTASI'}]
          </div>
          <div><strong>Enlem / Boylam:</strong> ${latLng[0].toFixed(6)}&deg; / ${latLng[1].toFixed(6)}&deg;</div>
          <div><strong>Elipsoit Kot (H):</strong> ${dispH} m</div>
          <div><strong>TM Sağa (Y):</strong> ${dispY} m</div>
          <div><strong>TM Yukarı (X):</strong> ${dispX} m</div>
          <div><strong>Anten Modeli:</strong> ${escapeHtml(st.antenna?.model || '—')}</div>
          <div><strong>İndirgenmiş ARP:</strong> ${Number.isFinite(st.antenna?.correctedHeight) ? st.antenna.correctedHeight.toFixed(3) : '0.000'} m</div>
          ${st.semiMajor !== undefined ? `<div><strong>Hata Elipsi (95% a):</strong> ${st.semiMajor.toFixed(1)} mm</div>` : ''}
          ${st.sigmaH !== undefined ? `<div><strong>Düşey Hata (&plusmn;&sigma;):</strong> &plusmn;${st.sigmaH.toFixed(1)} mm</div>` : ''}
        </div>
      `);

      group.addLayer(marker);

      if (showErrorEllipses && st.semiMajor && st.semiMajor > 0.1) {
        const radiusMeters = (st.semiMajor / 1000.0) * 1200.0;
        const ellipseCircle = L.circle(latLng, {
          radius: Math.max(15, radiusMeters),
          color: '#0284c7',
          fillColor: '#38bdf8',
          fillOpacity: 0.18,
          weight: 1.5,
          dashArray: '3, 3',
        });
        group.addLayer(ellipseCircle);
      }
    });

    // Fit bounds automatically only when the set of station coordinates changes
    if (bounds.isValid() && lastFittedKeyRef.current !== stationBoundsKey) {
      lastFittedKeyRef.current = stationBoundsKey;
      map.invalidateSize({ animate: false });
      map.fitBounds(bounds, { padding: [44, 44], maxZoom: 15 });
    }
  }, [
    stations,
    baselines,
    loopClosures,
    stationEntries,
    stationBoundsKey,
    showErrorEllipses,
    showLoops,
    activeLoopId,
  ]);

  const handleFitBounds = () => {
    const map = mapInstanceRef.current;
    if (!map) return;
    const bounds = L.latLngBounds(stationEntries.map((e) => e.latLng));
    if (bounds.isValid()) {
      map.invalidateSize({ animate: false });
      map.fitBounds(bounds, { padding: [44, 44], maxZoom: 15 });
    }
  };

  return (
    <div className="space-y-3">
      {/* Map Control Bar */}
      <div
        className={
          embedded
            ? 'pb-3 border-b border-slate-100'
            : 'bg-white rounded-xl border border-slate-200 p-4'
        }
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs">
          {/* Legend */}
          <div className="flex items-center gap-x-4 gap-y-1.5 flex-wrap">
            <div className="flex items-center gap-1.5 font-medium text-slate-700">
              <span className="w-2.5 h-2.5 rounded-full bg-rose-600 shrink-0" />
              <span>Sabit CORS</span>
            </div>
            <div className="flex items-center gap-1.5 font-medium text-slate-700">
              <span className="w-2.5 h-2.5 rounded-full bg-sky-600 shrink-0" />
              <span>Arazi Noktası</span>
            </div>
            <div className="flex items-center gap-1.5 font-medium text-slate-700">
              <span className="w-4 h-0.5 bg-emerald-600 rounded shrink-0" />
              <span>Fix Baz (Q=1)</span>
            </div>
            <div className="flex items-center gap-1.5 font-medium text-slate-700">
              <span className="w-4 h-0.5 bg-amber-500 rounded shrink-0" />
              <span>Float Baz (Q=2)</span>
            </div>
          </div>

          {/* Map Layer Controls */}
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => setShowErrorEllipses((v) => !v)}
              className={`px-3 py-1.5 rounded-lg border font-semibold cursor-pointer transition flex items-center gap-1.5 ${
                showErrorEllipses
                  ? 'bg-sky-50 text-sky-700 border-sky-300'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
              <span>Hata Elipsleri ({showErrorEllipses ? 'Açık' : 'Kapalı'})</span>
            </button>

            {loopClosures.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setShowLoops((v) => !v);
                  if (!activeLoopId && loopClosures[0]) {
                    setActiveLoopId(loopClosures[0].id);
                  }
                }}
                className={`px-3 py-1.5 rounded-lg border font-semibold cursor-pointer transition flex items-center gap-1.5 ${
                  showLoops
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-300'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Döngü Poligonu ({showLoops ? 'Açık' : 'Kapalı'})</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleFitBounds}
              className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white font-semibold rounded-lg transition cursor-pointer flex items-center gap-1.5"
            >
              <Maximize2 className="w-3.5 h-3.5" />
              <span>Ağa Odaklan</span>
            </button>
          </div>
        </div>

        {/* Loop Selector bar if loop polygon active */}
        {showLoops && loopClosures.length > 0 && (
          <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center gap-2 overflow-x-auto text-xs">
            <span className="font-semibold text-slate-600 whitespace-nowrap">Vurgulanacak Döngü:</span>
            {loopClosures.map((l) => (
              <button
                key={l.id}
                type="button"
                onClick={() => setActiveLoopId(l.id)}
                className={`px-2.5 py-1 rounded-md font-mono text-[11px] whitespace-nowrap cursor-pointer transition border ${
                  activeLoopId === l.id
                    ? 'bg-sky-600 text-white border-sky-600 font-bold'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {l.name} ({l.totalMisclosure.toFixed(1)} mm)
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Leaflet Map Canvas */}
      <div className="rounded-lg border border-slate-200 overflow-hidden relative bg-slate-100">
        <div
          ref={mapContainerRef}
          className={`w-full z-10 ${embedded ? 'h-[480px]' : 'h-[600px]'}`}
        />

        {stationEntries.length === 0 && (
          <div className="absolute inset-0 z-20 bg-slate-900/20 flex items-center justify-center pointer-events-none">
            <div className="bg-white/95 rounded-xl border border-slate-200 p-6 max-w-md text-center space-y-2 pointer-events-auto">
              <div className="w-10 h-10 rounded-full bg-sky-100 text-sky-700 flex items-center justify-center mx-auto">
                <MapPin className="w-5 h-5" />
              </div>
              <h4 className="font-bold text-sm text-slate-800">Ağ Noktaları Bekleniyor</h4>
              <p className="text-xs text-slate-500 leading-relaxed">
                Haritada baz ve noktaları görüntülemek için{' '}
                <strong>Noktalar &amp; ANTEX</strong> sekmesinden RINEX dosyalarınızı yükleyin
                veya koordinat ekleyin.
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
