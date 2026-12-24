/**
 * RTKLIB .pos (out-solformat=xyz) çıktısının ayrıştırılması.
 *
 * Satır biçimi (RTKLIB solution.c):
 *   GPST(yyyy/mm/dd hh:mm:ss.sss)  x  y  z  Q  ns  sdx sdy sdz sdxy sdyz sdzx  age  ratio
 * sdxy/sdyz/sdzx "işaretli karekök" olarak yazılır: sdxy = sign(qxy)·sqrt(|qxy|).
 */

export interface RtklibPosEpoch {
  time: string; // GPST, "yyyy/mm/dd hh:mm:ss.sss"
  x: number;
  y: number;
  z: number;
  /** 1: FIX, 2: FLOAT, 4: DGPS, 5: SINGLE */
  q: number;
  ns: number;
  qxx: number;
  qyy: number;
  qzz: number;
  qxy: number;
  qyz: number;
  qzx: number;
  ratio: number;
}

export interface RtklibPosSummary {
  final: RtklibPosEpoch | null;
  epochCount: number;
  fixCount: number;
  floatCount: number;
  firstTime?: string;
  lastTime?: string;
  maxNs: number;
  header: string[];
}

const signedSq = (v: number) => Math.sign(v) * v * v;

export function parsePosLine(line: string): RtklibPosEpoch | null {
  if (!line || line.startsWith('%')) return null;
  const t = line.trim().split(/\s+/);
  if (t.length < 14) return null;
  const n = t.slice(2).map(Number);
  if (n.slice(0, 12).some((v) => !Number.isFinite(v))) return null;
  const [x, y, z, q, ns, sdx, sdy, sdz, sdxy, sdyz, sdzx] = n;
  const ratio = n.length > 12 ? n[12] : 0; // n[11] = age, n[12] = ratio
  return {
    time: `${t[0]} ${t[1]}`,
    x,
    y,
    z,
    q,
    ns,
    qxx: sdx * sdx,
    qyy: sdy * sdy,
    qzz: sdz * sdz,
    qxy: signedSq(sdxy),
    qyz: signedSq(sdyz),
    qzx: signedSq(sdzx),
    ratio: Number.isFinite(ratio) ? ratio : 0,
  };
}

export function summarizePos(text: string): RtklibPosSummary {
  const header: string[] = [];
  let final: RtklibPosEpoch | null = null;
  let epochCount = 0;
  let fixCount = 0;
  let floatCount = 0;
  let firstTime: string | undefined;
  let lastTime: string | undefined;
  let minSec = Infinity;
  let maxSec = -Infinity;
  let maxNs = 0;
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('%')) {
      header.push(line);
      continue;
    }
    const ep = parsePosLine(line);
    if (!ep) continue;
    epochCount++;
    if (ep.q === 1) fixCount++;
    else if (ep.q === 2) floatCount++;
    const sec = posTimeToSeconds(ep.time);
    if (Number.isFinite(sec)) {
      if (sec < minSec) {
        minSec = sec;
        firstTime = ep.time;
      }
      if (sec > maxSec) {
        maxSec = sec;
        lastTime = ep.time;
      }
    } else if (!firstTime) {
      firstTime = ep.time;
      lastTime = ep.time;
    }
    if (ep.ns > maxNs) maxNs = ep.ns;
    final = ep;
  }
  return { final, epochCount, fixCount, floatCount, firstTime, lastTime: lastTime ?? final?.time, maxNs, header };
}

/** "yyyy/mm/dd hh:mm:ss.sss" (GPST) -> saniye (Unix tabanlı, sadece fark hesabı için) */
export function posTimeToSeconds(s: string): number {
  const m = s.match(/(\d+)\/(\d+)\/(\d+)\s+(\d+):(\d+):([\d.]+)/);
  if (!m) return NaN;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], 0) / 1000 + parseFloat(m[6]);
}
