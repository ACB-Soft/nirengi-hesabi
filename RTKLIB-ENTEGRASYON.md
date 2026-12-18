# RTKLIB (WebAssembly) entegrasyonu

Bu paket, RTKLIB-EX 2.5.1'in `rnx2rtkp` statik baz çözücüsünü WebAssembly olarak içerir.
Tamamen tarayıcıda ve çevrimdışı çalışır. Sunucu ya da internet bağlantısı gerekmez.
RTKLIB kaynağında hiçbir değişiklik yapılmadı; aynı girdilerle yerel (gcc) derlemeyle birebir aynı sonucu verir.

## Klasör yapısı

```
src/rtklib/
  rnx2rtkp.wasm         RTKLIB-EX 2.5.1, wasm32-wasip1 (748 KB, gzip ~404 KB)
  wasiRunner.ts         WASM'ı bellek içi dosya sistemiyle çalıştırır
  rtklibConfig.ts       Statik çözüm .conf üretimi (kısa/uzun baz otomatik)
  rtklibPos.ts          .pos (xyz) çıktısını ve kovaryansı ayrıştırır
  rtklibBaseline.ts     Tek baz çözümü: anten doğrulama, gzip açma, sonuç
  rtklib.worker.ts      Web Worker (ana iş parçacığı donmaz)
  rtklibProtocol.ts     Worker mesaj tipleri
  rtklibClient.ts       Ana iş parçacığı API'si (ilerleme + iptal)
  rtklibAppAdapter.ts   Station -> baz işleri -> BaselineVector (uygulamanıza özel)
  index.ts
  LICENSE-RTKLIB.txt    BSD-2 lisansı (dağıtımda bulunması zorunlu)
rtklib-wasm/
  build.sh, wasm_stubs.c, RTKLIB_VERSION.txt   .wasm'ı yeniden derlemek için
```

## Kurulum (3 adım)

1. `src/rtklib/` klasörünü projenize kopyalayın.
2. Bağımlılığı ekleyin:
   ```
   npm install @bjorn3/browser_wasi_shim@^0.4.2 --legacy-peer-deps
   ```
   `--legacy-peer-deps` gerekli, çünkü projenizde bundan bağımsız, zaten var olan bir vite eş-bağımlılık (peer dependency) çakışması var.
3. `vite.config.ts` içinde iki değişiklik yapın:
   ```ts
   // workbox içinde: wasm'ı çevrimdışı önbelleğe al
   globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2,wasm}'],

   // plugins: [...] dizisinden sonra, üst düzeyde:
   worker: { format: 'es' as const },
   ```

## Uygulamada kullanım (App.tsx)

Mevcut `batchProcessNetworkBaselinesAsync(...)` çağrısının yerine:

```ts
import { batchProcessNetworkBaselinesRtklib } from './rtklib';

const { baselines, failures, warnings } = await batchProcessNetworkBaselinesRtklib(
  stations,
  {
    navFileNames: loadedNavFiles,                  // OPFS'teki .nav/.yyn adları (zorunlu)
    sp3FileNames: loadedSp3File ? [loadedSp3File.fileName] : [],
    atxFileName: uploadedAtxFiles[0],              // OPFS'e yüklediğiniz ANTEX (igs20.atx önerilir)
    elevationMaskDeg: config.elevationMask,
    systems: { gps: true, galileo: true },         // GLONASS şimdilik kapalı önerilir
    minSessionMinutes: config.minSessionMinutes ?? 60,
    longBaselineKm: 15,                            // üstü: iyonosfer + ZTD kestirimi
    intervalSec: 30,                               // 1 s gezici verisini 30 s'ye seyreltir
  },
  (p) => setWorkerProgress({
    type: 'PROGRESS', currentIdx: p.index + (p.result ? 1 : 0), totalJobs: p.total,
    percent: Math.round(((p.index + (p.result ? 1 : 0)) / p.total) * 100),
    currentBaselineId: p.id, fromName: p.fromName, toName: p.toName,
    status: p.result?.ok ? p.result.status : 'FLOAT', ratio: p.result?.ok ? p.result.ratio : 0,
  })
);
setBaselines(baselines);   // yalnızca başarıyla çözülen bazlar
// failures: çözülemeyen bazlar ve gerekçeleri; dengelemeye girmez, kullanıcıya gösterin.
```

Uygulamanızdan bağımsız, alt düzey kullanım için `solveBaselinesWithRtklib(files, jobs, onProgress, signal)` fonksiyonunu kullanabilirsiniz (bkz. `rtklibClient.ts`).

## Varsayılan işlem ayarları

| Ayar | Kısa baz (≤ 15 km) | Uzun baz (> 15 km) |
|---|---|---|
| Frekans | L1+L2 | L1+L2 |
| İyonosfer | yayın modeli (`brdc`) | kestirim (`est-stec`) |
| Troposfer | Saastamoinen | ZTD kestirimi (`est-ztd`) |
| Belirsizlik | continuous, ratio ≥ 3.0 | aynı |
| Gelgit | katı yer gelgiti | katı yer gelgiti |
| Yörünge | SP3 varsa `precise`, yoksa `brdc` | aynı |
| Anten | ATX'ten PCO + PCV (alıcı; SP3 varsa uydu da) | aynı |

Tüm ayarlar `RtklibStaticOptions` ile değiştirilebilir. RTKLIB'in herhangi bir seçeneği `extra` alanıyla doğrudan verilebilir, örneğin `extra: { 'stats-errphase': 0.003 }`.

## Önemli notlar

- **Baz yönü ve koordinatlar:** Vektör referans ucu → gezici yönündedir ve marker'dan marker'adır. Referans ucun koordinatı `Station.x/y/z` değerinden alınır; bu değer yoksa RINEX başlığındaki APPROX POSITION kullanılır. CORS koordinatlarının SPP ile üzerine yazılmaması gerekir.
- **Anten:** Anten tipi, RINEX `ANT # / TYPE` alanındaki 20 karakterlik ANTEX adıdır. Bu ad ATX dosyasında yoksa baz **çözülmez** ve gerekçesi `failures` listesine yazılır. Bunu esnetmek için `allowMissingAntenna: true` verebilirsiniz, ama önerilmez. Gerçek `igs20.atx` dosyasını kullanın; gömülü katalog değerlerinin bir kısmı hatalı.
- **Yükseklik:** Eğik ölçü, mevcut `calculateRawCorrectedAntennaHeight` fonksiyonuyla düşey ARP yüksekliğine çevrilip RTKLIB'e verilir.
- **Sıkıştırılmış dosyalar:** `.gz` dosyaları otomatik açılır. Unix `.Z` ve Hatanaka (`.crx`, `.yyd`) dosyaları desteklenmez; anlaşılır bir hata verilir. Bunları önce düz RINEX'e çevirin.
- **Kovaryans:** RTKLIB'in verdiği formal kovaryans iyimserdir (FIX bazlarda mm altı). Ağ dengelemesindeki sonsal varyans faktörü (UWE) bunu ölçekler. Ayrıca ek bir büyütme yapmayın.
- **FIX epok oranı:** `diagnostics` alanında "FIX epok oranı" olarak gösterilir. Bu oran, eski kodunuzdaki `fixedAmbiguityPct` ile aynı anlamda değildir; bu yüzden o alana yazılmaz ve dengelemedeki ağırlık düşürmeyi tetiklemez.
- **Bellek:** Her baz ayrı bir WASM örneğinde, temiz bellekle çözülür (en fazla 2 GB). 24 saatlik 30 s CORS dosyaları sorunsuz çalışır.

## Doğrulama (bu paket hazırlanırken)

- Aynı `.conf` ve aynı RINEX verisiyle WASM ve yerel `gcc` derlemesi karşılaştırıldı. Dört senaryoda sonuçlar 0,0000 mm farkla aynıydı: ATX'siz, ATX + anten tipli, uzun baz ayarları zorlanmış, ATX'te bulunmayan anten (bu sonuncusu beklendiği gibi hata verdi).
- Başsız (headless) Chrome'da Vite + PWA derlemesiyle çalıştırıldı. Sunucu kapatılıp tarayıcı çevrimdışına alındıktan sonra sayfa yeniden yüklendi ve aynı FIX sonucu üretildi.

## Yeniden derleme

```
WASI_SDK=/yol/wasi-sdk-25.0-x86_64-linux RTKLIB=/yol/RTKLIB ./rtklib-wasm/build.sh
```

wasi-sdk: https://github.com/WebAssembly/wasi-sdk/releases · RTKLIB-EX: https://github.com/rtklibexplorer/RTKLIB

## Lisans

RTKLIB BSD-2 lisanslıdır (Copyright (c) 2007-2020, T. Takasu). Derlenmiş biçimde dağıtırken `LICENSE-RTKLIB.txt` metni uygulamada ya da dokümantasyonda yer almalıdır; örneğin bir "Hakkında" ekranında. `@bjorn3/browser_wasi_shim` MIT / Apache-2.0 lisanslıdır.
