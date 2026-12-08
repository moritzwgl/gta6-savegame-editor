import {
  asciiDecode,
  asciiEncode,
  concatBytes,
  readAsciiFixed,
  readF32LE,
  readU32LE,
  readU64LE,
  readUtf16Fixed,
  toU8,
  utf8Decode,
  utf8Encode,
  writeAsciiFixed,
  writeF32LE,
  writeU32LE,
  writeU64LE,
  writeUtf16Fixed,
} from "./bytes.js";
import {
  ASAV_HEADER_JOAAT_SEED,
  fnv1a64,
  joaatFinalize,
  joaatSigned,
  joaatSignedPartial,
  resolveHashName,
} from "./hashes.js";
import { computeSarcTrailer, pkcs7Pad, pkcs7Unpad, tfitAesCtr, verifySarcTrailer } from "./cryptoCore.js";
import { lz4CompressBlock, lz4DecompressBlock } from "./lz4.js";
import { parseJsav, parseLosslessJson, serializeJsav, stringifyLosslessJson } from "./jsav.js";
import { createZipBytes } from "./zip.js";

export const ASAV_HEADER_SIZE = 0x170;
export const SAVE_HEADER_1_SIZE = 0x128;

export const SAVE_TYPES = {
  1: "story",
  2: "settings",
  3: "player",
};

export function parseManifest(buf) {
  const u8 = toU8(buf);
  const strings = [];
  let off = 0;
  while (off + 4 <= u8.length) {
    const len = readU32LE(u8, off);
    off += 4;
    if (off + len > u8.length) {
      throw new Error("Truncated manifest string entry");
    }
    strings.push(asciiDecode(u8.subarray(off, off + len)));
    off += len;
  }
  return strings;
}

export function serializeManifest(strings) {
  const parts = [];
  for (const s of strings) {
    const strBuf = asciiEncode(s);
    const lenBuf = new Uint8Array(4);
    writeU32LE(lenBuf, strBuf.length, 0);
    parts.push(lenBuf, strBuf);
  }
  return concatBytes(parts);
}

export function computeAsavHeaderChecksum(hdrBuf) {
  const copy = new Uint8Array(toU8(hdrBuf).subarray(0, ASAV_HEADER_SIZE));
  writeU32LE(copy, 0, 0x160);
  return joaatSigned(copy, ASAV_HEADER_JOAAT_SEED);
}

export function parseAsavHeader(buf) {
  const u8 = toU8(buf);
  if (u8.length < ASAV_HEADER_SIZE) {
    throw new Error(`File 0 too short (${u8.length} bytes)`);
  }
  const magic = asciiDecode(u8.subarray(0, 4));
  if (magic !== "ASAV") {
    throw new Error(`Invalid magic "${magic}" (expected ASAV)`);
  }
  const storedChecksum = readU32LE(u8, 0x160);
  const computedChecksum = computeAsavHeaderChecksum(u8);

  return {
    magic,
    formatVersion: readU32LE(u8, 0x04),
    saveType: readU32LE(u8, 0x08),
    saveTypeName: SAVE_TYPES[readU32LE(u8, 0x08)] ?? "unknown",
    subtype: readU32LE(u8, 0x0c),
    cryptoFlags: readU32LE(u8, 0x10),
    headerSize: readU32LE(u8, 0x14),
    compressedEndOffset: readU32LE(u8, 0x18),
    uncompressedTotalSize: readU32LE(u8, 0x1c),
    timestamp: Number(readU64LE(u8, 0x20)),
    displayName: readUtf16Fixed(u8, 0x28, 0x100),
    slotName: readAsciiFixed(u8, 0x128, 0x2a),
    flag152: u8[0x152],
    flag153: u8[0x153],
    metaDword: readU32LE(u8, 0x154),
    completionPct: readF32LE(u8, 0x158),
    slotIndex: readU32LE(u8, 0x15c),
    headerChecksum: storedChecksum,
    headerChecksumValid: storedChecksum === computedChecksum,
    reserved164: readU32LE(u8, 0x164),
    totalFileSize: readU32LE(u8, 0x168),
    reserved16c: readU32LE(u8, 0x16c),
  };
}

export function serializeAsavHeader(hdr) {
  const buf = new Uint8Array(ASAV_HEADER_SIZE);
  buf.set(asciiEncode("ASAV"), 0);
  writeU32LE(buf, hdr.formatVersion ?? 2, 0x04);
  writeU32LE(buf, hdr.saveType >>> 0, 0x08);
  writeU32LE(buf, hdr.subtype >>> 0, 0x0c);
  writeU32LE(buf, hdr.cryptoFlags >>> 0, 0x10);
  writeU32LE(buf, ASAV_HEADER_SIZE, 0x14);
  writeU32LE(buf, hdr.compressedEndOffset >>> 0, 0x18);
  writeU32LE(buf, hdr.uncompressedTotalSize >>> 0, 0x1c);
  writeU64LE(buf, BigInt(Math.trunc(hdr.timestamp ?? 0)), 0x20);
  writeUtf16Fixed(buf, 0x28, 0x100, hdr.displayName ?? "");
  writeAsciiFixed(buf, 0x128, 0x2a, hdr.slotName ?? "");
  buf[0x152] = hdr.flag152 ?? 0;
  buf[0x153] = 0;
  writeU32LE(buf, hdr.metaDword >>> 0, 0x154);
  writeF32LE(buf, Number(hdr.completionPct ?? 0), 0x158);
  writeU32LE(buf, hdr.slotIndex >>> 0, 0x15c);
  writeU32LE(buf, 0, 0x160);
  writeU32LE(buf, hdr.reserved164 ?? 0, 0x164);
  writeU32LE(buf, hdr.totalFileSize >>> 0, 0x168);
  writeU32LE(buf, 0, 0x16c);

  writeU32LE(buf, computeAsavHeaderChecksum(buf), 0x160);
  return buf;
}

/**
 * Compute Save Game Header (`1`) offset 0x0C checksum.
 */
export function computeSaveHeader1Checksum(b1) {
  const u8 = toU8(b1);
  let h = joaatSigned(u8.subarray(0x10, 0x18), 0);
  h = joaatSigned(u8.subarray(0x24, 0x124), h);
  h = joaatSigned(u8.subarray(0x18, 0x1c), h);
  h = joaatSigned(u8.subarray(0x1c, 0x20), h);
  h = joaatSigned(u8.subarray(0x20, 0x24), h);
  h = joaatSignedPartial(u8.subarray(0x08, 0x0c), h);
  return joaatFinalize(h);
}

export function parseSaveHeader1(buf, file0Buf = null) {
  const u8 = toU8(buf);
  if (u8.length !== SAVE_HEADER_1_SIZE) {
    throw new Error(`Invalid Save Game Header size: ${u8.length} (expected ${SAVE_HEADER_1_SIZE})`);
  }
  const f0 = file0Buf ? toU8(file0Buf) : null;
  const dataHash = readU32LE(u8, 0x08);
  const headerHash = readU32LE(u8, 0x0c);
  const computedHeaderHash = computeSaveHeader1Checksum(u8);
  const computedDataHash = f0 ? joaatSigned(f0, 0) : null;

  return {
    version: readU32LE(u8, 0x00),
    file0Size: readU32LE(u8, 0x04),
    dataHash,
    dataHashValid: f0 ? dataHash === computedDataHash : null,
    headerHash,
    headerHashValid: headerHash === computedHeaderHash,
    timestamp: Number(readU64LE(u8, 0x10)),
    metaDword: readU32LE(u8, 0x18),
    compressedEndOffset: readU32LE(u8, 0x1c),
    uncompressedTotalSize: readU32LE(u8, 0x20),
    displayName: readUtf16Fixed(u8, 0x24, 0x100),
  };
}

export function buildSaveHeader1(file0Buf, hdr) {
  const f0 = toU8(file0Buf);
  const b1 = new Uint8Array(SAVE_HEADER_1_SIZE);
  writeU32LE(b1, 6, 0x00);
  writeU32LE(b1, f0.length >>> 0, 0x04);
  writeU32LE(b1, joaatSigned(f0, 0), 0x08);
  writeU64LE(b1, BigInt(Math.trunc(hdr.timestamp ?? 0)), 0x10);
  writeU32LE(b1, hdr.metaDword >>> 0, 0x18);
  writeU32LE(b1, hdr.compressedEndOffset >>> 0, 0x1c);
  writeU32LE(b1, hdr.uncompressedTotalSize >>> 0, 0x20);
  writeUtf16Fixed(b1, 0x24, 0x100, hdr.displayName ?? "");
  writeU32LE(b1, computeSaveHeader1Checksum(b1), 0x0c);
  return b1;
}

export function parsePlayerPayload(payloadBuf) {
  const u8 = toU8(payloadBuf);
  if (u8.length < 12) {
    throw new Error("Player payload too short");
  }
  const count = readU32LE(u8, 0x00);
  const version = readU32LE(u8, 0x04);
  const storedChecksum = readU32LE(u8, 0x08);
  const dataEnd = 0x0c + count * 8;
  if (dataEnd > u8.length) {
    throw new Error(`Player entry count ${count} exceeds payload size ${u8.length}`);
  }
  const computedChecksum = joaatSigned(u8.subarray(0x0c, dataEnd), 0);

  const entries = [];
  for (let i = 0; i < count; i++) {
    const o = 0x0c + i * 8;
    entries.push({
      key: readU32LE(u8, o),
      value: readU32LE(u8, o + 4),
    });
  }

  return {
    count,
    version,
    checksum: storedChecksum,
    checksumValid: storedChecksum === computedChecksum,
    originalPayloadLength: u8.length,
    entries,
  };
}

export function serializePlayerPayload(playerObj) {
  const entries = playerObj.entries ?? [];
  const minPayloadLen = Math.max(playerObj.originalPayloadLength ?? 0, 0x0c + entries.length * 8);
  const buf = new Uint8Array(minPayloadLen);
  writeU32LE(buf, entries.length >>> 0, 0x00);
  writeU32LE(buf, (playerObj.version ?? 3) >>> 0, 0x04);
  for (let i = 0; i < entries.length; i++) {
    const o = 0x0c + i * 8;
    writeU32LE(buf, entries[i].key >>> 0, o);
    writeU32LE(buf, entries[i].value >>> 0, o + 4);
  }
  const dataEnd = 0x0c + entries.length * 8;
  const checksum = joaatSigned(buf.subarray(0x0c, dataEnd), 0);
  writeU32LE(buf, checksum, 0x08);
  return buf;
}

export function sanitizeSlotName(raw, fallback = "SARC0000") {
  const cleaned = String(raw || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40);
  return cleaned || fallback;
}

export function normalizeJsavBlockImport(entry, index, kind) {
  let hash;
  let flags = 1;
  let reserved = 0;
  let data = entry;

  if (entry && typeof entry === "object" && entry.data !== undefined && entry.hash !== undefined) {
    hash = typeof entry.hash === "string" ? (parseInt(entry.hash, 16) >>> 0) : (entry.hash >>> 0);
    flags = entry.flags ?? 1;
    reserved = entry.reserved ?? 0;
    data = entry.data;
  } else {
    const outerKey = Object.keys(entry || {})[0];
    const inner = outerKey ? entry[outerKey] : null;
    const innerKey = inner && typeof inner === "object" ? Object.keys(inner)[0] : null;
    const m = innerKey ? innerKey.match(/^\$0x([0-9a-fA-F]{1,8})$/) : null;
    hash = m ? (parseInt(m[1], 16) >>> 0) : 0;
  }

  const hashHex = `0x${(hash >>> 0).toString(16).padStart(8, "0")}`;
  return {
    index,
    kind,
    hash: hash >>> 0,
    hashHex,
    knownName: resolveHashName(hashHex),
    flags,
    reserved,
    rawJson: null,
    data,
  };
}

function getBaseName(p) {
  const norm = String(p || "").replace(/\\/g, "/");
  const idx = norm.lastIndexOf("/");
  return idx === -1 ? norm : norm.slice(idx + 1);
}

/**
 * Load & verify a Story savegame completely in browser/Node memory from dropped/selected files
 * (`0`/`ASAV`, `0 + 1 + manifest`, folder selection, or `jsav.json`).
 */
export function loadStoryFromMemoryFiles(files, keys = null) {
  if (!Array.isArray(files) || files.length === 0) {
    throw new Error("No files selected.");
  }

  const parsedFiles = files.map((f) => {
    const normPath = String(f.name || "").replace(/\\/g, "/");
    const base = getBaseName(normPath);
    const bytes = toU8(f.bytes ?? f.buffer);
    return { normPath, base, bytes };
  });

  const file0Candidate =
    parsedFiles.find((f) => f.base === "0") ||
    parsedFiles.find((f) => f.base.endsWith("_0") && f.bytes.length >= 4 && asciiDecode(f.bytes.subarray(0, 4)) === "ASAV") ||
    parsedFiles.find((f) => f.bytes.length >= ASAV_HEADER_SIZE && asciiDecode(f.bytes.subarray(0, 4)) === "ASAV");

  const jsonCandidate = !file0Candidate
    ? parsedFiles.find((f) => f.base.toLowerCase().endsWith(".json"))
    : null;

  if (!file0Candidate && !jsonCandidate) {
    throw new Error("Invalid file(s): Expected a binary savegame file (0 / ASAV) or a decrypted jsav.json file.");
  }

  if (file0Candidate) {
    const buf0 = file0Candidate.bytes;
    const header = parseAsavHeader(buf0);
    if (header.saveType !== 1) {
      throw new Error("Only Story savegames (SARC / saveType=1) are supported.");
    }
    if (!keys) {
      throw new Error(
        "A compatible key JSON file is required to decrypt binary Story savegames. Import your own key file first, or load an already decrypted jsav.json."
      );
    }

    const slotName = sanitizeSlotName(header.slotName, "SARC0000");
    const verMatch = file0Candidate.normPath.match(/\/(v\d+)\/[^/]+$/i);
    const versionTag = verMatch ? verMatch[1].toLowerCase() : "v2";
    const containerName = `${slotName}~${fnv1a64(slotName)}`;

    const file1Candidate =
      parsedFiles.find((f) => f.base === "1") ||
      parsedFiles.find((f) => f !== file0Candidate && f.base.endsWith("_1") && f.bytes.length === SAVE_HEADER_1_SIZE);
    const manifestCandidate =
      parsedFiles.find((f) => f.base === "manifest") ||
      parsedFiles.find((f) => f !== file0Candidate && f.base.endsWith("_manifest"));

    const buf1 =
      file1Candidate && file1Candidate.bytes.length === SAVE_HEADER_1_SIZE
        ? file1Candidate.bytes
        : buildSaveHeader1(buf0, header);
    const bufManifest = manifestCandidate
      ? manifestCandidate.bytes
      : serializeManifest([slotName, slotName, "Save Game Data", "Save Game Header"]);

    const manifest = parseManifest(bufManifest);
    const header1 = parseSaveHeader1(buf1, buf0);

    const trailerValid = verifySarcTrailer(buf0, keys);
    const encrypted = buf0.subarray(ASAV_HEADER_SIZE, buf0.length - 32);
    const decryptedPadded = tfitAesCtr(encrypted, keys);
    const compressed = pkcs7Unpad(decryptedPadded, 16);
    const expectedUncomp = Math.max(header.uncompressedTotalSize - ASAV_HEADER_SIZE, 65536);
    const jsavBuf = lz4DecompressBlock(compressed, expectedUncomp + 4096);
    const payload = parseJsav(jsavBuf);

    const integrity = {
      folderFnv1aValid: true,
      asavHeaderChecksumValid: header.headerChecksumValid,
      header1DataHashValid: header1.dataHashValid,
      header1SelfHashValid: header1.headerHashValid,
      header1SizeMatches: header1.file0Size === buf0.length && header.totalFileSize === buf0.length,
      payloadChecksumValid: null,
      hmacTrailerValid: trailerValid,
      allValid: false,
    };
    integrity.allValid = [
      integrity.folderFnv1aValid,
      integrity.asavHeaderChecksumValid,
      integrity.header1DataHashValid,
      integrity.header1SelfHashValid,
      integrity.header1SizeMatches,
      integrity.hmacTrailerValid,
    ].every(Boolean);

    return {
      id: containerName,
      containerName,
      versionTag,
      manifest,
      header,
      header1,
      integrity,
      payload,
      isJsonOnly: false,
    };
  }

  // Decrypted jsav.json path (works even without keys!)
  const rawText = utf8Decode(jsonCandidate.bytes);
  const parsedJson = parseLosslessJson(rawText);
  if (!Array.isArray(parsedJson?.CodeSaveBlocks) || !Array.isArray(parsedJson?.ScriptSaveBlocks)) {
    throw new Error("Invalid jsav.json: CodeSaveBlocks and ScriptSaveBlocks arrays are required.");
  }
  const slotName = sanitizeSlotName(jsonCandidate.base.replace(/\.json$/i, ""), "SARC0000");
  const containerName = `${slotName}~${fnv1a64(slotName)}`;
  const codeBlocks = parsedJson.CodeSaveBlocks.map((e, i) => normalizeJsavBlockImport(e, i, "code"));
  const scriptBlocks = parsedJson.ScriptSaveBlocks.map((e, i) => normalizeJsavBlockImport(e, i, "script"));

  const payload = {
    version: 3,
    codeCount: codeBlocks.length,
    scriptCount: scriptBlocks.length,
    codeBlocks,
    scriptBlocks,
  };

  const header = {
    magic: "ASAV",
    formatVersion: 2,
    saveType: 1,
    saveTypeName: "story",
    subtype: 0,
    cryptoFlags: 0x0e010000,
    headerSize: ASAV_HEADER_SIZE,
    compressedEndOffset: 0,
    uncompressedTotalSize: 0,
    timestamp: Math.floor(Date.now() / 1000),
    displayName: jsonCandidate.base.replace(/\.json$/i, "") || "Story Savegame",
    slotName,
    flag152: 0,
    flag153: 0,
    metaDword: 0,
    completionPct: 0,
    slotIndex: 0,
    headerChecksum: 0,
    headerChecksumValid: true,
    reserved164: 0,
    totalFileSize: 0,
    reserved16c: 0,
  };

  return {
    id: containerName,
    containerName,
    versionTag: "v2",
    manifest: [slotName, slotName, "Save Game Data", "Save Game Header"],
    header,
    header1: null,
    integrity: {
      folderFnv1aValid: true,
      asavHeaderChecksumValid: true,
      header1DataHashValid: null,
      header1SelfHashValid: null,
      header1SizeMatches: null,
      payloadChecksumValid: null,
      hmacTrailerValid: null,
      allValid: true,
    },
    payload,
    isJsonOnly: !keys,
  };
}

/**
 * Re-serialize, (optionally) compress + TFIT2-encrypt + HMAC-sign, verify, and package into downloadable bytes.
 */
export function exportStoryToMemoryFiles(container, keys = null) {
  if (!container || container.header?.saveType !== 1) {
    throw new Error("Export is only available for Story savegames (saveType=1).");
  }

  const slotName = sanitizeSlotName(container.header.slotName, "SARC0000");
  const containerName = container.containerName || `${slotName}~${fnv1a64(slotName)}`;
  const versionTag = container.versionTag || "v2";

  const exportedJson = {
    CodeSaveBlocks: container.payload.codeBlocks.map((b) =>
      b.rawJson != null ? parseLosslessJson(b.rawJson) : b.data
    ),
    ScriptSaveBlocks: container.payload.scriptBlocks.map((b) =>
      b.rawJson != null ? parseLosslessJson(b.rawJson) : b.data
    ),
  };
  const jsavJsonBytes = utf8Encode(stringifyLosslessJson(exportedJson, 2));

  if (!keys) {
    return {
      containerName,
      versionTag,
      jsavJsonBytes,
      file0Bytes: null,
      file1Bytes: null,
      manifestBytes: null,
      zipBytes: null,
      integrity: container.integrity,
    };
  }

  const hdr = { ...container.header };
  const jsavBuf = serializeJsav(container.payload);
  const compressed = lz4CompressBlock(jsavBuf);
  const padded = pkcs7Pad(compressed, 16);
  const encrypted = tfitAesCtr(padded, keys);

  hdr.compressedEndOffset = ASAV_HEADER_SIZE + compressed.length;
  hdr.uncompressedTotalSize = ASAV_HEADER_SIZE + jsavBuf.length;
  hdr.totalFileSize = ASAV_HEADER_SIZE + encrypted.length + 32;

  const hdrBuf = serializeAsavHeader(hdr);
  const body = concatBytes([hdrBuf, encrypted]);
  const trailer = computeSarcTrailer(body, keys);
  const file0Bytes = concatBytes([body, trailer]);

  const parsedHdr = parseAsavHeader(file0Bytes);
  const file1Bytes = buildSaveHeader1(file0Bytes, hdr);
  const parsedHdr1 = parseSaveHeader1(file1Bytes, file0Bytes);
  const manifestList = container.manifest ?? [slotName, slotName, "Save Game Data", "Save Game Header"];
  const manifestBytes = serializeManifest(manifestList);

  const zipBytes = createZipBytes([
    { name: `${containerName}/${versionTag}/0`, data: file0Bytes },
    { name: `${containerName}/${versionTag}/1`, data: file1Bytes },
    { name: `${containerName}/${versionTag}/manifest`, data: manifestBytes },
  ]);

  const integrity = {
    folderFnv1aValid: true,
    asavHeaderChecksumValid: parsedHdr.headerChecksumValid,
    header1DataHashValid: parsedHdr1.dataHashValid,
    header1SelfHashValid: parsedHdr1.headerHashValid,
    header1SizeMatches: parsedHdr1.file0Size === file0Bytes.length && parsedHdr.totalFileSize === file0Bytes.length,
    payloadChecksumValid: null,
    hmacTrailerValid: verifySarcTrailer(file0Bytes, keys),
    allValid: false,
  };
  integrity.allValid = [
    integrity.folderFnv1aValid,
    integrity.asavHeaderChecksumValid,
    integrity.header1DataHashValid,
    integrity.header1SelfHashValid,
    integrity.header1SizeMatches,
    integrity.hmacTrailerValid,
  ].every(Boolean);

  container.header = parsedHdr;
  container.header1 = parsedHdr1;
  container.integrity = integrity;
  container.isJsonOnly = false;

  return {
    containerName,
    versionTag,
    jsavJsonBytes,
    file0Bytes,
    file1Bytes,
    manifestBytes,
    zipBytes,
    integrity,
  };
}
