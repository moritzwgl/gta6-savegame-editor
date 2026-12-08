import { readU32LE } from "./bytes.js";

/**
 * Pure-JS Raw LZ4 Block Codec (no frame header, matches GTA VI JSAV payload).
 */

const MINMATCH = 4;
const MFLIMIT = 12;
const LASTLITERALS = 5;
const HASH_LOG = 16;
const HASH_SIZE = 1 << HASH_LOG;
const MAX_DISTANCE = 65535;
const LZ4_HASH_MUL = 2654435761;

function hash4(buf, pos) {
  const v = readU32LE(buf, pos);
  return Math.imul(v, LZ4_HASH_MUL) >>> (32 - HASH_LOG);
}

/**
 * Decompress a raw LZ4 block into a Uint8Array.
 */
export function lz4DecompressBlock(src, maxOut) {
  const limit = maxOut || Math.max(src.length * 8, 65536);
  const dst = new Uint8Array(limit);
  let sp = 0;
  let dp = 0;

  while (sp < src.length) {
    const token = src[sp++];
    let litLen = token >>> 4;
    if (litLen === 15) {
      let b;
      do {
        if (sp >= src.length) throw new Error("LZ4 corrupt literal length");
        b = src[sp++];
        litLen += b;
      } while (b === 255);
    }

    if (sp + litLen > src.length) {
      throw new Error("LZ4 literal overrun");
    }
    if (dp + litLen > dst.length) {
      throw new Error("LZ4 output buffer exceeded maxOut");
    }
    dst.set(src.subarray(sp, sp + litLen), dp);
    sp += litLen;
    dp += litLen;

    if (sp >= src.length) break;

    if (sp + 2 > src.length) throw new Error("LZ4 truncated match offset");
    const offset = src[sp] | (src[sp + 1] << 8);
    sp += 2;
    if (offset === 0 || offset > dp) {
      throw new Error(`LZ4 invalid match offset ${offset} at dp=${dp}`);
    }

    let matchLen = (token & 0x0f) + MINMATCH;
    if ((token & 0x0f) === 15) {
      let b;
      do {
        if (sp >= src.length) throw new Error("LZ4 corrupt match length");
        b = src[sp++];
        matchLen += b;
      } while (b === 255);
    }

    if (dp + matchLen > dst.length) {
      throw new Error("LZ4 match overrun");
    }

    let mp = dp - offset;
    for (let i = 0; i < matchLen; i++) {
      dst[dp++] = dst[mp++];
    }
  }

  return dst.slice(0, dp);
}

function writeLengthExt(out, op, len) {
  while (len >= 255) {
    out[op++] = 255;
    len -= 255;
  }
  out[op++] = len;
  return op;
}

/**
 * Compress a Uint8Array into a raw LZ4 block.
 */
export function lz4CompressBlock(src) {
  const n = src.length;
  const maxDst = n + Math.floor(n / 255) + 16;
  const out = new Uint8Array(maxDst);

  if (n < MFLIMIT + 1) {
    let op = 0;
    if (n >= 15) {
      out[op++] = 0xf0;
      op = writeLengthExt(out, op, n - 15);
    } else {
      out[op++] = n << 4;
    }
    out.set(src.subarray(0, n), op);
    return out.slice(0, op + n);
  }

  const hashTable = new Int32Array(HASH_SIZE).fill(-1);
  const mfLimit = n - MFLIMIT;
  const matchLimit = n - LASTLITERALS;

  let ip = 0;
  let anchor = 0;
  let op = 0;

  hashTable[hash4(src, ip)] = ip;
  ip++;

  while (ip <= mfLimit) {
    let forwardIp = ip;
    let step = 1;
    let searchMatchNb = 1 << 6;
    let ref = -1;

    while (true) {
      ip = forwardIp;
      forwardIp += step;
      step = searchMatchNb++ >>> 6;
      if (forwardIp > mfLimit) {
        ref = -1;
        break;
      }
      const h = hash4(src, ip);
      ref = hashTable[h];
      hashTable[h] = ip;
      if (ref >= 0 && ip - ref <= MAX_DISTANCE && readU32LE(src, ref) === readU32LE(src, ip)) {
        break;
      }
    }

    if (ref < 0) break;

    while (ip > anchor && ref > 0 && src[ip - 1] === src[ref - 1]) {
      ip--;
      ref--;
    }

    const litLen = ip - anchor;
    let tokenPos = op++;
    if (litLen >= 15) {
      out[tokenPos] = 0xf0;
      op = writeLengthExt(out, op, litLen - 15);
    } else {
      out[tokenPos] = litLen << 4;
    }
    out.set(src.subarray(anchor, ip), op);
    op += litLen;

    while (true) {
      const offset = ip - ref;
      out[op++] = offset & 0xff;
      out[op++] = (offset >>> 8) & 0xff;

      ip += MINMATCH;
      ref += MINMATCH;
      let matchLen = 0;
      while (ip < matchLimit && src[ip] === src[ref]) {
        ip++;
        ref++;
        matchLen++;
      }

      if (matchLen >= 15) {
        out[tokenPos] |= 0x0f;
        op = writeLengthExt(out, op, matchLen - 15);
      } else {
        out[tokenPos] |= matchLen;
      }

      anchor = ip;
      if (ip > mfLimit) break;

      hashTable[hash4(src, ip - 2)] = ip - 2;
      const h = hash4(src, ip);
      const nextRef = hashTable[h];
      hashTable[h] = ip;
      if (
        nextRef >= 0 &&
        ip - nextRef <= MAX_DISTANCE &&
        readU32LE(src, nextRef) === readU32LE(src, ip)
      ) {
        ref = nextRef;
        tokenPos = op++;
        out[tokenPos] = 0;
        continue;
      }
      break;
    }

    ip++;
  }

  const lastLit = n - anchor;
  if (lastLit >= 15) {
    out[op++] = 0xf0;
    op = writeLengthExt(out, op, lastLit - 15);
  } else {
    out[op++] = lastLit << 4;
  }
  out.set(src.subarray(anchor, n), op);
  op += lastLit;

  return out.slice(0, op);
}
