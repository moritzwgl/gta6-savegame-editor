import { concatBytes, toU8, utf8Encode, writeU16LE, writeU32LE } from "./bytes.js";

let crcTable = null;
export function computeCrc32(buf) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) {
        c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      }
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = crcTable[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Create an uncompressed (STORE method 0) ZIP archive Uint8Array in pure JS.
 * @param {Array<{ name: string, data: Uint8Array }>} entries
 */
export function createZipBytes(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = utf8Encode(String(entry.name).replace(/\\/g, "/"));
    const data = toU8(entry.data);
    const crc = computeCrc32(data);

    const localHdr = new Uint8Array(30);
    writeU32LE(localHdr, 0x04034b50, 0);
    writeU16LE(localHdr, 20, 4); // version needed
    writeU16LE(localHdr, 0x0800, 6); // UTF-8 filename flag
    writeU16LE(localHdr, 0, 8); // STORE
    writeU16LE(localHdr, 0, 10);
    writeU16LE(localHdr, 0, 12);
    writeU32LE(localHdr, crc, 14);
    writeU32LE(localHdr, data.length >>> 0, 18);
    writeU32LE(localHdr, data.length >>> 0, 22);
    writeU16LE(localHdr, nameBuf.length, 26);
    writeU16LE(localHdr, 0, 28);

    localParts.push(localHdr, nameBuf, data);

    const cdHdr = new Uint8Array(46);
    writeU32LE(cdHdr, 0x02014b50, 0);
    writeU16LE(cdHdr, 20, 4); // version made by
    writeU16LE(cdHdr, 20, 6); // version needed
    writeU16LE(cdHdr, 0x0800, 8); // UTF-8
    writeU16LE(cdHdr, 0, 10); // STORE
    writeU16LE(cdHdr, 0, 12);
    writeU16LE(cdHdr, 0, 14);
    writeU32LE(cdHdr, crc, 16);
    writeU32LE(cdHdr, data.length >>> 0, 20);
    writeU32LE(cdHdr, data.length >>> 0, 24);
    writeU16LE(cdHdr, nameBuf.length, 28);
    writeU16LE(cdHdr, 0, 30);
    writeU16LE(cdHdr, 0, 32);
    writeU16LE(cdHdr, 0, 34);
    writeU16LE(cdHdr, 0, 36);
    writeU32LE(cdHdr, 0, 38);
    writeU32LE(cdHdr, offset >>> 0, 42);

    centralParts.push(cdHdr, nameBuf);
    offset += localHdr.length + nameBuf.length + data.length;
  }

  const centralDir = concatBytes(centralParts);
  const eocd = new Uint8Array(22);
  writeU32LE(eocd, 0x06054b50, 0);
  writeU16LE(eocd, 0, 4);
  writeU16LE(eocd, 0, 6);
  writeU16LE(eocd, entries.length, 8);
  writeU16LE(eocd, entries.length, 10);
  writeU32LE(eocd, centralDir.length >>> 0, 12);
  writeU32LE(eocd, offset >>> 0, 16);
  writeU16LE(eocd, 0, 20);

  return concatBytes([...localParts, centralDir, eocd]);
}
