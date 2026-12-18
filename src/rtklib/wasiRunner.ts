/**
 * RTKLIB rnx2rtkp (WebAssembly / WASI) çalıştırıcısı.
 *
 * - Ağ bağlantısı gerektirmez: .wasm dosyası uygulamayla birlikte paketlenir ve
 *   PWA önbelleğinden yüklenir.
 * - Dosya sistemi tamamen bellek içidir (/io dizini). Girdi dosyaları Uint8Array
 *   olarak verilir, çıktı dosyaları çalışma bitince geri döndürülür.
 * - Her çalıştırma yeni bir WebAssembly örneği (temiz bellek) kullanır; derlenmiş
 *   modül önbellekte tutulur.
 */
import {
  ConsoleStdout,
  File,
  OpenFile,
  PreopenDirectory,
  WASI,
  WASIProcExit,
  wasi as wasiDefs,
} from '@bjorn3/browser_wasi_shim';

const IO_DIR = '/io';

/** Sıralı yazma için hızlı, sadece sona ekleyen bellek dosyası (çıktı dosyaları için). */
class AppendOnlyFile extends File {
  chunks: Uint8Array[] = [];
  byteLength = 0;

  constructor() {
    super(new ArrayBuffer(0));
  }

  override get size(): bigint {
    return BigInt(this.byteLength);
  }

  override path_open(oflags: number, fsRightsBase: bigint, fdFlags: number) {
    const res = super.path_open(oflags, fsRightsBase, fdFlags);
    if (res.fd_obj) {
      if ((oflags & wasiDefs.OFLAGS_TRUNC) === wasiDefs.OFLAGS_TRUNC) {
        this.chunks = [];
        this.byteLength = 0;
      }
      return { ret: res.ret, fd_obj: new AppendOnlyOpenFile(this) };
    }
    return res;
  }

  bytes(): Uint8Array {
    const out = new Uint8Array(this.byteLength);
    let off = 0;
    for (const c of this.chunks) {
      out.set(c, off);
      off += c.byteLength;
    }
    return out;
  }
}

class AppendOnlyOpenFile extends OpenFile {
  private target: AppendOnlyFile;

  constructor(file: AppendOnlyFile) {
    super(file);
    this.target = file;
  }

  override fd_write(data: Uint8Array): { ret: number; nwritten: number } {
    this.target.chunks.push(data.slice());
    this.target.byteLength += data.byteLength;
    this.file_pos = BigInt(this.target.byteLength);
    return { ret: 0, nwritten: data.byteLength };
  }

  override fd_seek(offset: bigint, whence: number): { ret: number; offset: bigint } {
    // RTKLIB çıktı dosyalarında yalnızca konum sorgusu yapılır (ftell); gerçek konumu döndür.
    if (offset === 0n) return { ret: 0, offset: BigInt(this.target.byteLength) };
    return super.fd_seek(offset, whence);
  }
}

export interface Rnx2rtkpRunInput {
  /** rnx2rtkp argümanları; dosya yolları "/io/<ad>" biçiminde olmalı. */
  args: string[];
  /** /io dizinine konacak girdi dosyaları (ad -> içerik). */
  inputs: Record<string, Uint8Array>;
  /** /io altında oluşturulacağı bilinen çıktı dosya adları. */
  outputs: string[];
  /** stderr satırları (RTKLIB ilerleme mesajları "processing : ... Q=1"). */
  onStderrLine?: (line: string) => void;
}

export interface Rnx2rtkpRunResult {
  exitCode: number;
  outputs: Record<string, Uint8Array>;
  stdout: string;
  stderrTail: string[];
}

let compiledModulePromise: Promise<WebAssembly.Module> | null = null;

/** .wasm modülünü bir kez derler ve önbellekte tutar. */
export function loadRnx2rtkpModule(wasmUrl: string | URL): Promise<WebAssembly.Module> {
  if (!compiledModulePromise) {
    compiledModulePromise = (async () => {
      const resp = await fetch(wasmUrl);
      if (!resp.ok) throw new Error(`RTKLIB wasm yüklenemedi (${resp.status})`);
      if (typeof WebAssembly.compileStreaming === 'function' &&
          (resp.headers.get('content-type') || '').includes('application/wasm')) {
        return WebAssembly.compileStreaming(resp);
      }
      return WebAssembly.compile(await resp.arrayBuffer());
    })().catch((err) => {
      compiledModulePromise = null;
      throw err;
    });
  }
  return compiledModulePromise;
}

/** Test ve Node.js ortamı için: önceden derlenmiş modülü doğrudan ver. */
export function setRnx2rtkpModule(mod: WebAssembly.Module): void {
  compiledModulePromise = Promise.resolve(mod);
}

export async function runRnx2rtkp(
  module: WebAssembly.Module,
  input: Rnx2rtkpRunInput
): Promise<Rnx2rtkpRunResult> {
  const dirEntries = new Map<string, File>();
  for (const [name, data] of Object.entries(input.inputs)) {
    dirEntries.set(name, new File(data, { readonly: true }));
  }
  const outFiles = new Map<string, AppendOnlyFile>();
  for (const name of input.outputs) {
    const f = new AppendOnlyFile();
    outFiles.set(name, f);
    dirEntries.set(name, f);
  }

  const stdoutParts: string[] = [];
  const stderrTail: string[] = [];
  const dec = new TextDecoder();
  let errBuf = '';
  const pushErr = (chunk: string) => {
    errBuf += chunk;
    // RTKLIB ilerleme satırlarını \r ile ayırır
    const parts = errBuf.split(/[\r\n]/);
    errBuf = parts.pop() ?? '';
    for (const p of parts) {
      const line = p.trim();
      if (!line) continue;
      input.onStderrLine?.(line);
      stderrTail.push(line);
      if (stderrTail.length > 50) stderrTail.shift();
    }
  };

  const fds = [
    new OpenFile(new File(new ArrayBuffer(0), { readonly: true })), // stdin
    new ConsoleStdout((buf) => stdoutParts.push(dec.decode(buf, { stream: true }))),
    new ConsoleStdout((buf) => pushErr(dec.decode(buf, { stream: true }))),
    new PreopenDirectory(IO_DIR, dirEntries as Map<string, any>),
  ];

  const wasi = new WASI(['rnx2rtkp', ...input.args], [], fds, { debug: false });
  const instance = await WebAssembly.instantiate(module, {
    wasi_snapshot_preview1: wasi.wasiImport,
  });

  let exitCode = 0;
  try {
    exitCode = wasi.start(instance as unknown as { exports: { memory: WebAssembly.Memory; _start: () => unknown } });
  } catch (err) {
    if (err instanceof WASIProcExit) exitCode = err.code;
    else throw new Error(`RTKLIB çalışırken hata: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (errBuf.trim()) pushErr('\n');

  const outputs: Record<string, Uint8Array> = {};
  for (const [name, f] of outFiles) outputs[name] = f.bytes();
  return { exitCode, outputs, stdout: stdoutParts.join(''), stderrTail };
}

export const RTKLIB_IO_DIR = IO_DIR;
