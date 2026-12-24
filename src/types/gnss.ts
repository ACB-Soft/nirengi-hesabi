/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * GNSS Post-Processing & 3D Network Adjustment System
 * Types and Interfaces conforming to TUREF / ITRF96, GRS80 and RTKLIB standards.
 */

export type AngleUnit = 'Gon' | 'Degree' | 'DMS';
export type CoordinateFormat = 'TM' | 'ECEF' | 'Geodetic';
export type CRSSystem = 'TUREF-TM30' | 'TUREF-TM27' | 'TUREF-TM33' | 'TUREF-TM36' | 'TUREF-TM39' | 'TUREF-TM42';
export type AntennaHeightType = 'vertical' | 'slant';
export type StationType = 'CORS' | 'GROUND';
export type SolutionStatus = 'FIX' | 'FLOAT';
export type AdjustmentMode = 'unconstrained';

export interface WorkerProgressMessage {
  type: 'PROGRESS';
  currentIdx: number;
  totalJobs: number;
  percent: number;
  currentBaselineId: string;
  fromName: string;
  toName: string;
  status: SolutionStatus;
  ratio: number;
}

export interface JobConfig {
  projectName: string;
  surveyor: string; // Hesaplayan
  checker?: string; // Kontrol Eden (legacy optional for older backups)
  institution?: string;
  timeZone: string; // User editable (e.g. GMT+03:00)
  crsSystem: CRSSystem;
  dom: number; // Central Meridian (DOM): 27, 30, 33, 36, 39, 42
  angleUnit: AngleUnit;
  lengthUnit: 'Metre';
  satelliteSystems: 'GPS Only' | 'GPS+Galileo' | 'GPS+GLONASS' | 'Multi-GNSS';
  elevationMask: number; // Degrees, default 10
  horizontalTolerance: number; // meters, default 0.03m
  verticalTolerance: number; // meters, default 0.05m
  ellipsoid: 'GRS80';
  loopToleranceBaseMm: number; // e.g. 10 mm
  loopTolerancePpm: number; // e.g. 1.0 ppm
  baardaAlpha: number; // e.g. 0.001
  wCrit: number; // 3.29
  autoExcludeOutliers?: boolean; // Default true: automatically exclude gross errors
  maxOutlierIterations?: number; // Default 5
  minSessionMinutes?: number; // Default 60 min (hard gate)
  recommendedSessionMinutes?: number; // Default 120 min (warning threshold)
  zwdThresholdKm?: number; // Default 15 km (relative atmosphere estimation threshold)
  enableSolidEarthTide?: boolean; // Default true (solid earth tide)
  crsManuallySelected?: boolean; // True when user explicitly selected TM zone in Proje Ayarları
  tmAutoDetected?: boolean; // True once TM zone was auto-detected from first RINEX position
}

export interface AntennaData {
  model: string;
  heightType: AntennaHeightType;
  heightTypeConfirmed?: boolean; // True when explicitly specified in RINEX comments or confirmed by user
  heightTypeSource?: 'RINEX_COMMENT' | 'USER' | 'UNSPECIFIED';
  heightTypeEvidence?: string; // Exact RINEX header line that determined heightType
  measuredHeight: number; // meters
  radius: number; // meters (for slant calculation)
  verticalOffset: number; // meters
  correctedHeight: number; // ARP vertical height (m)
  heightSource?: 'USER' | 'RINEX'; // Source of antenna height
  isUserEdited?: boolean; // True if user manually specified or edited in UI
  deltaE?: number; // East eccentricity from marker to ARP (m)
  deltaN?: number; // North eccentricity from marker to ARP (m)
  pcoL1: { n: number; e: number; u: number }; // Phase Center Offset (mm)
  pcoL2: { n: number; e: number; u: number }; // Phase Center Offset (mm)
  pcvZenith: number[]; // L1 PCV variations (mm)
  pcvL2Zenith?: number[]; // L2 PCV variations (mm)
  isCalibrated?: boolean; // True if calibrated via NOAA/IGS or user-uploaded ATX
  calibrationSource?: 'BUILTIN' | 'CUSTOM_ATX' | 'MANUAL';
  rawRinexModel?: string; // Original unparsed model string from RINEX ANT # / TYPE
}

export interface Station {
  id: string;
  name: string;
  type: StationType;
  isFixed: {
    x: boolean;
    y: boolean;
    z: boolean;
  };
  // ECEF Coordinates (m)
  x: number;
  y: number;
  z: number;
  // Geodetic Coordinates
  lat: number; // decimal degrees
  lon: number; // decimal degrees
  h: number; // ellipsoidal height (m)
  // Projected Transverse Mercator (TUREF / ITRF96)
  projY: number; // Sağa Değer (Easting: with 500,000 false easting)
  projX: number; // Yukarı Değer (Northing)
  // Antenna & setup
  antenna: AntennaData;
  observationEpochDecimal?: number; // Decimal year of observation (e.g. 2025.45)
  observationDateStr?: string; // e.g. "2025-06-15 10:30:00 GPS"
  opfsFileName?: string; // Raw RINEX file name key in OPFS storage
  hasRealObsData?: boolean; // True when actual numeric observation epochs exist
  sppApplied?: boolean; // True when SPP pseudorange refinement has updated initial coords
  sppRms?: number; // SPP pseudorange post-fit RMS (m)
  sppEpochsUsed?: number;
  // Detailed RINEX Occupation & Satellite tracking data for Occupation View
  occupation?: RinexOccupation;
  // Adjusted values (after 3D adjustment)
  adjustedX?: number;
  adjustedY?: number;
  adjustedZ?: number;
  adjustedLat?: number;
  adjustedLon?: number;
  adjustedH?: number; // Ground marker ellipsoidal height (m) - alet yüksekliği düşülmüş
  groundH?: number; // Zemin noktası elipsoidal kotu (m)
  arpH?: number; // Anten Referans Noktası (ARP) kotu (m)
  apcH?: number; // Anten Faz Merkezi (APC L3) kotu (m)
  adjustedProjY?: number;
  adjustedProjX?: number;
  sigmaX?: number; // mm
  sigmaY?: number; // mm
  sigmaZ?: number; // mm
  semiMajor?: number; // mm (2D error ellipse 'a' at 95% confidence)
  semiMinor?: number; // mm (2D error ellipse 'b' at 95% confidence)
  semiAxisC?: number; // mm (3D error ellipsoid vertical semi-axis 'c' at 95% confidence)
  ellipseAzimuth?: number; // Gon or Deg
  sigmaH?: number; // mm (height standard deviation at 95% confidence)
  sigmaEast?: number; // mm (1-sigma East)
  sigmaNorth?: number; // mm (1-sigma North)
  sigmaUp?: number; // mm (1-sigma Up)
  puHorizontal95Mm?: number; // 95% Positional Uncertainty Horizontal (mm)
  puVertical95Mm?: number; // 95% Positional Uncertainty Vertical (mm)
  puEast95Mm?: number; // 95% Positional Uncertainty East (mm)
  puNorth95Mm?: number; // 95% Positional Uncertainty North (mm)
}

export interface BaselineVector {
  id: string;
  fromId: string;
  toId: string;
  // Baseline differences in ECEF (m): To - From
  dX: number;
  dY: number;
  dZ: number;
  length: number; // 3D spatial distance in meters
  // Variance-Covariance Matrix elements (m^2)
  qxx: number;
  qyy: number;
  qzz: number;
  qxy: number;
  qyz: number;
  qzx: number;
  // Solution Quality
  solutionType: SolutionStatus; // Q=1 FIX, Q=2 FLOAT
  ratio: number; // Ambiguity validation ratio factor
  fixedAmbiguityPct?: number; // % of integer DD ambiguities successfully resolved (0-100)
  rms: number; // RMS residual in meters
  durationMin: number;
  satellites: number;
  pdop: number;
  // Real solver telemetry
  orbitSource?: 'SP3' | 'NAV';
  frequencyMode?: string;
  commonEpochs?: number;
  cycleSlips?: number;
  zwdEstimatedMm?: number; // Estimated relative ZWD (mm) when length > 15 km
  tideCorrectionApplied?: boolean; // IERS Solid Earth Tide applied
  lowAmbiguityDownweighted?: boolean; // True when fixedAmbiguityPct < 50% downweighted in adjustment
  pivotSatellite?: string;
  constellationsUsed?: GnssConstellation[];
  diagnostics?: string;
  // Adjustment results
  vX?: number; // residual in mm
  vY?: number; // residual in mm
  vZ?: number; // residual in mm
  vN?: number; // horizontal North residual in mm
  vE?: number; // horizontal East residual in mm
  vHt?: number; // vertical Height residual in mm
  spatialV?: number; // mm
  wTest?: number; // Max Baarda w-test statistic
  wPlane?: number; // Horizontal Plane Baarda w-test statistic
  wHeight?: number; // Vertical Height Baarda w-test statistic
  redundancyNumber?: number; // Total r_i redundancy number (0 to 3)
  redundancyPlane?: number; // Horizontal r_i (0 to 2)
  redundancyHeight?: number; // Vertical r_i (0 to 1)
  isOutlier?: boolean;
  excluded?: boolean;
  exclusionReason?: string;
}

export interface LoopBaselineLeg {
  baselineId: string;
  fromId: string;
  toId: string;
  fromName: string;
  toName: string;
  direction: number; // +1 if traversed along baseline direction, -1 if reverse
  lengthM: number;
  startTimeUtc?: string; // "DD.MM.YYYY HH:mm:ss" in GMT+00:00
}

export interface LoopClosure {
  id: string;
  name: string;
  stationIds: string[];
  baselineIds: string[];
  directions: number[]; // +1 if traversed along baseline direction, -1 if reverse
  sumDX: number; // mm
  sumDY: number; // mm
  sumDZ: number; // mm
  totalMisclosure: number; // mm: sqrt(wX^2 + wY^2 + wZ^2)
  totalLengthM: number;
  totalLengthKm: number;
  toleranceMm: number; // legacy 3D tolerance (mm)
  misclosurePpm: number;
  relativePrecision: string; // e.g. "1 / 245,000"
  isAccepted: boolean;
  // Horizontal / Vertical ENU Loop Closure report fields (m & ppm)
  dHzM?: number; // sqrt(dE^2 + dN^2) in m
  dUM?: number; // |dU| in m
  signedDUM?: number; // signed dU in m
  horzTolM?: number; // 0.03 + 5e-6 * totalLengthM (m)
  vertTolM?: number; // 0.06 + 5e-6 * totalLengthM (m)
  dHzPpm?: number;
  dUPpm?: number;
  horzAccepted?: boolean;
  vertAccepted?: boolean;
  legs?: LoopBaselineLeg[];
}

export interface MatrixDiagnostics {
  numRowsA: number;
  numColsA: number;
  numNonZeroA: number;
  sparsityPercent: number;
  conditionNumberN: number;
  averageRedundancy: number;
  maxCorrelation: number;
  planeMatrix?: {
    rowsA: number;
    colsA: number;
    conditionNumberN: number;
    averageRedundancy: number;
  };
  heightMatrix?: {
    rowsA: number;
    colsA: number;
    conditionNumberN: number;
    averageRedundancy: number;
  };
}

export interface ExcludedBaselineRecord {
  baselineId: string;
  fromId: string;
  toId: string;
  reason: string;
  wScore: number;
  length?: number;
  spatialV?: number;
  loopError?: number;
}

export interface ProcessingStandardsSummary {
  orbitSource: 'SP3' | 'NAV' | '—';
  orbitProductName?: string;
  tropoModel: string;
  zwdThresholdKm?: number;
  solidEarthTide: boolean;
  antexSource: string;
  elevationMaskDeg: number;
  minSessionMin: number;
  freqStrategy: string;
  software?: string;
  downweightedBaselineCount?: number;
}

export interface PlaneHeightComponentStats {
  uwe: number; // A posteriori Unit Weight Error: sqrt(v'Pv / dof)
  dof: number;
  totalObservations: number;
  totalUnknowns: number;
  datumDefect: number;
  independentUnknowns: number;
  vPv: number;
  chiSquarePassed: boolean;
  uweLowerBound: number; // sqrt(chi2_low / dof) — Topcon Bounds[0]
  uweUpperBound: number; // sqrt(chi2_high / dof) — Topcon Bounds[1]
  chiLowerBound: number;
  chiUpperBound: number;
}

export interface AdjustmentResult {
  mode: AdjustmentMode;
  adjustmentModel?: 'PLANE_PLUS_HEIGHT' | '3D_ECEF';
  fixedStationIds: string[];
  unknownStationIds: string[];
  dof: number; // Total Degrees of Freedom: dofPlane + dofHeight = 3*m - (3*n - 3)
  totalObservations: number; // 3 * active baselines
  totalUnknowns: number; // Total coordinate parameters (3 * n, e.g. 15)
  datumDefect?: number; // Datum defect (3 = 2 Plane + 1 Height)
  independentUnknowns?: number; // Independent estimable parameters (3 * n - 3, e.g. 12)
  sigma0Apriori: number; // 1.000
  sigma0Aposteriori: number; // Global sqrt(v'Pv / dof)
  vPv: number;
  planeStats?: PlaneHeightComponentStats;
  heightStats?: PlaneHeightComponentStats;
  chiSquareTest: {
    passed: boolean;
    lowerLimit: number;
    upperLimit: number;
    testStatistic: number;
    confidenceLevel: number; // 0.95
  };
  matrixDiagnostics?: MatrixDiagnostics;
  stations: Record<string, Station>;
  baselines: BaselineVector[];
  outliers: string[]; // baseline IDs flagged by Baarda snooping
  excludedBaselines?: ExcludedBaselineRecord[]; // Baselines excluded due to gross error (Baarda/Loop)
  iterations: number;
  outlierIterations?: number;
  maxDisplacementMm: number;
  adjustedAt: string;
  observationEpoch?: number;
  processingStandards?: ProcessingStandardsSummary;
}

export type GnssConstellation = 'GPS' | 'GLONASS' | 'Galileo' | 'BeiDou' | 'QZSS' | 'SBAS';

export interface SatelliteTrack {
  satId: string; // e.g. "G01", "R12", "E05", "C08"
  system: GnssConstellation;
  prn: number;
  totalEpochs: number;
  validEpochs: number;
  startSec: number; // seconds from session start
  endSec: number; // seconds from session start
  // Array of time-step records or time intervals where satellite was tracked
  timeSlots: Array<{
    startSec: number;
    endSec: number;
    avgSnr?: number; // dB-Hz
  }>;
  avgElevation?: number; // degrees (approximate or computed)
  avgSnr?: number; // dB-Hz (signal to noise)
  multipathMp1?: number; // Code multipath MP1 RMS (m)
  multipathMp2?: number; // Code multipath MP2 RMS (m)
  cycleSlips?: number; // Detected cycle slips across track
  freqs: string[]; // e.g. ["L1", "L2", "L5"] or ["C1C", "L1C", "D1C", "S1C"]
}

export interface EpochRecord {
  epochIndex: number;
  timeSec: number; // seconds relative to session start
  timestamp: string; // e.g. "2025-06-15 10:30:00"
  satellites: string[]; // list of satIds e.g. ["G01", "G03", "R05"]
  nsats: number;
  pdop?: number;
  gdop?: number;
}

export interface RinexOccupation {
  stationId: string;
  stationName: string;
  fileName: string;
  rinexVersion: string; // e.g. "2.11" or "3.04"
  receiverType?: string;
  antennaType?: string;
  firstEpochDate: string; // e.g. "2025-06-15 08:00:00"
  lastEpochDate: string; // e.g. "2025-06-15 12:00:00"
  firstEpochSec: number; // Continuous GPS seconds
  lastEpochSec: number;
  durationSeconds: number; // session duration
  intervalSeconds: number; // e.g. 1.0 or 30.0s
  totalEpochs: number;
  rawFileEpochs?: number; // Total valid epochs in raw RINEX before decimation
  completenessPct?: number; // Data continuity % (0-100)
  totalCycleSlips?: number; // Total cycle slips across session
  hasDualFreq?: boolean; // True if dual-frequency L1+L2 carrier data present
  constellations: GnssConstellation[];
  satellites: SatelliteTrack[];
  epochRecords: EpochRecord[];
  observationTypes: string[]; // e.g. ["L1", "L2", "C1", "P2", "S1", "S2"]
  glonassSlotFreq?: Record<number, number>; // slot number -> frequency channel k (-7..6)
  hasRealObsData?: boolean;
  approxPosition?: { x: number; y: number; z: number };
}

export interface IgsOrbitInfo {
  gpsWeek: number;
  dayOfWeek: number;
  dateStr: string;
  year: number;
  doy: number;
  productType: 'FINAL' | 'RAPID' | 'ULTRA_RAPID';
  productName: string;
  legacyName: string;
  clkName: string;
  cddisUrl: string;
  cddisClkUrl?: string;
  cddisFolderUrl: string;
  ignUrl: string;
  ignFolderUrl?: string;
  bkgUrl: string;
  bkgFolderUrl?: string;
  bkgAcFolderUrl?: string;
  latencyDays: number;
  accuracyEstimate: string;
  recommendationText: string;
  isLoaded?: boolean;
  loadedFileName?: string;
}

export interface IgsSp3File {
  fileName: string;
  gpsWeek: number;
  dayOfWeek: number;
  epochCount: number;
  satelliteCount: number;
  satellites: string[];
  productType: 'FINAL' | 'RAPID' | 'ULTRA_RAPID';
  firstEpochIso?: string;
  lastEpochIso?: string;
  intervalSec?: number;
}

export interface IgsClkFile {
  fileName: string;
  sizeBytes: number;
  satelliteCount?: number;
  rinexVersion?: string;
}

export interface RinexHeaderMetadata {
  fileName: string;
  fileSizeBytes: number;
  rinexVersion: string;
  fileType: 'OBSERVATION' | 'NAVIGATION' | 'METEOROLOGICAL' | 'UNKNOWN';
  satelliteSystem: 'GPS' | 'GLONASS' | 'Galileo' | 'BeiDou' | 'Mixed' | string;
  markerName: string;
  markerNumber?: string;
  observer?: string;
  agency?: string;
  receiverNumber?: string;
  receiverType?: string;
  receiverVersion?: string;
  antennaNumber?: string;
  antennaType?: string;
  antennaRadome?: string;
  approxX: number;
  approxY: number;
  approxZ: number;
  deltaH: number;
  deltaE: number;
  deltaN: number;
  detectedHeightType?: AntennaHeightType;
  heightTypeSource?: 'RINEX_COMMENT' | 'UNSPECIFIED';
  heightTypeEvidence?: string;
  firstObsTime?: string;
  lastObsTime?: string;
  intervalSec?: number;
  leapSeconds?: number;
  obsTypesBySystem: Record<string, string[]>;
  glonassSlotFreq?: Record<number, number>;
  warnings: string[];
}

export interface RinexParsedSummary {
  metadata: RinexHeaderMetadata;
  occupation?: RinexOccupation;
  storedOpfsKey?: string;
  detectedPointType: StationType;
  geodeticApprox: {
    lat: number;
    lon: number;
    h: number;
    projY: number;
    projX: number;
  };
}
