import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fnv1a64 } from "./hashes.js";
import {
  computeSarcTrailer,
  pkcs7Pad,
  pkcs7Unpad,
  tfitAesCtr,
  verifySarcTrailer,
} from "./crypto.js";
import { lz4CompressBlock, lz4DecompressBlock } from "./lz4.js";
import { parseJsav, parseLosslessJson, serializeJsav } from "./jsav.js";
import {
  ASAV_HEADER_SIZE,
  SAVE_HEADER_1_SIZE,
  SAVE_TYPES,
  buildSaveHeader1 as buildSaveHeader1Bytes,
  computeAsavHeaderChecksum,
  computeSaveHeader1Checksum,
  normalizeJsavBlockImport,
  parseAsavHeader,
  parseManifest,
  parsePlayerPayload,
  parseSaveHeader1,
  sanitizeSlotName,
  serializeAsavHeader as serializeAsavHeaderBytes,
  serializeManifest as serializeManifestBytes,
  serializePlayerPayload as serializePlayerPayloadBytes,
} from "../../docs/lib/asav.js";

function toNodeBuf(u8) {
  return Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength);
}

export {
  ASAV_HEADER_SIZE,
  SAVE_HEADER_1_SIZE,
  SAVE_TYPES,
  computeAsavHeaderChecksum,
  computeSaveHeader1Checksum,
  parseAsavHeader,
  parseManifest,
  parsePlayerPayload,
  parseSaveHeader1,
};

export function serializeManifest(strings) {
  return toNodeBuf(serializeManifestBytes(strings));
}

export function serializeAsavHeader(hdr) {
  return toNodeBuf(serializeAsavHeaderBytes(hdr));
}

export function buildSaveHeader1(file0Buf, hdr) {
  return toNodeBuf(buildSaveHeader1Bytes(file0Buf, hdr));
}

export function serializePlayerPayload(playerObj) {
  return toNodeBuf(serializePlayerPayloadBytes(playerObj));
}

/**
 * Resolve the versioned subdirectory (e.g., `v2`, `v5`) inside a save container folder.
 */
export function resolveContainerPaths(folderPath) {
  const absDir = path.resolve(folderPath);
  if (!fs.existsSync(absDir)) {
    throw new Error(`Container directory does not exist: ${absDir}`);
  }
  const directZero = path.join(absDir, "0");
  let versionDir = absDir;
  let versionTag = path.basename(absDir);
  let containerDir = path.dirname(absDir);

  if (!fs.existsSync(directZero)) {
    const subdirs = fs
      .readdirSync(absDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && /^v\d+$/i.test(d.name))
      .sort((a, b) => Number(b.name.slice(1)) - Number(a.name.slice(1)));
    if (subdirs.length === 0) {
      throw new Error(`No versioned save subdirectory (vN) found in ${absDir}`);
    }
    versionTag = subdirs[0].name;
    versionDir = path.join(absDir, versionTag);
    containerDir = absDir;
  }

  return {
    id: path.basename(containerDir),
    containerDir,
    versionTag,
    versionDir,
    file0Path: path.join(versionDir, "0"),
    file1Path: path.join(versionDir, "1"),
    manifestPath: path.join(versionDir, "manifest"),
  };
}

/**
 * Load, verify, and decode any Victory GTA VI save container (`Player`, `SettingsProfileSettings`, `SARC*`).
 */
export function loadSaveContainer(folderPath, keys = null) {
  const paths = resolveContainerPaths(folderPath);
  const buf0 = fs.readFileSync(paths.file0Path);
  const buf1 = fs.readFileSync(paths.file1Path);
  const bufManifest = fs.readFileSync(paths.manifestPath);

  const manifest = parseManifest(bufManifest);
  const header = parseAsavHeader(buf0);
  const header1 = parseSaveHeader1(buf1, buf0);

  const folderParts = paths.id.split("~");
  const folderName = folderParts[0];
  const folderHash = folderParts[1]?.toLowerCase() ?? null;
  const folderFnv1aValid = folderHash ? fnv1a64(folderName) === folderHash : null;

  const integrity = {
    folderFnv1aValid,
    asavHeaderChecksumValid: header.headerChecksumValid,
    header1DataHashValid: header1.dataHashValid,
    header1SelfHashValid: header1.headerHashValid,
    header1SizeMatches: header1.file0Size === buf0.length && header.totalFileSize === buf0.length,
    payloadChecksumValid: null,
    hmacTrailerValid: null,
    allValid: false,
  };

  let payload = null;
  const rawPayload = buf0.subarray(ASAV_HEADER_SIZE);

  if (header.saveType === 3) {
    payload = parsePlayerPayload(rawPayload);
    integrity.payloadChecksumValid = payload.checksumValid;
  } else if (header.saveType === 2) {
    const rawText = rawPayload.toString("utf8");
    payload = {
      rawText,
      data: JSON.parse(rawText),
    };
  } else if (header.saveType === 1) {
    if (!keys) {
      throw new Error(
        "AES/HMAC keys are required to decrypt story SARC saves. Run `extract-keys` first."
      );
    }
    const trailerValid = verifySarcTrailer(buf0, keys);
    integrity.hmacTrailerValid = trailerValid;

    const encrypted = buf0.subarray(ASAV_HEADER_SIZE, buf0.length - 32);
    const decryptedPadded = tfitAesCtr(encrypted, keys);
    const compressed = pkcs7Unpad(decryptedPadded, 16);
    const expectedUncomp = Math.max(header.uncompressedTotalSize - ASAV_HEADER_SIZE, 65536);
    const jsavBuf = lz4DecompressBlock(compressed, expectedUncomp + 4096);
    payload = parseJsav(jsavBuf);
  }

  integrity.allValid = [
    integrity.folderFnv1aValid,
    integrity.asavHeaderChecksumValid,
    integrity.header1DataHashValid,
    integrity.header1SelfHashValid,
    integrity.header1SizeMatches,
    integrity.payloadChecksumValid,
    integrity.hmacTrailerValid,
  ]
    .filter((v) => v !== null)
    .every(Boolean);

  return {
    id: paths.id,
    versionTag: paths.versionTag,
    paths,
    manifest,
    header,
    header1,
    integrity,
    payload,
  };
}

/**
 * Rebuild, sign/encrypt, backup, and write a modified save container to disk.
 */
export function saveSaveContainer(folderPath, containerObj, keys = null, options = {}) {
  const paths = resolveContainerPaths(folderPath);
  const { backupDir = path.resolve(process.cwd(), "backups"), createBackup = true } = options;

  if (createBackup) {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const targetBackup = path.join(backupDir, `${paths.id}_${paths.versionTag}_${stamp}`);
    fs.mkdirSync(targetBackup, { recursive: true });
    for (const [name, src] of [
      ["0", paths.file0Path],
      ["1", paths.file1Path],
      ["manifest", paths.manifestPath],
    ]) {
      if (fs.existsSync(src)) fs.copyFileSync(src, path.join(targetBackup, name));
    }
  }

  const hdr = { ...containerObj.header };
  let file0Buf;

  if (hdr.saveType === 3) {
    const payloadBuf = serializePlayerPayload(containerObj.payload);
    hdr.compressedEndOffset = 0;
    hdr.uncompressedTotalSize = ASAV_HEADER_SIZE + payloadBuf.length;
    hdr.totalFileSize = hdr.uncompressedTotalSize;
    const hdrBuf = serializeAsavHeader(hdr);
    file0Buf = Buffer.concat([hdrBuf, payloadBuf]);
  } else if (hdr.saveType === 2) {
    const text =
      containerObj.payload.rawText != null
        ? containerObj.payload.rawText
        : JSON.stringify(containerObj.payload.data, null, "\t").replace(/\n/g, "\r\n");
    const payloadBuf = Buffer.from(text, "utf8");
    hdr.compressedEndOffset = 0;
    hdr.uncompressedTotalSize = ASAV_HEADER_SIZE + payloadBuf.length;
    hdr.totalFileSize = hdr.uncompressedTotalSize;
    const hdrBuf = serializeAsavHeader(hdr);
    file0Buf = Buffer.concat([hdrBuf, payloadBuf]);
  } else if (hdr.saveType === 1) {
    if (!keys) {
      throw new Error("AES/HMAC keys are required to encrypt & sign story SARC saves.");
    }
    const jsavBuf = serializeJsav(containerObj.payload);
    const compressed = lz4CompressBlock(jsavBuf);
    const padded = pkcs7Pad(compressed, 16);
    const encrypted = tfitAesCtr(padded, keys);

    hdr.compressedEndOffset = ASAV_HEADER_SIZE + compressed.length;
    hdr.uncompressedTotalSize = ASAV_HEADER_SIZE + jsavBuf.length;
    hdr.totalFileSize = ASAV_HEADER_SIZE + encrypted.length + 32;

    const hdrBuf = serializeAsavHeader(hdr);
    const body = Buffer.concat([hdrBuf, encrypted]);
    const trailer = computeSarcTrailer(body, keys);
    file0Buf = Buffer.concat([body, trailer]);
  } else {
    throw new Error(`Unsupported saveType: ${hdr.saveType}`);
  }

  const file1Buf = buildSaveHeader1(file0Buf, hdr);
  const manifestBuf = serializeManifest(
    containerObj.manifest ?? [
      hdr.slotName,
      hdr.slotName,
      "Save Game Data",
      "Save Game Header",
    ]
  );

  fs.writeFileSync(paths.file0Path, file0Buf);
  fs.writeFileSync(paths.file1Path, file1Buf);
  fs.writeFileSync(paths.manifestPath, manifestBuf);

  return loadSaveContainer(paths.containerDir, keys);
}

/**
 * Scan a root savegame directory for all Victory containers.
 */
export function scanSaveDirectory(rootDir, keys = null) {
  const absRoot = path.resolve(rootDir);
  if (!fs.existsSync(absRoot)) return [];
  const entries = fs.readdirSync(absRoot, { withFileTypes: true }).filter((d) => d.isDirectory());
  const containers = [];
  for (const d of entries) {
    const full = path.join(absRoot, d.name);
    try {
      containers.push(loadSaveContainer(full, keys));
    } catch (err) {
      containers.push({
        id: d.name,
        error: err.message,
        paths: { containerDir: full },
      });
    }
  }
  return containers;
}

export { normalizeJsavBlockImport, sanitizeSlotName };

/**
 * Import uploaded savegame files (`0`, `0+1+manifest`, folder upload, or `jsav.json`)
 * into a dedicated upload slot directory inside `uploadRootDir`.
 */
export function importUploadedSave(uploadRootDir, { files = [], label = "" } = {}, keys = null) {
  if (!Array.isArray(files) || files.length === 0) {
    throw new Error("No files provided for upload.");
  }

  const parsedFiles = files.map((f) => {
    const normPath = String(f.name || "").replace(/\\/g, "/");
    const base = path.posix.basename(normPath);
    const buffer = Buffer.isBuffer(f.buffer) ? f.buffer : Buffer.from(f.buffer);
    return { normPath, base, buffer };
  });

  const file0Candidate =
    parsedFiles.find((f) => f.base === "0") ||
    parsedFiles.find((f) => f.base.endsWith("_0") && f.buffer.subarray(0, 4).toString("ascii") === "ASAV") ||
    parsedFiles.find((f) => f.buffer.length >= ASAV_HEADER_SIZE && f.buffer.subarray(0, 4).toString("ascii") === "ASAV");

  const jsonCandidate =
    !file0Candidate
      ? parsedFiles.find((f) => f.base.toLowerCase().endsWith(".json"))
      : null;

  if (!file0Candidate && !jsonCandidate) {
    throw new Error(
      "Invalid upload: Expected a binary savegame file (0 / ASAV) or a decrypted jsav.json file."
    );
  }

  const uploadSlotId = `up_${Date.now()}_${crypto.randomBytes(2).toString("hex")}`;
  const uploadSlotDir = path.resolve(uploadRootDir, uploadSlotId);
  fs.mkdirSync(uploadSlotDir, { recursive: true });

  try {
    if (file0Candidate) {
      const buf0 = file0Candidate.buffer;
      const header = parseAsavHeader(buf0);
      const slotName = sanitizeSlotName(header.slotName || label, "SARC0000");

      const verMatch = file0Candidate.normPath.match(/\/(v\d+)\/[^/]+$/i);
      const versionTag = verMatch ? verMatch[1].toLowerCase() : header.saveType === 3 ? "v5" : "v2";

      const innerContainerName = `${slotName}~${fnv1a64(slotName)}`;
      const innerContainerDir = path.join(uploadSlotDir, innerContainerName);
      const versionDir = path.join(innerContainerDir, versionTag);
      fs.mkdirSync(versionDir, { recursive: true });

      const file1Candidate =
        parsedFiles.find((f) => f.base === "1") ||
        parsedFiles.find(
          (f) => f !== file0Candidate && f.base.endsWith("_1") && f.buffer.length === SAVE_HEADER_1_SIZE
        );

      const manifestCandidate =
        parsedFiles.find((f) => f.base === "manifest") ||
        parsedFiles.find((f) => f !== file0Candidate && f.base.endsWith("_manifest"));

      const buf1 =
        file1Candidate && file1Candidate.buffer.length === SAVE_HEADER_1_SIZE
          ? file1Candidate.buffer
          : buildSaveHeader1(buf0, header);

      const bufManifest = manifestCandidate
        ? manifestCandidate.buffer
        : serializeManifest([slotName, slotName, "Save Game Data", "Save Game Header"]);

      fs.writeFileSync(path.join(versionDir, "0"), buf0);
      fs.writeFileSync(path.join(versionDir, "1"), buf1);
      fs.writeFileSync(path.join(versionDir, "manifest"), bufManifest);

      const container = loadSaveContainer(innerContainerDir, keys);
      return { uploadSlotId, uploadSlotDir, innerContainerDir, container };
    }

    // Mode B: jsav.json upload
    if (!keys) {
      throw new Error("Crypto keys (.gtavi-keys.json) are required to encrypt jsav.json.");
    }
    const rawText = jsonCandidate.buffer.toString("utf8");
    const parsedJson = parseLosslessJson(rawText);
    if (!Array.isArray(parsedJson?.CodeSaveBlocks) || !Array.isArray(parsedJson?.ScriptSaveBlocks)) {
      throw new Error("Invalid jsav.json: CodeSaveBlocks and ScriptSaveBlocks arrays are required.");
    }

    const cleanLabel = String(label || jsonCandidate.base.replace(/(_jsav)?\.json$/i, "")).trim();
    const slotMatch = cleanLabel.match(/^(SARC\d+)/i);
    const slotName = sanitizeSlotName(slotMatch ? slotMatch[1].toUpperCase() : "SARC0015", "SARC0015");
    const innerContainerName = `${slotName}~${fnv1a64(slotName)}`;
    const innerContainerDir = path.join(uploadSlotDir, innerContainerName);
    const versionDir = path.join(innerContainerDir, "v2");
    fs.mkdirSync(versionDir, { recursive: true });

    const codeBlocks = parsedJson.CodeSaveBlocks.map((e, i) => normalizeJsavBlockImport(e, i, "code"));
    const scriptBlocks = parsedJson.ScriptSaveBlocks.map((e, i) => normalizeJsavBlockImport(e, i, "script"));

    const containerDraft = {
      manifest: [slotName, slotName, "Save Game Data", "Save Game Header"],
      header: {
        formatVersion: 2,
        saveType: 1,
        subtype: 0,
        cryptoFlags: 0x180,
        timestamp: Math.floor(Date.now() / 1000),
        displayName: cleanLabel || "Uploaded Story Save",
        slotName,
        flag152: 0,
        metaDword: 0,
        completionPct: 0,
        slotIndex: 0,
        reserved164: 0,
      },
      payload: {
        version: parsedJson.version ?? 3,
        codeCount: codeBlocks.length,
        scriptCount: scriptBlocks.length,
        codeBlocks,
        scriptBlocks,
      },
    };

    const container = saveSaveContainer(innerContainerDir, containerDraft, keys, {
      createBackup: false,
    });
    return { uploadSlotId, uploadSlotDir, innerContainerDir, container };
  } catch (err) {
    fs.rmSync(uploadSlotDir, { recursive: true, force: true });
    throw err;
  }
}

/**
 * Scan the `uploads/` directory (`uploadRootDir/<uploadSlotId>/<containerFolder>/vN/...`)
 * and return loaded container objects annotated with `uploadSlotId` and `upload__<slot>` API IDs.
 */
export function scanUploadedDirectory(uploadRootDir, keys = null) {
  const absRoot = path.resolve(uploadRootDir);
  if (!fs.existsSync(absRoot)) return [];

  const slots = fs
    .readdirSync(absRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .sort((a, b) => b.name.localeCompare(a.name));

  const results = [];
  for (const slot of slots) {
    const slotDir = path.join(absRoot, slot.name);
    const innerDirs = fs.readdirSync(slotDir, { withFileTypes: true }).filter((d) => d.isDirectory());
    if (innerDirs.length === 0) continue;
    const innerPath = path.join(slotDir, innerDirs[0].name);
    const apiId = `upload__${slot.name}`;
    try {
      const c = loadSaveContainer(innerPath, keys);
      results.push({
        ...c,
        id: apiId,
        containerName: c.id,
        uploadSlotId: slot.name,
        source: "upload",
      });
    } catch (err) {
      results.push({
        id: apiId,
        containerName: innerDirs[0].name,
        uploadSlotId: slot.name,
        source: "upload",
        error: err.message,
        paths: { containerDir: innerPath },
      });
    }
  }
  return results;
}
