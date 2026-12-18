/**
 * Tek bir statik GNSS bazının RTKLIB (WASM) ile çözümü.
 * Çıktı: marker -> marker baz vektörü (ECEF, rover − base) ve 3x3 kovaryans.
 */
import { RTKLIB_IO_DIR, runRnx2rtkp } from './wasiRunner';
import {
  RtklibAntennaSetup,
  RtklibStaticOptions,
  ResolvedRtklibSettings,
  buildRtklibStaticConfig,
} from './rtklibConfig';
import { posTimeToSeconds, summarizePos } from './rtklibPos';

export interface RtklibNamedFile {
  name: string;
  data: Uint8Array;
}

export interface RtklibStationInput {
  name: string;
  obs: RtklibNamedFile;
  antenna: RtklibAntennaSetup;
  /** Marker ECEF koordinatı. Verilmezse RINEX başlığındaki APPROX POSITION XYZ kullanılır. */
  positionXyz?: [number, number, number];
}

export interface RtklibBaselineInput {
  id: string;
  /** Referans (sabit) uç: baz vektörü base -> rover yönündedir. */
  base: RtklibStationInput;
  rover: RtklibStationInput;
  /** Yayın efemerisi dosyaları (.nav/.yyn/.yyg/.rnx). SP3 kullanılsa da en az biri gerekir. */
  nav: RtklibNamedFile[];
  /** IGS hassas yörünge (.sp3) ve isteğe bağlı saat (.clk) dosyaları. */
  sp3?: RtklibNamedFile[];
  clk?: RtklibNamedFile[];
  /** ANTEX (.atx) içeriği; igs20.atx ya da projeye ait antenleri içeren bir kesit. */
  antex?: RtklibNamedFile;
  options?: RtklibStaticOptions;
  /** true ise ATX'te bulunmayan anten için yalnızca ARP yüksekliği uygulanır (önerilmez). */
  allowMissingAntenna?: boolean;
}

export interface RtklibBaselineSuccess {
  ok: true;
  id: string;
  dX: number;
  dY: number;
  dZ: number;
  length: number;
  qxx: number;
  qyy: number;
  qzz: number;
  qxy: number;
  qyz: number;
  qzx: number;
  status: 'FIX' | 'FLOAT';
  /** RTKLIB'in son epoktaki doğrulama oranı (ratio). */
  ratio: number;
  /** Çözüm epoklarından FIX olanların yüzdesi. */
  fixedEpochPct: number;
  epochs: number;
  durationMin: number;
  maxSatellites: number;
  roverXyz: [number, number, number];
  baseXyz: [number, number, number];
  settings: ResolvedRtklibSettings & { orbit: 'SP3' | 'NAV'; config: string };
  warnings: string[];
  log: string[];
}

export interface RtklibBaselineFailure {
  ok: false;
  id: string;
  error: string;
  warnings: string[];
  log: string[];
}

export type RtklibBaselineResult = RtklibBaselineSuccess | RtklibBaselineFailure;

export interface RtklibProgress {
  id: string;
  time: string; // işlenen son epok (GPST)
  q: number;
}

// ---------------------------------------------------------------------------
// Yardımcılar
// ---------------------------------------------------------------------------

const textDec = new TextDecoder('latin1');

/** "TRM59800.00 NONE" / "TRM59800.00" -> ANTEX 20 karakter biçimi */
export function normalizeAntexType(model: string | undefined | null): string {
  const raw = (model ?? '').replace(/\s+$/, '');
  if (!raw.trim()) return '';
  if (raw.length > 16) {
    const ant = raw.slice(0, 16).trimEnd();
    const radome = raw.slice(16).trim() || 'NONE';
    return ant.padEnd(16, ' ') + radome.padEnd(4, ' ').slice(0, 4);
  }
  const parts = raw.trim().split(/\s+/);
  const ant = parts[0];
  const radome = parts.length > 1 ? parts[parts.length - 1] : 'NONE';
  return ant.padEnd(16, ' ') + radome.padEnd(4, ' ').slice(0, 4);
}

export function listAntexTypes(atx: Uint8Array | string): Set<string> {
  const text = typeof atx === 'string' ? atx : textDec.decode(atx);
  const set = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    if (line.length >= 80 && line.slice(60).startsWith('TYPE / SERIAL NO')) {
      set.add(line.slice(0, 20));
    }
  }
  return set;
}

export interface RinexObsHeaderInfo {
  version: string;
  isCompact: boolean;
  approxXyz?: [number, number, number];
  antennaType?: string;
  deltaHEN?: [number, number, number];
  markerName?: string;
}

export function readRinexObsHeader(data: Uint8Array): RinexObsHeaderInfo {
  const head = textDec.decode(data.subarray(0, Math.min(data.byteLength, 64 * 1024)));
  const info: RinexObsHeaderInfo = { version: '', isCompact: false };
  for (const line of head.split(/\r?\n/)) {
    const label = line.slice(60).trim();
    if (label.startsWith('CRINEX VERS')) info.isCompact = true;
    else if (label.startsWith('RINEX VERSION / TYPE')) info.version = line.slice(0, 9).trim();
    else if (label.startsWith('APPROX POSITION XYZ')) {
      const v = line.slice(0, 60).trim().split(/\s+/).map(Number);
      if (v.length >= 3 && v.every(Number.isFinite)) info.approxXyz = [v[0], v[1], v[2]];
    } else if (label.startsWith('ANT # / TYPE')) info.antennaType = line.slice(20, 40);
    else if (label.startsWith('ANTENNA: DELTA H/E/N')) {
      const v = line.slice(0, 60).trim().split(/\s+/).map(Number);
      if (v.length >= 3) info.deltaHEN = [v[0], v[1], v[2]];
    } else if (label.startsWith('MARKER NAME')) info.markerName = line.slice(0, 60).trim();
    else if (label.startsWith('END OF HEADER')) break;
  }
  return info;
}

/** gzip (.gz) dosyaları açılır; Unix compress (.Z) ve Hatanaka (CRX) için anlaşılır hata verir. */
export async function ensurePlainText(file: RtklibNamedFile): Promise<RtklibNamedFile> {
  const d = file.data;
  if (d.byteLength >= 2 && d[0] === 0x1f && d[1] === 0x8b) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error(`${file.name}: gzip açmak için tarayıcı DecompressionStream desteklemiyor.`);
    }
    const stream = new Blob([d.slice()]).stream().pipeThrough(new DecompressionStream('gzip'));
    const out = new Uint8Array(await new Response(stream).arrayBuffer());
    return ensurePlainText({ name: file.name.replace(/\.gz$/i, ''), data: out });
  }
  if (d.byteLength >= 2 && d[0] === 0x1f && d[1] === 0x9d) {
    throw new Error(`${file.name}: Unix compress (.Z) desteklenmiyor. Dosyayı açıp düz RINEX olarak yükleyin.`);
  }
  const first = textDec.decode(d.subarray(0, 100));
  if (first.includes('COMPACT RINEX')) {
    throw new Error(`${file.name}: Hatanaka sıkıştırmalı (CRX) dosya. crx2rnx ile düz RINEX'e çevirip yükleyin.`);
  }
  return file;
}

const safeName = (prefix: string, name: string) =>
  `${prefix}_${name.replace(/[^A-Za-z0-9._-]/g, '_')}`.slice(0, 120);

// ---------------------------------------------------------------------------
// Ana fonksiyon
// ---------------------------------------------------------------------------

export async function solveStaticBaselineRtklib(
  module: WebAssembly.Module,
  input: RtklibBaselineInput,
  onProgress?: (p: RtklibProgress) => void
): Promise<RtklibBaselineResult> {
  const warnings: string[] = [];
  const log: string[] = [];
  const fail = (error: string): RtklibBaselineFailure => ({ ok: false, id: input.id, error, warnings, log });

  try {
    const roverObs = await ensurePlainText(input.rover.obs);
    const baseObs = await ensurePlainText(input.base.obs);
    const navFiles = await Promise.all(input.nav.map(ensurePlainText));
    const sp3Files = await Promise.all((input.sp3 ?? []).map(ensurePlainText));
    const clkFiles = await Promise.all((input.clk ?? []).map(ensurePlainText));
    const antex = input.antex ? await ensurePlainText(input.antex) : undefined;

    if (navFiles.length === 0) return fail('Yayın efemerisi (navigasyon) dosyası yok. SP3 kullanılsa da en az bir .nav gereklidir.');

    const roverHdr = readRinexObsHeader(roverObs.data);
    const baseHdr = readRinexObsHeader(baseObs.data);
    const baseXyz = input.base.positionXyz && Math.hypot(...input.base.positionXyz) > 6.0e6
      ? input.base.positionXyz
      : baseHdr.approxXyz;
    if (!baseXyz || Math.hypot(...baseXyz) < 6.0e6) {
      return fail(`${input.base.name}: referans koordinatı yok (RINEX başlığında APPROX POSITION XYZ boş).`);
    }
    const roverApprox = input.rover.positionXyz && Math.hypot(...input.rover.positionXyz) > 6.0e6
      ? input.rover.positionXyz
      : roverHdr.approxXyz;
    const approxLen = roverApprox
      ? Math.hypot(roverApprox[0] - baseXyz[0], roverApprox[1] - baseXyz[1], roverApprox[2] - baseXyz[2])
      : 0;
    if (!roverApprox) warnings.push(`${input.rover.name}: başlıkta yaklaşık koordinat yok; uzun/kısa baz ayarı kısa baz varsayıldı.`);

    // Anten doğrulaması
    const roverAnt = { ...input.rover.antenna, type: normalizeAntexType(input.rover.antenna.type) };
    const baseAnt = { ...input.base.antenna, type: normalizeAntexType(input.base.antenna.type) };
    const atxTypes = antex ? listAntexTypes(antex.data) : new Set<string>();
    for (const [label, ant] of [[input.rover.name, roverAnt], [input.base.name, baseAnt]] as const) {
      if (!ant.type) {
        warnings.push(`${label}: anten tipi boş; PCO/PCV uygulanmadı, yalnızca ARP yüksekliği kullanıldı.`);
        continue;
      }
      if (!atxTypes.has(ant.type)) {
        const msg = `${label}: "${ant.type}" ANTEX dosyasında ${antex ? 'bulunamadı' : 'yok (ATX yüklenmemiş)'}.`;
        if (!input.allowMissingAntenna) return fail(msg);
        warnings.push(msg + ' PCO/PCV uygulanmadı.');
        ant.type = '';
      }
    }

    // Dosya adları (RTKLIB SP3/CLK dosyalarını uzantısından tanır)
    const inputs: Record<string, Uint8Array> = {};
    const roverName = safeName('rov', roverObs.name.replace(/\.(sp3|clk)$/i, '') + '.obs');
    const baseName = safeName('base', baseObs.name.replace(/\.(sp3|clk)$/i, '') + '.obs');
    inputs[roverName] = roverObs.data;
    inputs[baseName] = baseObs.data;
    const extraArgs: string[] = [];
    navFiles.forEach((f, i) => {
      const n = safeName(`nav${i}`, f.name.replace(/\.(sp3|clk)$/i, '') + '.nav');
      inputs[n] = f.data;
      extraArgs.push(`${RTKLIB_IO_DIR}/${n}`);
    });
    sp3Files.forEach((f, i) => {
      const n = safeName(`orb${i}`, f.name.replace(/\.[^.]*$/, '')) + '.sp3';
      inputs[n] = f.data;
      extraArgs.push(`${RTKLIB_IO_DIR}/${n}`);
    });
    clkFiles.forEach((f, i) => {
      const n = safeName(`clk${i}`, f.name.replace(/\.[^.]*$/, '')) + '.clk';
      inputs[n] = f.data;
      extraArgs.push(`${RTKLIB_IO_DIR}/${n}`);
    });
    let antexPath: string | undefined;
    if (antex) {
      inputs['antenna.atx'] = antex.data;
      antexPath = `${RTKLIB_IO_DIR}/antenna.atx`;
    }

    const opts = input.options ?? {};
    const { text: confText, resolved } = buildRtklibStaticConfig(opts, {
      baselineLengthM: approxLen,
      hasPreciseOrbit: sp3Files.length > 0,
      hasAntex: !!antex,
      antexPath,
      rover: roverAnt,
      base: baseAnt,
      basePositionXyz: baseXyz,
    });
    inputs['static.conf'] = new TextEncoder().encode(confText);

    const args = ['-k', `${RTKLIB_IO_DIR}/static.conf`, '-o', `${RTKLIB_IO_DIR}/out.pos`];
    if (opts.intervalSec && opts.intervalSec > 0) args.push('-ti', String(opts.intervalSec));
    args.push(`${RTKLIB_IO_DIR}/${roverName}`, `${RTKLIB_IO_DIR}/${baseName}`, ...extraArgs);

    let lastProgressMs = 0;
    const run = await runRnx2rtkp(module, {
      args,
      inputs,
      outputs: ['out.pos', 'out_events.pos'],
      onStderrLine: (line) => {
        const m = line.match(/processing\s*:\s*(\S+\s+\S+)\s+Q=(\d)/);
        if (m) {
          const now = Date.now();
          if (onProgress && now - lastProgressMs > 200) {
            lastProgressMs = now;
            onProgress({ id: input.id, time: m[1], q: Number(m[2]) });
          }
        } else {
          log.push(line);
        }
      },
    });

    const posText = new TextDecoder().decode(run.outputs['out.pos'] ?? new Uint8Array());
    const sum = summarizePos(posText);
    if (!sum.final) {
      const tail = run.stderrTail.filter((l) => !l.startsWith('processing')).slice(-5).join(' | ');
      return fail(`RTKLIB çözüm üretmedi (çıkış kodu ${run.exitCode}). ${tail || 'Ortak epok olmayabilir.'}`);
    }
    const f = sum.final;
    if (f.q !== 1 && f.q !== 2) {
      return fail(`Son çözüm faz çözümü değil (Q=${f.q}); baz kullanılamaz.`);
    }
    const dX = f.x - baseXyz[0];
    const dY = f.y - baseXyz[1];
    const dZ = f.z - baseXyz[2];
    const phaseEpochs = sum.fixCount + sum.floatCount;
    const durationMin =
      sum.firstTime && sum.lastTime ? (posTimeToSeconds(sum.lastTime) - posTimeToSeconds(sum.firstTime)) / 60 : 0;

    return {
      ok: true,
      id: input.id,
      dX,
      dY,
      dZ,
      length: Math.hypot(dX, dY, dZ),
      qxx: f.qxx,
      qyy: f.qyy,
      qzz: f.qzz,
      qxy: f.qxy,
      qyz: f.qyz,
      qzx: f.qzx,
      status: f.q === 1 ? 'FIX' : 'FLOAT',
      ratio: f.ratio,
      fixedEpochPct: phaseEpochs > 0 ? (100 * sum.fixCount) / phaseEpochs : 0,
      epochs: sum.epochCount,
      durationMin,
      maxSatellites: sum.maxNs,
      roverXyz: [f.x, f.y, f.z],
      baseXyz: [baseXyz[0], baseXyz[1], baseXyz[2]],
      settings: { ...resolved, orbit: sp3Files.length > 0 ? 'SP3' : 'NAV', config: confText },
      warnings,
      log,
    };
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err));
  }
}
