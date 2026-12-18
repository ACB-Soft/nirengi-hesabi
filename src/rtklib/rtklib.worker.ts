/// <reference lib="webworker" />
/**
 * RTKLIB Web Worker: baz çözümlerini ana iş parçacığını kilitlemeden yapar.
 * Çevrimdışı çalışır; .wasm dosyası Vite tarafından pakete eklenir ve PWA önbelleğine alınır.
 */
import wasmUrl from './rnx2rtkp.wasm?url';
import { loadRnx2rtkpModule } from './wasiRunner';
import { solveStaticBaselineRtklib } from './rtklibBaseline';
import type { RtklibWorkerRequest, RtklibWorkerResponse, RtklibFileRef } from './rtklibProtocol';

declare const self: DedicatedWorkerGlobalScope;

const post = (msg: RtklibWorkerResponse) => self.postMessage(msg);

self.onmessage = async (ev: MessageEvent<RtklibWorkerRequest>) => {
  const req = ev.data;
  if (req.type !== 'solve') return;
  try {
    const module = await loadRnx2rtkpModule(new URL(wasmUrl, self.location.href));
    const file = (ref: RtklibFileRef) => {
      const data = req.files[ref.key];
      if (!data) throw new Error(`Dosya bulunamadı: ${ref.name}`);
      return { name: ref.name, data };
    };
    const total = req.jobs.length;
    for (let i = 0; i < total; i++) {
      const job = req.jobs[i];
      let result;
      try {
        result = await solveStaticBaselineRtklib(
          module,
          {
            id: job.id,
            base: { ...job.base, obs: file(job.base.obs) },
            rover: { ...job.rover, obs: file(job.rover.obs) },
            nav: job.nav.map(file),
            sp3: job.sp3?.map(file),
            clk: job.clk?.map(file),
            antex: job.antex ? file(job.antex) : undefined,
            options: job.options,
            allowMissingAntenna: job.allowMissingAntenna,
          },
          (p) => post({ type: 'progress', index: i, total, id: p.id, time: p.time, q: p.q })
        );
      } catch (err) {
        result = {
          ok: false as const,
          id: job.id,
          error: err instanceof Error ? err.message : String(err),
          warnings: [],
          log: [],
        };
      }
      post({ type: 'result', index: i, total, result });
    }
    post({ type: 'done' });
  } catch (err) {
    post({ type: 'error', error: err instanceof Error ? err.message : String(err) });
  }
};
