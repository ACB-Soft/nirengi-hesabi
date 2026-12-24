/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * ANTEX (.atx) birleştirme ve normalize yardımcıları.
 * RTKLIB tek bir `file-rcvantfile` / `file-satantfile` yolu kabul ettiği için
 * OPFS'te yüklü tüm kullanıcı ANTEX dosyalarını (ör. igs20.atx + tekil alıcı .atx)
 * tek bir geçerli ANTEX dosyasında birleştirir ve kısa `TYPE / SERIAL NO` satırlarını
 * 80 karaktere tamamlar. `src/rtklib/` altındaki dosyalara dokunulmaz.
 */

import type { Station } from '../types/gnss';
import {
  listAtxFilesInOpfs,
  loadAtxFileFromOpfs,
  saveAtxFileToOpfs,
} from './opfsStorage';

export const MERGED_ATX_FILENAME = '__rtklib_merged.atx';

const latin1Decoder = new TextDecoder('latin1');

function encodeLatin1(text: string): Uint8Array<ArrayBuffer> {
  const buf = new ArrayBuffer(text.length);
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < text.length; i++) {
    bytes[i] = text.charCodeAt(i) & 0xff;
  }
  return bytes;
}

interface MergedAtxCacheEntry {
  signature: string;
  atxFileName: string;
  usedFiles: string[];
}

let cachedMerge: MergedAtxCacheEntry | null = null;

export function isInternalMergedAtxName(name: string): boolean {
  return name === MERGED_ATX_FILENAME;
}

/**
 * Anten model + radom metnini ANTEX 20 karakter (16 model + 4 radom) sabit genişliğe çevirir.
 * `"TRM115000.00 NONE"` (17 karakter, tek boşluklu) gibi dizelerde `normalizeAntexType`
 * slice(0, 16) hatasını önlemek için uygulama tarafında güvenle normalize eder.
 */
export function toFixedAntexType20(model: string | undefined | null): string {
  const raw = (model ?? '').replace(/\s+$/, '');
  if (!raw.trim()) return '';

  // Zaten tam 20 karakterlik standart ANTEX/RINEX alanı ise (16 model + 4 radom) doğrudan koru.
  if (raw.length === 20) {
    const ant = raw.slice(0, 16).trimEnd();
    const radome = raw.slice(16, 20).trim() || 'NONE';
    return ant.padEnd(16, ' ') + radome.padEnd(4, ' ').slice(0, 4);
  }

  // 20 karakterden uzunsa ilk 16 model, sonraki 4 radom olarak kontrol et.
  if (raw.length > 20) {
    const ant = raw.slice(0, 16).trimEnd();
    const radome = raw.slice(16, 20).trim() || 'NONE';
    return ant.padEnd(16, ' ') + radome.padEnd(4, ' ').slice(0, 4);
  }

  // 1..19 karakter arası: eğer 16. karakter bir kelimenin ortasındaysa (ör. "TRM115000.00 NONE")
  // veya 16 karakterden kısaysa boşluğa göre model/radom ayır.
  const looksLikeCollapsedRadome =
    raw.length > 16 && !/\s/.test(raw[15] || '') && !/\s/.test(raw[16] || '');
  if (raw.length <= 16 || looksLikeCollapsedRadome) {
    const parts = raw.trim().split(/\s+/);
    const ant = (parts[0] || '').slice(0, 16);
    const radome = (parts.length > 1 ? parts[parts.length - 1] : 'NONE').slice(0, 4);
    return ant.padEnd(16, ' ') + radome.padEnd(4, ' ').slice(0, 4);
  }

  const ant = raw.slice(0, 16).trimEnd();
  const radome = raw.slice(16).trim() || 'NONE';
  return ant.padEnd(16, ' ') + radome.padEnd(4, ' ').slice(0, 4);
}

/**
 * RTKLIB'e gönderilecek istasyon nesnelerinin anten tiplerini (React state'ini bozmadan)
 * tam 20 karakterlik ANTEX biçimine normalize eder.
 */
export function prepareStationsForRtklib(
  stations: Record<string, Station>
): Record<string, Station> {
  const out: Record<string, Station> = {};
  for (const [id, st] of Object.entries(stations)) {
    const rawCandidate =
      st.antenna?.rawRinexModel && st.antenna.rawRinexModel.trim()
        ? st.antenna.rawRinexModel
        : st.antenna?.model || '';
    const fixed20 = toFixedAntexType20(rawCandidate);
    if (!st.antenna || !fixed20 || fixed20 === rawCandidate) {
      out[id] = st;
      continue;
    }
    out[id] = {
      ...st,
      antenna: {
        ...st.antenna,
        rawRinexModel: fixed20,
      },
    };
  }
  return out;
}

/**
 * UI eşleşmesi ve arşiv set-cover için ANTEX 20 karakter anahtarını kanonikleştirir:
 * - Büyük harfe çevirir
 * - Boş radomu `NONE` yapar
 * - Boşluksuz `MODELNONE` gibi hatalı RINEX kayıtlarını ayırır
 */
export function canonicalAntexKey(model: string | undefined | null): string {
  const trimmed = (model ?? '').trim();
  if (!trimmed) return '';
  let candidate = trimmed.toUpperCase();
  // Boşluksuz "TRM115000.00NONE" biçimini "TRM115000.00 NONE" olarak düzelt
  if (!/\s/.test(candidate) && candidate.length > 4 && candidate.endsWith('NONE')) {
    candidate = `${candidate.slice(0, -4)} NONE`;
  }
  return toFixedAntexType20(candidate).toUpperCase();
}

/**
 * ANTEX metnindeki `TYPE / SERIAL NO` satırlarından (sondaki boşluklar kırpılmış,
 * radom alanı boş bırakılmış veya küçük harfli olsa bile) kanonik 20 karakterlik
 * anten tipi kümesini çıkarır.
 */
export function extractAntexTypesFromText(text: string): Set<string> {
  const set = new Set<string>();
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.length >= 60 && line.slice(60).trim() === 'TYPE / SERIAL NO') {
      const key = canonicalAntexKey(line.slice(0, 20));
      if (key) set.add(key);
    }
  }
  return set;
}

export async function readPlainAtxText(file: File): Promise<{ text: string; wasGzipped: boolean }> {
  const buf = new Uint8Array(await file.arrayBuffer());
  if (buf.byteLength >= 2 && buf[0] === 0x1f && buf[1] === 0x8b) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error(`${file.name}: gzip açmak için tarayıcı DecompressionStream desteklemiyor.`);
    }
    const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'));
    const plainBuf = new Uint8Array(await new Response(stream).arrayBuffer());
    return { text: latin1Decoder.decode(plainBuf), wasGzipped: true };
  }
  return { text: latin1Decoder.decode(buf), wasGzipped: false };
}

/**
 * ANTEX metninde uydu anten kalibrasyon bloğu (G01, E01, R01, C01, J01 vb. PRN) bulunup bulunmadığını kontrol eder.
 */
export function hasSatelliteAntexEntries(text: string): boolean {
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.length >= 76 && line.slice(60).trim() === 'TYPE / SERIAL NO') {
      const satField = line.slice(20, 40).trim();
      if (/^[GRECJ]\d{2}\b/.test(satField)) {
        return true;
      }
    }
  }
  return false;
}

function hasShortTypeSerialLine(text: string): boolean {
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.length >= 76 && line.length < 80 && line.slice(60).startsWith('TYPE / SERIAL NO')) {
      return true;
    }
  }
  return false;
}

function padAntexLabelLine(line: string): string {
  if (line.length >= 60 && line.length < 80 && line.slice(60).trim() === 'TYPE / SERIAL NO') {
    return line.padEnd(80, ' ');
  }
  return line;
}

export function isIgsOfficialAtxName(name: string): number {
  return /(^|[_\-.\\/])igs(20|14|08|05|_|\.)/i.test(name) ? 1 : 0;
}

interface ParsedAtxParts {
  headerLines: string[];
  blocks: Array<{
    key40: string;
    key20BlankSerial: string | null;
    lines: string[];
  }>;
}

function parseAntexBlocks(text: string): ParsedAtxParts {
  const rawLines = text.split(/\r?\n/);
  const headerLines: string[] = [];
  const blocks: ParsedAtxParts['blocks'] = [];

  let inHeader = true;
  let inAntenna = false;
  let currentLines: string[] = [];
  let key40 = '';
  let key20BlankSerial: string | null = null;

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];
    const label = line.length >= 60 ? line.slice(60).trim() : '';

    if (inHeader) {
      if (label === 'START OF ANTENNA') {
        inHeader = false;
        inAntenna = true;
        currentLines = [line];
        key40 = '';
        key20BlankSerial = null;
        continue;
      }
      headerLines.push(line.length >= 60 && line.length < 80 && label ? line.padEnd(80, ' ') : line);
      if (label === 'END OF HEADER') {
        inHeader = false;
      }
      continue;
    }

    if (label === 'START OF ANTENNA') {
      inAntenna = true;
      currentLines = [line];
      key40 = '';
      key20BlankSerial = null;
      continue;
    }

    if (!inAntenna) continue;

    if (label === 'TYPE / SERIAL NO') {
      const padded = padAntexLabelLine(line);
      key40 = padded.slice(0, 40);
      key20BlankSerial = padded.slice(20, 40).trim() === '' ? padded.slice(0, 20) : null;
      currentLines.push(padded);
      continue;
    }

    currentLines.push(line);

    if (label === 'END OF ANTENNA') {
      inAntenna = false;
      blocks.push({ key40, key20BlankSerial, lines: currentLines });
      currentLines = [];
      key40 = '';
      key20BlankSerial = null;
    }
  }

  return { headerLines, blocks };
}

export interface MergedAtxResult {
  atxFileName: string | undefined;
  usedFiles: string[];
}

/**
 * OPFS'teki (ve tercih edilen listedeki) tüm gerçek ANTEX dosyalarını kontrol eder.
 * - Tek ve standart (sıkıştırılmamış, 80 sütunlu) dosya varsa adını doğrudan döner.
 * - Birden fazla dosya varsa veya satır sonu boşlukları kırpılmış/gzip'li ise
 *   resmi IGS dosyasına öncelik vererek tek bir birleştirilmiş dosya (`__rtklib_merged.atx`) üretir.
 */
export async function prepareMergedAtxFileForRtklib(
  preferredNames: string[] = []
): Promise<MergedAtxResult> {
  const storedNames = await listAtxFilesInOpfs();
  const candidateNames = Array.from(
    new Set([...preferredNames, ...storedNames].filter((n) => n && !isInternalMergedAtxName(n)))
  );

  if (candidateNames.length === 0) {
    return { atxFileName: undefined, usedFiles: [] };
  }

  const loaded: File[] = [];
  for (const name of candidateNames) {
    const file = await loadAtxFileFromOpfs(name);
    if (file && file.size > 0) loaded.push(file);
  }

  if (loaded.length === 0) {
    return { atxFileName: undefined, usedFiles: [] };
  }

  // Resmi IGS ANTEX dosyasını (igs20.atx vb.) ilk sıraya, yoksa en büyük dosyayı ilk sıraya al.
  loaded.sort((a, b) => {
    const igsDiff = isIgsOfficialAtxName(b.name) - isIgsOfficialAtxName(a.name);
    if (igsDiff !== 0) return igsDiff;
    return b.size - a.size;
  });

  const signature = loaded
    .map((f) => `${f.name}:${f.size}:${f.lastModified}`)
    .join('|');

  if (cachedMerge && cachedMerge.signature === signature) {
    const stillExists = await loadAtxFileFromOpfs(cachedMerge.atxFileName);
    if (stillExists) {
      return { atxFileName: cachedMerge.atxFileName, usedFiles: cachedMerge.usedFiles };
    }
  }

  const usedFiles = loaded.map((f) => f.name);

  // Hızlı yol: tek dosya, gzip değil ve tüm TYPE / SERIAL NO satırları >= 80 karakter.
  if (loaded.length === 1) {
    const { text, wasGzipped } = await readPlainAtxText(loaded[0]);
    if (!wasGzipped && !hasShortTypeSerialLine(text)) {
      cachedMerge = { signature, atxFileName: loaded[0].name, usedFiles };
      return { atxFileName: loaded[0].name, usedFiles };
    }
    // Tek dosya ama satırlar kırpılmış veya gzip'li: normalize edilmiş kopyayı yaz.
    const parts = parseAntexBlocks(text);
    const outLines: string[] = [...parts.headerLines];
    for (const block of parts.blocks) {
      outLines.push(...block.lines);
    }
    const mergedText = outLines.join('\n') + '\n';
    const mergedFile = new File([encodeLatin1(mergedText)], MERGED_ATX_FILENAME, {
      type: 'text/plain',
      lastModified: Date.now(),
    });
    await saveAtxFileToOpfs(mergedFile);
    cachedMerge = { signature, atxFileName: MERGED_ATX_FILENAME, usedFiles };
    return { atxFileName: MERGED_ATX_FILENAME, usedFiles };
  }

  // Çoklu dosya birleştirme: birincil dosyanın başlığı + tüm blokları korunur (uydu tarih aralıkları dahil).
  // İkincil dosyalardan yalnızca birincil/önceki dosyalarda bulunmayan anten blokları eklenir.
  const primaryRead = await readPlainAtxText(loaded[0]);
  const primaryParts = parseAntexBlocks(primaryRead.text);
  const outLines: string[] = [...primaryParts.headerLines];

  const seenKey40 = new Set<string>();
  const seenKey20Blank = new Set<string>();

  for (const block of primaryParts.blocks) {
    outLines.push(...block.lines);
    if (block.key40) seenKey40.add(block.key40);
    if (block.key20BlankSerial) seenKey20Blank.add(block.key20BlankSerial);
  }

  for (let i = 1; i < loaded.length; i++) {
    const secRead = await readPlainAtxText(loaded[i]);
    const secParts = parseAntexBlocks(secRead.text);
    for (const block of secParts.blocks) {
      if (!block.key40) continue;
      if (seenKey40.has(block.key40)) continue;
      if (block.key20BlankSerial && seenKey20Blank.has(block.key20BlankSerial)) continue;
      outLines.push(...block.lines);
      seenKey40.add(block.key40);
      if (block.key20BlankSerial) seenKey20Blank.add(block.key20BlankSerial);
    }
  }

  const mergedText = outLines.join('\n') + '\n';
  const mergedFile = new File([encodeLatin1(mergedText)], MERGED_ATX_FILENAME, {
    type: 'text/plain',
    lastModified: Date.now(),
  });
  await saveAtxFileToOpfs(mergedFile);
  cachedMerge = { signature, atxFileName: MERGED_ATX_FILENAME, usedFiles };

  return { atxFileName: MERGED_ATX_FILENAME, usedFiles };
}

/**
 * İstasyonlar sekmesindeki "ATX Durumu" göstergesi için OPFS'teki tüm gerçek ANTEX dosyalarından
 * (satır sonu boşlukları kırpılmış olsa bile) anten tiplerini toplar.
 */
export async function loadAllAntexTypesFromOpfs(): Promise<Set<string>> {
  const names = await listAtxFilesInOpfs();
  const combined = new Set<string>();
  for (const name of names) {
    if (isInternalMergedAtxName(name)) continue;
    const f = await loadAtxFileFromOpfs(name);
    if (!f) continue;
    try {
      const { text } = await readPlainAtxText(f);
      for (const t of extractAntexTypesFromText(text)) {
        combined.add(t);
      }
    } catch {
      // Okunamayan dosya diğerlerini etkilemesin
    }
  }
  return combined;
}
