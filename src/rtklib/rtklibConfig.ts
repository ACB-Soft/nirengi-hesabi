/**
 * RTKLIB statik baz çözümü için yapılandırma (.conf) üretimi.
 * Seçenek adları ve değerleri RTKLIB-EX 2.5.1 options.c ile birebir aynıdır.
 */

export type RtklibFrequency = 'l1' | 'l1+l2' | 'l1+l2+l5';
export type RtklibIonoOption = 'off' | 'brdc' | 'dual-freq' | 'est-stec';
export type RtklibTropoOption = 'off' | 'saas' | 'est-ztd' | 'est-ztdgrad';
export type RtklibArMode = 'off' | 'continuous' | 'instantaneous' | 'fix-and-hold';

export interface RtklibSystems {
  gps?: boolean;
  glonass?: boolean;
  galileo?: boolean;
  beidou?: boolean;
  qzss?: boolean;
}

export interface RtklibAntennaSetup {
  /** ANTEX biçiminde 20 karakter anten+radom adı, ör. "TRM59800.00     NONE". Boşsa PCO/PCV uygulanmaz. */
  type: string;
  /** Zeminden ARP'ye düşey yükseklik (m). Eğik ölçü önceden düşeye çevrilmiş olmalı. */
  arpHeight: number;
  deltaE?: number;
  deltaN?: number;
}

export interface RtklibStaticOptions {
  elevationMaskDeg?: number; // varsayılan 10
  frequency?: RtklibFrequency; // varsayılan l1+l2
  systems?: RtklibSystems; // varsayılan GPS + Galileo
  /** 'auto': baz uzunluğu longBaselineKm'den kısaysa brdc, uzunsa est-stec */
  ionosphere?: RtklibIonoOption | 'auto';
  /** 'auto': kısa bazda saas, uzun bazda est-ztd */
  troposphere?: RtklibTropoOption | 'auto';
  longBaselineKm?: number; // varsayılan 15
  ambiguityMode?: RtklibArMode; // varsayılan continuous
  ratioThreshold?: number; // varsayılan 3.0
  glonassAr?: 'off' | 'on' | 'autocal'; // varsayılan off (farklı marka alıcılarda IFB)
  solutionType?: 'forward' | 'backward' | 'combined'; // varsayılan combined (ileri+geri birleştirilmiş)
  solidEarthTide?: boolean; // varsayılan true
  /** Gözlem seyreltme aralığı (s). 0/undefined: tüm epoklar. */
  intervalSec?: number;
  /** RTKLIB'e doğrudan geçilecek ek/üzerine yazan seçenekler, ör. { "stats-errphase": "0.003" } */
  extra?: Record<string, string | number>;
}

export interface RtklibConfigContext {
  baselineLengthM: number;
  hasPreciseOrbit: boolean;
  hasAntex: boolean;
  antexPath?: string;
  rover: RtklibAntennaSetup;
  base: RtklibAntennaSetup;
  /** Baz (referans) istasyonu ECEF koordinatı; verilmezse RINEX başlığındaki konum kullanılır. */
  basePositionXyz?: [number, number, number];
}

export interface ResolvedRtklibSettings {
  ionosphere: RtklibIonoOption;
  troposphere: RtklibTropoOption;
  isLongBaseline: boolean;
}

export function resolveAtmosphereSettings(
  opt: RtklibStaticOptions,
  baselineLengthM: number
): ResolvedRtklibSettings {
  const longKm = opt.longBaselineKm ?? 15;
  const isLong = baselineLengthM > longKm * 1000;
  const ionosphere =
    !opt.ionosphere || opt.ionosphere === 'auto' ? (isLong ? 'est-stec' : 'brdc') : opt.ionosphere;
  const troposphere =
    !opt.troposphere || opt.troposphere === 'auto' ? (isLong ? 'est-ztd' : 'saas') : opt.troposphere;
  return { ionosphere, troposphere, isLongBaseline: isLong };
}

function navsysMask(s: RtklibSystems | undefined): number {
  const sys = s ?? { gps: true, galileo: true };
  let m = 0;
  if (sys.gps !== false) m |= 1;
  if (sys.glonass) m |= 4;
  if (sys.galileo) m |= 8;
  if (sys.qzss) m |= 16;
  if (sys.beidou) m |= 32;
  return m || 1;
}

const fmt = (v: number, d = 4) => (Number.isFinite(v) ? v.toFixed(d) : '0');

export function buildRtklibStaticConfig(
  opt: RtklibStaticOptions,
  ctx: RtklibConfigContext
): { text: string; resolved: ResolvedRtklibSettings } {
  const resolved = resolveAtmosphereSettings(opt, ctx.baselineLengthM);
  const c: Record<string, string> = {
    'pos1-posmode': 'static',
    'pos1-frequency': opt.frequency ?? 'l1+l2',
    'pos1-soltype': opt.solutionType ?? 'combined',
    'pos1-elmask': fmt(opt.elevationMaskDeg ?? 10, 1),
    'pos1-dynamics': 'off',
    'pos1-tidecorr': opt.solidEarthTide === false ? 'off' : 'solid',
    'pos1-ionoopt': resolved.ionosphere,
    'pos1-tropopt': resolved.troposphere,
    'pos1-sateph': ctx.hasPreciseOrbit ? 'precise' : 'brdc',
    'pos1-posopt1': ctx.hasPreciseOrbit && ctx.hasAntex ? 'on' : 'off', // uydu anteni PCV
    'pos1-posopt2': ctx.hasAntex ? 'on' : 'off', // alıcı anteni PCV
    'pos1-navsys': String(navsysMask(opt.systems)),
    'pos2-armode': opt.ambiguityMode ?? 'continuous',
    'pos2-gloarmode': opt.glonassAr ?? 'off',
    'pos2-bdsarmode': 'on',
    'pos2-arthres': fmt(opt.ratioThreshold ?? 3.0, 1),
    'out-solformat': 'xyz',
    'out-outhead': 'on',
    'out-outopt': 'off',
    'out-timesys': 'gpst',
    'out-timeform': 'hms',
    'out-timendec': '3',
    'out-solstatic': 'all',
    'out-outstat': 'off',
    'ant1-anttype': ctx.rover.type.trim() ? ctx.rover.type : '',
    'ant1-antdele': fmt(ctx.rover.deltaE ?? 0),
    'ant1-antdeln': fmt(ctx.rover.deltaN ?? 0),
    'ant1-antdelu': fmt(ctx.rover.arpHeight),
    'ant2-anttype': ctx.base.type.trim() ? ctx.base.type : '',
    'ant2-antdele': fmt(ctx.base.deltaE ?? 0),
    'ant2-antdeln': fmt(ctx.base.deltaN ?? 0),
    'ant2-antdelu': fmt(ctx.base.arpHeight),
  };
  if (ctx.basePositionXyz && Math.hypot(...ctx.basePositionXyz) > 6.0e6) {
    c['ant2-postype'] = 'xyz';
    c['ant2-pos1'] = fmt(ctx.basePositionXyz[0]);
    c['ant2-pos2'] = fmt(ctx.basePositionXyz[1]);
    c['ant2-pos3'] = fmt(ctx.basePositionXyz[2]);
  } else {
    c['ant2-postype'] = 'rinexhead';
  }
  if (ctx.hasAntex && ctx.antexPath) {
    c['file-rcvantfile'] = ctx.antexPath;
    c['file-satantfile'] = ctx.antexPath;
  }
  for (const [k, v] of Object.entries(opt.extra ?? {})) c[k] = String(v);

  // RTKLIB conf biçimi: "anahtar =değer" (anahtar 18 karaktere hizalı)
  const text = Object.entries(c)
    .map(([k, v]) => `${k.padEnd(18, ' ')} =${v}`)
    .join('\n');
  return { text: text + '\n', resolved };
}
