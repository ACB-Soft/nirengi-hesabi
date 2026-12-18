/**
 * Ana iş parçacığı istemcisi: RTKLIB worker'ını başlatır, işleri gönderir,
 * ilerleme bildirir ve sonuçları döndürür. AbortSignal ile iptal edilebilir.
 */
import type { RtklibBaselineResult } from './rtklibBaseline';
import type { RtklibJobSpec, RtklibSolveRequest, RtklibWorkerResponse } from './rtklibProtocol';

export interface RtklibBatchProgress {
  index: number; // 0 tabanlı iş sırası
  total: number;
  id: string;
  /** İşlenen son epok (GPST) — yalnızca çözüm sürerken */
  epochTime?: string;
  q?: number;
  /** İş bittiğinde sonuç */
  result?: RtklibBaselineResult;
}

export function solveBaselinesWithRtklib(
  files: Record<string, Uint8Array>,
  jobs: RtklibJobSpec[],
  onProgress?: (p: RtklibBatchProgress) => void,
  signal?: AbortSignal
): Promise<RtklibBaselineResult[]> {
  return new Promise((resolve, reject) => {
    if (jobs.length === 0) {
      resolve([]);
      return;
    }
    const worker = new Worker(new URL('./rtklib.worker.ts', import.meta.url), { type: 'module' });
    const results: RtklibBaselineResult[] = new Array(jobs.length);

    const finish = (fn: () => void) => {
      worker.terminate();
      signal?.removeEventListener('abort', onAbort);
      fn();
    };
    const onAbort = () => finish(() => reject(new DOMException('RTKLIB işlemi iptal edildi', 'AbortError')));
    if (signal) {
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort);
    }

    worker.onmessage = (ev: MessageEvent<RtklibWorkerResponse>) => {
      const msg = ev.data;
      if (msg.type === 'progress') {
        onProgress?.({ index: msg.index, total: msg.total, id: msg.id, epochTime: msg.time, q: msg.q });
      } else if (msg.type === 'result') {
        results[msg.index] = msg.result;
        onProgress?.({ index: msg.index, total: msg.total, id: msg.result.id, result: msg.result });
      } else if (msg.type === 'done') {
        finish(() => resolve(results));
      } else if (msg.type === 'error') {
        finish(() => reject(new Error(msg.error)));
      }
    };
    worker.onerror = (e) => finish(() => reject(new Error(e.message || 'RTKLIB worker hatası')));

    const req: RtklibSolveRequest = { type: 'solve', files, jobs };
    worker.postMessage(req);
  });
}
