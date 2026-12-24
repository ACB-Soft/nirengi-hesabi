import React, { useState, useMemo, useRef, useEffect } from 'react';
import { NoaaAntennaCalibration } from '../data/noaaAntcal';
import { Station } from '../types/gnss';
import {
  getAllKnownAntennas,
  getCustomAntennaCatalog,
  getHiddenBuiltinAntennas,
  importAtxFilesToCatalogAndStations,
  BatchAtxImportResult,
  saveOrUpdateAntennaInCatalog,
  deleteAntennaFromCatalog,
  restoreHiddenBuiltinAntennas,
  formatAntexModel20,
} from '../utils/antennaCatalogManager';
import {
  Sliders,
  Plus,
  Upload,
  Search,
  Pencil,
  Trash2,
  X,
  Save,
  RotateCcw,
  Check,
  ArrowRight,
} from 'lucide-react';

interface HomeAntennaCatalogSectionProps {
  onShowToast?: (msg: string) => void;
  stations?: Record<string, Station>;
  onAfterAtxImport?: (result: BatchAtxImportResult) => void;
}

export interface AntennaCatalogModalProps {
  isOpen: boolean;
  onClose: () => void;
  onShowToast?: (msg: string) => void;
  /** Optional: when assigning an antenna to a specific station from StationsAntennaTab */
  assignTargetStation?: Station | null;
  onSelectAntennaForStation?: (ant: NoaaAntennaCalibration) => void;
  stations?: Record<string, Station>;
  onAfterAtxImport?: (result: BatchAtxImportResult) => void;
}

interface AntennaFormState {
  modelCode: string;
  radome: string;
  displayName: string;
  manufacturer: string;
  category: NoaaAntennaCalibration['category'];
  radius: string;
  verticalOffset: string;
  l1n: string;
  l1e: string;
  l1u: string;
  l2n: string;
  l2e: string;
  l2u: string;
  pcvText: string;
}

const DEFAULT_PCV = [0.0, 0.5, 1.2, 2.2, 3.5, 5.0, 6.8];

function splitAntexModel(model20: string, fallbackRadome = 'NONE'): { modelCode: string; radome: string } {
  if (model20.length >= 20) {
    const m = model20.substring(0, 16).trim();
    const r = model20.substring(16, 20).trim() || fallbackRadome || 'NONE';
    return { modelCode: m, radome: r };
  }
  const tokens = model20.trim().split(/\s+/);
  if (tokens.length >= 2) {
    const r = tokens[tokens.length - 1];
    const m = tokens.slice(0, tokens.length - 1).join(' ');
    return { modelCode: m, radome: r };
  }
  return { modelCode: model20.trim(), radome: fallbackRadome || 'NONE' };
}

function createEmptyForm(): AntennaFormState {
  return {
    modelCode: '',
    radome: 'NONE',
    displayName: '',
    manufacturer: '',
    category: 'Rover / SmartAntenna',
    radius: '0.080',
    verticalOffset: '0.000',
    l1n: '0.00',
    l1e: '0.00',
    l1u: '75.00',
    l2n: '0.00',
    l2e: '0.00',
    l2u: '73.50',
    pcvText: DEFAULT_PCV.join(', '),
  };
}

function createFormFromAntenna(ant: NoaaAntennaCalibration): AntennaFormState {
  const { modelCode, radome } = splitAntexModel(ant.model, ant.radome);
  const pcvArr = ant.pcvZenith && ant.pcvZenith.length > 0 ? ant.pcvZenith : DEFAULT_PCV;
  return {
    modelCode,
    radome,
    displayName: ant.displayName || '',
    manufacturer: ant.manufacturer || '',
    category: ant.category || 'Rover / SmartAntenna',
    radius: (ant.radius ?? 0.08).toFixed(3),
    verticalOffset: (ant.verticalOffset ?? 0).toFixed(3),
    l1n: (ant.pcoL1?.n ?? 0).toFixed(2),
    l1e: (ant.pcoL1?.e ?? 0).toFixed(2),
    l1u: (ant.pcoL1?.u ?? 0).toFixed(2),
    l2n: (ant.pcoL2?.n ?? 0).toFixed(2),
    l2e: (ant.pcoL2?.e ?? 0).toFixed(2),
    l2u: (ant.pcoL2?.u ?? 0).toFixed(2),
    pcvText: pcvArr.map((v) => v.toFixed(1)).join(', '),
  };
}

export const AntennaCatalogModal: React.FC<AntennaCatalogModalProps> = ({
  isOpen,
  onClose,
  onShowToast,
  assignTargetStation = null,
  onSelectAntennaForStation,
  stations = {},
  onAfterAtxImport,
}) => {
  const [catalogVersion, setCatalogVersion] = useState(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [manufacturerFilter, setManufacturerFilter] = useState('ALL');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [sourceFilter, setSourceFilter] = useState<'ALL' | 'CUSTOM' | 'BUILTIN'>('ALL');

  const [isFormModalOpen, setIsFormModalOpen] = useState(false);
  const [editingOriginalKey, setEditingOriginalKey] = useState<string | null>(null);
  const [formState, setFormState] = useState<AntennaFormState>(createEmptyForm);
  const [formError, setFormError] = useState<string | null>(null);

  const [confirmDeleteKey, setConfirmDeleteKey] = useState<string | null>(null);
  const atxInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setConfirmDeleteKey(null);
    if (assignTargetStation?.antenna?.model) {
      setSearchQuery(assignTargetStation.antenna.model.trim());
    } else if (!assignTargetStation) {
      setSearchQuery('');
    }
  }, [isOpen, assignTargetStation?.id]);

  const allAntennas = useMemo(() => {
    void catalogVersion;
    return getAllKnownAntennas();
  }, [catalogVersion]);

  const customKeySet = useMemo(() => {
    void catalogVersion;
    return new Set(getCustomAntennaCatalog().map((c) => c.model.trim().toUpperCase()));
  }, [catalogVersion]);

  const hiddenBuiltinCount = useMemo(() => {
    void catalogVersion;
    return getHiddenBuiltinAntennas().length;
  }, [catalogVersion]);

  const manufacturers = useMemo(() => {
    return Array.from(new Set(allAntennas.map((a) => a.manufacturer).filter(Boolean))).sort();
  }, [allAntennas]);

  const filteredAntennas = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allAntennas.filter((ant) => {
      const key = ant.model.trim().toUpperCase();
      const isCustom = customKeySet.has(key);
      if (sourceFilter === 'CUSTOM' && !isCustom) return false;
      if (sourceFilter === 'BUILTIN' && isCustom) return false;
      if (manufacturerFilter !== 'ALL' && ant.manufacturer !== manufacturerFilter) return false;
      if (categoryFilter !== 'ALL' && ant.category !== categoryFilter) return false;
      if (q) {
        const hay = `${ant.model} ${ant.displayName} ${ant.manufacturer} ${ant.radome}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allAntennas, customKeySet, searchQuery, manufacturerFilter, categoryFilter, sourceFilter]);

  const handleOpenAddModal = () => {
    setEditingOriginalKey(null);
    setFormState(createEmptyForm());
    setFormError(null);
    setIsFormModalOpen(true);
  };

  const handleOpenEditModal = (ant: NoaaAntennaCalibration) => {
    setEditingOriginalKey(ant.model);
    setFormState(createFormFromAntenna(ant));
    setFormError(null);
    setIsFormModalOpen(true);
  };

  const handleSaveForm = () => {
    const cleanCode = formState.modelCode.trim().toUpperCase();
    if (!cleanCode) {
      setFormError('Anten model kodu zorunludur (ör. TRM59800.00 veya CHCI83).');
      return;
    }

    const cleanRadome = (formState.radome.trim().toUpperCase() || 'NONE').slice(0, 4);
    const formattedModel = formatAntexModel20(cleanCode, cleanRadome);
    const cleanMfg = formState.manufacturer.trim() || 'Özel / Kullanıcı';
    const cleanDisplayName =
      formState.displayName.trim() || `${cleanMfg} ${cleanCode.slice(0, 16)} [${cleanRadome}]`;

    const parseNum = (val: string, fallback = 0): number => {
      const n = parseFloat(val.replace(',', '.'));
      return Number.isFinite(n) ? n : fallback;
    };

    const parsedPcv = formState.pcvText
      .split(/[\s,;]+/)
      .map((s) => parseFloat(s.replace(',', '.')))
      .filter((n) => Number.isFinite(n));

    const pcvZenith =
      parsedPcv.length >= 2
        ? parsedPcv
        : [...DEFAULT_PCV];

    const existingAnt = editingOriginalKey
      ? allAntennas.find((a) => a.model.trim().toUpperCase() === editingOriginalKey.trim().toUpperCase())
      : undefined;

    const record: NoaaAntennaCalibration = {
      model: formattedModel,
      displayName: cleanDisplayName,
      manufacturer: cleanMfg,
      radome: cleanRadome,
      category: formState.category,
      radius: Math.max(0, parseNum(formState.radius, 0.08)),
      verticalOffset: parseNum(formState.verticalOffset, 0),
      pcoL1: {
        n: parseNum(formState.l1n, 0),
        e: parseNum(formState.l1e, 0),
        u: parseNum(formState.l1u, 0),
      },
      pcoL2: {
        n: parseNum(formState.l2n, 0),
        e: parseNum(formState.l2e, 0),
        u: parseNum(formState.l2u, 0),
      },
      pcvZenith,
      ...(existingAnt?.pcvL2Zenith ? { pcvL2Zenith: existingAnt.pcvL2Zenith } : {}),
    };

    saveOrUpdateAntennaInCatalog(record, editingOriginalKey || undefined);
    setCatalogVersion((v) => v + 1);
    setIsFormModalOpen(false);
    onShowToast?.(
      editingOriginalKey
        ? `"${cleanDisplayName}" anten kalibrasyon kaydı güncellendi.`
        : `"${cleanDisplayName}" ATX anten kataloğuna eklendi.`
    );
  };

  const handleConfirmDelete = (ant: NoaaAntennaCalibration) => {
    deleteAntennaFromCatalog(ant.model);
    setConfirmDeleteKey(null);
    setCatalogVersion((v) => v + 1);
    onShowToast?.(`"${ant.displayName}" anteni katalogdan kaldırıldı.`);
  };

  const handleRestoreDefaults = () => {
    restoreHiddenBuiltinAntennas();
    setCatalogVersion((v) => v + 1);
    onShowToast?.('Silinen yerleşik NOAA / IGS anten kayıtları geri yüklendi.');
  };

  const handleAtxFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFiles = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (selectedFiles.length === 0) return;

    const result = await importAtxFilesToCatalogAndStations(selectedFiles, stations, {
      targetStationId: assignTargetStation?.id,
    });

    if (result.parsedAntennas.length === 0) {
      onShowToast?.('Seçilen dosyada geçerli ANTEX (.atx) anten kaydı bulunamadı.');
      return;
    }

    setCatalogVersion((v) => v + 1);
    onAfterAtxImport?.(result);
    onShowToast?.(
      `ATX içe aktarma tamamlandı: ${result.catalogStats.added} yeni anten eklendi, ${result.catalogStats.updated} anten güncellendi.`
    );
  };

  const previewModel20 = formatAntexModel20(formState.modelCode, formState.radome);

  if (!isOpen) return null;

  return (
    <>
      {/* Main ATX Antenna Catalog Modal */}
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-3 sm:p-4"
        onClick={onClose}
      >
        <div
          className="bg-white rounded-2xl shadow-2xl max-w-5xl w-full max-h-[90vh] flex flex-col overflow-hidden animate-in fade-in duration-150"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Hidden ATX file input */}
          <input
            ref={atxInputRef}
            type="file"
            accept=".atx,.txt,.atx.gz,.ATX,.TXT"
            multiple
            onChange={handleAtxFileUpload}
            className="hidden"
          />

          {/* Modal Header */}
          <div className="shrink-0 p-4 sm:p-5 border-b border-slate-200 bg-slate-900 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <Sliders className="w-4 h-4 text-sky-400 shrink-0" />
                <h3 className="font-bold text-sm sm:text-base truncate">
                  ATX Anten Kalibrasyon Kataloğu
                </h3>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400 mt-1">
                <span>
                  {assignTargetStation
                    ? `Seçilen Nokta: ${assignTargetStation.name} · Resmi NOAA / IGS & Özel ATX Parametreleri`
                    : 'IGS / NOAA ANTEX 1.4 faz merkezi (PCO / PCV) ve geometri veritabanı'}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums text-slate-200">
                  {allAntennas.length} Model
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums text-slate-200">
                  {customKeySet.size} Özel / Düzenlenen
                </span>
              </div>
            </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {hiddenBuiltinCount > 0 && (
                  <button
                    type="button"
                    onClick={handleRestoreDefaults}
                    className="px-2.5 py-1.5 text-xs font-semibold text-slate-200 bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded-lg transition cursor-pointer flex items-center gap-1.5"
                    title="Silinen yerleşik NOAA/IGS modellerini geri yükler"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Geri Yükle ({hiddenBuiltinCount})</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => atxInputRef.current?.click()}
                  className="px-3 py-1.5 text-xs font-bold text-slate-100 bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded-lg transition cursor-pointer flex items-center gap-1.5"
                >
                  <Upload className="w-3.5 h-3.5 text-sky-400" />
                  <span>.ATX Yükle</span>
                </button>
                <button
                  type="button"
                  onClick={handleOpenAddModal}
                  className="px-3.5 py-1.5 text-xs font-bold text-white bg-sky-600 hover:bg-sky-500 rounded-lg transition cursor-pointer flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Yeni Anten Ekle</span>
                </button>
                <button
                  type="button"
                  aria-label="Kapat"
                  onClick={onClose}
                  className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Filters */}
            <div className="shrink-0 p-4 border-b border-slate-200 bg-slate-50">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    placeholder="Model, ad veya marka ara..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="w-full pl-8 pr-3 py-2 border border-slate-300 rounded-lg text-xs bg-white text-slate-800 focus:outline-hidden focus:ring-2 focus:ring-sky-500"
                  />
                </div>

                <select
                  value={manufacturerFilter}
                  onChange={(e) => setManufacturerFilter(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs bg-white font-medium text-slate-800"
                >
                  <option value="ALL">Tüm Markalar ({allAntennas.length})</option>
                  {manufacturers.map((m) => (
                    <option key={m} value={m}>
                      {m} ({allAntennas.filter((a) => a.manufacturer === m).length})
                    </option>
                  ))}
                </select>

                <select
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs bg-white font-medium text-slate-800"
                >
                  <option value="ALL">Tüm Anten Tipleri</option>
                  <option value="CORS / Choke Ring">CORS / Choke Ring</option>
                  <option value="Geodetic Base">Jeodezik Sabit (Base)</option>
                  <option value="Rover / SmartAntenna">Gezici / SmartAntenna (Rover)</option>
                </select>

                <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg text-xs">
                  <button
                    type="button"
                    onClick={() => setSourceFilter('ALL')}
                    className={`flex-1 py-1 px-2 rounded-md font-semibold transition cursor-pointer ${
                      sourceFilter === 'ALL'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Tümü
                  </button>
                  <button
                    type="button"
                    onClick={() => setSourceFilter('CUSTOM')}
                    className={`flex-1 py-1 px-2 rounded-md font-semibold transition cursor-pointer ${
                      sourceFilter === 'CUSTOM'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Özel ({customKeySet.size})
                  </button>
                  <button
                    type="button"
                    onClick={() => setSourceFilter('BUILTIN')}
                    className={`flex-1 py-1 px-2 rounded-md font-semibold transition cursor-pointer ${
                      sourceFilter === 'BUILTIN'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Yerleşik
                  </button>
                </div>
              </div>
            </div>

            {/* Catalog Table Body */}
            <div className="flex-1 min-h-0 overflow-auto custom-scrollbar">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-50 text-slate-700 font-semibold border-b border-slate-200 sticky top-0 z-10">
                  <tr>
                    <th className="py-2.5 px-3">Anten Modeli / Adı</th>
                    <th className="py-2.5 px-3">Marka &amp; Tip</th>
                    <th className="py-2.5 px-3 text-right">R / Δh (m)</th>
                    <th className="py-2.5 px-3 text-right">L1 PCO (N / E / U mm)</th>
                    <th className="py-2.5 px-3 text-right">L2 PCO (N / E / U mm)</th>
                    <th className="py-2.5 px-3 text-center">Kaynak</th>
                    <th className="py-2.5 px-3 text-right">İşlem</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredAntennas.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-12 text-center text-slate-400 text-xs">
                        Arama kriterlerine uygun anten modeli bulunamadı. &quot;Yeni Anten Ekle&quot; veya &quot;.ATX Yükle&quot; ile ekleyebilirsiniz.
                      </td>
                    </tr>
                  ) : (
                    filteredAntennas.map((ant) => {
                      const normKey = ant.model.trim().toUpperCase();
                      const isCustom = customKeySet.has(normKey);
                      const isDeleting = confirmDeleteKey === normKey;
                      const isAssignedToStation =
                        !!assignTargetStation?.antenna?.model &&
                        assignTargetStation.antenna.model.trim().toUpperCase() === normKey;

                      return (
                        <tr
                          key={ant.model}
                          className={`hover:bg-slate-50/80 transition ${
                            isDeleting
                              ? 'bg-rose-50/70'
                              : isAssignedToStation
                              ? 'bg-sky-50/80'
                              : ''
                          }`}
                        >
                          <td className="py-2.5 px-3">
                            <div className="font-mono font-bold text-slate-900 whitespace-pre">
                              {ant.model}
                            </div>
                            <div className="text-[11px] text-slate-600 mt-0.5 max-w-xs truncate" title={ant.displayName}>
                              {ant.displayName}
                            </div>
                          </td>

                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <div className="font-semibold text-slate-800">{ant.manufacturer}</div>
                            <div className="text-[11px] text-slate-500">{ant.category}</div>
                          </td>

                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                            {(ant.radius ?? 0).toFixed(3)} / {(ant.verticalOffset ?? 0).toFixed(3)}
                          </td>

                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-sky-900 whitespace-nowrap">
                            {(ant.pcoL1?.n ?? 0).toFixed(1)} / {(ant.pcoL1?.e ?? 0).toFixed(1)} /{' '}
                            <strong>{(ant.pcoL1?.u ?? 0).toFixed(1)}</strong>
                          </td>

                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-indigo-900 whitespace-nowrap">
                            {(ant.pcoL2?.n ?? 0).toFixed(1)} / {(ant.pcoL2?.e ?? 0).toFixed(1)} /{' '}
                            <strong>{(ant.pcoL2?.u ?? 0).toFixed(1)}</strong>
                          </td>

                          <td className="py-2.5 px-3 text-center whitespace-nowrap">
                            <span
                              className={`text-[11px] font-semibold ${
                                isCustom ? 'text-indigo-700' : 'text-slate-500'
                              }`}
                            >
                              {isCustom ? 'Özel / Düzenlenen' : 'Yerleşik'}
                            </span>
                          </td>

                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            {isDeleting ? (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteKey(null)}
                                  className="px-2 py-1 text-[11px] font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded cursor-pointer"
                                >
                                  Vazgeç
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleConfirmDelete(ant)}
                                  className="px-2 py-1 text-[11px] font-bold text-white bg-rose-600 hover:bg-rose-700 rounded cursor-pointer flex items-center gap-1"
                                >
                                  <Check className="w-3 h-3" />
                                  <span>Sil</span>
                                </button>
                              </div>
                            ) : (
                              <div className="inline-flex items-center gap-1">
                                {assignTargetStation && onSelectAntennaForStation && (
                                  isAssignedToStation ? (
                                    <span className="px-2.5 py-1 bg-emerald-100 text-emerald-800 font-bold text-[11px] rounded-lg inline-flex items-center gap-1 border border-emerald-300 mr-1">
                                      <Check className="w-3 h-3" />
                                      <span>Mevcut</span>
                                    </span>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        onSelectAntennaForStation(ant);
                                        onClose();
                                      }}
                                      className="px-2.5 py-1 bg-sky-600 hover:bg-sky-700 text-white font-bold text-[11px] rounded-lg shadow-2xs cursor-pointer transition mr-1"
                                    >
                                      Noktaya Ata
                                    </button>
                                  )
                                )}
                                <button
                                  type="button"
                                  onClick={() => handleOpenEditModal(ant)}
                                  className="p-1.5 text-slate-500 hover:text-sky-700 hover:bg-sky-50 rounded-lg transition cursor-pointer"
                                  title="Anten parametrelerini düzenle"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteKey(normKey)}
                                  className="p-1.5 text-slate-500 hover:text-rose-700 hover:bg-rose-50 rounded-lg transition cursor-pointer"
                                  title="Anteni katalogdan sil"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Modal Footer */}
            <div className="shrink-0 p-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-xs text-slate-500">
              <span>
                Gösterilen: <strong className="text-slate-800">{filteredAntennas.length}</strong> / {allAntennas.length} anten modeli
              </span>
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-1.5 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-100 font-semibold cursor-pointer"
              >
                Kapat
              </button>
            </div>
          </div>
        </div>

      {/* Add / Edit Antenna Modal */}
      {isFormModalOpen && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/65 backdrop-blur-xs p-3 sm:p-4"
          onClick={() => setIsFormModalOpen(false)}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden animate-in fade-in duration-150"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="shrink-0 p-4 sm:p-5 border-b border-slate-200 bg-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2 min-w-0">
                <Sliders className="w-4 h-4 text-sky-400 shrink-0" />
                <h3 className="font-bold text-sm sm:text-base truncate">
                  {editingOriginalKey ? 'ATX Anten Kaydını Düzenle' : 'Yeni ATX Anten Ekle'}
                </h3>
              </div>
              <button
                type="button"
                aria-label="Kapat"
                onClick={() => setIsFormModalOpen(false)}
                className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 space-y-4 text-xs">
              {formError && (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-300 text-rose-900 font-semibold">
                  {formError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-slate-700 font-bold mb-1">
                    IGS / RINEX Model Kodu <span className="text-rose-600">*</span>
                  </label>
                  <input
                    type="text"
                    maxLength={16}
                    placeholder="Örn: TRM59800.00 veya CHCI83"
                    value={formState.modelCode}
                    onChange={(e) =>
                      setFormState((s) => ({ ...s, modelCode: e.target.value.toUpperCase() }))
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono font-bold text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-bold mb-1">Radome (4 Karakter)</label>
                  <input
                    type="text"
                    maxLength={4}
                    placeholder="NONE"
                    value={formState.radome}
                    onChange={(e) =>
                      setFormState((s) => ({ ...s, radome: e.target.value.toUpperCase() }))
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono font-bold text-slate-900"
                  />
                </div>
              </div>

              <div className="text-[11px] text-slate-500 font-mono">
                20 Karakter ANTEX Anahtarı:{' '}
                <strong className="text-slate-800 whitespace-pre bg-slate-100 px-2 py-0.5 rounded">
                  &quot;{previewModel20}&quot;
                </strong>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-slate-700 font-bold mb-1">Marka / Üretici</label>
                  <input
                    type="text"
                    placeholder="Örn: Trimble, Leica, CHCNAV"
                    value={formState.manufacturer}
                    onChange={(e) => setFormState((s) => ({ ...s, manufacturer: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-bold mb-1">Anten Tipi</label>
                  <select
                    value={formState.category}
                    onChange={(e) =>
                      setFormState((s) => ({
                        ...s,
                        category: e.target.value as NoaaAntennaCalibration['category'],
                      }))
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white text-slate-900 font-medium"
                  >
                    <option value="CORS / Choke Ring">CORS / Choke Ring</option>
                    <option value="Geodetic Base">Jeodezik Sabit (Base)</option>
                    <option value="Rover / SmartAntenna">Gezici / SmartAntenna (Rover)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-slate-700 font-bold mb-1">Görünen Ad</label>
                  <input
                    type="text"
                    placeholder="Örn: Trimble R12i GNSS"
                    value={formState.displayName}
                    onChange={(e) => setFormState((s) => ({ ...s, displayName: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg text-slate-900"
                  />
                </div>
              </div>

              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5">
                <div className="font-bold text-slate-800">
                  Fiziksel Anten Geometrisi (Eğik &rarr; Düşey ARP İndirgemesi)
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-slate-600 font-semibold mb-1">
                      Anten Yarıçapı R (m)
                    </label>
                    <input
                      type="number"
                      step="0.001"
                      value={formState.radius}
                      onChange={(e) => setFormState((s) => ({ ...s, radius: e.target.value }))}
                      className="w-full px-3 py-1.5 border border-slate-300 rounded-lg font-mono tabular-nums font-bold text-slate-900 bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-600 font-semibold mb-1">
                      Çentik Düşey Ofseti Δh (m)
                    </label>
                    <input
                      type="number"
                      step="0.001"
                      value={formState.verticalOffset}
                      onChange={(e) =>
                        setFormState((s) => ({ ...s, verticalOffset: e.target.value }))
                      }
                      className="w-full px-3 py-1.5 border border-slate-300 rounded-lg font-mono tabular-nums font-bold text-slate-900 bg-white"
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3.5 bg-sky-50/60 border border-sky-200 rounded-xl space-y-2">
                  <div className="font-bold text-sky-950">L1 (G01) PCO Ofsetleri (mm)</div>
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-0.5">
                        Kuzey (N)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        value={formState.l1n}
                        onChange={(e) => setFormState((s) => ({ ...s, l1n: e.target.value }))}
                        className="w-full px-2 py-1.5 border border-slate-300 rounded font-mono tabular-nums font-bold bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-0.5">
                        Doğu (E)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        value={formState.l1e}
                        onChange={(e) => setFormState((s) => ({ ...s, l1e: e.target.value }))}
                        className="w-full px-2 py-1.5 border border-slate-300 rounded font-mono tabular-nums font-bold bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-0.5">
                        Yukarı (U)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        value={formState.l1u}
                        onChange={(e) => setFormState((s) => ({ ...s, l1u: e.target.value }))}
                        className="w-full px-2 py-1.5 border border-slate-300 rounded font-mono tabular-nums font-bold bg-white"
                      />
                    </div>
                  </div>
                </div>

                <div className="p-3.5 bg-indigo-50/60 border border-indigo-200 rounded-xl space-y-2">
                  <div className="font-bold text-indigo-950">L2 (G02) PCO Ofsetleri (mm)</div>
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-0.5">
                        Kuzey (N)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        value={formState.l2n}
                        onChange={(e) => setFormState((s) => ({ ...s, l2n: e.target.value }))}
                        className="w-full px-2 py-1.5 border border-slate-300 rounded font-mono tabular-nums font-bold bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-0.5">
                        Doğu (E)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        value={formState.l2e}
                        onChange={(e) => setFormState((s) => ({ ...s, l2e: e.target.value }))}
                        className="w-full px-2 py-1.5 border border-slate-300 rounded font-mono tabular-nums font-bold bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-0.5">
                        Yukarı (U)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        value={formState.l2u}
                        onChange={(e) => setFormState((s) => ({ ...s, l2u: e.target.value }))}
                        className="w-full px-2 py-1.5 border border-slate-300 rounded font-mono tabular-nums font-bold bg-white"
                      />
                    </div>
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-slate-700 font-bold mb-1">
                  PCV Zenit Değişimi [0°, 15°, 30°, 45°, 60°, 75°, 90°] (mm)
                </label>
                <input
                  type="text"
                  value={formState.pcvText}
                  onChange={(e) => setFormState((s) => ({ ...s, pcvText: e.target.value }))}
                  placeholder="0.0, 0.5, 1.2, 2.2, 3.5, 5.0, 6.8"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono text-slate-900"
                />
              </div>
            </div>

            {/* Modal Footer */}
            <div className="shrink-0 p-4 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsFormModalOpen(false)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-100 font-semibold cursor-pointer"
              >
                İptal
              </button>
              <button
                type="button"
                onClick={handleSaveForm}
                className="px-5 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white font-bold shadow-sm transition cursor-pointer flex items-center gap-1.5"
              >
                <Save className="w-4 h-4" />
                <span>{editingOriginalKey ? 'Değişiklikleri Kaydet' : 'Kataloğa Ekle'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export const HomeAntennaCatalogSection: React.FC<HomeAntennaCatalogSectionProps> = ({
  onShowToast,
  stations,
  onAfterAtxImport,
}) => {
  const [isCatalogModalOpen, setIsCatalogModalOpen] = useState(false);
  const [catalogVersion, setCatalogVersion] = useState(0);
  const modelCount = useMemo(() => {
    void catalogVersion;
    return getAllKnownAntennas().length;
  }, [catalogVersion, isCatalogModalOpen]);

  return (
    <>
      <div className="flex justify-start">
        <button
          type="button"
          onClick={() => setIsCatalogModalOpen(true)}
          className="px-4 py-2.5 bg-white hover:bg-slate-50 border border-slate-300 hover:border-sky-500 text-slate-800 rounded-xl shadow-xs transition cursor-pointer inline-flex items-center gap-2.5 text-xs font-bold"
        >
          <Sliders className="w-4 h-4 text-sky-600 shrink-0" />
          <span>ATX Anten Kataloğu</span>
          <span className="text-slate-400 font-normal" aria-hidden="true">·</span>
          <span className="font-mono tabular-nums text-slate-500 font-semibold">
            {modelCount} Model
          </span>
          <ArrowRight className="w-3.5 h-3.5 text-slate-400 ml-0.5" />
        </button>
      </div>

      <AntennaCatalogModal
        isOpen={isCatalogModalOpen}
        onClose={() => setIsCatalogModalOpen(false)}
        onShowToast={onShowToast}
        stations={stations}
        onAfterAtxImport={(res) => {
          setCatalogVersion((v) => v + 1);
          onAfterAtxImport?.(res);
        }}
      />
    </>
  );
};
