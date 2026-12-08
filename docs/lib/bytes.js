const textEncoder = new TextEncoder();
const textDecoderUtf8 = new TextDecoder("utf-8");

export function toU8(input) {
  if (input instanceof Uint8Array && input.constructor === Uint8Array) return input;
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  return Uint8Array.from(input);
}

export function concatBytes(parts) {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

export function bytesEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function readU16LE(buf, off = 0) {
  return (buf[off] | (buf[off + 1] << 8)) >>> 0;
}

export function readU32LE(buf, off = 0) {
  return (buf[off] | (buf[off + 1] << 8) | (buf[off + 2] << 16) | (buf[off + 3] << 24)) >>> 0;
}

export function readU32BE(buf, off = 0) {
  return ((buf[off] << 24) | (buf[off + 1] << 16) | (buf[off + 2] << 8) | buf[off + 3]) >>> 0;
}

export function readU64LE(buf, off = 0) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  return dv.getBigUint64(off, true);
}

export function readF32LE(buf, off = 0) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  return dv.getFloat32(off, true);
}

export function writeU16LE(buf, val, off = 0) {
  const v = val >>> 0;
  buf[off] = v & 0xff;
  buf[off + 1] = (v >>> 8) & 0xff;
}

export function writeU32LE(buf, val, off = 0) {
  const v = val >>> 0;
  buf[off] = v & 0xff;
  buf[off + 1] = (v >>> 8) & 0xff;
  buf[off + 2] = (v >>> 16) & 0xff;
  buf[off + 3] = (v >>> 24) & 0xff;
}

export function writeU32BE(buf, val, off = 0) {
  const v = val >>> 0;
  buf[off] = (v >>> 24) & 0xff;
  buf[off + 1] = (v >>> 16) & 0xff;
  buf[off + 2] = (v >>> 8) & 0xff;
  buf[off + 3] = v & 0xff;
}

export function writeU64LE(buf, val, off = 0) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  dv.setBigUint64(off, BigInt.asUintN(64, BigInt(val)), true);
}

export function writeU64BE(buf, val, off = 0) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  dv.setBigUint64(off, BigInt.asUintN(64, BigInt(val)), false);
}

export function writeF32LE(buf, val, off = 0) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  dv.setFloat32(off, Number(val), true);
}

export function utf8Encode(str) {
  return textEncoder.encode(String(str));
}

export function utf8Decode(buf) {
  return textDecoderUtf8.decode(buf);
}

export function asciiEncode(str) {
  const s = String(str);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) {
    out[i] = s.charCodeAt(i) & 0xff;
  }
  return out;
}

export function asciiDecode(buf) {
  let out = "";
  const chunk = 0x8000;
  for (let i = 0; i < buf.length; i += chunk) {
    out += String.fromCharCode(...buf.subarray(i, i + chunk));
  }
  return out;
}

export function readUtf16Fixed(buf, offset, byteLen) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const chars = Math.floor(byteLen / 2);
  let out = "";
  for (let i = 0; i < chars; i++) {
    const code = dv.getUint16(offset + i * 2, true);
    if (code === 0) break;
    out += String.fromCharCode(code);
  }
  return out;
}

export function writeUtf16Fixed(buf, offset, byteLen, text) {
  buf.fill(0, offset, offset + byteLen);
  if (!text) return;
  const maxChars = Math.floor(byteLen / 2) - 1;
  const trimmed = String(text).slice(0, Math.max(0, maxChars));
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  for (let i = 0; i < trimmed.length; i++) {
    dv.setUint16(offset + i * 2, trimmed.charCodeAt(i), true);
  }
}

export function readAsciiFixed(buf, offset, byteLen) {
  let end = offset + byteLen;
  for (let i = offset; i < offset + byteLen; i++) {
    if (buf[i] === 0) {
      end = i;
      break;
    }
  }
  return asciiDecode(buf.subarray(offset, end));
}

export function writeAsciiFixed(buf, offset, byteLen, text) {
  buf.fill(0, offset, offset + byteLen);
  if (!text) return;
  const trimmed = String(text).slice(0, byteLen - 1);
  for (let i = 0; i < trimmed.length; i++) {
    buf[offset + i] = trimmed.charCodeAt(i) & 0xff;
  }
}

export function base64ToBytes(b64) {
  const binary = atob(String(b64).replace(/\s+/g, ""));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function bytesToBase64(bytes) {
  const u8 = toU8(bytes);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < u8.length; i += chunk) {
    binary += String.fromCharCode(...u8.subarray(i, i + chunk));
  }
  return btoa(binary);
}
