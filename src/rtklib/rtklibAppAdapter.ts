/**
 * Nirengi Hesabı uygulaması için RTKLIB adaptörü:
 * Station kayıtlarından baz işleri üretir, dosyaları OPFS'ten okur, RTKLIB worker'ında çözer
 * ve sonuçları uygulamanın BaselineVector tipine çevirir.
 *
 * Başarısız bazlar dengelemeye GİRMEZ; `failures` listesinde gerekçesiyle döner.
 */
import type { BaselineVector, Station } from '../types/gnss';
import { calculateRawCorrectedAntennaHeight } from '../utils/geodesy';
import { computeCommonOverlapMinutes } from '../utils/gnssQcGates';
import {
  getCachedFilesRecord,
  loadAtxFileFromOpfs,
  loadClkFileFromOpfs,
  loadRinexFileFromOpfs,
  loadSp3FileFromOpfs,
} from '../utils/opfsStorage';
import type { RtklibAntennaSetup, RtklibStaticOptions } from './rtklibConfig';
import type { RtklibBaselineSuccess } from './rtklibBaseline';
import { RtklibBatchProgress, solveBaselinesWithRtklib } from './rtklibClient';
import type { RtklibFileRef, RtklibJobSpec } from './rtklibProtocol';

export interface RtklibNetworkOptions extends RtklibStaticOptions {
  /** OPFS'e kaydedilmiş navigasyon dosyası adları (zorunlu, en az bir tane) */
  navFileNames: string[];
  /** OPFS'e kaydedilmiş SP3 dosya adları (isteğe bağlı ama önerilir) */
  sp3FileNames?: string[];
  /** OPFS'e kaydedilmiş IGS uydu saat (.CLK) dosya adları (SP3 ile birlikte önerilir) */
  clkFileNames?: string[];
  /** OPFS'e kaydedilmiş ANTEX dosya adı (igs20.atx önerilir) */
  atxFileName?: string;
  /** Ortak gözlem süresi bundan kısa olan çiftler için baz kurulmaz (dk). */
  minSessionMinutes?: number;
  allowMissingAntenna?: boolean;
  signal?: AbortSignal;
}

export interface RtklibNetworkFailure {
  id: string;
  fromId: string;
  toId: string;
  fromName: string;
  toName: string;
  error: string;
}

export interface RtklibNetworkResult {
  baselines: BaselineVector[];
  failures: RtklibNetworkFailure[];
  warnings: string[];
}

interface PlannedJob {
  id: string;
  from: Station;
  to: Station;
}

/** Ortak süresi yeterli tüm istasyon çiftleri; CORS uç "from" (referans) olur. */
export function planBaselinePairs(stations: Record<string, Station>, minSessionMinutes = 60): PlannedJob[] {
  const list = Object.values(stations).sort((a, b) => {
    const ca = a.type === 'CORS' ? 0 : 1;
    const cb = b.type === 'CORS' ? 0 : 1;
    return ca - cb || a.name.localeCompare(b.name);
  });
  const jobs: PlannedJob[] = [];
  let n = 1;
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      if (computeCommonOverlapMinutes(list[i], list[j]) < minSessionMinutes) continue;
      jobs.push({ id: `BASE_${String(n++).padStart(2, '0')}`, from: list[i], to: list[j] });
    }
  }
  return jobs;
}

function stationAntenna(st: Station): RtklibAntennaSetup {
  const ant = st.antenna;
  const isSlant = ant?.heightType === 'slant';
  const arp = calculateRawCorrectedAntennaHeight(
    ant?.heightType || 'vertical',
    ant?.measuredHeight || 0,
    ant?.radius || 0.08,
    isSlant ? ant?.verticalOffset || 0 : 0
  );
  // ANTEX adı: önce RINEX "ANT # / TYPE" (20 karakter), yoksa model alanı
  const type = (ant?.rawRinexModel && ant.rawRinexModel.trim()) ? ant.rawRinexModel : ant?.model || '';
  return { type, arpHeight: arp, deltaE: ant?.deltaE || 0, deltaN: ant?.deltaN || 0 };
}

const xyzOf = (st: Station): [number, number, number] | undefined =>
  Math.hypot(st.x || 0, st.y || 0, st.z || 0) > 6.0e6 ? [st.x, st.y, st.z] : undefined;

async function fileBytes(f: File | null): Promise<Uint8Array | null> {
  return f ? new Uint8Array(await f.arrayBuffer()) : null;
}

export function toBaselineVector(
  r: RtklibBaselineSuccess,
  fromId: string,
  toId: string,
  frequency: string,
  tide: boolean
): BaselineVector {
  return {
    id: r.id,
    fromId,
    toId,
    dX: r.dX,
    dY: r.dY,
    dZ: r.dZ,
    length: r.length,
    qxx: r.qxx,
    qyy: r.qyy,
    qzz: r.qzz,
    qxy: r.qxy,
    qyz: r.qyz,
    qzx: r.qzx,
    solutionType: r.status,
    ratio: r.ratio,
    rms: 0,
    durationMin: Math.round(r.durationMin * 10) / 10,
    satellites: r.maxSatellites,
    pdop: 0,
    orbitSource: r.settings.orbit,
    frequencyMode: `${frequency.toUpperCase()} · iyono=${r.settings.ionosphere} · tropo=${r.settings.troposphere}`,
    commonEpochs: r.epochs,
    tideCorrectionApplied: tide,
    diagnostics:
      `RTKLIB-EX 2.5.1 (WASM · combined) · ${r.status} · ratio=${r.ratio.toFixed(1)} · FIX epok oranı %${r.fixedEpochPct.toFixed(0)}` +
      (r.warnings.length ? ` · Uyarı: ${r.warnings.join(' ')}` : ''),
  };
}

export async function batchProcessNetworkBaselinesRtklib(
  stations: Record<string, Station>,
  opts: RtklibNetworkOptions,
  onProgress?: (p: RtklibBatchProgress & { fromName: string; toName: string }) => void
): Promise<RtklibNetworkResult> {
  const warnings: string[] = [];
  const planned = planBaselinePairs(stations, opts.minSessionMinutes ?? 60);
  if (planned.length === 0) return { baselines: [], failures: [], warnings: ['Ortak süresi yeterli istasyon çifti yok.'] };

  const files: Record<string, Uint8Array> = {};
  const cached = getCachedFilesRecord();

  // Gözlem dosyaları
  const obsRef: Record<string, RtklibFileRef> = {};
  const failures: RtklibNetworkFailure[] = [];
  for (const st of Object.values(stations)) {
    const key = st.opfsFileName || st.occupation?.fileName;
    if (!key) continue;
    const data = await fileBytes(cached[key] || (await loadRinexFileFromOpfs(key)));
    if (data) {
      files[`obs:${key}`] = data;
      obsRef[st.id] = { key: `obs:${key}`, name: key };
    }
  }

  // Navigasyon, SP3, ANTEX
  const nav: RtklibFileRef[] = [];
  for (const name of opts.navFileNames) {
    const data = await fileBytes(cached[name] || (await loadRinexFileFromOpfs(name)));
    if (data) {
      files[`nav:${name}`] = data;
      nav.push({ key: `nav:${name}`, name });
    } else warnings.push(`Navigasyon dosyası okunamadı: ${name}`);
  }
  if (nav.length === 0) throw new Error('RTKLIB için en az bir navigasyon (.nav/.yyn) dosyası gerekli.');

  const sp3: RtklibFileRef[] = [];
  for (const name of opts.sp3FileNames ?? []) {
    const data = await fileBytes(await loadSp3FileFromOpfs(name));
    if (data) {
      files[`sp3:${name}`] = data;
      sp3.push({ key: `sp3:${name}`, name });
    } else warnings.push(`SP3 dosyası okunamadı: ${name}`);
  }

  const clk: RtklibFileRef[] = [];
  for (const name of opts.clkFileNames ?? []) {
    const data = await fileBytes(await loadClkFileFromOpfs(name));
    if (data) {
      files[`clk:${name}`] = data;
      clk.push({ key: `clk:${name}`, name });
    } else warnings.push(`CLK dosyası okunamadı: ${name}`);
  }

  let antex: RtklibFileRef | undefined;
  if (opts.atxFileName) {
    const data = await fileBytes(await loadAtxFileFromOpfs(opts.atxFileName));
    if (data) {
      files['atx'] = data;
      antex = { key: 'atx', name: opts.atxFileName };
    } else warnings.push(`ANTEX dosyası okunamadı: ${opts.atxFileName}`);
  }

  const jobs: RtklibJobSpec[] = [];
  const meta = new Map<string, PlannedJob>();
  for (const p of planned) {
    const fromObs = obsRef[p.from.id];
    const toObs = obsRef[p.to.id];
    if (!fromObs || !toObs) {
      failures.push({
        id: p.id,
        fromId: p.from.id,
        toId: p.to.id,
        fromName: p.from.name,
        toName: p.to.name,
        error: `RINEX gözlem dosyası bulunamadı (${!fromObs ? p.from.name : p.to.name}).`,
      });
      continue;
    }
    meta.set(p.id, p);
    jobs.push({
      id: p.id,
      base: { name: p.from.name, obs: fromObs, antenna: stationAntenna(p.from), positionXyz: xyzOf(p.from) },
      rover: { name: p.to.name, obs: toObs, antenna: stationAntenna(p.to), positionXyz: xyzOf(p.to) },
      nav,
      sp3: sp3.length ? sp3 : undefined,
      clk: clk.length ? clk : undefined,
      antex,
      options: opts,
      allowMissingAntenna: opts.allowMissingAntenna,
    });
  }

  const results = await solveBaselinesWithRtklib(
    files,
    jobs,
    (prog) => {
      const p = meta.get(prog.id);
      onProgress?.({ ...prog, fromName: p?.from.name ?? '', toName: p?.to.name ?? '' });
    },
    opts.signal
  );

  const baselines: BaselineVector[] = [];
  for (const r of results) {
    const p = meta.get(r.id)!;
    if (r.ok) {
      baselines.push(toBaselineVector(r, p.from.id, p.to.id, opts.frequency ?? 'l1+l2', opts.solidEarthTide !== false));
      warnings.push(...r.warnings.map((w) => `${r.id}: ${w}`));
    } else {
      failures.push({ id: r.id, fromId: p.from.id, toId: p.to.id, fromName: p.from.name, toName: p.to.name, error: r.error });
    }
  }
  return { baselines, failures, warnings };
}
