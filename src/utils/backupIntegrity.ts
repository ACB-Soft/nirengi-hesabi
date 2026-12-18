/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * Nirengi & GNSS Dengeleme - Yedek Dosyası Bütünlük ve HMAC Doğrulama Modülü
 * Dosyaların dışarıda manuel olarak değiştirilip değiştirilmediğini
 * Gizli Anahtarlı HMAC-SHA256 algoritması ile doğrular.
 */

const SECRET_HMAC_KEY = 'BSR_MAPS_GNSS_NIRENGI_HMAC_SECRET_KEY_2026_#GEODETIC_SECURE!';

// SHA-256 Constants
const K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

function rotr(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

function sha256Bytes(data: Uint8Array): Uint8Array {
  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const dataLen = data.length;
  const bitLen = dataLen * 8;
  const kZeros = (448 - ((dataLen * 8 + 8) % 512) + 512) % 512 / 8;
  const paddedLen = dataLen + 1 + kZeros + 8;
  const padded = new Uint8Array(paddedLen);
  padded.set(data);
  padded[dataLen] = 0x80;

  const view = new DataView(padded.buffer);
  const highBits = Math.floor(bitLen / 0x100000000);
  const lowBits = bitLen >>> 0;
  view.setUint32(paddedLen - 8, highBits, false);
  view.setUint32(paddedLen - 4, lowBits, false);

  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  outView.setUint32(20, h5, false);
  outView.setUint32(24, h6, false);
  outView.setUint32(28, h7, false);
  return out;
}

/**
 * Calculates HMAC-SHA256 for a message using the given key
 */
export function hmacSha256(message: string, key = SECRET_HMAC_KEY): string {
  const encoder = new TextEncoder();
  const keyBytesRaw = encoder.encode(key);
  const msgBytes = encoder.encode(message);

  const blockSize = 64;
  const keyBytes: Uint8Array = keyBytesRaw.length > blockSize ? sha256Bytes(keyBytesRaw) : keyBytesRaw;
  const paddedKey = new Uint8Array(blockSize);
  paddedKey.set(keyBytes);

  const oKeyPad = new Uint8Array(blockSize);
  const iKeyPad = new Uint8Array(blockSize);
  for (let i = 0; i < blockSize; i++) {
    oKeyPad[i] = paddedKey[i] ^ 0x5c;
    iKeyPad[i] = paddedKey[i] ^ 0x36;
  }

  const innerData = new Uint8Array(blockSize + msgBytes.length);
  innerData.set(iKeyPad, 0);
  innerData.set(msgBytes, blockSize);
  const innerHash = sha256Bytes(innerData);

  const outerData = new Uint8Array(blockSize + 32);
  outerData.set(oKeyPad, 0);
  outerData.set(innerHash, blockSize);
  const outerHash = sha256Bytes(outerData);

  return Array.from(outerHash)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
/**
 * Normalizes an archive file path across Windows and Unix conventions,
 * removing leading slashes and relative path indicators.
 */
export function normalizeArchivePath(p: string): string {
  if (!p) return '';
  return p.replace(/\\/g, '/').replace(/^\.?\/+/, '').trim();
}

/**
 * Checks whether an entry is an OS-generated artifact, directory indicator,
 * or temporary junk file that should not be counted as unauthorized data.
 */
export function isArchiveIgnoredFile(p: string): boolean {
  const clean = normalizeArchivePath(p).toLowerCase();
  const base = clean.split('/').pop() || '';
  return (
    clean.length === 0 ||
    clean.endsWith('/') ||
    clean.startsWith('__macosx/') ||
    clean.includes('/__macosx/') ||
    base === '.ds_store' ||
    base === 'thumbs.db' ||
    base === 'desktop.ini' ||
    base.startsWith('._')
  );
}

/**
 * Normalizes an object recursively by sorting all dictionary keys
 * (ignoring signature, integrity, and checksum fields, and filtering out undefined properties)
 * so that the resulting JSON string is deterministic and matches JSON.stringify output.
 */
export function canonicalizeJSON(obj: any): string {
  if (obj === undefined) {
    return 'null';
  }
  if (obj === null || typeof obj !== 'object') {
    return JSON.stringify(obj);
  }

  // Handle Date or objects with custom toJSON method
  if (typeof obj.toJSON === 'function') {
    return canonicalizeJSON(obj.toJSON());
  }

  if (Array.isArray(obj)) {
    return '[' + obj.map((item) => (item === undefined ? 'null' : canonicalizeJSON(item))).join(',') + ']';
  }

  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined && k !== 'signature' && k !== 'integrity' && k !== 'checksum' && k !== 'hmac')
    .sort();

  const parts = keys.map((k) => `${JSON.stringify(k)}:${canonicalizeJSON(obj[k])}`);
  return '{' + parts.join(',') + '}';
}

/**
 * Signs backup payload by generating HMAC-SHA256 signature
 */
export function signBackupData<T extends Record<string, any>>(data: T): T & {
  signature: string;
  integrity: {
    algorithm: string;
    signedAt: string;
    verifiedFieldCount: number;
  };
} {
  // Deep clone to strip undefined fields so in-memory object strictly matches JSON-serialized payload
  const cleanData: T = JSON.parse(JSON.stringify(data));
  const canonical = canonicalizeJSON(cleanData);
  const signature = hmacSha256(canonical);

  return {
    ...cleanData,
    signature,
    integrity: {
      algorithm: 'HMAC-SHA256',
      signedAt: new Date().toISOString(),
      verifiedFieldCount: Object.keys(cleanData).length,
    },
  };
}

export interface VerificationResult {
  isValid: boolean;
  hasSignature: boolean;
  message?: string;
}

/**
 * Verifies whether the backup data's HMAC matches its payload.
 */
export function verifyBackupIntegrity(data: any): VerificationResult {
  if (!data || typeof data !== 'object') {
    return {
      isValid: false,
      hasSignature: false,
      message: 'Geçersiz dosya formatı',
    };
  }

  const existingSignature = data.signature || data.integrity?.signature || data.checksum || data.hmac;

  if (!existingSignature) {
    return {
      isValid: false,
      hasSignature: false,
      message: 'Dosyada bütünlük doğrulaması (HMAC imzası) bulunamadı.',
    };
  }

  // Clean undefined keys before canonicalizing to match original signature computation
  const cleanData = JSON.parse(JSON.stringify(data));
  const canonical = canonicalizeJSON(cleanData);
  const expectedSignature = hmacSha256(canonical);

  if (existingSignature.toLowerCase().trim() === expectedSignature.toLowerCase().trim()) {
    return {
      isValid: true,
      hasSignature: true,
      message: 'Bütünlük doğrulandı: Dosya orijinal ve değiştirilmemiş.',
    };
  }

  return {
    isValid: false,
    hasSignature: true,
    message: 'Doğrulama Başarısız: Bu dosya üzerindeki ölçüm veya dengeleme verileri harici olarak değiştirilmiştir.',
  };
}

/**
 * Computes SHA-256 hash as hexadecimal string for binary data or text
 */
export function sha256Hex(data: Uint8Array | string): string {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  const hash = sha256Bytes(bytes);
  return Array.from(hash)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export interface ArchiveManifestFile {
  path: string;
  size: number;
  sha256: string;
}

export interface ArchiveManifest {
  app: string;
  version: string;
  projectId: string;
  projectName: string;
  createdAt: string;
  files: ArchiveManifestFile[];
  signature?: string;
  integrity?: {
    algorithm: string;
    signedAt: string;
    totalFiles: number;
  };
}

/**
 * Signs an archive manifest containing all files and their SHA-256 hashes
 */
export function signArchiveManifest(manifest: Omit<ArchiveManifest, 'signature' | 'integrity'>): ArchiveManifest {
  const cleanManifest = JSON.parse(JSON.stringify(manifest));
  const canonical = canonicalizeJSON(cleanManifest);
  const signature = hmacSha256(canonical);

  return {
    ...cleanManifest,
    signature,
    integrity: {
      algorithm: 'HMAC-SHA256',
      signedAt: new Date().toISOString(),
      totalFiles: cleanManifest.files.length,
    },
  };
}

export interface ArchiveVerificationResult {
  isValid: boolean;
  hasManifest: boolean;
  tamperedFiles: string[];
  missingFiles: string[];
  extraFiles: string[];
  signedAt?: string;
  totalFilesVerified: number;
  message: string;
}

/**
 * Verifies archive manifest signature and checks whether any file has been tampered with
 */
export function verifyArchiveManifest(
  manifest: ArchiveManifest,
  actualFiles: Map<string, Uint8Array>
): ArchiveVerificationResult {
  if (!manifest || typeof manifest !== 'object') {
    return {
      isValid: false,
      hasManifest: false,
      tamperedFiles: [],
      missingFiles: [],
      extraFiles: [],
      totalFilesVerified: 0,
      message: 'Geçersiz arşiv manifestosu.',
    };
  }

  const existingSignature = manifest.signature;
  if (!existingSignature) {
    return {
      isValid: false,
      hasManifest: false,
      tamperedFiles: [],
      missingFiles: [],
      extraFiles: [],
      totalFilesVerified: 0,
      message: 'Arşivde kriptografik HMAC imzası bulunamadı.',
    };
  }

  // 1. Verify manifest HMAC signature
  const cleanManifest = JSON.parse(JSON.stringify(manifest));
  const canonical = canonicalizeJSON(cleanManifest);
  const expectedSignature = hmacSha256(canonical);

  if (existingSignature.toLowerCase().trim() !== expectedSignature.toLowerCase().trim()) {
    return {
      isValid: false,
      hasManifest: true,
      tamperedFiles: ['archive_manifest.json'],
      missingFiles: [],
      extraFiles: [],
      totalFilesVerified: 0,
      message: 'Güvenlik Uyarısı: Arşiv manifestosu veya HMAC dijital imzası harici olarak tahrif edilmiş!',
    };
  }

  // 2. Normalize actual files map (ignoring OS metadata artifacts and directories)
  const normalizedActualFiles = new Map<string, Uint8Array>();
  actualFiles.forEach((bytes, rawPath) => {
    const norm = normalizeArchivePath(rawPath);
    if (!isArchiveIgnoredFile(norm)) {
      normalizedActualFiles.set(norm, bytes);
    }
  });

  // 3. Verify all files recorded in manifest
  const tamperedFiles: string[] = [];
  const missingFiles: string[] = [];
  const manifestPaths = new Set<string>();

  for (const item of manifest.files || []) {
    const normPath = normalizeArchivePath(item.path);
    manifestPaths.add(normPath);
    const content = normalizedActualFiles.get(normPath);

    if (!content) {
      missingFiles.push(normPath);
      continue;
    }

    // Verify SHA-256 hash of actual file content
    const actualHash = sha256Hex(content);
    if (actualHash.toLowerCase() !== item.sha256.toLowerCase()) {
      tamperedFiles.push(normPath);
    }
  }

  // 4. Check for unauthorized injected extra files (excluding archive_manifest.json and OS artifacts)
  const extraFiles: string[] = [];
  normalizedActualFiles.forEach((_, normPath) => {
    if (normPath !== 'archive_manifest.json' && !manifestPaths.has(normPath)) {
      extraFiles.push(normPath);
    }
  });

  const isValid = tamperedFiles.length === 0 && missingFiles.length === 0 && extraFiles.length === 0;

  let message = 'Bütünlük Doğrulandı: Tüm ölçü ve dengeleme dosyaları orijinal ve değiştirilmemiş.';
  if (!isValid) {
    const reasons: string[] = [];
    if (tamperedFiles.length > 0) reasons.push(`Değiştirilmiş dosya (${tamperedFiles.join(', ')})`);
    if (missingFiles.length > 0) reasons.push(`Eksik dosya (${missingFiles.join(', ')})`);
    if (extraFiles.length > 0) reasons.push(`İzinsiz eklenmiş dosya (${extraFiles.join(', ')})`);
    message = `Tahrifat Uyarısı: ${reasons.join(' | ')}`;
  }

  return {
    isValid,
    hasManifest: true,
    tamperedFiles,
    missingFiles,
    extraFiles,
    signedAt: manifest.integrity?.signedAt,
    totalFilesVerified: manifest.files?.length || 0,
    message,
  };
}

