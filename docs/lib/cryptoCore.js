import { bytesToBase64, readU32BE, readU32LE, base64ToBytes, bytesEqual, writeU32BE, writeU64BE } from "./bytes.js";

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/**
 * Parse a `.gtavi-keys.json` plain object into runtime TFIT2 + HMAC key tables.
 */
export function parseKeysJson(raw) {
  if (!raw || typeof raw !== "object") {
    throw new Error("Invalid keys JSON object.");
  }
  const iv = base64ToBytes(raw.iv);
  const inBoxFlat = base64ToBytes(raw.inBox);
  const outBoxFlat = base64ToBytes(raw.outBox);
  const tFlat = base64ToBytes(raw.T);
  const rkFlat = base64ToBytes(raw.rk);

  if (iv.length !== 16 || inBoxFlat.length !== 4096 || outBoxFlat.length !== 4096 || tFlat.length !== 16384 || rkFlat.length !== 240) {
    throw new Error("Invalid TFIT2 table sizes in keys file.");
  }
  if (!Array.isArray(raw.hmacInnerH) || raw.hmacInnerH.length !== 8 || !Array.isArray(raw.hmacOuterH) || raw.hmacOuterH.length !== 8) {
    throw new Error("Invalid HMAC midstates in keys file.");
  }

  const inBox = Array.from({ length: 16 }, (_, i) => inBoxFlat.subarray(i * 256, (i + 1) * 256));
  const outBox = Array.from({ length: 16 }, (_, i) => outBoxFlat.subarray(i * 256, (i + 1) * 256));
  const T = Array.from({ length: 16 }, (_, ti) => {
    const arr = new Uint32Array(256);
    for (let i = 0; i < 256; i++) arr[i] = readU32LE(tFlat, (ti * 256 + i) * 4);
    return arr;
  });
  const rk = new Uint32Array(60);
  for (let i = 0; i < 60; i++) rk[i] = readU32LE(rkFlat, i * 4);

  return {
    sourceSha256: raw.sourceSha256 ?? null,
    iv,
    inBox,
    T,
    rk,
    outBox,
    hmacInnerH: raw.hmacInnerH.map((n) => n >>> 0),
    hmacOuterH: raw.hmacOuterH.map((n) => n >>> 0),
  };
}

/**
 * Serialize runtime keys back into a JSON-compatible object (useful for tests/exports).
 */
export function serializeKeysJson(keys) {
  const flatConcat = (arr, byteLen) => {
    const out = new Uint8Array(arr.length * byteLen);
    for (let i = 0; i < arr.length; i++) out.set(arr[i], i * byteLen);
    return out;
  };
  const tBytes = new Uint8Array(keys.T.length * 256 * 4);
  for (let ti = 0; ti < keys.T.length; ti++) {
    for (let i = 0; i < 256; i++) {
      const idx = (ti * 256 + i) * 4;
      const v = keys.T[ti][i] >>> 0;
      tBytes[idx] = v & 0xff;
      tBytes[idx + 1] = (v >>> 8) & 0xff;
      tBytes[idx + 2] = (v >>> 16) & 0xff;
      tBytes[idx + 3] = (v >>> 24) & 0xff;
    }
  }
  const rkBytes = new Uint8Array(60 * 4);
  for (let i = 0; i < 60; i++) {
    const v = keys.rk[i] >>> 0;
    rkBytes[i * 4] = v & 0xff;
    rkBytes[i * 4 + 1] = (v >>> 8) & 0xff;
    rkBytes[i * 4 + 2] = (v >>> 16) & 0xff;
    rkBytes[i * 4 + 3] = (v >>> 24) & 0xff;
  }
  return {
    sourceSha256: keys.sourceSha256,
    iv: bytesToBase64(keys.iv),
    inBox: bytesToBase64(flatConcat(keys.inBox, 256)),
    T: bytesToBase64(tBytes),
    rk: bytesToBase64(rkBytes),
    outBox: bytesToBase64(flatConcat(keys.outBox, 256)),
    hmacInnerH: Array.from(keys.hmacInnerH, (n) => n >>> 0),
    hmacOuterH: Array.from(keys.hmacOuterH, (n) => n >>> 0),
  };
}

/**
 * Single 16-byte TFIT2 white-box AES-256 block transform.
 */
export function tfitAesBlock(inp, out, keys) {
  const { inBox, T, rk, outBox } = keys;
  const [t1be, t1fe, t23e, t27e, t2be, t2fe, t33e, t37e, t3be, t3fe, t43e, t47e, t4be, t4fe, t53e, t57e] = T;

  let s0 = (((inBox[0][inp[0]] << 24) | (inBox[1][inp[1]] << 16) | (inBox[2][inp[2]] << 8) | inBox[3][inp[3]]) ^ rk[0]) >>> 0;
  let s1 = (((inBox[4][inp[4]] << 24) | (inBox[5][inp[5]] << 16) | (inBox[6][inp[6]] << 8) | inBox[7][inp[7]]) ^ rk[1]) >>> 0;
  let s2 = (((inBox[8][inp[8]] << 24) | (inBox[9][inp[9]] << 16) | (inBox[10][inp[10]] << 8) | inBox[11][inp[11]]) ^ rk[2]) >>> 0;
  let s3 = (((inBox[12][inp[12]] << 24) | (inBox[13][inp[13]] << 16) | (inBox[14][inp[14]] << 8) | inBox[15][inp[15]]) ^ rk[3]) >>> 0;

  let r = 0;
  let ki = 4;
  let t0, t1, t2, t3;
  while (true) {
    t0 = (t2fe[(s1 >>> 16) & 0xff] ^ t43e[(s2 >>> 8) & 0xff] ^ t1be[s0 >>> 24] ^ t57e[s3 & 0xff] ^ rk[ki]) >>> 0;
    t1 = (t53e[(s3 >>> 8) & 0xff] ^ t3fe[(s2 >>> 16) & 0xff] ^ t2be[s1 >>> 24] ^ t27e[s0 & 0xff] ^ rk[ki + 1]) >>> 0;
    t2 = (t4fe[(s3 >>> 16) & 0xff] ^ t23e[(s0 >>> 8) & 0xff] ^ t3be[s2 >>> 24] ^ t37e[s1 & 0xff] ^ rk[ki + 2]) >>> 0;
    t3 = (t33e[(s1 >>> 8) & 0xff] ^ t1fe[(s0 >>> 16) & 0xff] ^ t4be[s3 >>> 24] ^ t47e[s2 & 0xff] ^ rk[ki + 3]) >>> 0;
    if (r === 12) break;
    r += 2;
    s0 = (t2fe[(t1 >>> 16) & 0xff] ^ t43e[(t2 >>> 8) & 0xff] ^ t1be[t0 >>> 24] ^ t57e[t3 & 0xff] ^ rk[ki + 4]) >>> 0;
    s1 = (t53e[(t3 >>> 8) & 0xff] ^ t3fe[(t2 >>> 16) & 0xff] ^ t2be[t1 >>> 24] ^ t27e[t0 & 0xff] ^ rk[ki + 5]) >>> 0;
    s2 = (t23e[(t0 >>> 8) & 0xff] ^ t4fe[(t3 >>> 16) & 0xff] ^ t3be[t2 >>> 24] ^ t37e[t1 & 0xff] ^ rk[ki + 6]) >>> 0;
    s3 = (t1fe[(t0 >>> 16) & 0xff] ^ t33e[(t1 >>> 8) & 0xff] ^ t4be[t3 >>> 24] ^ t47e[t2 & 0xff] ^ rk[ki + 7]) >>> 0;
    ki += 8;
  }

  out[0] = outBox[0][t0 >>> 24];
  out[1] = outBox[1][(t1 >>> 16) & 0xff];
  out[2] = outBox[2][(t2 >>> 8) & 0xff];
  out[3] = outBox[3][t3 & 0xff];
  out[4] = outBox[4][t1 >>> 24];
  out[5] = outBox[5][(t2 >>> 16) & 0xff];
  out[6] = outBox[6][(t3 >>> 8) & 0xff];
  out[7] = outBox[7][t0 & 0xff];
  out[8] = outBox[8][t2 >>> 24];
  out[9] = outBox[9][(t3 >>> 16) & 0xff];
  out[10] = outBox[10][(t0 >>> 8) & 0xff];
  out[11] = outBox[11][t1 & 0xff];
  out[12] = outBox[12][t3 >>> 24];
  out[13] = outBox[13][(t0 >>> 16) & 0xff];
  out[14] = outBox[14][(t1 >>> 8) & 0xff];
  out[15] = outBox[15][t2 & 0xff];
}

/**
 * Encrypt or decrypt a Uint8Array using TFIT2 AES-256-CTR (big-endian 128-bit counter).
 */
export function tfitAesCtr(data, keys) {
  const ctr = new Uint8Array(keys.iv);
  const ks = new Uint8Array(16);
  const out = new Uint8Array(data.length);

  for (let off = 0; off < data.length; off += 16) {
    tfitAesBlock(ctr, ks, keys);
    for (let j = 15; j >= 0; j--) {
      ctr[j] = (ctr[j] + 1) & 0xff;
      if (ctr[j] !== 0) break;
    }
    const n = Math.min(16, data.length - off);
    for (let j = 0; j < n; j++) {
      out[off + j] = data[off + j] ^ ks[j];
    }
  }
  return out;
}

/**
 * PKCS#7 pad (always appends 1..16 bytes).
 */
export function pkcs7Pad(buf, blockSize = 16) {
  const padLen = blockSize - (buf.length & (blockSize - 1));
  const out = new Uint8Array(buf.length + padLen);
  out.set(buf, 0);
  out.fill(padLen, buf.length);
  return out;
}

/**
 * PKCS#7 unpad with padding validation.
 */
export function pkcs7Unpad(buf, blockSize = 16) {
  if (buf.length === 0 || (buf.length & (blockSize - 1)) !== 0) {
    throw new Error("Invalid PKCS#7 padded buffer length");
  }
  const padLen = buf[buf.length - 1];
  if (padLen < 1 || padLen > blockSize) {
    throw new Error(`Invalid PKCS#7 padding byte: ${padLen}`);
  }
  for (let i = buf.length - padLen; i < buf.length; i++) {
    if (buf[i] !== padLen) {
      throw new Error("Corrupt PKCS#7 padding bytes");
    }
  }
  return buf.subarray(0, buf.length - padLen);
}

/**
 * Standard SHA-256 starting from a 32-byte midstate H and prefix byte count.
 */
export function sha256FromMidstate(initH, prefixBytes, msg) {
  const rotr = (x, n) => ((x >>> n) | (x << (32 - n))) >>> 0;
  const totalLen = prefixBytes + msg.length;
  const padLen = (55 - (msg.length % 64) + 64) % 64;
  const padded = new Uint8Array(msg.length + 1 + padLen + 8);
  padded.set(msg, 0);
  padded[msg.length] = 0x80;
  writeU64BE(padded, BigInt(totalLen) * 8n, padded.length - 8);

  const H = initH.slice();
  const W = new Uint32Array(64);
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) W[i] = readU32BE(padded, off + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = (rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3)) >>> 0;
      const s1 = (rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10)) >>> 0;
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const S1 = (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) >>> 0;
      const ch = ((e & f) ^ (~e & g)) >>> 0;
      const t1 = (h + S1 + ch + SHA256_K[i] + W[i]) >>> 0;
      const S0 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) >>> 0;
      const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      const t2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0;
    H[1] = (H[1] + b) >>> 0;
    H[2] = (H[2] + c) >>> 0;
    H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0;
    H[5] = (H[5] + f) >>> 0;
    H[6] = (H[6] + g) >>> 0;
    H[7] = (H[7] + h) >>> 0;
  }

  const out = new Uint8Array(32);
  for (let i = 0; i < 8; i++) writeU32BE(out, H[i], i * 4);
  return out;
}

/**
 * Compute the 32-byte HMAC-SHA256 integrity trailer for a SARC file (over header + ciphertext).
 */
export function computeSarcTrailer(file0WithoutTrailer, keys) {
  const inner = sha256FromMidstate(keys.hmacInnerH, 64, file0WithoutTrailer);
  return sha256FromMidstate(keys.hmacOuterH, 64, inner);
}

/**
 * Verify a SARC file's 32-byte trailing HMAC-SHA256 signature.
 */
export function verifySarcTrailer(file0Buf, keys) {
  if (file0Buf.length < 0x170 + 32) return false;
  const body = file0Buf.subarray(0, file0Buf.length - 32);
  const expected = file0Buf.subarray(file0Buf.length - 32);
  const actual = computeSarcTrailer(body, keys);
  return bytesEqual(actual, expected);
}
