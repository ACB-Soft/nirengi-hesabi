/** Ana iş parçacığı <-> RTKLIB worker mesaj tipleri */
import type { RtklibAntennaSetup, RtklibStaticOptions } from './rtklibConfig';
import type { RtklibBaselineResult } from './rtklibBaseline';

/** Dosya tablosundaki bir dosyaya referans (aynı dosya birden çok bazda paylaşılır). */
export interface RtklibFileRef {
  key: string;
  name: string;
}

export interface RtklibJobSpec {
  id: string;
  base: { name: string; obs: RtklibFileRef; antenna: RtklibAntennaSetup; positionXyz?: [number, number, number] };
  rover: { name: string; obs: RtklibFileRef; antenna: RtklibAntennaSetup; positionXyz?: [number, number, number] };
  nav: RtklibFileRef[];
  sp3?: RtklibFileRef[];
  clk?: RtklibFileRef[];
  antex?: RtklibFileRef;
  options?: RtklibStaticOptions;
  allowMissingAntenna?: boolean;
}

export interface RtklibSolveRequest {
  type: 'solve';
  /** Dosya tablosu: anahtar -> içerik. Her dosya bir kez gönderilir. */
  files: Record<string, Uint8Array>;
  jobs: RtklibJobSpec[];
}

export type RtklibWorkerRequest = RtklibSolveRequest;

export type RtklibWorkerResponse =
  | { type: 'progress'; index: number; total: number; id: string; time: string; q: number }
  | { type: 'result'; index: number; total: number; result: RtklibBaselineResult }
  | { type: 'done' }
  | { type: 'error'; error: string };
